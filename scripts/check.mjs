// Checks a design the way a careful reviewer would click through it: `specbeacon check`, and the MCP tool `check`.
//   types        the project typechecks
//   flows        every step's frame exists, every hotspot finds its element, every target exists
//   prototypes   every branch, button and link of every interactive prototype (src/proto/live/explore.ts)
//   heights      a frame's declared height is its real one (the canvas lays frames out by it before it draws them)
//   looks        the frames of one `screen` each say how they differ, in a `look` of their own
//   links        links to the studio in the workspace's documents open something (scripts/check-links.mjs)
// It runs a studio of its own on a free port, so it needs no `specbeacon dev` and never reads another project's.
//
//   specbeacon check [--only flows,links] [--match <text>] [--fix] [--json]
// Exits 1 when something is broken. Notes (a branch it could not try, a tap that does nothing) do not fail it.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer as createSocket } from 'node:net'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { launchBrowser } from './browser.mjs'
import { checkLinks } from './check-links.mjs'
import { fixHeights } from './frame-heights.mjs'
import { loadProjectFrames } from './load-frames.mjs'
import { ROOT, cacheDir, projectDir, projectSettings, workspaceRoot } from './project.mjs'
import { cli } from './cli-name.mjs'

export const PARTS = ['types', 'flows', 'prototypes', 'heights', 'looks', 'links']
const run = promisify(execFile)
const script = (name) => run(process.execPath, [join(ROOT, 'scripts', name)], { cwd: workspaceRoot(), maxBuffer: 1 << 26 })
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const freePort = () =>
  new Promise((done, fail) => {
    const s = createSocket()
    s.on('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => done(port))
    })
  })

/** A studio of this project on a free port: { url, errors, close }. Its cache is its own: `dev` may be running. */
async function startStudio() {
  const { createLogger, createServer } = await import('vite')
  const errors = []
  const customLogger = { ...createLogger('silent'), error: (m) => void errors.push(m) }
  const port = await freePort()
  const server = await createServer({ configFile: join(ROOT, 'vite.config.ts'), root: ROOT, customLogger, clearScreen: false, cacheDir: join(cacheDir(), 'check'), server: { port, strictPort: true, host: '127.0.0.1', watch: null, hmr: false } })
  await server.listen()
  return { url: `http://127.0.0.1:${port}`, errors, close: () => server.close() }
}

/** Runs the jobs, at most `size` at a time. */
async function pool(size, jobs) {
  const queue = [...jobs]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await job()
  }))
}

/** In the page: draws one frame alone and, once its fonts and images are in, gives its height, hotspots and error. */
async function drawFrame(id) {
  const next = () => new Promise((r) => requestAnimationFrame(() => r()))
  window.__studio.renderOnly(id)
  let el
  for (let i = 0; i < 600 && !(el = document.querySelector(`[data-frame-body][data-frame-id="${CSS.escape(id)}"]`)); i++) await next()
  if (!el) return { error: 'the studio did not draw it' }
  await document.fonts.ready
  await Promise.all([...el.querySelectorAll('img')].map((i) => i.decode().catch(() => {})))
  for (let last = -1, i = 0; el.offsetHeight !== last && i < 30; i++) {
    last = el.offsetHeight
    await next()
    await next()
  }
  return { height: el.offsetHeight, lost: window.__studio.lostHotspots(id), error: el.querySelector('[data-frame-error]')?.getAttribute('data-frame-error') }
}

/** `list` in groups by what `of` gives for each. */
const groupBy = (list, of) => list.reduce((groups, x) => groups.set(of(x), [...(groups.get(of(x)) ?? []), x]), new Map())

