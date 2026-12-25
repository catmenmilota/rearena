import {at,hasAnimation} from './animation.js'
import {drawLayerText} from './compositor.js'
import {keyed} from './chroma.js'
import {createFeeds} from './feeds.js'
const $=s=>document.querySelector(s),params=new URLSearchParams(location.search),info={key:params.get('key')},oi=+(params.get('out')||0),admin=null,mode='out',playing=false
const translations={
 "Выход":["Output","Sortie","Salida","输出","المخرج"],
 "На весь экран":["Full screen","Plein écran","Pantalla completa","全屏","ملء الشاشة"],
 "Не удалось декодировать":["Could not decode","Décodage impossible","No se pudo decodificar","无法解码","تعذر فك ترميز"],
 "К эфиру · Пробел":["Return to program · Space","Retour au direct · Espace","Volver al directo · Espacio","返回播出 · 空格","العودة للبث · مسافة"],
 "Панель":["Panel","Dalle","Panel","面板","اللوحة"],
 "Ошибка сервера":["Server error","Erreur du serveur","Error del servidor","服务器错误","خطأ في الخادم"],
 "несколько мониторов":["multiple displays","plusieurs écrans","varios monitores","多台显示器","شاشات متعددة"],
 "Нет связи с сервером":["Server disconnected","Connexion au serveur perdue","Sin conexión con el servidor","已与服务器断开连接","انقطع الاتصال بالخادم"],
 "Откройте ссылку выхода из ReArena Studio.":["Open an output link from ReArena Studio.","Ouvrez un lien de sortie depuis ReArena Studio.","Abre un enlace de salida de ReArena Studio.","请打开 ReArena Studio 提供的输出链接。","افتح رابط المخرج من ReArena Studio."],
 "Полноэкранный режим недоступен":["Full screen unavailable","Plein écran indisponible","Pantalla completa no disponible","无法进入全屏模式","وضع ملء الشاشة غير متاح"]
}
const languages=['ru','en','fr','es','zh','ar']
const preferred=[new URLSearchParams(location.search).get('lang'),...(navigator.languages||[]),navigator.language]
let language=preferred.map(code=>code?.toLowerCase().split(/[-_]/)[0]).find(code=>languages.includes(code))||'en'
const tr=key=>translations[key]?.[languages.indexOf(language)-1]??key
function direction(){
 document.documentElement.lang=language
 document.documentElement.dir=language==='ar'?'rtl':'ltr'
}
direction()
document.title='ReArena · '+tr('Выход')
$('#full').textContent=tr('На весь экран')
const feeds=createFeeds(info),textures=new WeakMap(),devices=new Map(),assets=new Map(),sources=new Map(),videos=new Map(),warm=new Map();let live,stream,timer,workbench,changedLayer
function toast(t){clearTimeout(timer);$('#toast').textContent=t;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,3200)}

let pending, offset, prefetchSerial=0
let staged,clientId,reported='',revision,serverRevision,relayImage,decoding=false,lastReport=0
const relays=new Map()
let compositor,gpuStarted=false,editorDirty=true
// The editor and the next-step view never overlap. Share one GPU device and
// keep the live output on its own canvas so a preview cannot change the air.

