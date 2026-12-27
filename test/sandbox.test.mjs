import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer as createWeb } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, sep } from 'node:path'
import { after, before, test } from 'node:test'
import { launchBrowser } from '../scripts/browser.mjs'
import { ROOT } from '../scripts/project.mjs'
import { takeShots } from '../scripts/shots.mjs'

// An agent's sandbox (Codex: workspace-write) refuses every write outside the workspace and the temporary folder, so in
// the studio's install too. Here each Node process of a command refuses the two kinds that Vite and the scripts use,
// new folders and files, in the install and in a node_modules above the workspace: that works on every system.
const refuse = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const guard = (o, name, fail) => {
  const real = o[name]
  o[name] = (path, ...args) => [${JSON.stringify(realpathSync(ROOT) + sep)}, process.env.SANDBOX_ABOVE].some((d) => d && String(path).startsWith(d)) ? fail(Object.assign(new Error('EPERM: operation not permitted, ' + name + ' ' + path), { code: 'EPERM' })) : real.call(o, path, ...args)
}
for (const name of ['mkdir', 'writeFile']) {
  guard(fs.promises, name, (e) => Promise.reject(e))
  guard(fs, name + 'Sync', (e) => { throw e })
}
syncBuiltinESMExports()`
const env = { ...process.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(refuse)}` }
const CLI = join(ROOT, 'bin', 'design-studio.mjs')
const browser = await launchBrowser().then((b) => b.close().then(() => true), () => false)
let home
let ws
const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ws, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
}

before(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'ds-sandbox-')))
  ws = join(home, 'workspace')
  mkdirSync(ws)
  mkdirSync(env.SANDBOX_ABOVE = join(home, 'node_modules'))
  run('init', 'Check')
})
after(() => rmSync(home, { recursive: true, force: true }))

test('build works where the install cannot be written, and gives every frame its hash', () => {
  run('build')
  const { frames, flows } = JSON.parse(readFileSync(join(ws, '.design-studio', 'dist', 'spec', 'index.json'), 'utf8'))
  assert.ok(frames.length && flows.length)
  assert.deepEqual(frames.filter((f) => !f.hash).map((f) => f.id), [])
})

test('a link to a frame opens on it when the page knows every size from the start, also on the first page', { skip: browser ? false : 'no browser on this machine' }, async () => {
  const dist = join(ws, '.design-studio', 'dist')
  await takeShots(dist)
  const { frames } = JSON.parse(readFileSync(join(dist, 'spec', 'index.json'), 'utf8'))
  const frame = frames.filter((f) => f.page === frames[0].page && f.file === frames[0].file).at(-1)
  assert.notEqual(frame.id, frames[0].id)
  let known = true
  const server = createWeb((req, res) => {
    const path = join(dist, new URL(req.url, 'http://x').pathname)
    const file = path.includes('/assets/') ? path : join(dist, 'index.html')
    const body = readFileSync(file)
    res.writeHead(200, { 'content-type': { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream' })
    res.end(known || extname(file) !== '.html' ? body : body.toString().replace(/<script>window.__sizes=.*?<\/script>/, ''))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const b = await launchBrowser()
  try {
    const at = []
    for (known of [true, false]) {
      const page = await b.newPage({ viewport: { width: 1400, height: 900 } })
      await page.goto(`http://127.0.0.1:${server.address().port}/f/${frame.file}/${frame.id}`)
      assert.equal(await page.evaluate(() => !!window.__sizes), known)
      await page.locator(`[data-frame-id="${frame.id}"]`).waitFor()
      await page.waitForTimeout(500) // it is selected after the canvas has moved
      const { x, width } = await page.locator(`[data-frame-id="${frame.id}"]`).boundingBox() // its height is measured before the fonts are in, or after
      at.push([x, width].map(Math.round))
    }
    assert.deepEqual(at[0], at[1])
  } finally {
    await b.close()
    server.close()
  }
})

test('so does check', { skip: browser ? false : 'no browser on this machine' }, () => run('check', '--only', 'heights'))

test('so does dev', { skip: process.platform === 'win32' && 'it ends a process group' }, async () => {
  const port = await new Promise((done) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address()
      s.close(() => done(port))
    })
  })
  // a group of its own: the command waits for Vite, a process it started
  const dev = spawn(process.execPath, [CLI, 'dev', '--port', port], { cwd: ws, env, detached: true })
  let said = ''
  let ended = false
  for (const out of [dev.stdout, dev.stderr]) out.on('data', (d) => (said += d))
  const closed = new Promise((done) => dev.on('close', () => done((ended = true))))
  try {
    let status
    for (const end = Date.now() + 20_000; !status && !ended && Date.now() < end; await new Promise((r) => setTimeout(r, 50)))
      status = await fetch(`http://localhost:${port}/`).then((r) => r.status, () => undefined)
    assert.equal(status, 200, said)
  } finally {
    if (!ended) process.kill(-dev.pid)
    await closed
  }
})
