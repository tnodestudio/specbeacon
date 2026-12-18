// Tap crawler: opens every live screen (QA entry), taps each button / link / checkbox / card on it one at a
// time (re-opening the screen before each tap) and reports taps that do nothing, taps that land on a missing
// screen, and runtime errors.   node scripts/live-smoke/crawl.mjs [screen-id-filter]   (dev server running)
import { chromium } from 'playwright-core'
import { writeFileSync } from 'node:fs'
const filter = process.argv[2]
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const p = await b.newPage({ viewport: { width: 1600, height: 1000 } })
let errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => m.type() === 'error' && !/404|favicon/.test(m.text()) && errors.push(m.text().slice(0, 160)))
await p.goto('http://localhost:5173/f/master/code-button#play/qa-all')
await p.waitForFunction(() => window.__live, null, { timeout: 30000 }); await p.waitForTimeout(1500)
const ids = (await p.evaluate(() => window.__live.screens())).filter((id) => !filter || id.includes(filter))
const snap = () => p.evaluate(() => ({ title: document.querySelector('.player-title span')?.textContent, html: (document.querySelector('.live-screen')?.innerHTML ?? '').length + ':' + (document.querySelector('.live-screen')?.textContent ?? ''), missing: document.querySelector('.live-missing')?.textContent ?? null, toast: document.querySelector('.live-toast')?.textContent ?? null, modal: document.querySelector('.live-modal')?.textContent?.slice(0, 40) ?? null, layer: [...document.querySelectorAll('.live-layer [role=dialog]')].map((d) => d.getAttribute('aria-label') + ':' + d.textContent.length).join(',') }))
const SENTINEL = 'su.inbox'
const open = async (id) => {
  await p.evaluate(() => document.querySelector('.live-modal')?.click())
  await p.evaluate(([id, s]) => { if (id !== s) window.__live.go(s); window.__live.go(id) }, [id, SENTINEL])
  await p.waitForTimeout(450)
}
// what a person would tap: buttons, links, checkboxes, radio cards, header actions
const targets = () => p.evaluate(() => {
  const scr = document.querySelector('.live-screen'); if (!scr) return []
  const els = [...scr.querySelectorAll('[role=button],[role=link],[role=checkbox],[role=radio],[data-component="button"],[data-component="social buttons"],[data-component="log in with singpass"],[data-component="retrieve myinfo with singpass"],[data-layer="action left"],[data-layer="action right"]')].filter((e) => getComputedStyle(e).opacity !== '0')
  const seen = new Set(), out = []
  els.forEach((el) => {
    const key = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-layer') || '').trim().slice(0, 60)
    const box = el.getBoundingClientRect().width || el.firstElementChild?.getBoundingClientRect().width
    if (!box || seen.has(key) || el.closest('[data-variant*="disabled"], [aria-disabled="true"], [aria-hidden="true"], [inert]')) return
    seen.add(key)
    out.push({ key })
  })
  return out.slice(0, 30)
})
const issues = []
let taps = 0
for (const id of ids) {
  errors = []
  await open(id)
  const base = await snap()
  if (base.missing) { issues.push(`${id}: opens a missing screen (${base.missing})`); continue }
  if (errors.length) issues.push(`${id}: error on open: ${errors.join(' | ')}`)
  const list = await targets()
  for (const t of list) {
    await open(id)
    const before = await snap()
    errors = []
    // scroll the target into view inside the device, then click it
    await p.evaluate((t) => { const vp = document.querySelector('.device-viewport'); }, t)
    const pos = await p.evaluate((key) => {
      const scr = document.querySelector('.live-screen')
      const el = [...scr.querySelectorAll('[role=button],[role=link],[role=checkbox],[role=radio],[data-component="button"],[data-component="social buttons"],[data-component="log in with singpass"],[data-component="retrieve myinfo with singpass"],[data-layer="action left"],[data-layer="action right"]')].filter((e) => getComputedStyle(e).opacity !== '0').find((e) => (e.getAttribute('aria-label') || e.textContent || e.getAttribute('data-layer') || '').trim().slice(0, 60) === key)
      if (!el) return null
      ;(el.querySelector('[data-component]') ?? el).scrollIntoView?.({ block: 'center' })
      el.click()
      return true
    }, t.key)
    if (!pos) continue
    taps++
    await p.waitForTimeout(500)
    const after = await snap()
    const what = after.missing ? `dead end (${after.missing})` : errors.length ? `error: ${errors.join(' | ')}` : after.title !== before.title || after.html !== before.html || after.toast || after.modal || after.layer !== before.layer ? null : 'nothing happens'
    if (what) issues.push(`${id} (${before.title}) › tap "${t.key}": ${what}`)
  }
}
await b.close()
for (const i of issues) console.log('✗ ' + i)
console.log(`${ids.length} screens, ${taps} taps, ${issues.length} issues`)
writeFileSync('.cache/crawl.txt', issues.join('\n'))
