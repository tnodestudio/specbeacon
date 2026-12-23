import assert from 'node:assert/strict'
import { test } from 'node:test'

// pins.ts is TypeScript; Node strips its types from 22.18 / 23.6 on. Older Node skips this test.
const typescript = !!process.features.typescript
const { readPins, readOpen, readColor, readMarks } = typescript ? await import('../src/studio/pins.ts') : {}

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

test('a message gives the pins a colour, with an ink that can be read on it', { skip: !typescript }, () => {
  assert.deepEqual(readColor('#7A3FF2'), { fill: 'rgb(122, 63, 242)', ink: '#fff' })
  assert.deepEqual(readColor('rgb(168, 132, 255)'), { fill: 'rgb(168, 132, 255)', ink: '#000' })
  assert.deepEqual([readColor('#000000').ink, readColor('#ffffff').ink], ['#fff', '#000'])
})

test('a colour that is missing, see-through or not a plain colour leaves the pins as they are', { skip: !typescript }, () => {
  for (const color of [undefined, null, 1, {}, '', 'red', '#7a3', '#7a3ff280', 'rgb(300, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(1, 2, 3); top: 0', 'url(https://example.com/a.png)', 'var(--panel)']) assert.equal(readColor(color), null, String(color))
})

test('a message gives the marks of frames, and nothing that is not one', { skip: !typescript }, () => {
  const m = { file: 'web', frame: 'home', mark: 'approved', out: false }
  assert.deepEqual(readMarks([m, { ...m, mark: 'changes', out: true }, { ...m, mark: 'looks fine', out: 'yes' }, { ...m, extra: '<b>' }]), [m, { ...m, mark: 'changes', out: true }, { ...m, mark: null }, m])
  assert.deepEqual(readMarks([null, 'a', {}, { ...m, file: 1 }, { ...m, frame: undefined }]), [])
  for (const list of [undefined, null, 'marks', { length: 1 }]) assert.deepEqual(readMarks(list), [])
})
