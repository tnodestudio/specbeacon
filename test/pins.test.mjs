import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPins } from '../src/studio/pins.ts'

test('a message gives its pins, and nothing that is not one', () => {
  const pin = { id: 'a', label: '1', file: 'site', frame: 'home', x: 10, y: 20.5 }
  assert.deepEqual(readPins([pin, { ...pin, id: 'b', x: null, y: null }, { ...pin, extra: 'text' }]), [pin, { ...pin, id: 'b', x: null, y: null }, pin])
  assert.deepEqual(readPins([{ ...pin, x: NaN }, { ...pin, y: '20' }, { ...pin, x: undefined }]), Array(3).fill({ ...pin, x: null, y: null }))
  assert.deepEqual(readPins([null, 'a', {}, { ...pin, id: 1 }, { ...pin, label: null }, { ...pin, file: undefined }, { ...pin, frame: {} }]), [])
  for (const list of [undefined, null, 'pins', { length: 1 }]) assert.deepEqual(readPins(list), [])
})
