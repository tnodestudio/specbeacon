import assert from 'node:assert/strict'
import { test } from 'node:test'

// view.ts is TypeScript; Node strips its types from 22.18 / 23.6 on. Older Node skips these tests.
const typescript = !!process.features.typescript
const { MAX_K, MIN_K, fitting, inSight, keptIn, middleOf, nearest, pinched } = typescript ? await import('../src/studio/view.ts') : {}

const world = (v, p) => [(p.x - v.x) / v.k, (p.y - v.y) / v.k]

test('what is under two fingers stays under them as they move', { skip: !typescript }, () => {
  const view = { x: 30, y: -20, k: 0.5 }
  const from = [{ x: 100, y: 100 }, { x: 200, y: 300 }]
  const to = [{ x: 60, y: 140 }, { x: 260, y: 540 }]
  const after = pinched(view, from, to)
  assert.equal(after.k, 1)
  for (const i of [0, 1]) assert.deepEqual(world(after, to[i]), world(view, from[i]))
})

test('a pinch past the largest zoom keeps the middle in place', { skip: !typescript }, () => {
  const view = { x: 0, y: 0, k: MAX_K / 2 }
  const after = pinched(view, [{ x: 90, y: 50 }, { x: 110, y: 50 }], [{ x: 0, y: 50 }, { x: 200, y: 50 }])
  assert.equal(after.k, MAX_K)
  assert.deepEqual(world(after, { x: 100, y: 50 }), world(view, { x: 100, y: 50 }))
})

test('the frame at a point of the window is the one under it, or else the nearest', { skip: !typescript }, () => {
  const boxes = [{ id: 'left', x: 0, y: 0, w: 100, h: 400 }, { id: 'right', x: 300, y: 0, w: 100, h: 100 }]
  const at = (x, y, v = { x: 0, y: 0, k: 1 }) => nearest(v, { x, y }, boxes)?.id
  assert.equal(at(50, 390), 'left')
  assert.equal(at(260, 50), 'right')
  assert.equal(at(260, 380), 'left') // the other one is nearer sideways only
  assert.equal(at(50, 50, { x: -100, y: 0, k: 0.5 }), 'right')
  assert.equal(nearest({ x: 0, y: 0, k: 1 }, { x: 0, y: 0 }, []), undefined)
})

test('what is in the middle stays there, as large as it was, when a panel takes a part of the window', { skip: !typescript }, () => {
  const view = { x: 30, y: -20, k: 0.5 }
  const was = { x: 272, y: 72, w: 656, h: 656 }
  const now = { x: 16, y: 72, w: 358, h: 236 }
  const after = keptIn(view, was, now)
  assert.equal(after.k, view.k)
  assert.deepEqual(world(after, middleOf(now)), world(view, middleOf(was)))
})

test('a place out of sight comes to the nearest edge, and one in sight moves nothing', { skip: !typescript }, () => {
  const view = { x: 0, y: 0, k: 0.5 }
  const area = { x: 100, y: 50, w: 200, h: 100 }
  assert.equal(inSight(view, { x: 400, y: 200 }, area), view)
  const after = inSight(view, { x: 1000, y: 0 }, area)
  assert.deepEqual([after.x + 1000 * after.k, after.y, after.k], [300, 50, 0.5])
})

test('a frame fits whole, but in a low window it takes the width from its top', { skip: !typescript }, () => {
  const frame = { x: 100, y: 200, w: 400, h: 800 }
  const high = { x: 0, y: 72, w: 800, h: 600 }
  const low = { x: 16, y: 72, w: 360, h: 200 }
  const whole = fitting(frame, high, 1.5, true)
  assert.equal(whole.k, 0.75)
  assert.deepEqual(world(whole, middleOf(high)), [300, 600])
  const wide = fitting(frame, low, 1.5, true)
  assert.equal(wide.k, 0.9)
  assert.ok(Math.abs(wide.y + frame.y * wide.k - low.y) < 1e-9)
  assert.equal(fitting(frame, low, 1.5, false).k, 0.25) // several frames still fit whole
  assert.equal(fitting({ ...frame, h: 1e6 }, high, 1, false).k, MIN_K)
})
