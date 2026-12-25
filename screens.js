// Logical screen layout belongs to the project. Physical monitor assignments
// belong to the workstation. Neither is allowed to reorder a live output.
export function mountScreens(dialog,scene,index,info,changed,edit,preview,toast){
 const screens=scene.screens
 const host=document.createElement('div')
 host.className='screen-layout'
 host.innerHTML=`<details open><summary>Схема сцены</summary>
 <div class="map-area"></div>
 <div class="row"><select aria-label="Экран сцены"></select>
 <label>X <input type="number" step="1"></label><label>Y <input type="number" step="1"></label>
 <button class="map-open">В редактор</button></div>
 <div class="row"><small>Перетащите экраны. Alt отключает привязку.</small><button class="map-line">В ряд</button><button class="map-stack">В столбец</button></div>
 </details>
 <div class="remote-panel"><b>Компьютер в сети</b>
 <select aria-label="Сетевой адрес"></select>
 <button class="remote-copy">Копировать ссылку на все выходы</button>
 <small></small></div>`
 dialog.querySelector('h2').nextElementSibling.before(host)
 const find=s=>host.querySelector(s), area=find('.map-area'),choice=find('select')
 const [x,y]=host.querySelectorAll('input')
 let selected=Math.min(index,screens.length-1)
 function arrange(vertical){
  let offset=0
  return screens.map(s=>{
   const point=vertical?[0,offset]:[offset,0]
   offset+=vertical?s.h:s.w
   return point
  })
 }
 let points=arrange(false)
 screens.forEach((s,i)=>{
  if(Array.isArray(s.origin)&&s.origin.length===2&&s.origin.every(Number.isSafeInteger))points[i]=[...s.origin]
 })
 let scale,dx,dy
 const cards=screens.map((s,i)=>{
  const label=(i+1)+' · '+s.name+'  ('+s.w+' × '+s.h+')'
  choice.add(new Option(label))
  const card=document.createElement('button')
  card.className='map-screen';card.title=label
  card.innerHTML='<canvas></canvas><b>'+(i+1)+'</b>'
  area.append(card)
  const canvas=card.firstChild
  function paint(tries){
   if(area.isConnected && !preview(canvas,s) && tries)setTimeout(()=>paint(tries-1),250)
  }
  paint(12)
  card.onpointerdown=e=>{
   if(e.button)return
   card.setPointerCapture(e.pointerId)
   select(i)
   const start=points[i],left=e.clientX,top=e.clientY
   card.onpointermove=ev=>{
    if(!card.hasPointerCapture(ev.pointerId))return
    const next=[start[0]+(ev.clientX-left)/scale,start[1]+(ev.clientY-top)/scale]
    if(!ev.altKey)for(const [axis,key] of ['w','h'].entries()){
     let best=6/scale,delta=0
     for(let j=0;j<points.length;j++)if(j!==i){
      for(const edge of [points[j][axis],points[j][axis]+screens[j][key]]){
       for(const diff of [edge-next[axis],edge-next[axis]-s[key]]){
        if(Math.abs(diff)<best){best=Math.abs(diff);delta=diff}
       }
      }
     }
     next[axis]+=delta
    }
    points[i]=next.map(Math.round);render()
   }
   card.onlostpointercapture=()=>{
    card.onpointermove=null
    if(points[i]!==start)save()
   }
   card.onpointercancel=()=>{points[i]=start;render()}
  }
  card.onclick=()=>select(i)
  card.ondblclick=()=>edit(i)
  return card
 })
 function render(){
  cards.forEach((c,i)=>{
   const [u,v]=points[i],s=screens[i]
   Object.assign(c.style,{left:dx+scale*u+'px',top:dy+scale*v+'px',width:scale*s.w+'px',height:scale*s.h+'px'})
   c.classList.toggle('chosen',selected===i)
  })
  choice.selectedIndex=selected
  ;[x.value,y.value]=points[selected]
 }
 function select(i){selected=i;render()}
 function fit(){
  if(!area.clientWidth)return
  const minX=Math.min(...points.map(p=>p[0])),minY=Math.min(...points.map(p=>p[1]))
  const w=Math.max(...points.map((p,i)=>p[0]+screens[i].w))-minX
  const h=Math.max(...points.map((p,i)=>p[1]+screens[i].h))-minY
  scale=Math.min((area.clientWidth-32)/w,(area.clientHeight-32)/h)
  dx=(area.clientWidth-w*scale)/2-minX*scale
  dy=(area.clientHeight-h*scale)/2-minY*scale
  render()
 }
 function save(){
  screens.forEach((s,i)=>s.origin=[...points[i]])
  changed();fit()
 }
 choice.onchange=()=>select(choice.selectedIndex)
 x.onchange=y.onchange=()=>{
  const values=[x.valueAsNumber,y.valueAsNumber].map(Math.round)
  if(values.every(Number.isSafeInteger)){points[selected]=values;save()}else render()
 }
 find('.map-line').onclick=()=>{points=arrange(false);save()}
 find('.map-stack').onclick=()=>{points=arrange(true);save()}
 find('.map-open').onclick=()=>edit(selected)
 const observer=new ResizeObserver(fit)
 observer.observe(area);fit()
 dialog.addEventListener('close',()=>observer.disconnect(),{once:true})
 const address=find('.remote-panel select')
 const links=()=>Array.from(dialog.querySelectorAll('input[readonly]'))
 const enabled=info.lan&&info.addresses.length>0
 for(const ip of info.addresses)address.add(new Option(ip))
 address.hidden=find('.remote-copy').hidden=!enabled
 address.onchange=()=>links().forEach(input=>{
  const url=new URL(input.value);url.hostname=address.value;input.value=url.href
 })
 find('.remote-panel small').textContent=enabled?
  'На другом ПК откройте ссылку каждого выхода на своём мониторе. Ссылка действует до закрытия приложения.':
  'Для удалённых экранов подключитесь к сети и запустите ReArena в режиме локальной сети.'
 find('.remote-copy').onclick=async()=>{
  const all=links().map(input=>input.value).join('\n')
  try{await navigator.clipboard.writeText(all);toast('Ссылка приёмника скопирована')}
  catch{prompt('Скопируйте ссылки',all)}
 }
}

