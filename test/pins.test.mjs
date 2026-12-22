import assert from 'node:assert/strict'
import { test } from 'node:test'

// pins.ts is TypeScript; Node strips its types from 22.18 / 23.6 on. Older Node skips this test.
const typescript = !!process.features.typescript
const { readPins, readOpen } = typescript ? await import('../src/studio/pins.ts') : {}

test('a message gives its pins, and nothing that is not one', { skip: !typescript }, () => {
  const pin = { id: 'a', label: '1', file: 'site', frame: 'home', x: 10, y: 20.5 }
  assert.deepEqual(readPins([pin, { ...pin, id: 'b', x: null, y: null }, { ...pin, extra: 'text' }]), [pin, { ...pin, id: 'b', x: null, y: null }, pin])
  assert.deepEqual(readPins([{ ...pin, x: NaN }, { ...pin, y: '20' }, { ...pin, x: undefined }]), Array(3).fill({ ...pin, x: null, y: null }))
  assert.deepEqual(readPins([null, 'a', {}, { ...pin, id: 1 }, { ...pin, label: null }, { ...pin, file: undefined }, { ...pin, frame: {} }]), [])
  for (const list of [undefined, null, 'pins', { length: 1 }]) assert.deepEqual(readPins(list), [])
})

test('a message says which pin is open, and an older page says none', { skip: !typescript }, () => {
  assert.equal(readOpen('a'), 'a')
  for (const id of [undefined, null, 1, {}]) assert.equal(readOpen(id), null)
})
