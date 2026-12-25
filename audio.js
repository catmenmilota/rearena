// Session-only audio inputs. Monitoring starts muted to avoid a feedback loop.
let ctx,timer
const channels=new Set()
export function resetAudio(){
 for(const ch of channels)ch.stop()
 if(ctx)ctx.close().catch(()=>{})
 ctx=null
 clearInterval(timer)
}
export function mixer(dialog,toast){
 dialog.innerHTML=`<h2>Звук · локальный микшер</h2>
 <p>Выберите устройство или поделитесь вкладкой, окном или экраном со звуком. Для приложения доступность звука зависит от системного диалога.</p>
 <div class="row"><select aria-label="Аудиовход"><option value="">Вход по умолчанию</option></select>
 <button id="mic">＋ Микрофон</button><button id="sound">＋ Звук ПК</button><button id="audioFile">＋ Файл</button></div>
 <input type="file" accept="audio/*" hidden>
 <div class="channels"></div><p>Прослушивание идёт через аудиовыход пульта. Для микрофона используйте наушники. Источники действуют до отключения или смены проекта. По сети звук не передаётся.</p>
 <button data-act="close">Закрыть</button>`
 const find=s=>dialog.querySelector(s)
 dialog.showModal()
 async function refresh(){
  const select=find('select')
  if(!select||!navigator.mediaDevices)return
  const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[])
  select.length=1
  for(const d of devices.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default'))select.add(new Option(d.label||'Вход '+select.length,d.deviceId))
 }
 refresh()
 function render(){
  const list=find('.channels')
  if(!list)return
  list.replaceChildren()
  for(const ch of channels){
   const row=document.createElement('div')
   row.innerHTML='<h3></h3><div class="row"><meter min="0" max="1"></meter><input type="range" min="0" max="1" step=".01" aria-label="Громкость"><label><input type="checkbox">Слышать</label><button>Отключить</button></div>'
   row.querySelector('h3').textContent=ch.name
   const [level,monitor]=row.querySelectorAll('input')
   level.value=ch.level;monitor.checked=ch.monitor
   level.oninput=monitor.onchange=()=>{
    ch.level=+level.value;ch.monitor=monitor.checked
    ch.gain.gain.value=ch.monitor?ch.level:0
   }
   ch.meter=row.querySelector('meter')
   row.querySelector('button').onclick=ch.stop
   if(ch.audio)row.append(ch.audio)
   list.append(row)
  }
 }
 async function start(kind,file){
  let stream,audio
  try{
   ctx??=new AudioContext()
   await ctx.resume()
   let name,input
   if(file){
    audio=new Audio(URL.createObjectURL(file));audio.controls=true
    input=ctx.createMediaElementSource(audio);name=file.name
   }else{
    const id=find('select').value
    stream=kind==='mic'?await navigator.mediaDevices.getUserMedia({audio:id?{deviceId:{exact:id}}:true}):
     await navigator.mediaDevices.getDisplayMedia({video:true,audio:true})
    stream.getVideoTracks().forEach(t=>t.stop())
    if(!stream.getAudioTracks().length)throw Error('Звук не выбран или недоступен. Выберите вкладку с передачей звука.')
    name=stream.getAudioTracks()[0].label
    input=ctx.createMediaStreamSource(stream)
   }
   if(!dialog.open||!find('.channels'))throw Error('Добавление отменено')
   const analyser=ctx.createAnalyser(),gain=ctx.createGain()
   analyser.fftSize=512;gain.gain.value=0
   input.connect(analyser).connect(gain).connect(ctx.destination)
   const ch={name,analyser,gain,level:.5,monitor:false,audio,stop(){
    channels.delete(ch);input.disconnect();gain.disconnect()
    stream?.getTracks().forEach(t=>t.stop())
    if(audio){audio.pause();URL.revokeObjectURL(audio.src)}
    render()
   }}
   stream?.getAudioTracks()[0].addEventListener('ended',ch.stop)
   channels.add(ch);refresh();render()
  }catch(e){
   stream?.getTracks().forEach(t=>t.stop())
   if(audio)URL.revokeObjectURL(audio.src)
   toast(e.message)
   if(dialog.open&&find('.channels'))find('.channels').insertAdjacentText('beforeend',e.message)
  }
 }
 find('#mic').onclick=()=>start('mic')
 find('#sound').onclick=()=>start('display')
 find('#audioFile').onclick=()=>find('input[type=file]').click()
 find('input[type=file]').onchange=e=>{if(e.target.files[0])start('file',e.target.files[0]);e.target.value=''}
 render()
 const data=new Float32Array(512)
 timer=setInterval(()=>{
  for(const ch of channels){
   ch.analyser.getFloatTimeDomainData(data)
   ch.meter.value=data.reduce((peak,v)=>Math.max(peak,Math.abs(v)),0)
  }
 },60)
 dialog.addEventListener('close',()=>clearInterval(timer),{once:true})
}
