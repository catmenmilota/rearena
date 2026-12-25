// Coordinates are in the scene's pixel space. Scaling and panning only affect the view.
function bounds(v,origin,dx=0,dy=0){
 const a=v.rotation*Math.PI/180
 return {x:origin[0]+v.x+v.w/2+dx,y:origin[1]+v.y+v.h/2+dy,w:v.w,h:v.h,c:Math.cos(a),s:Math.sin(a),angle:v.rotation}
}
function hit(point,b,v){
 const x=point[0]-b.x,y=point[1]-b.y
 const u=(x*b.c+y*b.s)/b.w+.5,r=(y*b.c-x*b.s)/b.h+.5
 if(u<0||u>1||r<0||r>1)return false
 if(v.mask==='ellipse')return (u-.5)**2+(r-.5)**2<=.25
 if(v.mask==='polygon'&&v.points?.length){
  let inside=false
  for(let i=0,j=v.points.length-1;i<v.points.length;j=i++){
   const [x0,y0]=v.points[i],[x1,y1]=v.points[j]
   if((y0>r)!==(y1>r)&&u<(x1-x0)*(r-y0)/(y1-y0)+x0)inside=!inside
  }
  return inside
 }
 return true
}
// Separating axes of the rotated layer and the axis-aligned screen.
function intersects(b,origin,screen){
 const x=origin[0]+screen.w/2-b.x,y=origin[1]+screen.h/2-b.y
 const c=Math.abs(b.c),s=Math.abs(b.s)
 return 2*Math.abs(x)<screen.w+c*b.w+s*b.h&&2*Math.abs(y)<screen.h+s*b.w+c*b.h&&
  2*Math.abs(x*b.c+y*b.s)<b.w+c*screen.w+s*screen.h&&2*Math.abs(y*b.c-x*b.s)<b.h+s*screen.w+c*screen.h
}

