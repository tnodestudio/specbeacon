// Checks every flow of projects/<project>/flows.ts on the Prototype tab's flow map: each step's frame is in the file,
// every hotspot finds its element (draws a box) and every target exists. Dev server must be running:
//   node scripts/live-smoke/flowmaps.mjs [flow id filter]
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { activeProject, projectDir } from '../project.mjs'
const project = activeProject()
const URL = (process.env.STUDIO_URL || 'http://localhost:5173').replace(/\/$/, '')
const { flows } = await import(pathToFileURL(`${projectDir(project)}/flows.ts`).href)
const filter = process.argv[2]
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const p = await b.newPage({ viewport: { width: 1800, height: 1100 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
let bad = 0
for (const flow of flows.filter((f) => !filter || f.id.includes(filter))) {
  await p.goto(`${URL}/f/${flow.file}/${flow.steps[0].screen}`)
  // the file's frames load lazily: wait for the linked frame to be on the canvas
  await p.waitForSelector(`[data-frame-id="${flow.steps[0].screen}"]`, { timeout: 30000 }).catch(() => {})
  const ids = new Set(await p.evaluate(() => window.__studio.frames().map((f) => f.id)))
  // the Prototype tab lists the page's flows: open this one (and its page) with the studio hook
  await p.evaluate((id) => window.__studio.openFlow(id), flow.id)
  const listed = await p.waitForFunction((name) => [...document.querySelectorAll('.flow-item.is-active span')].some((x) => x.textContent.trim() === name), flow.name, { timeout: 5000 }).then(() => true, () => false)
  if (!listed) { console.log(`✗ ${flow.file} · ${flow.name}: not listed on its page`); bad++; continue }
  await p.waitForTimeout(2500)
  const res = await p.evaluate(async (flow) => {
    const { findHotspot } = await import('/src/proto/hotspots.ts')
    const out = []
    for (const st of flow.steps) {
      const body = document.querySelector(`[data-frame-id="${CSS.escape(st.screen)}"]`)
      if (!body) { out.push(`step ${st.screen}: not drawn`); continue }
      for (const h of st.hotspots ?? []) {
        if (h.after !== undefined && !h.text && !h.component && !h.selector) continue
        if (!findHotspot(body, h)) out.push(`step ${st.screen}: hotspot "${h.label ?? h.text ?? h.selector ?? h.component}" not found`)
      }
    }
    return out
  }, flow)
  const missing = flow.steps.flatMap((s) => [s.screen, ...(s.hotspots ?? []).map((h) => h.to)]).filter((id) => id !== 'back' && !ids.has(id))
  const problems = [...new Set(missing)].map((id) => `frame ${id} is not in ${flow.file}`).concat(res)
  bad += problems.length
  console.log(`${problems.length ? '✗' : '✓'} ${flow.file} · ${flow.name} (${flow.steps.length} steps)${problems.map((x) => `\n    ${x}`).join('')}`)
}
console.log(`${bad} problems`, errors.length ? errors : '')
await b.close()
process.exit(bad ? 1 : 0)
