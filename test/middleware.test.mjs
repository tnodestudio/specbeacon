import assert from 'node:assert/strict'
import { test } from 'node:test'

// functions/_middleware.ts is TypeScript; Node strips its types from 22.18 / 23.6 on. Older Node skips these tests.
const typescript = !!process.features.typescript
const gate = typescript ? (await import('../functions/_middleware.ts')).onRequest : null

const basic = (user, password) => ({ Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` })
const call = (env, headers = {}) =>
  gate({ request: new Request('https://acme-design.pages.dev/f/app/home', { headers }), env, next: async () => new Response('design') })

const users = JSON.stringify({ alice: 'alice-secret', bob: 'bob-secret' })

test('shared password: any user name gets in, a wrong password does not', { skip: !typescript }, async () => {
  const env = { STUDIO_PASSWORD: 'team-secret' }
  const ok = await call(env, basic('anyone', 'team-secret'))
  assert.equal(ok.status, 200)
  assert.equal(await ok.text(), 'design')
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-store')
  assert.equal((await call(env, basic('anyone', 'wrong'))).status, 401)
  assert.equal((await call(env)).status, 401)
})

test('STUDIO_USERS: each person signs in with their own name and password', { skip: !typescript }, async () => {
  const env = { STUDIO_USERS: users }
  assert.equal((await call(env, basic('alice', 'alice-secret'))).status, 200)
  assert.equal((await call(env, basic('bob', 'bob-secret'))).status, 200)
  assert.equal((await call(env, basic('alice', 'bob-secret'))).status, 401)
  assert.equal((await call(env, basic('carol', 'alice-secret'))).status, 401)
  assert.equal((await call(env, basic('', 'alice-secret'))).status, 401)
})

test('a person removed from STUDIO_USERS is refused', { skip: !typescript }, async () => {
  const env = { STUDIO_USERS: JSON.stringify({ bob: 'bob-secret' }) }
  assert.equal((await call(env, basic('alice', 'alice-secret'))).status, 401)
})

test('both secrets: personal passwords and the shared one each get in', { skip: !typescript }, async () => {
  const env = { STUDIO_USERS: users, STUDIO_PASSWORD: 'team-secret' }
  assert.equal((await call(env, basic('alice', 'alice-secret'))).status, 200)
  assert.equal((await call(env, basic('agent', 'team-secret'))).status, 200)
})

test('a malformed STUDIO_USERS closes the site, even to the shared password', { skip: !typescript }, async () => {
  for (const bad of ['not json', '["alice"]', '{"alice": 1}', '{"a:b": "x"}', '{"alice": ""}']) {
    const res = await call({ STUDIO_USERS: bad, STUDIO_PASSWORD: 'team-secret' }, basic('agent', 'team-secret'))
    assert.equal(res.status, 503, bad)
  }
})

test('no secret at all: 503', { skip: !typescript }, async () => {
  assert.equal((await call({}, basic('agent', 'x'))).status, 503)
})
