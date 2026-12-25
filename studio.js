import {controls} from './chroma.js'
import {hasAnimation} from './animation.js'
// Compact editor chrome. Button actions run through the same command dispatcher
// as the canvas and keyboard, including undo history and unsaved-project checks.
const paths={
 sources:'M3 5H15V19H3Z M15 10 21 6V18L15 14 M6 12H12 M9 9V15',
 home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
 moveTool:'M4 3 20 12 13 13 10 20Z M13 13 20 20',
 transform:'M7 4H17 M20 7V17 M17 20H7 M4 17V7 M2 2H6V6H2Z M18 2H22V6H18Z M18 18H22V22H18Z M2 18H6V22H2Z M9 12H15 M12 9V15',
 handTool:'M6 13V6a1.5 1.5 0 0 1 3 0V11 4a1.5 1.5 0 0 1 3 0V11 5a1.5 1.5 0 0 1 3 0V11 7a1.5 1.5 0 0 1 3 0V14Q18 22 12 22Q9 22 7 19L2 13Q1 10 4 11L6 13Z',
 rect:'M3 5H21V19H3Z',
 media:'M3 4H21V20H3Z M3 17 9 10 14 15 17 12 21 16 M16 7a1.5 1.5 0 1 0 .1 0',
 text:'M4 7V4H20V7 M12 4V20 M8 20H16',
 zoomIn:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M16 16 22 22 M6 10H14 M10 6V14',
 zoomOut:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M16 16 22 22 M6 10H14',
 fit:'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15 M7 9H17V15H7Z',
 undo:'M9 4 3 10 9 16 M3 10H14Q21 10 21 17V19',
 redo:'M15 4 21 10 15 16 M21 10H10Q3 10 3 17V19',
 duplicate:'M8 8H21V21H8Z M4 16H3V3H16V4',
 add:'M12 4V20 M4 12H20',
 delete:'M3 6H21 M6 6 7 21H17L18 6 M9 5V3H15V5 M10 10V17 M14 10V17',
 outputs:'M2 5H22V18H2Z M8 22H16 M12 18V22',
 save:'M4 3H16L21 8V21H4Z M8 3V10H16V3 M8 21V14H17V21',
 show:'M5 4 20 12 5 20Z',
 edit:'M3 3H21V21H3Z M8 3V21 M8 15H21',
 scene:'M2 9H22V21H2Z M2 9V5L21 2 22 6Z M8 4 5 8 M15 3 12 7 M19 3 17 6 M10 12 15 15 10 18Z',
 layers:'M2 8 12 3 22 8 12 13Z M2 12 12 17 22 12 M2 16 12 21 22 16',
 art:'M2 20 9 8 13 15 16 11 22 20Z M18 5a2 2 0 1 0 0 .1',
 video:'M3 6H16V18H3Z M16 10 21 7V17L16 14',
 up:'M5 15 12 8 19 15',
 down:'M5 9 12 16 19 9',
 eye:'M2 12Q12 -2 22 12Q12 26 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 off:'M3 3 21 21 M8 6Q16 3 22 12L19 15 M5 8 2 12Q9 21 16 17',
 key:'M12 4 20 12 12 20 4 12Z',
 settings:'M3 6H10 M14 6H21 M3 12H5 M9 12H21 M3 18H15 M19 18H21 M10 4H14V8H10Z M5 10H9V14H5Z M15 16H19V20H15Z'
}
const icon=name=>'<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
const tools={
 sources:['Источники и захват'],
 moveTool:['Перемещение','V'],transform:['Свободная трансформация','Ctrl+T'],handTool:['Рука','H'],
 media:['Добавить медиа'],text:['Добавить текст'],rect:['Добавить прямоугольник'],
 zoomIn:['Увеличить','Ctrl++'],zoomOut:['Уменьшить','Ctrl+−'],fit:['Вписать в окно','Ctrl+0'],
 undo:['Отменить','Ctrl+Z'],redo:['Повторить','Ctrl+Shift+Z'],
 addScene:['Добавить сцену',null,'add'],duplicate:['Копировать сцену'],delScene:['Удалить сцену',null,'delete'],
 addScreen:['Добавить экран',null,'add'],delScreen:['Удалить экран',null,'delete'],
 up:['Переместить выше'],down:['Переместить ниже'],duplicateLayer:['Копировать слой','Ctrl+J','duplicate'],
 delete:['Удалить слой','Delete'],home:['Все проекты'],save:['Сохранить','Ctrl+S'],outputs:['Настроить вывод'],
 edit:['Редактор'],show:['Сценарий']
}
function button(name,caption='',disabled=false,override){
 const [label,key,symbol=name]=override||tools[name]
 return '<button type="button" class="studio-button" data-act="'+name+'" title="'+label+(key?' · '+key:'')+'" aria-label="'+label+'"'+(disabled?' disabled':'')+'>'+icon(symbol)+caption+'</button>'
}
const groups=[
 ['Файл',[['new','Новый проект'],['open','Открыть файл…'],['save'],null,['home']]],
 ['Правка',[['undo'],['redo'],null,['cutLayer','Вырезать слой'],['copyLayer','Копировать слой'],['pasteLayer','Вставить слой'],null,['transform']]],
 ['Слой',[['sources'],['media'],['text'],['rect'],null,['duplicateLayer'],['hide','Показать / скрыть'],['delete']]],
 ['Вид',[['guides','Направляющие · Ctrl+;'],['guideClear','Очистить направляющие'],['comment','Добавить комментарий'],null,['zoomIn'],['zoomOut'],['fit'],null,['outputs']]]
]
function menus(){
 return '<nav class="studio-menu" aria-label="Меню">'+groups.map(([label,commands])=>
  '<details><summary>'+label+'</summary><div>'+commands.map(c=>{
   if(!c)return '<hr>'
   const [action,text]=c,[title,key]=tools[action]||[]
   return '<button type="button" data-command="'+action+'">'+(text||title)+(key?'<kbd>'+key+'</kbd>':'')+'</button>'
  }).join('')+'</div></details>').join('')+'</nav>'
}
function toolbox(){
 const groups=[['moveTool','transform','handTool'],['sources','media','text','rect'],['zoomIn','zoomOut','fit']]
 return '<nav class="studio-tools" aria-label="Инструменты">'+groups.map(set=>set.map(key=>button(key)).join('')).join('<hr>')+'</nav>'
}
export function studioUI({action,esc,field,toast,assets}){
 // Menu items have their own attribute, so each actual toolbar command has
 // one unambiguous data-act target for shortcuts and accessibility tools.
 document.addEventListener('click',event=>{
  if(event.target.closest('#add-source'))action('sources').catch(e=>toast(e.message))
  const command=event.target.closest('.studio-menu [data-command]')
  const current=event.target.closest('.studio-menu details')
  for(const entry of document.querySelectorAll('.studio-menu details[open]')){
   if(entry!==current||command)entry.open=false
  }
  if(command){
   const name=command.dataset.command
   const tool=document.querySelector('[data-act="'+name+'"]')
   if(tool)tool.click()
   else if(['new','open','guides','guideClear','comment','cutLayer','copyLayer','pasteLayer'].includes(name))action(name).catch(e=>toast(e.message))
   else toast('Выберите слой')
  }
 })
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
   const menu=document.querySelector('.studio-menu details[open]')
   if(menu){event.stopImmediatePropagation();menu.open=false;menu.querySelector('summary').focus()}
  }
 },true)
 function header(name,count){
  return '<header class="studio-header">'+button('home','<b>ReArena</b>')+(window.rearena?.nativeMenu?'':menus())+
   '<div class="history-tools">'+button('undo')+button('redo')+'</div>'+
   '<label class="project-name"><input aria-label="Название проекта" data-field="p.name" value="'+esc(name)+'"></label>'+
   '<button data-act="sceneLive">Вся сцена в эфир</button><div class="studio-modes">'+button('edit','Редактор')+button('show','Сценарий')+'</div>'+
   button('outputs','<span>Вывод</span><em id="count">'+count+'</em>')+button('save','<span>Сохранить</span>')+'</header>'
 }
 function library(project,si,oi){
  const sc=project.scenes[si],s=sc.screens[oi]
  return '<aside class="studio-library"><div class="palette-title">'+icon('scene')+'Сцены<div class="grow"></div>'+button('addScene')+'</div>'+
   '<div class="scene-list">'+project.scenes.map((item,i)=>
    '<button class="item'+(i===si?' active':'')+'" data-act="scene '+i+'" title="'+esc(item.name)+'"><small>'+String(i+1).padStart(2,'0')+'</small><span>'+esc(item.name)+'</span></button>').join('')+'</div>'+
   '<div class="palette-title">Параметры сцены<div class="grow"></div>'+button('duplicate')+button('delScene','',project.scenes.length===1)+'</div>'+
   '<div class="palette-fields">'+field('s.name','Название',sc.name)+
   '<div class="split-fields">'+field('s.duration','Время, с',sc.duration,'number','min="0.1" step="0.1"')+field('s.loop','Повтор',sc.loop,'checkbox')+'</div></div>'+
   '<div class="palette-title">'+icon('outputs')+'Экран '+(oi+1)+'<div class="grow"></div>'+button('delScreen','',sc.screens.length===1)+'</div>'+
   '<div class="palette-fields">'+field('o.name','Название',s.name)+
   '<div class="split-fields">'+field('o.w','Ширина',s.w,'number')+field('o.h','Высота',s.h,'number')+'</div>'+field('o.bg','Фон экрана',s.bg,'color')+'</div></aside>'
 }
 function tabs(sc,oi){
  return '<div class="studio-tabs"><button data-act="overview" class="studio-button" title="Перенос и синхронизация слоёв">'+icon('layers')+'Вся сцена</button><nav aria-label="Экраны сцены">'+sc.screens.map((s,i)=>
   '<button data-act="screen '+i+'" class="'+(i===oi?'active':'')+'" title="'+esc(s.name)+'">'+icon('outputs')+'<span>'+esc(s.name)+'</span></button>').join('')+'</nav>'+button('addScreen')+'</div>'
 }
 function status(s){
  return '<div class="bar studio-status"><span id="zoomLevel" title="Масштаб 100% · Ctrl+1"></span><small>'+s.w+' × '+s.h+'</small><span id="transformHint" class="grow"></span><span id="editorEngine"></span></div>'
 }
 function thumb(l){
  if(l.kind==='image'&&assets.get(l.asset))return '<img class="layer-thumb" alt="" src="'+esc(assets.get(l.asset).url)+'">'
  if(l.kind==='rect'&&/^#[a-f\d]{6}$/i.test(l.color))return '<i class="layer-thumb" style="background:'+l.color+'"></i>'
  return '<i class="layer-thumb">'+icon(paths[l.kind]?l.kind:'media')+'</i>'
 }
 function inspector(screen,li,v,connected){
  const l=screen.layers[li]
  const palette='<div class="palette-title">'+icon('layers')+'Слои<em>'+screen.layers.length+'</em><div class="grow"></div><button id="add-source">＋ Источник</button></div><div class="layer-list">'+
    screen.layers.map((item,i)=>'<button data-act="layer '+i+'" class="item'+(i===li?' active':'')+(item.visible?'':' dimmed')+'" title="'+esc(item.name)+'">'+icon(item.visible?'eye':'off')+thumb(item)+'<span>'+(item.editorOnly?'[Э] ':'')+esc(item.name)+'</span>'+(hasAnimation(item)?icon('key'):'')+'</button>').reverse().join('')+
    (!l?'<p>Добавьте медиа, текст или фигуру с панели инструментов.</p>':'')+'</div>'
  if(!l)return palette
  const commands='<div class="layer-actions">'+button('hide','',false,[l.visible?'Скрыть':'Показать',null,l.visible?'eye':'off'])+
   button('up','',li===screen.layers.length-1)+button('down','',li===0)+'<div class="grow"></div>'+button('duplicateLayer')+button('delete')+'</div>'
  const shape=[['x','X'],['y','Y'],['w','Ширина'],['h','Высота'],['opacity','Непрозр., %'],['rotation','Угол, °']]
  const masks=[['none','Прямоугольник'],['round','Скругление'],['ellipse','Эллипс'],['polygon','Контур']]
  return palette+commands+'<div class="palette-title">'+icon('settings')+'Свойства</div><div class="palette-fields">'+
   field('l.name','Имя слоя',l.name)+field('l.editorOnly','Только в редакторе',!!l.editorOnly,'checkbox')+
   controls(l,field)+
   (l.kind==='text'?field('l.text','Текст',l.text)+field('l.fontFamily','Шрифт',l.fontFamily||'Segoe UI')+'<div class="split-fields"><label>Начертание<select data-field="l.fontWeight">'+[100,200,300,400,500,600,700,800,900].map(w=>'<option '+(w===Number(l.fontWeight||800)?'selected':'')+'>'+w+'</option>').join('')+'</select></label>'+field('l.italic','Курсив',l.italic,'checkbox')+'</div>':'')+
   (l.kind==='live'?'<div class="row"><button data-act="reconnect">'+(connected?'Сменить':'Подключить')+'</button>'+(connected?'<button data-act="disconnect">Отключить</button>':'')+'</div><div class="split-fields">'+field('l.border','Рамка, %',l.border||0,'number','min="0" max="35"')+field('l.color','Цвет',l.color,'color')+'</div>'+field('l.mirror','Отразить',!!l.mirror,'checkbox'):'')+
   (!l.asset&&!['live','playlist'].includes(l.kind)?'<div class="split-fields">'+field('l.color','Цвет',l.color,'color')+field('l.dynamic','В сценарии',l.dynamic,'checkbox')+'</div>':'')+
   (['video','playlist','image'].includes(l.kind)?field('l.replaceable','Выбор источника в сценарии',l.replaceable,'checkbox'):'')+(l.kind==='video'?field('l.manualStart','Ждать запуска в эфире',l.manualStart,'checkbox'):'')+(['video','playlist'].includes(l.kind)?field('l.loop','Зациклить',l.loop,'checkbox'):'')+
   '<div class="split-fields">'+shape.map(([key,label])=>field('l.'+key,label,+v[key].toFixed(2),'number','step="any"')).join('')+'</div>'+
   '<label>Маска<select data-field="l.mask">'+masks.map(([key,label])=>'<option value="'+key+'"'+(l.mask===key?' selected':'')+'>'+label+'</option>').join('')+'</select></label></div>'
 }
 return {header,library,tabs,status,toolbox,inspector}
}
