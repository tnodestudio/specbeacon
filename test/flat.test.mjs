import assert from 'node:assert/strict'
import { test } from 'node:test'

const canStrip = process.features.typescript
const { flatOf } = canStrip ? await import('../src/studio/flat.ts') : {}
const opts = { skip: canStrip ? false : 'needs Node with type stripping' }
const box = { x: -100, y: -100, w: 200, h: 200 }
const near = (got, want, by = 1e-6) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < by, `${got} is not ${want}`))

test('a 2D transform written as 3D (translateZ(0), translate3d) stays exactly what it is', opts, () => {
  near(flatOf([2, 0.5, 0, 0, -0.5, 1, 0, 0, 0, 0, 1, 0, 30, 40, 0, 1], box, box), [2, 0.5, -0.5, 1, 30, 40])
})

test('a tilted plane in perspective comes near where it was, best in the part that is seen', opts, () => {
  // perspective(800px) rotateX(40deg)
  const [c, s, d] = [Math.cos((40 * Math.PI) / 180), Math.sin((40 * Math.PI) / 180), 800]
  const m = [1, 0, 0, 0, 0, c, s, -s / d, 0, -s, c, -c / d, 0, 0, 0, 1]
  const at = (x, y) => [x / (1 - (s * y) / d), (c * y) / (1 - (s * y) / d)]
  const seen = { x: -50, y: -50, w: 100, h: 100 }
  const [a, b, cc, dd, e, f] = flatOf(m, { x: -500, y: -500, w: 1000, h: 1000 }, seen)
  for (const [x, y] of [[0, 0], [40, 40], [-40, -40], [40, -40]]) near([a * x + cc * y + e, b * x + dd * y + f], at(x, y), 3)
})

test('a plane seen from its side, or behind the viewer, has no flat transform or a finite one', opts, () => {
  assert.equal(flatOf([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1], box, box), undefined)
  assert.ok(flatOf([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], box, box).every(Number.isFinite))
})
