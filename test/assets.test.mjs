import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { assetList, assetNames, imageSize, mimeOf, readAsset, saveFile, sha256, svgKey, writeAssets } from '../scripts/assets.mjs'

let dir

const write = (path, data) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), data)
}

/** Header bytes of a PNG of the given size (signature and IHDR; enough for imageSize). */
function png(w, h) {
  const b = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8)
  b.write('IHDR', 12, 'latin1')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds-assets-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('imageSize reads PNG, GIF, JPEG and WebP headers', () => {
  assert.deepEqual(imageSize(png(640, 480)), { width: 640, height: 480 })

  const gif = Buffer.alloc(13)
  gif.write('GIF89a', 0, 'latin1')
  gif.writeUInt16LE(32, 6)
  gif.writeUInt16LE(16, 8)
  assert.deepEqual(imageSize(gif), { width: 32, height: 16 })

  // SOI, an APP0 segment to skip, then SOF0 with height 300 and width 400
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(imageSize(jpeg), { width: 400, height: 300 })

  const webp = (chunk, fill) => {
    const b = Buffer.alloc(30)
    b.write('RIFF', 0, 'latin1')
    b.write('WEBP', 8, 'latin1')
    b.write(chunk, 12, 'latin1')
    fill(b)
    return b
  }
  const vp8x = webp('VP8X', (b) => {
    b.writeUIntLE(1999, 24, 3)
    b.writeUIntLE(999, 27, 3)
  })
  assert.deepEqual(imageSize(vp8x), { width: 2000, height: 1000 })
  const vp8l = webp('VP8L', (b) => {
    b[20] = 0x2f
    b.writeUInt32LE((300 - 1) | ((200 - 1) << 14), 21)
  })
  assert.deepEqual(imageSize(vp8l), { width: 300, height: 200 })
  const vp8 = webp('VP8 ', (b) => {
    b.writeUInt16LE(120, 26)
    b.writeUInt16LE(90, 28)
  })
  assert.deepEqual(imageSize(vp8), { width: 120, height: 90 })
})

