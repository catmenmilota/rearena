// Capture is controlled by the operator. This module never requests devices,
// schedules a capture loop, or persists frames. Each RAF call can start at most
// one encode/upload or fetch/decode per source, dropping work under pressure.
const period=1000/25,ttl=2000
const valid=id=>typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
const timeout=()=>AbortSignal.timeout(ttl)
export function createFeeds({admin,key}){
 const senders=new Map(),receivers=new Map(),stopping=new Map()
 const writer=id=>'/feed/'+id+'?admin='+encodeURIComponent(admin)
 let cleanup
 function expire(){
  const now=performance.now()
  for(const map of [senders,receivers]){
   for(const [id,state] of map)if(now-state.used>=ttl&&!state.busy)map.delete(id)
  }
  cleanup=senders.size||receivers.size?setTimeout(expire,ttl):null
 }
 function acquire(map,id){
  let state=map.get(id)
  if(!state){
   state={next:0}
   map.set(id,state)
   cleanup??=setTimeout(expire,ttl)
  }
  state.used=performance.now()
  return state
 }
 async function push(id,state,video){
  try{
   const w=video.videoWidth,h=video.videoHeight,k=Math.min(1,1280/w,720/h)
   const canvas=state.canvas??=document.createElement('canvas')
   const width=Math.max(1,Math.round(w*k)),height=Math.max(1,Math.round(h*k))
   if(canvas.width!==width)canvas.width=width
   if(canvas.height!==height)canvas.height=height
   canvas.getContext('2d',{alpha:false}).drawImage(video,0,0,width,height)
   const body=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78))
   if(!body||senders.get(id)!==state||performance.now()-state.started>=ttl)return
   state.posting=fetch(writer(id),{method:'POST',body,signal:timeout()})
   const response=await state.posting
   if(!response.ok)state.next=performance.now()+500
  }catch{state.next=performance.now()+500}
  finally{state.busy=false;state.posting=null}
 }
 function send(id,video){
  if(!admin||!valid(id)||stopping.has(id)||!video||video.readyState<2||!video.videoWidth||!video.videoHeight||video.ended)return
  const state=acquire(senders,id)
  if(state.busy||state.used<state.next)return
  state.busy=true
  state.started=state.used
  state.next=state.used+period
  void push(id,state,video)
 }
 async function pull(id,state,started){
  try{
   const since=state.revision?'&since='+encodeURIComponent(state.revision):''
   const response=await fetch('/feed/'+id+'?key='+encodeURIComponent(key)+since,{cache:'no-store',signal:timeout()})
   if(response.status===304)return
   if(response.status===204){
    state.image=state.revision=null
    return
   }
   if(!response.ok){state.next=performance.now()+500;return}
   const url=URL.createObjectURL(await response.blob())
   try{
    const img=new Image()
    img.src=url
    await img.decode()
    if(performance.now()-started>=ttl)return
    state.image=img
    state.revision=response.headers.get('x-feed-revision')
    state.received=started
   }finally{URL.revokeObjectURL(url)}
  }catch{state.next=performance.now()+250}
  finally{state.busy=false}
 }
 function receive(id){
  if(!key||!valid(id))return
  const state=acquire(receivers,id)
  if(state.image&&state.used-state.received>=ttl)state.image=state.revision=null
  if(!state.busy&&state.used>=state.next){
   state.busy=true
   state.next=state.used+period
   void pull(id,state,state.used)
  }
  return state.image||undefined
 }
 function stop(id){
  if(!valid(id))return
  receivers.delete(id)
  if(!admin||stopping.has(id))return stopping.get(id)
  const pending=senders.get(id)?.posting
  senders.delete(id)
  // A late toBlob callback cannot publish after this point. Let an in-flight
  // POST settle before deletion, and delay a new source reusing this id.
  const done=Promise.resolve(pending).catch(()=>{}).then(()=>
   fetch(writer(id),{method:'DELETE',signal:timeout(),keepalive:true})
  ).catch(()=>{}).finally(()=>stopping.delete(id))
  stopping.set(id,done)
  return done
 }
 return {send,receive,stop}
}