const singleTile=[1,1,1]
const frameSources=new Map()
const heldVideos=new Set()
async function attachRenderer(reuse=false){
 const engine=params.get('engine')
 if(engine==='canvas')return
 if(!gpuStarted){
  gpuStarted=true
  try{
   compositor=await (await import('./compositor.js')).initialize(engine)
  }catch(e){console.warn('ReArena GPU unavailable',e)}
 }
 if(!compositor||!$('#live'))return
 compositor.canvas.id='live'
 if(reuse&&compositor.canvas.lastScene===live&&compositor.canvas.lastOutput===live?.screens[oi]){
  $('#live').replaceWith(compositor.canvas)
 }else{
  compositor.invalidate()
  $('#live').incomplete=true
 }
}
const changesEveryFrame=l=>l.visible&&(['video','art','live','playlist'].includes(l.kind)||hasAnimation(l)||/\.(gif|webp|apng)$/i.test(l.name))
const tile=(params.get('tile')||'').split(',')
const bounded=(v,max)=>Math.min(max,Math.max(1,Math.floor(Number(v))||1))
tile[0]=bounded(tile[0],256);tile[1]=bounded(tile[1],256);tile[2]=bounded(tile[2],tile[0]*tile[1])
const bezel=(params.get('bezel')||'').split(',').map(n=>Math.max(0,Math.min(8192,Math.floor(+n)||0)))
function panelRect(width,height,grid){
 const [cols,rows,part]=grid
 const dx=Math.min(bezel[0]||0,Math.max(0,(width-cols)/Math.max(1,cols-1)))
 const dy=Math.min(bezel[1]||0,Math.max(0,(height-rows)/Math.max(1,rows-1)))
 const sw=(width-dx*(cols-1))/cols,sh=(height-dy*(rows-1))/rows
 return [((part-1)%cols)*(sw+dx),Math.floor((part-1)/cols)*(sh+dy),sw,sh]
}
let lastTime=0,rtt=0,skew=0,sampled=-Infinity,late=0,drift=0,awaitingFrame,pendingJoin,lastSent=-Infinity
function studioTime(){
 if(offset==null)return 0
 return lastTime=Math.max(lastTime,performance.now()+offset)
}
async function syncTime(){
 // Estimate the clock at the midpoint of the shortest round trip.
 // Neither a local wall-clock adjustment nor a new sample may rewind playback.
 let best=Infinity,candidate
 try{
  for(let i=0;i<3;i++){
   const sent=performance.now()
   const res=await checked('/time?key='+info.key,{cache:'no-store',signal:AbortSignal.timeout(1800)})
   const server=Number(await res.text()),received=performance.now()
   if(server>0&&received-sent<best){
    best=received-sent;candidate=server-(sent+received)/2
    if(offset==null)offset=candidate
   }
  }
 }catch{}finally{
  if(candidate!=null){
   sampled=performance.now();rtt=best
   const diff=candidate-offset
   skew=Math.ceil(best/2+Math.abs(diff))
   offset+=Math.abs(diff)>20?diff:diff*.5
  }
  setTimeout(syncTime,candidate==null?500:2000)
 }
}
function warmup(){
 const next=new Set()
 // Dynamic titles arrive as separate media. Retain everything needed for
 // an on-air scene and either side of the next synchronized transition.
 const keep=new Set()
 for(const scene of [live,pending,staged])for(const l of scene?.screens?.[oi]?.layers||[]){
  if(l.asset)keep.add(l.asset)
  for(const item of l.items||[])if(item.asset)keep.add(item.asset)
 }
 for(const asset of sources.keys())if(!keep.has(asset))sources.delete(asset)
 for(const sc of [pending,staged])for(const raw of sc?.screens[oi]?.layers||[]){
  const l=firstMedia(raw)
  if(!l.asset||!l.visible)continue
  const key=l.id+l.asset
  next.add(key)
  if(warm.has(key)||sources.has(l.asset)||videos.has('out'+key))continue
  const m=l.kind==='video'?document.createElement('video'):new Image()
  m.muted=true;m.playsInline=true;m.preload='auto'
  m.src='/'+l.asset+'?key='+info.key
  warm.set(key,m)
 }
 for(const [key,m] of warm)if(!next.has(key)){m.removeAttribute('src');warm.delete(key)}
}
function firstMedia(l){
 const first=l.kind==='playlist'&&l.items?.[0]
 return first?{id:l.id,asset:first.asset,visible:l.visible,kind:first.video?'video':'image'}:l
}
function readiness(sc,stage){
 const s=sc?.screens[oi]
 if(!s)return 'blank'
 let missing=false
 for(const raw of s.layers){
  const l=stage?firstMedia(raw):raw
  if(!l.visible||!l.asset)continue
  const key=l.id+l.asset
  const media=sources.get(l.asset)||videos.get('out'+key)||warm.get(key)
  if(media?.error||(media instanceof Image&&media.complete&&!media.naturalWidth))return 'error'
  if(!media||(l.kind==='video'?media.readyState<2:!media.complete||!media.naturalWidth))missing=true
 }
 return stage?(missing?'loading':'ready'):(missing?'relay':'local')
}
function report(play){
 const now=performance.now()
 if(!clientId||now-lastReport<100)return
 lastReport=now
 const engine=$('#live').dataset.engine||'canvas'
 const query=new URLSearchParams({client:clientId,key:info.key,revision:staged?.revision,stage:readiness(staged,true),start:live?.start,play,engine}).toString()
 if(query===reported&&now-lastSent<950)return
 reported=query;lastSent=now
 const delay=awaitingFrame==null?late:Math.max(0,studioTime()-awaitingFrame)
 const metrics=new URLSearchParams({activation:live?.activateAt??live?.start,late:Math.ceil(delay),
  drift:Math.ceil(drift),skew:now-sampled<5000?skew:'unknown',rtt:Math.ceil(rtt)})
 drift=0
 checked('/report?'+query+'&'+metrics,{method:'POST'}).catch(()=>{if(reported===query)reported=''})
}
async function receiveFrame(msg){
 if(decoding||msg.start!==live?.start)return
 decoding=true
 try{
  const img=new Image()
  img.src='data:image/jpeg;base64,'+msg.frame
  await img.decode()
  if(live?.start===msg.start)relayImage=img
 }catch{}finally{decoding=false}
}

