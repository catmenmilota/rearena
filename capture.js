// Live hardware is requested from a user gesture and never persisted as a device grant.
const hints={
 camera:['Камера или карта захвата','Подключите веб-камеру или USB-карту захвата. После разрешения доступа в списке появятся названия устройств.'],
 obs:['Виртуальная камера OBS','В OBS Studio выберите сцену и нажмите «Запустить виртуальную камеру». Обновите список устройств и выберите OBS Virtual Camera.'],
 display:['Захват монитора','В системном окне выберите монитор. Если возможно, используйте отдельный экран, чтобы не получить повторяющееся изображение пульта.'],
 window:['Захват окна','В системном окне выберите нужное приложение. Некоторые программы при сворачивании перестают обновлять изображение.'],
 game:['Захват игры','Включите в игре оконный режим без рамки. Выберите окно игры или весь монитор. Для отдельного захвата игры в OBS используйте виртуальную камеру.'],
 browser:['Захват браузера','Выберите окно браузера. Если программа предлагает вкладки, можно выбрать одну вкладку. Для отдельной вкладки в настольной версии откройте её в собственном окне.']
}
const failures={
 NotAllowedError:'Доступ не предоставлен. Выберите источник ещё раз или проверьте разрешения Windows и приложения.',
 NotFoundError:'Нет доступного видеоисточника. Проверьте подключение и обновите список.',
 NotReadableError:'Устройство занято или источник недоступен. Закройте другие программы захвата и повторите попытку.',
 OverconstrainedError:'Выбранное устройство больше недоступно. Обновите список.',
 AbortError:'Выбор прерван. Можно повторить попытку.',
 InvalidStateError:'Верните фокус окну ReArena и повторите выбор.'
}
const stop=stream=>stream?.getTracks().forEach(track=>track.stop())

