const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, path.dirname(process.execPath) + '/..'] }))
require('./launch.cjs')(async url => {
  const browser = await chromium.launch({channel: 'chrome', headless: true})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7500)
    await page.goto(url)
    await page.locator('.democard').waitFor()
    assert.equal(await page.locator('#desktop-updates').count(), 0)
    await page.addInitScript(() => {
      window.rearena = {operator: true, lang: 'en'}
      window.requests = []
      window.ipc = {postMessage(raw) {
        const m = JSON.parse(raw)
        if (m.type === 'updates') {
          requests.push(m)
          window.rearenaUpdate({enabled: m.enabled ?? true, status: 'current'})
        }
      }}
    })
    await page.reload()
    const box = page.locator('#desktop-updates')
    await box.getByText('Up to date').waitFor()
    assert.equal(await page.evaluate(() => requests[0].init), true)
    await box.locator('input').uncheck()
    assert.equal(await box.locator('button').isVisible(), false)
    await box.locator('input').check()
    await box.locator('button').click()
    assert.equal(await page.evaluate(() => requests.at(-1).check), true)
    await page.evaluate(() => rearenaUpdate({enabled: true, status: 'ready', version: '1.2.3'}))
    await box.getByText('Will update on exit', {exact:true}).waitFor()
    assert.equal((await box.locator('b').textContent()).trim(), 'v1.2.3')
    console.log('Update controls OK')
  } finally { await browser.close() }
})
