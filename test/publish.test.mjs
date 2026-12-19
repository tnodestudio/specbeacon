import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { accessToken, login } from '../scripts/account.mjs'
import { preparePublish, publish } from '../scripts/publish.mjs'

const ENV = ['STUDIO_SITE', 'STUDIO_TOKEN', 'XDG_CONFIG_HOME', 'GITHUB_HEAD_REF', 'GITHUB_REF_NAME', 'CI_COMMIT_REF_NAME']
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
let ws, server, calls, answer, log

beforeEach(async () => {
  for (const k of ENV) delete process.env[k]
  ws = mkdtempSync(join(tmpdir(), 'publish-'))
  calls = []
  server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const call = { method: req.method, path: req.url, token: req.headers.authorization, body: Buffer.concat(chunks).toString() }
    calls.push(call)
    const [status, json] = answer(call)
    if (!status) return req.socket.destroy() // the network fails
    res.writeHead(status, { 'content-type': 'application/json' }).end(json && JSON.stringify(json))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  process.env.STUDIO_SITE = `http://127.0.0.1:${server.address().port}`
  process.env.XDG_CONFIG_HOME = join(ws, 'config')
  log = console.log
  console.log = () => {}
})
afterEach(() => {
  console.log = log
  server.close()
  server.closeAllConnections()
  rmSync(ws, { recursive: true, force: true })
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])
})

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: join(ws, 'repo'), encoding: 'utf8' }).trim()
/** A committed workspace, with its built site outside the repository. */
function workspace() {
  const [dir, dist] = [join(ws, 'repo', 'design'), join(ws, 'dist')]
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'studio.json'), '{ "publish": "p1" }')
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'design')
  for (const d of ['spec', 'f/a']) mkdirSync(join(dist, d), { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<p>')
  writeFileSync(join(dist, 'spec/index.json'), '{}')
  writeFileSync(join(dist, 'f/a/50% #1.md'), '')
  return { dir, dist, commit: git('rev-parse', 'HEAD') }
}
/** The hosted studio: opens version v1, stores files, completes it. */
const service = ({ method, path }) => (path.endsWith('/versions') ? [201, { id: 'v1', ready: false }] : method === 'PUT' ? [204] : [200, { id: 'v1', ready: true }])

test('login takes the code only from the hosted studio, and renews the token once when it ends', async () => {
  let challenge
  let n = 0
  answer = ({ body }) => {
    const f = new URLSearchParams(body)
    if (f.get('grant_type') === 'authorization_code' && (f.get('code') !== 'good' || createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== challenge)) return [400, {}]
    if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') !== `r${n}`) return [400, {}]
    n++
    return [200, { access_token: `a${n}`, refresh_token: `r${n}`, expires_in: n === 1 ? 30 : 3600 }]
  }
  const refused = []
  await login({
    open: async (address) => {
      const asked = new URL(address).searchParams
      challenge = asked.get('code_challenge')
      assert.equal(asked.get('resource'), `${process.env.STUDIO_SITE}/api`)
      const back = (q) => fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state'), iss: process.env.STUDIO_SITE, ...q })}`)
      refused.push((await back({ code: 'bad', state: 'x' })).status, (await back({ code: 'bad', iss: 'https://evil.example' })).status)
      await back({ code: 'good' })
    },
  })
  assert.deepEqual(refused, [404, 404])
  if (process.platform !== 'win32') assert.equal(statSync(join(ws, 'config/design-studio/account.json')).mode & 0o777, 0o600)
  assert.deepEqual(await Promise.all([accessToken(), accessToken()]), ['a2', 'a2'])
  assert.equal(await accessToken(), 'a2')
  process.env.STUDIO_SITE = 'https://other.example'
  await assert.rejects(accessToken(), /not signed in/)
})

test('login ends when access is not allowed', async () => {
  const open = (address) => {
    const asked = new URL(address).searchParams
    return fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state'), iss: process.env.STUDIO_SITE, error: 'access_denied' })}`)
  }
  await assert.rejects(login({ open }), /not allowed/)
})

test('publish sends the commit, every file, and then completes the version', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, dist, commit } = workspace()
  let failures = 1
  answer = (call) => (call.method === 'PUT' && failures-- > 0 ? [503] : service(call))
  assert.equal(await publish(await preparePublish(dir), dist, { pause: 1 }), `${process.env.STUDIO_SITE}/versions/v1/`)

  assert.equal(calls[0].path, '/api/projects/p1/versions')
  const { files, ...version } = JSON.parse(calls[0].body)
  assert.deepEqual(version, { branch: 'main', commit, dirty: false })
  const sizes = { 'f/a/50% #1.md': 0, 'index.html': 3, 'spec/index.json': 2 }
  assert.deepEqual(Object.fromEntries(files.map((f) => [f.path, f.size])), sizes)
  const puts = calls.filter((c) => c.method === 'PUT')
  assert.equal(puts.length, 4) // one is repeated after the 503
  assert.deepEqual([...new Set(puts.map((c) => decodeURIComponent(c.path)))].sort(), Object.keys(sizes).map((p) => `/api/versions/v1/files/${p}`).sort())
  assert.equal(calls.at(-1).path, '/api/versions/v1/complete')
  assert.ok(calls.every((c) => c.token === 'Bearer t'))
})

