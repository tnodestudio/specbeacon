// Dev helper: screenshot a studio frame (or the whole canvas) to .cache/shots for visual diffing against Figma exports.
// Usage: node scripts/shot.mjs <frameId|all> [out.png] [--click "<css selector inside frame>"]
import { chromium } from 'playwright-core'

const [target = 'all', out = `.cache/shots/${target}.png`] = process.argv.slice(2)
const click = process.argv.includes('--click') ? process.argv[process.argv.indexOf('--click') + 1] : null
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
await page.goto('http://localhost:5173/')
await page.waitForSelector('[data-frame-body]')
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(600)
if (target === 'all') {
  await page.screenshot({ path: out })
} else {
  // frames on another page of the file: render just that frame
  if (!(await page.locator(`[data-frame-id="${target}"]`).count())) {
    await page.waitForFunction(() => window.__studio)
    await page.evaluate((id) => window.__studio.renderOnly(id), target)
    await page.waitForTimeout(800)
  }
  const el = page.locator(`[data-frame-id="${target}"]`)
  // render at 1x for pixel comparison: reset zoom by clicking nothing; screenshot the element at current canvas scale is unreliable, so clone it into a plain page
  const html = await el.evaluate((n) => n.outerHTML)
  const css = await page.evaluate(() => [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join('\n') } catch { return '' } }).join('\n'))
  const p2 = await browser.newPage({ viewport: { width: 1800, height: 1400 }, deviceScaleFactor: 2 })
  await p2.setContent(`<!doctype html><style>${css}</style><body style="margin:0;background:#fff"><div id="x" style="display:inline-block">${html}</div></body>`)
  await p2.evaluate(() => document.fonts.ready)
  await p2.waitForTimeout(300)
  await p2.locator('#x').screenshot({ path: out })
}
if (click) {
  await page.locator(click).first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: out.replace('.png', '-inspect.png') })
}
console.log('errors:', errors.length ? errors : 'none')
await browser.close()
