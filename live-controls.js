import {sceneClock} from './animation.js'

const types={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
 mp4:'video/mp4',webm:'video/webm',ogg:'video/ogg',ogv:'video/ogg'}
const documents=['pdf','pptx','ppsx','potx']
const accept=Object.keys(types).concat(documents,'txt').map(ext=>'.'+ext).join(',')
const isDeck=l=>Array.isArray(l.items)&&l.items.length&&Number.isInteger(l.slide)
const token=(sc,i,j,l)=>[sc.start,i,j,l.id,l.asset].join('-')
const clampSlide=(l,i)=>Math.min(l.items.length-1,Math.max(0,i))

async function dimensions(blob,video){
 const url=URL.createObjectURL(blob),m=video?document.createElement('video'):new Image()
 try{
  return await new Promise((resolve,reject)=>{
   let timer
   const fail=()=>{clearTimeout(timer);reject(Error('Не удалось декодировать файл'))}
   timer=setTimeout(fail,15000)
   m.onerror=fail
   if(video){m.muted=true;m.preload='metadata'}
   m[video?'onloadedmetadata':'onload']=()=>{
    clearTimeout(timer)
    const w=video?m.videoWidth:m.naturalWidth,h=video?m.videoHeight:m.naturalHeight
    if(!w||!h)fail()
    else resolve([w,h])
   }
   m.src=url
  })
 }finally{
  m.onerror=m.onload=m.onloadedmetadata=null
  m.removeAttribute('src')
  if(video)m.load()
  URL.revokeObjectURL(url)
 }
}

function frame([w,h],screen){
 const z=Math.min(screen.w/w,screen.h/h)
 return {x:(screen.w-w*z)/2,y:(screen.h-h*z)/2,w:w*z,h:h*z}
}

function element(tag,text){
 const el=document.createElement(tag)
 if(text!=null)el.textContent=text
 return el
}

