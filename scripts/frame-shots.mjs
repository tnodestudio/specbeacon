// Dev helper: 1x screenshots of studio frames, each re-rendered alone in a plain page (fonts loaded), for side-by-side
// review with the Figma reference renders. Usage: node scripts/frame-shots.mjs <fileId> <outDir> <frameId>...
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const [file, outDir, ...ids] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const p = await b.newPage({ viewport: { width: 1600, height: 1000 } })
const errs = []
p.on('pageerror', (e) => errs.push(e.message))
p.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errs.push(m.text().slice(0, 200)))
await p.goto(`http://localhost:5173/f/${file}/${ids[0]}`)
await p.waitForFunction(() => window.__studio, null, { timeout: 30000 })
const css = await p.evaluate(() => [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join('\n') } catch { return '' } }).join('\n'))
const p2 = await b.newPage({ viewport: { width: 900, height: 1400 } })
await p2.goto('http://localhost:5173/__blank__.txt').catch(() => {})
for (const id of ids) {
  await p.evaluate((id) => window.__studio.renderOnly(id), id)
  const el = p.locator(`[data-frame-id="${id}"]`).first()
  try { await el.waitFor({ timeout: 15000 }) } catch { console.log(id, 'missing'); continue }
  await p.waitForTimeout(500)
  const html = await el.evaluate((n) => n.outerHTML)
  await p2.evaluate(([css, html]) => { document.open(); document.write(`<!doctype html><style>${css}</style><body style="margin:0;background:#fff"><div id="x" style="display:inline-block">${html}</div></body>`); document.close() }, [css, html])
  await p2.evaluate(async () => { await Promise.all(['400 16px Roboto', '500 16px Roboto', '700 16px Roboto', '700 20px Poppins', '500 16px Poppins'].map((f) => document.fonts.load(f))); await document.fonts.ready })
  await p2.waitForTimeout(250)
  await p2.locator('#x > *').first().screenshot({ path: `${outDir}/${id}.png` })
}
console.log('errors', errs)
await b.close()
