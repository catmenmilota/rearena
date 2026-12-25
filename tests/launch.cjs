const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const path=require('node:path')

// The installed app and the release build expose the same headless server.
// Port zero avoids sharing a session with an operator or another test run.
module.exports=async function withServer(run){
 const executable=path.resolve(process.env.REARENA_EXE||path.join(__dirname,'../native/target/release/rearena.exe'))
 const child=spawn(executable,['--serve','--port','0'],{
  windowsHide:true,stdio:['pipe','pipe','inherit']
 })
 const output=createInterface({input:child.stdout,crlfDelay:Infinity})
 const closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})))
 let startupTimer
 try{
  const ready=new Promise((resolve,reject)=>{
   child.once('error',reject)
   child.stdin.on('error',reject)
   output.once('line',line=>resolve(line.trim()))
   closed.then(({code,signal})=>reject(Error('ReArena closed before announcing its URL: '+(signal||code))))
   startupTimer=setTimeout(()=>reject(Error('ReArena did not announce its URL within 30 s')),30000)
  })
  const address=new URL(await ready)
  clearTimeout(startupTimer)
  if(address.protocol!=='http:'||!['127.0.0.1','localhost'].includes(address.hostname)||
     !address.port||!address.searchParams.get('admin'))throw Error('Invalid ReArena test address')
  await run(address.href)
 }catch(error){
  console.error(error)
  process.exitCode=1
 }finally{
  clearTimeout(startupTimer)
  child.stdin.end()
  const timer=setTimeout(()=>child.kill(),5000)
  const {code,signal}=await closed
  clearTimeout(timer)
  output.close()
  if(code!==0){
   console.error('ReArena server exited abnormally:',signal||code)
   process.exitCode=1
  }
 }
}
