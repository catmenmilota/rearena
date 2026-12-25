const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

require('./launch.cjs')(async address=>{
 const base=new URL(address)
 const admin=base.search
 async function request(route,query,status,options={}){
  const res=await fetch(new URL(route+query,base),{signal:AbortSignal.timeout(10000),...options})
  assert.equal(res.status,status,(options.method||'GET')+' '+route+' returned HTTP '+res.status)
  return res
 }
 const bytes=async res=>Buffer.from(await res.arrayBuffer())
 const post=(body,type='application/json')=>({method:'POST',headers:{'Content-Type':type},body})
 const info=await (await request('/info',admin,200)).json()
 assert.equal(info.lan,false)
 assert.ok(info.key&&info.key!==base.searchParams.get('admin'))
 const viewer='?key='+encodeURIComponent(info.key)
 for(const [route,options] of [
  ['/info'],['/project-open'],['/project-save',post('')],['/publish',post('null')],
  ['/preload',post('null')],['/frame',post('','image/jpeg')]
 ]){
  await request(route,viewer,403,options)
  await request(route,'',403,options)
 }
 for(const [route,mime] of [
  ['/','text/html'],['/remote','text/html'],
  ...['viewer','animation','feeds','chroma','compositor'].map(n=>['/'+n+'.js','text/javascript']),
  ['/gpu/rearena.js','text/javascript'],['/gpu/rearena_bg.wasm','application/wasm']
 ]){
  const res=await request(route,'',200)
  assert.equal(res.headers.get('content-type')?.split(';')[0],mime,route)
  assert.equal(res.headers.get('x-content-type-options'),'nosniff')
  const body=await bytes(res)
  assert.ok(body.length>0,route)
  if(mime==='application/wasm')assert.ok(WebAssembly.validate(body),'Invalid embedded Wasm module')
 }
 for(const path of ['/desktop.js','/receiver.html','/project-open'])await request(path,admin,404)
 await request('/app.js','',200)
 await request('/locales.json',admin,200)
 await request('/project-save',admin,403,post(''))
 await request('/remote/state','',403)
 const id='/'+randomUUID()
 const type='video/webm'
 // Non-repeating test data across the buffered upload and download boundaries.
 const media=Buffer.alloc(270007)
 for(let i=0;i<media.length;i++)media[i]=(i*13+(i>>8)*7+(i>>16))&255
 await request(id,viewer,403,post('blocked',type))
 await request(id,admin,415,post('invalid','application/octet-stream'))
 await request(id,admin,400,post('',type))
 await request(id,viewer,404)
 await request(id,admin,200,post(media,type))
 await request(id,admin,409,post('replacement',type))
 await request(id,'',403)
 const head=await request(id,viewer,200,{method:'HEAD'})
 assert.equal(head.headers.get('content-length'),String(media.length))
 assert.equal(head.headers.get('accept-ranges'),'bytes')
 assert.equal(head.headers.get('content-type'),type)
 assert.equal((await bytes(head)).length,0)
 assert.deepEqual(await bytes(await request(id,viewer,200)),media)
 for(const [range,start,end] of [
  ['0-0',0,0],['0-47',0,47],['131063-131078',131063,131078],
  ['262143-',262143,270006],['-23',269984,270006],['270006-999999',270006,270006]
 ]){
  const res=await request(id,viewer,206,{headers:{Range:'bytes='+range}})
  assert.equal(res.headers.get('content-range'),'bytes '+start+'-'+end+'/'+media.length)
  assert.equal(res.headers.get('content-length'),String(end-start+1))
  assert.deepEqual(await bytes(res),media.subarray(start,end+1))
 }
 for(const range of ['270007-','14-2','-0']){
  const res=await request(id,viewer,416,{headers:{Range:'bytes='+range}})
  assert.equal(res.headers.get('content-range'),'bytes */'+media.length)
 }
 console.log('OK native HTTP permissions, embedded assets, immutable media and byte ranges')
})
