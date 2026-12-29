import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { accessToken, login } from '../scripts/account.mjs'
import { preparePublish, publish } from '../scripts/publish.mjs'

// the commands commit as whoever runs them, and CI has nobody
const WHO = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
const ENV = ['SPECBEACON_CALLED_AS', 'STUDIO_SITE', 'STUDIO_TOKEN', 'XDG_CONFIG_HOME', 'GITHUB_HEAD_REF', 'GITHUB_REF_NAME', 'CI_COMMIT_REF_NAME', ...Object.keys(WHO)]
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
let ws, server, calls, answer, log, said

beforeEach(async () => {
  for (const k of ENV) delete process.env[k]
  Object.assign(process.env, WHO)
  ws = mkdtempSync(join(tmpdir(), 'publish-'))
  calls = []
  server = createServer(async (req, res) => {
    // runningStudio() in hosted.test.mjs, which runs beside this file, asks the ports after its own: one can be this server's
    if (req.url.startsWith('/__studio')) return res.writeHead(404).end()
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

test('publish sends the commit, every file but the pages of single frames and sections, and then completes the version', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, dist, commit } = workspace()
  for (const d of ['f/a/one', 's/a']) {
    mkdirSync(join(dist, d), { recursive: true })
    writeFileSync(join(dist, d, 'index.html'), '<p>')
  }
  let failures = 1
  answer = (call) => (call.method === 'PUT' && failures-- > 0 ? [503] : service(call))
  assert.equal(await publish(await preparePublish(dir), dist, { pause: 1 }), `${process.env.STUDIO_SITE}/versions/v1/`)

  assert.equal(calls[0].path, '/api/projects/p1/versions')
  const { files, ...version } = JSON.parse(calls[0].body)
  assert.deepEqual(version, { branch: 'main', commit, dirty: false, note: 'design' })
  const sizes = { 'f/a/50% #1.md': 0, 'index.html': 3, 'spec/index.json': 2 }
  assert.deepEqual(Object.fromEntries(files.map((f) => [f.path, f.size])), sizes)
  const puts = calls.filter((c) => c.method === 'PUT')
  assert.equal(puts.length, 4) // one is repeated after the 503
  assert.deepEqual([...new Set(puts.map((c) => decodeURIComponent(c.path)))].sort(), Object.keys(sizes).map((p) => `/api/versions/v1/files/${p}`).sort())
  assert.equal(calls.at(-1).path, '/api/versions/v1/complete')
  assert.ok(calls.every((c) => c.token === 'Bearer t'))
})

/** A kept sign-in; its token has ended, so the next call renews it, unless one is given that has not. */
function signedInBefore(expires_at = 0, access_token = 'old') {
  mkdirSync(join(ws, 'config/design-studio'), { recursive: true })
  writeFileSync(join(ws, 'config/design-studio/account.json'), JSON.stringify({ [process.env.STUDIO_SITE]: { access_token, refresh_token: 'r', expires_at } }))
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
  // the rest of the workspace is not in the build
  writeFileSync(join(ws, 'repo', 'prd.md'), '')
  assert.equal(await dirty(() => writeFileSync(join(ws, 'repo', 'notes.md'), '')), false)
})

test('a commit that is already published uploads nothing', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, dist } = workspace()
  answer = () => [200, { id: 'v0', ready: true }]
  assert.match(await publish(await preparePublish(dir), dist), /\/versions\/v0\/$/)
  assert.equal(calls.length, 1)
})

