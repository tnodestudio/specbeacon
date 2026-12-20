import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ROOT } from '../scripts/project.mjs'

// the MCP server on a small design project, with a stand-in for the studio it takes screenshots from
let ws, dir, client, studio
let answer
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
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'scripts', 'studio-mcp.mjs')], env: { ...process.env, STUDIO_PROJECT_DIR: dir, STUDIO_URL: `http://127.0.0.1:${studio.address().port}` }, stderr: 'ignore' }))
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