function inputFrame(l,admin){
 const m=admin?devices.get(l.feedId)?.video:feeds.receive(l.feedId)
 if(!m||m.readyState<2)return
 const w=m.videoWidth||m.naturalWidth,h=m.videoHeight||m.naturalHeight
 if(!w||!h)return
 // Crop to cover, keeping the camera's pixel aspect ratio inside the frame.
 const ratio=l.w/l.h,sw=Math.min(w,h*ratio),sh=Math.min(h,w/ratio)
 let canvas=textures.get(l)
 if(!canvas){canvas=document.createElement('canvas');textures.set(l,canvas)}
 const width=Math.max(1,Math.round(sw)),height=Math.max(1,Math.round(sh))
 if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
 const c=canvas.getContext('2d')
 c.save()
 if(l.mirror){c.translate(width,0);c.scale(-1,1)}
 c.drawImage(m,(w-sw)/2,(h-sh)/2,sw,sh,0,0,width,height)
 const stroke=Math.max(0,Math.min(35,l.border||0))/100*Math.min(width,height)
 if(stroke){
  c.strokeStyle=l.color;c.lineWidth=2*stroke;c.beginPath()
  if(l.mask==='ellipse')c.ellipse(width/2,height/2,width/2,height/2,0,0,Math.PI*2)
  else if(l.mask==='round')c.roundRect(0,0,width,height,Math.min(width,height)*.15)
  else if(l.mask==='polygon'){for(const [x,y] of l.points)c.lineTo(x*width,y*height);c.closePath()}
  else c.rect(0,0,width,height)
  c.stroke()
 }
 c.restore()
 return canvas
}

// Each member plays once. The layer's loop flag applies to the whole sequence.
export function playlistFrame(l,slot,t,source){
 const items=l.items
 if(!items?.length)return
 if(Number.isInteger(l.slide)){const item=items[l.slide];return item&&source({id:l.id,asset:item.asset,kind:"image"},slot,0)}
 const length=items.reduce((sum,item)=>sum+item.duration,0)
 if(!(length>0))return
 let local=Math.max(0,t)
 if(l.loop)local%=length
 for(const item of items){
  if(local<item.duration||item===items.at(-1)){
   return source({asset:item.asset,id:l.id,name:l.name,kind:item.video?'video':'image',loop:false},slot,Math.min(local,item.duration))
  }
  local-=item.duration
 }
}


