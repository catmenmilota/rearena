// Isolated receiver, serving only locally built viewer assets. No camera or
// physical monitor is required. The red strip is hidden by a 20 pixel bezel.
const path=require('node:path')
const assert=require('node:assert/strict')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))
async function check(){
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
  const page=await browser.newPage({viewport:{width:640,height:360}})
  page.setDefaultTimeout(7500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('http://127.0.0.1:41239/**',route=>{
   const url=new URL(route.request().url()),file=url.pathname==='/'?'viewer.html':url.pathname.slice(1)
   if(file==='time')return route.fulfill({body:String(Date.now())})
   if(!/^(?:gpu\/)?[a-z0-9_-]+\.(?:html|js|wasm)$/.test(file))return route.fulfill({status:404})
   return route.fulfill({path:path.join(__dirname,'..',file)})
  })
  await page.addInitScript(()=>{
   window.EventSource=class{
    constructor(){
     const rect=(x,w,color)=>({id:color,kind:'rect',x,y:0,w,h:360,rotation:0,opacity:100,color,mask:'none',keys:[],visible:true})
     const screen={w:1300,h:360,bg:'#000000',layers:[rect(0,640,'#00ff00'),rect(640,20,'#ff0000'),rect(660,640,'#0000ff')]}
     const now=Date.now(),live={screens:[screen],duration:60,start:now}
     setTimeout(()=>this.onmessage({data:JSON.stringify({live,now})}),25)
    }
    close(){}
   }
  })
  for(const [engine,mode] of [['canvas','grid'],['webgpu','clock'],['webgl','grid']]){
   await page.goto('http://127.0.0.1:41239/?key=test&out=0&tile=2,1,2&bezel=20,0&engine='+engine+'&calibration='+mode)
   await page.waitForFunction(engine=>{
    const c=document.querySelector('#live')
    return c.dataset.play==='local'&&c.width===640&&c.dataset.engine===engine&&document.querySelector('#calibration')?.width===640
   },engine)
   await page.keyboard.press('Space')
   assert.equal(await page.locator('#calibration').count(),0)
   const png=(await page.screenshot()).toString('base64')
   const samples=await page.evaluate(async png=>{
    const image=new Image()
    image.src='data:image/png;base64,'+png
    await image.decode()
    const g=document.createElement('canvas').getContext('2d')
    return [1,300,638].map(x=>{
     g.drawImage(image,x,180,1,1,0,0,1,1)
     return Array.from(g.getImageData(0,0,1,1).data)
    })
   },png)
   for(const [r,g,b] of samples)assert.ok(r<5&&g<5&&b>250,JSON.stringify(samples))
   console.log('OK receiver calibration, return to program, bezel crop',engine)
  }
  assert.deepEqual(errors,[])
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1})
