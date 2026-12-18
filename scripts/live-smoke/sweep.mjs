// Opens every live screen of every prototype entry and checks it: missing frames, runtime errors, buttons
// without a label, content wider than the device, single-action modals with an empty button.
// Screenshots go to .cache/sweep/<entry>/<screen>.png and a contact sheet to .cache/sweep/index.html.
//   node scripts/live-smoke/sweep.mjs [entryId]      (dev server running)
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
const only = process.argv[2]
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const p = await b.newPage({ viewport: { width: 1600, height: 1000 } })
let errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => m.type() === 'error' && !/404|favicon/.test(m.text()) && errors.push(m.text().slice(0, 160)))
await p.goto('http://localhost:5173/f/master/code-button')
await p.waitForFunction(() => window.__studio)
const entries = await p.evaluate(() => window.__studio.entries())
const report = []
for (const e of entries) {
  const slug = `${e.group}-${e.name}`.replace(/\W+/g, '-').toLowerCase()
  if (only && !slug.includes(only)) continue
  await p.goto(`http://localhost:5173/f/master/code-button#play/${e.id}`); await p.reload()
  await p.waitForFunction(() => window.__live, null, { timeout: 20000 })
  await p.waitForTimeout(1200)
  const ids = await p.evaluate(() => window.__live.screens())
  mkdirSync(`.cache/sweep/${slug}`, { recursive: true })
  for (const id of ids) {
    errors = []
    await p.evaluate(() => document.querySelector('.live-modal')?.click())
    await p.evaluate((id) => window.__live.go(id), id)
    await p.waitForTimeout(700)
    const r = await p.evaluate(() => {
      const scr = document.querySelector('.live-screen')
      const vp = document.querySelector('.live-vp')
      const issues = []
      const miss = document.querySelector('.live-missing')?.textContent
      if (miss) issues.push(miss)
      if (scr && vp) {
        const k = vp.getBoundingClientRect().width / vp.offsetWidth
        const w = scr.scrollWidth
        if (w > vp.offsetWidth + 2) issues.push(`content ${w}px wider than device ${vp.offsetWidth}px`)
        for (const btn of scr.querySelectorAll('[data-component="button"]')) if (!btn.textContent.trim() && !btn.querySelector('svg')) issues.push('button without label')
        void k
      }
      for (const btn of document.querySelectorAll('.live-modal [data-layer="button"]')) if (getComputedStyle(btn).display !== 'none' && !btn.textContent.trim()) issues.push('modal button without label')
      return { title: document.querySelector('.player-title span')?.textContent, issues }
    })
    const file = `${slug}/${id.replace(/\W+/g, '_')}.png`
    await p.locator('.device').screenshot({ path: `.cache/sweep/${file}` }).catch(() => {})
    const all = [...r.issues, ...errors.map((x) => 'error: ' + x)]
    report.push({ entry: `${e.group} · ${e.name}`, id, title: r.title, file, issues: all })
  }
}
await b.close()
const bad = report.filter((r) => r.issues.length)
for (const r of bad) console.log(`✗ ${r.entry} › ${r.id} (${r.title}): ${r.issues.join('; ')}`)
console.log(`${report.length} screens, ${bad.length} with issues`)
writeFileSync('.cache/sweep/index.html', `<body style="font:12px sans-serif;background:#222;color:#ddd">${report.map((r) => `<figure style="display:inline-block;margin:8px;width:220px;vertical-align:top"><img src="${r.file}" style="width:220px"><figcaption>${r.entry}<br><b>${r.id}</b> ${r.title ?? ''}<br><span style="color:#f77">${r.issues.join('<br>')}</span></figcaption></figure>`).join('')}</body>`)