export function openOverview({dialog,scene,index,layerIndex,time,preview,edit,transfer,changed,toast,at,clipboard}){
 const screens=scene.screens
 let i=index,j=layerIndex,scale=1,fitScale=1,ox=0,oy=0,gesture=null,layout=false,paintID=0
 const wanted=new Set(screens.map((_,n)=>n))
 let offset=0
 const points=screens.map(s=>{
  const origin=Array.isArray(s.origin)&&s.origin.length===2&&s.origin.every(Number.isSafeInteger)?s.origin:[offset,0]
  offset+=s.w
  return [...origin]
 })
 dialog.innerHTML=`<style>
 dialog:has(.ov-root){width:min(1500px,96vw);height:90vh;max-height:96vh;padding:0;overflow:hidden;background:#27292d}
 .ov-root{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr) auto;grid-template-columns:minmax(0,1fr) 274px}
 .ov-head,.ov-foot{grid-column:1/-1;display:flex;align-items:center;padding:11px 14px;gap:6px}
 .ov-head{border-bottom:1px solid #131417}
 .ov-head h2{font-size:15px;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .ov-root button,.ov-root select{font-size:12px;padding:6px 9px;margin:0}
 .ov-root button[aria-pressed=true]{background:#325272;color:#bde2ff}
 .ov-root button:disabled{opacity:.42}
 .ov-zoom{min-width:55px;text-align:center;color:#a6cfee;font:12px Consolas,monospace}
 .ov-foot{border-top:1px solid #141619;color:#c0c6ce;font-size:12px}
 .ov-area{position:relative;overflow:hidden;background:radial-gradient(#303238 1px,transparent 1px) 0 0/16px 16px,#191a1d;touch-action:none;user-select:none;cursor:grab}
 .ov-screen{position:absolute;background:black;outline:1px solid #575c66;cursor:crosshair}
 .ov-screen canvas{display:block;width:100%;height:100%;pointer-events:none}
 .ov-screen b{position:absolute;left:0;top:0;max-width:100%;font-size:11px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:#101114d6;color:#ddd;padding:0 6px;pointer-events:none}
 .ov-screen.active-screen{outline:2px solid #6abaff;z-index:1}
 .ov-screen.active-screen b{background:#1b578b;color:#fff}
 .ov-screen.target-screen{outline:2px solid #81daab;z-index:2}
 .ov-screen.target-screen b{background:#236845}
 .ov-area.arrange .ov-screen{cursor:move}
 .ov-outline{position:absolute;outline:1.5px solid #77c2ff;box-shadow:0 0 0 2px #1119;z-index:3;pointer-events:none}
 .ov-outline.dragging{background:#64b7ff30;outline:2px dashed #a3d8ff}
 .ov-side{overflow:auto;padding:13px;border-left:1px solid #111;scrollbar-width:thin}
 .ov-side h3{margin:2px 0 8px;letter-spacing:.7px}
 .ov-side>select,.ov-side>button{width:100%;margin:0 0 8px}
 .ov-side small{display:block;font-size:11px;margin:0 0 8px}
 .ov-side label{color:#d8dfe7;display:flex;gap:6px;align-items:center}
 .ov-side input[type=number]{width:90px;padding:5px}
 .ov-side hr{margin:10px 0}
 .ov-origins{display:flex;gap:10px}
 .ov-targets{max-height:19vh;overflow:auto;scrollbar-width:thin;margin-bottom:8px}
 .ov-targets label{margin:0;min-height:26px;overflow-wrap:anywhere;cursor:pointer}
 .ov-targets input{flex-shrink:0;accent-color:#69bdff}
 .ov-message{color:#a7d7ff;flex:1}
 .ov-time{font:12px Consolas,monospace;color:#aaa}
 </style>
 <div class="ov-root">
  <div class="ov-head"><h2></h2>
   <button class="ov-layers" aria-pressed="true">Слои</button>
   <button class="ov-layout" aria-pressed="false">Расставить экраны</button>
   <button class="ov-minus" title="Уменьшить">−</button><span class="ov-zoom"></span><button class="ov-plus" title="Увеличить">+</button>
   <button class="ov-fit">Вписать</button><button class="ov-close">Закрыть</button>
  </div>
  <div class="ov-area" tabindex="0" aria-label="Обзор экранов"><div class="ov-outline" hidden></div></div>
  <div class="ov-side">
   <h3>Экран</h3><select class="ov-output" aria-label="Экран"></select>
   <div class="ov-origins"><label>X <input type="number" step="1"></label><label>Y <input type="number" step="1"></label></div>
   <h3>Слой</h3><select class="ov-layer" aria-label="Слой"></select>
   <small class="ov-info"></small>
   <button class="ov-edit primary">В редактор</button>
   <hr><h3>Связать экраны</h3>
   <div class="ov-targets"></div>
   <button class="ov-span" title="Разместить одно изображение на общей площади экранов">Растянуть на экраны</button>
   <button class="ov-mirror" title="Повторить слой на каждом выбранном экране">Дублировать со связью</button>
   <button class="ov-unlink">Разорвать связь</button>
   <small>Ctrl+C · копировать &nbsp; Ctrl+X · вырезать<br>Ctrl+V · вставить на выбранный экран</small>
  </div>
  <div class="ov-foot"><span class="ov-message" role="status"></span><span class="ov-time"></span></div>
 </div>`
 const find=s=>dialog.querySelector(s),root=find('.ov-root'),area=find('.ov-area'),outline=find('.ov-outline')
 const output=find('.ov-output'),layers=find('.ov-layer'),msg=find('.ov-message')
 const inputs=[...root.querySelectorAll('.ov-origins input')]
 const current=()=>screens[i].layers[j]
 const targets=()=>screens.map((_,n)=>n).filter(n=>n===i||wanted.has(n))
 const hint=()=>layout?'Перетащите экран за любое место. Alt отключает привязку к краям соседей.':'Перенос слоя · Ctrl — копия · Shift — на несколько экранов · Колесо — масштаб · Средняя кнопка — панорама'
 find('h2').textContent='Обзор сцены · '+scene.name
 find('.ov-time').textContent=time.toFixed(2)+' с'
 const checks=[]
 const cards=screens.map((s,n)=>{
  const title=(n+1)+' · '+s.name
  output.add(new Option(title+'  '+s.w+' × '+s.h,n))
  const card=document.createElement('div')
  card.className='ov-screen';card.dataset.screen=n
  card.innerHTML='<canvas></canvas><b></b>'
  card.lastChild.textContent=title
  card.title=title+'  '+s.w+' × '+s.h
  area.append(card)
  const label=document.createElement('label')
  const box=document.createElement('input')
  box.type='checkbox';box.value=n
  box.onchange=()=>{if(box.checked)wanted.add(n);else wanted.delete(n);controls()}
  label.append(box,document.createTextNode(title));find('.ov-targets').append(label)
  checks.push(box)
  return card
 })
 function paint(){
  const stamp=++paintID
  cards.forEach((card,n)=>{
   function render(attempt){
    if(stamp!==paintID||!root.isConnected||!dialog.open)return
    if(!preview(card.firstChild,screens[n])&&attempt>0)setTimeout(()=>render(attempt-1),250)
   }
   render(20)
  })
 }
 function show(dx=0,dy=0,highlight=[]){
  cards.forEach((card,n)=>{
   const [x,y]=points[n]
   Object.assign(card.style,{left:ox+x*scale+'px',top:oy+y*scale+'px',width:screens[n].w*scale+'px',height:screens[n].h*scale+'px'})
   card.classList.toggle('active-screen',n===i)
   card.classList.toggle('target-screen',highlight.includes(n))
  })
  const raw=current()
  outline.hidden=layout||!raw
  if(raw&&!layout){
   const b=bounds(at(raw,time),points[i],dx,dy)
   Object.assign(outline.style,{left:ox+(b.x-b.w/2)*scale+'px',top:oy+(b.y-b.h/2)*scale+'px',width:b.w*scale+'px',height:b.h*scale+'px',transform:'rotate('+b.angle+'deg)'})
  }
  outline.classList.toggle('dragging',!!dx||!!dy)
  find('.ov-zoom').textContent=+(scale*100).toFixed(1)+'%'
 }
 function fit(){
  if(!area.clientWidth||!area.clientHeight)return
  const x=Math.min(...points.map(p=>p[0])),y=Math.min(...points.map(p=>p[1]))
  const w=Math.max(...points.map((p,n)=>p[0]+screens[n].w))-x
  const h=Math.max(...points.map((p,n)=>p[1]+screens[n].h))-y
  scale=fitScale=Math.min(Math.max(1,area.clientWidth-48)/w,Math.max(1,area.clientHeight-48)/h)
  ox=(area.clientWidth-w*scale)/2-x*scale
  oy=(area.clientHeight-h*scale)/2-y*scale
  show()
 }
 function zoom(mult,x=area.clientWidth/2,y=area.clientHeight/2){
  if(gesture)return
  const next=Math.max(fitScale/4,Math.min(fitScale*100,scale*mult))
  ox=x-(x-ox)*next/scale;oy=y-(y-oy)*next/scale;scale=next
  show()
 }
 function controls(){
  const raw=current()
  checks.forEach((box,n)=>{box.disabled=n===i;box.checked=n===i||wanted.has(n)})
  find('.ov-span').disabled=find('.ov-mirror').disabled=!raw||targets().length<2
  find('.ov-unlink').disabled=!raw?.linkId
  find('.ov-info').textContent=raw?(raw.linkId?(raw.linkMode==='mirror'?'Связанная копия':'Общее полотно'):'Независимый слой'):'Выберите слой на схеме или в списке'
 }
 function select(n,k=-1){
  i=n;j=screens[i].layers[k]?k:-1
  output.value=i
  layers.replaceChildren(new Option('Без выделения','-1'))
  for(let p=screens[i].layers.length-1;p>=0;p--){
   const l=screens[i].layers[p]
   layers.add(new Option((l.visible?'':'Скрыт · ')+l.name,p))
  }
  layers.value=j
  inputs.forEach((el,d)=>el.value=points[i][d])
  controls();show();msg.textContent=hint()
 }
 function saved(){
  screens.forEach((s,n)=>s.origin=[...points[n]])
  changed();fit();paint()
 }
 function refresh(result,status){
  if(result===false){msg.textContent='Действие недоступно для этого слоя.';show();return}
  select(result?.screen??i,result?.layer??j)
  paint();msg.textContent=status
 }
 function apply(mode,to=i,dx=0,dy=0,list=targets()){
  if(!current())return
  const status={move:'Слой перемещён',copy:'Создана копия',mirror:'Созданы связанные копии',span:'Слой распределён по экранам',spanFit:'Слой растянут на выбранные экраны',unlink:'Связь разорвана'}
  try{refresh(transfer({from:i,layer:j,to,mode,dx,dy,targets:list}),status[mode])}
  catch(e){msg.textContent=e.message;show()}
 }
 function mode(value){
  layout=value
  area.classList.toggle('arrange',layout)
  find('.ov-layers').setAttribute('aria-pressed',String(!layout))
  find('.ov-layout').setAttribute('aria-pressed',String(layout))
  msg.textContent=hint();show()
 }
 function openEditor(){dialog.close();edit(i,Math.max(j,0))}
 function point(e){
  const r=area.getBoundingClientRect()
  return [(e.clientX-r.left-ox)/scale,(e.clientY-r.top-oy)/scale]
 }
 function monitor([x,y]){
  const inside=n=>x>=points[n][0]&&x<points[n][0]+screens[n].w&&y>=points[n][1]&&y<points[n][1]+screens[n].h
  if(inside(i))return i
  return screens.findLastIndex((_,n)=>inside(n))
 }
 function pick(n,p){
  const test=l=>l.visible&&hit(p,bounds(at(l,time),points[n]),l)
  if(n===i&&current()&&test(current()))return j
  return screens[n].layers.findLastIndex(test)
 }
 function snap(next){
  for(const [d,prop] of ['w','h'].entries()){
   let tolerance=6/scale,delta=0
   points.forEach((p,n)=>{
    if(n===i)return
    for(const edge of [p[d],p[d]+screens[n][prop]]){
     for(const diff of [edge-next[d],edge-next[d]-screens[i][prop]]){
      if(Math.abs(diff)<tolerance){tolerance=Math.abs(diff);delta=diff}
     }
    }
   })
   next[d]+=delta
  }
  return next.map(Math.round)
 }
 function cancel(){
  const g=gesture
  if(!g)return
  gesture=null
  if(g.kind==='screen')points[i]=g.start
  if(g.kind==='pan'){ox=g.ox;oy=g.oy}
  if(area.hasPointerCapture(g.id))area.releasePointerCapture(g.id)
  select(i,j)
 }
 area.onpointerdown=e=>{
  if(gesture||e.button>1)return
  area.focus({preventScroll:true})
  const p=point(e),n=monitor(p)
  let kind='pan'
  if(e.button===0&&n>=0){
   select(n,layout?(i===n?j:-1):pick(n,p))
   if(layout)kind='screen'
   else if(current())kind='layer'
   else return
  }
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,kind,start:points[i],ox,oy}
  area.setPointerCapture(e.pointerId)
  e.preventDefault()
 }
 area.onpointermove=e=>{
  const g=gesture
  if(!g){
   const p=point(e),n=monitor(p)
   const card=cards[n]
   if(card)card.style.cursor=layout||pick(n,p)>=0?'move':'crosshair'
   return
  }
  if(e.pointerId!==g.id)return
  const x=e.clientX-g.x,y=e.clientY-g.y
  if(!g.moved&&Math.hypot(x,y)<3)return
  g.moved=true
  if(g.kind==='pan'){ox=g.ox+x;oy=g.oy+y;show();return}
  const dx=g.dx=Math.round(x/scale),dy=g.dy=Math.round(y/scale)
  if(g.kind==='screen'){
   const next=[g.start[0]+dx,g.start[1]+dy]
   points[i]=e.altKey?next:snap(next)
   inputs.forEach((el,d)=>el.value=points[i][d])
   show();return
  }
  const b=bounds(at(current(),time),points[i],dx,dy)
  g.to=monitor(point(e))
  g.targets=points.flatMap((p,n)=>intersects(b,p,screens[n])?[n]:[])
  if(!g.targets.includes(i))g.targets.push(i)
  const action=e.shiftKey?'Общее полотно':e.ctrlKey?'Копия':'Перенос'
  msg.textContent=action+' · ΔX '+dx+'  ΔY '+dy+(g.to>=0?'  →  Экран '+(g.to+1):'  ·  Выберите экран назначения')
  show(dx,dy,e.shiftKey?g.targets:[g.to])
 }
 area.onpointerup=e=>{
  const g=gesture
  if(!g||e.pointerId!==g.id)return
  area.onpointermove(e)
  gesture=null
  area.releasePointerCapture(g.id)
  if(!g.moved||g.kind==='pan')return
  if(g.kind==='screen'){saved();return}
  if(!g.dx&&!g.dy){show();return}
  if(e.shiftKey&&g.targets.length>1)apply('span',g.to<0?i:g.to,g.dx,g.dy,g.targets)
  else if(g.to>=0)apply(e.ctrlKey?'copy':'move',g.to,g.dx,g.dy,[...new Set([i,g.to])])
  else{msg.textContent='Перенос отменён. Отпустите слой над экраном.';show()}
 }
 area.onpointercancel=area.onlostpointercapture=cancel
 area.ondblclick=e=>{if(!layout&&monitor(point(e))>=0)openEditor()}
 area.onwheel=e=>{
  e.preventDefault()
  const b=area.getBoundingClientRect()
  zoom(e.deltaY<0?1.2:1/1.2,e.clientX-b.left,e.clientY-b.top)
 }
 find('.ov-layout').onclick=()=>mode(true)
 find('.ov-layers').onclick=()=>mode(false)
 find('.ov-fit').onclick=fit
 find('.ov-minus').onclick=()=>zoom(1/1.25)
 find('.ov-plus').onclick=()=>zoom(1.25)
 find('.ov-close').onclick=()=>dialog.close()
 find('.ov-edit').onclick=openEditor
 find('.ov-span').onclick=()=>apply('spanFit')
 find('.ov-mirror').onclick=()=>apply('mirror')
 find('.ov-unlink').onclick=()=>apply('unlink')
 output.onchange=()=>select(+output.value)
 layers.onchange=()=>{mode(false);select(i,+layers.value)}
 inputs.forEach(input=>input.onchange=()=>{
  const values=inputs.map(el=>Math.round(el.valueAsNumber))
  if(values.every(Number.isSafeInteger)){points[i]=values;saved()}
  select(i,j)
 })
 function keyboard(e){
  if(!dialog.open||!root.isConnected)return
  if(e.key==='Escape'&&gesture){e.preventDefault();cancel();return}
  if(!(e.ctrlKey||e.metaKey)||e.target.matches('input[type=number]')||!clipboard||gesture)return
  const op={KeyC:'copyLayer',KeyX:'cutLayer',KeyV:'pasteLayer'}[e.code]
  if(!op)return
  e.preventDefault()
  if(op!=='pasteLayer'&&!current())return
  try{refresh(clipboard(op,i,j),{copyLayer:'Слой скопирован',cutLayer:'Слой вырезан',pasteLayer:'Слой вставлен'}[op])}
  catch(error){msg.textContent=error.message}
 }
 const observer=new ResizeObserver(()=>{if(!gesture)fit()})
 dialog.addEventListener('close',()=>{
  paintID++;observer.disconnect()
  document.removeEventListener('keydown',keyboard,true)
 },{once:true})
 dialog.showModal()
 document.addEventListener('keydown',keyboard,true)
 observer.observe(area);fit();select(i,j);paint()
}
