import {pickCapture} from './capture.js'
import {pickPlaylist} from './playlist.js'
import {mixer,resetAudio} from './audio.js'
import {createFeeds} from './feeds.js'
const devices=new Map(),onAir=new Set(),textures=new WeakMap()
let feeds
export function initInputs(admin,key){feeds=createFeeds({admin,key})}
export function connected(l){return devices.has(l?.feedId)}
export function disconnect(id){
 const input=devices.get(id)
 if(!input)return
 devices.delete(id)
 input.stream.getTracks().forEach(t=>t.stop())
 input.video.srcObject=null
 onAir.delete(id)
 feeds.stop(id)
}
export function resetInputs(){
 for(const id of devices.keys())disconnect(id)
 resetAudio()
}
export function syncInputs(project,live){
 if(!devices.size)return
 const active=new Set()
 for(const s of live?.screens||[])for(const l of s.layers){
  if(l.kind==='live'&&l.visible&&devices.has(l.feedId))active.add(l.feedId)
 }
 for(const id of active){
  feeds.send(id,devices.get(id).video)
  onAir.add(id)
 }
 for(const id of onAir)if(!active.has(id)){onAir.delete(id);feeds.stop(id)}
 for(const id of devices.keys()){
  if(!project.scenes.some(sc=>sc.screens.some(s=>s.layers.some(l=>l.feedId===id))))disconnect(id)
 }
}
export function inputFrame(l,admin){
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
export function sourcesMenu(dialog,action){
 const groups=[
  ['Видеозахват',[['camera','Камера / карта захвата'],['obs','OBS Virtual Camera'],['display','Монитор'],['window','Окно приложения'],['game','Игра · захват окна'],['browser','Браузер · окно / вкладка']]],
  ['Медиа и графика',[['media','Фото / видео'],['slideshow','Слайд-шоу'],['playlist','Плейлист'],['rect','Цвет'],['text','Текст'],['txt','Текст из файла']]],
  ['Звук пульта',[['audio','Микрофон / звук ПК / файл']]]
 ]
 dialog.innerHTML='<h2>Источники</h2>'+groups.map(([group,items])=>'<h3>'+group+'</h3><div class="source-grid">'+items.map(([id,text])=>'<button data-source="'+id+'">'+text+'</button>').join('')+'</div>').join('')+
 '<p>Захват включается вручную. В эфире приёмники получают исходное видео до наложения маски. Используйте доверенную сеть.</p><button data-act="close">Закрыть</button>'
 for(const btn of dialog.querySelectorAll('[data-source]'))btn.onclick=()=>{
  dialog.addEventListener('close',()=>action(btn.dataset.source),{once:true})
  dialog.close()
 }
 dialog.showModal()
}
export async function addSource(kind,{dialog,toast,register,make,screen,existing,refresh}){
 dialog.innerHTML=''
 if(kind==='audio'){mixer(dialog,toast);return}
 if(kind==='txt'){
  const file=await new Promise(resolve=>{
   const input=document.createElement('input')
   input.type='file';input.accept='.txt,text/plain'
   input.onchange=()=>resolve(input.files[0]);input.oncancel=()=>resolve(null);input.click()
  })
  if(!file)return
  if(file.size>65536)throw Error('Размер текста превышает 64 КБ')
  return {...make('text'),text:await file.text(),name:file.name}
 }
 if(kind==='playlist'||kind==='slideshow'){
  const result=await pickPlaylist({dialog,kind,register,toast})
  if(result)return {...make('playlist'),...result,x:0,y:0,w:screen.w,h:screen.h}
  return
 }
 const input=await pickCapture({dialog,kind,toast})
 if(!input)return
 const {video,stream,name,ring}=input
 const feedId=existing?.feedId||crypto.randomUUID()
 disconnect(feedId)
 devices.set(feedId,input)
 stream.getVideoTracks()[0].addEventListener('ended',()=>{
  if(devices.get(feedId)===input){disconnect(feedId);refresh();toast('Захват остановлен')}
 })
 if(existing){existing.feedId=feedId;refresh();return}
 const ratio=ring?1:video.videoWidth/video.videoHeight
 const h=Math.round(Math.min(screen.h*.6,screen.w*.8/ratio)),w=Math.round(h*ratio)
 return {...make('live'),name,feedId,capture:kind,x:(screen.w-w)/2,y:(screen.h-h)/2,w,h,
  mask:ring?'ellipse':'none',border:ring?2:0,mirror:false}
}