function art(c,w,h,color,t){
 const g=c.createLinearGradient(0,0,0,h)
 ;['#161434','#623bb0',color,'#251845'].forEach((v,i)=>g.addColorStop([0,.36,.69,1][i],v))
 c.fillStyle=g;c.fillRect(0,0,w,h)
 c.fillStyle=color;c.beginPath();c.arc(w*.71,h*.40,h*.235,0,7);c.fill()
 for(let j=0;j<6;j++){
  c.beginPath();c.moveTo(0,h)
  for(let i=0;i<=200;i++){
   const x=i/200
   c.lineTo(x*w,h*(.50+j*.076+.09*Math.sin(x*6+j+t*.13)+.03*Math.sin(x*19+j*3)+.009*Math.cos(x*52+j)))
  }
  c.lineTo(w,h);c.fillStyle=['#984fa2','#733ba0','#512c87','#342462','#211944','#13132e'][j];c.fill()
 }
}
function source(l,slot,t,paused=false){
 if(l.kind==='live')return inputFrame(l,admin)
 if(l.transport){
  const {pos,playing,at}=l.transport
  paused=!playing
  t=Math.max(0,pos+(playing?Math.max(0,studioTime()-at)/1000:0))
 }else if(l.manualStart===true){
  paused=true
  t=0
 }
 if(l.kind==='playlist')return playlistFrame(l,slot,t,(item,s,local)=>source(item,s,local,paused))
 const video=l.kind==='video', id=l.asset, k=video?slot+l.id+id:id, map=video?videos:sources
 if(!map.has(k)){
  const prepared=warm.get(l.id+id)
  const m=prepared||(video?document.createElement('video'):new Image())
  if(video){m.muted=true;m.playsInline=true;m.preload='auto'}
  if(admin)m.onerror=()=>toast(tr('Не удалось декодировать')+' '+l.name)
  if(prepared)warm.delete(l.id+id)
  else m.src=assets.get(id)?.url||'/'+id+'?key='+info.key
  map.set(k,m)
 }
 const m=map.get(k)
 if(video){
  m.used=true
  if(slot==='edit'||slot==='next')heldVideos.add(m)
  if(slot.startsWith('relay'))m.lastRelay=performance.now()
  if(!Number.isFinite(m.duration)&&!m.videoWidth)return
  const pos=l.loop?t%m.duration:Math.min(t,m.duration)
  const run=!paused&&slot!=='map'&&slot!=='next'&&(slot!=='edit'||playing)&&pos<m.duration
  m.loop=l.loop
  const now=performance.now()
  const error=Math.abs(m.currentTime-pos)
  // A late join must not flash frame zero before the seek completes.
  if(!m.presented&&m.readyState>=2&&error>.04&&!m.corrected){
   m.corrected=now
   m.currentTime=pos
   return
  }
  if(!m.presented&&m.seeking)return
  // Once on air, submit the decoded frame before a corrective seek drops
  // readyState, and give the decoder a chance to resume between attempts.
  if(Number.isFinite(error))drift=Math.max(drift,error*1000)
  if(!m.seeking&&error>(run?.04:.025)){
   if(!run)m.currentTime=pos
   else if(m.readyState>=2&&(!m.corrected||now-m.corrected>160)){
    m.corrected=now
    queueMicrotask(()=>{if(m.readyState>=2&&!m.seeking)m.currentTime=pos})
   }
  }
  if(run&&m.paused)m.play().catch(()=>{})
  if(!run&&!m.paused)m.pause()
  if(m.readyState<2||(!run&&m.seeking))return
  m.presented=true
 }else if(!m.complete||!m.naturalWidth)return
 return m
}
function draw(canvas,s,t,slot='edit'){
 if(!canvas)return
 const viewport=slot==='out'?tile:singleTile
 const [cols,rows,part]=viewport
 const scale=s?(slot.startsWith('relay')?Math.min(1,960/s.w,540/s.h):Math.min(1,(slot==='out'?16384:Math.max(640,canvas.clientWidth*devicePixelRatio))/s.w,16384/s.h)):1
 const [left,top,sw,sh]=panelRect(s?.w||640,s?.h||360,viewport)
 const w=s?Math.max(1,Math.round(sw*scale)):640,h=s?Math.max(1,Math.round(sh*scale)):360
 // Hold the last complete picture until all media or a relay frame is available.
 const interactive=slot==='edit'||(slot==='next'&&canvas.id==='next')
 if(interactive)heldVideos.clear()
 const renderer=interactive?workbench:(slot==='show'||slot==='out'?compositor:null)
 const frames=(slot==='out'||renderer)&&s?frameSources:null
 let waiting=false
 if(frames){
  frames.clear()
  for(const l of s.layers){
   if(!l.visible||(!l.asset&&l.kind!=='live'&&l.kind!=='playlist'))continue
   const m=source(l,slot,t)
   if(!m&&l.kind!=='live')waiting=true
   frames.set(l.id,m)
  }
  if(waiting&&!relayImage&&!interactive)return false
 }
 if(renderer){
  try{
   renderer.draw(s,w,h,[cols,rows,part,left,top,sw,sh],t,frames,waiting?relayImage:null,slot==='edit'?changedLayer:null)
   if(canvas!==renderer.canvas){
    renderer.canvas.id=canvas.id
    renderer.canvas.incomplete=true
    renderer.canvas.painted=false
    canvas.replaceWith(renderer.canvas)
   }
   return !waiting
  }catch(e){
   console.warn('ReArena GPU fallback',e)
   const next=document.createElement('canvas')
   next.id=canvas.id;canvas.replaceWith(next);canvas=next
   if(interactive)workbench=null
   else compositor=null
  }
 }
 const c=canvas.getContext('2d',{alpha:false})
 canvas.dataset.engine='canvas'
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
 if(waiting&&!interactive){
  const sx=relayImage.width/s.w,sy=relayImage.height/s.h
  c.drawImage(relayImage,left*sx,top*sy,sw*sx,sh*sy,0,0,w,h)
  return false
 }
 c.fillStyle=s?.bg||'black';c.fillRect(0,0,w,h)
 if(!s)return
 c.save();c.scale(w/sw,h/sh);c.translate(-left,-top)
 let complete=true
 for(const raw of s.layers){
  if(!raw.visible)continue
  const l=at(raw,t),{x,y,w,h}=l
  c.save();c.translate(x+w/2,y+h/2);c.rotate(l.rotation*Math.PI/180);c.translate(-w/2,-h/2)
  c.save();c.globalAlpha=l.opacity/100;c.fillStyle=l.color
  c.beginPath()
  if(l.mask==='polygon'){
   for(const [a,b] of l.points)c.lineTo(a*w,b*h)
   c.closePath()
  }else if(l.mask==='ellipse')c.ellipse(w/2,h/2,w/2,h/2,0,0,7)
  else if(l.mask==='round')c.roundRect(0,0,w,h,Math.min(w,h)*.15)
  else c.rect(0,0,w,h)
  c.clip()
  if(l.kind==='text'){
   drawLayerText(c,l,w,h,frames?.get(l.id))
  }else if(l.kind==='rect')c.fillRect(0,0,w,h)
  else if(l.kind==='art')art(c,w,h,l.color,t)
  else {const m=keyed(raw,frames?frames.get(l.id):source(raw,slot,t));if(m)c.drawImage(m,0,0,w,h);else if(l.kind!=='live')complete=false}
  c.restore()
  c.restore()
 }
 c.restore()
 return complete
}