test('publish stops before it uploads what would end every approval, unless told to, and names single frames without a hash', async () => {
  process.env.STUDIO_TOKEN = 't'
  answer = service
  const { dir, dist } = workspace()
  const broken = { why: 'frames.tsx: x is not defined' }
  const one = (id, hash) => ({ file: 'app', id, hash })
  const none = Array.from({ length: 7 }, (_, i) => one(`${i}`))
  const again = 'each new version that is not a draft ends their approvals, so they have to be approved again.'
  const STOPS = /^nothing was uploaded\. This version cannot say which frames are unchanged: frames\.tsx: x is not defined\nPublishing it would end every approval of main, for good\..*\n.*specbeacon publish --end-approvals$/
  // [frames of the index, the build's report, options, what stops it, what it says before the upload and after]
  for (const [frames, report, args, stops, before, after] of [
    [[], broken, [], STOPS],
    [none, broken, [], STOPS],
    [none, broken, ['--end-approvals'], null, [], [/^This version ended every approval of main, because it cannot say which frames are unchanged: frames\.tsx: x is not defined$/]],
    [[one('a', 'h'), one('b')], {}, [], null, [`No hash for 1 of 2 frames (app/b), so nothing tells whether they changed: ${again}`], []],
    [[...none, one('a', 'h')], {}, [], null, [`No hash for 7 of 8 frames (app/0, app/1, app/2, app/3, app/4 and 2 more), so nothing tells whether they changed: ${again}`], []],
    [[one('a', 'h')], {}, ['--end-approvals'], null, [], []],
    [[], {}, [], null, [], []],
    // a draft ends no approvals: this row is the last, as its file stays
    [none, broken, [], null, [/^This version cannot say .*\nIt is published because it is a draft, and a draft ends no approvals\./], [/^Marked as a draft/]],
  ]) {
    writeFileSync(join(dist, 'spec/index.json'), JSON.stringify({ frames }))
    if (after?.length && !args.length) writeFileSync(join(dir, 'new.ts'), '')
    ;[calls, said] = [[], []]
    const run = publish(await preparePublish(dir, args), dist, { report, shots: () => said.push('shots') })
    if (stops) {
      await assert.rejects(run, { message: stops })
      assert.deepEqual([calls, said], [[], []])
      continue
    }
    await run
    assert.equal(calls.at(-1).path, '/api/versions/v1/complete')
    const lines = [...before, 'shots', /^Uploading/, ...after]
    assert.equal(said.length, lines.length, said.join('\n'))
    lines.forEach((l, i) => (l instanceof RegExp ? assert.match(said[i], l) : assert.equal(said[i], l)))
  }
})

test('--note is sent as one line in place of the commit subject, and needs a text', async () => {
  process.env.STUDIO_TOKEN = 't'
  const { dir, dist } = workspace()
  answer = service
  await publish(await preparePublish(dir, ['--note', ' New checkout\n screens ']), dist)
  assert.equal(JSON.parse(calls[0].body).note, 'New checkout screens')
  for (const args of [['--note'], ['--note', ' '], ['--note', '--branch', 'x']]) await assert.rejects(preparePublish(dir, args), /--note needs a text/)
  answer = () => [200, { id: 'v0', ready: true }]
  await publish(await preparePublish(dir, ['--note', 'Again']), dist)
  assert.match(said.at(-1), /already published; nothing was uploaded, and its note stays as it was\.$/)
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
  assert.match(said[0], /^specbeacon publish sends a build of design\/ to .*\n.*\/docs\/where\n$/) // before the sign-in
  assert.match(said.join('\n'), /1\. Old, in Acme\n {2}2\. A new project in Acme\n {2}\(Busy: no room for another project\)\nType a number from 1 to 2\.$/m)
  assert.equal(calls.find((c) => c.path === '/api/teams/t1/projects').body, '{"name":"Studio demo"}')
  assert.equal(plan.project, 'p9')
  assert.deepEqual(settings(dir), { title: 'Studio demo', publish: 'p9' })
  assert.equal(git('show', '--format=%s', '--name-only', 'HEAD'), 'Publish the design to Studio demo\n\ndesign/studio.json')
  assert.equal(plan.before.commit, git('rev-parse', 'HEAD'))
  assert.equal(git('status', '--porcelain'), 'A  notes.md') // still staged, and outside design/, so not a draft
  assert.deepEqual(plan.before.changes, [])
})

test('it commits nothing when the answer is no, and does not offer to when studio.json holds other changes', async () => {
  answer = teamService
  signedInBefore(Date.now() + 3600_000, 'new')
  const { dir, commit } = workspace({ title: 'Demo' })
  assert.equal((await preparePublish(dir, [], { ask: person('1', 'n') })).project, 'p0')
  assert.equal(git('rev-parse', 'HEAD'), commit)
  writeFileSync(join(dir, 'studio.json'), '{ "title": "Changed" }')
  assert.deepEqual((await preparePublish(dir, [], { ask: person('1') })).before.changes, [' M design/studio.json'])
  assert.deepEqual(settings(dir), { title: 'Changed', publish: 'p0' })
})