/** A sign-in whose token has ended, so the next call renews it. */
function signedInBefore() {
  mkdirSync(join(ws, 'config/design-studio'), { recursive: true })
  writeFileSync(join(ws, 'config/design-studio/account.json'), JSON.stringify({ [process.env.STUDIO_SITE]: { access_token: 'old', refresh_token: 'r', expires_at: 0 } }))
}

test('an upload goes on when renewing the token fails for a moment', async () => {
  const { dir, dist } = workspace()
  process.env.STUDIO_TOKEN = 't'
  const plan = await preparePublish(dir)
  delete process.env.STUDIO_TOKEN
  signedInBefore()
  const renewals = [[0], [429], [503], [200, { access_token: 'new', refresh_token: 'r2', expires_in: 3600 }]]
  answer = (call) => (call.path === '/oauth/token' ? renewals.shift() : service(call))
  assert.match(await publish(plan, dist, { pause: 1 }), /\/versions\/v1\/$/)
  assert.deepEqual(renewals, [])
  assert.ok(calls.filter((c) => c.path.startsWith('/api/')).every((c) => c.token === 'Bearer new'))
})

test('only a refused renewal says that nobody is signed in, and it is not repeated', async () => {
  signedInBefore()
  answer = () => [429]
  await assert.rejects(accessToken(), /answered 429/)
  answer = () => [0]
  await assert.rejects(accessToken(), /is not reachable/)
  const { dir, dist } = workspace()
  process.env.STUDIO_TOKEN = 't'
  const plan = await preparePublish(dir)
  delete process.env.STUDIO_TOKEN
  calls = []
  answer = () => [400, { error: 'invalid_grant' }]
  await assert.rejects(publish(plan, dist, { pause: 1 }), /not signed in/)
  assert.equal(calls.length, 1)
})

test('a build with uncommitted changes is a draft, also when they or a commit come during the build', async () => {
  process.env.STUDIO_TOKEN = 't'
  answer = service
  const { dir, dist } = workspace()
  const dirty = async (during) => {
    const plan = await preparePublish(dir)
    during()
    calls = []
    await publish(plan, dist)
    return JSON.parse(calls[0].body).dirty
  }
  assert.equal(await dirty(() => git('commit', '-q', '--allow-empty', '-m', 'next')), true)
  assert.equal(await dirty(() => writeFileSync(join(dir, 'new.ts'), '')), true)
  assert.equal(await dirty(() => rmSync(join(dir, 'new.ts'))), true)
  assert.equal(await dirty(() => {}), false)
})

test('a commit that is already published uploads nothing', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, dist } = workspace()
  answer = () => [200, { id: 'v0', ready: true }]
  assert.match(await publish(await preparePublish(dir), dist), /\/versions\/v0\/$/)
  assert.equal(calls.length, 1)
})

test('what is missing is named before the build', async () => {
  const { dir, dist, commit } = workspace()
  await assert.rejects(preparePublish(dir), /design-studio login/)
  process.env.STUDIO_TOKEN = 't'
  git('checkout', '-q', commit)
  await assert.rejects(preparePublish(dir), /--branch/)
  process.env.GITHUB_HEAD_REF = 'topic'
  const plan = await preparePublish(dir)
  assert.equal(plan.branch, 'topic')
  answer = () => [404, { error: 'Not found.' }]
  await assert.rejects(publish(plan, dist), /no project p1/)
  writeFileSync(join(dir, 'studio.json'), '{}')
  await assert.rejects(preparePublish(dir), /"publish"/)
})