/** The screens that frames share by their `screen`: each frame needs a `look` that no other frame of it has. */
function checkLooks(frames, match) {
  // spaces around a look, or nothing but spaces, tell a reader nothing
  const said = (s) => `${s ?? ''}`.trim()
  const screens = [...groupBy(frames.filter((f) => said(f.screen)), (f) => said(f.screen))].filter(([, list]) => list.some((f) => match([f.screen, f.look, f.file, f.id, f.title, f.page, f.section].join(' '))))
  const names = (list) => list.map((f) => `${f.file}/${f.id}`).join(', ')
  const problems = screens.flatMap(([screen, list]) => [
    // the hosted studio takes the name as written: spaces around it make a screen of its own
    ...(new Set(list.map((f) => f.screen)).size > 1
      ? [`${screen}: the name is written differently: ${[...groupBy(list, (f) => f.screen)].map(([written, same]) => `'${written}' on ${names(same)}`).join('; ')}: write it the same, without spaces around it, in each frame of this screen`]
      : []),
    ...[...groupBy(list, (f) => said(f.look))].flatMap(([look, same]) => {
      if (list.length < 2 || (look && same.length < 2)) return []
      return look
        ? `${screen}: the same look '${look}' on ${names(same)}: write in each what the others are not, such as look: '${look}, dark'`
        : `${screen}: no look on ${names(same)}: write how it differs from the other frames of this screen, such as look: 'Phone, dark'`
    }),
  ])
  return { about: plural(screens.length, 'screen'), problems, notes: [] }
}

