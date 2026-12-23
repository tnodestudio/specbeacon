import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { launchBrowser } from '../scripts/browser.mjs'
import { ROOT } from '../scripts/project.mjs'

// `specbeacon check` on the starter, as `init` makes it and with one fault of each kind
const CLI = join(ROOT, 'bin', 'design-studio.mjs')
const browser = await launchBrowser().then((b) => b.close().then(() => true), () => false)
const skip = browser ? false : 'no browser on this machine'
let ws
const edit = (path, from, to) => {
  const file = join(ws, 'design', path)
  const text = readFileSync(file, 'utf8')
  assert.ok(text.includes(from), `${path}: ${from}`)
  writeFileSync(file, text.replace(from, to))
}
const check = (...args) =>
  new Promise((done) => {
    const p = spawn(process.execPath, [CLI, 'check', '--json', ...args], { cwd: ws })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('close', (status) => done({ status, err, ...(out ? JSON.parse(out).results : {}) }))
  })

before(() => {
  ws = realpathSync(mkdtempSync(join(tmpdir(), 'ds-check-')))
  const r = spawnSync(process.execPath, [CLI, 'init', 'Check'], { cwd: ws, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /no repository\. Run:\n {2}git init\n {2}git add design AGENTS\.md /)
})
after(() => rmSync(ws, { recursive: true, force: true }))

test('a new project passes, and both branches of its decision are tried', { skip }, async () => {
  const r = await check()
  assert.equal(r.status, 0, JSON.stringify(r))
  assert.deepEqual(Object.keys(r).filter((k) => r[k]?.problems).sort(), ['flows', 'heights', 'links', 'looks', 'prototypes', 'types'])
  assert.match(r.prototypes.about, /^1 prototype, 2 screens/)
  assert.deepEqual(r.prototypes.notes, [])
})

test('a design that is only for the web starts with pages as wide as one', { skip }, async () => {
  const cwd = join(ws, 'web')
  mkdirSync(cwd)
  assert.equal(spawnSync(process.execPath, [CLI, 'init', 'Web', '--targets', 'nextjs'], { cwd, encoding: 'utf8' }).status, 0)
  const made = ['project.ts', 'prototypes/index.tsx', 'screens/Example.tsx', 'screens/Example.md', 'screens/frames.tsx'].map((f) => readFileSync(join(cwd, 'design', f), 'utf8')).join('')
  assert.equal(made.match(/platform: 'mobile'|\b(390|844)\b|mobile-/g), null)
})

test('each kind of fault is found and says where; --fix corrects the height', { skip }, async () => {
  mkdirSync(join(ws, 'docs'))
  writeFileSync(join(ws, 'docs', 'prd.md'), '# PRD\n\nhttps://check-design.pages.dev/#play/nope\n')
  edit('flows.ts', "text: 'Get started'", "text: 'Start now'")
  edit('flows.ts', "text: 'Back to welcome', to: 'back'", "text: 'Back to welcome', to: 'app-gone'")
  edit('screens/frames.tsx', "id: 'app-home', title: 'default', page: 'Home', group: 'Home', width: 390,", "id: 'app-home', title: 'default', page: 'Home', group: 'Home', width: 390, height: 100,")
  // behind a dialog, on one branch of a decision
  edit('screens/Example.tsx', "x.decide('Delete') === 'Fails' ?", "x.decide('Delete') === 'Fails' && x.go('app.nowhere') === undefined ?")
  const r = await check('--fix')
  assert.equal(r.status, 1, r.err)
  assert.deepEqual(r.flows.problems, ['welcome: frame "app-gone" is not in file "app"', 'welcome: step app-welcome: no element for the hotspot "Start now"'])
  assert.equal(r.prototypes.problems.length, 1, r.prototypes.problems.join('\n'))
  assert.match(r.prototypes.problems[0], /^app: Home \(app\.home\) › .*"Fails", tap "Delete": goes to "app\.nowhere"/)
  assert.deepEqual(r.links.problems, ['docs/prd.md:3: https://check-design.pages.dev/#play/nope: no interactive prototype "nope" (there is app)'])
  assert.deepEqual(r.heights.problems, [])
  assert.equal(r.heights.fixed[0], 'app-home')
  const again = await check('--only', 'heights,links', '--match', 'app-home')
  assert.equal(again.status, 0, JSON.stringify(again))
  assert.deepEqual([again.heights.about, again.heights.problems, again.flows], ['1 frame', [], undefined])
})

test('frames of one screen that nothing tells apart are named, with what to write; frames without a screen are not', async () => {
  const looks = async (...args) => (await check('--only', 'looks', ...args)).looks
  assert.deepEqual(await looks(), { about: '1 screen', problems: [], notes: [] })
  edit('screens/frames.tsx', "look: 'Small phone'", "look: 'Phone'")
  assert.deepEqual((await looks()).problems, ["welcome: the same look 'Phone' on app/app-welcome, app/app-welcome-small: write in each what the others are not, such as look: 'Phone, dark'"])
  assert.deepEqual(await looks('--match', 'app-home'), { about: '0 screens', problems: [], notes: [] })
  edit('screens/frames.tsx', "look: 'Phone', width: 320", 'width: 320')
  assert.deepEqual((await looks()).problems, ["welcome: no look on app/app-welcome-small: write how it differs from the other frames of this screen, such as look: 'Phone, dark'"])
})

test('a design that does not compile says why, once', { skip }, async () => {
  edit('screens/Example.tsx', 'export', 'export export')
  const r = await check('--only', 'flows,heights,links')
  assert.equal(r.status, 1)
  const problems = [r.flows, r.heights, r.links].flatMap((x) => x.problems)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /does not run: .*Example\.tsx:\d+/)
})

test('an unknown part is refused', async () => {
  const r = await check('--only', 'flow')
  assert.equal(r.status, 2)
  assert.match(r.err, /--only flow: the parts are types, flows/)
})
