import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { launchBrowser } from '../scripts/browser.mjs'
import { ROOT } from '../scripts/project.mjs'
import { setSpecSource } from '../scripts/spec-source.mjs'

const browser = await launchBrowser().then((b) => b.close().then(() => true), () => false)

// the MCP server on a small design project, with a stand-in for the studio it takes screenshots from
let ws, dir, client, studio
let answer = (_, res) => res.writeHead(404).end() // hosted.test.mjs asks the ports just below its own, and one can be this studio's
const write = (name, text) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
}
const frames = (...ids) => `export const appFrames = [${ids.map((id) => `{ id: '${id}', title: '${id}', page: 'Home', section: 'Section ${id}', render: () => null }`).join(', ')}]\n`
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  return { error: !!r.isError, text: r.content[0].text }
}
const ids = async () => JSON.parse((await call('list_frames')).text).map((f) => f.id)

before(async () => {
  ws = realpathSync(mkdtempSync(join(tmpdir(), 'ds-mcp-')))
  dir = join(ws, 'design')
  write('studio.json', '{ "title": "T" }')
  write('project.ts', "import { appFrames } from './screens/frames'\nexport default { name: 'T', files: [{ id: 'app', name: 'App', kind: 'platform', platform: 'web', frames: appFrames }] }\n")
  write('screens/frames.tsx', frames('home'))
  write('generated/tokens.index.json', '[]')
  studio = createServer((req, res) => answer(req, res))
  await new Promise((r) => studio.listen(0, '127.0.0.1', r))
  client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'scripts', 'studio-mcp.mjs')], env: { ...process.env, SPECBEACON_CALLED_AS: 'sb', STUDIO_PROJECT_DIR: dir, STUDIO_URL: `http://127.0.0.1:${studio.address().port}` }, stderr: 'ignore' }))
})
after(async () => {
  await client?.close()
  studio?.close()
  rmSync(ws, { recursive: true, force: true })
})

test('frames and sections added while the server runs are there on the next call', async () => {
  assert.deepEqual(await ids(), ['home'])
  write('screens/frames.tsx', frames('home', 'login'))
  assert.deepEqual(await ids(), ['home', 'login'])
  write('screens/frames.tsx', frames('home', 'login', 'reset'))
  const section = await call('get_section', { file: 'app', section: 'home/section-reset' })
  assert.equal(section.error, false, section.text)
  write('screens/frames.tsx', frames('home', 'login', 'reset', 'late'))
  const link = await call('read_design_link', { link: 'http://localhost:5173/s/app/home/section-late' })
  assert.equal(link.error, false, link.text)
})

test('screenshot of a frame the project does not have: says so at once', async () => {
  answer = (_, res) => res.writeHead(404).end('No frame "nope" in this project.')
  const r = await call('screenshot_frame', { file: 'app', frame: 'nope' })
  assert.equal(r.error, true)
  assert.match(r.text, /No frame "nope" in file "app"/)
})

test('screenshot when the studio on the port lacks a frame of this workspace: blames the studio, not the frame', async () => {
  answer = (_, res) => res.writeHead(404).end()
  const r = await call('screenshot_frame', { file: 'app', frame: 'home' })
  assert.equal(r.error, true)
  assert.match(r.text, /"home".* is in this workspace/)
  assert.match(r.text, /specbeacon dev/)
})