export async function pickCapture({dialog,kind,toast}){
 const camera=kind==='camera'||kind==='obs'
 const media=navigator.mediaDevices
 if(!media?.[camera?'getUserMedia':'getDisplayMedia']){
  toast(camera?'В этом окне недоступен доступ к камере.':'Системный захват недоступен. Попробуйте виртуальную камеру OBS.')
  return null
 }
 const [title,hint]=hints[kind]||hints.display
 dialog.innerHTML=`<h2></h2><p></p>
 <div class="row"><select aria-label="Видеоисточник" style="margin:0"></select><button type="button">Обновить</button></div>
 <div style="background:#111316;height:min(31vh,270px);display:grid;place-items:center;margin:12px 0;overflow:hidden">
  <video muted playsinline style="height:100%;width:100%;min-height:0;object-fit:contain"></video>
 </div>
 <label><input type="checkbox"> Круглая маска</label>
 <p role="status" style="min-height:2em">Для предпросмотра выберите источник. Запрашивается только видео.</p>
 <div class="row"><button type="button"></button><span></span><button type="button">Отмена</button><button type="button" class="primary" disabled>Добавить слой</button></div>`
 dialog.querySelector('h2').textContent=title
 dialog.querySelector('p').textContent=hint
 const video=dialog.querySelector('video')
 const [refresh,connect,cancel,confirm]=dialog.querySelectorAll('button')
 const devices=dialog.querySelector('select')
 const ring=dialog.querySelector('input')
 const status=dialog.querySelector('[role=status]')
 video.muted=true
 if(!camera)devices.parentElement.style.display='none'
 connect.textContent=camera?'Подключить':'Выбрать источник'
 ring.onchange=()=>{video.style.clipPath=ring.checked?'circle(closest-side)':''}
 let generation=0,enumeration=0,stream=null,finished=false,name=''
 function reset(){
  generation++
  stop(stream);stream=null
  video.srcObject=null
  confirm.disabled=true
  connect.disabled=false
 }
 async function list(){
  if(!camera)return
  const token=++enumeration
  const previous=stream?.getVideoTracks()[0]?.getSettings().deviceId||devices.value
  try{
   const sources=(await media.enumerateDevices()).filter(d=>d.kind==='videoinput')
   if(finished||token!==enumeration)return
   devices.replaceChildren()
   const obs=sources.find(d=>/\bobs\b/i.test(d.label))
   sources.forEach((d,i)=>devices.add(new Option(d.label||'Видеоисточник '+(i+1),d.deviceId)))
   if(!sources.length)devices.add(new Option('Устройство по умолчанию',''))
   if(previous&&sources.some(d=>d.deviceId===previous))devices.value=previous
   else if(kind==='obs'&&obs)devices.value=obs.deviceId
   if(kind==='obs'&&!obs&&!stream&&sources.some(d=>d.label))status.textContent='OBS Virtual Camera не найдена. Запустите её в OBS и обновите список.'
  }catch{
   if(!finished&&!stream)status.textContent='Список недоступен. Попробуйте подключить устройство по умолчанию.'
  }
 }
 return new Promise(resolve=>{
  function finish(result){
   if(finished)return
   finished=true
   if(!result)reset()
   else video.srcObject=null
   media.removeEventListener?.('devicechange',list)
   dialog.removeEventListener('close',closed)
   dialog.removeEventListener('cancel',closed)
   if(dialog.open)dialog.close()
   resolve(result)
  }
  function closed(event){
   // A previous invocation can deliver its queued close after this dialog reopened.
   if(event?.type==='close'&&dialog.open)return
   if(event?.type==='cancel')event.preventDefault()
   finish(null)
  }
  dialog.addEventListener('close',closed)
  dialog.addEventListener('cancel',closed)
  cancel.onclick=closed
  refresh.onclick=list
  devices.onchange=()=>{
   reset()
   status.textContent='Нажмите «Подключить» для проверки выбранного устройства.'
  }
  confirm.onclick=async()=>{
   if(stream?.active&&stream.getVideoTracks()[0]?.readyState==='live'){
    // Removing the preview element from the dialog would pause it on the next task.
    // Keep the compositor's video detached from the start.
    const token=generation
    const live=document.createElement('video')
    live.muted=true
    live.playsInline=true
    live.srcObject=stream
    confirm.disabled=true
    try{
     await live.play()
     if(finished||generation!==token){live.srcObject=null;return}
     finish({video:live,stream,name,ring:ring.checked})
    }catch{
     if(finished||generation!==token)return
     reset()
     status.textContent='Не удалось запустить видео. Подключите устройство повторно.'
    }
   }
  }
  connect.onclick=async()=>{
   reset()
   const token=generation
   connect.disabled=true
   status.textContent='Ожидаем разрешения и первый кадр…'
   try{
    const id=devices.value
    // Browsers and WebView2 control the final picker. Display surface is a hint only.
    const next=camera
     ?await media.getUserMedia({video:{...(id?{deviceId:{exact:id}}:{}),width:{ideal:1920},height:{ideal:1080}},audio:false})
     :await media.getDisplayMedia({video:{displaySurface:kind==='display'?'monitor':kind==='browser'?'browser':'window'},audio:false})
    if(finished||token!==generation){stop(next);return}
    stream=next
    const track=stream.getVideoTracks()[0]
    track.addEventListener('ended',()=>{
     if(finished||token!==generation)return
     reset()
     status.textContent='Захват остановлен. Выберите источник заново.'
    },{once:true})
    video.srcObject=stream
    await video.play()
    if(finished||token!==generation)return
    name=track.label||title
    const resolution=video.videoWidth+' × '+video.videoHeight
    status.textContent=name+' · '+resolution
    if(kind==='obs'&&!/\bobs\b/i.test(name))status.textContent+=' · Используется другая камера. Для OBS выберите OBS Virtual Camera.'
    confirm.disabled=false
    list()
   }catch(error){
    if(finished||token!==generation)return
    reset()
    status.textContent=failures[error.name]||'Нет изображения. Проверьте источник и повторите попытку.'
   }finally{
    if(!finished&&token===generation)connect.disabled=false
   }
  }
  dialog.showModal()
  if(camera){media.addEventListener?.('devicechange',list);list()}
 })
}
