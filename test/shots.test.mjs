import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { launchBrowser } from '../scripts/browser.mjs'
import { addShots, shotPath, takeShots } from '../scripts/shots.mjs'

const browser = await launchBrowser().then((b) => b.close().then(() => true), () => false)
const skip = browser ? false : 'no browser on this machine'
// what a built site has to answer: one page that draws the frame it is asked for
const STUDIO = `<!doctype html><link rel="stylesheet" href="/a/s.css"><div id="at"></div><script>
  const file = location.pathname.split('/')[2]
  const draw = { c: {}, a: { 'one two': '<div class="big">', tall: '<div style="width:100px;height:5000px">', long: '<div style="width:100px;height:1200px">', broken: '<div data-frame-error="no">' }, b: { one: '<div class="big">' } }[file]
  Object.assign(draw ?? {}, file === 'c' && {
    scrolled: '<div style="width:100px;height:100px;overflow:hidden"><div style="height:100px;background:red"></div><div style="height:100px;background:blue"></div></div>',
    blue: '<div style="width:100px;height:100px;background:blue">',
    late: '<div style="width:100px;height:100px">',
    restless: '<div style="width:100px;height:100px">',
  })
  // what a frame does for itself once it is drawn
  const then = {
    scrolled: (el) => (el.scrollTop = 100),
    late: (el) => setTimeout(() => (el.style.height = '200px'), 300),
    restless: (el) => setInterval(() => (el.title = performance.now()), 5),
  }
  window.__studio = (draw || file === 'c') && { frames: () => Object.keys(draw), renderOnly: (id) => {
    at.innerHTML = '<div data-frame-body data-frame-id="' + id + '">' + draw[id] + '</div></div>'
    then[id]?.(at.firstChild.firstChild)
  } }
</script>`
let ws, dist, log, said
const site = (frames) => {
  mkdirSync(join(dist, 'spec'), { recursive: true })
  mkdirSync(join(dist, 'a'))
  writeFileSync(join(dist, 'index.html'), STUDIO)
  writeFileSync(join(dist, 'a/s.css'), '.big { width: 480px; height: 240px; background: url("p.svg") }')
  writeFileSync(join(dist, 'a/p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240"><rect width="480" height="240" fill="red"/></svg>')
  writeFileSync(join(dist, 'spec/index.json'), JSON.stringify({ frames }))
}
/** The size of a lossy WebP picture. */
const sizeOf = (path) => {
  const b = readFileSync(join(dist, path))
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP')
  const at = b.indexOf('VP8 ') + 14
  return [b.readUInt16LE(at) & 0x3fff, b.readUInt16LE(at + 2) & 0x3fff]
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'shots-'))
  dist = join(ws, 'dist') // the pictures are kept beside it
  log = console.log
  said = []
  console.log = (line) => said.push(line)
})
afterEach(() => {
  console.log = log
  rmSync(ws, { recursive: true, force: true })
})

test('takes each frame whole up to the limit, marks a cut one in the index, and takes none that cannot be drawn', { skip }, async () => {
  site([{ file: 'a', id: 'one two' }, { file: 'a', id: 'broken' }, { file: 'a', id: 'tall' }, { file: 'a', id: 'long' }, { file: 'b', id: 'one' }])
  mkdirSync(join(dist, 'spec/shots/old'), { recursive: true })
  assert.deepEqual(await takeShots(dist), { taken: 4, frames: 5 })
  assert.deepEqual(sizeOf('spec/shots/a/one%20two.webp'), [240, 120])
  assert.deepEqual(sizeOf(shotPath('a', 'tall')), [100, 1200])
  assert.deepEqual(sizeOf(shotPath('a', 'long')), [100, 1200])
  assert.deepEqual(sizeOf(shotPath('b', 'one')), [240, 120])
  const marked = JSON.parse(readFileSync(join(dist, 'spec/index.json'), 'utf8')).frames.filter((f) => f.shotCut).map((f) => f.id)
  assert.deepEqual(marked, ['tall'])
  assert.ok(!existsSync(join(dist, shotPath('a', 'broken'))) && !existsSync(join(dist, 'spec/shots/old')))
})

test('a frame with the hash of one drawn before gets that picture again, and the page the size of each', { skip }, async () => {
  const frames = [{ file: 'a', id: 'one two', hash: 'h1' }, { file: 'a', id: 'tall', hash: 'h2' }]
  site(frames)
  await takeShots(dist)
  const before = frames.map((f) => readFileSync(join(dist, shotPath(f.file, f.id))))
  // the next build: one frame is new, the others are as they were. Drawn again, `tall` would now have no picture
  rmSync(dist, { recursive: true })
  site([...frames, { file: 'b', id: 'one', hash: 'h3' }])
  writeFileSync(join(dist, 'index.html'), `<head></head>${STUDIO.replace('height:5000px">', '"><i data-frame-error>')}`)
  assert.deepEqual(await takeShots(dist), { taken: 3, frames: 3 })
  assert.deepEqual(frames.map((f) => readFileSync(join(dist, shotPath(f.file, f.id)))), before)
  assert.deepEqual(JSON.parse(readFileSync(join(dist, 'spec/index.json'), 'utf8')).frames.map((f) => f.shotCut), [undefined, true, undefined])
  const page = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.deepEqual(JSON.parse(/__sizes=(.*?)<\/script><\/head>/.exec(page)[1]), { 'a/one two': { w: 480, h: 240 }, 'a/tall': { w: 100, h: 5000 }, 'b/one': { w: 480, h: 240 } })
})

test('takes a frame scrolled as it is, once it has set itself up, and one that never settles all the same', { skip }, async () => {
  site(['scrolled', 'blue', 'late', 'restless'].map((id) => ({ file: 'c', id })))
  assert.deepEqual(await takeShots(dist), { taken: 4, frames: 4 })
  assert.deepEqual(readFileSync(join(dist, shotPath('c', 'scrolled'))), readFileSync(join(dist, shotPath('c', 'blue'))))
  assert.deepEqual(sizeOf(shotPath('c', 'late')), [100, 200])
})

test('a publish goes on without pictures, and says why', async () => {
  site(Array.from({ length: 5000 }, (_, i) => ({ file: 'a', id: `${i}` })))
  await addShots(dist)
  assert.match(said[0], /^Publishing without small pictures of the frames: .* more than 5000 files/)
  writeFileSync(join(dist, 'spec/index.json'), 'not JSON')
  await addShots(dist)
  assert.match(said[1], /^Publishing without small pictures/)
  assert.ok(!existsSync(join(dist, 'spec/shots')))
})

test('an index that cannot be written whole after the pictures stays as the build wrote it', { skip }, async (t) => {
  site([{ file: 'a', id: 'tall' }])
  const good = readFileSync(join(dist, 'spec/index.json'), 'utf8')
  // a disk that is full halfway through the index
  const write = fs.writeFileSync
  t.after(() => ((fs.writeFileSync = write), syncBuiltinESMExports()))
  fs.writeFileSync = (to, data) => {
    if (!String(to).includes('index.json')) return write(to, data)
    write(to, data.slice(0, 20))
    throw new Error('ENOSPC: no space left on device, write')
  }
  syncBuiltinESMExports()
  await addShots(dist)
  assert.deepEqual(said, ['Publishing without small pictures of the frames: ENOSPC: no space left on device, write'])
  assert.equal(readFileSync(join(dist, 'spec/index.json'), 'utf8'), good)
  assert.deepEqual(readdirSync(join(dist, 'spec')), ['index.json'])
})
