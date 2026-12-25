import {props, keyTimes, trackOf, ensureTracks, setTrackKey, removeTrackKey, phaseBounds, motionPreset, motionTracks} from './animation.js'
// The 25 fps grid steps frames while free scrubbing keeps 10 ms precision.
const FPS=25
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b))
const round=t=>Math.round(t*100)/100
const pad=n=>String(n).padStart(2,'0')
function clock(t){
 const frames=Math.floor(t*FPS+.00001)
 return [Math.floor(frames/(3600*FPS)),Math.floor(frames/(60*FPS))%60,Math.floor(frames/FPS)%60,frames%FPS].map(pad).join(':')
}
const paths={
 timer:'M17 11a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M8 1h4 M10 1v3 M15 6l2-2 M10 11V7',
 diamond:'m10 3 7 7-7 7-7-7Z',
 start:'M4 4v12 M16 4 7 10l9 6z',end:'M16 4v12 M4 4l9 6-9 6z',
 back:'M5 10 14 4v12z M3 5v10',forward:'M15 10 6 4v12z M17 5v10',
 prev:'m12 5-5 5 5 5',next:'m8 5 5 5-5 5',
 key:'m10 3 7 7-7 7-7-7Z M7 10h6 M10 7v6',
 unkey:'m10 3 7 7-7 7-7-7Z M7 10h6',
 play:'M6 4v12l10-6Z',pause:'M7 4v12 M13 4v12',
 expand:'m8 5 5 5-5 5',hide:'M2 10 Q10 -1 18 10 Q10 21 2 10Z M12 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 hidden:'M3 3l14 14 M2 10 Q5 5 8 5 M12 5Q15 6 18 10 Q15 15 12 15 M8 15Q5 14 2 10',
 'zoom-in':'M4 10h12 M10 4v12','zoom-out':'M4 10h12',
 fit:'M6 4H3v12h3 M14 4h3v12h-3 M6 10h8',
}
const icon=id=>'<svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true"><path d="'+paths[id]+'"/></svg>'
const titles={start:'В начало',back:'Предыдущий кадр',play:'Воспроизвести · Пробел',pause:'Пауза · Пробел',forward:'Следующий кадр',end:'В конец',
 prev:'Предыдущий ключ',next:'Следующий ключ',key:'Добавить ключ',unkey:'Удалить текущий ключ',fit:'Вся сцена','zoom-in':'Увеличить масштаб','zoom-out':'Уменьшить масштаб'}