// A diagnostic link is opt-in. The local renderer keeps playing underneath
// so the receiver can return to program instantly without reloading media.
let stopDiagnostic
export function diagnostic(mode){
 stopDiagnostic?.()
 if(mode!=='grid'&&mode!=='clock')return
 const canvas=document.createElement('canvas'),button=document.createElement('button')
 canvas.id='calibration'
 canvas.style.cssText='position:fixed;inset:0;background:#000;pointer-events:none'
 button.textContent=tr('К эфиру · Пробел')
 document.body.prepend(canvas)
 $('#controls').append(button)
 function close(){
  stopDiagnostic=null
  canvas.remove();button.remove()
  document.removeEventListener('keydown',keyDown)
  const url=new URL(location.href)
  url.searchParams.delete('calibration')
  history.replaceState(null,'',url)
 }
 stopDiagnostic=close
 function keyDown(e){if(e.code==='Space'){e.preventDefault();close()}}
 document.addEventListener('keydown',keyDown)
 button.onclick=close
 const g=canvas.getContext('2d',{alpha:false})
 function paint(){
  if(!canvas.isConnected)return
  requestAnimationFrame(paint)
  if(document.hidden)return
  const screen=live?.screens[oi]
  const width=screen?.w||innerWidth*devicePixelRatio*tile[0]+(bezel[0]||0)*(tile[0]-1)
  const height=screen?.h||innerHeight*devicePixelRatio*tile[1]+(bezel[1]||0)*(tile[1]-1)
  const [x,y,w,h]=panelRect(width,height,tile)
  const scale=Math.min(1,8192/w,8192/h)
  const W=Math.max(1,Math.round(w*scale)),H=Math.max(1,Math.round(h*scale))
  if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
  g.setTransform(W/w,0,0,H/h,0,0)
  const unit=Math.max(w/W,h/H),size=Math.min(w/18,h/7)
  const line=(x1,y1,x2,y2,c,weight=1)=>{
   g.strokeStyle=c;g.lineWidth=weight*unit
   g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke()
  }
  g.fillStyle='#121720';g.fillRect(0,0,w,h)
  g.textAlign='center';g.textBaseline='middle'
  g.font=size+'px monospace'
  if(mode==='grid'){
   const grid=n=>n%500?'#41546c':'#48d7fd'
   for(let xx=Math.ceil(x/100)*100;xx<=x+w;xx+=100)line(xx-x,0,xx-x,h,grid(xx))
   for(let yy=Math.ceil(y/100)*100;yy<=y+h;yy+=100)line(0,yy-y,w,yy-y,grid(yy))
   line(-x,-y,width-x,height-y,'#ff8080',2)
   line(width-x,-y,-x,height-y,'#ff8080',2)
   g.strokeStyle='white';g.beginPath();g.arc(width/2-x,height/2-y,Math.min(width,height)*.4,0,Math.PI*2);g.stroke()
   g.strokeStyle='#7fff89';g.strokeRect(unit,unit,w-2*unit,h-2*unit)
   g.fillStyle='white';g.fillText((oi+1)+' / '+tile[2],w/2,h/2)
   g.fillStyle='#48d7fd';g.font=size*.42+'px monospace'
   g.fillText(width+' × '+height+'    X '+(bezel[0]||0)+'  Y '+(bezel[1]||0),w/2,h/2+size)
  }else{
   const now=typeof studioTime==='function'?studioTime():Date.now()-(offset||0)
   g.fillStyle=now%1000<120?'white':'#2e2e2e'
   g.fillRect(w*.1,h*.4575,w*.8,h*.085)
   g.fillStyle='white';g.fillText(new Date(now).toISOString().slice(11,23),w/2,h/2-size*1.35)
   g.fillStyle='#48d7fd';g.font=size*.46+'px sans-serif'
   g.fillText('UTC    /    '+tr('Выход')+' '+(oi+1)+'    /    '+tr('Панель')+' '+tile[2],w/2,h/2+size*1.35,w*.96)
  }
 }
 paint()
}
if(info.key&&['grid','clock'].includes(params.get('calibration')))diagnostic(params.get('calibration'))

