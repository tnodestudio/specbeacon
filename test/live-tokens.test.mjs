import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { ROOT } from '../scripts/project.mjs'

// the dev server on a fresh workspace: an edit of tokens.json reaches generated/ without `specbeacon tokens`
let workspace, server, tokens, source
const css = () => readFileSync(join(workspace, 'design', 'generated', 'tokens.css'), 'utf8')
const primary = () => css().match(/--check-color-primary-normal: ([^;]+);/)?.[1]
const withPrimary = (hex) => source.replace('#2F5BD3', hex)
async function until(ok, what) {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    if (ok()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`timed out: ${what}`)
}

before(async () => {
  workspace = realpathSync(mkdtempSync(join(tmpdir(), 'ds-live-')))
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'design-studio.mjs'), 'init', 'Check'], { cwd: workspace, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  tokens = join(workspace, 'design', 'tokens.json')
  source = readFileSync(tokens, 'utf8')
  process.env.STUDIO_PROJECT_DIR = join(workspace, 'design')
  server = await createServer({ configFile: join(ROOT, 'vite.config.ts'), root: ROOT, logLevel: 'silent', server: { middlewareMode: true, ws: false } })
  // a new watcher misses edits in its first moments (macOS FSEvents starts late): save tokens.json unchanged until it
  // sees one. A rebuild this starts cannot hide a later edit: an edit during a rebuild runs it again.
  let live = false
  server.watcher.on('change', (f) => (live ||= resolve(f) === tokens))
  for (const end = Date.now() + 10_000; !live && Date.now() < end; await new Promise((r) => setTimeout(r, 100))) writeFileSync(tokens, source)
  assert.ok(live, 'the watcher never saw tokens.json change')
})
after(async () => {
  await server?.close()
  delete process.env.STUDIO_PROJECT_DIR
  // a token build that was still running when the server closed can write once more
  rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

test('an edited tokens.json regenerates the tokens', async () => {
  // the unchanged saves above may still be rebuilding: the file is empty for a moment while it is written
  await until(() => primary() === '#2F5BD3', 'the first colour in tokens.css')
  writeFileSync(tokens, withPrimary('#111111'))
  await until(() => primary() === '#111111', 'the new colour in tokens.css')
})

test('a file that replaces tokens.json is picked up too', async () => {
  writeFileSync(`${tokens}.tmp`, withPrimary('#222222'))
  renameSync(`${tokens}.tmp`, tokens)
  await until(() => primary() === '#222222', 'the new colour in tokens.css')
})

test('a half-written tokens.json keeps the last tokens, and the finished file is picked up', async () => {
  const kept = css()
  const errors = []
  const { error } = server.config.logger
  server.config.logger.error = (m) => errors.push(m)
  writeFileSync(tokens, source.slice(0, 200))
  await until(() => errors.length, 'the error in the log')
  server.config.logger.error = error
  assert.match(errors[0], /^tokens\.json: SyntaxError/)
  assert.equal(css(), kept)
  writeFileSync(tokens, withPrimary('#333333'))
  await until(() => primary() === '#333333', 'the new colour in tokens.css')
})

test('the last of several quick edits wins', async () => {
  for (const hex of ['#444444', '#555555', '#666666']) {
    writeFileSync(tokens, withPrimary(hex))
    await new Promise((r) => setTimeout(r, 30))
  }
  await until(() => primary() === '#666666', 'the last colour in tokens.css')
})

test('the dev server says which project it shows (the MCP server checks it before a screenshot)', async () => {
  const http = createHttp(server.middlewares)
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  try {
    const res = await fetch(`http://127.0.0.1:${http.address().port}/f/app/app-home.md`)
    await res.text()
    assert.equal(res.status, 200)
    assert.equal(decodeURIComponent(res.headers.get('x-design-studio-project')), join(workspace, 'design'))
  } finally {
    http.close()
  }
})