test('imageSize reads SVG width and height, else the viewBox', () => {
  const svg = (attrs) => Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><path d="M0 0"/></svg>`)
  assert.deepEqual(imageSize(svg('width="24" height="24" viewBox="0 0 48 48"')), { width: 24, height: 24 })
  assert.deepEqual(imageSize(svg('viewBox="0 0 120 40"'), 'logo.svg'), { width: 120, height: 40 })
  assert.deepEqual(imageSize(svg('width="100%" height="32px" viewBox="0 0 96 32"')), { width: 96, height: 32 })
  assert.equal(imageSize(svg('width="100%"')), null)
})

test('imageSize returns null for unknown or cut-off files', () => {
  assert.equal(imageSize(Buffer.from('hello')), null)
  assert.equal(imageSize(Buffer.from([0xff, 0xd8, 0xff])), null)
  assert.equal(imageSize(Buffer.alloc(0)), null)
})

test('assetList lists the files with size, hash and the sources that name them', () => {
  const a = png(64, 32)
  write('assets/a.png', a)
  write('assets/logo.svg', '<svg viewBox="0 0 10 5"></svg>')
  write('assets/.gitkeep', '')
  write('screens/Home.tsx', "<img src={asset('a.png')} />")
  write('master/generated/Brand.tsx', "backgroundImage: `url(${asset('logo.svg')})`")
  write('ui/theme.css', '.x { background: url(../assets/a.png) }')
  write('generated/tokens.ts', "'a.png'")
  write('screens/Home.md', 'a.png')

  assert.deepEqual(assetNames(dir), ['a.png', 'logo.svg'])
  const rows = assetList(dir)
  assert.deepEqual(rows, [
    { name: 'a.png', type: 'image/png', bytes: a.length, width: 64, height: 32, sha256: sha256(a), svgKey: null, usedIn: ['screens/Home.tsx', 'ui/theme.css'] },
    { name: 'logo.svg', type: 'image/svg+xml', bytes: 30, width: 10, height: 5, sha256: sha256(Buffer.from('<svg viewBox="0 0 10 5"></svg>')), svgKey: svgKey(Buffer.from('<svg viewBox="0 0 10 5"></svg>')), usedIn: ['master/generated/Brand.tsx'] },
  ])
})

test('assets in folders are listed, read and published by their path in assets/', () => {
  write('assets/fonts/inter-latin.woff2', 'wOF2')
  write('assets/fonts/.DS_Store', '')
  write('assets/voice.mp3', 'ID3')
  write('master/base.css', "@font-face { src: url('../assets/fonts/inter-latin.woff2') }")
  assert.deepEqual(assetNames(dir), ['fonts/inter-latin.woff2', 'voice.mp3'])
  const [font, voice] = assetList(dir)
  assert.deepEqual([font.type, font.width, font.usedIn], ['font/woff2', null, ['master/base.css']])
  assert.deepEqual([voice.type, voice.usedIn], ['audio/mpeg', []])
  assert.equal(readAsset(dir, 'fonts/inter-latin.woff2').toString(), 'wOF2')
  assert.equal(readAsset(dir, 'fonts/../../studio.json'), null)
  writeAssets(join(dir, 'dist'), dir)
  assert.equal(readFileSync(join(dir, 'dist', 'spec', 'assets', 'fonts', 'inter-latin.woff2'), 'utf8'), 'wOF2')
})

test('a file is not counted as used where only a longer name contains it', () => {
  write('assets/logo.png', png(1, 1))
  write('assets/big-logo.png', png(1, 1))
  write('screens/A.tsx', "asset('big-logo.png')")
  write('screens/B.tsx', "asset('logo.png')")
  assert.deepEqual(assetList(dir).map((r) => [r.name, r.usedIn]), [['big-logo.png', ['screens/A.tsx']], ['logo.png', ['screens/B.tsx']]])
})

test('assetList is empty without an assets folder', () => {
  assert.deepEqual(assetList(dir), [])
})

test('readAsset only reads files of the assets folder', () => {
  write('assets/a.png', png(1, 1))
  write('studio.json', '{}')
  assert.equal(readAsset(dir, 'a.png').length, 33)
  assert.equal(readAsset(dir, '../studio.json'), null)
  assert.equal(readAsset(dir, 'missing.png'), null)
})

test('writeAssets copies the files and writes the manifest for remote mode', () => {
  write('assets/a.png', png(2, 2))
  const dist = join(dir, 'dist')
  const rows = writeAssets(dist, dir)
  assert.equal(rows.length, 1)
  assert.deepEqual(readFileSync(join(dist, 'spec', 'assets', 'a.png')), png(2, 2))
  assert.deepEqual(JSON.parse(readFileSync(join(dist, 'spec', 'assets.json'), 'utf8')), rows)
})

test('saveFile stays inside the base folder, also through links', { skip: process.platform === 'win32' && 'links need rights there' }, () => {
  const [base, other] = ['app', 'other'].map((d) => join(realpathSync(dir), d))
  for (const d of [join(base, 'src', 'assets'), other]) mkdirSync(d, { recursive: true })
  const save = (to, name = 'x.png', data = 'new') => relative(base, saveFile(base, to, name, Buffer.from(data)).path)
  assert.equal(save('src/assets/logo.png'), join('src', 'assets', 'logo.png'))
  assert.equal(save('src/assets'), join('src', 'assets', 'x.png'))
  assert.equal(save('new/folder/'), join('new', 'folder', 'x.png'))
  assert.equal(save('.'), 'x.png')
  assert.equal(save('src/assets/', 'img\\..\\..\\y.png'), join('src', 'assets', 'y.png'))
  mkdirSync(join(base, 'versions', 'v2'), { recursive: true })
  symlinkSync(join(base, 'versions', 'v2'), join(base, 'current'))
  assert.equal(save('current/../b.png'), join('versions', 'b.png')) // as the system reads it
  symlinkSync(base, join(other, 'app'))
  assert.equal(save(join(other, 'app', 'a.png')), 'a.png') // the same folder by another path
  writeFileSync(join(other, 'theirs.png'), 'old')
  symlinkSync(other, join(base, 'out'))
  symlinkSync(join(other, 'theirs.png'), join(base, 'link.png'))
  symlinkSync(join(other, 'none.png'), join(base, 'none.png'))
  for (const to of ['../a.png', '/etc/a.png', '~/a.png', 'out/', 'out/a.png', 'link.png']) assert.throws(() => save(to), /must be a file inside/, to)
  assert.throws(() => save('none.png'), /a link to something that does not exist/)
  assert.throws(() => save('none/../out/a.png'), /none does not exist/)
  assert.deepEqual([readdirSync(other).sort(), readFileSync(join(other, 'theirs.png'), 'utf8')], [['app', 'theirs.png'], 'old'])
  for (const root of ['/', homedir()]) assert.throws(() => saveFile(root, 'src/', 'x.png', Buffer.from('')), /absolute path/)
})

test('saveFile replaces only what the agent names, and only a file of the same kind', () => {
  const save = (to, name, data) => saveFile(dir, to, name, Buffer.from(data)).replaced
  assert.deepEqual([save('a/', 'light/logo.svg', '1'), save('a/', 'light/logo.svg', '1')], [false, true])
  assert.throws(() => save('a/', 'dark/logo.svg', '2'), /there already, with other content/)
  assert.equal(readFileSync(join(dir, 'a', 'logo.svg'), 'utf8'), '1')
  assert.equal(save('a/logo.svg', 'dark/logo.svg', '2'), true)
  assert.equal(save('a/photo.jpg', 'photo.JPEG', '3'), false)
  linkSync(join(dir, 'a', 'photo.jpg'), join(dir, 'also.jpg'))
  assert.equal(save('a/photo.jpg', 'photo.jpg', '4'), true)
  assert.deepEqual([readFileSync(join(dir, 'also.jpg'), 'utf8'), readdirSync(join(dir, 'a')).sort()], ['3', ['logo.svg', 'photo.jpg']])
  assert.equal(save('b/', 'brand\\LICENSE', '5'), false)
  for (const to of ['package.json', '.zshrc', '.git/hooks/pre-commit', 'src/icons']) assert.throws(() => save(to, 'logo.svg', '4'), /must end in \.svg/, to)
  assert.throws(() => save('.zshrc', 'LICENSE', '4'), /must be named LICENSE/)
})

test('svgKey matches an SVG file with the text Vite inlines it as', () => {
  const file = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">\n  <path fill="#FFC107" d="M43.6 20.1H42"/>\n</svg>\n')
  // what svgToDataURL makes of it, decoded: trimmed, no space between tags, single quotes, spaces collapsed
  const inlined = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'><path fill='#FFC107' d='M43.6 20.1H42'/></svg>")
  assert.equal(svgKey(inlined), svgKey(file))
  assert.notEqual(svgKey(Buffer.from('<svg viewBox="0 0 48 47"></svg>')), svgKey(file))
})

test('mimeOf knows the image types', () => {
  assert.equal(mimeOf('a.JPG'), 'image/jpeg')
  assert.equal(mimeOf('a.webp'), 'image/webp')
  assert.equal(mimeOf('a.bin'), 'application/octet-stream')
})
