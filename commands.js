// The menu itself is built and tracked by Win32. Only a command identifier
// crosses the IPC boundary. The operator's existing actions own undo and focus.
export function bindCommands({read,action,hitStage,seek,toast}){
 if(!window.rearena?.operator)return
 const send=(type,fields={})=>window.ipc.postMessage(JSON.stringify({type,...fields}))
 let input,prop
 document.addEventListener('contextmenu',e=>{
  e.preventDefault()
  const node=e.target
  input=node.closest('input:not([type=checkbox]):not([type=range]),textarea')
  prop=null
  if(input){
   input.focus()
   send('context',{target:'text',selected:input.selectionStart!==input.selectionEnd})
   return
  }
  if(document.querySelector('dialog[open]'))return
  const {mode,project,screen}=read()
  let target=mode==='home'?'project':mode==='show'?'show':'canvas',selected=false
  if(mode==='edit'){
   const lane=node.closest('[data-layer]'),button=node.closest('[data-act]')?.dataset.act||''
   if(node.closest('.timeline')){
    target='timeline'
    const marker=node.closest('[data-time],[data-curve-time]')
    prop=node.closest('[data-prop]')?.dataset.prop
    if(marker)target='keys'
    if(lane)seek(+lane.dataset.layer,marker?Number(marker.dataset.time??marker.dataset.curveTime):null)
   }else if(button.startsWith('scene ')){
    action(button);target='scene'
   }else if(node.closest('.studio-tabs')){
    if(button.startsWith('screen '))action(button)
    target='screen'
   }else if(button.startsWith('layer ')){
    action(button);target='layer'
   }else if(node.closest('.stage')){
    const hit=hitStage(e)
    if(hit?.index!=null){seek(hit.index,null);target='layer'}
   }else if(node.closest('.studio-inspector'))target='layer'
   selected=target==='scene'?project.scenes.length>1:target==='screen'?read().scene.screens.length>1:!!read().layer
  }
  send('context',{target,selected})
 },true)
 window.rearenaCommand=async cmd=>{
  try{
   if(cmd==='help')return send('help')
   const textCommands={copyText:'copy',cutText:'cut',selectText:'selectAll',undoText:'undo',pasteText:'paste'}
   if(textCommands[cmd]){
    if(!input?.isConnected)return
    input.focus()
    if(cmd==='pasteText')document.execCommand('insertText',false,await navigator.clipboard.readText())
    else document.execCommand(textCommands[cmd])
    return
   }
   const {mode,layer,scene,project}=read()
   if(document.querySelector('dialog[open]'))return
   if(['new','open','demo','home'].includes(cmd))return await action(cmd)
   if(!project)return
   if(['save','outputs','show','edit'].includes(cmd))return await action(cmd)
   if(mode==='show'&&['go','black','next','prev'].includes(cmd))return await action(cmd)
   if(mode!=='edit')return
   if((cmd==='delScreen'&&scene.screens.length<=1)||(cmd==='delScene'&&project.scenes.length<=1))return
   if(!layer&&['duplicateLayer','hide','up','down','delete','key','unkey'].includes(cmd))return
   if(prop&&['key','unkey'].includes(cmd)){
    const row=document.querySelector('.tl-property[data-prop="'+prop+'"][data-layer="'+read().index+'"]')
    const point=row?.querySelector('[data-tl=point]')
    if(point){if(point.classList.contains('has-key')===(cmd==='unkey'))point.click();return}
   }
   await action(cmd)
  }catch(err){toast(err.message)}
 }
}
