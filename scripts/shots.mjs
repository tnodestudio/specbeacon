// Small pictures of the design's frames, which `specbeacon publish` puts in the built site for the hosted studio's lists:
// spec/shots/<file>/<frame>.webp, each name encoded as in an address. They show the whole frame, down to TALLEST times
// its width; below that the foot is cut, and the frame's entry in spec/index.json gets `shotCut: true` (the index is
// written before the pictures, so this step adds it). A picture is an extra: a frame that cannot be drawn gets none, and without a browser there are none, but the publish goes on.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { launchBrowser } from './browser.mjs'

const WIDTH = 240 // three times the width they are shown at
const TALLEST = 12 // times the frame's width; our longest frame is 7.7. At WIDTH it stays far below WebP's 16,383 px
const AT_ONCE = 4
const PER_PAGE = 20
const MAX_FILES = 5000 // the hosted studio takes no more in one version
const HOST = 'http://design.invalid' // nothing answers there: every request is answered from the built site
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', md: 'text/markdown', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' }

/** Where the built site has the picture of a frame. The hosted studio looks for it there. */
export const shotPath = (file, frame) => `spec/shots/${encodeURIComponent(file)}/${encodeURIComponent(frame)}.webp`

/** The file of the built site that answers an address. An address of the studio itself is its one page. */
function fileFor(dist, pathname) {
  let path = resolve(dist, 'index.html')
  try {
    const asked = resolve(dist, `.${decodeURIComponent(pathname)}`)
    if (asked.startsWith(resolve(dist) + sep) && existsSync(asked) && statSync(asked).isFile()) path = asked
  } catch {
    // not an address that names a file
  }
  return { body: readFileSync(path), contentType: TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream' }
}

/** In the studio: draws one frame alone, and gives its markup and the styles, or null if it cannot be drawn. */
async function drawFrame(id) {
  // the studio's page is behind the one with the copy, and Chrome may give a page that is not in front one frame a second
  const next = () => new Promise((r) => (requestAnimationFrame(() => r()), setTimeout(r, 50)))
  window.__studio.renderOnly(id)
  const find = () => document.querySelector(`[data-frame-body][data-frame-id="${CSS.escape(id)}"]`)
  for (let i = 0; i < 300 && !find(); i++) await next()
  for (let i = 0; i < 3; i++) await next()
  const el = find()
  if (!el || el.querySelector('[data-frame-error]')) return null
  // url(...) in a rule is relative to its sheet, and the copy has none
  const css = [...document.styleSheets].map((sheet) => {
    try {
      return [...sheet.cssRules].map((r) => r.cssText.replace(/url\(["']?([^"')]+)["']?\)/g, (_, u) => `url("${new URL(u, sheet.href || location.href).href}")`)).join('\n')
    } catch {
      return ''
    }
  })
  return { html: el.outerHTML, css: css.join('\n') }
}

/** In a blank page: shows a copy of the frame as it is once nothing moves, and gives its size. */
async function showCopy({ html, css }) {
  const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]) // a picture of another site may never come
  document.head.innerHTML = '<style></style>'
  document.head.firstChild.textContent = css
  document.body.style.cssText = 'margin:0;background:#fff'
  document.body.innerHTML = `<div style="display:inline-block">${html}</div>`
  await soon(Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]))
  for (const a of document.getAnimations()) {
    try {
      a.finish()
    } catch {
      a.cancel() // it has no end
    }
  }
  const { x, y, width, height } = document.querySelector('[data-frame-body]').firstElementChild.getBoundingClientRect()
  return { x, y, width, height }
}

/** Takes the pictures of the built site in `dist` into it. Returns how many, of how many frames. Throws without a browser. */
export async function takeShots(dist, { within = 180_000 } = {}) {
  const index = JSON.parse(readFileSync(join(dist, 'spec/index.json'), 'utf8'))
  rmSync(join(dist, 'spec/shots'), { recursive: true, force: true })
  const browser = await launchBrowser()
  const timer = setTimeout(() => browser.close(), within) // what is under way then fails, and so ends
  let taken = 0
  const cut = new Set() // frames whose picture ends above their foot
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' })
    await ctx.route(`${HOST}/**`, (r) => {
      const { pathname } = new URL(r.request().url())
      return r.fulfill(pathname === '/__blank' ? { contentType: 'text/html', body: '<!doctype html><title></title>' } : fileFor(dist, pathname))
    })
    const jobs = [...new Set(index.frames.map((f) => f.file))].flatMap((file) => {
      const frames = index.frames.filter((f) => f.file === file)
      return Array.from({ length: Math.ceil(frames.length / PER_PAGE) }, (_, i) => [file, frames.slice(i * PER_PAGE, (i + 1) * PER_PAGE)])
    })
    const take = async ([file, frames]) => {
      const [studio, copy] = await Promise.all([ctx.newPage(), ctx.newPage()])
      await Promise.all([studio.goto(`${HOST}/s/${encodeURIComponent(file)}`), copy.goto(`${HOST}/__blank`)])
      await studio.waitForFunction(() => window.__studio?.frames().length > 0, null, { timeout: 30_000 })
      const cdp = await ctx.newCDPSession(copy)
      for (const frame of frames) {
        const { id } = frame
        try {
          const drawn = await studio.evaluate(drawFrame, id)
          const at = drawn && (await copy.evaluate(showCopy, drawn))
          if (!at?.width || !at.height) continue
          const height = Math.min(at.height, at.width * TALLEST)
          const clip = { ...at, height, scale: Math.min(1, WIDTH / at.width) }
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 80, clip, captureBeyondViewport: true })
          const to = join(dist, shotPath(file, id))
          mkdirSync(dirname(to), { recursive: true })
          writeFileSync(to, Buffer.from(data, 'base64'))
          taken++
          if (height < at.height) cut.add(frame)
        } catch {
          if (!browser.isConnected()) return
        }
      }
      await Promise.all([studio.close(), copy.close()])
    }
    const work = async () => {
      // a file of the design that does not open leaves the pictures of the others
      for (let job; browser.isConnected() && (job = jobs.shift()); ) await take(job).catch(() => {})
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
  } finally {
    clearTimeout(timer)
    await browser.close().catch(() => {})
  }
  for (const f of index.frames) {
    if (cut.has(f)) f.shotCut = true
    else delete f.shotCut
  }
  // whole or not at all: a write that breaks off (a full disk) leaves the index the build wrote
  const whole = join(dist, 'spec/index.json')
  const part = `${whole}.part`
  try {
    writeFileSync(part, JSON.stringify(index, null, 1))
    renameSync(part, whole)
  } finally {
    rmSync(part, { force: true })
  }
  return { taken, frames: index.frames.length }
}

/** The pictures as a step of `publish`: says how it went, and never stops it. */
export async function addShots(dist) {
  try {
    const { frames } = JSON.parse(readFileSync(join(dist, 'spec/index.json'), 'utf8'))
    rmSync(join(dist, 'spec/shots'), { recursive: true, force: true })
    const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length
    if (files + frames.length > MAX_FILES) throw new Error(`with them the build would have more than ${MAX_FILES} files.`)
    const r = await takeShots(dist)
    console.log(`Took small pictures of ${r.taken} of ${r.frames} frames.`)
  } catch (e) {
    rmSync(join(dist, 'spec/shots'), { recursive: true, force: true })
    console.log(`Publishing without small pictures of the frames: ${e.message}`)
  }
}
