const assert=require('node:assert/strict')
const path=require('node:path')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))
require('./launch.cjs')(async url=>{
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
 const errors=[]
 const page=await browser.newPage({viewport:{width:1600,height:950}})
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.on('response',r=>{if(r.status()>=400)console.log(new URL(r.url()).pathname,r.status())})
 page.setDefaultTimeout(7500)
 const act=a=>page.locator('[data-act="'+a+'"]:visible').first().click()
 const shots=!!process.env.SHOTS
 const save=async(lang,view)=>{
 if(!shots)return
 const dir=lang==='ru'?'docs':'site/screens/'+lang
 await page.waitForTimeout(300)
 await page.screenshot({path:dir+'/'+view+'.png'})
 }
 for(const lang of (shots?['ru','en','fr','es','ar','zh']:['ru'])){
 await page.goto(url+'&lang='+lang)
 await page.locator('.democard').waitFor()
 if(lang==='ru')await save(lang,'home')
 await act('demo')
 await page.locator('#edit').waitFor()
 await page.waitForTimeout(450)
 const field=page.locator('.studio-inspector input[type=number][data-field="l.x"]').first()
 await field.waitFor()
 const box=await field.boundingBox(),x=box.x+10,y=box.y+10
 await page.mouse.move(x,y);await page.mouse.down()
 await page.mouse.move(x+55,y,{steps:30});await page.mouse.move(x,y,{steps:30});await page.mouse.up()
 await page.locator('#seek').evaluate(r=>{r.value=2;r.dispatchEvent(new Event('input',{bubbles:true}))})
 await save(lang,'editor')
 if(lang==='ru'){
 await act('sources');await save(lang,'sources');await page.keyboard.press('Escape')
 }
 await act('addScreen')
 await act('overview')
 await save(lang,'scene')
 await page.keyboard.press('Escape')
 await act('show')
 await act('go')
 await page.waitForTimeout(1550)
 await save(lang,'show')
 assert.equal(await page.locator('#live').count(),1)
 await page.evaluate(()=>window.onbeforeunload=null)
 console.log(lang,'OK')
 }
 assert.deepEqual(errors,[])
 }finally{await browser.close()}
})
