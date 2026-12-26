import {drawLayerText} from './compositor.js'
import {createLiveControls} from './live-controls.js'
import {sceneClock,exitDuration,validatePhases} from './animation.js'
import {mountGuides} from './guides.js'
import {openOverview} from './overview.js'
import {transferLayer,pasteLayer,syncLinked} from './links.js'
import {keyed} from './chroma.js'
import {bindCommands} from './commands.js'
import {initInputs,syncInputs,resetInputs,inputFrame,connected,disconnect,addSource,sourcesMenu} from './inputs.js'
import {playlistFrame} from './playlist.js'
import {props,at,ensureTracks,trackOf,hasAnimation,setTrackKey,removeTrackKey,validateAnimation} from './animation.js'
import {createTimeline} from './timeline.js'
import {mountScreens} from './screens.js'
import {studioUI} from './studio.js'
const $=s=>document.querySelector(s), main=$('main'), dialog=$('dialog')
const params=new URLSearchParams(location.search), admin=params.get('admin')
const uid=()=>crypto.randomUUID(), copy=structuredClone
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const logo='<div class="logo">ReArena</div>'
const btn=(a,t,c='')=>`<button class="${c}" data-act="${a}">${t}</button>`
const row=(...a)=>'<div class="row">'+a.join('')+'</div>'
const list=(a,i,action,label)=>a.map((v,j)=>btn(action+' '+j,'<small>'+String(j+1).padStart(2,'0')+'</small><span>'+esc(label(v,j))+'</span>','item '+(i===j?'active':''))).join('')
let timer
function toast(t){clearTimeout(timer);$('#toast').textContent=t;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,3200)}
function modal(t){dialog.innerHTML=t+'<hr>'+btn('close','Закрыть');dialog.showModal()}
function field(k,title,value,type='text',extra=''){
 return `<label>${title} <input data-field="${k}" type="${type}" ${type==='checkbox'?(value?'checked':''):'value="'+esc(value)+'"'} ${extra}></label>`
}
let info, project, si=0,oi=0,li=0,qi=0,mode='home',dirty=false,playing=false,time=0,last=0,live,clients=[],drag,stream
const assets=new Map(), ready=new Map(), sources=new Map(), videos=new Map(), warm=new Map()
const studio=studioUI({action,esc,field,toast,assets})
const studioNow=()=>Date.now()-(offset||0)
const controls=createLiveControls({get:()=>({live,oi,project,qi,preview}),publish:sc=>publish(sc,false),register:blob=>register(blob),makeLayer,toast,syncLinked,admin,now:studioNow,refresh:()=>show()})
const timeline=createTimeline({
 toast,read:()=>({scene:scene(),screen:screen(),duration:scene().duration,selected:li,time,playing}),
 at,fit,
 seek(t,index,finish){
  const switched=li!==index
  playing=false;li=index;time=t;editorDirty=true
  if(finish)inspector()
  else if(switched)inspector(false)
  else syncPoseFields()
  updateTime()
 },
 action:name=>action(name).catch(error=>toast(error.message)),
 begin:()=>beginLayerEdit(),
 invalidate:()=>invalidateEditor(null),
 commit:snapshot=>{dirty=true;commitLayerEdit(snapshot)}
})
let pending, offset, prefetchSerial=0
let staged,clientId,reported='',revision,serverRevision,relayImage,decoding=false,lastReport=0
const relays=new Map()
let compositor,gpuStarted=false,editorDirty=true
// The editor and the next-step view never overlap. Share one GPU device and
// keep the live output on its own canvas so a preview cannot change the air.
let workbench,workbenchStarted=false,changedLayer
async function prepareWorkbench(){
 const engine=params.get('engine')
 if(workbenchStarted||engine==='canvas')return
 workbenchStarted=true
 try{
  workbench=await (await import('./compositor.js')).initialize(engine)
  editorDirty=true
  if($('#next'))$('#next').dirty=true
 }catch(e){console.warn('ReArena editor GPU unavailable',e)}
}
function invalidateEditor(geometry){
 editorDirty=true
 if(!geometry||(changedLayer&&changedLayer!==geometry))workbench?.invalidate()
 changedLayer=geometry
}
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
const tile=(params.get('tile')||'1,1,1').split(',').map(x=>Math.max(1,Math.floor(+x)||1))
async function syncTime(){
 let best=Infinity
 for(let i=0;i<4;i++){
  const sent=Date.now(),server=Number(await (await checked('/time?key='+info.key)).text()),received=Date.now()
  if(received-sent<best){best=received-sent;offset=(sent+received)/2-server}
 }
}
function warmup(){
 const next=new Set()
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
 if(query===reported)return
 reported=query
 checked('/report?'+query,{method:'POST'}).catch(()=>{if(reported===query)reported=''})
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
function relayFrames(now,t){
 const wanted=new Set(clients.filter(c=>c.play==='relay'||c.play==='error').map(c=>c.out))
 for(const id of relays.keys())if(!wanted.has(id))relays.delete(id)
 for(const id of wanted){
  const s=live?.screens[id]
  if(!s)continue
  if(!relays.has(id))relays.set(id,{canvas:document.createElement('canvas'),last:0})
  const job=relays.get(id),start=live.start
  if(job.busy||now-job.last<100)continue
  job.last=now
  if(!draw(job.canvas,s,t,'relay'+id))continue
  job.busy=true
  job.canvas.toBlob(async blob=>{
   try{
    if(blob&&live?.start===start&&relays.get(id)===job)
     await fetch('/frame?admin='+admin+'&start='+start+'&out='+id,{method:'POST',body:blob})
   }catch{}finally{job.busy=false}
  },'image/jpeg',.72)
 }
}
const scene=()=>project.scenes[si], screen=()=>scene().screens[oi], layer=()=>screen().layers[li]
const base=(w=1920,h=1080)=>({name:'Экран 1',w,h,bg:'#14122e',layers:[]})
const newScene=n=>({id:uid(),name:'Сцена '+n,duration:10,loop:true,screens:[base()]})
function makeLayer(kind,s){
 return {id:uid(),kind,name:({text:'Текст',rect:'Фигура',art:'Горизонт'})[kind]||'Медиа',x:s.w*.15,y:s.h*.35,w:s.w*.7,h:s.h*.3,opacity:100,rotation:0,color:'#ffffff',text:'Ваш текст',dynamic:kind==='text',visible:true,loop:true,mask:'none',keys:[]}
}
function demo(){
 const p={name:'Орбита',scenes:[],cues:[]}
 for(const [name,title,sub,color] of [['Открытие','ОРБИТА','01    /    ФЕСТИВАЛЬ СВЕТА','#ffc190'],['Выступление','СИГНАЛ','02    /    ГЛАВНАЯ СЦЕНА','#acffcf'],['Финал','ДО ВСТРЕЧИ','03    /    СПАСИБО ЗА ВНИМАНИЕ','#ffcadd']]){
  const sc=newScene(1),s=sc.screens[0];sc.name=name
  const txt=(text,y,h)=>({...makeLayer('text',s),name:text,text,x:120,w:1680,y,h})
  const t=txt(title,390,260)
  t.keys=[{...pose(t),t:0,y:440,opacity:0},{...pose(t),t:1.2}]
  s.layers=[{...makeLayer('art',s),x:0,y:0,w:s.w,h:s.h,color,dynamic:true},t,txt(sub,675,50)]
  p.scenes.push(sc);p.cues.push({id:sc.id,values:{}})
 }
 return p
}
function pose(l){return Object.fromEntries(props.map(k=>[k,l[k]]))}
function keyframe(l,v){
 for(const p of props)setTrackKey(l,p,+time.toFixed(2),v[p])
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
 if(slot==='show'||slot==='out'||slot.startsWith('relay')){
 if(l.transport){
 const {at,pos,playing}=l.transport;paused=!playing;t=pos+(playing?Math.max(0,studioNow()-at)/1000:0)
 }else if(l.manualStart){t=0;paused=true}
 }
 if(l.kind==='live')return inputFrame(l,admin)
 if(l.kind==='playlist')return playlistFrame(l,slot,t,(item,s,local)=>source(item,s,local,paused))
 const video=l.kind==='video', id=l.asset, k=video?slot+l.id+id:id, map=video?videos:sources
 if(!map.has(k)){
  const prepared=warm.get(l.id+id)
  const m=prepared||(video?document.createElement('video'):new Image())
  if(video){m.muted=true;m.playsInline=true;m.preload='auto'}
  if(admin)m.onerror=()=>toast('Не удалось декодировать '+l.name)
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
  // Seeking drops readyState immediately. Submit the decoded frame first,
  // and give the decoder time to resume before correcting drift again.
  if(!m.seeking&&Math.abs(m.currentTime-pos)>(run?.15:.025)){
   if(!run)m.currentTime=pos
   else if(m.readyState>=2&&(!m.corrected||now-m.corrected>600)){
    m.corrected=now
    queueMicrotask(()=>{if(m.readyState>=2&&!m.seeking)m.currentTime=pos})
   }
  }
  if(run&&m.paused)m.play().catch(()=>{})
  if(!run&&!m.paused)m.pause()
  if(m.readyState<2||(!run&&m.seeking))return
 }else if(!m.complete||!m.naturalWidth)return
 return m
}
function draw(canvas,s,t,slot='edit'){
 if(!canvas)return
 const viewport=slot==='out'?tile:singleTile
 const [cols,rows,part]=viewport
 const scale=s?(slot.startsWith('relay')?Math.min(1,960/s.w,540/s.h):Math.min(1,(slot==='out'?16384:Math.max(640,canvas.clientWidth*devicePixelRatio))/s.w,16384/s.h)):1
 const w=s?Math.max(1,Math.round(s.w*scale/cols)):640,h=s?Math.max(1,Math.round(s.h*scale/rows)):360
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
   renderer.draw(s,w,h,viewport,t,frames,waiting?relayImage:null,slot==='edit'?changedLayer:null)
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
  const sw=relayImage.width/cols,sh=relayImage.height/rows
  c.drawImage(relayImage,((part-1)%cols)*sw,Math.floor((part-1)/cols)*sh,sw,sh,0,0,w,h)
  return false
 }
 c.fillStyle=s?.bg||'black';c.fillRect(0,0,w,h)
 if(!s)return
 c.save();c.translate(-((part-1)%cols)*w,-Math.floor((part-1)/cols)*h);c.scale(w*cols/s.w,h*rows/s.h)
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
function tick(sc,t){return sc.loop?t%sc.duration:Math.min(sc.duration,t)}
function renderFrame(now){
 requestAnimationFrame(renderFrame)
 if(document.hidden&&(!admin||!project))return
 if(admin&&project)syncInputs(project,live)
 if(mode==='edit'){
  if(playing){
   time=tick(scene(),time+(now-last)/1000)
   if(time>=scene().duration)playing=false
   updateTime()
  }
  if(playing||editorDirty||workbench?.lost()){
   const complete=draw($('#edit'),screen(),time,'edit')
   changedLayer=null
   updateSelection()
   const badge=$('#editorEngine')
   const engine=$('#edit').dataset.engine
   if(badge.dataset.engine!==engine){
    badge.dataset.engine=engine
    badge.textContent=({webgpu:'Rust · WebGPU',webgl:'Rust · WebGL 2',canvas:'Canvas 2D'})[engine]
   }
   editorDirty=!complete||playing||screen().layers.some(l=>l.visible&&(l.kind==='live'||/\.(gif|webp|apng)$/i.test(l.name)))
  }
 }
 last=now
 const nowMs=Date.now()-(offset||0)
 if(pending&&nowMs>=(pending.activateAt??pending.start)){live=pending.black?null:pending;pending=null;relayImage=null;air();if(mode==="show")controls.mount()}
 const t=live?sceneClock(live,(nowMs-live.start)/1000,nowMs):0
 if(mode==='show'){
  const timer=$('#airTime'),frame=Math.floor(t*25)
  if(timer&&timer.frame!==frame){
   timer.frame=frame
   timer.textContent=[Math.floor(frame/1500),Math.floor(frame/25)%60,frame%25].map(n=>String(n).padStart(2,'0')).join(':')
  }
 }
 if(admin&&live&&(clients.length||relays.size))relayFrames(now,t)
 if(mode==='show'||mode==='out'){
  const canvas=$('#live'),output=live?.screens[oi]
  if(canvas.lastScene!==live||canvas.lastOutput!==output||canvas.animated||canvas.incomplete||compositor?.lost()){
   if(canvas.lastOutput!==output)canvas.animated=output?.layers.some(changesEveryFrame)
   canvas.incomplete=draw(canvas,output,t,mode)===false
   canvas.lastScene=live;canvas.lastOutput=output
  }
  if(mode==='show'){
   const next=$('#next'),s=preview?.screens[oi]
   if(!next.painted||s?.layers.some(l=>l.kind==='live'&&l.visible)||next.scene!==s||next.dirty||workbench?.lost()){
    next.scene=s;next.painted=true
    next.dirty=draw(next,s,1.5,'next')===false
   }
  }
  else if(!pending){
   const state=readiness(live,false)
   if(state==='local')relayImage=null
   const active=$('#live')
   if(active.dataset.play!==state)active.dataset.play=state
   report(state)
  }
 }
 for(const [k,v] of videos){
  if(!v.used&&heldVideos.has(v))continue
  if(!v.used&&(!v.lastRelay||now-v.lastRelay>500)){v.pause();v.removeAttribute('src');v.load();videos.delete(k)}
  else v.used=false
 }
}
function header(){
 if(mode==='edit')return studio.header(project.name,clients.length)
 return '<header>'+logo+btn('home','Проекты')+field('p.name','',project.name)+'<div class="grow"></div>'+btn('edit','Редактор',mode==='edit'?'active':'')+btn('show','Сценарий',mode==='show'?'active':'')+btn('outputs','Экраны · <span id="count">'+clients.length+'</span>')+btn('save','Сохранить','primary')+'</header>'
}
let guides,menuState
function updateMenu(){
 if(!window.rearena?.nativeMenu)return
 const selected=mode==='edit'&&!!layer()
 if(mode+selected===menuState)return
 menuState=mode+selected
 window.ipc.postMessage(JSON.stringify({type:'menu-state',mode,selected}))
}
let updateState
function renderUpdates(){
 const box=document.getElementById('desktop-updates')
 if(!box||!updateState)return
 const {enabled,status,version}=updateState
 const labels={checking:'Проверка и загрузка…',current:'Установлена последняя версия',ready:'Обновление при выходе',error:'Ошибка проверки или загрузки',failed:'Обновление не установлено'}
 box.hidden=false
 box.querySelector('input').checked=enabled
 box.querySelector('small').textContent=enabled?(labels[status]||''):''
 box.querySelector('b').textContent=enabled&&version?' v'+version:''
 box.querySelector('button').hidden=!enabled||status==='ready'||status==='checking'
 box.querySelector('input').onchange=e=>requestUpdates({enabled:e.target.checked,check:e.target.checked})
 box.querySelector('button').onclick=()=>requestUpdates({check:true})
}
function requestUpdates(data){
 window.ipc.postMessage(JSON.stringify({type:'updates',...data}))
}
function home(){
 mode='home';updateMenu()
 heldVideos.clear()
 main.innerHTML='<header class="startbar">'+logo+'<span>Studio</span><div class="grow"></div><small>'+(info.lan?'Сетевой режим':'Локальный режим')+'</small></header>'+
 '<div class="welcome"><div class="startmenu"><h1>Проекты</h1>'+
 btn('new','＋ &nbsp; Новый проект','primary')+btn('open','Открыть проект…')+
 (project?'<h3>Текущий проект</h3>'+btn('edit',esc(project.name)):'')+
 '<div class="grow"></div><small>ReArena Studio &nbsp; 0.4.2</small>'+
 (window.rearena?.operator?'<div id="desktop-updates" hidden><label><input type="checkbox"> <span>Автообновление</span></label><div><small></small><b></b></div><button>Проверить обновления</button></div>':'')+
 (window.rearena?'<button onclick="window.ipc.postMessage(JSON.stringify({type:\'help\'}))">Руководство &nbsp; F1</button>':'')+
 '</div><div class="startcontent"><h2>Знакомство с ReArena</h2>'+
 btn('demo','<canvas></canvas><div class="demolabel"><b>Орбита</b><small>Демо-проект &nbsp; / &nbsp; 3 сцены &nbsp; / &nbsp; 1920 × 1080</small><span>Открыть &nbsp; ↗</span></div>','democard')+
 '<p>Откройте демо, выберите слой и переместите его на холсте. Для показа перейдите в «Сценарий».</p></div></div>'
 renderUpdates()
 draw($('canvas'),demo().scenes[0].screens[0],2,'next')
}
let scenario=0
function enter(p){
 resetInputs()
 layerClipboard=null
 scenario=0
 p.others??=[];p.sequenceName??='Основной'
 for(const sc of p.scenes)for(const s of sc.screens)for(const l of s.layers)ensureTracks(l)
 project=p;si=oi=li=qi=time=0;dirty=false;playing=false;edit()
}
function edit(){
 mode='edit';drag=null;invalidateEditor()
 const s=screen(),sc=scene()
 main.innerHTML=header()+'<div class="editor">'+studio.toolbox()+studio.library(project,si,oi)+
 '<div class="center">'+studio.tabs(sc,oi)+'<div class="stage"><div id="artboard"><canvas id="edit"></canvas><svg id="selection" aria-hidden="true" hidden><g><rect id="bounds"/><rect id="handle"/><g id="controlPoints"><polygon id="outline"/></g></g></svg></div></div>'+studio.status(s)+timeline.markup()+'</div><section class="studio-inspector"></section></div>'
 const activeTab=$('.studio-tabs .active')
 if(activeTab)activeTab.parentElement.scrollLeft=Math.max(0,activeTab.offsetLeft-activeTab.parentElement.clientWidth+activeTab.offsetWidth)
 inspector();updateTime()
 mountTransformTools();prepareWorkbench()
 guides=mountGuides({screen:s,viewport,dirty:()=>{dirty=true},toast})
}

// Linked edits can change several screens. Record the scene's layer descriptors
// as a single transaction without copying any binary media or device streams.
const layerHistories=new WeakMap(),viewports=new WeakMap()
let transformSession=null,handMode=false,spacePan=false,spaceDragged=false,stageObserver
const handles=[[-1,-1,'nw'],[0,-1,'n'],[1,-1,'ne'],[1,0,'e'],[1,1,'se'],[0,1,'s'],[-1,1,'sw'],[-1,0,'w']]
function layerHistory(){
 const s=scene()
 if(!layerHistories.has(s))layerHistories.set(s,{undo:[],redo:[]})
 return layerHistories.get(s)
}
function beginLayerEdit(){
 if(mode!=='edit'||transformSession)return null
 return {scene:scene(),phases:copy(scene().phases??null),layers:copy(scene().screens.map(s=>s.layers)),oi,li,time,dirty}
}
function commitLayerEdit(snapshot,propagate=true){
 if(!snapshot||mode!=='edit'||snapshot.scene!==scene())return
 if(propagate)syncLinked(scene(),screen())
 if(JSON.stringify(scene().screens.map(s=>s.layers))===JSON.stringify(snapshot.layers)&&JSON.stringify(scene().phases??null)===JSON.stringify(snapshot.phases))return
 const h=layerHistory()
 h.undo.push(snapshot)
 if(h.undo.length>60)h.undo.shift()
 h.redo.length=0
 syncTransformTools()
}
function restoreLayers(snapshot,cancel=false){
 if(!snapshot||snapshot.scene!==scene()||snapshot.layers.length!==scene().screens.length)return
 playing=false
 if(snapshot.phases)scene().phases=copy(snapshot.phases);else delete scene().phases
 const switchScreen=oi!==snapshot.oi
 scene().screens.forEach((s,i)=>s.layers=snapshot.layers[i])
 oi=snapshot.oi
 li=snapshot.li;time=Math.min(snapshot.time,scene().duration)
 dirty=cancel?snapshot.dirty:true
 if(switchScreen){edit();return}
 invalidateEditor();inspector();updateTime();syncTransformTools()
}
function undoLayerEdit(redo=false){
 if(drag)return
 if(transformSession){finishTransform(false);return}
 const h=layerHistory(),from=redo?h.redo:h.undo,to=redo?h.undo:h.redo
 if(!from.length)return
 to.push(beginLayerEdit())
 restoreLayers(from.pop())
}
function finishTransform(apply=true){
 const before=transformSession
 if(!before)return
 transformSession=null
 if(apply)commitLayerEdit(before)
 else restoreLayers(before,true)
 syncTransformTools()
}
function syncTransformTools(){
 if(mode!=='edit')return
 const stage=$('.stage')
 if(!stage)return
 stage.classList.toggle('freeTransform',!!transformSession)
 stage.classList.toggle('handMode',handMode||spacePan)
 stage.classList.toggle('panning',drag?.kind==='pan')
 for(const [name,on] of [['moveTool',!handMode&&!transformSession],['handTool',handMode],['transform',!!transformSession]]){
  const button=$('[data-act="'+name+'"]')
  if(button){button.classList.toggle('active',on);button.setAttribute('aria-pressed',String(on))}
 }
 const h=layerHistory()
 for(const name of ['undo','redo']){
  const b=$('[data-act="'+name+'"]')
  if(b)b.disabled=!h[name].length&&!transformSession
 }
 const hint=$('#transformHint')
 if(hint)hint.textContent=transformSession?'Enter — применить · Esc — отменить':handMode||spacePan?'Перетащите холст':'Shift — пропорции · Alt — от центра'
}
function mountTransformTools(){
 const stage=$('.stage'),svg=$('#selection')
 stage.insertAdjacentHTML('beforeend','<canvas class="ruler axisX" aria-hidden="true"></canvas><canvas class="ruler axisY" aria-hidden="true"></canvas><div class="rulerOrigin"></div><div class="transformCommit"><button data-act="cancelTransform" title="Отменить (Esc)">✕</button><button data-act="acceptTransform" title="Применить (Enter)">✓</button></div>')
 const g=svg.firstElementChild
 g.insertAdjacentHTML('beforeend','<line id="rotationStem"/><circle id="rotateHandle"/><path id="pivot"/>')
 for(const [,,name] of handles){
  const rect=name==='se'?$('#handle'):document.createElementNS(svg.namespaceURI,'rect')
  rect.classList.add('resizeHandle')
  rect.dataset.handle=name
  if(name!=='se'){rect.id='handle-'+name;g.append(rect)}
 }
 stage.onpointerdown=startDrag
 stage.onpointermove=moveDrag
 stage.onpointerup=e=>endDrag(e,false)
 stage.onpointercancel=e=>endDrag(e,true)
 stage.onlostpointercapture=e=>endDrag(e,false)
 stage.onpointerleave=()=>{if(!drag)stage.style.cursor=''}
 stage.onwheel=e=>{
  e.preventDefault()
  if(!drag)zoomBoard(Math.pow(1.15,-Math.sign(e.deltaY)),e.clientX,e.clientY)
 }
 if($('#zoomLevel'))$('#zoomLevel').onclick=()=>transformAction('actualSize')
 stageObserver?.disconnect()
 stageObserver=new ResizeObserver(()=>{if(stage.isConnected)fit()})
 stageObserver.observe(stage)
 fit();syncTransformTools()
}
function setAttributes(el,fields){
 for(const [name,value] of Object.entries(fields))el.setAttribute(name,value)
}
function updateSelection(){
 const svg=$('#selection'),raw=layer()
 svg.toggleAttribute('hidden',playing||!raw?.visible)
 if(playing||!raw?.visible)return
 const s=screen(),l=at(raw,time),{x,y,w,h}=l
 const unit=s.w/Math.max(.001,$('#artboard').getBoundingClientRect().width)
 svg.setAttribute('viewBox','0 0 '+s.w+' '+s.h)
 svg.firstElementChild.setAttribute('transform',`translate(${x+w/2} ${y+h/2}) rotate(${l.rotation}) translate(${-w/2} ${-h/2})`)
 const square=(el,x,y,size)=>setAttributes(el,{x:x-size/2,y:y-size/2,width:size,height:size})
 setAttributes($('#bounds'),{x:0,y:0,width:w,height:h})
 for(const [dx,dy,name] of handles){
  square(svg.querySelector('[data-handle="'+name+'"]'),(dx+1)*w/2,(dy+1)*h/2,8*unit)
 }
 setAttributes($('#rotationStem'),{x1:w/2,y1:0,x2:w/2,y2:-24*unit})
 setAttributes($('#rotateHandle'),{cx:w/2,cy:-24*unit,r:4.5*unit})
 $('#pivot').setAttribute('d',`M${w/2-5*unit} ${h/2}h${10*unit}M${w/2} ${h/2-5*unit}v${10*unit}`)
 const group=$('#controlPoints')
 group.toggleAttribute('hidden',l.mask!=='polygon')
 if(l.mask!=='polygon')return
 $('#outline').setAttribute('points',l.points.map(([x,y])=>x*w+','+y*h).join(' '))
 while(group.childElementCount>l.points.length+1)group.lastElementChild.remove()
 l.points.forEach(([x,y],i)=>{
  let marker=group.children[i+1]
  if(!marker){
   marker=document.createElementNS(svg.namespaceURI,'rect')
   marker.setAttribute('class','point');group.append(marker)
  }
  square(marker,x*w,y*h,9*unit)
 })
}
function viewport(){
 const s=screen()
 if(!viewports.has(s))viewports.set(s,{zoom:1,x:0,y:0,scale:1})
 return viewports.get(s)
}
function zoomBoard(factor,x,y){
 const view=viewport(),board=$('#artboard').getBoundingClientRect()
 const zoom=Math.min(Math.max(8,1/view.base),Math.max(Math.min(.1,1/view.base),view.zoom*factor))
 const k=zoom/view.zoom
 view.x=(view.x+(x==null?0:(x-board.left-board.width/2)*(1-k)))
 view.y=(view.y+(y==null?0:(y-board.top-board.height/2)*(1-k)))
 view.zoom=zoom;fit()
}
function drawRulers(){
 const box=$('#artboard').getBoundingClientRect(),scale=viewport().scale
 const rough=58/scale,power=10**Math.floor(Math.log10(rough))
 const step=power*([1,2,5,10].find(v=>v*power>=rough)||10)
 for(const vertical of [false,true]){
  const el=$(vertical?'.ruler.axisY':'.ruler.axisX'),r=el.getBoundingClientRect()
  if(!r.width||!r.height)continue
  const length=vertical?r.height:r.width,start=vertical?box.top-r.top:box.left-r.left
  const dpr=window.devicePixelRatio||1
  const w=Math.round(r.width*dpr),h=Math.round(r.height*dpr)
  if(el.width!==w)el.width=w
  if(el.height!==h)el.height=h
  const c=el.getContext('2d')
  c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,r.width,r.height)
  c.font='10px "Segoe UI",sans-serif'
  if(vertical){c.translate(18,0);c.rotate(Math.PI/2)}
  const tick=step*scale/5
  for(let i=Math.ceil(-start/tick);i<=(length-start)/tick;i++){
   const x=Math.round(start+i*tick),major=i%5===0
   c.fillStyle=major?'#868991':'#5f626a'
   const y=vertical?0:major?8:14
   c.fillRect(x,y,1,major?10:4)
   if(major){c.fillStyle='#adb0b8';c.fillText(String(+(i*step/5).toFixed(3)),x+3,vertical?14:11)}
  }
 }
}
function fit(){
 if(mode==='show'){
  $('#next').dirty=true;$('#live').incomplete=true
  return
 }
 if(mode!=='edit')return
 editorDirty=true
 const el=$('.stage'),s=screen(),view=viewport()
 view.base=Math.min(Math.max(1,el.clientWidth-70)/s.w,Math.max(1,el.clientHeight-96)/s.h)
 view.scale=view.base*view.zoom
 const w=s.w*view.scale,h=s.h*view.scale
 Object.assign($('#artboard').style,{width:w+'px',height:h+'px',transform:`translate(${view.x}px,${view.y}px)`})
 const label=$('#zoomLevel')
 if(label)label.textContent=+(view.scale*100).toFixed(1)+'%'
 drawRulers()
 guides?.refresh()
}
window.onresize=fit
function updateTime(){timeline.tick()}
function syncPoseFields(){
 if(!layer())return
 const v=at(layer(),time)
 for(const p of props){
  const input=$('[data-field="l.'+p+'"]')
  if(input&&input!==document.activeElement)input.value=+v[p].toFixed(2)
 }
}
function inspector(updateRows=true){
 updateMenu()
 editorDirty=true
 const s=screen(),l=layer(),v=l&&at(l,time),el=$('section'),scroll=el.scrollTop
 const layerScroll=el.querySelector('.layer-list')?.scrollTop||0
 el.innerHTML=studio.inspector(s,li,v,connected(l))
 const layers=el.querySelector('.layer-list'),active=layers.querySelector('.active')
 layers.scrollTop=layerScroll
 if(active){
  if(active.offsetTop<layers.scrollTop)layers.scrollTop=active.offsetTop
  if(active.offsetTop+active.offsetHeight>layers.scrollTop+layers.clientHeight)layers.scrollTop=active.offsetTop+active.offsetHeight-layers.clientHeight
 }
 el.scrollTop=scroll
 if(updateRows)timeline.render()
}
function localLayer(v,x,y){
 const angle=v.rotation*Math.PI/180,c=Math.cos(angle),d=Math.sin(angle)
 const dx=x-v.x-v.w/2,dy=y-v.y-v.h/2
 return {c,d,X:dx*c+dy*d+v.w/2,Y:dy*c-dx*d+v.h/2}
}
function hitStage(e){
 if(handMode||spacePan||e.button===1)return {kind:'pan',cursor:'grab'}
 const s=screen(),r=$('#artboard').getBoundingClientRect()
 const u=s.w/Math.max(.001,r.width),x=(e.clientX-r.left)*u,y=(e.clientY-r.top)*u
 const selected=layer()
 // Controls on the selected layer must win over any overlapping artwork.
 if(selected?.visible&&!playing){
  const v=at(selected,time),{X,Y,c,d}=localLayer(v,x,y)
  const hit={index:li,u,c,d,v:pose(v)}
  if(Math.hypot(X-v.w/2,Y+24*u)<10*u){
   const cx=r.left+(v.x+v.w/2)/u,cy=r.top+(v.y+v.h/2)/u
   return {...hit,kind:'rotate',cursor:'crosshair',cx,cy,angle:Math.atan2(e.clientY-cy,e.clientX-cx),rotation:v.rotation}
  }
  if(v.mask==='polygon'){
   const point=v.points.findIndex(([a,b])=>Math.hypot(X-a*v.w,Y-b*v.h)<7*u)
   if(point>=0)return {...hit,kind:'point',point,cursor:'crosshair',orig:v.points[point]}
  }
  let best=10*u,match
  for(const [sx,sy] of handles){
   const distance=Math.hypot(X-(sx+1)*v.w/2,Y-(sy+1)*v.h/2)
   if(distance>=best)continue
   const dir=Math.round((Math.atan2(sy,sx)*180/Math.PI+v.rotation)/45)
   const cursor=['ew','nwse','ns','nesw'][((dir%4)+4)%4]+'-resize'
   match={...hit,kind:'resize',sx,sy,cursor};best=distance
  }
  if(match)return match
  if(transformSession&&X>=0&&X<=v.w&&Y>=0&&Y<=v.h)return {...hit,kind:'move',cursor:'move'}
 }
 for(let i=s.layers.length-1;i>=0;i--){
  if(!s.layers[i].visible)continue
  const v=at(s.layers[i],time),{X,Y,c,d}=localLayer(v,x,y)
  if(X>=0&&X<=v.w&&Y>=0&&Y<=v.h)return {index:i,kind:'move',u,c,d,v:pose(v),cursor:'move'}
 }
 return null
}
function startDrag(e){
 if(drag||e.button>1||e.target.closest('button'))return
 const hit=hitStage(e),stage=e.currentTarget
 if(!hit){finishTransform();return}
 e.preventDefault()
 document.activeElement?.blur()
 if(hit.kind==='pan'){
  if(spacePan)spaceDragged=true
  hit.panX=viewport().x;hit.panY=viewport().y
 }else{
  if(li!==hit.index)finishTransform()
  li=hit.index;playing=false;editorDirty=true
  hit.before=beginLayerEdit()
  updateTime();inspector()
 }
 drag={...hit,pointer:e.pointerId,x:e.clientX,y:e.clientY}
 stage.style.cursor=hit.cursor
 stage.setPointerCapture(e.pointerId)
 syncTransformTools()
}
function endDrag(e,cancel){
 if(!drag||e.pointerId!==drag.pointer)return
 const prev=drag
 drag=null
 const stage=$('.stage')
 if(!stage)return
 stage.style.cursor=''
 if(stage.hasPointerCapture(e.pointerId))stage.releasePointerCapture(e.pointerId)
 if(prev.kind==='pan'){
  if(cancel){Object.assign(viewport(),{x:prev.panX,y:prev.panY});fit()}
 }else{
  if(cancel){
   if(transformSession)finishTransform(false)
   else restoreLayers(prev.before,true)
  }else if(prev.changed){
   if(prev.kind==='resize'&&layer()?.kind==='text')invalidateEditor()
   commitLayerEdit(prev.before)
  }
  inspector()
 }
 syncTransformTools()
}
function editPose(p){
 const l=layer()
 const old=at(l,time)
 for(const k of props){
  if(Math.abs(old[k]-p[k])<1e-8)continue
  if(trackOf(l,k).length)setTrackKey(l,k,+time.toFixed(2),p[k])
  else l[k]=p[k]
 }
 dirty=true;invalidateEditor(l)
}
function moveDrag(e){
 if(!drag){
  if(e.target.closest('button'))return
  e.currentTarget.style.cursor=hitStage(e)?.cursor||''
  return
 }
 if(e.pointerId!==drag.pointer)return
 const {x,y,u,c,d,v,kind}=drag
 if(kind==='pan'){
  Object.assign(viewport(),{x:drag.panX+e.clientX-x,y:drag.panY+e.clientY-y})
  fit();return
 }
 const dx=(e.clientX-x)*u,dy=(e.clientY-y)*u
 if(!drag.changed&&!dx&&!dy)return
 drag.changed=true
 const lx=dx*c+dy*d,ly=dy*c-dx*d
 if(kind==='point'){
  const clamp=x=>Math.min(1,Math.max(0,x))
  layer().points[drag.point]=[clamp(drag.orig[0]+lx/v.w),clamp(drag.orig[1]+ly/v.h)]
  dirty=true;invalidateEditor(layer());return
 }
 const p={...v}
 if(kind==='rotate'){
  const angle=Math.atan2(e.clientY-drag.cy,e.clientX-drag.cx),delta=angle-drag.angle
  drag.rotation+=Math.atan2(Math.sin(delta),Math.cos(delta))*180/Math.PI
  drag.angle=angle
  p.rotation=e.shiftKey?Math.round(drag.rotation/15)*15:drag.rotation
 }else if(kind==='resize'){
  const {sx,sy}=drag,k=e.altKey?2:1
  const clamp=n=>Math.min(16384,Math.max(1,n))
  if(e.shiftKey){
   // Project the pointer onto the active diagonal in the layer's local axes.
   const ax=sx*v.w,ay=sy*v.h
   const ratio=1+k*(lx*ax+ly*ay)/(ax*ax+ay*ay)
   const scale=Math.min(16384/Math.max(v.w,v.h),Math.max(1/Math.min(v.w,v.h),ratio))
   p.w=v.w*scale;p.h=v.h*scale
  }else{
   p.w=clamp(v.w+sx*lx*k);p.h=clamp(v.h+sy*ly*k)
  }
  // With Alt the centre stays fixed. Otherwise keep the opposite handle fixed.
  const dw=p.w-v.w,dh=p.h-v.h
  const ox=e.altKey?0:sx*dw/2,oy=e.altKey?0:sy*dh/2
  p.x+=ox*c-oy*d-dw/2;p.y+=ox*d+oy*c-dh/2
 }else{
  if(!e.shiftKey||Math.abs(dx)>=Math.abs(dy))p.x+=dx
  if(!e.shiftKey||Math.abs(dy)>Math.abs(dx))p.y+=dy
 }
 guides?.snap(p,kind,e.altKey)
 if(kind==='move'&&e.shiftKey){
  if(Math.abs(dx)>=Math.abs(dy))p.y=v.y
  else p.x=v.x
 }
 editPose(p)
 timeline.tick()
 for(const key of props){
  const input=$('[data-field="l.'+key+'"]')
  if(input)input.value=+p[key].toFixed(2)
 }
}
function transformAction(a){
 if(drag)return
 const s=screen(),l=layer()
 if(a==='undo'||a==='redo'){undoLayerEdit(a==='redo');return}
 if(a==='transform'){
  if(transformSession)return finishTransform()
  if(!l?.visible){toast('Выберите видимый слой');return}
  handMode=false;playing=false;editorDirty=true;updateTime()
  transformSession=beginLayerEdit()
 }else if(a==='cancelTransform'||a==='acceptTransform'){
  finishTransform(a==='acceptTransform')
 }else if(a==='moveTool'||a==='handTool'){
  finishTransform();handMode=a==='handTool'
 }else if(a==='duplicateLayer'&&l){
  finishTransform()
  const snapshot=beginLayerEdit(),next=copy(l)
  next.id=uid();delete next.linkId;delete next.linkMode;next.name+=' · копия'
  s.layers.splice(++li,0,next)
  playing=false;dirty=true;commitLayerEdit(snapshot)
  invalidateEditor();inspector();updateTime()
 }else if(a==='fit'){
  viewports.delete(s);fit()
 }else if(a==='actualSize'){
  const view=viewport()
  Object.assign(view,{zoom:1/view.base,x:0,y:0});fit()
 }else if(a==='zoomIn'||a==='zoomOut')zoomBoard(a==='zoomIn'?1.25:.8)
 syncTransformTools()
}
const transformActions=new Set(['undo','redo','transform','cancelTransform','acceptTransform','moveTool','handTool','duplicateLayer','fit','actualSize','zoomIn','zoomOut'])
document.addEventListener('pointerdown',e=>{
 if(mode==='edit'&&transformSession&&!e.target.closest('.stage,[data-act="transform"],[data-act="undo"],[data-field^="l."]'))finishTransform()
},true)
let preview
function cue(){
 const q=project.cues[qi]
 if(!q)return
 const s=copy(project.scenes.find(s=>s.id===q.id))
 for(const o of s.screens){
  delete o.guides;delete o.comments;delete o.origin
  o.layers=o.layers.filter(l=>!l.editorOnly)
  for(const l of o.layers){
  const v=q.values[l.linkId||l.id]||q.values[l.id]||{}
  if(l.dynamic)for(const k of ['text','color'])if(typeof v[k]==='string')l[k]=v[k]
  if(v.source&&l.replaceable)replaceSource(l,v.source)
  }
 }
 return s
}
function switchSequence(index){
 if(index){
  const next=project.others.splice(index-1,1)[0]
  project.others.unshift({name:project.sequenceName,cues:project.cues})
  project.sequenceName=next.name;project.cues=next.cues;qi=0;dirty=true
 }
 show()
}
function show(){
 const reuse=mode==='show'&&$('#live')===compositor?.canvas
 mode='show';updateMenu();playing=false;preview=cue()
 const sc=preview
 main.innerHTML=header()+'<div class="show"><aside>'+row('<select id="sequence">'+[project.sequenceName,...project.others.map(x=>x.name)].map((name,i)=>'<option '+(i===scenario?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select>',btn('sequence','＋','fit'))+field('p.sequenceName','Сценарий',project.sequenceName)+'<hr><h2>Порядок показа</h2>'+list(project.cues,qi,'cue',q=>project.scenes.find(s=>s.id===q.id).name)+row(btn('earlier','↑'),btn('later','↓'),btn('remove','Убрать'))+'<hr><h3>Добавить сцену</h3>'+list(project.scenes,-1,'append',s=>'＋ '+s.name)+'</aside><section><div class="bar">'+btn('prev','←')+btn('go','В эфир  ·  Пробел','primary')+btn('next','→')+btn('exit','Выход → следующий')+btn('black','Затемнить')+'<div class="grow"></div><select id="monitor">'+Array.from({length:Math.max(...project.scenes.map(s=>s.screens.length),live?.screens.length||0)},(_,i)=>'<option '+(i===oi?'selected':'')+'>Выход '+(i+1)+'</option>').join('')+'</select></div><div class="views"><div><h3 class="live" id="air"></h3><canvas id="live"></canvas></div><div><h3>Подготовка · '+esc(sc?.name||'—')+'</h3><canvas id="next"></canvas></div></div><h3>Настройки шага</h3>'+
 (sc?dynamicFields(sc):'<p>Выберите сцену слева, чтобы добавить её в сценарий.</p>')+'</section></div>'
 $('.views').insertAdjacentHTML('beforebegin','<div id="readiness" role="status"></div>')
 $('#air').after(Object.assign(document.createElement('output'),{id:'airTime'}))
 for(const [i,b] of document.querySelectorAll('.show [data-act^="cue "]').entries()){
  const scene=project.scenes.find(s=>s.id===project.cues[i].id)
  b.append(Object.assign(document.createElement('small'),{textContent:scene.duration+' с'}))
 }
 controls.mount();mountNotes();air();prepare(preview);attachRenderer(reuse);prepareWorkbench()
}
function dynamicFields(sc){
 const seen=new Set(),controls=[]
 for(const s of sc.screens)for(const l of s.layers){
  const id=l.linkId||l.id
  if(seen.has(id)||(!l.dynamic&&!l.replaceable))continue
  seen.add(id)
  controls.push(row('<span>'+esc((l.linkId?'Связанные экраны':s.name)+' / '+l.name)+'</span>',
   l.replaceable?btn('stepFile '+id,'Заменить…'):'',l.dynamic&&l.kind==='text'?field(id+'.text','Текст',l.text):'',l.dynamic?field(id+'.color','Цвет',l.color,'color'):''))
 }
 return controls.join('')
}
function air(){if($('#air'))$('#air').textContent='Эфир · '+(live?.name||'Чёрный экран')}
async function checked(url,options){
 const r=await fetch(url,options)
 if(!r.ok)throw Error('Ошибка сервера '+r.status)
 return r
}
function replaceSource(layer,source){
 for(const k of ['asset','items','slide','name','kind','document','text']){
  if(k in source)layer[k]=copy(source[k]);else delete layer[k]
 }
}
function assetIds(p){
 const layers=p.scenes.flatMap(sc=>sc.screens.flatMap(s=>s.layers))
 for(const q of [...(p.cues||[]),...(p.others||[]).flatMap(seq=>seq.cues)])
  for(const v of Object.values(q.values))if(v.source)layers.push(v.source)
 return [...new Set(layers.flatMap(l=>l.items?l.items.map(item=>item.asset):[l.asset]).filter(Boolean))]
}
let saving=false
async function save(){
 if(saving)return
 const ids=assetIds(project),blobs=ids.map(id=>assets.get(id).blob)
 const meta=new TextEncoder().encode(JSON.stringify({version:3,project,files:ids.map((id,i)=>({id,type:blobs[i].type,size:blobs[i].size}))}))
 const header=new DataView(new ArrayBuffer(4));header.setUint32(0,meta.length)
 const body=new Blob([header,meta,...blobs])
 if(window.rearena?.operator){
  saving=true;main.inert=true
  try{
   const response=await checked('/project-save?admin='+admin,{method:'POST',body})
   if(response.status===201){dirty=false;toast('Проект сохранён')}
   else toast('Сохранение отменено')
  }finally{saving=false;main.inert=false}
  return
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(body)
 a.download=project.name+'.arena';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);dirty=false
}
function register(blob){
 const id=uid()
 assets.set(id,{blob,url:URL.createObjectURL(blob)})
 return id
}
async function openFile(f){
 if(!f)return
 try{
  const size=new DataView(await f.slice(0,4).arrayBuffer()).getUint32(0)
  if(size>32000000)throw Error()
  let off=4+size
  const {version,project:p,files}=JSON.parse(await f.slice(4,off).text())
  if(![1,2,3].includes(version)||!p.scenes.length||!Array.isArray(p.cues))throw Error()
  const map=new Map()
  for(const a of files){
   if(!Number.isSafeInteger(a.size)||a.size<1||off+a.size>f.size)throw Error()
   map.set(a.id,register(f.slice(off,off+a.size,a.type)));off+=a.size
  }
  for(const sc of p.scenes){
   if(!validatePhases(sc)||!sc.screens.length||!Number.isFinite(sc.duration)||sc.duration<=0)throw Error()
   for(const s of sc.screens){
    if(![s.w,s.h].every(v=>Number.isInteger(v)&&v>0&&v<=16384))throw Error()
    for(const l of s.layers){
     if(l.mask==='polygon'&&(!Array.isArray(l.points)||!l.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))))throw Error()
     if(!/^[a-f0-9-]{36}$/.test(l.id)||!validateAnimation(l))throw Error()
     if(l.linkId&&(!/^[a-f0-9-]{36}$/.test(l.linkId)||!['span','mirror'].includes(l.linkMode)))throw Error()
     if(l.asset){if(!map.has(l.asset))throw Error();l.asset=map.get(l.asset)}
     if(l.kind==='playlist'){
      if(!Array.isArray(l.items)||!l.items.length)throw Error()
      for(const item of l.items){
       if(!map.has(item.asset)||!Number.isFinite(item.duration)||item.duration<=0)throw Error()
       item.asset=map.get(item.asset)
      }
     }else delete l.items
    }
   }
  }
  for(const q of [...p.cues,...(p.others||[]).flatMap(x=>x.cues)]){
   if(!p.scenes.some(s=>s.id===q.id))throw Error()
   for(const v of Object.values(q.values)){
   if(Object.keys(v).some(k=>!['text','color','source'].includes(k)))throw Error()
   if(v.source)for(const item of v.source.items||[v.source]){
    if(item.asset){if(!map.has(item.asset))throw Error();item.asset=map.get(item.asset)}
   }
   }
  }
  enter(p)
 }catch{toast('Не удалось открыть проект. Проверьте файл .arena')}
}
async function addMedia(files){
 const s=screen()
 const slides=files.filter(f=>/.(pdf|p[op]tx|ppsx)$/i.test(f.name))
 if(slides.length){
 const added=await controls.files(slides,s)
 if(screen()!==s)return
 const before=beginLayerEdit()
 s.layers.push(...added);li=Math.max(0,s.layers.length-1)
 dirty=true;commitLayerEdit(before);invalidateEditor();inspector()
 files=files.filter(f=>!slides.includes(f))
 }
 for(const f of files){
  if(!/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|ogg))$/.test(f.type)){toast('Неподдерживаемый формат');continue}
  const video=f.type.startsWith('video'),id=register(f),m=video?document.createElement('video'):new Image()
  const ok=await new Promise(resolve=>{
   m.onloadedmetadata=m.onload=()=>resolve(true);m.onerror=()=>resolve(false)
   m.src=assets.get(id).url
  })
  if(!ok){toast('Не удалось прочитать '+f.name);continue}
  const w=m.videoWidth||m.width,h=m.videoHeight||m.height,z=Math.min(s.w/w,s.h/h)
  const before=mode==='edit'&&screen()===s?beginLayerEdit():null
  s.layers.push({...makeLayer(video?'video':'image',s),name:f.name,asset:id,x:(s.w-w*z)/2,y:(s.h-h*z)/2,w:w*z,h:h*z})
  commitLayerEdit(before)
  dirty=true
  if(mode==='edit'&&screen()===s){li=s.layers.length-1;invalidateEditor();inspector()}
 }
}
let projectSearch='',generation=0
// Render text on the operator once. Viewers need no copy of the project font.
const labelCache=new Map()
async function networkScene(sc){
 if(!sc)return sc
 const result=copy(sc)
 for(const s of result.screens)for(const l of s.layers){
 if(l.kind!=='text'||!l.text||l.visible===false||l.editorOnly||l.asset)continue
 const height=Math.min(4096,Math.max(128,Math.ceil(2*Math.max(l.h,...trackOf(l,'h').map(k=>k.v)))))
 const key=JSON.stringify([l.text,l.fontFamily,l.fontWeight,l.italic,height])
 let label=labelCache.get(key)
 if(!label||!assets.has(label.asset)){
 const c=document.createElement('canvas'),ctx=c.getContext('2d')
 const white={...l,color:'#fff'}
 const ratio=drawLayerText(ctx,white,1,height)
 if(!Number.isFinite(ratio)||ratio<=0)continue
 c.width=Math.min(8192,Math.max(1,Math.ceil(height*ratio)))
 c.height=Math.min(height,Math.floor(8388608/c.width))
 drawLayerText(ctx,white,c.width,c.height)
 const png=await new Promise(r=>c.toBlob(r))
 if(!png)continue
 label={asset:register(png),textRatio:ratio}
 if(labelCache.size>=128)labelCache.delete(labelCache.keys().next().value)
 labelCache.set(key,label)
 }
 Object.assign(l,label)
 }
 return result
}
async function upload(sc){
 if(sc)for(const id of assetIds({scenes:[sc]})){
  if(!ready.has(id))ready.set(id,checked('/'+id+'?admin='+admin,{method:'POST',body:assets.get(id).blob}))
  try{await ready.get(id)}catch(e){ready.delete(id);throw e}
 }
}
async function prepare(sc){
 const serial=++prefetchSerial
 const rev=revision=uid()
 connections()
 try{
  sc=await networkScene(sc)
  await upload(sc)
  if(serial===prefetchSerial)await checked('/preload?admin='+admin,{method:'POST',body:JSON.stringify(sc?{...sc,revision:rev}:null)})
 }catch(e){toast(e.message)}
}
async function publish(sc,advance=true,at){
 const token=++generation,queue=project.cues,index=qi,step=queue[index]
 sc=await networkScene(sc)
 await upload(sc)
 if(token!==generation)return
 sc=copy(sc||{black:true,screens:[]})
 sc.activateAt=at??Math.round(studioNow()+250)
 if(advance||!sc.start)sc.start=sc.activateAt
 for(const screen of sc.screens)for(const l of screen.layers)if(l.transport?.at===0)l.transport.at=sc.activateAt
 await checked('/publish?admin='+admin,{method:'POST',body:JSON.stringify(sc)})
 $('#toast').hidden=true
 if(advance&&!sc.black&&token===generation&&mode==='show'&&project.cues===queue&&qi===index&&queue[index]===step&&qi<queue.length-1){qi++;show()}
}
function tileQuery(){
 const [x,y,n]=[...dialog.querySelectorAll('[data-field^="tile."]')].map(r=>Math.min(256,Math.max(1,Math.floor(+r.value))))
 const engine=$('#engine').value
 return (x*y===1?'':'&tile='+[x,y,Math.min(x*y,n)].join(','))+(engine?'&engine='+engine:'')
}
let layerClipboard=null
function clipboardLayer(cmd,i,j){
 const s=scene().screens[i],l=s.layers[j]
 if(cmd!=='pasteLayer'&&!l){toast('Выберите слой');return false}
 const snapshot=beginLayerEdit()
 if(cmd==='pasteLayer'){
  if(!layerClipboard){toast('Скопируйте слой в этом проекте');return false}
  pasteLayer(scene(),i,layerClipboard)
  j=s.layers.length-1
 }else{
  layerClipboard=copy(l)
  if(cmd==='copyLayer'){toast('Слой скопирован');return {screen:i,layer:j}}
  if(l.linkId)transferLayer(scene(),{mode:'unlink',from:i,layer:j})
  s.layers.splice(j,1)
  j=Math.max(0,Math.min(j,s.layers.length-1))
 }
 dirty=true;commitLayerEdit(snapshot,false)
 return {screen:i,layer:j}
}
function overview(){
 playing=false
 dialog.replaceChildren()
 const sc=scene()
 function refreshEditor(){
  li=Math.max(0,Math.min(li,screen().layers.length-1))
  invalidateEditor();inspector()
 }
 openOverview({dialog,scene:sc,index:oi,layerIndex:li,time,at,toast,
  preview:(canvas,s)=>draw(canvas,s,time,'map'),
  edit(i,j){oi=i;li=Math.max(0,j||0);edit()},
  clipboard(cmd,i,j){
   const result=clipboardLayer(cmd,i,j)
   if(result&&cmd!=='copyLayer')refreshEditor()
   return result
  },
  changed(){dirty=true;syncLayout(sc);refreshEditor()},
  transfer(options){
   const snapshot=beginLayerEdit()
   try{
    const result=transferLayer(sc,options)
    if(!result)return false
    dirty=true;commitLayerEdit(snapshot,false);refreshEditor()
    return {screen:result.index,layer:result.layerIndex}
   }catch(error){toast(error.message);return false}
  }
 })
}
function syncLayout(sc){
 for(const s of sc.screens)syncLinked(sc,s)
 invalidateEditor()
}
function outputs(){
 const count=Math.max(...project.scenes.map(s=>s.screens.length))
 const url='http://'+(info.addresses[0]||location.hostname)+':'+location.port+'/?key='+info.key+'&out='
 modal('<h2>Вывод на экраны</h2><p>Номер выхода соответствует порядку экранов в каждой сцене. Откройте отдельное окно на каждом мониторе.</p>'+
 '<label>Рендерер <select id="engine"><option value="">Авто · Rust + wgpu</option><option value="webgl">Rust · WebGL 2</option><option value="canvas">Canvas 2D</option></select></label>'+
 row(field('tile.cols','Столбцы',1,'number'),field('tile.rows','Ряды',1,'number'),field('tile.index','Панель №',1,'number'))+'<small>Нумерация панелей слева направо, сверху вниз.</small>'+
 Array.from({length:count},(_,i)=>'<h3>Выход '+(i+1)+'</h3>'+row(btn('window '+i,'Открыть'),'<input readonly value="'+url+i+'">',btn('copy '+i,'Копировать'))).join('')+
 '<p>'+(info.lan?'Адреса сервера в сети · '+esc(info.addresses.join(', '))+'<br>Ссылка даёт доступ к эфиру. Используйте доверенную сеть.':'Локальный режим. Для сети запустите ReArena-LAN.cmd.')+'</p><h3>Подключения</h3><div id="clients"></div>')
 mountRemote();window.rearena?.mountDisplays?.(Array.from({length:count},(_,i)=>scene()?.screens[i]||project.scenes.find(s=>s.screens[i])?.screens[i]))
 mountScreens(dialog,scene(),oi,info,()=>{dirty=true;syncLayout(scene())},i=>{
  dialog.close();oi=i;li=0;edit()
 },(c,s)=>draw(c,s,time,'map'),toast)
 connections()
}
function connections(){
 if($('#count'))$('#count').textContent=clients.length
 const names={idle:'ожидание',loading:'загрузка',error:'ошибка медиа',ready:'готово',blank:'чёрный экран',relay:'резерв',local:'локально'}
 const engines={webgpu:'Rust · WebGPU',webgl:'Rust · WebGL 2',canvas:'Canvas 2D'}
 if($('#clients'))$('#clients').innerHTML=clients.map(c=>'<p>'+esc(c.label)+' · '+(engines[c.engine]||'Подключение')+'<br>Эфир · '+names[c.play]+' &nbsp; Подготовка · '+names[c.stage]+'</p>').join('')||'Нет подключений'
 const bar=$('#readiness')
 if(!bar)return
 const waiting=revision!==serverRevision
 const ok=clients.filter(c=>c.stage==='ready').length
 const missing=clients.filter(c=>c.stage==='blank').length
 const errors=clients.filter(c=>c.stage==='error').length
 const relay=clients.filter(c=>['error','relay'].includes(c.play)).length
 const text=!clients.length?'Нет подключённых экранов':!preview?'Выберите шаг':waiting?'Подготовка медиа…':
  'Готовы к следующему шагу · '+ok+' из '+clients.length+(missing?'   /   Чёрный экран · '+missing:'')+(errors?'   /   Ошибка · '+errors:'')
 bar.textContent=text+(relay?'   /   Резервный поток · '+relay:'')
 bar.className=relay||errors?'warning':ok===clients.length&&ok&&!waiting?'ready':''
}
function connect(){
 stream?.close()
 syncTime().catch(()=>{})
 const label='Выход '+(oi+1)+' · '+window.screen.width+'×'+window.screen.height+(window.screen.isExtended?' · несколько мониторов':'')+(tile[0]*tile[1]>1?' · панель '+tile[2]:'')
 stream=new EventSource('/events?'+(admin?'admin='+admin:'key='+info.key+'&out='+oi+'&label='+encodeURIComponent(label)))
 stream.onmessage=e=>{
  const msg=JSON.parse(e.data)
  if(msg.frame){receiveFrame(msg);return}
  if(msg.client){clientId=msg.client;reported=''}
  if('live'in msg){
   offset??=Date.now()-msg.now
   pending=msg.live
   if(!pending){live=null;relayImage=null}
   air()
  }
  if(mode==='out'){
   if('preload'in msg)staged=msg.preload
   warmup()
  }
  if(msg.clients){clients=msg.clients;serverRevision=msg.revision;connections()}
 }
 stream.onerror=()=>toast('Нет связи с сервером')
}
function swap(a,i,j){if(j<0||j>=a.length)return i;[a[i],a[j]]=[a[j],a[i]];return j}
async function action(str){
 const [a,n]=str.split(' '),i=+n
 if(mode==='edit'){
  if(transformActions.has(a))return transformAction(a)
  finishTransform()
 }
 if(a==='close')return dialog.close()
 if(a==='full'){await document.documentElement.requestFullscreen();return}
 if(a==='home')return home()
 if(['new','demo','open'].includes(a)&&dirty&&!confirm('Закрыть проект без сохранения?'))return
 if(a==='new')return enter({name:'Новый проект',scenes:[newScene(1)],cues:[]})
 if(a==='demo')return enter(demo())
 if(a==='open')return $('#open').click()
 if(a==='save')return save()
 if(a==='stepFile'){
 const q=project.cues[qi],s=preview?.screens.find(s=>s.layers.some(l=>(l.linkId||l.id)===n))
 if(!s||!q)return
 const f=document.createElement('input');f.type='file'
 f.onchange=async()=>{const [source]=await controls.files(f.files,s);if(source&&project.cues[qi]===q){(q.values[n]??={}).source=source;dirty=true;show()}}
 f.click();return
 }
 if(a==='outputs')return outputs()
 if(a==='sceneLive'){
 const sc=copy(scene())
 for(const s of sc.screens){delete s.comments;delete s.guides;s.layers=s.layers.filter(l=>!l.editorOnly)}
 await publish(sc)
 if(!clients.length)outputs()
 return
 }
 if(a==='exit')return exitCue()
 if(a==='black')return publish(null)
 if(a==='copy'){await navigator.clipboard.writeText(dialog.querySelectorAll('input[readonly]')[i].value);toast('Ссылка выхода скопирована');return}
 if(a==='window'&&n!==undefined){
  const win=window.open('/?key='+info.key+'&out='+i+tileQuery(),'_blank','popup')
  if(!win)alert('Разрешите всплывающие окна')
  return
 }
 if(a==='show')return show()
 if(a==='edit'){oi=Math.min(oi,scene().screens.length-1);li=0;return edit()}
 if(mode==='show'){
  const q=project.cues
  if(a==='sequence'){
   project.others.push({name:'Сценарий '+(project.others.length+2),cues:[]})
   return switchSequence(project.others.length)
  }
  if(a==='go'){if(q.length)await publish(cue());return}
  if(a==='black')return publish(null)
  if(a==='cue')qi=i
  if(a==='prev')qi=Math.max(0,qi-1)
  if(a==='next')qi=Math.max(0,Math.min(q.length-1,qi+1))
  if(['append','remove','earlier','later'].includes(a)){
   dirty=true
   if(a==='append'){q.push({id:project.scenes[i].id,values:{}});qi=q.length-1}
   if(a==='remove'){q.splice(qi,1);qi=Math.max(0,Math.min(qi,q.length-1))}
   if(q.length&&['earlier','later'].includes(a))qi=swap(q,qi,qi+(a==='earlier'?-1:1))
  }
  return show()
 }
 const sc=scene(),s=screen(),l=layer(),layers=s.layers
 if(a==='overview')return overview()
 if(['copyLayer','cutLayer','pasteLayer'].includes(a)){
  const selected=clipboardLayer(a,oi,li)
  if(selected&&a!=='copyLayer'){
   li=selected.layer;invalidateEditor();inspector();updateTime()
  }
  return
 }
 if(a==='comment')return guides.comment()
 if(a==='guides')return guides.toggle()
 if(a==='guideClear')return guides.clear()
 if(a==='sources')return sourcesMenu(dialog,id=>action(id).catch(e=>toast(e.message)))
 if(a==='disconnect'){disconnect(l.feedId);invalidateEditor();inspector();return}
 if(['camera','obs','game','display','window','browser','txt','slideshow','playlist','audio','reconnect'].includes(a)){
  playing=false
  const existing=a==='reconnect'?l:null
  const before=beginLayerEdit()
  const item=await addSource(existing?.capture||a,{dialog,toast,register,existing,screen:s,make:kind=>makeLayer(kind,s),
   refresh:()=>{if(mode==='edit'){invalidateEditor();inspector()}}})
  if(item&&mode==='edit'&&screen()===s){
   layers.push(item);li=layers.length-1;dirty=true
   commitLayerEdit(before);invalidateEditor();inspector()
  }
  return
 }
 if(a==='media')return $('#media').click()
 if(a==='play'){if(time>=sc.duration)time=0;playing=!playing;last=performance.now();updateTime();return inspector()}
 playing=false
 if(a==='jump'){time=i;updateTime();return inspector()}
 if(a==='layer'){li=i;updateTime();return inspector()}
 if(a==='scene'){si=i;oi=li=time=0;return edit()}
 if(a==='screen'){oi=i;li=0;return edit()}
 if(a==='key'||a==='unkey'){
  if(!l)return
  const snapshot=beginLayerEdit()
  if(a==='key')keyframe(l,at(l,time))
  else{
   for(const p of props)removeTrackKey(l,p,time)
  }
  dirty=true;commitLayerEdit(snapshot);invalidateEditor()
  inspector();updateTime();return
 }
 dirty=true
 if(a==='addScene'||a==='duplicate'){
  const next=a==='duplicate'?copy(sc):newScene(project.scenes.length+1)
  if(a==='duplicate'){next.id=uid();next.name+=' · копия'}
  else next.screens=sc.screens.map(s=>({...s,layers:[]}))
  project.scenes.push(next);si=project.scenes.length-1;oi=li=time=0
 }
 if(a==='delScene'&&confirm('Удалить сцену и её шаги из сценария?')){
  for(const seq of project.others)seq.cues=seq.cues.filter(q=>q.id!==sc.id)
  project.scenes.splice(si,1);project.cues=project.cues.filter(q=>q.id!==sc.id);qi=si=li=oi=time=0
 }
 if(a==='addScreen'){sc.screens.push({...base(),name:'Экран '+(sc.screens.length+1)});oi=sc.screens.length-1;li=0;layerHistories.delete(sc)}
 if(a==='delScreen'&&sc.screens.length>1&&confirm('Удалить экран со слоями?')){sc.screens.splice(oi,1);oi=li=0;layerHistories.delete(sc);syncLayout(sc)}
 const before=['text','rect','delete','up','down','hide'].includes(a)?beginLayerEdit():null
 if(a==='text'||a==='rect'){layers.push(makeLayer(a,s));li=layers.length-1}
 if(a==='delete'){
  if(l?.linkId)transferLayer(sc,{mode:'unlink',from:oi,layer:li})
  layers.splice(li,1);li=Math.max(0,li-1)
 }
 if(a==='up'||a==='down')li=swap(layers,li,li+(a==='up'?1:-1))
 if(a==='hide'&&l)l.visible=!l.visible
 commitLayerEdit(before)
 edit()
}
document.onclick=e=>{
 const b=e.target.closest('[data-act]')
 if(b)action(b.dataset.act).catch(err=>toast(err.message))
}
// One history entry for the entire numeric gesture, including typed previews.
let numberEdit,numberDrag
const numericField=r=>r.matches?.('.studio-inspector input[type=number][data-field^="l."]')
function previewField(r){
 if(!Number.isFinite(r.valueAsNumber))return
 const l=layer(),p=r.dataset.field.slice(2)
 if(!numberEdit){
  playing=false
  numberEdit={l,p,r,snapshot:beginLayerEdit(),original:copy(l),wasDirty:dirty}
 }
 let v=r.valueAsNumber
 if(['w','h'].includes(p))v=Math.max(1,Math.min(16384,v))
 if(['opacity','softness','tolerance','spill','border'].includes(p))v=Math.max(0,Math.min(p==='border'?35:100,v))
 if(props.includes(p)&&trackOf(l,p).length)setTrackKey(l,p,+time.toFixed(2),v)
 else l[p]=v
 dirty=true
 invalidateEditor(props.includes(p)&&!(l.kind==='text'&&['w','h'].includes(p))?l:null)
 timeline.render()
}
function finishField(cancel){
 if(!numberEdit)return
 const {l,p,r,snapshot,original,wasDirty}=numberEdit
 numberEdit=null
 if(cancel){
  if(p in original)l[p]=original[p]
  else delete l[p]
  l.tracks=original.tracks;l.keys=original.keys;dirty=wasDirty
  invalidateEditor()
 }else commitLayerEdit(snapshot)
 const value=at(l,time)[p]??({border:0,softness:10,tolerance:20,spill:35})[p]
 r.value=+value.toFixed(3)
 timeline.render()
}
document.addEventListener('pointerdown',e=>{
 const r=e.target
 if(e.button||!numericField(r)||r===document.activeElement)return
 e.preventDefault();r.focus({preventScroll:true})
 numberDrag={r,x:e.clientX,base:+r.value,id:e.pointerId}
 r.setPointerCapture(e.pointerId)
})
document.addEventListener('pointermove',e=>{
 if(numberDrag?.id!==e.pointerId)return
 const {r,x,base}=numberDrag,dx=e.clientX-x
 if(Math.abs(dx)<2&&!numberDrag.moved)return
 numberDrag.moved=true
 r.value=+(base+dx*(e.altKey?.1:e.shiftKey?10:1)).toFixed(3)
 previewField(r)
})
function endNumberDrag(cancel){
 const {id,r,moved}=numberDrag
 numberDrag=null
 if(r.hasPointerCapture(id))r.releasePointerCapture(id)
 if(moved){finishField(cancel);r.blur()}
 else r.select()
}
for(const name of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(name,e=>{
 if(numberDrag?.id===e.pointerId)endNumberDrag(name==='pointercancel')
})
document.addEventListener('focusout',e=>{if(numberEdit?.r===e.target)finishField(false)})
document.oninput=({target:r})=>{
 if(r.closest('.timeline')&&r.id!=='seek')return
 if(numericField(r)){previewField(r);return}
 if(r.id==='seek'){playing=false;time=+r.value;updateTime();inspector();return}
 if(r.dataset.field?.startsWith('tile.')||r.id==='engine'){
  dialog.querySelectorAll('input[readonly]').forEach(x=>x.value=x.value.split(/&(?:tile|engine)=/)[0]+tileQuery())
  return
 }
 if(mode==='show'&&r.dataset.field?.includes('-')){
  const [id,k]=r.dataset.field.split('.')
  ;(project.cues[qi].values[id]??={})[k]=r.value
  preview=cue();dirty=true
 }
}
document.onchange=({target:r})=>{
 if(r.closest('.timeline'))return
 if(numericField(r)){finishField(false);return}
 if(r.id==='open'){openFile(r.files[0]);r.value='';return}
 if(r.id==='media'){addMedia([...r.files]).catch(e=>toast(e.message));r.value='';return}
 if(r.id==='sequence')return switchSequence(r.selectedIndex)
 if(r.id==='monitor'){oi=r.selectedIndex;controls.mount();return}
 if(!r.dataset.field)return
 const [obj,k]=r.dataset.field.split('.')
 if(obj==='tile'||obj.includes('-'))return
 const target=obj==='p'?project:obj==='s'?scene():obj==='o'?screen():layer()
 let v=r.type==='checkbox'?r.checked:r.type==='number'?+r.value:r.value
 if(k==='fontWeight')v=+v
 if(r.type==='number'){
  if(k==='duration')v=Math.max(.1,v)
  if(k==='w'||k==='h')v=Math.max(1,Math.min(16384,Math.round(v)))
  if(k==='border')v=Math.min(35,Math.max(0,v))
  if(['opacity','softness','tolerance','spill'].includes(k))v=Math.min(100,Math.max(0,v))
 }
 const before=obj==='l'?beginLayerEdit():null
 if(obj==='l'&&props.includes(k)&&trackOf(target,k).length)setTrackKey(target,k,+time.toFixed(2),v)
 else target[k]=v
 if(obj==='o'&&k==='w')syncLayout(scene())
 if(k==='mask'&&v==='polygon')target.points??=[[.1,.1],[.5,.1],[.9,.1],[.9,.5],[.9,.9],[.5,.9],[.1,.9],[.1,.5]]
 dirty=true
 commitLayerEdit(before)
 if(k==='sequenceName')$('#sequence').options[0].textContent=v
 if(obj!=='p'){
  invalidateEditor(obj==='l'&&props.includes(k)&&!(target.kind==='text'&&['w','h'].includes(k))?target:null)
  time=Math.min(time,scene().duration);fit();updateTime()
  $('#seek').max=scene().duration
  if(k==='name'){
   timeline.render()
   const a=obj==='o'?'screen '+oi:obj==='s'?'scene '+si:'layer '+li
   $('[data-act="'+a+'"] span').textContent=v
  }
  if(k==='w'||k==='h')$('.bar small').textContent=screen().w+' × '+screen().h
  if(k==='chroma'||k==='editorOnly'||k==='duration'||(obj==='l'&&hasAnimation(target)))inspector()
 }
}
document.onkeydown=e=>{
 if(dialog.open||e.defaultPrevented||e.isComposing)return
 if(numericField(e.target)&&['Enter','Escape'].includes(e.key)){
  e.preventDefault()
  if(numberDrag)endNumberDrag(e.key==='Escape')
  else finishField(e.key==='Escape')
  e.target.blur();return
 }
 if(admin&&e.ctrlKey&&e.code==='KeyS'&&project){
  e.preventDefault()
  e.target.blur?.()
  if(!e.repeat)save().catch(err=>toast(err.message))
  return
 }
 const focused=e.target.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)
 if(mode==='edit'&&transformSession&&(e.code==='Enter'||e.code==='Escape')){
  e.preventDefault()
  if(focused)e.target.blur()
  if(drag)endDrag({pointerId:drag.pointer},false)
  finishTransform(e.code==='Enter')
  return
 }
 if(focused)return
 if(mode==='show'){
  if(e.repeat)return
  if(e.code==='Space'){e.preventDefault();action('go').catch(err=>toast(err.message))}
  if(['ArrowLeft','ArrowRight'].includes(e.code))action(e.code==='ArrowLeft'?'prev':'next')
  return
 }
 if(mode!=='edit')return
 if(e.ctrlKey&&e.code==='Semicolon'){e.preventDefault();guides.toggle();return}
 if(e.code==='Escape'&&drag){e.preventDefault();endDrag({pointerId:drag.pointer},true);return}
 if(drag)return
 const ctrl=e.ctrlKey||e.metaKey
 if(e.code==='Space'&&!ctrl){
  e.preventDefault()
  if(!e.repeat){spacePan=true;spaceDragged=false;syncTransformTools()}
  return
 }
 const commands=ctrl?{
  KeyC:'copyLayer',KeyX:'cutLayer',KeyV:'pasteLayer',
  KeyT:'transform',KeyJ:'duplicateLayer',KeyZ:e.shiftKey?'redo':'undo',KeyY:'redo',
  Digit0:'fit',Digit1:'actualSize',Equal:'zoomIn',Minus:'zoomOut',NumpadAdd:'zoomIn',NumpadSubtract:'zoomOut'
 }:{KeyV:'moveTool',KeyH:'handTool',KeyF:'transform',Delete:'delete',Backspace:'delete'}
 const command=commands[e.code]
 if(command){
  e.preventDefault()
  if(!e.repeat&&(command!=='delete'||layer()))action(command).catch(err=>toast(err.message))
  return
 }
 const arrow={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.code]
 if(!ctrl&&arrow&&layer()?.visible){
  e.preventDefault()
  playing=false
  const p=pose(at(layer(),time)),n=e.shiftKey?10:1
  const before=beginLayerEdit()
  p.x+=arrow[0]*n;p.y+=arrow[1]*n
  editPose(p);commitLayerEdit(before);inspector();updateTime()
 }
}
document.addEventListener('keyup',e=>{
 if(e.code!=='Space'||!spacePan)return
 e.preventDefault()
 spacePan=false
 if(mode==='edit'){
  if(!spaceDragged&&!dialog.open)action('play').catch(err=>toast(err.message))
  const stage=$('.stage')
  if(stage&&!drag)stage.style.cursor=''
  syncTransformTools()
 }
})
window.addEventListener('blur',()=>{
 spacePan=false
 if(mode!=='edit')return
 if(drag)endDrag({pointerId:drag.pointer},false)
 syncTransformTools()
})
window.onbeforeunload=e=>{if(dirty){e.preventDefault();e.returnValue=true}}
window.requestStudioClose=()=>{
 if(saving){toast('Дождитесь сохранения проекта');window.ipc.postMessage(JSON.stringify({type:'cancel-close'}));return}
 window.ipc.postMessage(JSON.stringify({type:dirty?'confirm-close':'close'}))
}
if(admin){
 if(window.rearena?.operator && window.ipc){
  window.rearenaUpdate=state=>{updateState=state;renderUpdates()}
  requestUpdates({init:true})
  setInterval(()=>{
   if(updateState?.enabled && !updateState.version && !live && !pending && !playing && mode==='home')requestUpdates({check:true})
  },6*60*60*1000)
 }
 bindCommands({read:()=>({project,mode,scene:project&&scene(),screen:mode==='edit'&&screen(),layer:mode==='edit'&&layer(),index:li}),
  action,toast,hitStage,seek(index,t){finishTransform();playing=false;li=index;if(t!=null)time=t;inspector();updateTime()}})
 info=await (await checked('/info?admin='+admin)).json()
 initInputs(admin,info.key)
 home();connect();pollRemote()
 if(window.rearena?.initial){
  try{await openFile(await (await checked('/project-open?admin='+admin)).blob())}
  catch{toast('Не удалось открыть выбранный файл')}
 }
}else if(params.has('key')){
 mode='out';info={key:params.get('key')};oi=Number(params.get('out'))
 initInputs(null,info.key)
 document.body.className='output'
 main.innerHTML='<canvas id="live"></canvas>'+btn('full','На весь экран')
 document.onfullscreenchange=()=>{$('button').hidden=!!document.fullscreenElement;document.body.style.cursor=document.fullscreenElement?'none':'';connect()}
 connect()
 attachRenderer()
}else main.textContent='Откройте ссылку из окна запуска ReArena.'
requestAnimationFrame(renderFrame)

