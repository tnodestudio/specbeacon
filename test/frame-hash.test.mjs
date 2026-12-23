import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { frameHashes } from '../scripts/frame-hash.mjs'
import { loadProjectFrames } from '../scripts/load-frames.mjs'
import { MODULES } from '../scripts/project.mjs'
import { invalidateFrames, writeSpecIndex } from '../scripts/spec-index.mjs'

let dir
const write = (name, text) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
}
const FRAMES = `import logo from './assets/logo.png'
import './style.css'
export const frames = [
  { id: 'card', title: 'Card', width: 200, render: () => <div className="card" style={{ color: 'var(--t-ink)' }}>Card</div> },
  { id: 'badge', title: 'Badge', render: () => <span className="badge">B</span> },
  { id: 'logo', title: 'Logo', render: () => <img src={logo} alt="" /> },
  { id: 'broken', title: 'Broken', render: () => { throw new Error('needs a browser') } },
]
`
/** frames.tsx with `imports` and one frame per [id, JSX] pair */
const frames = (imports, ...list) => write('frames.tsx', `${imports}\nexport const frames = [\n${list.map(([id, jsx]) => `  { id: '${id}', title: '${id}', render: () => ${jsx} },`).join('\n')}\n]\n`)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds-hash-'))
  write('project.ts', "import { frames } from './frames'\nexport default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', frames }] }\n")
  write('frames.tsx', FRAMES)
  write('style.css', '.card { padding: 4px; }\n.badge { border-radius: var(--t-radius); }\n')
  write('generated/tokens.css', ':root { --t-ink: #111111; --t-radius: var(--t-base); --t-base: 4px; --t-unused: red; }\n')
  write('assets/logo.png', 'first picture')
  write('studio.json', '{ "title": "T" }\n')
  write('generated/tokens.index.json', '[]\n')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** What a build writes of the design: its index, and its report for `specbeacon publish`. */
const built = async () => {
  const before = process.env.STUDIO_PROJECT_DIR
  process.env.STUDIO_PROJECT_DIR = dir
  invalidateFrames()
  try {
    await writeSpecIndex(join(dir, 'dist'), { project: 'design', report: join(dir, 'report.json') })
    return ['dist/spec/index.json', 'report.json'].map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
  } finally {
    if (before === undefined) delete process.env.STUDIO_PROJECT_DIR
    else process.env.STUDIO_PROJECT_DIR = before
  }
}

/** keys whose hash differs after `change` */
const changedBy = async (change) => {
  const a = await frameHashes(dir)
  await change()
  const b = await frameHashes(dir)
  return [...a.keys()].filter((k) => a.get(k).hash !== b.get(k)?.hash).sort()
}

test('each frame that renders in Node gets a 16-digit hash, the same on every build', async () => {
  const a = await frameHashes(dir)
  assert.deepEqual([...a.keys()].sort(), ['app/badge', 'app/card', 'app/logo'])
  for (const h of a.values()) assert.match(`${h.hash} ${h.markup}`, /^[0-9a-f]{16} [0-9a-f]{16}$/)
  assert.deepEqual(await frameHashes(dir), a)
})

// The hashes are copied here on purpose: hosts keep every team's approvals by them, so a frame that did not change must
// give the same one in every version of specbeacon. A new value here clears those approvals.
test('hash is what it has always been, whatever the author writes in screen and look', async () => {
  write('style.css', "@import './more.css' screen;\n.card { padding: 4px; font-family: Brand; animation: spin 1s; background: url('./assets/logo.png'); }\n.other { color: red; }\n@keyframes spin { to { opacity: 0; } }\n")
  write('more.css', "@font-face { font-family: Brand; src: url('./assets/brand.woff2'); }\n@media (width > 600px) { .badge { border-radius: var(--t-radius); } }\n")
  write('assets/brand.woff2', 'font')
  const always = { 'app/card': 'b884894bcffeb0da', 'app/badge': '88323d8a1435afbf', 'app/logo': '92883de94e8499d1' }
  const hashes = async () => Object.fromEntries([...(await frameHashes(dir))].map(([k, h]) => [k, h.hash]))
  assert.deepEqual(await hashes(), always)
  write('frames.tsx', FRAMES.replaceAll("title: '", "screen: 'one', look: 'Phone, dark', title: '"))
  assert.deepEqual(await hashes(), always)
})

