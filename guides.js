// Editor overlays stay outside the composition canvas and its GPU render pass.
const hidden=new WeakSet()
const clamp=(value,limit)=>Math.min(limit,Math.max(0,value))
let listeners
export function mountGuides({screen,viewport,dirty,toast}){
 listeners?.abort()
 listeners=new AbortController()
 const stage=document.querySelector('.stage'),board=stage.querySelector('#artboard')
 const overlay=document.createElement('div')
 overlay.className='annotation-overlay'
 stage.append(overlay)
 const guides=Array.isArray(screen.guides)?screen.guides.filter(g=>g&&['x','y'].includes(g.axis)&&Number.isFinite(g.position)):[]
 const notes=Array.isArray(screen.comments)?screen.comments.filter(n=>n&&Number.isFinite(n.x)&&Number.isFinite(n.y)&&typeof n.text==='string'):[]
 const nodes=new Map()
 const hint=document.createElement('output')
 hint.hidden=true
 overlay.append(hint)
 let armed=false,drag=null
 function update(){
  screen.guides=guides
  screen.comments=notes
  dirty()
  refresh()
 }
 function pointer(e){
  const box=board.getBoundingClientRect()
  return {x:Math.round((e.clientX-box.left)*screen.w/box.width),y:Math.round((e.clientY-box.top)*screen.h/box.height)}
 }
 function refresh(){
  if(!stage.isConnected)return
  const area=stage.getBoundingClientRect(),box=board.getBoundingClientRect()
  const x=v=>box.left-area.left+v*box.width/screen.w+'px'
  const y=v=>box.top-area.top+v*box.height/screen.h+'px'
  const visible=new Set([...hidden.has(screen)?[]:guides,...notes])
  if(drag)visible.add(drag.item)
  for(const [item,node] of nodes)if(!visible.has(item)){node.remove();nodes.delete(item)}
  let count=0
  for(const item of visible){
   let node=nodes.get(item)
   if(!node){
    node=document.createElement(item.axis?'div':'button')
    node.className=item.axis?'guide-line guide-'+item.axis:'comment-pin'
    if(!item.axis){
     node.type='button'
     node.onclick=e=>{if(e.detail===0)edit(item)}
    }
    nodes.set(item,node);overlay.append(node)
   }
   const pos=drag?.item===item?drag.preview:item
   if(item.axis){
    if(item.axis==='x')node.style.left=x(pos.position)
    else node.style.top=y(pos.position)
    node.title=item.axis.toUpperCase()+' = '+pos.position+' px · Потяните на линейку для удаления'
   }else{
    node.style.left=x(pos.x);node.style.top=y(pos.y)
    node.textContent=++count;node.title=item.text
    node.setAttribute('aria-label','Комментарий '+count+' · '+item.text)
   }
  }
 }
 function edit(note,isNew=false){
  const dialog=document.querySelector('dialog')
  if(dialog.open)return
  dialog.innerHTML='<form class="note-editor"><h2>Комментарий</h2><label>Заметка для редактора<textarea rows="5" maxlength="4000" required placeholder="Например, заменить логотип перед эфиром"></textarea></label><div class="row"><button type="button" class="erase">Удалить</button><button type="button" class="cancel">Отмена</button><button class="primary">Сохранить</button></div></form>'
  const form=dialog.firstElementChild,field=form.querySelector('textarea')
  field.value=note.text
  const erase=form.querySelector('.erase')
  if(isNew)erase.remove()
  else erase.onclick=()=>{notes.splice(notes.indexOf(note),1);update();dialog.close()}
  form.querySelector('.cancel').onclick=()=>dialog.close()
  form.onsubmit=e=>{
   e.preventDefault()
   if(!field.value.trim()){field.focus();return}
   note.text=field.value.trim()
   if(isNew)notes.push(note)
   update();dialog.close()
  }
  dialog.showModal();field.focus()
 }
 function arm(on){
  armed=on
  stage.classList.toggle('placing-comment',armed)
 }
 function down(e){
  if(e.button!==0||drag||e.target.closest('.transformCommit'))return
  const ruler=e.target.closest('.ruler'),pos=pointer(e)
  if(armed&&!ruler){
   e.stopImmediatePropagation();e.preventDefault()
   if(pos.x<0||pos.y<0||pos.x>screen.w||pos.y>screen.h){toast('Выберите точку внутри экрана');return}
   arm(false)
   edit({...pos,text:''},true)
   return
  }
  const item=ruler?{axis:ruler.classList.contains('axisX')?'y':'x',position:0}:[...nodes].find(([,node])=>node===e.target)?.[0]
  if(!item||(!ruler&&(e.altKey||stage.classList.contains('handMode'))))return
  e.stopImmediatePropagation();e.preventDefault()
  drag={id:e.pointerId,item,preview:{...item},pos,x:e.clientX,y:e.clientY,new:!!ruler}
  stage.setPointerCapture(e.pointerId)
  if(ruler)move(e)
 }
 function move(e){
  if(!drag||drag.id!==e.pointerId)return
  e.stopImmediatePropagation()
  const {preview,item,pos,x,y}=drag,point=pointer(e)
  drag.moved||=Math.hypot(e.clientX-x,e.clientY-y)>3
  const area=stage.getBoundingClientRect()
  if(item.axis){
   preview.position=drag.new?point[item.axis]:item.position+point[item.axis]-pos[item.axis]
   const dx=e.clientX-area.left,dy=e.clientY-area.top
   drag.remove=dx<=18||dy<=18||dx>area.width||dy>area.height
   hint.textContent=drag.remove?'Убрать':item.axis.toUpperCase()+' = '+preview.position+' px'
   hint.style.left=clamp(dx+12,area.width-115)+'px'
   hint.style.top=clamp(dy+12,area.height-30)+'px'
   hint.hidden=false
  }else if(drag.moved){
   preview.x=clamp(item.x+point.x-pos.x,screen.w)
   preview.y=clamp(item.y+point.y-pos.y,screen.h)
  }
  refresh()
 }
 function finish(cancel){
  const g=drag
  drag=null;hint.hidden=true
  if(stage.hasPointerCapture(g.id))stage.releasePointerCapture(g.id)
  if(cancel||!g.moved){
   refresh()
   if(!cancel&&!g.item.axis)edit(g.item)
   return
  }
  if(g.remove){
   if(g.new){refresh();return}
   guides.splice(guides.indexOf(g.item),1)
  }else{
   Object.assign(g.item,g.preview)
   if(g.new){hidden.delete(screen);guides.push(g.item)}
  }
  update()
 }
 for(const ruler of stage.querySelectorAll('.ruler'))ruler.title='Потяните на холст, чтобы создать направляющую'
 stage.addEventListener('pointerdown',down,true)
 stage.addEventListener('pointermove',move,true)
 for(const name of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(name,e=>{
  if(drag?.id!==e.pointerId)return
  e.stopImmediatePropagation()
  if(name==='pointerup')move(e)
  finish(name!=='pointerup')
 },true)
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&(drag||armed)&&stage.isConnected){
   e.preventDefault();e.stopImmediatePropagation()
   if(drag)finish(true)
   arm(false)
  }
 },{capture:true,signal:listeners.signal})
 function snap(p,kind,alt){
  if(alt||kind!=='move'||hidden.has(screen)||!guides.length)return
  const angle=(p.rotation||0)*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle))
  for(const axis of ['x','y']){
   const center=p[axis]+(axis==='x'?p.w:p.h)/2
   const radius=(axis==='x'?c*p.w+s*p.h:s*p.w+c*p.h)/2
   let nearest=6/viewport().scale,delta=0
   for(const g of guides)if(g.axis===axis){
    for(const edge of [center,center-radius,center+radius]){
     const d=g.position-edge
     if(Math.abs(d)<nearest){nearest=Math.abs(d);delta=d}
    }
   }
   p[axis]+=delta
  }
 }
 refresh()
 return {refresh,snap,
  comment(){arm(!armed);if(armed)toast('Щёлкните на экране для заметки · Esc — отмена')},
  toggle(){
   if(hidden.has(screen))hidden.delete(screen)
   else hidden.add(screen)
   refresh();toast(hidden.has(screen)?'Направляющие скрыты':'Направляющие видны')
  },
  clear(){if(guides.length){guides.length=0;update();toast('Направляющие удалены')}}
 }
}