test('screenshot when another app holds the port, or nothing does: says so at once', async () => {
  answer = (_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Another app</h1>')
  const r = await call('screenshot_frame', { file: 'app', frame: 'home' })
  assert.equal(r.error, true)
  assert.match(r.text, /does not have it: another project or app runs there/)
  answer = (req) => req.socket.destroy()
  const down = await call('screenshot_frame', { file: 'app', frame: 'home' })
  assert.match(down.text, /Studio not reachable/)
})

test('screenshot when the port shows another project: names both folders, also when the frame id exists there', async () => {
  const other = join(ws, 'other é')
  mkdirSync(other)
  answer = (_, res) => res.writeHead(200, { 'content-type': 'text/html', 'x-design-studio-project': encodeURIComponent(other) }).end('<!doctype html>')
  const r = await call('screenshot_frame', { file: 'app', frame: 'home' })
  assert.equal(r.error, true)
  assert.ok(r.text.includes(other) && r.text.includes(dir), r.text)
})

/** What a tool answers for a frame with this design in it. */
const drawn = (name, design, args) => {
  answer = (_, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><i id="frame-spec"></i><div data-frame-id="home">${design}</div><script>window.__studio = { frames: () => [{ id: 'home' }], renderOnly() {} }</script>`)
  return client.callTool({ name, arguments: { file: 'app', frame: 'home', ...args } })
}
const pictures = { skip: browser ? false : 'no browser on this machine' }

test('screenshot of a frame: the PNG as it is, or a JPEG light enough for a conversation when it is heavy', pictures, async () => {
  const shows = (design, args) => drawn('screenshot_frame', design, args)
  const small = await shows('<div style="width:400px;height:300px;background:#fff">Hello</div>')
  assert.deepEqual([small.content[0].mimeType, small.content[1].text], ['image/png', 'app/home'])
  // noise, which no format makes small
  const heavy = await shows('<svg width="1200" height="9000" style="display:block"><filter id="n"><feTurbulence baseFrequency="0.9"/></filter><rect width="1200" height="9000" filter="url(#n)"/></svg>')
  const [picture, said] = heavy.content
  assert.equal(picture.mimeType, 'image/jpeg', said?.text)
  assert.ok(Buffer.from(picture.data, 'base64').length <= 300 * 1024)
  assert.match(said.text, /^app\/home\nIt is 1200×9000 px .* JPEG at \d+%.*element/)
  // one that begins below the top of the page, with a red first and a blue last 300 px
  const low = await shows('<svg width="1200" height="3000" style="display:block;margin-top:1500px"><filter id="n"><feTurbulence baseFrequency="0.9"/></filter><rect width="1200" height="3000" filter="url(#n)"/><rect width="1200" height="300" fill="red"/><rect y="2700" width="1200" height="300" fill="blue"/></svg>')
  assert.equal(low.content[0].mimeType, 'image/jpeg')
  const b = await launchBrowser()
  try {
    const page = await b.newPage()
    const ends = (picture) => page.evaluate(async (src) => {
      const img = Object.assign(new Image(), { src })
      await img.decode()
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
      c.drawImage(img, 0, 0)
      return [0.01, 0.99].map((y) => [...c.getImageData(img.width / 2, Math.floor(img.height * y), 1, 1).data].slice(0, 3).map((v) => Math.round(v / 255)))
    }, `data:${picture.mimeType};base64,${picture.data}`)
    assert.deepEqual(await ends(low.content[0]), [[1, 0, 0], [0, 0, 1]])
    // a part, on the background that it has in the frame
    const two = '<div style="background:#f00"><p style="margin:0">First</p></div><div style="background:#f00"><p id="part" style="width:300px;height:100px;margin:0">Part</p></div>'
    const part = await shows(two, { element: '#part' })
    assert.deepEqual([part.content[0].mimeType, await ends(part.content[0])], ['image/png', [[1, 0, 0], [1, 0, 0]]])
    // the same part, by a selector that starts at the frame, as Copy reference on the canvas gives it (src/studio/element.ts)
    assert.deepEqual((await shows(two, { element: '[data-frame-id="home"] > div:nth-child(2) > p:nth-child(1)' })).content, part.content)
    // the frame's own <div> does not count in a selector that matches without it
    const nested = '<div style="background:#f00;padding:9px"><div id="inner" style="width:300px;height:100px">Part</div></div>'
    assert.deepEqual((await shows(nested, { element: 'div > div' })).content, (await shows(nested, { element: '#inner' })).content)
    assert.match((await shows('<p>Hello</p>', { element: '#gone' })).content[0].text, /No element matches `#gone`/)
  } finally {
    await b.close()
  }
})