test('markup stays when only styles, tokens or fonts change, and is another when the text, the artboard or a picture does', async () => {
  const css = (color, picture = "'./assets/logo.png'") => write('style.css', `@font-face { font-family: Brand; src: url('./assets/brand.woff2'); }\n.card { color: ${color}; font-family: Brand; background: url(${picture}); }\n`)
  const data = (fill) => `"data:image/svg+xml,<svg fill='${fill}' transform='scale(2)' id='x'/>"`
  const card = (text, width) => write('frames.tsx', FRAMES.replace('>Card<', `>${text}<`).replace('width: 200', `width: ${width}`))
  write('assets/brand.woff2', 'font')
  css('red')
  let a = (await frameHashes(dir)).get('app/card')
  for (const [what, change, content] of [
    ['a rule', () => css('blue'), false],
    ['a token', () => write('generated/tokens.css', ':root { --t-ink: #222222; }\n'), false],
    ['a font', () => write('assets/brand.woff2', 'other font'), false],
    ['the text', () => card('Cart', 200), true],
    ['the artboard', () => card('Cart', 220), true],
    ['the file of a picture in the CSS', () => write('assets/logo.png', 'second picture'), true],
    ['a picture written into the CSS', () => css('blue', data('red')), true],
    ['the end of that picture', () => css('blue', data('red').replace("id='x'", "id='y'")), true],
  ]) {
    change()
    const b = (await frameHashes(dir)).get('app/card')
    assert.deepEqual([a.hash !== b.hash, a.markup !== b.markup], [true, content], what)
    a = b
  }
})

test('a rule changes the hash of the frames whose classes it names, and of no other', async () => {
  assert.deepEqual(await changedBy(() => write('style.css', '.card { padding: 4px; }\n.badge { border-radius: var(--t-radius); color: red; }\n')), ['app/badge'])
})

test('a token changes the hash of the frames that use it, also through another variable', async () => {
  const tokens = (base, ink, unused) => write('generated/tokens.css', `:root { --t-ink: ${ink}; --t-radius: var(--t-base); --t-base: ${base}; --t-unused: ${unused}; }\n`)
  assert.deepEqual(await changedBy(() => tokens('6px', '#111111', 'blue')), ['app/badge'])
  assert.deepEqual(await changedBy(() => tokens('6px', '#222222', 'blue')), ['app/card'])
})

test('a variable counts with the selector it is set under', async () => {
  write('style.css', '.light { --bg: #fff; }\n.dark { --bg: #000; }\n.card { background: var(--bg); }\n')
  frames('import "./style.css"', ['card', '<div className="light"><div className="card" /></div>'], ['plain', '<p>plain</p>'])
  assert.deepEqual(await changedBy(() => write('style.css', '.light { --bg: #000; }\n.dark { --bg: #fff; }\n.card { background: var(--bg); }\n')), ['app/card'])
})

test("an image changes the hash of the frame that shows it: imported, through the template's asset() helper, or by new URL", async () => {
  write('assets/b.png', 'other picture')
  write('ds.ts', "const assets = import.meta.glob('./assets/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>\nexport const asset = (name: string) => assets[`./assets/${name}`] ?? ''\n")
  const all = (name) =>
    frames(`import logo from './assets/logo.png'\nimport { asset } from './ds'`, ['imported', '<img src={logo} />'], ['helper', `<img src={asset('${name}')} />`], ['url', "<img src={new URL('./assets/logo.png', import.meta.url).href} />"], ['plain', '<p>plain</p>'])
  all('logo.png')
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/helper', 'app/imported', 'app/url'])
  assert.deepEqual(await changedBy(() => all('b.png')), ['app/helper'])
})

test('hashes do not depend on where the temporary files go', async () => {
  frames('', ['url', "<img src={new URL('./assets/logo.png', import.meta.url).href} />"], ['meta', '<p>{import.meta.url}</p>'])
  const a = await frameHashes(dir)
  const before = process.env.TMPDIR
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'ds-elsewhere-'))
  try {
    assert.deepEqual(await frameHashes(dir), a)
  } finally {
    rmSync(process.env.TMPDIR, { recursive: true, force: true })
    if (before === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = before
  }
})

test('stylesheets count in the order the frames import them', async () => {
  write('a.css', '.card { color: red; }\n')
  write('b.css', '.card { color: blue; }\n')
  frames("import './a.css'\nimport './b.css'", ['card', '<p className="card">c</p>'], ['plain', '<p>plain</p>'])
  assert.deepEqual(await changedBy(() => frames("import './b.css'\nimport './a.css'", ['card', '<p className="card">c</p>'], ['plain', '<p>plain</p>'])), ['app/card'])
})

