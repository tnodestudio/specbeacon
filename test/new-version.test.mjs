import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { newVersion } from '../scripts/new-version.mjs'
import { ROOT } from '../scripts/project.mjs'

const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const HOUR = 60 * 60 * 1000
const now = Date.UTC(2027, 0, 1)
let home, server, registry
let asked = [] // what reached the registry
let answer // how it answers
const latest = (v) => (_, res) => res.end(JSON.stringify({ latest: v }))
const say = (more) => newVersion({ registry, now, terminal: true, ...more })

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'ds-newest-'))
  server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`)
    answer(req, res)
  })
  await new Promise((up) => server.listen(0, '127.0.0.1', up))
  registry = `http://127.0.0.1:${server.address().port}`
})
beforeEach(() => {
  for (const name of ['CI', 'STUDIO_NO_UPDATE_CHECK', 'NO_UPDATE_NOTIFIER']) delete process.env[name]
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(home, 'config-'))
  asked = []
  answer = latest('99.1.0')
})
after(() => {
  server.closeAllConnections()
  server.close()
  rmSync(home, { recursive: true, force: true })
})

test('a newer version is named at every command, and npm is asked once a day, for the package alone', async () => {
  const line = `specbeacon 99.1.0 is out, you have ${version}. Run  specbeacon update`
  assert.equal(await say(), line)
  answer = latest('99.2.0')
  assert.equal(await say({ now: now + 23 * HOUR }), line)
  assert.deepEqual(asked, ['GET /-/package/@tnodestudio%2fspecbeacon/dist-tags'])
  assert.match(await say({ now: now + 25 * HOUR }), /^specbeacon 99\.2\.0 is out/)
  assert.equal(asked.length, 2)
})

test('nothing is said of the same version, an older one, or what is no version', async () => {
  for (const v of [version, '0.1.0', '99.0.0-beta.1', '99.0.0\u001b[31m', undefined]) {
    process.env.XDG_CONFIG_HOME = mkdtempSync(join(home, 'config-'))
    answer = latest(v)
    assert.equal(await say(), '', String(v))
  }
})

test('turned off, in CI and outside a terminal: no question, and no line from an answer that is kept', async () => {
  assert.notEqual(await say(), '')
  for (const name of ['CI', 'STUDIO_NO_UPDATE_CHECK', 'NO_UPDATE_NOTIFIER']) {
    process.env[name] = '1'
    assert.equal(await say({ now: now + 48 * HOUR }), '', name)
    delete process.env[name]
  }
  assert.equal(await say({ now: now + 48 * HOUR, terminal: false }), '')
  assert.equal(asked.length, 1)
})

test('without a network, or with a slow or broken registry: silence in time, and no second question that day', async () => {
  assert.equal(await say({ registry: 'http://127.0.0.1:1' }), '')
  assert.equal(await say(), '')
  assert.equal(asked.length, 0)
  for (const broken of [() => {}, (_, res) => res.end('<html>')]) {
    process.env.XDG_CONFIG_HOME = mkdtempSync(join(home, 'config-'))
    asked = []
    answer = broken
    const from = Date.now()
    assert.equal(await say({ limit: 100 }), '')
    assert.ok(Date.now() - from < 1000, `${Date.now() - from} ms`)
    assert.equal(await say(), '')
    assert.equal(asked.length, 1)
  }
})

test('a damaged file is asked anew, and a folder that keeps nothing asks nothing', async () => {
  assert.notEqual(await say(), '')
  writeFileSync(join(process.env.XDG_CONFIG_HOME, 'design-studio', 'newest.json'), '{"asked":')
  assert.notEqual(await say(), '')
  assert.equal(asked.length, 2)
  const file = join(home, 'file')
  writeFileSync(file, '')
  process.env.XDG_CONFIG_HOME = file
  assert.equal(await say(), '')
  assert.equal(asked.length, 2)
})
