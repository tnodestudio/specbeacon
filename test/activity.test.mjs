import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { createActivity, declarations } from '../scripts/activity.mjs'

// a small design/ folder: two screens in one file sharing a button, their frame list, notes, data and a component index
const FILES = {
  'components/Button.tsx': `export function Button({ label }: { label: string }) {
  return <button>{label}</button>
}
`,
  'components/index.ts': `export { Button } from './Button'
export * as icons from './icons'
`,
  'components/icons.tsx': `export const Star = () => <svg />
`,
  'data/jobs.ts': `export const jobs = [{ id: 'j1', title: 'Walk Rex' }]
export const people = ['Ann']
`,
  'screens/Example.tsx': `// Example screens.
import { Button, icons } from '../components'
import { jobs } from '../data/jobs'

const page = { padding: 24 }

/** A card around the jobs. */
function Card() {
  return <div>{jobs.map((j) => j.title)}</div>
}

/** First screen. */
export function Welcome() {
  return <div style={page}><Button label="Get started" /></div>
}

/** Second screen. */
export function Home() {
  return (
    <div style={page}>
      <Card />
      <icons.Star />
    </div>
  )
}
`,
  'screens/Example.md': '# Example\n',
  'screens/frames.tsx': `import type { FrameDef } from '@studio/types'
import { Home, Welcome } from './Example'
import notes from './Example.md?raw'

export const appFrames: FrameDef[] = [
  { id: 'app-welcome', title: 'default', page: 'Onboarding', group: 'Home', width: 390, render: () => <Welcome /> },
  { id: 'app-home', title: 'default', page: 'Home', group: 'Home', width: 390, notes, render: () => <Home /> },
]
`,
}
let dir, activity
const file = (f) => join(dir, f)
const frames = () => [...readFileSync(file('screens/frames.tsx'), 'utf8').matchAll(/id: '([^']+)'/g)].map((m) => ({ id: m[1], source: file('screens/frames.tsx') }))
const edit = (f, from, to) => {
  const src = readFileSync(file(f), 'utf8')
  assert.ok(src.includes(from), `${f} has ${from}`)
  writeFileSync(file(f), src.replace(from, to))
  return activity.change(file(f), frames).sort()
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds-activity-'))
  for (const [f, src] of Object.entries(FILES)) {
    mkdirSync(dirname(file(f)), { recursive: true })
    writeFileSync(file(f), src)
  }
  activity = createActivity(dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('an edit of one screen touches only its frame', () => {
  assert.deepEqual(edit('screens/Example.tsx', '<Card />', '<Card />\n      <p>New</p>'), ['app-home'])
  assert.deepEqual(edit('screens/Example.tsx', 'Get started', 'Start'), ['app-welcome'])
})

test('a helper reaches the screens that use it, in the same file', () => {
  assert.deepEqual(edit('screens/Example.tsx', 'j.title', 'j.title.toUpperCase()'), ['app-home'])
  assert.deepEqual(edit('screens/Example.tsx', 'padding: 24', 'padding: 32'), ['app-home', 'app-welcome'])
})

test('a shared component reaches every screen using it, through an index that re-exports it', () => {
  assert.deepEqual(edit('components/Button.tsx', '<button>', '<button type="button">'), ['app-welcome'])
  assert.deepEqual(edit('components/icons.tsx', '<svg />', '<svg width={16} />'), ['app-home'])
})

test('data reaches the screens that read it; a part nobody uses reaches nothing', () => {
  assert.deepEqual(edit('data/jobs.ts', 'Walk Rex', 'Walk Max'), ['app-home'])
  assert.deepEqual(edit('data/jobs.ts', "'Ann'", "'Bea'"), [])
})

test('an edit of a frame entry touches that frame; a new entry is touched too', () => {
  assert.deepEqual(edit('screens/frames.tsx', "title: 'default', page: 'Onboarding'", "title: 'first', page: 'Onboarding'"), ['app-welcome'])
  assert.deepEqual(edit('screens/frames.tsx', '\n]', "\n  { id: 'app-home-empty', title: 'empty', page: 'Home', render: () => <Home /> },\n]"), ['app-home-empty'])
})

test('notes imported by the frame list reach the frames that use them', () => {
  assert.deepEqual(edit('screens/Example.md', '# Example', '# Example screens'), ['app-home'])
})

test('a comment belongs to the declaration below it; a file header to nothing', () => {
  assert.deepEqual(edit('screens/Example.tsx', '/** Second screen. */', '/** Second screen: the jobs. */'), ['app-home'])
  assert.deepEqual(edit('screens/Example.tsx', '// Example screens.', '// Example screens, two of them.'), [])
})

test('a deleted module touches everything that imports it', () => {
  rmSync(file('data/jobs.ts'))
  assert.deepEqual(activity.change(file('data/jobs.ts'), frames).sort(), ['app-home'])
})

test('a statement at the top level touches the whole file', () => {
  assert.deepEqual(edit('screens/Example.tsx', 'const page = { padding: 24 }\n', "const page = { padding: 24 }\nconsole.log('loaded')\n"), ['app-home', 'app-welcome'])
})

test('declarations: comments go with the next declaration; template lines at column 0 stay inside theirs', () => {
  const { decls, exports, prelude } = declarations("import x from 'y'\n\n// about a\nexport const a = 1\nconst b = `\n# Title\nbody\n`\nexport default b\n")
  assert.deepEqual([...decls.keys()], ['a', 'b'])
  assert.equal(decls.get('a'), '// about a\nexport const a = 1\n')
  assert.match(decls.get('b'), /# Title\nbody\n`/)
  assert.deepEqual(Object.fromEntries(exports), { a: 'a', default: 'b' })
  assert.match(prelude, /^import x from 'y'/)
})
