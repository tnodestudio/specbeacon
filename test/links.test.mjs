import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { injectSpec } from '../scripts/frame-spec.mjs'
import { absoluteLinks } from '../scripts/sections.mjs'
import { frameList, frameSpecFor, indexWarning, sectionSpec, writeSectionPages, writeSpecIndex } from '../scripts/spec-index.mjs'

const ORIGIN = 'https://studio.example'
// every studio link a spec can carry: a link line or the Page line's section link, a frame entry and its spec, and an
// entry in a list of pages or sections (whose name may hold ": /s/" itself: the link is the last one on the line)
const LINK = /(link: |`: |\(spec: |^- (?!\*\*|Page: ).*: )(https?:\/\/[^/\s]+)?\/[fs]\//gm

/** The studio links in a spec (above code blocks, which hold the frame's code, not links), each as written. */
const links = (md) => [...md.split(/^```/m)[0].matchAll(LINK)].map((m) => m[0])

// a workspace whose design project has pages, sections, a frame whose code holds a path that looks like a link and
// one the spec scanner cannot read,
// and which was deployed before: neither that deploy's address nor STUDIO_ORIGIN may reach the build
let ws
let dir
let dist
let files
let pages
let list
before(async () => {
  ws = mkdtempSync(join(tmpdir(), 'ds-links-'))
  dir = join(ws, 'design')
  dist = join(ws, 'dist')
  const write = (name, text) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  write('project.ts', "import { frames } from './screens/frames'\nexport default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', frames }] }\n")
  // in screens/, where the spec scanner reads frames from, so they get full specs with their code
  write(
    'screens/frames.tsx',
    `const later = ['la', 'ter'].join('')

function Launch() {
  return <a href="/f/app/home">Go</a>
}

export const frames = [
  { id: 'launch', title: 'Launch', page: 'App', section: 'Launch (beta)', notes: '  # Launch\\n\\nOpens /f/app/home after a second.\\nAnd a second line.', render: () => <Launch /> },
  { id: 'home', title: 'Home', page: 'App', render: () => <div>Home</div> },
  // an id computed at run time: the scanner cannot read it, so this frame gets the short spec
  { id: later, title: 'Later', page: 'More', section: 'Soon: /s/x', render: () => <div>Later</div> },
]
`,
  )
  write('generated/tokens.index.json', '[]')
  write('../.design-studio/deploy.json', JSON.stringify({ url: 'https://deployed.example' }))
  const prev = { dir: process.env.STUDIO_PROJECT_DIR, origin: process.env.STUDIO_ORIGIN }
  process.env.STUDIO_PROJECT_DIR = dir
  process.env.STUDIO_ORIGIN = 'https://origin.example'
  try {
    // what the build writes: the index, the section pages, and each frame's spec (vite.config.ts)
    const index = await writeSpecIndex(dist, { project: 'design' })
    writeSectionPages(dist, index, '<html><head><title>x</title></head><body></body></html>', injectSpec)
    list = await frameList('design', '')
    for (const f of list.frames) {
      const s = await frameSpecFor('design', f.file, f.id, '', undefined, list)
      mkdirSync(join(dist, 'f', f.file), { recursive: true })
      writeFileSync(join(dist, 'f', f.file, `${f.id}.md`), s.markdown)
    }
  } finally {
    for (const [k, v] of [['STUDIO_PROJECT_DIR', prev.dir], ['STUDIO_ORIGIN', prev.origin]])
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
  const read = (ext) =>
    readdirSync(dist, { recursive: true })
      .filter((f) => f.endsWith(ext))
      .map((f) => [f, readFileSync(join(dist, f), 'utf8')])
  files = read('.md')
  pages = read('.html')
})
after(() => rmSync(ws, { recursive: true, force: true }))

test('a build carries no host: the index and every frame and section spec link relatively', () => {
  const names = files.map(([f]) => f).sort()
  assert.deepEqual(names, [
    'f/app/home.md',
    'f/app/later.md',
    'f/app/launch.md',
    's/app.md',
    's/app/app.md',
    's/app/app/launch-beta.md',
    's/app/more.md',
    's/app/more/soon-s-x.md',
  ])
  // the frame the scanner could not read has the short spec, whose Page line carries the section link
  assert.match(files.find(([f]) => f === 'f/app/later.md')[1], /^- Page: More \/ Soon: \/s\/x \(section link: \/s\/app\/more\/soon-s-x\)$/m)
  for (const [f, md] of files) {
    const found = links(md)
    assert.ok(found.length, `${f} has links`)
    for (const l of found) assert.doesNotMatch(l, /https?:/, `${f}: ${l}`)
  }
  const index = readFileSync(join(dist, 'spec', 'index.json'), 'utf8')
  assert.doesNotMatch(index, /https?:\/\/[^"]*\/[fs]\//)
  assert.doesNotMatch(files.map(([, md]) => md).join('\n'), /deployed\.example|origin\.example/)
  // the pages that embed those specs
  assert.ok(pages.length)
  for (const [f, html] of pages) assert.doesNotMatch(html, /https?:\/\/[^\s"<]*\/[fs]\/|deployed\.example|origin\.example/, f)
})

test('a page holds its spec as it is written, and one root, whatever the title and the code have in them', () => {
  const text = "'$' + price, $& $` $1 $$"
  const page = injectSpec('<html><head><title>x</title></head><body class="a"><div id="root"></div></body></html>', { title: text, markdown: text }, '/f/app/price.md')
  assert.equal(page.match(/<div id="root">/g).length, 1)
  assert.ok(page.includes(`<title>${text} · Design Studio</title>`))
  assert.ok(page.includes('<body class="a">\n'))
  assert.ok(page.includes(`<pre>${text.replace('&', '&amp;')}</pre>`))
})

test('absoluteLinks gives every studio link the host, and leaves notes, code and hosted links alone', () => {
  for (const [f, md] of files) {
    const out = absoluteLinks(md, ORIGIN)
    const found = links(out)
    assert.equal(found.length, links(md).length, f)
    for (const l of found) assert.ok(l.includes(`${ORIGIN}/`), `${f}: ${l}`)
    // nothing but the links changed
    assert.equal(out.replaceAll(`${ORIGIN}/`, '/'), md, f)
    // the frame's code and its notes keep their path
    if (f.endsWith('launch.md') || f.endsWith('launch-beta.md')) assert.match(out, /\/f\/app\/home after a second/)
    if (f === 'f/app/launch.md') assert.match(out, /href="\/f\/app\/home"/)
    // links that have a host already are left as they are
    assert.equal(absoluteLinks(out, 'https://other.example'), out, f)
  }
})

test('absoluteLinks on a section spec built with a host, and with no host given, changes nothing', () => {
  const index = JSON.parse(readFileSync(join(dist, 'spec', 'index.json'), 'utf8'))
  const md = sectionSpec(index, 'app', 'app')
  assert.equal(absoluteLinks(md, ''), md)
  assert.equal(absoluteLinks(md, ORIGIN), sectionSpec(index, 'app', 'app', ORIGIN))
})

test('the studio copy of absoluteLinks (src/studio/sections.ts) is the same code as scripts/sections.mjs', () => {
  const body = (file) => {
    const s = readFileSync(new URL(file, import.meta.url), 'utf8')
    return s.slice(s.indexOf('export function absoluteLinks')).replace(': string, origin: string', ', origin')
  }
  assert.equal(body('../src/studio/sections.ts'), body('../scripts/sections.mjs'))
})

test('the written index keeps the first line of each frame\u2019s notes; the frame list and the frame spec keep them whole', async () => {
  const index = JSON.parse(readFileSync(join(dist, 'spec', 'index.json'), 'utf8'))
  assert.deepEqual(index.notes, { launch: 'Opens /f/app/home after a second.' })
  assert.match(list.notes.launch, /^  # Launch\n\nOpens .*\nAnd a second line\.$/)
  assert.match(files.find(([f]) => f === 'f/app/launch.md')[1], /And a second line\./)
  assert.match(sectionSpec(index, 'app', 'app'), /^  Opens \/f\/app\/home after a second\.$/m)
})

test('indexWarning is silent below 80 % of a limit and names size, limit and consequence from there', () => {
  assert.equal(indexWarning(3_999_999 * 0.8, 3999), '')
  assert.match(indexWarning(3_200_000, 10), /spec index: 3,200,000 bytes and 10 frames; the hosted studio takes at most 4,000,000 bytes and 5,000 frames and does not take a larger index/)
  assert.match(indexWarning(1000, 4000), /4,000 frames/)
})
