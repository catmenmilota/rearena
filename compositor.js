// The browser owns media decoding and font shaping. Rust retains scene geometry,
// interpolates keyframes and batches draws without sending every layer each frame.
import {trackOf} from './animation.js'
const axes=['x','y','w','h','opacity','rotation']
// Keep the binary layout in sync with set_tracks() in src/renderer.rs.
function packTracks(l){
 const tracks=axes.map(prop=>trackOf(l,prop))
 const data=new Float32Array(8*tracks.reduce((n,track)=>n+track.length,0))
 let i=0
 for(let axis=0;axis<tracks.length;axis++){
  for(const key of tracks[axis]){
   data[i++]=axis
   data[i++]=key.t
   data[i++]=key.v
   data[i++]=key.mode==='bezier'?1:key.mode==='hold'?2:0
   data[i++]=key.out?.[0]??1/3
   data[i++]=key.out?.[1]??0
   data[i++]=key.in?.[0]??2/3
   data[i++]=key.in?.[1]??1
  }
 }
 return data
}
const noKey=new Float32Array([-1,0,0,0])
const percent=n=>Math.min(100,Math.max(0,n))/100
const geometry=l=>[
 new Float32Array(axes.map(prop=>l[prop])),
 packTracks(l),
 new Float32Array(l.points?.flat()||[]),
 l.chroma&&['image','video','live','playlist'].includes(l.kind)
  ?new Float32Array([rgb(l.keyColor||'#00ff00'),percent(l.tolerance??20),percent(l.softness??10),percent(l.spill??35)])
  :noKey
]
const rgb=value=>parseInt(value.slice(1),16)
const masks={none:0,ellipse:1,round:2,polygon:3}
// totalVideoFrames counts buffered frames too. Only skip an upload when the
// browser has explicitly notified us of the last presented frame.
const videoClocks=new WeakMap()
function videoClock(m){
 if(!m.requestVideoFrameCallback)return null
 if(!videoClocks.has(m)){
  const clock={frame:0}
  const advance=()=>{
   clock.frame++
   if(m.hasAttribute('src'))m.requestVideoFrameCallback(advance)
  }
  m.requestVideoFrameCallback(advance)
  videoClocks.set(m,clock)
 }
 return videoClocks.get(m)
}
function rasterExtent(l,prop){
 let extent=l[prop],prev
 for(const key of trackOf(l,prop)){
  extent=Math.max(extent,key.v)
  // Include control points for segments that overshoot the endpoint sizes.
  if(prev?.mode==='bezier'){
   const span=key.v-prev.v
   extent=Math.max(extent,prev.v+span*(prev.out?.[1]??0),prev.v+span*(key.in?.[1]??1))
  }
  prev=key
 }
 return extent
}
// Decode the studio's alpha mask once per colour. Multiple layers can
// reference the same raster image, with independent colours and animation.
const labels=new WeakMap()
function tintLabel(image,color){
 let cache=labels.get(image)
 if(!cache){cache=new Map();labels.set(image,cache)}
 if(cache.has(color))return cache.get(color)
 const c=document.createElement('canvas')
 c.width=image.naturalWidth;c.height=image.naturalHeight
 const ctx=c.getContext('2d')
 ctx.drawImage(image,0,0)
 ctx.globalCompositeOperation='source-in';ctx.fillStyle=color
 ctx.fillRect(0,0,c.width,c.height)
 if(cache.size>=8)cache.delete(cache.keys().next().value)
 cache.set(color,c)
 return c
}
// Match the native layout: explicit line breaks, centered line boxes,
// 85% em height and one horizontal compression factor for the entire block.
export function drawLayerText(ctx,l,w,h,mask){
 if(mask?.naturalWidth&&l.textRatio>0){
  const width=Math.min(w,l.textRatio*h)
  ctx.drawImage(tintLabel(mask,l.color),(w-width)/2,0,width,h)
  return l.textRatio
 }
 const lines=String(l.text??'').split(/\r?\n/),lineHeight=h/lines.length
 const family=String(l.fontFamily||'Segoe UI').replace(/["\\\r\n]/g,'')
 const weight=Math.max(100,Math.min(900,Number(l.fontWeight)||800))
 ctx.save()
 ctx.font=(l.italic?'italic ':'')+weight+' '+(lineHeight*.85)+'px "'+family+'", "Segoe UI", sans-serif'
 ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=l.color
 let width=0
 for(const line of lines)width=Math.max(width,ctx.measureText(line).width)
 if(l.italic)width+=lineHeight/3
 ctx.translate(w/2,0)
 if(width>w)ctx.scale(w/width,1)
 lines.forEach((line,i)=>ctx.fillText(line,0,(i+.5)*lineHeight))
 ctx.restore()
 return width/h
}
function rasterText(l){
 const c=document.createElement('canvas')
 // Rasterize once at the maximum keyframe size, including a wide key after a narrow start.
 const width=rasterExtent(l,'w'),height=rasterExtent(l,'h')
 const scale=Math.min(2,8192/width,4096/height,Math.sqrt(8388608/(width*height)))
 c.width=Math.max(1,Math.round(width*scale));c.height=Math.max(1,Math.round(height*scale))
 const ctx=c.getContext('2d')
 return {canvas:c,ratio:drawLayerText(ctx,l,c.width,c.height)}
}
let moduleReady
async function loadWasm(){
 const {default:init,create}=await import('./gpu/rearena.js')
 await init()
 return create
}
export async function initialize(preference){
 const create=await (moduleReady??=loadWasm())
 let gl=preference==='webgl'||!navigator.gpu
 let canvas=document.createElement('canvas')
 let gpu
 try{gpu=await create(canvas,gl)}
 catch(e){
  if(gl)throw e
  canvas=document.createElement('canvas')
  gl=true
  gpu=await create(canvas,true)
 }
 canvas.dataset.engine=gl?'webgl':'webgpu'
 let current,previousRelay,lost=false
 let transparent
 const dynamic=[]
 const positions=new Map()
 const unavailable=new Set()
 canvas.addEventListener('webglcontextlost',()=>{lost=true})
 function setup(s,w,h,tile,frames,relay){
  const [cols,rows,part,left,top,visibleW,visibleH]=tile
  const sw=visibleW??(s?s.w/cols:w),sh=visibleH??(s?s.h/rows:h)
  if(canvas.width!==w)canvas.width=w
  if(canvas.height!==h)canvas.height=h
  gpu.reset(w,h,s?rgb(s.bg):0,left??((part-1)%cols)*sw,top??Math.floor((part-1)/cols)*sh,sw,sh)
  dynamic.length=0
  positions.clear()
  unavailable.clear()
  if(!s)return
  if(relay){
   gpu.layer(1,1,0,0,new Float32Array([0,0,s.w,s.h,100,0]),new Float32Array(),new Float32Array(),noKey,0)
   return
  }
  let index=0
  const images=new Map()
  for(const l of s.layers){
   if(!l.visible)continue
   let id=0,textRatio=0
   if(l.kind==='text'){
    const mask=l.asset&&l.textRatio>0&&frames?.get(l.id)
    const text=mask?.naturalWidth?{canvas:tintLabel(mask,l.color),ratio:l.textRatio}:rasterText(l)
    textRatio=text.ratio
    gpu.text(id=++index,text.canvas)
   }
   else if(l.kind==='live'||l.kind==='playlist'){
    id=++index
    dynamic.push({id,source:l.id})
   }
   else if(l.asset){
    const m=frames.get(l.id)
    if(!m){unavailable.add(l.id);continue}
    if(l.kind==='video'){id=++index;dynamic.push({id,m,video:true,clock:videoClock(m)})}
    else if(images.has(m))id=images.get(m)
    else{
     images.set(m,id=++index)
     gpu.image(id,m)
     if(/\.(gif|webp|apng)$/i.test(l.name))dynamic.push({id,m})
    }
   }
   positions.set(l,positions.size)
   gpu.layer(id,id?1:l.kind==='art'?2:0,masks[l.mask],rgb(l.color),...geometry(l),textRatio)
  }
 }
 function draw(s,w,h,tile,t,frames,relay,changed){
  if(lost)throw Error('GPU context lost')
  if(current!==s||Boolean(previousRelay)!==Boolean(relay)||canvas.width!==w||canvas.height!==h||
    (unavailable.size&&[...unavailable].some(id=>frames?.get(id)))||(changed&&!gpu.update_layer)){
   setup(s,w,h,tile,frames,relay);current=s
  }else if(changed&&positions.has(changed)){
   gpu.update_layer(positions.get(changed),...geometry(changed))
  }
  if(relay&&relay===previousRelay)return
  if(relay)gpu.image(1,relay)
  previousRelay=relay
  for(const entry of dynamic){
   let m=entry.m
   if(entry.source!==undefined){
    // Capture can stop and playlists can switch source type without
    // rebuilding the layer. Never leave a stale camera image on screen.
    m=frames?.get(entry.source)
    if(m instanceof HTMLCanvasElement&&m.width&&m.height){gpu.text(entry.id,m);continue}
    if(m instanceof HTMLImageElement&&m.complete&&m.naturalWidth){gpu.image(entry.id,m);continue}
    if(!(m instanceof HTMLVideoElement&&m.readyState>=2&&m.videoWidth)){
     if(!transparent){
      transparent=document.createElement('canvas')
      transparent.width=transparent.height=1
      transparent.getContext('2d').clearRect(0,0,1,1)
     }
     gpu.text(entry.id,transparent)
     continue
    }
   }else if(!entry.video){gpu.image(entry.id,m);continue}
   if(m.readyState<2)continue
   const frame=entry.clock?.frame
   if(frame&&frame===entry.last&&(!m.paused||entry.position===m.currentTime))continue
   // Stage both backends through an alpha-capable surface for WebM and
   // consistent YUV conversion. Transparent pixels must replace old frames.
   const surface=entry.surface??=document.createElement('canvas')
   if(surface.width!==m.videoWidth)surface.width=m.videoWidth
   if(surface.height!==m.videoHeight)surface.height=m.videoHeight
   const ctx=surface.getContext('2d')
   ctx.clearRect(0,0,surface.width,surface.height)
   ctx.drawImage(m,0,0)
   gpu.text(entry.id,surface)
   entry.last=frame;entry.position=m.currentTime
  }
  gpu.render(t)
 }
 return {canvas,draw,invalidate(){current=Symbol()},lost:()=>lost||gpu.failed()}
}