test('an @import is followed with its condition, and a font changes the frames that use its family', async () => {
  write('style.css', "@import './fonts.css' screen;\n")
  write('fonts.css', "@font-face { font-family: Brand; src: url('./assets/brand.woff2'); }\n.card { font-family: brand; }\n")
  write('assets/brand.woff2', 'font v1')
  frames("import './style.css'", ['card', '<p className="card">c</p>'], ['plain', '<p>plain</p>'])
  assert.deepEqual(await changedBy(() => write('assets/brand.woff2', 'font v2')), ['app/card'])
  assert.deepEqual(await changedBy(() => write('style.css', "@import './fonts.css' print;\n")), ['app/card'])
})

test('rules count when they name the canvas around the frame, a @keyframes they use, or come after a quoted brace', async () => {
  write('style.css', '.q::before { content: "\\"{"; }\n.frame-body .card { animation: spin 1s; }\n@keyframes spin { to { color: var(--acc); } }\n')
  write('generated/tokens.css', ':root { --acc: red; }\n')
  frames("import './style.css'", ['card', '<p className="card">c</p>'], ['plain', '<p>plain</p>'])
  assert.deepEqual(await changedBy(() => write('generated/tokens.css', ':root { --acc: blue; }\n')), ['app/card'])
  assert.deepEqual(await changedBy(() => write('style.css', '.q::before { content: "\\"{"; }\n.frame-body .card { animation: spin 2s; }\n@keyframes spin { to { color: var(--acc); } }\n')), ['app/card'])
})

test('a CSS Module and a lazy component count like the rest', async () => {
  write('card.module.css', '.box { color: red; }\n.tag { color: red; }\n')
  write('late.tsx', 'export default function Late() { return <b>first</b> }\n')
  frames("import { lazy, Suspense } from 'react'\nimport s, { tag } from './card.module.css'\nconst Late = lazy(() => import('./late'))", ['module', '<div className={s.box}>m</div>'], ['named', '<div className={tag}>n</div>'], ['lazy', '<Suspense fallback={<i>wait</i>}><Late /></Suspense>'])
  assert.deepEqual(await changedBy(() => write('card.module.css', '.box { color: blue; }\n.tag { color: red; }\n')), ['app/module'])
  assert.deepEqual(await changedBy(() => write('card.module.css', '.box { color: blue; }\n.tag { color: blue; }\n')), ['app/named'])
  assert.deepEqual(await changedBy(() => write('late.tsx', 'export default function Late() { return <b>second</b> }\n')), ['app/lazy'])
})

test('the artboard is part of the hash', async () => {
  const one = (extra) => write('frames.tsx', `export const frames = [{ id: 'f', title: 'f', ${extra} render: () => <p>f</p> }]\n`)
  one('width: 200, height: 100,')
  assert.deepEqual(await changedBy(() => one('width: 200, height: 120,')), ['app/f'])
  assert.deepEqual(await changedBy(() => one('width: 200, height: 120, bare: true,')), ['app/f'])
})

test('frames whose render differs from run to run, or that share an id in one file, get no hash', async () => {
  frames('', ['random', '<i>{Math.random()}</i>'], ['same', '<p>s</p>'], ['twin', '<p>1</p>'], ['twin', '<p>2</p>'])
  assert.deepEqual([...(await frameHashes(dir)).keys()], ['app/same'])
})

test("the build's index carries both hashes or neither, and loading the frames still works", async () => {
  const loaded = await loadProjectFrames(dir)
  assert.deepEqual(loaded.frames.map((f) => f.id), ['card', 'badge', 'logo', 'broken'])
  const [index, report] = await built()
  const hashes = await frameHashes(dir)
  const own = (f) => Object.fromEntries(['hash', 'markup'].filter((k) => k in f).map((k) => [k, f[k]]))
  assert.deepEqual(report, {}) // one frame that does not render is a normal case
  assert.deepEqual(Object.fromEntries(index.frames.map((f) => [f.id, own(f)])), { card: hashes.get('app/card'), badge: hashes.get('app/badge'), logo: hashes.get('app/logo'), broken: {} })
})

