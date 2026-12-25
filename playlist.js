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

function inspect(entry){
 return new Promise(resolve=>{
  const {media,url,video}=entry
  const finish=ok=>{
   clearTimeout(timeout)
   media.onerror=media.onloadedmetadata=media.onload=null
   resolve(ok)
  }
  const timeout=setTimeout(()=>finish(false),15000)
  media.onerror=()=>finish(false)
  if(video){
   media.muted=true;media.preload='metadata'
   media.onloadedmetadata=()=>{
    entry.duration=media.duration
    finish(media.videoWidth&&Number.isFinite(media.duration)&&media.duration>0)
   }
  }else media.onload=()=>finish(media.naturalWidth>0)
  media.src=url
 })
}

export async function pickPlaylist({dialog,kind,register,toast}){
 const slides=kind==='slideshow',title=slides?'Слайд-шоу':'Плейлист'
 const formats=['image/jpeg','image/png','image/webp','image/gif']
 if(!slides)formats.push('video/mp4','video/webm','video/ogg')
 dialog.innerHTML=`
  <h2>${title}</h2>
  <label>Имя слоя<input name="layerName" maxlength="100" value="${title}"></label>
  <p>Перетащите сюда ${slides?'изображения':'изображения и видео'} или выберите файлы. Стрелки меняют порядок воспроизведения.</p>
  <div class="row">
   <button name="browse">Добавить файлы…</button>
   <input type="file" multiple hidden accept="${formats.join(',')}">
   <label>Фото, с <input name="seconds" style="width:76px" type="number" value="5" min=".01" max="86400" step=".01"></label>
   <button name="apply">Для всех фото</button>
  </div>
  <div class="sequence-files" style="max-height:42vh;overflow:auto;scrollbar-width:thin"></div>
  <p role="status" aria-live="polite"></p>
  <div class="row"><button name="cancel">Отмена</button><button name="create" class="primary" disabled>Создать слой</button></div>`
 const $=selector=>dialog.querySelector(selector)
 const input=$('[type=file]'),list=$('.sequence-files'),status=$('[role=status]')
 const defaults=$('[name=seconds]'),create=$('[name=create]'),browse=$('[name=browse]')
 const entries=[],pending=new Set()
 let busy=false,closed=false,result=null
 const seconds=n=>+n.toFixed(3)+' с'
 function update(){
  const duration=entries.reduce((sum,item)=>sum+item.duration,0)
  create.disabled=busy||!entries.length||!!list.querySelector(':invalid')
  browse.disabled=busy
  status.textContent=busy?'Чтение файлов…':entries.length+' файлов · '+seconds(duration)
 }
 function release(item){
  item.media.removeAttribute('src')
  if(item.video)item.media.load()
  URL.revokeObjectURL(item.url)
 }
 function render(){
  list.replaceChildren()
  entries.forEach((entry,i)=>{
   const row=document.createElement('div')
   row.style.cssText='display:flex;align-items:center;gap:6px;border-bottom:1px solid #444;padding:5px 0'
   row.innerHTML=`<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
     <input style="width:88px" type="number" min=".01" max="86400" step=".01" aria-label="Длительность, с">
     <button title="Выше">↑</button><button title="Ниже">↓</button><button title="Удалить из списка">×</button>`
   const label=row.querySelector('span')
   label.textContent=(i+1)+' · '+entry.file.name
   label.title=entry.file.name
   entry.media.style.cssText='width:54px;height:36px;object-fit:contain;background:#151515'
   row.prepend(entry.media)
   const field=row.querySelector('input')
   if(entry.video){
    field.type='text';field.readOnly=true;field.value=seconds(entry.duration)
    field.style.flex='none';field.title='Длительность видео'
   }else{
    field.value=entry.duration;field.required=true
    field.oninput=()=>{if(field.validity.valid)entry.duration=+field.value;update()}
   }
   const [up,down,remove]=row.querySelectorAll('button')
   up.disabled=i===0;down.disabled=i===entries.length-1
   function move(to){
    entries.splice(i,1)
    entries.splice(to,0,entry)
    render()
    list.children[to].scrollIntoView({block:'nearest'})
   }
   up.onclick=()=>move(i-1);down.onclick=()=>move(i+1)
   remove.onclick=()=>{release(entry);entries.splice(i,1);render()}
   list.append(row)
  })
  update()
 }
 function validDefault(){
  defaults.required=true
  if(defaults.reportValidity())return +defaults.value
 }
 async function add(files){
  const duration=validDefault()
  if(!duration||busy||closed||!files.length)return
  busy=true;update()
  const errors=[]
  for(const file of files){
   if(!formats.includes(file.type)){errors.push(file.name);continue}
   const video=file.type.startsWith('video/')
   const entry={file,video,duration,url:URL.createObjectURL(file),media:video?document.createElement('video'):new Image()}
   pending.add(entry)
   const ok=await inspect(entry)
   if(closed)return
   pending.delete(entry)
   if(ok)entries.push(entry)
   else{errors.push(file.name);release(entry)}
  }
  busy=false;render()
  if(errors.length){
   const warning='Не удалось добавить '+errors.length+' файлов. Проверьте формат '+errors[0]
   status.textContent=warning
   toast(warning)
  }
 }
 browse.onclick=()=>input.click()
 input.onchange=()=>{const files=[...input.files];input.value='';add(files)}
 $('[name=apply]').onclick=()=>{
  const duration=validDefault()
  if(!duration)return
  for(const entry of entries)if(!entry.video)entry.duration=duration
  render()
 }
 dialog.ondragover=e=>e.preventDefault()
 dialog.ondrop=e=>{e.preventDefault();add([...e.dataTransfer.files])}
 $('[name=cancel]').onclick=()=>dialog.close()
 create.onclick=()=>{
  result={name:$('[name=layerName]').value.trim()||title,
   items:entries.map(({file,duration,video})=>({asset:register(file),duration,video}))}
  dialog.close()
 }
 update()
 await new Promise(resolve=>{
  dialog.addEventListener('close',resolve,{once:true})
  dialog.showModal()
 })
 closed=true
 dialog.ondragover=dialog.ondrop=null
 for(const entry of [...entries,...pending])release(entry)
 dialog.replaceChildren()
 return result
}
