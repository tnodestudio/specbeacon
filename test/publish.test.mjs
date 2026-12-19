import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { accessToken, login, logout } from '../scripts/account.mjs'
import { offerRepository } from '../scripts/git.mjs'
import { browse, runningStudio, status } from '../scripts/hosted.mjs'
import { preparePublish, publish } from '../scripts/publish.mjs'

// the commands commit as whoever runs them, and CI has nobody
const WHO = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
const ENV = ['STUDIO_SITE', 'STUDIO_TOKEN', 'XDG_CONFIG_HOME', 'GITHUB_HEAD_REF', 'GITHUB_REF_NAME', 'CI_COMMIT_REF_NAME', ...Object.keys(WHO)]
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
let ws, server, calls, answer, log, said

beforeEach(async () => {
  for (const k of ENV) delete process.env[k]
  Object.assign(process.env, WHO)
  ws = mkdtempSync(join(tmpdir(), 'publish-'))
  calls = []
  server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const call = { method: req.method, path: req.url, token: req.headers.authorization, body: Buffer.concat(chunks).toString() }
    calls.push(call)
    const [status, json, headers] = answer(call)
    if (!status) return req.socket.destroy() // the network fails
    res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(json && JSON.stringify(json))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  process.env.STUDIO_SITE = `http://127.0.0.1:${server.address().port}`
  process.env.XDG_CONFIG_HOME = join(ws, 'config')
  log = console.log
  said = []
  console.log = (line) => said.push(line)
})
afterEach(() => {
  console.log = log
  server.close()
  server.closeAllConnections()
  rmSync(ws, { recursive: true, force: true })
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])
})

const git = (...args) => execFileSync('git', args, { cwd: join(ws, 'repo'), encoding: 'utf8' }).trim()
/** A committed workspace, with its built site outside the repository. */
function workspace(settings = { publish: 'p1' }) {
  const [dir, dist] = [join(ws, 'repo', 'design'), join(ws, 'dist')]
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'studio.json'), JSON.stringify(settings))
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

/** A browser in which the person allows the sign-in, or the hosted studio answers something else. */
const browser = (back = { code: 'good' }) => (address) => {
  const asked = new URL(address).searchParams
  return fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state'), iss: process.env.STUDIO_SITE, ...back })}`)
}

test('login ends when access is not allowed', async () => {
  await assert.rejects(login({ open: browser({ error: 'access_denied' }) }), /not allowed/)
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

/** A kept sign-in; its token has ended, so the next call renews it, unless one is given that has not. */
function signedInBefore(expires_at = 0) {
  mkdirSync(join(ws, 'config/design-studio'), { recursive: true })
  writeFileSync(join(ws, 'config/design-studio/account.json'), JSON.stringify({ [process.env.STUDIO_SITE]: { access_token: 'old', refresh_token: 'r', expires_at } }))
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
  await assert.rejects(preparePublish(dir), /specbeacon login/)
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

// ---- the first publish, in a terminal ----
const TEAMS = [
  { id: 't1', name: 'Acme', projects: [{ id: 'p0', name: 'Old' }], full: false },
  { id: 't2', name: 'Busy', projects: [], full: true },
]
/** The hosted studio for someone in these teams. A sign-in named "old" may only publish. */
const teamService = (call) => {
  if (call.path === '/oauth/token') return call.body.includes('grant_type') ? [200, { access_token: 'new', refresh_token: 'r2', expires_in: 3600 }] : [200]
  if (call.token === 'Bearer old') return [403, { error: 'This sign-in may only publish.' }, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="projects"' }]
  return call.method === 'POST' ? [201, { id: 'p9', name: JSON.parse(call.body).name }] : [200, { person: 'Ada', teams: TEAMS }]
}
/** Someone at the terminal who gives these answers, in turn. */
const person = (...answers) => {
  const ask = async (q) => (ask.asked.push(q), answers.shift() ?? assert.fail(`not expected: ${q}`))
  ask.asked = []
  ask.left = answers
  return ask
}
const settings = (dir) => JSON.parse(readFileSync(join(dir, 'studio.json'), 'utf8'))

test('the first publish signs in, creates the project, and commits the line that names it and nothing else', async () => {
  answer = teamService
  const { dir } = workspace({ title: 'Studio demo' })
  writeFileSync(join(ws, 'repo', 'notes.md'), '')
  git('add', 'notes.md')
  const ask = person('7', '2', '', 'y') // there is no choice 7; Enter takes the design's title
  const plan = await preparePublish(dir, [], { ask, open: browser() })

  assert.deepEqual(ask.left, [])
  assert.match(said.join('\n'), /1\. Old, in Acme\n {2}2\. A new project in Acme\n {2}\(Busy: no room for another project\)$/m)
  assert.equal(calls.find((c) => c.path === '/api/teams/t1/projects').body, '{"name":"Studio demo"}')
  assert.equal(plan.project, 'p9')
  assert.deepEqual(settings(dir), { title: 'Studio demo', publish: 'p9' })
  assert.equal(git('show', '--format=%s', '--name-only', 'HEAD'), 'Publish the design to Studio demo\n\ndesign/studio.json')
  assert.equal(plan.before.commit, git('rev-parse', 'HEAD'))
  assert.deepEqual(plan.before.changes, ['A  notes.md'])
})

test('it commits nothing when the answer is no, and does not offer to when studio.json holds other changes', async () => {
  answer = teamService
  signedInBefore(Date.now() + 3600_000)
  writeFileSync(join(ws, 'config/design-studio/account.json'), readFileSync(join(ws, 'config/design-studio/account.json'), 'utf8').replace('"old"', '"new"'))
  const { dir, commit } = workspace({ title: 'Demo' })
  assert.equal((await preparePublish(dir, [], { ask: person('1', 'n') })).project, 'p0')
  assert.equal(git('rev-parse', 'HEAD'), commit)
  writeFileSync(join(dir, 'studio.json'), '{ "title": "Changed" }')
  assert.deepEqual((await preparePublish(dir, [], { ask: person('1') })).before.changes, [' M design/studio.json'])
  assert.deepEqual(settings(dir), { title: 'Changed', publish: 'p0' })
})

test('a sign-in that may only publish is made again, and the old one ended', async () => {
  answer = teamService
  signedInBefore(Date.now() + 3600_000)
  const { dir } = workspace({ title: 'Demo' })
  assert.equal((await preparePublish(dir, [], { ask: person('1', 'n'), open: browser() })).project, 'p0')
  const ended = calls.filter((c) => c.path === '/oauth/token' && !c.body.includes('grant_type')).map((c) => new URLSearchParams(c.body).get('token'))
  assert.deepEqual(ended, ['r'])
  assert.equal(await accessToken(), 'new')
})

test('nobody is asked without a terminal or with a project token, and nothing is created', async () => {
  answer = teamService
  const { dir } = workspace({ title: 'Demo' })
  await assert.rejects(preparePublish(dir), /in a terminal once/)
  process.env.STUDIO_TOKEN = 't'
  await assert.rejects(preparePublish(dir, [], { ask: person() }), /in a terminal once/)
  assert.deepEqual([calls, settings(dir)], [[], { title: 'Demo' }])
})

test('logout ends the sign-in at the hosted studio and forgets it here, and only this site', async () => {
  const file = join(ws, 'config/design-studio/account.json')
  const kept = () => Object.keys(JSON.parse(readFileSync(file, 'utf8')))
  answer = () => [200]
  signedInBefore()
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), 'https://other.example': {} }))
  assert.match(await logout(), /^Signed out/)
  assert.equal(new URLSearchParams(calls[0].body).get('token'), 'r')
  assert.deepEqual(kept(), ['https://other.example'])
  assert.match(await logout(), /not signed in/)

  signedInBefore()
  answer = () => [0]
  assert.match(await logout(), /did not answer.*\/connections/s)
  assert.deepEqual(kept(), [])
})

