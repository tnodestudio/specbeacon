import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkProblem, linksIn } from '../scripts/check-links.mjs'

const HOSTS = ['acme-design.pages.dev']
const design = {
  files: [{ id: 'app' }, { id: 'web' }],
  frames: [
    { file: 'app', id: 'login', page: 'Log In', section: 'Form' },
    { file: 'app', id: 'home', page: 'Home', group: 'Home' },
    { file: 'web', id: 'w-login', page: 'Log In' },
    { file: 'web', id: 'w-jobs', page: 'Jobs' },
  ],
  flows: [{ id: 'app-log-in', file: 'app', group: 'Log In', steps: [{ screen: 'login' }] }],
  entries: [{ id: 'web-log-in', pages: { web: ['Log In'] } }],
  concepts: [{ id: 'booking' }],
}
const why = (path, host = 'https://acme-design.pages.dev') => linkProblem(`${host}${path}`, design, HOSTS)

test('links to what the design has are fine', () => {
  for (const path of ['', '/', '/f/app/login', '/f/app/login.md', '/s/app', '/s/app/log-in', '/s/app/log-in/form', '/#play/web-log-in', '/#prototype', '/#prototype/app-log-in', '/s/app/log-in#prototype', '/s/web/log-in#prototype', '/s/web/log-in#prototype/app-log-in', '/concept', '/concept/booking/confirm']) assert.equal(why(path), null, path)
})

test('links to something that is gone say what is missing', () => {
  assert.match(why('/f/app/nope'), /no frame "nope" in file "app"/)
  assert.match(why('/f/web/login'), /frame "login" is in file "app", not "web"/)
  assert.match(why('/s/app/log-in/errors'), /no page or section "log-in\/errors"/)
  assert.match(why('/s/mobile/log-in'), /no studio file "mobile" \(there is app, web\)/)
  assert.match(why('/#play/app-log-in'), /no interactive prototype "app-log-in" \(there is web-log-in\)/)
  assert.match(why('/#prototype/web-log-in'), /no flow "web-log-in"/)
  assert.match(why('/concept/nope'), /no concept "nope"/)
})

test('a link to the Prototype tab of a page without flows and prototypes is a problem', () => {
  assert.match(why('/s/web/jobs#prototype'), /Prototype tab of "Jobs" is empty/)
  assert.match(why('/s/app/home#prototype'), /Prototype tab of "Home" is empty/)
})

test('previews of the deployed site and local studios count, other sites do not', () => {
  assert.match(why('/#play/nope', 'https://3f9a.acme-design.pages.dev'), /no interactive prototype/)
  assert.match(why('/f/app/nope', 'http://localhost:5174'), /no frame/)
  assert.equal(why('/s/other/page', 'http://localhost:3000'), null)
  assert.equal(why('/f/app/nope', 'https://other-design.pages.dev'), null)
  assert.equal(why('/f/app/nope', 'https://not-acme-design.pages.dev'), null)
})

test('links are read from prose, markdown links and lines of their own, with their line', () => {
  const md = 'See https://a.dev/s/app, or [the form](https://a.dev/f/app/login).\n\nhttps://a.dev/#play/x\nhttps://a.dev/concept/<name>\n'
  assert.deepEqual(linksIn(md), [
    { url: 'https://a.dev/s/app', line: 1 },
    { url: 'https://a.dev/f/app/login', line: 1 },
    { url: 'https://a.dev/#play/x', line: 3 },
  ])
})