export function createLiveControls(api){
 const {makeLayer,register,toast}=api
 let draft,manual=true,serial=0
 const error=e=>toast(e.message||String(e))

 async function importLayer(file,s){
  const name=file.name,ext=name.split('.').pop().toLowerCase()
  if(!file.size)throw Error('Пустой файл')
  if(ext==='txt'){
   if(file.size>1024*1024)throw Error('Текстовый файл больше 1 МБ')
   return {...makeLayer('text',s),name,text:(await file.text()).slice(0,65536)}
  }
  if(documents.includes(ext)){
   if(file.size>256*1024*1024)throw Error('Размер документа превышает 256 МБ')
   const res=await fetch('/document?'+new URLSearchParams({admin:api.admin,ext}),{method:'POST',body:file})
   if(!res.ok)throw Error('Не удалось преобразовать документ · '+res.status)
   const pages=await res.json()
   if(!Array.isArray(pages)||!pages.length)throw Error('Нет страниц для показа')
   const layer={...makeLayer('playlist',s),name,items:[],document:true,slide:0,loop:false}
   for(let i=0;i<pages.length;i++){
    const bytes=typeof Uint8Array.fromBase64==='function'?Uint8Array.fromBase64(pages[i]):
     Uint8Array.from(atob(pages[i]),c=>c.charCodeAt(0))
    pages[i]=null
    const blob=new Blob([bytes],{type:'image/png'})
    if(!i)Object.assign(layer,frame(await dimensions(blob,false),s))
    layer.items.push({asset:register(blob),name:name+' · '+(i+1),duration:5,video:false})
    if(i%8===7)await new Promise(resolve=>setTimeout(resolve,0))
   }
   return layer
  }
  const mime=types[ext]||file.type
  if(!Object.values(types).includes(mime))throw Error('Неподдерживаемый формат')
  const video=mime.startsWith('video/')
  const data=file.type===mime?file:file.slice(0,file.size,mime)
  const bounds=frame(await dimensions(data,video),s)
  return {...makeLayer(video?'video':'image',s),name,asset:register(data),...bounds}
 }
 async function files(fileList,s){
  const layers=[]
  for(const file of Array.from(fileList)){
   try{layers.push(await importLayer(file,s))}
   catch(e){toast(file.name+' · '+e.message)}
  }
  return layers
 }

 function state(){
  const {live}=api.get()
  if(draft&&(draft.start!==live?.start||draft.revision===live?.revision||draft.exitAt!==live?.exitAt))draft=null
  return draft||live
 }
 function videos(){
  const live=state(),seen=new Set(),rows=[]
  live?.screens.forEach((s,i)=>s.layers.forEach((l,j)=>{
   const key=l.linkId||l.id
   if(l.kind!=='video'||seen.has(key))return
   seen.add(key)
   rows.push({token:token(live,i,j,l),name:s.name+' · '+l.name,playing:l.transport?.playing??!l.manualStart})
  }))
  return rows
 }

 // Changes only touch a detached program copy. The old scene keeps playing
 // during conversion and upload. Rapid commands reuse the latest draft.
 async function edit(change){
  const current=state()
  if(!current?.screens?.length)return false
  const sc=structuredClone(current)
  if(!change(sc))return false
  delete sc.activateAt
  // The publisher stamps a copy after upload. Match its SSE echo by revision
  // to adopt the authoritative transport times, even on overlapping commands.
  sc.revision='live-'+api.now()+'-'+(++serial)
  draft=sc
  try{
   await api.publish(sc)
   return true
  }catch(e){
   if(draft===sc)draft=null
   error(e);return false
  }
 }
 function modify(i,id,change){
  return edit(sc=>{
   const s=sc.screens[i],l=s?.layers.find(l=>l.id===id)
   if(!l||change(l,s)===false)return false
   api.syncLinked(sc,s)
   return true
  })
 }
 function transport(live,l,action){
  const now=api.now(),v=l.transport
  let pos=v?v.pos+(v.playing?Math.max(0,now-(v.at||now))/1000:0):
   l.manualStart?0:sceneClock(live,(now-live.start)/1000,now)
  let playing=v?.playing??!l.manualStart
  if(action==='stop'||action==='restart')pos=0
  if(action==='back')pos=Math.max(0,pos-5)
  if(action==='ahead')pos+=5
  if(action==='pause'||action==='stop')playing=false
  if(action==='play'||action==='restart')playing=true
  l.transport={pos,playing,at:0}
 }
 async function command(cmd){
  if(cmd==='slide-next'||cmd==='slide-prev'){
   return edit(sc=>{
    let changed=false
    for(const s of sc.screens)for(const l of s.layers)if(isDeck(l)){
     const next=clampSlide(l,l.slide+(cmd==='slide-next'?1:-1))
     if(next!==l.slide){l.slide=next;changed=true}
    }
    return changed
   })
  }
  const match=/^media (play|pause|restart|stop|ahead|back) (\S+)$/.exec(cmd)
  if(!match)return false
  return edit(sc=>{
   for(const [i,s] of sc.screens.entries())for(const [j,l] of s.layers.entries()){
    if(l.kind!=='video'||token(sc,i,j,l)!==match[2])continue
    transport(sc,l,match[1])
    api.syncLinked(sc,s)
    return true
   }
   return false
  })
 }

 function choose(i,target){
  const sc=state(),s=sc?.screens[i],project=api.get().project,wait=manual
  if(!s)return
  const picker=element('input')
  picker.type='file';picker.multiple=!target;picker.accept=accept
  picker.onchange=async()=>{
   if(!picker.files.length)return
   try{
    toast('Подготовка материалов…')
    const layers=await files(picker.files,s)
    if(!layers.length)return
    const current=state(),screen=current?.screens[i]
    if(api.get().project!==project||current?.start!==sc.start||!screen||
       target&&!screen.layers.some(l=>l.id===target.id&&l.asset===target.asset&&l.items?.[0]?.asset===target.items?.[0]?.asset)){
     toast('Эфир изменился. Выберите источник заново.');return
    }
    for(const l of layers)if(l.kind==='video'){
     l.manualStart=wait
     l.transport={pos:0,playing:!wait,at:0}
    }
    if(!target)await edit(next=>{next.screens[i].layers.push(...layers);return true})
    else await modify(i,target.id,l=>{
     // Keep the frame, mask, links, dynamic fields and animation.
     for(const k of ['kind','name','asset','items','slide','document','capture','feedId','device','manualStart','transport','text']){
      if(k in layers[0])l[k]=layers[0][k]
      else delete l[k]
     }
    })
   }catch(e){error(e)}
  }
  picker.click()
 }

 function mount(){
  const views=document.querySelector('.show .views')
  if(!views)return
  document.querySelector('#live-controls')?.remove()
  const {oi:i}=api.get(),live=state(),s=live?.screens[i]
  if(!s)return
  const panel=element('div')
  panel.id='live-controls'
  function row(){
   const el=element('div')
   el.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;margin-top:2px;background:#2a2d31;border-left:2px solid #d96864'
   panel.append(el);return el
  }
  function button(parent,title,fn,disabled=false){
   const b=element('button',title)
   b.type='button';b.disabled=disabled
   b.onclick=()=>Promise.resolve().then(fn).catch(error)
   parent.append(b)
  }
  const head=row(),title=element('strong','В эфире · '+s.name)
  title.style.cssText='color:#ff857c;margin-right:auto'
  head.append(title)
  const label=element('label'),check=element('input')
  check.type='checkbox';check.checked=manual;check.onchange=()=>{manual=check.checked}
  label.append(check,' Новые видео ждут запуска')
  head.append(label)
  button(head,'＋ Добавить источник',()=>choose(i))
  for(const [j,l] of s.layers.entries()){
   const el=row(),name=element('span',l.name)
   name.style.cssText='flex:1;min-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
   name.title=l.name;el.append(name)
   if(l.kind==='video'){
    const playing=l.transport?.playing??!l.manualStart
    const id=token(live,i,j,l)
    for(const [a,text] of [playing?['pause','Пауза']:['play','Пуск'],['restart','С начала'],['back','−5 с'],['ahead','+5 с'],['stop','Стоп']]){
     button(el,text,()=>command('media '+a+' '+id))
    }
   }else if(isDeck(l)){
    const step=n=>modify(i,l.id,v=>{v.slide=clampSlide(v,v.slide+n)})
    button(el,'‹ Слайд',()=>step(-1),l.slide<=0)
    el.append(element('output',(l.slide+1)+' / '+l.items.length))
    button(el,'Слайд ›',()=>step(1),l.slide>=l.items.length-1)
   }else if(l.kind==='text'){
    const field=element('input')
    field.value=l.text||'';field.style.cssText='flex:2;min-width:120px'
    field.setAttribute('aria-label',l.name)
    const apply=()=>modify(i,l.id,v=>{v.text=field.value})
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();apply()}}
    el.append(field);button(el,'Применить',apply)
   }
   button(el,'Заменить…',()=>choose(i,l))
   button(el,'Убрать',()=>modify(i,l.id,(v,screen)=>{screen.layers.splice(screen.layers.indexOf(v),1)}))
  }
  views.after(panel)
 }
 return {mount,videos,command,files}
}