test('status tells who is signed in, what is published from this branch, and what is not yet', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, commit } = workspace()
  let version = { id: 'v1', branch: 'main', commit, draft: false, published_at: 1, screens: 7, approved: 2, open_comments: 1 }
  answer = ({ path }) => (path.includes('p1') ? [200, { person: 'Ada', project: { id: 'p1', name: 'Shop', team: 'Acme' }, version }] : [200, { person: 'Ada', teams: [] }])
  const first = await status(dir)
  assert.equal(calls[0].path, '/api/projects/p1/status?branch=main')
  assert.match(first, /as Ada\.\nProject Shop, in Acme: .*\/projects\/p1\n.*\n.*\/versions\/v1\/\n {2}2 of 7 screens approved, 1 open comment$/)
  git('commit', '-q', '--allow-empty', '-m', 'next')
  assert.match(await status(dir), /\nYour last commit, \w{7}, is not published\.$/)
  version = null
  assert.match(await status(dir), /Nothing is published from main yet/)
  writeFileSync(join(dir, 'studio.json'), '{}')
  assert.match(await status(dir), /no project there yet/)
  assert.match(await status(null), /no design\/ folder/)
})

test('browse opens the project, or the home page before there is one', () => {
  const opened = []
  browse(workspace().dir, (url) => opened.push(url))
  browse(null, (url) => opened.push(url))
  assert.deepEqual(opened, [`${process.env.STUDIO_SITE}/projects/p1`, `${process.env.STUDIO_SITE}/`])
  assert.deepEqual(said, opened)
})

test('a studio on this computer counts as running only when it says that it shows this design', async () => {
  const { port } = server.address()
  answer = () => [200] // another app
  assert.equal(await runningStudio('/a b/design', port), null)
  answer = ({ path }) => (path === '/__studio?dir=%2Fa+b%2Fdesign' ? [204] : [404])
  assert.equal(await runningStudio('/a b/design', port), `http://localhost:${port}`)
  assert.equal(await runningStudio('/a b/design', port - 2), `http://localhost:${port}`)
  assert.equal(await runningStudio('/c/design', port), null)
})

test('the repository init offers holds only the files it made', async () => {
  const folder = join(ws, 'repo')
  mkdirSync(join(folder, 'design'), { recursive: true })
  for (const f of ['design/a.ts', 'AGENTS.md', 'secrets.env']) writeFileSync(join(folder, f), '')
  await offerRepository(folder, ['design', 'AGENTS.md'], 'Start', person('n'))
  assert.equal(existsSync(join(folder, '.git')), false)
  await offerRepository(folder, ['design', 'AGENTS.md'], 'Start', person(''))
  assert.equal(git('ls-files'), 'AGENTS.md\ndesign/a.ts')
  assert.match(said.at(-1), /not committed:\n {2}\?\? secrets\.env/)
  await offerRepository(folder, ['design'], 'Start', person()) // it has one now, so nothing is asked
})
