// Injected only by the native shell. Viewer windows do not get operator controls.
(()=>{
 const send=(type,fields={})=>window.ipc.postMessage(JSON.stringify({type,...fields}))
 const desktop=window.rearena
 if(!desktop.operator){
  window.setCalibration=async mode=>{
   const {diagnostic}=await import(new URL('/viewer.js',location.href).href)
   diagnostic(mode)
  }
  document.addEventListener('click',e=>{
   if(e.target.closest('#full,[data-act=full]')){e.stopImmediatePropagation();send('fullscreen')}
  },true)
  window.setPresentation=full=>{
   const b=document.querySelector('#full,[data-act=full]')
   if(b)b.hidden=full
   document.body.style.cursor=full?'none':''
  }
  window.addEventListener('keydown',e=>{if(e.key==='Escape')send('windowed')})
  window.addEventListener('DOMContentLoaded',()=>send('ready'))
  return
 }
 let configure=u=>u
 window.open=url=>{
  const u=new URL(url,location)
  if(u.origin!==location.origin||!u.searchParams.has('key'))return null
  send('open',{url:configure(u).href})
  return {}
 }

 // Assignments belong to the operator's desktop for this session, not the shared project.
 const choices=new Map()
 const calibration={mode:'',x:0,y:0,fps:240,frames:0,cols:1,rows:1,index:1}
 let timer
 const monitorLabel=m=>m.label+' · '+m.width+' × '+m.height+(m.operator?' · Пульт':'')
 const route=u=>[...u.searchParams].filter(([k])=>['out','tile','engine','bezel'].includes(k)).map(([k,v])=>k+'='+v).join('&')
 const node=(tag,parent,text,cls)=>{
  const el=document.createElement(tag)
  if(text!=null)el.textContent=text
  if(cls)el.className=cls
  parent.append(el)
  return el
 }
 function button(parent,text,click,cls){
  const b=node('button',parent,text,cls)
  b.type='button';b.onclick=click
  return b
 }
 desktop.mountDisplays=outputs=>{
  const dialog=document.querySelector('dialog')
  dialog.querySelectorAll('[data-act^="window "]').forEach(b=>b.textContent='Ещё окно')
  const panel=document.createElement('div')
  panel.className='display-panel'
  dialog.querySelector('h2').after(panel)
  const bar=node('div',panel,null,'display-bar')
  const totals=node('strong',bar,'Поиск дисплеев…')
  button(bar,'Обновить',()=>send('displays'))
  button(bar,'Показать номера',()=>send('identify')).title='Показать номера поверх изображения на всех дисплеях на 3 секунды'
  const map=node('div',panel,null,'display-map')
  const routes=node('div',panel)
  const message=node('div',panel,null,'display-warning')
  message.setAttribute('role','status')
  const links=[...dialog.querySelectorAll('input[readonly]')].filter(el=>{
   try{return new URL(el.value).searchParams.has('out')}catch{return false}
  })
  const grid=['cols','rows','index'].map(name=>dialog.querySelector('[data-field="tile.'+name+'"]'))
  const engine=dialog.querySelector('#engine')
  const bounds=(n,lo,hi)=>Math.max(lo,Math.min(hi,Math.floor(+n)||0))
  const config=node('div',panel,null,'display-bar')
  config.style.marginBlock='8px'
  const mode=node('select',config)
  mode.style.width='auto'
  mode.setAttribute('aria-label','Режим выхода')
  for(const [text,value] of [['Эфир',''],['Тестовая сетка','grid'],['Замер задержки','clock']])mode.add(new Option(text,value))
  mode.value=calibration.mode
  function number(parent,name,text,min,max){
   const label=node('label',parent,text+' ')
   label.style.display='inline-flex'
   label.style.alignItems='center'
   const input=node('input',label)
   input.style.width='74px'
   input.type='number';input.min=min;input.max=max;input.value=calibration[name]
   input.dataset.calibration=name
   input.addEventListener('input',()=>{
    calibration[name]=bounds(input.value,min,max)
    update()
   })
   input.addEventListener('change',()=>{input.value=calibration[name]})
   return input
  }
  const dx=number(config,'x','Стык X, px',0,8192)
  const dy=number(config,'y','Стык Y, px',0,8192)
  const scale=node('small',config)
  const clock=node('div',panel,null,'display-bar')
  clock.style.marginBlock='8px'
  number(clock,'fps','Камера, к/с',1,100000)
  number(clock,'frames','Δ кадров',-100000,100000)
  const offset=node('strong',clock)
  const tipTest=node('small',panel)
  configure=u=>{
   const q=u.searchParams,c=calibration
   for(const k of ['tile','engine','bezel','calibration'])q.delete(k)
   if(c.rows*c.cols>1){
    q.set('tile',[c.cols,c.rows,c.index].join(','))
    const x=c.cols>1?c.x:0,y=c.rows>1?c.y:0
    if(x||y)q.set('bezel',x+','+y)
   }
   if(engine?.value)q.set('engine',engine.value)
   if(c.mode)q.set('calibration',c.mode)
   // Preserve the plain comma-separated values used by existing copy buttons.
   u.search=u.search.replace(/%2C/gi,',')
   return u
  }
  function update(){
   const c=calibration
   c.mode=mode.value
   if(grid.every(Boolean)){
    c.cols=bounds(grid[0].value,1,256)
    c.rows=bounds(grid[1].value,1,256)
    c.index=bounds(grid[2].value,1,c.cols*c.rows)
    grid[2].max=c.cols*c.rows
   }
   dx.disabled=c.cols===1;dy.disabled=c.rows===1
   scale.textContent=c.cols+' × '+c.rows+' · № '+c.index
   clock.style.display=c.mode==='clock'?'flex':'none'
   const lag=c.frames*1000/c.fps
   offset.textContent=(lag>0?'+':'')+lag.toFixed(2)+' мс · шаг '+(1000/c.fps).toFixed(2)+' мс'
   tipTest.textContent=c.mode==='clock'?'Снимите обе панели. Для одной вспышки введите номер кадра B минус номер кадра A. При положительной разнице B отстаёт.':
    c.mode==='grid'?'Проверьте границы и диагонали. Для возврата к эфиру нажмите Пробел на приёмнике.':
    'Для видеостены укажите сетку ниже и ширину стыка двух панелей в пикселях полотна.'
   for(const link of links)link.value=configure(new URL(link.value)).href
  }
  for(const [i,input] of grid.entries())if(input){
   input.value=[calibration.cols,calibration.rows,calibration.index][i]
   input.min=1;input.max=i===2?calibration.rows*calibration.cols:256
   input.addEventListener('change',()=>{update();input.value=[calibration.cols,calibration.rows,calibration.index][i]})
  }
  for(const input of [...grid,engine])input?.addEventListener('input',()=>queueMicrotask(update))
  mode.onchange=()=>{
   update()
   send('calibration',{mode:mode.value})
  }
  button(config,'К эфиру',()=>{mode.value='';mode.onchange()}).title='Вернуть все локальные выходы к программе'
  update()
  const actions=node('div',panel,null,'display-bar')
  const tip=node('small',actions,'Выберите выход и щёлкните по монитору на схеме.')
  const auto=button(actions,'Распределить',()=>{
   const free=screens.filter(m=>!m.operator&&!windows.some(w=>w.full&&w.monitor===m.id))
   outputs.forEach((_,i)=>choices.set(i,windows.find(w=>w.full&&w.route===route(source(i)))?.monitor||free.shift()?.id||''))
   render()
  })
  auto.title='Назначить по порядку свободные дисплеи, кроме экрана пульта'
  const all=button(actions,'Запустить назначенные',()=>launch(outputs.map((_,i)=>i).filter(i=>choices.get(i))),'primary')
  const active=node('div',panel)
  let screens=[],windows=[],selected=0,last=''
  const target=id=>screens.find(m=>m.id===id)
  function source(i){
   const link=configure(new URL(links[i].value))
   return new URL('/'+link.search,location)
  }
  function warn(text){message.textContent=text}
  function launch(indices){
   const jobs=[],used=new Set()
   for(const i of indices){
    const monitor=choices.get(i)||null,url=source(i)
    if(monitor&&!target(monitor))return warn('Выбранный монитор отключён. Назначьте доступный дисплей.')
    if(monitor&&used.has(monitor))return warn('Два выхода назначены на один монитор. Выберите разные дисплеи.')
    if(monitor)used.add(monitor)
    const occupied=windows.find(w=>monitor&&w.full&&w.monitor===monitor)
    if(occupied){
     if(occupied.route===route(url))continue
     return warn(target(monitor).label+' занят. Верните предыдущий выход в окно или закройте его.')
    }
    jobs.push({url:url.href,monitor})
   }
   if(!jobs.length)return warn('Выбранные выходы уже работают.')
   if(jobs.some(j=>target(j.monitor)?.operator)&&!confirm('Показ закроет пульт на этом мониторе. Для возврата нажмите Esc. Продолжить?'))return
   warn('')
   jobs.forEach(job=>send('open',job))
  }
  function picker(parent,value,label,empty){
   const select=node('select',parent)
   select.setAttribute('aria-label',label)
   select.add(new Option(empty,''))
   for(const m of screens)select.add(new Option(monitorLabel(m),m.id))
   if(value&&!target(value))select.add(new Option('Отключён · смените монитор',value))
   select.value=value||''
   return select
  }
  function focus(i){
   selected=i
   Array.from(routes.children).forEach((el,n)=>el.classList.toggle('selected',n===i))
   Array.from(map.children).forEach((el,n)=>el.classList.toggle('selected',screens[n].id===choices.get(i)))
  }
  function render(){
   totals.textContent='Мониторы Windows · '+screens.length+'    /    Окна · '+windows.length
   map.replaceChildren();routes.replaceChildren();active.replaceChildren()
   map.hidden=!screens.length
   if(screens.length){
    const x=Math.min(...screens.map(m=>m.left)),y=Math.min(...screens.map(m=>m.top))
    const width=Math.max(...screens.map(m=>m.left+m.width))-x,height=Math.max(...screens.map(m=>m.top+m.height))-y
    const scale=Math.min(690/width,128/height)
    map.style.width=width*scale+'px';map.style.height=height*scale+'px'
    for(const [n,m] of screens.entries()){
     const busy=windows.find(w=>w.full&&w.monitor===m.id)
     const b=button(map,String(n+1),()=>{choices.set(selected,m.id);render()})
     b.title=monitorLabel(m)+' · X '+m.left+', Y '+m.top
     b.setAttribute('aria-label',b.title)
     Object.assign(b.style,{left:(m.left-x)*scale+'px',top:(m.top-y)*scale+'px',width:m.width*scale+'px',height:m.height*scale+'px'})
     if(m.width*scale>83&&m.height*scale>55)node('small',b,busy?'Выход '+(1+Number(new URLSearchParams(busy.route).get('out'))):m.operator?'Пульт':m.width+' × '+m.height)
    }
   }
   outputs.forEach((o,i)=>{
    const row=node('div',routes,null,'display-route')
    const name=button(row,'Выход '+(i+1)+' · '+o.name,()=>focus(i))
    name.title=name.textContent
    node('small',row,o.w+' × '+o.h)
    const select=picker(row,choices.get(i),'Назначение выхода '+(i+1),'Отдельное окно')
    select.onfocus=()=>focus(i)
    select.onchange=()=>{choices.set(i,select.value);selected=i;render()}
    button(row,choices.get(i)?'На весь экран':'Открыть',()=>launch([i])).disabled=!!choices.get(i)&&!target(choices.get(i))
   })
   focus(selected)
   all.disabled=!outputs.some((_,i)=>choices.get(i))
   auto.disabled=!screens.some(m=>!m.operator)
   tip.textContent=screens.length===1?'Один дисплей. Для второго включите расширение в Windows.':'Выберите выход и щёлкните по монитору на схеме.'
   if(windows.length)node('h3',active,'Открытые окна')
   for(const w of windows){
    const query=new URLSearchParams(w.route),i=Number(query.get('out')),tile=query.get('tile')?.split(',')[2]
    const row=node('div',active,null,'display-window')
    node('span',row,'Выход '+(i+1)+(tile?' · Панель '+tile:'')+' · '+(target(w.monitor)?.label||'Отключён')+(w.full?' · Весь экран':' · Окно'))
    const move=picker(row,w.full?w.monitor:'','Перенести окно '+w.id,'В оконный режим')
    move.onchange=()=>{
     if(target(move.value)?.operator&&!confirm('Показ закроет пульт. Для возврата нажмите Esc. Продолжить?')){render();return}
     send('move',{id:w.id,monitor:move.value||null})
     render()
    }
    button(row,'Закрыть окно',()=>send('dismiss',{id:w.id}))
   }
  }
  window.setDisplays=data=>{
   if(!panel.isConnected||!dialog.open)return
   if(data.warning)warn(data.warning)
   const stamp=JSON.stringify([data.screens,data.windows])
   if(stamp===last)return
   last=stamp;screens=data.screens;windows=data.windows
   render()
  }
  clearInterval(timer)
  timer=setInterval(()=>send('displays'),3000)
  dialog.addEventListener('close',()=>clearInterval(timer),{once:true})
  send('displays')
 }
 window.addEventListener('keydown',e=>{
  if(e.key==='F1'){e.preventDefault();send('help')}
 })
})()