function mountNotes(){
 const order=$('.show aside h2')
 if(!order)return
 const search=document.createElement('input')
 search.type='search';search.placeholder='Поиск по названию и заметкам'
 search.value=projectSearch
 const filter=()=>{
  projectSearch=search.value
  for(const b of document.querySelectorAll('.show aside [data-act^="cue "]')){
   const q=project.cues[Number(b.dataset.act.split(' ')[1])]
   b.hidden=!(b.textContent+' '+(q.notes||'')).toLowerCase().includes(search.value.toLowerCase())
  }
 }
 search.oninput=filter;order.after(search);filter()
 const q=project.cues[qi]
 if(!q)return
 const notes=document.createElement('textarea')
 notes.placeholder='Заметки оператора';notes.value=q.notes||''
 notes.style.cssText='width:100%;margin-block:6px;resize:vertical'
 notes.oninput=()=>{q.notes=notes.value;dirty=true}
 $('.show aside h3')?.before(notes)
}

async function exitCue(){
 if(!live||!exitDuration(live))return action('go')
 const next=cue()
 if(!next)return
 const leaving=copy(live)
 await upload(next)
 leaving.exitAt=Math.round(studioNow()+250)
 const end=leaving.exitAt+Math.round(exitDuration(leaving)*1000)
 await publish(leaving,false,leaving.exitAt)
 const token=generation
 setTimeout(()=>{if(token===generation)publish(next,true,end).catch(e=>toast(e.message))},Math.max(0,end-studioNow()-Math.min(250,exitDuration(leaving)*500)))
}

