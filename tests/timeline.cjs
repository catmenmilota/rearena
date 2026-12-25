const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))
async function run(){
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
  const page=await browser.newPage()
  page.setDefaultTimeout(4000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('http://timeline.test/**',route=>{
   const file=new URL(route.request().url()).pathname.slice(1)
   if(!file)return route.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/timeline.css"><style>*{box-sizing:border-box}main{height:700px}.timeline{height:440px}</style><main></main>'})
   if(!['timeline.css','timeline.js','animation.js'].includes(file))return route.abort()
   return route.fulfill({body:fs.readFileSync(path.join(__dirname,'..',file)),contentType:file.endsWith('css')?'text/css':'application/javascript'})
  })
  await page.goto('http://timeline.test/')
  await page.evaluate(async()=>{
   const {createTimeline}=await import('/timeline.js'),{at}=await import('/animation.js')
   const layers=[0,1].map(id=>({id:String(id),name:'Test',kind:'rect',visible:true,x:10,y:15,w:40,h:60,rotation:0,opacity:100,tracks:{x:[{t:1,v:10},{t:3,v:20}]}}))
   const s=window.state={scene:{duration:10},screen:{layers},time:0,selected:1,duration:10,playing:false,count:0}
   const timeline=createTimeline({read:()=>s,at,begin:()=>({}),commit:()=>s.count++,invalidate(){},fit(){},
    seek(t,i,end){s.time=t;s.selected=i;if(end)timeline.render();else timeline.tick()}})
   document.querySelector('main').innerHTML=timeline.markup()
   timeline.render()
  })
  const drag=async(selector,dx)=>{
   const {x,y,width,height}=await page.locator(selector).first().boundingBox()
   const a=x+width/2,b=y+height/2
   await page.mouse.move(a,b);await page.mouse.down()
   await page.mouse.move(a+dx,b,{steps:6});await page.mouse.up()
  }
  await page.locator('[data-phase=enabled]').check()
  await page.locator('[data-phase=entry]').fill('2')
  await page.locator('[data-phase=entry]').press('Enter')
  assert.equal(await page.evaluate(()=>state.scene.phases.entry),2)
  const key=i=>'.tl-key[data-layer="'+i+'"][data-time="1"]'
  await page.locator(key(0)).click()
  await page.locator(key(1)).click({modifiers:['Control']})
  assert.equal(await page.locator('.tl-key.tl-picked').count(),2)
  await drag(key(1),50)
  const times=await page.evaluate(()=>state.screen.layers.map(l=>l.tracks.x[0].t))
  assert.ok(times[0]>1&&times[0]===times[1])
  await page.locator('.tl-batch').selectOption('bezier')
  assert.ok(await page.evaluate(()=>state.screen.layers.every(l=>l.tracks.x[0].mode==='bezier')))
  await page.keyboard.press('Delete')
  assert.ok(await page.evaluate(()=>state.screen.layers.every(l=>l.tracks.x.length===1)))
  await page.locator('[data-tl=toggle]').first().click()
  await drag('input[data-value=x]',25)
  await drag('input[data-value=x]',25)
  assert.equal(await page.evaluate(()=>state.screen.layers[1].tracks.x[0].v),70)
  await drag('#seek',100)
  assert.ok(await page.evaluate(()=>state.time>5))
  await drag('#tl-zoom',20)
  assert.ok(await page.evaluate(()=>+document.querySelector('#tl-zoom').value>0))
  assert.deepEqual(errors,[])
  console.log('Timeline phases, multi-layer drag, interpolation, delete, scrubbing and zoom passed')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