test('every form of import.meta.glob counts: code files, as and query urls, raw text, lazy loaders, negations', async () => {
  write('icons/A.tsx', 'export default function A() { return <svg data-icon="a" /> }\n')
  write('assets/a.png', 'a v1')
  write('assets/skip.png', 'skip v1')
  write('notes/n.md', 'note v1')
  write('reg.ts', [
    "export const icons = import.meta.glob('./icons/*.tsx', { eager: true, import: 'default' })",
    "export const urls = import.meta.glob(['./assets/*.png', '!./assets/skip.png'], { eager: true, as: 'url' })",
    "export const raw = import.meta.glob('./notes/*.md', { eager: true, query: '?raw', import: 'default' })",
    "export const loaders = import.meta.glob('./icons/*.tsx')",
  ].join('\n'))
  frames(
    "import { lazy, Suspense } from 'react'\nimport { icons, urls, raw, loaders } from './reg'\nconst A = lazy(loaders['./icons/A.tsx'])",
    ['icons', '<div>{Object.values(icons).map((I, i) => <I key={i} />)}</div>'],
    ['urls', '<div>{Object.entries(urls).map(([k, u]) => <img key={k} alt={k} src={u} />)}</div>'],
    ['raw', '<pre>{Object.values(raw).join()}</pre>'],
    ['lazy', '<Suspense fallback={<i>wait</i>}><A /></Suspense>'],
  )
  assert.deepEqual(await changedBy(() => write('icons/A.tsx', 'export default function A() { return <svg data-icon="b" /> }\n')), ['app/icons', 'app/lazy'])
  assert.deepEqual(await changedBy(() => write('assets/a.png', 'a v2')), ['app/urls'])
  assert.deepEqual(await changedBy(() => (write('assets/skip.png', 'skip v2'), write('assets/.hidden.png', 'dotfile'))), [])
  assert.deepEqual(await changedBy(() => write('notes/n.md', 'note v2')), ['app/raw'])
})

test("a file's glob leaves the file itself out, as Vite does", async () => {
  write('icons/A.tsx', 'export default function A() { return <svg /> }\n')
  write('icons/index.ts', "export const all = import.meta.glob('./*', { eager: true })\n")
  frames("import { all } from './icons'", ['keys', '<p data-k={Object.keys(all).join()} />'], ['expected', '<p data-k="./A.tsx" />'])
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/keys'), h.get('app/expected'))
})

