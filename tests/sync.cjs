const assert=require('node:assert/strict')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,require('path').dirname(process.execPath)+'/..']}))
require('./launch.cjs')(async url=>{
 const api=async(path,data)=>{
  const res=await fetch(new URL(path+new URL(url).search,url),data?{method:'POST',body:JSON.stringify(data)}:{})
  assert.equal(res.status,200)
  return res
 }
 const {key}=await (await api('/info')).json()
 const clock=async()=>Number(await (await api('/time')).text())
 const browser=await chromium.launch({channel:'chrome',headless:true})
 const errors=[]
 try{
  const open=async jump=>{
   const page=await browser.newPage()
   page.setDefaultTimeout(5000)
   page.on('pageerror',e=>errors.push(e.message))
   const reports=[]
   page.on('request',req=>{
    const u=new URL(req.url())
    if(u.pathname==='/report')reports.push(Object.fromEntries(u.searchParams))
   })
   await page.addInitScript(jump=>{
    const wall=Date.now
    Date.now=()=>wall()+jump
    window.samples=[]
    function observe(){
     requestAnimationFrame(observe)
     const canvas=document.querySelector('#live')
     if(!canvas?.dataset.engine)return
     const rgb=canvas.getContext('2d').getImageData(1,1,1,1).data.slice(0,3).join(',')
     if(window.samples.at(-1)?.rgb!==rgb)window.samples.push({rgb,at:performance.timeOrigin+performance.now()})
    }
    requestAnimationFrame(observe)
   },jump)
   const ready=page.waitForRequest(r=>r.url().includes('/report?')&&/skew=\d+/.test(r.url()))
   await page.goto(new URL('/?key='+key+'&out=0&engine=canvas',url).href)
   await ready
   return {page,reports}
  }
  const receivers=await Promise.all([open(-30000),open(45000)])
  const transition=async(rgb,scene,exit=false)=>{
   await Promise.all(receivers.map(({page})=>page.evaluate(()=>{window.samples=[]})))
   const activateAt=await clock()+650
   const command=exit?{activateAt:activateAt-400,exitAt:activateAt}:{activateAt}
   await api('/publish',{duration:30,start:activateAt-2500,...command,...scene})
   const times=await Promise.all(receivers.map(async({page})=>{
    await page.waitForFunction(rgb=>window.samples.some(s=>s.rgb===rgb),rgb)
    return page.evaluate(rgb=>window.samples.find(s=>s.rgb===rgb).at,rgb)
   }))
   const spread=Math.max(...times)-Math.min(...times)
   console.log(rgb,'spread',spread.toFixed(1),'ms, target errors',times.map(t=>Math.round(t-activateAt)))
   assert.ok(spread<=100,'receiver spread exceeds 100 ms')
   assert.ok(times.every(t=>t>=activateAt-15&&t<=activateAt+100),'early or late activation')
   return activateAt
  }
  const scene=bg=>({screens:[{w:160,h:90,bg,layers:[]}]})
  // The receiver must already be 2.5 seconds into this clip on its first frame.
  const animated=scene('#00f')
  animated.phases={enabled:true,entry:2,idleLoop:true,exit:10}
  animated.screens[0].layers.push({kind:'rect',visible:true,color:'#f00',x:0,y:0,w:160,h:90,
   rotation:0,opacity:100,tracks:{opacity:[{t:0,v:0,mode:'hold'},{t:2,v:100,mode:'hold'},{t:20,v:0}]}})
  const target=await transition('255,0,0',animated)
  await new Promise(resolve=>setTimeout(resolve,1350))
  for(const {reports} of receivers){
   const active=reports.filter(r=>+r.activation===target)
   assert.ok(active.length>=2,'receiver must report continuously')
   assert.ok(active.every(r=>+r.late<=100&&+r.skew<=100&&Number.isFinite(+r.rtt)))
  }
  const joined=await open(120000)
  await joined.page.waitForFunction(()=>window.samples.at(-1)?.rgb==='255,0,0')
  receivers.push(joined)
  await transition('0,0,255',animated,true)
  await transition('0,0,0',{black:true,screens:[]})
  // A real, silent VP8 clip checks the operator transport independently
  // of the scene clock. Use broad channel thresholds for YUV conversion.
  const asset=require('node:crypto').randomUUID()
  const frames=await joined.page.evaluate(()=>{
   const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
   canvas.width=160;canvas.height=90
   return ['red','blue'].map(color=>{
    g.fillStyle=color;g.fillRect(0,0,160,90)
    return canvas.toDataURL('image/webp',.94).split(',')[1]
   })
  })
  // Wrap independent VP8 keyframes in a seekable 1.2 s WebM container.
  const hex=s=>Buffer.from(s,'hex')
  const tag=(id,...parts)=>{
   const data=Buffer.concat(parts)
   return Buffer.concat([hex(id),Buffer.from([64+(data.length>>8),data.length&255]),data])
  }
  const blocks=frames.map((s,i)=>{
   const b=Buffer.from(s,'base64'),p=b.indexOf('VP8 ')
   assert.ok(p>=12)
   return tag('a3',hex(i?'81025880':'81000080'),b.subarray(p+8,p+8+b.readUInt32LE(p+4)))
  })
  const duration=Buffer.alloc(8);duration.writeDoubleBE(1200)
  const clip=Buffer.concat([
   tag('1a45dfa3',hex('4286810142f7810142f2810442f381084282847765626d4287810242858102')),
   tag('18538067',
    tag('1549a966',hex('2ad7b1830f4240'),tag('4489',duration),hex('4d80814157418141')),
    tag('1654ae6b',tag('ae',hex('d7810173c581018381018685565f565038'),tag('e0',hex('b081a0ba815a')))),
    tag('1f43b675',hex('e78100'),...blocks))
  ])
  const upload=await fetch(new URL('/'+asset+new URL(url).search,url),
   {method:'POST',headers:{'Content-Type':'video/webm'},body:Buffer.from(clip)})
  assert.equal(upload.status,200)
  const video=scene('#000')
  video.duration=30
  video.start=await clock()-3000
  const layer={id:'video1',asset,kind:'video',x:0,y:0,w:160,h:90,visible:true,
   rotation:0,opacity:100,loop:false,manualStart:true}
  video.screens[0].layers.push(layer)
  const control=async transport=>{
   video.activateAt=await clock()+300
   if(transport)layer.transport={at:video.activateAt,...transport}
   await api('/publish',video)
  }
  const channel=async index=>Promise.all(receivers.map(({page})=>page.waitForFunction(
   index=>Number(window.samples.at(-1)?.rgb.split(',')[index])>220,index)))
  await control()
  await channel(0)
  await new Promise(resolve=>setTimeout(resolve,650))
  await channel(0)
  await control({playing:true,pos:0})
  await channel(2)
  await control({playing:false,pos:0})
  await channel(0)
  assert.deepEqual(errors,[])
 }finally{await browser.close()}
})