function mountRemote(){
 if(!info.lan||!info.addresses.length)return
 const box=document.createElement('details')
 box.style.cssText='padding:10px;background:#282c30;margin:6px 0'
 box.innerHTML='<summary style="cursor:pointer">Пульт с телефона · Показать QR и адрес</summary><select></select><div></div>'
 const select=box.querySelector('select'), panel=box.querySelector('div')
 for(const ip of info.addresses)select.add(new Option(ip,ip))
 let serial=0
 async function render(){
  const rev=++serial
  panel.replaceChildren()
  if(!box.open)return
  try{
   const ip=select.value
   panel.textContent=ip+' …'
   const {url,network,dots,size}=await (await checked('/operator-qr?'+new URLSearchParams({admin,ip,port:location.port}))).json()
   if(rev!==serial||!box.open||!box.isConnected)return
   const c=document.createElement('canvas'),p=c.getContext('2d')
   c.width=c.height=(size+8)*5
   c.style.cssText='display:block;width:auto;max-width:100%;margin:12px 0'
   p.fillStyle='white';p.fillRect(0,0,c.width,c.height);p.fillStyle='black'
   dots.forEach((v,i)=>{if(v)p.fillRect((4+i%size)*5,(4+Math.floor(i/size))*5,5,5)})
   const copy=document.createElement('button');copy.textContent='Скопировать адрес пульта'
   copy.onclick=()=>navigator.clipboard.writeText(url)
   panel.replaceChildren(document.createTextNode(network+' · '+ip),c,copy)
  }catch(e){panel.textContent=e.message}
 }
 box.ontoggle=render;select.onchange=render
 dialog.prepend(box)
 dialog.addEventListener('close',()=>{box.open=false;panel.replaceChildren()},{once:true})
}

async function pollRemote(){
 if(!info.lan)return
 try{
  const cues=project?.cues.map(q=>project.scenes.find(s=>s.id===q.id)?.name||'')||[]
  const state={live:live?.name||'',prepared:cues[qi]||'',cues,index:qi,notes:project?.cues[qi]?.notes||'',videos:controls.videos(),viewer:'/?key='+info.key+'&out=0',outputs:Math.max(1,...(project?.scenes.map(s=>s.screens.length)||[]))}
  const {commands,health}=await (await checked('/operator-state?admin='+admin,{method:'POST',body:JSON.stringify(state)})).json()
  const status=$('#readiness')
  if(status&&clients.length){status.title=health[1];status.style.color=health[0]?'':'#ff967d'}
  for(const cmd of commands){
   if(await controls.command(cmd))continue
   if(cmd==='black'){await publish(null);continue}
   if(!project)continue
   if(mode!=='show')show()
   await action(cmd)
  }
 }catch(e){console.warn(e)}
 finally{setTimeout(pollRemote,120)}
}