test('a picture shows what a canvas draws, or says that the canvas is blank in it', pictures, async () => {
  const red = '<div style="width:60px;height:40px;background:#f00"></div>'
  const canvas = (draw, style = '') => `<div><canvas width="60" height="40" style="display:block;${style}"></canvas></div><script>{ const c = document.querySelector('canvas').getContext('2d'); ${draw} }</script>`
  const late = canvas("setTimeout(() => { c.fillStyle = '#f00'; c.fillRect(0, 0, 60, 40) }, 1000)")
  for (const tool of ['screenshot_frame', 'export_node']) {
    const [picture, said] = (await drawn(tool, late)).content
    assert.equal(picture.data, (await drawn(tool, red)).content[0].data, tool)
    assert.doesNotMatch(said.text, /blank/)
    assert.match((await drawn(tool, canvas(''))).content[1].text, /\nA <canvas> is blank in this picture/)
  }
  assert.doesNotMatch((await drawn('screenshot_frame', `<div>${red}${canvas('', 'display:none')}</div>`)).content[1].text, /blank/)
})

test('export_node finds the first element of a frame, and one beside it, by a selector that starts at the frame', pictures, async () => {
  const two = '<div style="width:80px;height:20px"><p style="width:50px;height:10px;margin:0"></p></div><section style="width:70px;height:30px"></section>'
  const size = async (element) => (await drawn('export_node', two, { element })).content.at(-1).text.split(' CSS')[0]
  assert.deepEqual(
    [await size('[data-frame-id="home"] > div:nth-child(1)'), await size('[data-frame-id="home"] > section:nth-child(2)'), await size('[data-frame-id="home"] > div:nth-child(1) > p:nth-child(1)')],
    ['div 80×20', 'section 70×30', 'p 50×10'],
  )
  // what is below the first element comes first, and the frame itself is none of its elements
  assert.equal(await size('div, p'), 'p 50×10')
  assert.match(await size('[data-frame-id]'), /^No element matches/)
})

test('set_spec_source records several specs in one call, and says which ones it could not', async () => {
  const prd = '# P\n\n## Version History\n\n| Version | Date | Changes |\n|---|---|---|\n| 1.0 | 2026-12-15 | Initial |\n\n## Rules\n\n### Form\n\nOne field.\n\n### Errors\n\nNone.\n'
  mkdirSync(join(ws, 'docs'), { recursive: true })
  writeFileSync(join(ws, 'docs', 'p.md'), prd)
  for (const s of ['A', 'B', 'C']) write(`screens/${s}.md`, `# ${s}\n`)
  const r = await call('set_spec_source', {
    prd: 'docs/p.md',
    records: [
      { path: 'screens/A.md', sections: ['Form'] },
      { path: 'design/screens/B.md', sections: ['Form', 'Errors'] },
      { path: 'screens/C.md', sections: ['Nope'] },
    ],
  })
  assert.equal(r.error, true)
  assert.match(r.text, /Not recorded: screens\/C\.md: docs\/p\.md has no section "Nope"/)
  assert.match(r.text, /design\/screens\/A\.md: source docs\/p\.md, version 1\.0, sections Form\./)
  assert.match(readFileSync(join(dir, 'screens/B.md'), 'utf8'), /- Sections: Form; Errors/)
  assert.doesNotMatch(readFileSync(join(dir, 'screens/C.md'), 'utf8'), /## Source/)
  const one = await call('set_spec_source', { path: 'screens/C.md', prd: 'docs/p.md', sections: ['Errors'] })
  assert.deepEqual([one.error, one.text], [false, 'design/screens/C.md: source docs/p.md, version 1.0, sections Errors.'])
  assert.match((await call('set_spec_source', { path: 'screens/C.md' })).text, /Give prd/)
})

test('a file is saved where the agent was started, from this design and from one on the web', async () => {
  const logo = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  write('assets/logo.svg', logo)
  answer = (req, res) => {
    const file = { '/spec/index.json': '{}', '/spec/assets.json': JSON.stringify([{ name: 'logo.svg', type: 'image/svg+xml', bytes: logo.length }]), '/spec/assets/logo.svg': logo }[req.url]
    res.writeHead(file ? 200 : 404, { 'content-type': 'application/octet-stream' }).end(file)
  }
  for (const [folder, ...args] of [['app'], ['elsewhere', '--url', `http://127.0.0.1:${studio.address().port}`]]) {
    const cwd = join(ws, folder)
    mkdirSync(cwd)
    const agent = new Client({ name: 'test', version: '1' })
    await agent.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'bin', 'sb.mjs'), 'mcp', ...args], cwd, stderr: 'ignore' }))
    try {
      const r = await agent.callTool({ name: 'get_asset', arguments: { name: 'logo.svg', save_to: 'src/assets/' } })
      const saved = join(cwd, 'src', 'assets', 'logo.svg')
      assert.ok(r.content[0].text.startsWith(`Saved ${saved} `), r.content[0].text)
      assert.equal(readFileSync(saved, 'utf8'), logo)
    } finally {
      await agent.close()
    }
  }
})