test('a glob or new URL that cannot be followed stops the hashing', async () => {
  frames("const dirName = 'assets'\nconst all = import.meta.glob(`./${dirName}/*`)", ['f', '<p>{Object.keys(all).length}</p>'])
  await assert.rejects(frameHashes(dir), /frames\.tsx: import\.meta\.glob\(.*cannot be followed/)
  frames("const n = 'logo'", ['f', '<img src={new URL(`./assets/${n}.png`, import.meta.url).href} />'])
  await assert.rejects(frameHashes(dir), /frames\.tsx: new URL\(.*names its file at run time/)
})

test('a remote @import counts as written, and one that names no file stops the hashing', async () => {
  write('style.css', '@import url(//fonts.example/a.css);\n@import url("data:text/css,b{}");\n.card { padding: 1px; }\n')
  frames("import './style.css'", ['card', '<p className="card">c</p>'])
  assert.deepEqual(await changedBy(() => write('style.css', '@import url(//fonts.example/b.css);\n@import url("data:text/css,b{}");\n.card { padding: 1px; }\n')), ['app/card'])
  write('style.css', "@import './gone.css';\n")
  await assert.rejects(frameHashes(dir), /style\.css: @import "\.\/gone\.css" names no file/)
})

test('hashes do not depend on where the project or its packages sit, or on line endings', async () => {
  write('style.css', "@import '@fontsource/roboto/400.css';\n.card {\n  padding: 1px;\n}\n")
  frames("import './style.css'", ['card', '<p className="card" style={{ fontFamily: "Roboto" }}>c</p>'])
  const a = await frameHashes(dir)
  const deeper = join(mkdtempSync(join(tmpdir(), 'ds-deeper-')), 'a', 'b')
  cpSync(dir, deeper, { recursive: true })
  try {
    assert.deepEqual(await frameHashes(deeper), a)
  } finally {
    rmSync(dirname(dirname(deeper)), { recursive: true, force: true })
  }
  write('style.css', "@import '@fontsource/roboto/400.css';\r\n.card {\r\n    padding: 1px;\r\n}\r\n")
  assert.deepEqual(await frameHashes(dir), a)
})

test('escaped class names, @layer order, the studio around the canvas, bare frames and url() in a variable count', async () => {
  const css = (layers, pad, margin) => write('style.css', `@layer ${layers};\n.\\32 xl\\:p { padding: ${pad}; }\n.q::before { content: "/*"; }\n.studio .card { --hero: url(./assets/logo.png); background: var(--hero); }\n.z::after { content: "*/"; }\n.is-bare .b { margin: ${margin}; }\n`)
  css('base, top', '1px', '1px')
  write('frames.tsx', "import './style.css'\nexport const frames = [\n  { id: 'card', title: 'card', render: () => <p className=\"card 2xl:p\">c</p> },\n  { id: 'bare', title: 'bare', bare: true, render: () => <i className=\"b\">b</i> },\n  { id: 'plain', title: 'plain', render: () => <i className=\"b\">p</i> },\n]\n")
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/card'])
  assert.deepEqual(await changedBy(() => css('base, top', '2px', '1px')), ['app/card'])
  assert.deepEqual(await changedBy(() => css('base, top', '2px', '2px')), ['app/bare'])
  assert.deepEqual(await changedBy(() => css('top, base', '2px', '2px')), ['app/bare', 'app/card', 'app/plain'])
})

test('mentions of a glob or new URL in comments or strings change nothing, nor does a URL that names no file', async () => {
  frames(
    "// we avoid import.meta.glob(pattern) here\n/** and new URL(path, import.meta.url) */\nconst folder = new URL('.', import.meta.url).href\nconst self = new URL(import.meta.url).href",
    ['text', '<p title="import.meta.glob(x)">Don\'t {folder.length > 0 && self.length > 0 ? "ok" : ""}</p>'],
  )
  assert.deepEqual([...(await frameHashes(dir)).keys()], ['app/text'])
})

test('import.meta.url and new URL(..., import.meta.url) in a string stay text; in a template literal ${ } they count', async () => {
  write('notes/a.txt', 'load "logo.png" with import.meta.url')
  // each frame is drawn the same as the one after it, whose text does not spell the call out
  frames(
    "const notes = import.meta.glob('./notes/*.txt', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>\nconst m = 'import.meta'",
    ['quoted', `<p title="uses import.meta.url">{"see new URL('./assets/logo.png', import.meta.url)"}</p>`],
    ['spelled', `<p title={\`uses \${m}.url\`}>{\`see new URL('./assets/logo.png', \${m}.url)\`}</p>`],
    ['raw', "<p>{notes['./notes/a.txt']}</p>"],
    ['rawSpelled', '<p>{`load "logo.png" with ${m}.url`}</p>'],
    ['meta', '<p>{`at ${import.meta.url}`}</p>'],
    ['metaSpelled', '<p>at file:///@project/frames.tsx</p>'],
    ['template', "<div style={{ backgroundImage: `url(${new URL('./assets/logo.png', import.meta.url).href})` }} />"],
  )
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/quoted'), h.get('app/spelled'))
  assert.deepEqual(h.get('app/raw'), h.get('app/rawSpelled'))
  assert.deepEqual(h.get('app/meta'), h.get('app/metaSpelled'))
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/template'])
  frames("const n = 'logo'", ['f', '<div style={{ backgroundImage: `url(${new URL(`./assets/${n}.png`, import.meta.url).href})` }} />'])
  await assert.rejects(frameHashes(dir), /frames\.tsx: new URL\(.*names its file at run time/)
})

test('new URL counts a file named from its folder without ./, or with a ?query or #hash, as Vite does', async () => {
  frames(
    '',
    ['bare', "<img src={new URL('assets/logo.png', import.meta.url).href} />"],
    ['query', "<img src={new URL('./assets/logo.png?v=1#top', import.meta.url).href} />"],
    // Vite's root is the studio, so /assets/... is not the project's file; a folder is no file either
    ['root', "<img src={new URL('/assets/logo.png', import.meta.url).href} />"],
    ['folder', "<p>{new URL('assets/', import.meta.url).href}</p>"],
  )
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/bare', 'app/query'])
})

test('a stylesheet imported ?inline counts the sheets it @imports and the files its url()s load; ?raw is its text only', async () => {
  write('s.css', "@import './t.css';\n.x { background: url(./assets/logo.png) }\n")
  write('t.css', '.t { color: red }\n')
  frames("import inline from './s.css?inline'\nimport raw from './s.css?raw'", ['inline', '<style>{inline}</style>'], ['raw', '<style>{raw}</style>'])
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/inline'])
  assert.deepEqual(await changedBy(() => write('t.css', '.t { color: blue }\n')), ['app/inline'])
})

test("a package's stylesheet is found as Vite finds it: exports under the style condition, else the style field", async () => {
  const pkg = (name, json, files) => {
    write(`node_modules/${name}/package.json`, JSON.stringify({ name, ...json }))
    for (const [f, text] of Object.entries(files)) write(`node_modules/${name}/${f}`, text)
  }
  pkg('fieldcss', { main: 'index.js', style: 'dist/style.css' }, { 'index.js': 'module.exports = 1\n', 'dist/style.css': '.card { color: red }\n' })
  pkg('condcss', { exports: { '.': { style: './dist/c.css', require: './index.js', default: './index.js' }, './theme.css': './dist/theme.css' } }, { 'index.js': 'module.exports = 1\n', 'dist/c.css': '.badge { color: red }\n', 'dist/theme.css': '.card { margin: 0 }\n' })
  pkg('jsonly', { main: 'index.js' }, { 'index.js': 'module.exports = 1\n' })
  write('style.css', "@import 'fieldcss';\n@import 'condcss';\n@import 'condcss/theme.css';\n")
  frames("import './style.css'", ['card', '<p className="card">c</p>'], ['badge', '<p className="badge">b</p>'], ['plain', '<p>plain</p>'])
  assert.deepEqual(await changedBy(() => write('node_modules/fieldcss/dist/style.css', '.card { color: blue }\n')), ['app/card'])
  assert.deepEqual(await changedBy(() => write('node_modules/condcss/dist/c.css', '.badge { color: blue }\n')), ['app/badge'])
  assert.deepEqual(await changedBy(() => write('node_modules/condcss/dist/theme.css', '.card { margin: 1px }\n')), ['app/card'])
  write('style.css', "@import 'jsonly';\n")
  await assert.rejects(frameHashes(dir), /style\.css: @import "jsonly" names node_modules\/jsonly\/index\.js, which is not a stylesheet/)
})

test('hashes and messages are the same when the project folder is reached through a symlink', async () => {
  frames('', ['meta', '<p>{import.meta.url}</p>'], ['url', "<img src={new URL('./assets/logo.png', import.meta.url).href} />"])
  const a = await frameHashes(dir)
  const link = join(mkdtempSync(join(tmpdir(), 'ds-link-')), 'design')
  symlinkSync(dir, link, 'junction')
  try {
    assert.deepEqual(await frameHashes(link), a)
    frames("const n = 'logo'", ['f', '<img src={new URL(`./assets/${n}.png`, import.meta.url).href} />'])
    await assert.rejects(frameHashes(link), /\] frames\.tsx: new URL/)
  } finally {
    rmSync(dirname(link), { recursive: true, force: true })
  }
})

test("a CSS Module may name a class like a keyword, and raw HTML's unquoted classes count", async () => {
  write('m.module.css', '.switch { color: red; }\n.new { color: red; }\n.ok { color: red; }\n')
  write('style.css', '.deep { color: red; }\n')
  frames("import './style.css'\nimport s, { ok } from './m.module.css'", ['mod', '<p className={`${s.switch} ${s.new} ${ok}`}>m</p>'], ['raw', '<div dangerouslySetInnerHTML={{ __html: "<i class=deep>x</i>" }} />'])
  assert.deepEqual(await changedBy(() => write('m.module.css', '.switch { color: blue; }\n.new { color: red; }\n.ok { color: red; }\n')), ['app/mod'])
  assert.deepEqual(await changedBy(() => write('style.css', '.deep { color: blue; }\n')), ['app/raw'])
})

test('a glob pattern this cannot match the way Vite does stops the hashing; node_modules are left out like Vite', async () => {
  write('icons/a.ts', 'export default 1\n')
  write('icons/node_modules/x/b.ts', 'export default 2\n')
  write('reg.ts', "export const all = import.meta.glob('./icons/**/*.ts', { eager: true, import: 'default' })\n")
  frames("import { all } from './reg'", ['keys', '<p data-k={Object.keys(all).join()} />'], ['expected', '<p data-k="./icons/a.ts" />'])
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/keys'), h.get('app/expected'))
  write('reg.ts', "export const all = import.meta.glob('./icons/[ab].ts', { eager: true })\n")
  await assert.rejects(frameHashes(dir), /import\.meta\.glob\(.*cannot be followed/)
})

test("a glob's negative pattern may start with **, as Vite allows", async () => {
  write('assets/skip.png', 'skip v1')
  write('reg.ts', "export const all = import.meta.glob(['./assets/*.png', '!**/skip.png'], { eager: true, query: '?url', import: 'default' })\n")
  frames("import { all } from './reg'", ['keys', '<p data-k={Object.keys(all).join()} />'], ['expected', '<p data-k="./assets/logo.png" />'])
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/keys'), h.get('app/expected'))
  assert.deepEqual(await changedBy(() => write('assets/skip.png', 'skip v2')), [])
})

test('new URL takes a backtick path without ${ } like a quoted one', async () => {
  frames('', ['tick', '<img src={new URL(`./assets/logo.png`, import.meta.url).href} />'], ['root', '<img src={new URL(`/assets/logo.png`, import.meta.url).href} />'])
  assert.deepEqual(await changedBy(() => write('assets/logo.png', 'second picture')), ['app/tick'])
})

test('an imported file of any type Vite takes as an asset counts, whatever the case of its extension', async () => {
  write('assets/Hero.PNG', 'hero v1')
  write('assets/clip.flac', 'clip v1')
  frames("import hero from './assets/Hero.PNG'\nimport clip from './assets/clip.flac'", ['hero', '<img src={hero} />'], ['clip', '<audio src={clip} />'])
  assert.deepEqual(await changedBy(() => write('assets/Hero.PNG', 'hero v2')), ['app/hero'])
  assert.deepEqual(await changedBy(() => write('assets/clip.flac', 'clip v2')), ['app/clip'])
})

test('import.meta.env counts in code only: a mention in a string stays text', async () => {
  frames('', ['env', '<p title="reads import.meta.env">{import.meta.env.MODE}</p>'], ['expected', '<p title="reads import.meta.env">production</p>'])
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/env'), h.get('app/expected'))
  assert.deepEqual((await loadProjectFrames(dir)).frames.map((f) => f.id), ['env', 'expected'])
})

test('a frame whose render() calls hooks gets a hash: the canvas draws render as a component', async () => {
  frames("import { useState } from 'react'", ['hooks', '<p>{useState(1)[0]}</p>'], ['plain', '<p>1</p>'])
  const h = await frameHashes(dir)
  assert.deepEqual(h.get('app/hooks'), h.get('app/plain'))
})

test("packages come from the studio's install first, as on the canvas: a workspace's own React does not break hooks", async () => {
  cpSync(join(MODULES, 'react'), join(dir, 'node_modules', 'react'), { recursive: true })
  // a package only the workspace has is still found
  write('node_modules/only-here/package.json', '{ "name": "only-here", "main": "index.js" }\n')
  write('node_modules/only-here/index.js', "module.exports = 'here'\n")
  frames("import { useState } from 'react'\nimport here from 'only-here'\nconst C = () => <p>{useState(1)[0]}</p>", ['hooks', '<C />'], ['plain', '<p>1</p>'], ['here', '<p>{here}</p>'])
  const h = await frameHashes(dir)
  assert.deepEqual([...h.keys()].sort(), ['app/here', 'app/hooks', 'app/plain'])
  assert.deepEqual(h.get('app/hooks'), h.get('app/plain'))
})

test('the build tells publish when no frame has a hash, why, and in which file', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const fine = ['f', '<p>f</p>']
  const first = String.raw`^none of the frames has a hash; the first, app\/a in frames\.tsx, `
  // [frames.tsx, why, the frames in the index]
  for (const [imports, list, why, ids] of [
    ["import './gone'", [fine], /^the design's code could not be run: frames\.tsx:1: Could not resolve "\.\/gone"/, []],
    ['const t = document.title', [fine], /^the design's code could not be run: frames\.tsx: document is not defined$/, []],
    ["throw new Error('')", [fine], /^the design's code could not be run: frames\.tsx: an error without a message$/, []],
    ["import './style.css'", [fine], /^style\.css: @import "\.\/gone\.css" names no file$/, ['f']],
    ['', [['a', '<p>{document.title}</p>'], ['b', '<i>{Math.random()}</i>']], new RegExp(`${first}does not render in Node: frames\\.tsx: document is not defined$`), ['a', 'b']],
    ["const n = 'logo'", [['f', '<img src={new URL(`./assets/${n}.png`, import.meta.url).href} />']], /^frames\.tsx: new URL\(`\.\/assets\/\$\{n\}\.png`.*names its file at run time/, ['f']],
    ['', [['a', '<i>{Math.random()}</i>']], new RegExp(`${first}is drawn differently each time$`), ['a']],
    ['', [['a', '<p>1</p>'], ['a', '<p>2</p>']], new RegExp(`${first}has the id of another frame in its file$`), ['a', 'a']],
    ["import './style.css'", [], /^undefined$/, []],
  ]) {
    write('style.css', "@import './gone.css';\n")
    frames(imports, ...list)
    const [index, report] = await built()
    assert.deepEqual(index.frames.map((f) => [f.id, f.hash]), ids.map((id) => [id, undefined]), imports)
    assert.match(String(report.why), why)
  }
  assert.match(warn.mock.calls.map((c) => c.arguments.join(' ')).join('\n'), /frames could not be hashed in Node \(frames\.tsx: new URL\(/)
})

test('after three frames run out of time, the others get a tenth of it', async () => {
  const slow = "lazy(() => new Promise((r) => setTimeout(() => r({ default: () => <b>slow</b> }), 150)))"
  frames(`import { lazy, Suspense } from 'react'\nconst Slow = ${slow}`, ['slow', '<Suspense fallback={<i>wait</i>}><Slow /></Suspense>'])
  assert.deepEqual([...(await frameHashes(dir, { timeout: 600 })).keys()], ['app/slow'])
  frames(`import { lazy, Suspense } from 'react'\nconst Never = lazy(() => new Promise(() => {}))\nconst Slow = ${slow}`, ...['n1', 'n2', 'n3'].map((id) => [id, '<Suspense fallback={<i>wait</i>}><Never /></Suspense>']), ['slow', '<Suspense fallback={<i>wait</i>}><Slow /></Suspense>'])
  assert.deepEqual([...(await frameHashes(dir, { timeout: 600 })).keys()], [])
})

test('a frame with a part that throws, or that does not finish in time, gets no hash', async () => {
  frames(
    "import { lazy, Suspense } from 'react'\nconst Bad = () => { throw new Error('needs a browser') }\nconst Never = lazy(() => new Promise(() => {}))",
    ['bad', '<Suspense fallback={<i>wait</i>}><Bad /></Suspense>'],
    ['never', '<Suspense fallback={<i>wait</i>}><Never /></Suspense>'],
    ['fine', '<p>fine</p>'],
  )
  assert.deepEqual([...(await frameHashes(dir, { timeout: 300 })).keys()], ['app/fine'])
})

test('a rule counts for the frames that have the elements, parts and attributes its selector names', async () => {
  const rule = async (selector) => {
    write('style.css', `${selector} { color: red; }\n`)
    return (await changedBy(() => write('style.css', `${selector} { color: blue; }\n`))).map((k) => k.slice(4)).join(' ')
  }
  frames(
    "import './style.css'",
    ['form', '<form className="ui"><input type="file" required aria-label="a b" /></form>'],
    ['fold', '<details className="ui"><summary className="tab">More</summary></details>'],
    ['list', '<ul className="ui thẻ [&>li]:p"><li aria-current="page"><svg><linearGradient /></svg></li></ul>'],
  )
  const all = 'fold form list'
  for (const [selector, has] of [
    ['p', ''],
    ['.ui li', 'list'],
    ['body div > .ui', all],
    ['* + *', all],
    ['.ui linearGradient', 'list'],
    ['svg|a, *|li', 'list'],
    ['::file-selector-button', 'form'],
    ['.ui ::-webkit-details-marker', 'fold'],
    ['input[type="checkbox"]', ''],
    ['input[type=FILE i]', 'form'],
    ['.ui [aria-label="a b"][required]', 'form'],
    ['.ui [aria-label="a\\20 b"]', 'form'],
    ['.ui::before', all],
    ['li[aria-current="page"]', 'list'],
    ['.ui [aria-keyshortcuts="a]"]::after', ''],
    // the page may set an attribute on what is around the frame
    ['[data-theme="dark"] .ui', all],
    ['[data-theme="dark"]', all],
    [':root[data-theme="dark"]', all],
    ['body[data-theme] > div[data-theme]', all],
    [':is([data-theme], .none) .ui', all],
    ['.ui:is(.none, .tab)', 'fold'],
    ['.ui:has(> .tab, li)', 'fold list'],
    ['.ui:has(.none)', ''],
    ['.ui:not(.none)', all],
    ['.none, summary', 'fold'],
    ['.ui #any', all],
    ['.thẻ', 'list'],
    ['.\\[\\&\\>li\\]\\:p', 'list'],
  ])
    assert.equal(await rule(selector), has, selector)

  const list = (selector) => write('style.css', `${selector} { color: red; }\n`)
  list('.ui li, .gone')
  assert.deepEqual(await changedBy(() => list('.ui li, .other > p')), [])
})
