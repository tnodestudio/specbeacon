import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { loadProjectFrames } from '../scripts/load-frames.mjs'
import { frameList, invalidateFrames, widthOf } from '../scripts/spec-index.mjs'

// a design project whose frames are made by a helper in one module and gathered into a file's list by another
let ws
let dir
before(() => {
  ws = mkdtempSync(join(tmpdir(), 'ds-load-frames-'))
  dir = join(ws, 'design')
  const write = (name, text) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  write('project.ts', "import { appFrames } from './screens/frames'\nexport default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', platform: 'web', frames: appFrames }] }\n")
  write(
    'screens/login/frames.tsx',
    `const section = (name: string) => (id: string, title: string) => ({ id: \`login-\${id}\`, title, section: name, render: () => null })
const page = section('Page')

export const logInFrames = [page('open', 'As it opens'), page('filled', 'Filled')]
`,
  )
  write('screens/frames.tsx', "import { logInFrames } from './login/frames'\n\nexport const appFrames = [...logInFrames, { id: 'home', title: 'Home', screen: 'home', look: \"Bo's phone, dark\", width: 390.4, render: () => null }]\n")
  write('generated/tokens.index.json', '[]')
})
after(() => rmSync(ws, { recursive: true, force: true }))

test('each frame has the module and top-level variable that first hold it, under the design folder as given', async () => {
  const { frames } = await loadProjectFrames(dir)
  assert.deepEqual(
    Object.fromEntries(frames.map((f) => [f.id, f.origin])),
    {
      'login-open': { path: join(dir, 'screens/login/frames.tsx'), decl: 'logInFrames' },
      'login-filled': { path: join(dir, 'screens/login/frames.tsx'), decl: 'logInFrames' },
      home: { path: join(dir, 'screens/frames.tsx'), decl: 'appFrames' },
    },
  )
})

test('frameList hands the origins on beside its frames, which have their screen and look, and the width a frame names as a whole number, also when the project cannot run and is scanned', async () => {
  const prev = process.env.STUDIO_PROJECT_DIR
  process.env.STUDIO_PROJECT_DIR = dir
  // a width is a whole number above 0 and below 100,000, or none
  assert.deepEqual([390, 389.6, 99999.4, 0, 0.4, -5, 100000, NaN, Infinity, '390', null, undefined].map(widthOf), [390, 390, 99999, ...Array(9).fill(undefined)])
  try {
    const list = await frameList('design', '')
    assert.equal(list.exact, true)
    assert.deepEqual(list.origins['login-open'], { path: join(dir, 'screens/login/frames.tsx'), decl: 'logInFrames' })
    assert.ok(list.frames.every((f) => !('origin' in f)))
    const looks = (l) => l.frames.map((f) => [f.id, f.screen, f.look, f.width])
    const home = ['home', 'home', "Bo's phone, dark", 390]
    assert.deepEqual(looks(list), [['login-open', undefined, undefined, undefined], ['login-filled', undefined, undefined, undefined], home])
    appendFileSync(join(dir, 'project.ts'), "throw new Error('needs a browser')\n")
    invalidateFrames()
    const scanned = await frameList('design', '')
    // the scan does not read widths: none, not a guess
    assert.deepEqual([scanned.exact, looks(scanned)], [false, [home.slice(0, 3).concat(undefined)]])
  } finally {
    if (prev === undefined) delete process.env.STUDIO_PROJECT_DIR
    else process.env.STUDIO_PROJECT_DIR = prev
  }
})

test('runs that overlap each keep the browser globals the design reads, and a global that works is left as it is', async (t) => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage') // Node from 25 has one
  t.after(() => (was ? Object.defineProperty(globalThis, 'sessionStorage', was) : delete globalThis.sessionStorage))
  Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: () => 'own' }, configurable: true })
  const own = mkdtempSync(join(tmpdir(), 'ds-load-overlap-'))
  // each run reads localStorage 20 ms later than the one before, so the first is done while the others still need it
  writeFileSync(join(own, 'project.ts'), "export default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', platform: 'web', frames: [], load: async () => { await new Promise((r) => setTimeout(r, (globalThis.__overlap = (globalThis.__overlap ?? 0) + 20))); return [{ id: localStorage.getItem('x') ?? sessionStorage.getItem('x'), title: 'Home', render: () => null }] } }] }\n")
  try {
    const runs = await Promise.allSettled([1, 2, 3].map(() => loadProjectFrames(own)))
    assert.deepEqual(runs.map((r) => r.reason?.message ?? r.value.frames.map((f) => f.id)), [['own'], ['own'], ['own']])
  } finally {
    delete globalThis.__overlap
    rmSync(own, { recursive: true, force: true })
  }
})
