;(()=>{
 const post=(type,fields={})=>window.ipc.postMessage(JSON.stringify({type,...fields}))
 const wait=async selector=>{
  for(let n=0;n<150;n++){
   const node=document.querySelector(selector)
   if(node)return node
   await new Promise(resolve=>setTimeout(resolve,80))
  }
  throw Error('Timeout '+selector)
 }
 const click=async name=>(await wait('[data-act="'+name+'"]')).click()
 window.addEventListener('error',e=>post('failure',{reason:e.message}))
 window.addEventListener('unhandledrejection',e=>post('failure',{reason:String(e.reason)}))
 window.addEventListener('DOMContentLoaded',async()=>{
  try{
   if(window.rearena.operator){
    if(!window.rearena.initial)await click('demo')
    const editor=await wait('#edit[data-engine^="web"]')
    const x=document.querySelector('[data-field="l.x"]')
    if(x){
     const initial=Number(x.value)
     x.focus()
     for(let k=0;k<80;k++){x.value=initial+(k%2);x.dispatchEvent(new Event('input',{bubbles:true}))}
     x.value=initial;x.dispatchEvent(new Event('input',{bubbles:true}));x.blur()
    }
    post('editor-ok',{engine:editor.dataset.engine})
    await click('save')
    await wait('#toast:not([hidden])')
    const file=await fetch('/project-open'+location.search)
    const saved=await file.blob()
    if(!file.ok||saved.size<100)throw Error('Project write failed')
    await click('home')
    const transfer=new DataTransfer()
    transfer.items.add(new File([saved],'demo.arena'))
    const input=document.querySelector('#open')
    input.files=transfer.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
    await wait('#edit[data-engine^="web"]')
    await click('show')
    await click('go')
    await click('outputs')
    await wait('.display-map button')
    ;(await wait('.display-route button:last-child')).click()
    await wait('.display-window')
   }else{
    const c=await wait('#live[data-play="local"][data-engine^="web"]')
    if(c.width!==1920)throw Error('Incorrect output size')
    post('viewer-ok',{engine:c.dataset.engine})
   }
  }catch(e){post('failure',{reason:String(e)})}
 })
})()
