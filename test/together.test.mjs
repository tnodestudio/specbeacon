import assert from 'node:assert/strict'
import { test } from 'node:test'

// together.ts and pins.ts are TypeScript; Node strips their types from 22.18 / 23.6 on. Older Node skips this test.
const typescript = !!process.features.typescript
const { readAddress, addressFor, arrange, isSeen, MAX_FRAMES } = typescript ? await import('../src/studio/together.ts') : {}
const { readMarks } = typescript ? await import('../src/studio/pins.ts') : {}

test('an address names frames by file and id, in its order, and what is not a name is left out', { skip: !typescript }, () => {
  const names = [
    { file: 'web', frame: 'home' },
    { file: 'mobile', frame: 'home / dark?' },
    { file: 'web', frame: 'a&b=c' },
  ]
  assert.deepEqual(readAddress(addressFor(names).split('?')[1]), names)
  assert.deepEqual(readAddress('?f=a/b&f=a/b&f=nofile&f=/b&f=a/&g=x/y&f=c/d%2Fe'), [
    { file: 'a', frame: 'b' },
    { file: 'c', frame: 'd/e' },
  ])
  assert.deepEqual(readAddress(''), [])
  assert.equal(readAddress(Array.from({ length: 99 }, (_, i) => `f=a/${i}`).join('&')).length, MAX_FRAMES)
  // short enough for ten frames of an app
  assert.ok(addressFor(Array.from({ length: 10 }, (_, i) => ({ file: 'mobile-app', frame: `checkout-look-${i}` }))).length < 400)
})

test('a message gives the marks of frames, and nothing that is not one', { skip: !typescript }, () => {
  const m = { file: 'web', frame: 'home', mark: 'approved', out: false }
  assert.deepEqual(readMarks([m, { ...m, mark: 'changes', out: true }, { ...m, mark: 'looks fine', out: 'yes' }, { ...m, extra: '<b>' }]), [m, { ...m, mark: 'changes', out: true }, { ...m, mark: null }, m])
  assert.deepEqual(readMarks([null, 'a', {}, { ...m, file: 1 }, { ...m, frame: undefined }]), [])
  for (const list of [undefined, null, 'marks', { length: 1 }]) assert.deepEqual(readMarks(list), [])
})

test('frames stand beside each other while they stay readable, and one after the other in a narrow window', { skip: !typescript }, () => {
  const wide = arrange([1280, 1280, 390, 390], 1216, false)
  assert.deepEqual(wide.map((p) => p.row), [0, 0, 0, 0])
  assert.ok(wide[0].scale >= 0.3 && wide[0].scale === wide[3].scale)
  assert.deepEqual(arrange([1280, 1280, 390, 390], 704, false).map((p) => p.row), [0, 1, 1, 1])
  assert.deepEqual(arrange([320], 1000, false), [{ row: 0, scale: 1 }])
  const phone = arrange([1600, 320], 288, true)
  assert.deepEqual(phone.map((p) => p.row), [0, 1])
  assert.deepEqual(phone.map((p) => p.scale), [288 / 1600, 0.9])
  assert.deepEqual(arrange([], 500, false), [])
})

test('a frame is seen once half of it, or half of the window for a taller one, has been on the screen', { skip: !typescript }, () => {
  assert.equal(isSeen(99, 200, 800), false)
  assert.equal(isSeen(100, 200, 800), true)
  // eight times as tall as wide: the window full of it is half of the window
  assert.equal(isSeen(399, 3200, 800), false)
  assert.equal(isSeen(400, 3200, 800), true)
  // a very tall window, a very low one
  assert.equal(isSeen(50, 100, 5000), true)
  assert.equal(isSeen(40, 3200, 80), true)
  for (const [v, f] of [[0, 0], [0, 100], [100, 0]]) assert.equal(isSeen(v, f, 800), false)
})
