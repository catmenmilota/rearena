// Exercise freshly built wasm without a native rebuild. The static route also
// prevents timing jitter from the live timeline when checking hold boundaries.
const path=require('node:path')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true})
 try{
 const p=await b.newPage()
 await p.route('http://localhost/**',route=>{
 const file=new URL(route.request().url()).pathname.slice(1)
 if(['compositor.js','animation.js','gpu/rearena.js','gpu/rearena_bg.wasm'].includes(file))return route.fulfill({path:path.join(__dirname,'..',file),contentType:file.endsWith('wasm')?'application/wasm':'text/javascript'})
 return route.fulfill({body:'<!doctype html>',contentType:'text/html'})
 })
 await p.goto('http://localhost/')
 for(const engine of ['webgpu','webgl']){
 const result=await p.evaluate(async engine=>{
 const {initialize}=await import('./compositor.js'),{at}=await import('./animation.js')
 const view=await initialize(engine)
 if(view.canvas.dataset.engine!==engine)throw Error('wrong engine')
 const l={x:1,y:5,w:27,h:18,visible:true,opacity:100,rotation:0,color:'#ffffff',mask:'none',keys:[],kind:'rect',tracks:{
   x:[{t:0,v:30,mode:'bezier',out:[.05,.9]},{t:2,v:340,in:[.4,1.3]}],
   y:[{t:.1,v:60,mode:'hold'},{t:1.6,v:18}],
   w:[{t:0,v:18,mode:'hold'},{t:1,v:100}],
   opacity:[{t:.5,v:55},{t:1.2,v:98}],
   rotation:[{t:.8,v:0}]
 }}
 const s={w:500,h:100,bg:'#000000',layers:[l]}
 const c=document.createElement('canvas'),ctx=c.getContext('2d',{willReadFrequently:true})
 c.width=500;c.height=100
 function check(t,changed){
  view.draw(s,500,100,[1,1,1],t,new Map(),null,changed)
  ctx.drawImage(view.canvas,0,0)
  const v=at(l,t)
  const row=ctx.getImageData(0,v.y+1,500,1).data
  let start=0,end=499
  while(start<500&&row[start*4]<10)start++
  while(end>start&&row[end*4]<10)end--
  if(Math.abs(start-v.x)>1||Math.abs(end-start+1-v.w)>1||Math.abs(row[(start+3)*4]-v.opacity*2.55)>3)throw Error(JSON.stringify({engine,t,start,end,v,actual:row[(start+3)*4]}))
 }
 for(const t of [0,.15,.25,.5,.75,.99,1,1.25,1.6,1.8,2,2.1])check(t)
 l.tracks.x[0].out=[.3,-.05]
 check(.5,l)
 delete l.tracks
 const base={x:12,y:l.y,w:l.w,h:l.h,opacity:100,rotation:0}
 l.keys=[{...base,t:0},{...base,t:2,x:332}]
 check(.6,l)
 return 'OK '+engine
 },engine)
 console.log(result+' animation, key boundaries, layer updates, legacy keys')
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