test('a design changes its project once its line is deleted, and a project that has a design is asked about first', async () => {
  answer = (call) => (call.path.startsWith('/api/projects/p0/') ? [200, { version: { published_at: 0 } }] : teamService(call))
  signedInBefore(Date.now() + 3600_000, 'new')
  const { dir } = workspace({ title: 'Demo', publish: 'p1' })
  writeFileSync(join(dir, 'studio.json'), '{ "title": "Demo" }')
  const ask = person('1', '', '2', '', 'y') // Old has a design, and Enter says that this is another
  const plan = await preparePublish(dir, [], { ask })
  assert.match(ask.asked[1], /^Old already has a design, .* \[y\/N\] $/)
  assert.deepEqual([plan.project, plan.before.changes, git('show', '--format=%s', '--name-only')], ['p9', [], 'Publish the design to Demo\n\ndesign/studio.json'])

  writeFileSync(join(dir, 'studio.json'), '{ "title": "Demo" }')
  assert.equal((await preparePublish(dir, [], { ask: person('1', 'y', 'n') })).project, 'p0')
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
  await assert.rejects(preparePublish(dir, [], { ask: person() }), /STUDIO_TOKEN is a project token, so nothing is chosen for you: .*"publish": "<project id>"/)
  assert.deepEqual([calls, settings(dir)], [[], { title: 'Demo' }])
})

/** The hosted studio after the sign-in named "old" was ended there: it answers 401, as the real one does. */
const endedFor = (otherwise) => (call) =>
  call.token === 'Bearer old' ? [401, { error: 'Sign in with specbeacon login.' }, { 'www-authenticate': 'Bearer' }] : otherwise(call)

test('a sign-in that has ended at the site is made again in a terminal: for the project list, and when the upload starts', async () => {
  answer = endedFor(teamService)
  signedInBefore(Date.now() + 3600_000)
  const { dir, dist } = workspace({ title: 'Demo' })
  assert.equal((await preparePublish(dir, [], { ask: person('1', 'n'), open: browser() })).project, 'p0')
  assert.match(said.join('\n'), /no longer accepts the sign-in on this computer/)
  assert.equal(await accessToken(), 'new')

  signedInBefore(Date.now() + 3600_000)
  answer = endedFor((call) => (call.path === '/oauth/token' ? teamService(call) : service(call)))
  calls = []
  const plan = await preparePublish(dir, [], { ask: person(), open: browser() })
  assert.match(await publish(plan, dist, { pause: 1 }), /\/versions\/v1\/$/)
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/versions')).map((c) => c.token), ['Bearer old', 'Bearer new'])
})

test('without a terminal an ended sign-in is not made again, and the error says to sign in', async () => {
  answer = endedFor(service)
  signedInBefore(Date.now() + 3600_000)
  const { dir, dist } = workspace()
  await assert.rejects(publish(await preparePublish(dir), dist, { pause: 1 }), /answered 401: Sign in with specbeacon login/)
  assert.ok(!calls.some((c) => c.path === '/oauth/token'))
})

test('what the hosted studio answers names the command this one was called by, and only that', async () => {
  process.env.SPECBEACON_CALLED_AS = 'sb'
  answer = (call) => (call.token === 'Bearer old' ? [401, { error: 'Sign in with specbeacon login. Update specbeacon.' }, { 'www-authenticate': 'Bearer' }] : service(call))
  signedInBefore(Date.now() + 3600_000)
  const { dir, dist } = workspace()
  await assert.rejects(publish(await preparePublish(dir), dist, { pause: 1 }), /answered 401: Sign in with sb login\. Update specbeacon\.$/)
})

test('it stops instead of asking when there is nothing to choose', async () => {
  answer = (call) => [200, { person: 'Ada', teams: [{ id: 't', name: 'Busy', projects: [], full: true }] }]
  signedInBefore(Date.now() + 3600_000, 'new')
  const { dir } = workspace({ title: 'Demo' })
  const ask = person()
  await assert.rejects(preparePublish(dir, [], { ask }), /no project, and no room for a new one \(Busy\)/)
  assert.deepEqual(ask.asked, [])
})

test('when the commit of the line fails, the id is kept and the error says what to run', { skip: process.platform === 'win32' && 'git hooks run through sh' }, async () => {
  answer = teamService
  signedInBefore(Date.now() + 3600_000, 'new')
  const { dir, commit } = workspace({ title: 'Demo' })
  const hook = join(ws, 'repo', '.git', 'hooks', 'pre-commit')
  writeFileSync(hook, '#!/bin/sh\necho refused by the hook >&2\nexit 1\n')
  chmodSync(hook, 0o755)
  await assert.rejects(preparePublish(dir, [], { ask: person('1', 'y') }), /not committed\. git commit failed: refused by the hook\nWhen that is solved, run: {2}git commit -m "Publish the design to Old" -- ".*studio\.json"/)
  assert.equal(settings(dir).publish, 'p0')
  assert.equal(git('rev-parse', 'HEAD'), commit)
})