/** Flows, heights and prototypes, in a browser. Fills in the results. */
async function drawn(design, { want, match, results }) {
  let studio, browser
  const all = [...want].filter((p) => ['flows', 'heights', 'prototypes'].includes(p))
  try {
    ;[studio, browser] = await Promise.all([startStudio(), launchBrowser()])
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' })
    const open = async (path, ready) => {
      const page = await ctx.newPage()
      await page.goto(studio.url + path)
      await page.waitForFunction(ready, null, { timeout: 60000 }).catch(async () => {
        const shown = await page.locator('body').innerText().catch(() => '')
        throw new Error(`The studio does not open this design${studio.errors[0] ? `: ${studio.errors[0].split('\n')[0]}` : ' in 60 seconds'}.${shown.trim() ? ` It shows: ${shown.trim().slice(0, 200)}` : ''}`)
      })
      return page
    }
    const hasFrames = () => window.__studio?.frames().length > 0
    // the first page also makes Vite prepare everything once, before several pages ask for it at the same time
    const first = await open('/', hasFrames)
    const jobs = []

    const flows = want.has('flows') ? design.flows.filter((f) => match(`${f.id} ${f.name} ${f.file} ${f.group ?? ''}`)) : []
    const inFlows = new Set(flows.flatMap((f) => f.steps.map((s) => `${f.file}/${s.screen}`)))
    const lost = new Map(flows.map((f) => [f.id, []]))
    const ids = new Map()
    const broken = new Set()
    const wrong = []
    let measured = 0
    for (const file of design.files) {
      const uses = flows.some((f) => f.file === file.id)
      if (!uses && !want.has('heights')) continue
      jobs.push(async () => {
        if (!design.frames.some((f) => f.file === file.id) && !uses) return
        const page = await open(`/s/${encodeURIComponent(file.id)}`, hasFrames)
        const frames = await page.evaluate(() => window.__studio.frames())
        ids.set(file.id, new Set(frames.map((f) => f.id)))
        for (const f of frames) {
          const where = design.frames.find((x) => x.file === file.id && x.id === f.id)
          const measure = want.has('heights') && !f.linkedFrom && match([file.id, f.id, f.title, where?.page, where?.section].join(' '))
          if (!measure && !inFlows.has(`${file.id}/${f.id}`)) continue
          const r = await page.evaluate(drawFrame, f.id)
          if (r.error) {
            broken.add(`${file.id}/${f.id}: cannot be drawn: ${r.error}`)
            continue
          }
          for (const h of r.lost) lost.get(h.flow)?.push(`step ${f.id}: no element for the hotspot "${h.hotspot}"`)
          if (!measure) continue
          measured++
          if (f.height && Math.abs(f.height - r.height) > 1) wrong.push({ file: file.id, id: f.id, declared: f.height, real: r.height, in: where?.origin && relative(workspaceRoot(), where.origin.path) })
        }
        await page.close()
      })
    }

    const walks = new Map()
    const entries = want.has('prototypes') ? design.entries.filter((e) => match(`${e.id} ${e.name}`)) : []
    // entries that differ only in their name and where they are listed play the same
    for (const e of entries) {
      const key = JSON.stringify([e.start, e.files, e.scenarios, e.platform])
      walks.set(key, [...(walks.get(key) ?? []), e])
    }
    const walked = []
    let screens = []
    for (const [e, ...same] of walks.values())
      jobs.push(async () => {
        const page = await open(`/#play/${encodeURIComponent(e.id)}`, () => !!window.__live)
        const r = await page.evaluate(async () => (await import('/src/proto/live/explore.ts')).explore())
        screens = await page.evaluate(() => window.__live.screens())
        walked.push({ names: [e, ...same].map((x) => x.id).join(', '), ...r })
        await page.close()
      })

    await pool(4, jobs)
    await first.close()

    if (want.has('flows')) {
      const problems = flows.flatMap((f) => {
        const has = ids.get(f.file)
        const gone = !has ? [`its file "${f.file}" does not exist`] : [...new Set(f.steps.flatMap((s) => [s.screen, ...s.to]))].filter((id) => id !== 'back' && !has.has(id)).map((id) => `frame "${id}" is not in file "${f.file}"`)
        return [...gone, ...(lost.get(f.id) ?? [])].map((p) => `${f.id}: ${p}`)
      })
      results.flows = { about: plural(flows.length, 'flow'), problems: [...problems, ...broken], notes: [] }
    }
    if (want.has('heights')) {
      const list = wrong.sort((a, b) => a.id.localeCompare(b.id))
      results.heights = { about: plural(measured, 'frame'), problems: want.has('flows') ? [] : [...broken], notes: [], wrong: list }
    }
    if (want.has('prototypes')) {
      const visited = new Set(walked.flatMap((w) => w.screens))
      const notes = []
      const note = (title, rows) => rows.length && notes.push({ title, rows: [...new Set(rows)] })
      note('Branches it could not try (when a form refuses the sample entries, give the screen `steps.fill`)', walked.flatMap((w) => w.untaken))
      const idle = new Map()
      for (const { screen, tap } of walked.flatMap((w) => w.idle)) idle.set(screen, (idle.get(screen) ?? new Set()).add(tap))
      note('Taps that do nothing', [...idle].map(([screen, taps]) => `${screen}: ${[...taps].map((t) => `"${t}"`).join(', ')}`))
      // with a filter, or a walk cut short, "not reached" says nothing
      if (entries.length === design.entries.length && !walked.some((w) => w.stopped)) note('Screens it did not reach from any prototype', screens.filter((s) => !visited.has(s)))
      note('Stopped at the time limit, so not all was tried', walked.filter((w) => w.stopped).map((w) => w.names))
      // a screen that several prototypes share is broken in each: one problem
      const problems = new Map()
      for (const w of walked) for (const p of w.problems) problems.set(p, [...(problems.get(p) ?? []), w.names])
      results.prototypes = { about: `${plural(entries.length, 'prototype')}, ${plural(visited.size, 'screen')}, ${plural(walked.reduce((n, w) => n + w.taps, 0), 'tap')}`, problems: [...problems].map(([p, names]) => `${names.join(', ')}: ${p}`), notes }
    }
  } catch (e) {
    // one cause for all three: say it once
    all.forEach((p, i) => (results[p] = { about: 'not checked', problems: i ? [] : [e.message.split('\n')[0]], notes: [], failed: true }))
  } finally {
    await browser?.close()
    await studio?.close()
  }
}

/**
 * Runs the checks. `only`: some of PARTS; `match`: a text the flow, prototype, frame or link must contain; `fix`:
 * write the real heights into the source. Returns { ok, results: { part: { about, problems, notes } } }.
 */
