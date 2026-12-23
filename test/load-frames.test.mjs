import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { loadProjectFrames } from '../scripts/load-frames.mjs'
import { frameList, invalidateFrames } from '../scripts/spec-index.mjs'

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
  write('screens/frames.tsx', "import { logInFrames } from './login/frames'\n\nexport const appFrames = [...logInFrames, { id: 'home', title: 'Home', render: () => null }]\n")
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

test('frameList hands the origins on, and leaves them out of the frames it lists', async () => {
  const prev = process.env.STUDIO_PROJECT_DIR
  process.env.STUDIO_PROJECT_DIR = dir
  try {
    const list = await frameList('design', '')
    assert.equal(list.exact, true)
    assert.deepEqual(list.origins['login-open'], { path: join(dir, 'screens/login/frames.tsx'), decl: 'logInFrames' })
    assert.ok(list.frames.every((f) => !('origin' in f)))
  } finally {
    if (prev === undefined) delete process.env.STUDIO_PROJECT_DIR
    else process.env.STUDIO_PROJECT_DIR = prev
  }
})

test('a frame has the screen and look its author wrote, also when the project cannot run and its source is scanned', async () => {
  const prev = process.env.STUDIO_PROJECT_DIR
  const own = join(ws, 'looks')
  process.env.STUDIO_PROJECT_DIR = own
  const project = "import { appFrames } from './screens/frames'\nexport default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', platform: 'web', frames: appFrames }] }\n"
  try {
    mkdirSync(join(own, 'screens'), { recursive: true })
    mkdirSync(join(own, 'generated'))
    writeFileSync(join(own, 'generated', 'tokens.index.json'), '[]')
    writeFileSync(join(own, 'screens', 'frames.tsx'), `export const appFrames = [
  { id: 'cart', title: 'Cart', screen: 'cart', look: "Bo's phone, dark", render: () => null },
  { id: 'home', title: 'Home', render: () => null },
]
`)
    for (const exact of [true, false]) {
      writeFileSync(join(own, 'project.ts'), exact ? project : `${project}throw new Error('needs a browser')\n`)
      invalidateFrames()
      const list = await frameList('design', '')
      assert.equal(list.exact, exact)
      assert.deepEqual(list.frames.map((f) => [f.id, f.screen, f.look]), [['cart', 'cart', "Bo's phone, dark"], ['home', undefined, undefined]])
    }
  } finally {
    if (prev === undefined) delete process.env.STUDIO_PROJECT_DIR
    else process.env.STUDIO_PROJECT_DIR = prev
  }
})

test('runs that overlap each keep the browser globals the design reads', async () => {
  const own = mkdtempSync(join(tmpdir(), 'ds-load-overlap-'))
  // each run reads localStorage 20 ms later than the one before, so the first is done while the others still need it
  writeFileSync(join(own, 'project.ts'), "export default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', platform: 'web', frames: [], load: async () => { await new Promise((r) => setTimeout(r, (globalThis.__overlap = (globalThis.__overlap ?? 0) + 20))); return [{ id: localStorage.getItem('x') ?? 'home', title: 'Home', render: () => null }] } }] }\n")
  try {
    const runs = await Promise.allSettled([1, 2, 3].map(() => loadProjectFrames(own)))
    assert.deepEqual(runs.map((r) => r.reason?.message ?? r.value.frames.map((f) => f.id)), [['home'], ['home'], ['home']])
  } finally {
    delete globalThis.__overlap
    rmSync(own, { recursive: true, force: true })
  }
})
