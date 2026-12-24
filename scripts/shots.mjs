// Small pictures of the design's frames, which `specbeacon publish` puts in the built site for the hosted studio's lists:
// spec/shots/<file>/<frame>.webp, each name encoded as in an address. They show the whole frame, down to TALLEST times
// its width; below that the foot is cut, and the frame's entry in spec/index.json gets `shotCut: true` (the index is
// written before the pictures, so this step adds it). A frame is taken once it has settled (drawFrame says what that is),
// with each of its parts scrolled as it then is. A picture is an extra: a frame that cannot be drawn gets none, and without a browser there are none, but the publish goes on.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { launchBrowser } from './browser.mjs'

const WIDTH = 240 // three times the width they are shown at
const TALLEST = 12 // times the frame's width; our longest frame is 7.7. At WIDTH it stays far below WebP's 16,383 px
const AT_ONCE = 4
const PER_PAGE = 20
const SETTLE = 2000 // the longest a frame is waited for; one that never settles is taken as it then is
const SHORT = 1000 // a frame's timers up to this long are waited for: it sets itself up with them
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

/** In every page, before its code: keeps count of the short timers that have yet to run, in window.__timers. */
function countTimers(short) {
  const { setTimeout: set, clearTimeout: clear } = window
  const waiting = (window.__timers = new Set())
  window.setTimeout = (run, ms, ...args) => {
    if (typeof run !== 'function' || ms > short) return set(run, ms, ...args)
    const id = set(() => (waiting.delete(id), run.apply(window, args)), ms)
    waiting.add(id)
    return id
  }
  window.clearTimeout = window.clearInterval = (id) => (waiting.delete(id), clear(id))
}

/**
 * In the studio: draws one frame alone, waits until it has settled, and gives its markup and the styles, or null if it
 * cannot be drawn. Settled: fonts and pictures are in, no short timer or animation that ends is under way, and nothing
 * in the frame has changed or scrolled for three drawn frames.
 */
async function drawFrame([id, within]) {
  // A drawn frame: only then do the observers of a page run. The timer is for a page that gets none, and is cleared, so
  // that it is not waited for.
  const next = () => new Promise((r) => {
    const timer = setTimeout(r, 1100)
    requestAnimationFrame(() => (clearTimeout(timer), r()))
  })
  const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))])
  // a frame measures itself as it is drawn, so the fonts have to be there before it is
  await soon(Promise.all([...document.fonts].map((f) => f.load().catch(() => {}))))
  window.__studio.renderOnly(id)
  const find = () => document.querySelector(`[data-frame-body][data-frame-id="${CSS.escape(id)}"]`)
  for (let i = 0; i < 300 && !find(); i++) await next()
  const el = find()
  if (!el) return null
  let quiet = 0
  const stir = () => (quiet = 0)
  const watch = new MutationObserver(stir)
  watch.observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
  el.addEventListener('scroll', stir, true)
  const busy = () =>
    window.__timers.size > 0 ||
    document.fonts.status !== 'loaded' ||
    [...el.querySelectorAll('img')].some((i) => !i.complete && i.loading !== 'lazy') ||
    el.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)
  for (const end = performance.now() + within; quiet < 3 && performance.now() < end; ) {
    quiet++
    await next()
    if (busy()) stir()
  }
  watch.disconnect()
  el.removeEventListener('scroll', stir, true)
  if (el.querySelector('[data-frame-error]')) return null
  // markup does not say how far its parts are scrolled
  const scrolled = [el, ...el.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft)
  for (const e of scrolled) e.setAttribute('data-shot-scroll', `${e.scrollTop} ${e.scrollLeft}`)
  const html = el.outerHTML
  for (const e of scrolled) e.removeAttribute('data-shot-scroll')
  // url(...) in a rule is relative to its sheet, and the copy has none
  const css = [...document.styleSheets].map((sheet) => {
    try {
      return [...sheet.cssRules].map((r) => r.cssText.replace(/url\(["']?([^"')]+)["']?\)/g, (_, u) => `url("${new URL(u, sheet.href || location.href).href}")`)).join('\n')
    } catch {
      return ''
    }
  })
  return { html, css: css.join('\n') }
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
  for (const e of document.querySelectorAll('[data-shot-scroll]')) {
    const [top, left] = e.dataset.shotScroll.split(' ').map(Number)
    e.scrollTo({ top, left, behavior: 'instant' })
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
    // a window of its own for each page: of the pages in one window, all but the front one get one frame a second, and
    // a frame measures itself as frames are drawn
    const open = async () => {
      const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' })
      await ctx.addInitScript(countTimers, SHORT)
      await ctx.route(`${HOST}/**`, (r) => {
        const { pathname } = new URL(r.request().url())
        return r.fulfill(pathname === '/__blank' ? { contentType: 'text/html', body: '<!doctype html><title></title>' } : fileFor(dist, pathname))
      })
      return ctx.newPage()
    }
    const jobs = [...new Set(index.frames.map((f) => f.file))].flatMap((file) => {
      const frames = index.frames.filter((f) => f.file === file)
      return Array.from({ length: Math.ceil(frames.length / PER_PAGE) }, (_, i) => [file, frames.slice(i * PER_PAGE, (i + 1) * PER_PAGE)])
    })
    const take = async ([file, frames]) => {
      const [studio, copy] = await Promise.all([open(), open()])
      await Promise.all([studio.goto(`${HOST}/s/${encodeURIComponent(file)}`), copy.goto(`${HOST}/__blank`)])
      await studio.waitForFunction(() => window.__studio?.frames().length > 0, null, { timeout: 30_000 })
      const cdp = await copy.context().newCDPSession(copy)
      const draw = (id) => studio.evaluate(drawFrame, [id, SETTLE])
      // The canvas takes its zoom from the first frame it draws alone, and frames measure themselves through it. So that
      // frame is drawn once beforehand, and every frame is then drawn anew at that one zoom.
      await draw(frames[0].id).catch(() => {})
      await studio.evaluate(() => window.__studio.renderOnly('\0'))
      for (const frame of frames) {
        const { id } = frame
        try {
          const drawn = await draw(id)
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
      await Promise.all([studio.context().close(), copy.context().close()])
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
