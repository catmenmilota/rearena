const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)+'/..']}))

async function check() {
  const browser = await chromium.launch({channel:'chrome',headless:true})
  try {
    const page = await browser.newPage({offline:true})
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(pathToFileURL(path.resolve(process.argv[2] || 'docs/Guide.html')).href)
    assert.equal(await page.locator('article').count(),14)
    assert.equal(await page.locator('article img').count(),5)
    assert(await page.locator('article img').evaluateAll(imgs=>imgs.every(x=>x.naturalWidth>0)))
    assert(await page.locator('a[href^="#"]').evaluateAll(links=>links.every(x=>document.querySelector(x.hash))))
    await page.locator('article img').first().click()
    assert(await page.locator('dialog').isVisible())
    await page.keyboard.press('Escape')
    await page.fill('input','Shift')
    assert(await page.locator('nav a:visible').count()>0)
    await page.click('nav a[href="#TRANSFORM"]')
    assert(page.url().endsWith('#TRANSFORM'))
    await page.fill('input','')
    await page.click('nav a[href="#API"]')
    assert(page.url().endsWith('#API'))
    assert.deepEqual(errors,[])
    console.log('OK offline manual, 14 chapters, 5 images, zoom, links, search')
  } finally { await browser.close() }
}
check().catch(e=>{console.error(e);process.exitCode=1})