// what an agent may do: end a team's approvals only by a person's hand, so the tool's options are written out here
test('publish stops with the reason when the code does not run, and offers an agent no way past it', async () => {
  const own = join(ws, 'own', 'design')
  mkdirSync(dirname(own))
  execFileSync(process.execPath, [join(ROOT, 'bin', 'design-studio.mjs'), 'init', 'Own'], { cwd: dirname(own), stdio: 'ignore' })
  writeFileSync(join(own, 'studio.json'), JSON.stringify({ title: 'Own', prefix: 'own', publish: 'p1', targets: ['react'] }))
  const frames = join(own, 'screens', 'frames.tsx')
  writeFileSync(frames, `export const title = document.title\n${readFileSync(frames, 'utf8')}`)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dirname(own) })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'design')
  const asked = []
  answer = (req, res) => (asked.push(req.url), res.writeHead(500).end())
  const site = `http://127.0.0.1:${studio.address().port}`
  const agent = new Client({ name: 'test', version: '1' })
  await agent.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'scripts', 'studio-mcp.mjs')], env: { ...process.env, STUDIO_PROJECT_DIR: own, STUDIO_SITE: site, STUDIO_TOKEN: 't' }, stderr: 'ignore' }))
  try {
    const { inputSchema } = (await agent.listTools()).tools.find((t) => t.name === 'publish')
    assert.deepEqual(Object.keys(inputSchema.properties), ['note'])
    const r = await agent.callTool({ name: 'publish', arguments: {} })
    assert.equal(r.isError, true)
    assert.match(r.content[0].text, /nothing was uploaded\..*: the design's code could not be run: screens\/frames\.tsx: document is not defined\n.*every approval of main, for good\..*\nA person who .* in a terminal: {2}specbeacon publish --end-approvals$/)
    assert.deepEqual(asked, [])
  } finally {
    await agent.close()
  }
})

// the server is started here as `sb mcp` would: what an agent reads still names the command `specbeacon` (`sb` is also Storybook's)
test('check_specs says specbeacon to an agent although the server was started as sb', async () => {
  write('../docs/prd.md', '# P\n\n## Version History\n\n| Version | Date | Changes |\n|---|---|---|\n| 1.0 | 2026-12-15 | Initial |\n\n## Core\n\n### Form\n\nRule.\n')
  write('screens/Home.md', '# Home\n\n## Layout\n\nOne column.\n')
  const spec = join(dir, 'screens/Home.md')
  setSpecSource(spec, { workspace: ws, prd: 'docs/prd.md', sections: ['Form'] })
  writeFileSync(spec, readFileSync(spec, 'utf8').replace(/^- Section content:.*\n/m, '')) // a record from before section hashes
  const r = await call('check_specs')
  assert.equal(r.error, false, r.text)
  assert.match(r.text, /Run specbeacon drift --upgrade/)
})
