const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,require('node:path').dirname(process.execPath)+'/..']}))
require('./launch.cjs')(async address=>{
 const url=new URL(address),admin=url.searchParams.get('admin')
 const {key}=await fetch(new URL('/info'+url.search,url)).then(r=>r.json())
 const id=randomUUID(),path='/feed/'+id
 const viewer='?key='+encodeURIComponent(key)
 async function request(query,status,options={}){
  const res=await fetch(new URL(path+query,url),options)
  assert.equal(res.status,status,(options.method||'GET')+' feed returned '+res.status)
  return res
 }
 const post=(body,type='image/jpeg')=>({method:'POST',headers:{'Content-Type':type},body})
 await request('',403)
 await request(viewer,204)
 await request(viewer,403,post('blocked'))
 await request(viewer,403,{method:'DELETE'})
 await request(url.search,415,post('invalid','text/plain'))
 await request(url.search,400,post('invalid'))
 await request(url.search,413,post(Buffer.alloc(1048577)))
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  // Use same-origin modules in isolation from the editor and its RAF loop.
  await p.goto(new URL('/feeds.js',url).href)
  await p.evaluate(async({admin,key,id})=>{
   const {createFeeds}=await import('/feeds.js')
   const source=document.createElement('canvas'),ctx=source.getContext('2d')
   source.width=1920;source.height=1080
   ctx.fillStyle='red'
   ctx.fillRect(0,0,source.width,source.height)
   const stream=source.captureStream(25),video=document.createElement('video')
   video.srcObject=stream
   video.muted=true
   ctx.fillRect(0,0,source.width,source.height)
   await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('video timeout')),4000))])
   const sender=createFeeds({admin,key}),viewer=createFeeds({admin:null,key})
   window.test={sender,viewer,stream,video,id}
   for(let i=0;i<100;i++)sender.send(id,video)
  },{admin,key,id})
  await p.waitForFunction(()=>window.test.viewer.receive(window.test.id),null,{timeout:5000})
  assert.deepEqual(await p.evaluate(()=>{
   const {viewer,id}=window.test,img=viewer.receive(id)
   const ctx=document.createElement('canvas').getContext('2d')
   ctx.drawImage(img,0,0)
   const [r,g,b]=ctx.getImageData(0,0,1,1).data
   return [img.naturalWidth,img.naturalHeight,r>240&&g<15&&b<15]
  }),[1280,720,true])
  const first=await request(viewer,200)
  assert.equal(first.headers.get('content-type'),'image/jpeg')
  assert.equal(first.headers.get('cache-control'),'no-store')
  const revision=first.headers.get('x-feed-revision')
  assert.ok(revision)
  const jpeg=Buffer.from(await first.arrayBuffer())
  assert.ok(jpeg.length>100)
  await request(viewer+'&since='+revision,304)
  await p.evaluate(async()=>{
   const {id,sender,video,stream}=window.test
   sender.send(id,video)
   await sender.stop(id)
   stream.getTracks().forEach(t=>t.stop())
  })
  await p.waitForFunction(()=>!window.test.viewer.receive(window.test.id),null,{timeout:1500})
  await request(viewer,204)
  await request(url.search,204,post(jpeg))
  const next=await request(viewer+'&since='+revision,200)
  assert.notEqual(next.headers.get('x-feed-revision'),revision)
  assert.deepEqual(Buffer.from(await next.arrayBuffer()),jpeg)
  await new Promise(resolve=>setTimeout(resolve,2100))
  await request(viewer,204)
  for(const engine of ['webgpu','webgl']){
   await p.evaluate(async engine=>{
    const {initialize}=await import('/compositor.js')
    const view=await initialize(engine)
    if(view.canvas.dataset.engine!==engine)throw Error('wrong engine')
    const s={w:64,h:64,bg:'#112233',layers:[{id:'a',kind:'live',x:0,y:0,w:64,h:64,color:'#ffffff',mask:'none',opacity:100,rotation:0,visible:true,keys:[]}]}
    const frames=new Map()
    const source=document.createElement('canvas'),ctx=source.getContext('2d')
    source.width=64;source.height=64
    const c=document.createElement('canvas'),ctx2=c.getContext('2d',{willReadFrequently:true})
    function check(m,expected){
     if(m)frames.set('a',m)
     else frames.clear()
     view.draw(s,64,64,[1,1,1],1,frames)
     ctx2.drawImage(view.canvas,0,0)
     const rgb=ctx2.getImageData(4,4,1,1).data
     if(expected.some((v,i)=>Math.abs(rgb[i]-v)>5))throw Error(JSON.stringify({expected,actual:[...rgb],engine}))
    }
    check(null,[17,34,51])
    for(const kind of ['live','playlist']){
     s.layers[0].kind=kind
     view.invalidate()
     ctx.fillStyle='red'
     ctx.fillRect(0,0,64,64)
     check(source,[255,0,0])
     ctx.clearRect(0,0,64,64)
     check(source,[17,34,51])
     ctx.fillStyle='blue'
     ctx.fillRect(0,0,64,64)
     const img=new Image()
     img.src=source.toDataURL()
     await img.decode()
     check(img,[0,0,255])
     const video=document.createElement('video')
     video.srcObject=source.captureStream(25)
     video.muted=true
     ctx.fillRect(0,0,64,64)
     await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error("video timeout "+engine)),3000))])
     check(video,[0,0,255])
     video.srcObject.getTracks().forEach(t=>t.stop())
     check(null,[17,34,51])
    }
   },engine)
   console.log('OK '+engine+' live and playlist source changes, transparency and disconnect')
  }
  assert.deepEqual(errors,[])
  console.log('OK capture permissions, frame limits, JPEG scaling, polling, stop, revision and expiry')
 }finally{await browser.close()}
})
