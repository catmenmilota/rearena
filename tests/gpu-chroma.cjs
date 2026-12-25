const path=require('node:path')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))

;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true})
 try{
  const p=await b.newPage()
  await p.route('http://localhost/**',route=>{
   const file=new URL(route.request().url()).pathname.slice(1)
   if(['compositor.js','chroma.js','animation.js','gpu/rearena.js','gpu/rearena_bg.wasm'].includes(file))
    return route.fulfill({path:path.join(__dirname,'..',file),contentType:file.endsWith('wasm')?'application/wasm':'text/javascript'})
   return route.fulfill({body:'<!doctype html>',contentType:'text/html'})
  })
  await p.goto('http://localhost/')
  for(const engine of ['webgpu','webgl']){
   await p.evaluate(async engine=>{
    const {keyed}=await import('./chroma.js')
    const {initialize}=await import('./compositor.js')
    const view=await initialize(engine)
    if(view.canvas.dataset.engine!==engine)throw Error('Unexpected fallback from '+engine)
    const l={kind:'image',id:'a',asset:'a',x:0,y:0,w:64,h:64,visible:true,opacity:100,rotation:0,mask:'none',color:'#ffffff',keys:[],chroma:true}
    const scene={w:64,h:64,bg:'#0000ff',layers:[l]}
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=64
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    function check(m,expected,label,tolerance=3){
     view.draw(scene,64,64,[1,1,1],1,new Map([[l.id,m]]),null,l)
     ctx.clearRect(0,0,64,64)
     ctx.drawImage(view.canvas,0,0)
     const rgb=ctx.getImageData(32,32,1,1).data
     if(expected.some((v,i)=>Math.abs(rgb[i]-v)>tolerance))
      throw Error(JSON.stringify({label,expected,actual:[...rgb],engine}))
     ctx.fillStyle=scene.bg
     ctx.fillRect(0,0,64,64)
     ctx.drawImage(keyed(l,m),0,0)
     const fallback=ctx.getImageData(32,32,1,1).data
     if(expected.some((v,i)=>Math.abs(rgb[i]-fallback[i])>tolerance))
      throw Error(JSON.stringify({label,fallback:[...fallback],actual:[...rgb],engine}))
    }
    const source=document.createElement('canvas'),g=source.getContext('2d')
    source.width=source.height=64
    const fill=color=>{g.clearRect(0,0,64,64);g.fillStyle=color;g.fillRect(0,0,64,64)}
    fill('lime')
    const img=new Image()
    img.src=source.toDataURL()
    await img.decode()
    check(img,[0,0,255],'default green key')
    l.chroma=false
    check(img,[0,255,0],'disabled')
    l.chroma=true;l.keyColor='#ff0000'
    check(img,[0,255,0],'changed key')
    l.kind='live';view.invalidate()
    fill('rgba(255,0,0,.5)')
    check(source,[0,0,255],'translucent red keyed completely')
    fill('rgba(0,255,0,.5)')
    check(source,[0,128,127],'translucent non-key retained')
    l.kind='playlist';view.invalidate()
    l.keyColor='#00ff00';l.tolerance=0;l.softness=0;l.spill=100
    fill('rgb(60,180,60)')
    check(source,[100,100,100],'full spill reduction')
    l.spill=0
    check(source,[60,180,60],'spill disabled')
    l.softness=100
    fill('rgb(0,34,0)')
    check(source,[0,17,128],'half matte')
    l.softness=0
    fill('lime')
    check(source,[0,0,255],'zero tolerance exact match')
    const video=document.createElement('video')
    video.muted=true
    video.srcObject=source.captureStream(25)
    fill('red')
    await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('video timeout')),4000))])
    l.kind='video';view.invalidate()
    check(video,[255,0,0],'video unchanged',8)
    l.keyColor='#ff0000';l.tolerance=20
    check(video,[0,0,255],'video keyed')
    video.srcObject.getTracks().forEach(t=>t.stop())
   },engine)
   console.log('OK',engine,'chroma key, softness, spill, premultiplication and Canvas parity')
  }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