async function checked(url,options){
 const r=await fetch(url,options)
 if(!r.ok)throw Error(tr('Ошибка сервера')+' '+r.status)
 return r
}

function air(){}
function connect(){
 stream?.close()
 syncTime().catch(()=>{})
 const label=tr('Выход')+' '+(oi+1)+' · '+window.screen.width+'×'+window.screen.height+(window.screen.isExtended?' · '+tr('несколько мониторов'):'')+(tile[0]*tile[1]>1?' · '+tr('Панель')+' '+tile[2]:'')
 stream=new EventSource('/events?'+(admin?'admin='+admin:'key='+info.key+'&out='+oi+'&label='+encodeURIComponent(label)))
 stream.onmessage=e=>{
  const msg=JSON.parse(e.data)
  if(msg.frame){receiveFrame(msg);return}
  if(msg.client){clientId=msg.client;reported=''}
  if('live'in msg){
   // A short exit may already be due between two animation frames.
   // Promote it before queuing the next scene, unless it was superseded.
   activatePending(studioTime())
   pending=msg.live
   pendingJoin=!!msg.client
   if(!pending){live=null;relayImage=null;awaitingFrame=null;late=0}
   air()
  }
  if(mode==='out'){
   if('preload'in msg)staged=msg.preload
   warmup()
  }

 }
 stream.onerror=()=>toast(tr('Нет связи с сервером'))
}

