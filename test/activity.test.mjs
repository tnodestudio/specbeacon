import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { createActivity, createActivityLog, declarations } from '../scripts/activity.mjs'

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

// a frame list that builds its ids with helpers (`login-${id}`), as agents write them: the entries hold only the end
// of the id and the title. The frames come as the project has them (scripts/load-frames.mjs): id, title, and the
// module and top-level variable that hold them.
const HELPERS = {
  'screens/login/LogIn.tsx': `export function LogIn({ email = '', error = '', platform = 'web' }: { email?: string; error?: string; platform?: string }) {
  return <form data-platform={platform}><input value={email} />{error && <p>{error}</p>}</form>
}
`,
  'screens/login/data.ts': `export const email = 'ann@example.com'
export const unused = 'nobody reads this'
`,
  'screens/login/frames.tsx': `import type { ReactNode } from 'react'
import type { FrameDef } from '@studio/types'
import { LogIn } from './LogIn'
import { email } from './data'

/** Makes the frames of one section. */
const section = (name: string) => (id: string, title: string, render: () => ReactNode): FrameDef => ({ id: \`login-\${id}\`, title, page: 'Log In', section: name, render })
const filled = () => <LogIn email={email} />
const page = section('Page')
const errors = section('Errors')

export const logInFrames: FrameDef[] = [
  page('open', 'As it opens', () => <LogIn />),
  page('filled', 'Filled', () => filled()),
  errors('wrong', 'Wrong password', () => (
    <LogIn error="wrong" />
  )),
]

/** One frame per platform: ids and titles made at run time. */
export const platformFrames: FrameDef[] = ['ios', 'android'].map((p) => ({ id: \`login-\${p}\`, title: p.toUpperCase(), page: 'Log In', render: () => <LogIn platform={p} /> }))
`,
}
const LIST = 'screens/login/frames.tsx'
let table
const helperFrames = () => table.map(([id, title, decl]) => ({ id, title, decl, source: file(LIST) }))
const helperEdit = (f, from, to) => {
  const src = readFileSync(file(f), 'utf8')
  assert.ok(src.includes(from), `${f} has ${from}`)
  writeFileSync(file(f), src.replace(from, to))
  return activity.change(file(f), helperFrames).sort()
}
const withHelpers = () => {
  for (const [f, src] of Object.entries(HELPERS)) {
    mkdirSync(dirname(file(f)), { recursive: true })
    writeFileSync(file(f), src)
  }
  table = [
    ['login-open', 'As it opens', 'logInFrames'],
    ['login-filled', 'Filled', 'logInFrames'],
    ['login-wrong', 'Wrong password', 'logInFrames'],
    ['login-ios', 'IOS', 'platformFrames'],
    ['login-android', 'ANDROID', 'platformFrames'],
  ]
  activity = createActivity(dir)
}

test('helper-built ids: an entry is found by the end of its id and its title', () => {
  withHelpers()
  assert.deepEqual(helperEdit('screens/login/data.ts', 'ann@example.com', 'bea@example.com'), ['login-filled'])
  assert.deepEqual(helperEdit(LIST, 'error="wrong"', 'error="wrong" key="w"'), ['login-wrong'])
  assert.deepEqual(helperEdit('screens/login/data.ts', 'nobody reads this', 'still nobody'), [])
})

test('helper-built ids: a shared component reaches every frame, those made at run time too', () => {
  withHelpers()
  assert.deepEqual(helperEdit('screens/login/LogIn.tsx', '<form ', '<form noValidate '), ['login-android', 'login-filled', 'login-ios', 'login-open', 'login-wrong'])
})

test('helper-built ids: an entry that cannot be found is the declaration holding the frame', () => {
  withHelpers()
  assert.deepEqual(helperEdit(LIST, 'platform={p} />', 'platform={p} email="x" />'), ['login-android', 'login-ios'])
})

test('helper-built ids: a new entry is touched, and a renamed one', () => {
  withHelpers()
  table.push(['login-empty', 'Both fields empty', 'logInFrames'])
  assert.deepEqual(helperEdit(LIST, '\n]\n', "\n  errors('empty', 'Both fields empty', () => <LogIn error=\"empty\" />),\n]\n"), ['login-empty'])
  table[1][1] = 'Filled in'
  assert.deepEqual(helperEdit(LIST, "'Filled'", "'Filled in'"), ['login-filled'])
})

test('helper-built ids: a helper body naming the end of the id and the title is not the entry', () => {
  withHelpers()
  // as in an email list: the helper makes one frame per device, its title chosen from the device
  writeFileSync(
    file(LIST),
    readFileSync(file(LIST), 'utf8') +
      "\nconst device = (id: string, d: string): FrameDef => ({ id: `login-${id}-${d}`, title: d === 'phone' ? 'Phone' : 'Tablet', render: () => <LogIn platform={d} /> })\n\nexport const deviceFrames: FrameDef[] = [device('open', 'phone'), device('open', 'tablet')]\n",
  )
  activity = createActivity(dir)
  table.push(['login-open-phone', 'Phone', 'deviceFrames'], ['login-open-tablet', 'Tablet', 'deviceFrames'])
  assert.deepEqual(helperEdit(LIST, "device('open', 'tablet')]", "device('open', 'tablet'), device('filled', 'phone')]"), ['login-open-phone', 'login-open-tablet'])
})

test('activity log: each event gets a distinct, increasing time; a page asks for the events after the last it saw', () => {
  const log = createActivityLog(3)
  const sent = ['a', 'b', 'c', 'd'].map((path) => log.add({ at: 0, path, kind: 'change', frames: [] }))
  assert.ok(sent.every((e, i) => i === 0 || e.at > sent[i - 1].at))
  // a page that saw nothing yet gets no old events, only the time to ask from next
  const first = log.since(null)
  assert.deepEqual(first.events, [])
  assert.ok(first.now >= sent[3].at)
  // the last 3 are kept
  assert.deepEqual(log.since(0).events.map((e) => e.path), ['b', 'c', 'd'])
  assert.deepEqual(log.since(sent[2].at).events.map((e) => e.path), ['d'])
  assert.deepEqual(log.since(first.now).events, [])
})