export async function checkDesign({ only, match: text, fix } = {}) {
  const dir = projectDir()
  const want = new Set(only?.length ? only : PARTS)
  const match = (s) => !text || s.toLowerCase().includes(text.toLowerCase())
  const results = {}
  const tasks = []
  if (want.has('types'))
    tasks.push(
      script('typecheck.mjs').then(
        () => (results.types = { about: 'the project typechecks', problems: [], notes: [] }),
        (e) => (results.types = { about: 'TypeScript errors', problems: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(0, 60), notes: [] }),
      ),
    )
  if ([...want].some((p) => p !== 'types')) {
    if (!existsSync(join(dir, 'generated', 'tokens.css'))) await script('build-tokens.mjs')
    tasks.push(
      loadProjectFrames(dir).then(
        async (design) => {
          if (want.has('links')) {
            const r = checkLinks(workspaceRoot(), dir, design, match)
            results.links = { about: `${plural(r.links, 'studio link')} in ${plural(r.documents, 'document')}`, problems: r.problems.map((p) => `${p.file}:${p.line}: ${p.url}: ${p.why}`), notes: [] }
          }
          if (want.has('looks')) results.looks = checkLooks(design.frames, match)
          if ([...want].some((p) => ['flows', 'heights', 'prototypes'].includes(p))) await drawn(design, { want, match, results })
        },
        (e) => {
          const first = e.errors?.[0]
          const why = first ? `${first.location ? `${first.location.file}:${first.location.line}: ` : ''}${first.text}` : e.message.split('\n')[0]
          const rest = PARTS.filter((p) => p !== 'types' && want.has(p))
          rest.forEach((p, i) => (results[p] = { about: 'not checked', problems: i ? [] : [`The project does not run: ${why}`], notes: [], failed: true }))
        },
      ),
    )
  }
  await Promise.all(tasks)

  const heights = results.heights
  if (heights?.wrong) {
    const fixed = fix && heights.wrong.length ? await fixHeights(dir, Object.fromEntries(heights.wrong.map((w) => [w.id, w.real]))) : []
    for (const w of heights.wrong.filter((x) => !fixed.includes(x.id))) heights.problems.push(`${w.file}/${w.id}: declared ${w.declared}, real ${w.real}${w.in ? ` (${w.in})` : ''}`)
    if (fixed.length) heights.notes.push({ title: 'Corrected in the source', rows: heights.wrong.filter((w) => fixed.includes(w.id)).map((w) => `${w.file}/${w.id}: ${w.declared} to ${w.real}`) })
    if (heights.problems.length && heights.wrong.length > fixed.length) heights.notes.push({ title: fix ? 'A helper or a shared constant sets the heights left: change them there' : `${cli()} check --only heights --fix corrects heights written as a number in the frame`, rows: [] })
    heights.fixed = fixed
  }
  return { ok: Object.values(results).every((r) => !r.problems.length && !r.failed), results }
}

const TITLE = { types: 'Types', flows: 'Flows', prototypes: 'Prototypes', heights: 'Frame heights', looks: 'Looks of a screen', links: 'Studio links' }
/** The result as text. */
export function formatCheck({ results }, title = 'design') {
  const rows = (list, max) => [...list.slice(0, max).map((r) => `  - ${r}`), ...(list.length > max ? [`  - … ${list.length - max} more`] : [])]
  return [
    `# Design check: ${title}`,
    ...PARTS.filter((p) => results[p]).flatMap((p) => {
      const r = results[p]
      const bad = r.problems.length
      return [
        '',
        `${bad || r.failed ? '✗' : '✓'} ${TITLE[p]}: ${r.about}${bad && !r.failed && p !== 'types' ? `, ${plural(bad, 'problem')}` : ''}`,
        ...rows(r.problems, 60),
        ...r.notes.flatMap((n) => [`  ${n.title}${n.rows.length ? ':' : '.'}`, ...rows(n.rows, 20)]),
      ]
    }),
  ].join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2)
  const value = (name) => {
    const at = args.indexOf(name)
    if (at < 0) return undefined
    if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error(`${name} needs a value.`)
    return args[at + 1]
  }
  try {
    const only = value('--only')?.split(',').map((s) => s.trim()).filter(Boolean)
    const unknown = only?.filter((p) => !PARTS.includes(p))
    if (unknown?.length) throw new Error(`--only ${unknown.join(',')}: the parts are ${PARTS.join(', ')}.`)
    const report = await checkDesign({ only, match: value('--match'), fix: args.includes('--fix') })
    console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatCheck(report, projectSettings().title))
    process.exit(report.ok ? 0 : 1)
  } catch (e) {
    console.error(`${cli()} check: ${e.message}`)
    process.exit(2)
  }
}