const button=(id,label='')=>'<button type="button" '+(['key','unkey','play'].includes(id)?'data-act':'data-tl')+'="'+id+'" aria-label="'+titles[id]+'" title="'+titles[id]+'">'+icon(id)+label+'</button>'
const properties=[['x','Позиция X'],['y','Позиция Y'],['w','Ширина'],['h','Высота'],['opacity','Непрозрачность'],['rotation','Поворот']]
const safe=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const colors={video:'blue',image:'violet',art:'teal',text:'pink',rect:'orange'}
function markup(){
 return '<div class="timeline" tabindex="-1" aria-label="Монтажная шкала">'+
  '<div class="tl-grip" title="Высота панели"></div><div class="tl-toolbar">'+
  '<output id="clock" title="Часы, минуты, секунды, кадры · 25 к/с"></output><small>25 к/с</small>'+
  '<div class="tl-group">'+button('start')+button('back')+button('play')+button('forward')+button('end')+'</div>'+
  '<div class="tl-group">'+button('prev')+button('key','<span>Ключ</span>')+button('unkey')+button('next')+'</div>'+
  '<div class="tl-zoom">'+button('zoom-out')+'<input id="tl-zoom" type="range" min="0" max="6" step=".1" value="0" aria-label="Масштаб времени">'+button('zoom-in')+button('fit')+'</div></div>'+
  '<div class="tl-tools"><label><input type="checkbox" data-phase="enabled">Фазы</label>'+
  '<div class="tl-phases"><button data-tl="intro">Вход</button><input type="number" step=".1" min="0" data-phase="entry" aria-label="Длительность входа, с">'+
  '<button data-tl="idle">Простой</button><label><input type="checkbox" data-phase="idleLoop">Цикл</label>'+
  '<button data-tl="outro">Выход</button><input type="number" step=".1" min="0" data-phase="exit" aria-label="Длительность выхода, с"></div>'+
  '<select class="tl-batch" title="Ctrl + щелчок по ключам для совместного редактирования" aria-label="Выделенные ключи"><option value="">◆ 0</option><option value="linear">Линейная</option><option value="bezier">Безье</option><option value="hold">Удержание</option><option value="delete">Удалить ключи</option><option value="clear">Снять выделение</option></select>'+
  '<select class="tl-presets" aria-label="Шаблоны движения"><option value="">Движение</option><option value="save">Сохранить шаблон…</option><option value="load">Применить шаблон…</option></select><input type="file" class="tl-file" hidden accept=".json"></div>'+
  '<div class="tl-scroll"><div class="tl-content"><div class="tl-corner">Дорожки</div>'+
  '<div class="tl-ruler"><div class="tl-ticks"></div><input id="seek" type="range" min="0" step=".01" aria-label="Позиция воспроизведения"><i class="tl-tip"></i></div>'+
  '<div class="tl-rows"></div><div class="tl-linebox"><i class="tl-playhead"></i></div></div></div></div>'
}
export function createTimeline(api){
 let focused,root,scroll,content,ruler,seek,rows,observer,gesture,scope,signature,playing,active,previousTime,selected,height,previousClick
 const settings=new WeakMap()
 const group=new Map()
 let frame,queued,loading,zoomFrame,zoomValue,blurHandler
 const query=s=>root.querySelector(s)
 function mount(node,screen){
  observer?.disconnect()
  cancelAnimationFrame(frame);cancelAnimationFrame(zoomFrame)
  window.removeEventListener('blur',blurHandler)
  group.clear()
  frame=queued=zoomFrame=numeric=scrub=undefined
  root=node;scroll=query('.tl-scroll');content=query('.tl-content')
  ruler=query('.tl-ruler');seek=query('#seek');rows=query('.tl-rows')
  focused=gesture=active=previousClick=signature=selected=previousTime=playing=undefined
  if(!settings.has(screen))settings.set(screen,{zoom:0,expanded:new Set(),graphs:new Set(),left:0,top:0})
  scope=settings.get(screen)
  if(height)root.style.height=height+'px'
  query('#tl-zoom').value=scope.zoom
  root.onpointerdown=down;root.onpointermove=queueMove;root.onpointerup=up
  root.onpointercancel=e=>{if(node===root&&owns(e))finish(true)}
  root.onlostpointercapture=e=>{if(node===root&&e.target===root&&owns(e))finish(false)}
  blurHandler=()=>{if(node===root&&(gesture||scrub))finish(false)}
  window.addEventListener('blur',blurHandler)
  root.onclick=click;root.onkeydown=keyboard;root.onchange=change
  root.onfocusin=e=>{
   const row=e.target.closest('.tl-property')
   if(row&&e.target.matches('input,select')){
    const i=+row.dataset.layer
    focused=graphId(api.read().screen.layers[i],row.dataset.prop)
    api.seek(api.read().time,i,false)
   }
  }
  root.oninput=e=>{
   if(e.target.id==='tl-zoom'){
    zoomValue=+e.target.value
    zoomFrame??=requestAnimationFrame(()=>{zoomFrame=undefined;zoom(zoomValue)})
   }
   else if(e.target===seek){e.stopPropagation();api.seek(+seek.value,api.read().selected,false)}
   else if(e.target.matches('input[data-value]'))previewNumber(e.target)
  }
  root.onfocusout=e=>{if(numeric?.input===e.target)finishNumber(false)}
  scroll.onscroll=()=>{if(node===root&&node.isConnected){scope.left=scroll.scrollLeft;scope.top=scroll.scrollTop}}
  scroll.onwheel=e=>{
   if(e.ctrlKey||e.metaKey){
    e.preventDefault()
    zoom(scope.zoom-Math.sign(e.deltaY)*.5,position(e))
   }
  }
  observer=new ResizeObserver((_,self)=>{
   if(!node.isConnected){self.disconnect();return}
   if(root===node){layout();api.fit()}
  })
  observer.observe(node)
 }
 function layout(){
  const {duration}=api.read()
  const side=Math.round(query('.tl-corner').getBoundingClientRect().width)
  if(!side||!duration)return
  const w=Math.max(50,scroll.clientWidth-side-20)*2**scope.zoom
  content.style.width=Math.round(w+side+20)+'px'
  const pixels=w/duration
  const ideal=74/pixels
  const base=10**Math.floor(Math.log10(ideal))
  const major=Math.max(.01,[1,2,5,10].find(n=>n*base>=ideal)*base)
  const ticks=[]
  for(let n=0;n<2000&&n*major<=duration+1e-8;n++){
   const t=n*major
   if(n&&(duration-t)*pixels<43)break
   const mins=Math.floor(t/60)
   const seconds=(t%60).toFixed(major>=1?0:major>=.1?1:2)
   ticks.push('<span style="left:'+(t/duration*100)+'%">'+pad(mins)+':'+seconds.padStart(major>=1?2:major>=.1?4:5,'0')+'</span>')
  }
  query('.tl-ticks').innerHTML=ticks.join('')
  content.style.setProperty('--major',major*pixels+'px')
  content.style.setProperty('--minor',major*pixels/5+'px')
  query('[data-tl="zoom-in"]').disabled=scope.zoom>=6
  query('[data-tl="zoom-out"]').disabled=scope.zoom<=0
 }
 function zoom(value,anchor=api.read().time){
  const fraction=anchor/api.read().duration
  const before=ruler.clientWidth*fraction
  scope.zoom=clamp(value,0,6);query('#tl-zoom').value=scope.zoom
  layout()
  scroll.scrollLeft+=ruler.clientWidth*fraction-before
 }
 const graphHeight=136
 const graphId=(l,p)=>l.id+':'+p
 const fmt=n=>String(+n.toFixed(3))
 function constrain(prop,v){
  if(prop==='opacity')return clamp(v,0,100)
  if(prop==='w'||prop==='h')return clamp(v,1,16384)
  return v
 }
 function segment(keys,t){
  if(keys.length<2)return -1
  const i=keys.findLastIndex(k=>k.t<=t+.005)
  return clamp(i,0,keys.length-2)
 }
 function scale(keys,prop,fallback){
  const values=keys.length?keys.map(k=>k.v):[fallback]
  let min=Math.min(...values),max=Math.max(...values)
  for(let i=0;i<keys.length-1;i++){
   const k=keys[i],n=keys[i+1]
   if(k.mode!=='bezier')continue
   const v1=k.v+(n.v-k.v)*(k.out?.[1]??0),v2=k.v+(n.v-k.v)*(n.in?.[1]??1)
   min=Math.min(min,v1,v2);max=Math.max(max,v1,v2)
  }
  if(min===max){
   const radius=prop==='opacity'?50:Math.max(20,Math.abs(min)*.2)
   min-=radius;max+=radius
  }
  return {min,max}
 }
 function curve(keys,prop,fallback,duration,expanded,axis=scale(keys,prop,fallback)){
  if(!keys.length)return ''
  const h=expanded?graphHeight:29,pad=expanded?18:9
  const x=t=>1000*t/duration,y=v=>pad+(h-pad*2)*(axis.max-v)/(axis.max-axis.min)
  const point=k=>x(k.t)+' '+y(k.v)
  const style=(u,v)=>' style="left:'+u/10+'%;top:'+v+'px"'
  let path='M0 '+y(keys[0].v)+' L'+point(keys[0]),lines='',handles='',dots=''
  for(let i=0;i<keys.length;i++){
   const k=keys[i],n=keys[i+1]
   if(k.t>duration)break
   dots+='<i data-curve-time="'+k.t+'"'+style(x(k.t),y(k.v))+' title="'+clock(k.t)+' · '+fmt(k.t)+' с · '+fmt(k.v)+'"></i>'
   if(!n){path+=' H1000';break}
   if(k.mode==='hold')path+=' H'+x(n.t)+' V'+y(n.v)
   else if(k.mode==='bezier'){
    path+=' C'
    for(const [which,owner,handle] of [['out',k,k.out||[1/3,0]],['in',n,n.in||[2/3,1]]]){
     const u=x(k.t+(n.t-k.t)*handle[0]),v=y(k.v+(n.v-k.v)*handle[1])
     path+=u+' '+v+' '
     if(expanded&&u<=1000){
      lines+='<path d="M'+point(owner)+' L'+u+' '+v+'"/>'
      handles+='<b data-handle="'+which+'" data-segment="'+i+'"'+style(u,v)+' title="Безье · '+fmt(handle[0])+', '+fmt(handle[1])+'"></b>'
     }
    }
    path+=point(n)
   }else path+=' L'+point(n)
  }
  return '<svg viewBox="0 0 1000 '+h+'" preserveAspectRatio="none"><path class="tl-path" d="'+path+'"/>'+lines+'</svg>'+handles+dots
 }
 function property(l,index,prop,title,color,duration){
  const keys=trackOf(l,prop),expanded=scope.graphs.has(graphId(l,prop))
  const attr=' data-layer="'+index+'" data-prop="'+prop+'"'
  const extra=expanded?' is-open':''
  const control=(name,svg,text,attrs='')=>'<button type="button" data-tl="'+name+'" title="'+text+'" aria-label="'+text+' · '+title+'" '+attrs+'>'+icon(svg)+'</button>'
  const axis=scale(keys,prop,l[prop])
  return '<div class="tl-side tl-property'+extra+'"'+attr+'><div class="tl-controls">'+
   control('graph','expand','График и интерполяция','aria-expanded="'+expanded+'"')+
   control('animate','timer',keys.length?'Отключить анимацию и сохранить текущее значение':'Включить анимацию','aria-pressed="'+!!keys.length+'"')+
   '<button data-tl="graph-label" class="tl-label" title="'+title+' · График"><span>'+title+'</span></button>'+
   '<input type="number" step="any" data-value="'+prop+'" aria-label="'+title+'" title="'+title+' · Тяните по горизонтали или щёлкните для ввода. Shift ×10, Alt ×0,1">'+
   control('earlier','prev','Предыдущий ключ')+control('point','diamond','Добавить или удалить ключ')+control('later','next','Следующий ключ')+'</div>'+
   (expanded?'<div class="tl-options"'+attr+'><output></output><select title="Интерполяция до следующего ключа" aria-label="Интерполяция · '+title+'"><option value="linear">Линейная</option><option value="bezier">Безье</option><option value="hold">Удержание</option></select>'+
    '<button data-tl="reset" title="Восстановить плавную кривую">Сбросить ручки</button><small>'+fmt(axis.min)+' … '+fmt(axis.max)+'</small></div>':'')+'</div>'+
   '<div class="tl-lane tl-curve tl-'+color+extra+'"'+attr+' title="Двойной щелчок добавит ключ · Shift — по кадрам">'+curve(keys,prop,l[prop],duration,expanded,axis)+'</div>'
 }
 function diamondsFor(l,index,duration){
  const id=' data-layer="'+index+'"'
  const keys=keyTimes(l).filter(t=>t>=0&&t<=duration).map(t=>({t}))
  const style=k=>' style="left:'+(k.t/duration*100)+'%"'
  const diamonds=keys.map(k=>'<button type="button" class="tl-key"'+id+' data-time="'+k.t+'"'+style(k)+' title="'+clock(k.t)+' · '+k.t+' с" aria-label="Ключ '+k.t+' с"></button>').join('')
  return '<span>'+safe(l.name)+'</span>'+diamonds
 }
 function clip(l,index,duration){
  const expanded=scope.expanded.has(l.id)
  const label=safe(l.name)
  const color=colors[l.kind]||'blue'
  const id=' data-layer="'+index+'"'
  let result='<div class="tl-side tl-layer tl-'+color+(l.visible?'':' is-muted')+'"'+id+'>'+
   '<button class="tl-toggle" data-tl="toggle"'+id+' aria-expanded="'+expanded+'" title="Параметры слоя">'+icon('expand')+'</button>'+
   '<button class="tl-name" data-tl="select"'+id+' title="'+label+'"><b>V'+(index+1)+'</b><span>'+label+'</span></button>'+
   '<button data-tl="hide"'+id+' title="'+(l.visible?'Скрыть':'Показать')+' слой">'+icon(l.visible?'hide':'hidden')+'</button></div>'+
   '<div class="tl-lane tl-'+color+(l.visible?'':' is-muted')+'"'+id+'><div class="tl-clip"'+id+' title="Двойной щелчок добавит ключ">'+diamondsFor(l,index,duration)+'</div></div>'
  if(expanded)for(const [p,title] of properties)result+=property(l,index,p,title,color,duration)
  return result
 }
 function showPhases(){
  const {scene:sc,duration}=api.read()
  if(!sc||!duration){query('.tl-tools label').hidden=true;return}
  const [a,b]=phaseBounds(sc),enabled=!!sc.phases?.enabled
  query('[data-phase=enabled]').checked=enabled
  query('.tl-phases').hidden=!enabled
  query('[data-phase=idleLoop]').checked=sc.phases?.idleLoop??true
  for(const [k,v,max] of [['entry',a,b],['exit',duration-b,duration-a]]){
   const el=query('[data-phase='+k+']')
   el.max=fmt(max)
   if(document.activeElement!==el)el.value=fmt(v)
  }
  query('[data-tl=idle]').textContent='Простой '+fmt(b-a)+' с'
  ruler.style.backgroundImage=enabled?'linear-gradient(to right,#295772 0 '+a*100/duration+'%,#25433d '+a*100/duration+'% '+b*100/duration+'%,#663444 '+b*100/duration+'% 100%)':''
 }
 function changePhase(el){
  const {scene:sc,duration}=api.read()
  if(!sc)return
  const [a,b]=phaseBounds(sc),p={enabled:!!sc.phases?.enabled,entry:a,exit:duration-b,idleLoop:sc.phases?.idleLoop??true}
  const k=el.dataset.phase
  if(el.type==='checkbox')p[k]=el.checked
  else{
   const value=Number.isFinite(el.valueAsNumber)?el.valueAsNumber:p[k]
   p[k]=clamp(value,0,k==='entry'?b:duration-a)
   el.value=fmt(p[k])
  }
  const snapshot=api.begin()
  sc.phases=p
  api.commit(snapshot);showPhases()
 }
 const report=err=>api.toast?.(err.message||String(err))
 async function preset(action,file){
  const {screen,selected:i,time}=api.read(),l=screen.layers[i]
  try{
   if(action==='load'){
    loading=l
    const picker=query('.tl-file')
    picker.value='';picker.click()
   }else if(action==='save'){
    const json=JSON.stringify(motionPreset(l),null,2)
    const blob=new Blob([json],{type:'application/json'})
    if(blob.size>8388608)throw Error('Размер шаблона превышает 8 МБ')
    const link=document.createElement('a')
    link.download=(l.name||'Движение').replace(/[\\/:*?"<>|]/g,'_')+'.motion.json'
    link.href=URL.createObjectURL(blob)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
   }else if(file){
    if(file.size>8388608)throw Error('Размер шаблона превышает 8 МБ')
    const tracks=motionTracks(JSON.parse(await file.text()))
    const state=api.read()
    if(!root.isConnected||loading!==l||state.screen!==screen||state.screen.layers[state.selected]!==l)
     throw Error('Выбор слоя изменился. Откройте шаблон снова')
    const snapshot=api.begin()
    group.clear()
    Object.assign(ensureTracks(l),tracks)
    api.invalidate();api.commit(snapshot);api.seek(time,i,true)
    api.toast?.('Движение применено')
   }
  }catch(err){report(err)}
 }
 const markerId=(l,p,i)=>JSON.stringify([l.id,p,i])
 function highlight(){
  for(const el of rows.querySelectorAll('.tl-picked'))el.classList.remove('tl-picked')
  const layers=api.read().screen.layers
  for(const [id,item] of group){
   const {l,p,i,index}=item
   const k=(l.tracks?.[p]||l.keys)?.[i]
   if(layers[index]!==l||!k||k!==item.key){group.delete(id);continue}
   rows.querySelector('.tl-key[data-layer="'+index+'"][data-time="'+k.t+'"]')?.classList.add('tl-picked')
   rows.querySelector('.tl-curve[data-layer="'+index+'"][data-prop="'+p+'"] [data-curve-time="'+k.t+'"]')?.classList.add('tl-picked')
  }
  const menu=query('.tl-batch')
  menu.options[0].text='◆ '+group.size
  menu.disabled=!group.size
  query('[data-act=unkey]').disabled=!group.size&&active==null
 }
 function selectKeys(g,multi){
  const {l,index,p,t}=g
  const hits=[]
  for(const prop of p?[p]:props){
   const keys=l.tracks?.[prop]||l.keys||[],i=keys.findIndex(k=>k.t===t)
   if(i>=0)hits.push({l,index,p:prop,i,key:keys[i],id:markerId(l,prop,i)})
  }
  if(hits.every(item=>group.has(item.id))){
   if(multi)g.toggle=hits
   else g.isolate=hits
  }else{
   if(!multi)group.clear()
   for(const hit of hits)group.set(hit.id,hit)
  }
  highlight()
  g.items=[...group.values()].map(item=>{
   const {l,p,i}=item,keys=trackOf(l,p)
   const {t,v}=keys[i]
   g.min=Math.max(g.min,g.original-t)
   g.max=Math.min(g.max,g.original+api.read().duration-t)
   if(i&&!group.has(markerId(l,p,i-1)))g.min=Math.max(g.min,g.original+keys[i-1].t+.01-t)
   if(i+1<keys.length&&!group.has(markerId(l,p,i+1)))g.max=Math.min(g.max,g.original+keys[i+1].t-.01-t)
   return {item,t,v}
  })
 }
 function batch(mode){
  if(!mode||!group.size)return
  if(mode==='clear'){group.clear();highlight();return}
  const snapshot=api.begin()
  for(const item of [...group.values()].sort((a,b)=>b.i-a.i)){
   const {l,p,i}=item,keys=ensureTracks(l)[p]
   item.key=keys[i]
   if(mode==='delete'){
    if(keys.length===1)l[p]=item.key.v
    keys.splice(i,1)
   }else if(i+1<keys.length)item.key.mode=mode
  }
  if(mode==='delete')group.clear()
  api.invalidate();api.commit(snapshot)
  const {time,selected}=api.read()
  api.seek(time,selected,true)
 }
 function render(){
  const node=document.querySelector('.timeline')
  if(!node)return
  const {screen,duration,selected:index}=api.read()
  const mounted=node!==root
  if(mounted)mount(node,screen)
  if(gesture||scrub){tick();return}
  showPhases()
  seek.max=duration
  const next=JSON.stringify([duration,[...scope.graphs],screen.layers.map(l=>[l.id,l.name,l.kind,l.visible,scope.expanded.has(l.id),l.tracks||l.keys])])
  if(signature!==next){
   signature=next;active=undefined;previousTime=undefined
   rows.innerHTML=screen.layers.length?screen.layers.map((l,i)=>clip(l,i,duration)).reverse().join(''):
    '<div class="tl-empty">Добавьте слой для анимации</div>'
   layout()
   if(mounted){scroll.scrollTop=scope.top;scroll.scrollLeft=scope.left}
  }
  if(selected!==index){
   selected=index;active=undefined
   const row=rows.querySelector('.tl-layer[data-layer="'+index+'"]')
   if(row&&!mounted){
    const box=row.getBoundingClientRect(),area=scroll.getBoundingClientRect()
    if(box.top<area.top+26)scroll.scrollTop+=box.top-area.top-26
    else if(box.bottom>area.top+scroll.clientHeight)scroll.scrollTop+=box.bottom-area.top-scroll.clientHeight
   }
  }
  for(const el of rows.querySelectorAll('.tl-lane,.tl-side'))el.classList.toggle('is-selected',+el.dataset.layer===index)
  highlight();tick()
 }
 function tick(){
  if(!root?.isConnected)return
  const state=api.read(),{time,duration,screen}=state
  const pos=clamp(time/duration,0,1)
  if(playing!==state.playing){
   playing=state.playing
   const button=query('[data-act=play]'),id=playing?'pause':'play'
   button.innerHTML=icon(id);button.title=titles[id];button.setAttribute('aria-label',titles[id])
  }
  query('#clock').textContent=clock(time)
  seek.value=time
  content.style.setProperty('--time',100*pos+'%')
  const l=screen.layers[state.selected]
  const times=l?keyTimes(l):[]
  const current=times.find(t=>Math.abs(t-time)<=.005)
  if(active!==current||previousTime===undefined){
   for(const el of rows.querySelectorAll('.tl-key.current'))el.classList.remove('current')
   active=current
   if(current!=null)rows.querySelector('.tl-key[data-layer="'+state.selected+'"][data-time="'+current+'"]')?.classList.add('current')
  }
  query('[data-act=key]').disabled=!l
  query('[data-act=key]').classList.toggle('has-key',current!=null)
  query('[data-act=unkey]').disabled=current==null&&!group.size
  query('.tl-presets').disabled=!l
  query('[data-tl=prev]').disabled=!times.some(t=>t<time-.005)
  query('[data-tl=next]').disabled=!times.some(t=>t>time+.005&&t<=duration)
  if(scope.expanded.size){
   const poses=new Map()
   for(const row of rows.querySelectorAll('.tl-property')){
    const i=+row.dataset.layer,p=row.dataset.prop,layer=screen.layers[i]
    if(!layer)continue
    if(!poses.has(i))poses.set(i,api.at(layer,time))
    const input=row.querySelector('input'),keys=trackOf(layer,p)
    if(document.activeElement!==input)input.value=fmt(poses.get(i)[p])
    const key=keys.find(k=>Math.abs(k.t-time)<=.005)
    row.querySelector('[data-tl=point]').classList.toggle('has-key',!!key)
    row.querySelector('[data-tl=earlier]').disabled=!keys.some(k=>k.t<time-.005)
    row.querySelector('[data-tl=later]').disabled=!keys.some(k=>k.t>time+.005&&k.t<=duration)
    const lane=row.nextElementSibling
    lane.querySelector('.current')?.classList.remove('current')
    if(key)lane.querySelector('[data-curve-time="'+key.t+'"]')?.classList.add('current')
    const options=row.querySelector('.tl-options')
    if(!options)continue
    const n=segment(keys,time),mode=keys[n]?.mode||'linear'
    const select=options.querySelector('select')
    select.disabled=n<0
    select.value=mode
    options.querySelector('button').disabled=mode!=='bezier'
    options.querySelector('output').textContent=n<0?'Нужно два ключа':fmt(keys[n].t)+' → '+fmt(keys[n+1].t)+' с'
   }
  }
  if(scope.zoom&&playing&&previousTime!==time){
   const x=ruler.clientWidth*pos
   const width=scroll.clientWidth-query('.tl-corner').offsetWidth-20
   if(x<scroll.scrollLeft||x>scroll.scrollLeft+width)scroll.scrollLeft=Math.max(0,x-width*.15)
  }
  previousTime=time
 }
 function jump(t,index=api.read().selected){
  api.seek(clamp(round(t),0,api.read().duration),index,true)
  if(scope.zoom){
   const x=ruler.clientWidth*api.read().time/api.read().duration
   const width=scroll.clientWidth-query('.tl-corner').offsetWidth-20
   if(x<scroll.scrollLeft||x>scroll.scrollLeft+width)scroll.scrollLeft=Math.max(0,x-width*.45)
  }
 }
 function editTrack(i,p,t,edit){
  const l=api.read().screen.layers[i]
  focused=graphId(l,p)
  api.seek(t,i,false)
  const snapshot=api.begin()
  edit(l)
  api.invalidate()
  api.commit(snapshot)
  api.seek(t,i,true)
 }
 function togglePoint(i,p,t,addOnly=false){
  editTrack(i,p,t,l=>{
   if(!addOnly&&trackOf(l,p).some(k=>Math.abs(k.t-t)<=.005))removeTrackKey(l,p,t)
   else setTrackKey(l,p,t,api.at(l,t)[p])
  })
 }
 let numeric,scrub
 function previewNumber(input){
  if(input.value===''||!Number.isFinite(+input.value))return
  const row=input.closest('.tl-property'),i=+row.dataset.layer,p=row.dataset.prop
  const {screen,time,duration}=api.read(),l=screen.layers[i],t=round(time)
  if(!numeric){
   api.seek(t,i,false)
   numeric={input,i,t,l,p,before:structuredClone(l),snapshot:api.begin()}
  }
  const v=constrain(p,+input.value)
  if(trackOf(l,p).length)setTrackKey(l,p,t,v)
  else l[p]=v
  row.nextElementSibling.innerHTML=curve(trackOf(l,p),p,l[p],duration,row.classList.contains('is-open'))
  api.invalidate()
  api.seek(t,i,false)
 }
 function finishNumber(cancel){
  if(!numeric)return
  const {i,l,p,before,t,snapshot}=numeric
  numeric=null
  if(cancel){
   l[p]=before[p];l.keys=before.keys;l.tracks=before.tracks
   api.invalidate()
  }else api.commit(snapshot)
  api.seek(t,i,true)
 }
 function change(e){
  if(e.target.dataset.phase)return changePhase(e.target)
  if(e.target===seek){api.seek(+seek.value,api.read().selected,true);return}
  if(e.target.matches('.tl-file'))return preset('apply',e.target.files[0])
  if(e.target.matches('.tl-presets,.tl-batch')){
   const mode=e.target.value
   e.target.selectedIndex=0
   if(e.target.matches('.tl-batch'))batch(mode)
   else preset(mode)
   root.focus({preventScroll:true});return
  }
  const row=e.target.closest('.tl-property')
  if(!row)return
  const p=row.dataset.prop,i=+row.dataset.layer,t=round(api.read().time)
  const value=e.target.value
  if(e.target.matches('select')){
   editTrack(i,p,t,l=>{
    const keys=ensureTracks(l)[p],n=segment(keys,t)
    if(n>=0)keys[n].mode=value
   })
  }else if(numeric){
   finishNumber(false)
  }
  root.focus({preventScroll:true})
  tick()
 }
 function trackAction(target,row){
  const i=+row.dataset.layer,p=row.dataset.prop
  const {screen,time,duration}=api.read()
  const l=screen.layers[i],id=graphId(l,p),keys=trackOf(l,p)
  focused=id
  switch(target.dataset.tl){
   case 'graph-label':
   case 'graph':{
    if(scope.graphs.has(id))scope.graphs.delete(id)
    else scope.graphs.add(id)
    jump(time,i)
    const next=rows.querySelector('.tl-property[data-layer="'+i+'"][data-prop="'+p+'"]')
    const box=next.getBoundingClientRect(),area=scroll.getBoundingClientRect()
    const offset=box.top-area.top-26,overflow=box.bottom-area.top-scroll.clientHeight
    scroll.scrollTop+=Math.min(offset,Math.max(0,overflow))
    break
   }
   case 'earlier':jump(keys.findLast(k=>k.t<time-.005)?.t??0,i);break
   case 'later':jump(keys.find(k=>k.t>time+.005)?.t??duration,i);break
   case 'point':togglePoint(i,p,round(time));break
   case 'animate':
    if(!keys.length)togglePoint(i,p,round(time))
    else editTrack(i,p,time,l=>{
     l[p]=api.at(l,time)[p]
     ensureTracks(l)[p]=[]
    })
    break
   case 'reset':
    editTrack(i,p,time,l=>{
     const list=ensureTracks(l)[p],n=segment(list,time)
     if(n>=0){delete list[n].out;delete list[n+1].in}
    })
    break
  }
  root.focus({preventScroll:true})
 }
 function click(e){
  if(group.size&&e.target.closest('[data-act=unkey]')){
   e.stopPropagation();batch('delete');return
  }
  const target=e.target.closest('[data-tl]')
  if(!target)return
  const row=target.closest('.tl-property')
  if(row)return trackAction(target,row)
  if(['toggle','select','hide'].includes(target.dataset.tl))focused=null
  const {screen,selected,time,duration}=api.read()
  const i=+target.dataset.layer,l=screen.layers[i]
  switch(target.dataset.tl){
   case 'intro':jump(0);break
   case 'idle':jump(phaseBounds(api.read().scene)[0]);break
   case 'outro':jump(phaseBounds(api.read().scene)[1]);break
   case 'toggle':
    if(scope.expanded.has(l.id))scope.expanded.delete(l.id)
    else scope.expanded.add(l.id)
    render();break
   case 'select':jump(time,i);break
   case 'hide':jump(time,i);api.action('hide');break
   case 'start':jump(0);break
   case 'end':jump(duration);break
   case 'back':jump((Math.ceil(time*FPS-.0001)-1)/FPS);break
   case 'forward':jump((Math.floor(time*FPS+.0001)+1)/FPS);break
   case 'prev':jump(keyTimes(screen.layers[selected]).findLast(t=>t<time-.005)??0);break
   case 'next':jump(keyTimes(screen.layers[selected]).find(t=>t>time+.005)??duration);break
   case 'zoom-in':zoom(scope.zoom+1);break
   case 'zoom-out':zoom(scope.zoom-1);break
   case 'fit':zoom(0);break
  }
  root.focus({preventScroll:true})
 }
 function position(e){
  const r=ruler.getBoundingClientRect()
  return clamp((e.clientX-r.left)/r.width,0,1)*api.read().duration
 }
 function down(e){
  if(e.button!==0||gesture||scrub)return
  if(e.target.matches('input[data-value]')){
   const input=e.target
   if(document.activeElement===input)return
   e.preventDefault()
   input.focus({preventScroll:true})
   scrub={input,id:e.pointerId,x:e.clientX,base:+input.value}
   root.setPointerCapture(e.pointerId)
   return
  }
  const grip=e.target.closest('.tl-grip'),lane=e.target.closest('.tl-lane')
  if(!grip&&!lane&&!e.target.closest('.tl-ruler'))return
  e.preventDefault();root.focus({preventScroll:true})
  const {selected,screen,duration,time}=api.read()
  const index=lane?+lane.dataset.layer:selected
  const marker=e.target.closest('.tl-key,[data-curve-time]'),handle=e.target.closest('[data-handle]')
  const p=lane?.dataset.prop,l=screen.layers[index]
  const t=handle?time:marker?+(marker.dataset.time??marker.dataset.curveTime):round(position(e))
  const x=e.clientX,y=e.clientY
  const g=gesture={id:e.pointerId,x,y,t,index,grip,key:!!marker,original:t,l,p,lane}
  if(grip)g.height=root.getBoundingClientRect().height
  else{
   if(lane)focused=p?graphId(l,p):null
   api.seek(t,index,false)
   if(p){
    g.expanded=lane.classList.contains('is-open')
    g.axis=scale(trackOf(l,p),p,l[p])
   }
   if(!marker){group.clear();highlight()}
   if(marker){
    g.min=0;g.max=duration
    selectKeys(g,e.ctrlKey||e.metaKey)
   }
   if(handle){
    g.handle=handle.dataset.handle;g.segment=+handle.dataset.segment
    const keys=trackOf(l,p)
    g.initial=keys[g.segment+(g.handle==='in'?1:0)][g.handle]||(g.handle==='in'?[2/3,1]:[1/3,0])
   }
   if(lane&&!marker&&!handle){
    const now=performance.now(),prev=previousClick
    if(prev&&now-prev.now<400&&prev.index===index&&prev.p===p&&Math.hypot(prev.x-x,prev.y-y)<5)g.add=true
    previousClick=g.add?null:{now,index,x,y,p}
   }else previousClick=null
  }
  root.setPointerCapture(e.pointerId)
 }
 const owns=e=>gesture?.id===e.pointerId||scrub?.id===e.pointerId
 function queueMove(e){
  if(!owns(e))return
  if(!e.buttons&&e.pointerType==='mouse'){finish(false);return}
  queued=e
  frame??=requestAnimationFrame(flush)
 }
 function flush(){
  const e=queued
  frame=queued=undefined
  if(e)move(e)
 }
 function move(e){
  if(scrub?.id===e.pointerId){
   const {input,x,base}=scrub,dx=e.clientX-x
   if(Math.abs(dx)>=2||scrub.moved){
    scrub.moved=true
    input.value=round(constrain(input.dataset.value,base+dx*(e.altKey?.1:e.shiftKey?10:1)))
    previewNumber(input)
   }
   return
  }
  const g=gesture
  if(!g||g.id!==e.pointerId)return
  if(g.grip){
   height=clamp(g.height+g.y-e.clientY,134,root.parentNode.clientHeight*.65)
   root.style.height=height+'px';return
  }
  const {duration}=api.read()
  const dx=e.clientX-g.x,dy=e.clientY-g.y
  if(Math.abs(dx)<2&&(!g.expanded||Math.abs(dy)<2)&&!g.moved)return
  g.moved=true;previousClick=null
  let t=g.key?g.original+duration*dx/ruler.clientWidth:position(e)
  if(e.shiftKey)t=Math.round(t*FPS)/FPS
  if(g.key||g.handle){
   if(g.min>g.max)return
   if(!g.started){
    g.snapshot=api.begin()
    g.before=new Map()
    for(const l of new Set(g.items?g.items.map(({item})=>item.l):[g.l])){
     g.before.set(l,{tracks:structuredClone(l.tracks),keys:structuredClone(l.keys)})
     ensureTracks(l)
    }
    g.tracks=ensureTracks(g.l);g.started=true
   }
   const dv=g.expanded?-dy*(g.axis.max-g.axis.min)/(graphHeight-36):0
   if(g.handle){
    const a=g.tracks[g.p][g.segment],b=g.tracks[g.p][g.segment+1]
    const incoming=g.handle==='in'
    const min=incoming?a.out?.[0]??1/3:0,max=incoming?1:b.in?.[0]??2/3
    const u=clamp(g.initial[0]+dx*duration/ruler.clientWidth/(b.t-a.t),min,max)
    const v=a.v===b.v?g.initial[1]:clamp(g.initial[1]+dv/(b.v-a.v),-4,5)
    ;(incoming?b:a)[g.handle]=[u,v]
    t=g.original
   }else{
    t=clamp(round(t),g.min,g.max)
    const changed=new Set()
    for(const {item,t:start,v} of g.items){
     const {l,p,i,index}=item,k=l.tracks[p][i]
     item.key=k
     k.t=+(start+t-g.original).toFixed(7)
     if(g.expanded&&p===g.p)k.v=constrain(p,round(v+dv))
     changed.add(index)
    }
    for(const index of changed){
     const l=api.read().screen.layers[index]
     const bar=rows.querySelector('.tl-clip[data-layer="'+index+'"]')
     bar.innerHTML=diamondsFor(l,index,duration)
     for(const lane of rows.querySelectorAll('.tl-curve[data-layer="'+index+'"]')){
      const p=lane.dataset.prop
      lane.innerHTML=curve(l.tracks[p],p,l[p],duration,lane.classList.contains('is-open'),lane===g.lane?g.axis:undefined)
     }
    }
    highlight()
   }
   if(g.handle)g.lane.innerHTML=curve(g.tracks[g.p],g.p,g.l[g.p],duration,g.expanded,g.axis)
   api.invalidate()
  }
  g.t=clamp(round(t),0,duration)
  api.seek(g.t,g.index,false)
 }
 function up(e){if(owns(e))finish(false)}
 function finish(cancel){
  cancelAnimationFrame(frame)
  if(cancel)queued=undefined
  flush()
  if(scrub){
   const {id,input,moved}=scrub
   scrub=null
   if(root.hasPointerCapture(id))root.releasePointerCapture(id)
   if(moved){finishNumber(cancel);root.focus({preventScroll:true});tick()}
   else input.select()
   return
  }
  const g=gesture
  if(!g)return
  gesture=null
  if(root.hasPointerCapture(g.id))root.releasePointerCapture(g.id)
  if(g.grip){api.fit();return}
  if(!g.moved&&!cancel){
   if(g.toggle)for(const hit of g.toggle)group.delete(hit.id)
   if(g.isolate){
    group.clear()
    for(const hit of g.isolate)group.set(hit.id,hit)
   }
  }
  if(g.started){
   if(cancel){
    for(const [l,before] of g.before){
     if(before.tracks)l.tracks=before.tracks
     else delete l.tracks
     l.keys=before.keys
    }
    group.clear()
    api.invalidate()
   }else api.commit(g.snapshot)
   signature=undefined
  }
  api.seek(cancel?g.original:g.t,g.index,true)
  if(!cancel&&g.add&&!g.moved){
   if(g.p)togglePoint(g.index,g.p,g.t,true)
   else api.action('key')
  }
 }
 function keyboard(e){
  if(e.target.matches('[data-phase]')){
   if(e.key==='Enter'){e.target.blur();e.preventDefault()}
   return
  }
  if(e.key==='Escape'&&(numeric||scrub)){
   e.preventDefault();e.stopPropagation()
   if(scrub)finish(true)
   else finishNumber(true)
   root.focus({preventScroll:true});tick();return
  }
  if(e.key==='Escape'&&gesture){e.preventDefault();e.stopPropagation();finish(true);return}
  if(e.key==='Escape'&&group.size){e.preventDefault();e.stopPropagation();batch('clear');return}
  if(e.target.matches('input[data-value],select')){
   if(e.key==='Escape'||e.key==='Enter'){
    if(e.key==='Escape'&&e.target.matches('input')){
     const {screen,time}=api.read()
     e.target.value=fmt(api.at(screen.layers[+e.target.closest('.tl-property').dataset.layer],time)[e.target.dataset.value])
    }
    e.preventDefault();e.stopPropagation();e.target.blur();root.focus({preventScroll:true});tick()
   }
   return
  }
  if(e.target.id==='tl-zoom'||e.ctrlKey||e.metaKey||e.altKey)return
  const {time,duration}=api.read()
  const delta=e.shiftKey?1:1/FPS
  if(!['ArrowLeft','ArrowRight','Home','End','Delete','Backspace'].includes(e.key))return
  e.stopPropagation();e.preventDefault()
  if(e.key==='Delete'||e.key==='Backspace'){
   if(group.size){batch('delete');return}
   const {screen,selected:i}=api.read(),l=screen.layers[i]
   const p=l&&props.find(p=>graphId(l,p)===focused)
   if(p){
    if(trackOf(l,p).some(k=>Math.abs(k.t-time)<=.005))togglePoint(i,p,time)
   }else if(active!=null)api.action('unkey')
   return
  }
  if(e.key==='Home'||e.key==='End')jump(e.key==='Home'?0:duration)
  else jump(time+(e.key==='ArrowRight'?delta:-delta))
 }
 return {markup,render,tick}
}