function tick(sc,t,nowMs){const p=sc.phases,d=sc.duration;if(!p?.enabled)return sc.loop?t%d:Math.min(d,t);const a=Math.min(d,p.entry),b=Math.max(a,d-p.exit);if(sc.exitAt!=null&&nowMs>=sc.exitAt)return Math.min(d,b+(nowMs-sc.exitAt)/1000);return t<a?t:p.idleLoop&&b>a?a+(t-a)%(b-a):Math.min(t,b)}
function activatePending(nowMs){
 if(pending&&offset!=null&&nowMs>=(pending.activateAt??pending.start)){
  const target=pending.activateAt??pending.start
  awaitingFrame=pendingJoin&&target<nowMs?nowMs:target
  live=pending;pending=null;relayImage=null;late=drift=0;air()
 }
}
function renderFrame(){requestAnimationFrame(renderFrame);if(document.hidden)return;const nowMs=studioTime()
 activatePending(nowMs)
 const t=live&&!live.black?tick(live,Math.max(0,(nowMs-live.start)/1000),nowMs):0

  const canvas=$('#live'),output=live?.screens[oi]
  if(canvas.lastScene!==live||canvas.lastOutput!==output||canvas.animated||canvas.incomplete||compositor?.lost()){
   if(canvas.lastOutput!==output)canvas.animated=output?.layers.some(changesEveryFrame)
   canvas.incomplete=draw(canvas,output,t,mode)===false
   canvas.lastScene=live;canvas.lastOutput=output
  }

 if(awaitingFrame!=null&&!canvas.incomplete){
  late=Math.max(0,studioTime()-awaitingFrame)
  awaitingFrame=null;reported=''
 }
 const state=readiness(live,false);$('#live').dataset.play=state;report(state)
 const now=performance.now();for(const [k,v] of videos){
  if(!v.used&&heldVideos.has(v))continue
  if(!v.used&&(!v.lastRelay||now-v.lastRelay>500)){v.pause();v.removeAttribute('src');v.load();videos.delete(k)}
  else v.used=false
 }
}

$('#full').onclick=async()=>{
 try{await document.documentElement.requestFullscreen()}catch{toast(tr('Полноэкранный режим недоступен'))}
}
if(info.key){connect();attachRenderer();requestAnimationFrame(renderFrame)}
else{$('#full').remove();$('#toast').hidden=false;$('#toast').textContent=tr('Откройте ссылку выхода из ReArena Studio.')}
