import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixHeights } from '../scripts/frame-heights.mjs'

test('only heights written as a number in the frame itself are changed, and nothing else in the file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-heights-'))
  try {
    const source = `const PAGE = { height: 900 }
const frame = (id: string, height: number) => ({ id, height })
export const frames = [
  { id: 'a', width: 390, height: 844, render: () => <div style={{ height: 844 }} /> },
  { "id": "b", "height": 844 }, // a comment
  { id: 'c', height: PAGE.height },
  { id: 'a-long', height: 844 },
  frame('d', 844),
]
`
    mkdirSync(join(dir, 'screens'))
    const file = join(dir, 'screens', 'frames.tsx')
    writeFileSync(file, source)
    assert.deepEqual((await fixHeights(dir, { a: 1001, b: 7, c: 1, d: 2 })).sort(), ['a', 'b'])
    assert.equal(readFileSync(file, 'utf8'), source.replace("width: 390, height: 844", "width: 390, height: 1001").replace('"height": 844', '"height": 7'))
    assert.deepEqual(await fixHeights(dir, { c: 1 }), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
