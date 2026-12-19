// The hosted studio from this folder, beside publishing: logout, status, browse, browse dev, the repository init offers,
// and the yes-or-no question. Publishing and the first publish: publish.test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { logout } from '../scripts/account.mjs'
import { yes } from '../scripts/ask.mjs'
import { offerRepository } from '../scripts/git.mjs'
import { browse, runningStudio, status } from '../scripts/hosted.mjs'

// the commands commit as whoever runs them, and CI has nobody
const WHO = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
const ENV = ['STUDIO_SITE', 'STUDIO_TOKEN', 'XDG_CONFIG_HOME', ...Object.keys(WHO)]
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
let ws, server, calls, answer, log, said

beforeEach(async () => {
  for (const k of ENV) delete process.env[k]
  Object.assign(process.env, WHO)
  ws = mkdtempSync(join(tmpdir(), 'hosted-'))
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
/** A committed workspace whose design publishes to p1. */
function workspace() {
  const dir = join(ws, 'repo', 'design')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'studio.json'), '{ "publish": "p1" }')
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'design')
  return { dir, commit: git('rev-parse', 'HEAD') }
}
/** A kept sign-in, whose token has ended. */
function signedInBefore() {
  mkdirSync(join(ws, 'config/design-studio'), { recursive: true })
  writeFileSync(join(ws, 'config/design-studio/account.json'), JSON.stringify({ [process.env.STUDIO_SITE]: { access_token: 'old', refresh_token: 'r', expires_at: 0 } }))
}
/** Someone at the terminal who gives these answers, in turn. */
const person = (...answers) => {
  const ask = async (q) => (ask.asked.push(q), answers.shift() ?? assert.fail(`not expected: ${q}`))
  ask.asked = []
  return ask
}

test('logout ends the sign-in at the hosted studio and forgets it here, and only this site', async () => {
  const file = join(ws, 'config/design-studio/account.json')
  const kept = () => Object.keys(JSON.parse(readFileSync(file, 'utf8')))
  answer = () => [200]
  signedInBefore()
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), 'https://other.example': {} }))
  assert.match(await logout(), /^Signed out/)
  // the form that the hosted studio's OAuth library (@cloudflare/workers-oauth-provider) takes as a revocation: a token and no
  // grant type, at the token endpoint; a refresh token ends the whole grant there
  assert.equal(calls[0].path, '/oauth/token')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)), { client_id: 'design-studio', token: 'r', token_type_hint: 'refresh_token' })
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
  version = { ...version, draft: true, published_at: null }
  assert.match(await status(dir), /\nNewest version of main: \w{7} \(draft\)\n/)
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

test('a yes-or-no question takes Enter as the answer it is given, and asks again after anything else', async () => {
  assert.equal(await yes(person(''), 'Go?'), true)
  assert.equal(await yes(person(''), 'Go?', false), false)
  const ask = person('maybe', 'Y')
  assert.equal(await yes(ask, 'Go?', false), true)
  assert.deepEqual(ask.asked, ['Go? [y/N] ', 'Go? [y/N] '])
})
