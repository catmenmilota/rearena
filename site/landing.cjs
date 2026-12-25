const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true})
 try{
 const page=await b.newPage({offline:true})
 const failures=[]
 page.on('pageerror',e=>failures.push(e.message))
 for(const lang of ['ru','en','fr','es','ar','zh']){
 for(const width of [1440,390,320]){
 await page.setViewportSize({width,height:900})
 await page.goto(pathToFileURL(path.resolve(__dirname,'public',lang==='en'?'':lang,'index.html')).href)
 assert.equal(await page.locator('html').getAttribute('lang'),lang)
 assert.equal(await page.locator('link[hreflang]').count(),7)
 assert.equal(await page.locator('link[rel=canonical]').count(),1)
 assert.match(await page.evaluate(()=>JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent).downloadUrl),/releases\/latest\/download\//)
 assert.equal(await page.locator('a[href*="/releases/latest/download/"]').count(),5)
 const full=await page.evaluate(()=>document.documentElement.scrollWidth)
 assert.ok(full<=width,lang+' '+width+' scrollWidth '+full)
 if(process.env.SITE_SHOTS&&width!==320)await page.screenshot({path:path.join(__dirname,'public')+'/'+lang+'-'+width+'.png'})
 for(let i=0;i<3;i++){
 await page.locator('.tabs button').nth(i).click()
 await page.locator('.screen:visible img').evaluate(img=>img.decode())
 }
 await page.locator('#faq summary').first().click()
 assert(await page.locator('#faq details p').first().isVisible())
 }
 console.log(lang,'OK')
 }
 assert.deepEqual(failures,[])
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
