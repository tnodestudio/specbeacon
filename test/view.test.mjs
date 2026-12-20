import assert from 'node:assert/strict'
import { test } from 'node:test'

// view.ts is TypeScript; Node strips its types from 22.18 / 23.6 on. Older Node skips these tests.
const typescript = !!process.features.typescript
const { MAX_K, pinched } = typescript ? await import('../src/studio/view.ts') : {}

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
