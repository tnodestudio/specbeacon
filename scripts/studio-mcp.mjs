#!/usr/bin/env node
// MCP server for the design studio (stdio). Lets AI agents read designs: list files, frames and flows, read a
// frame's spec (code, components, tokens, notes, behaviour, acceptance criteria), take a screenshot of a frame, look up
// components and tokens, fetch the token files to use in an app, and get the design's assets: its files (images, fonts, audio), and any
// element of a frame (a logo, icon, illustration) rendered as PNG at 1x-4x or as SVG.
//
// Two modes:
//   local   specbeacon mcp                    in a workspace with design/ (designers and their agents); also the spec
//                                             tools, `check` and `publish`
//   remote  specbeacon mcp --url <site>       a deployed studio (developers building the app); reads /spec/* and
//                                             /f/<file>/<frame>.md, sends STUDIO_USER and STUDIO_PASSWORD as HTTP Basic auth
// env: STUDIO_URL (the studio: dev server or deployed site), STUDIO_PASSWORD (deployed site's password: the shared one,
//      or yours when the site has one per person), STUDIO_USER (your user name on such a site; default "agent"),
//      STUDIO_REMOTE=1 (remote mode; set by --url), STUDIO_PROJECT_DIR (local mode; set by specbeacon),
//      STUDIO_SAVE_DIR (where save_to starts: the folder specbeacon was called from; set by it)
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetList, readAsset, saveFile, sha256, svgKey } from './assets.mjs'
import { launchBrowser } from './browser.mjs'
import { PARTS } from './check.mjs'
import { CALLED_AS } from './cli-name.mjs'
import { createSpecs } from './frame-spec.mjs'
import { activeProject, projectDir, targetsInUseIn, workspaceRoot } from './project.mjs'
import { builtDesign, Fail, fail, INLINE_IMAGE, INLINE_SVG, kb, parseTarget, px, registerReadTools, target, text, tool } from './read-tools.mjs'
import { buildIndex, componentRows, frameList, frameSpecFor, invalidateFrames, sectionSpecFor, targetsOf } from './spec-index.mjs'
import { driftReport, formatDrift, parseSource, setSpecSource } from './spec-source.mjs'
import { readStack, stackLines } from './stack.mjs'
import { checkProjectSpecs, checkSpecText, componentFiles, safeSpecPath, specRules, specTargetFor, specTexts, updateSpecFile } from './spec-tools.mjs'

// an agent reads everything this server says and runs: it names the command `specbeacon`, whoever started the server (`sb` is also Storybook's)
delete process.env[CALLED_AS]

const STUDIO = join(dirname(fileURLToPath(import.meta.url)), '..')
const REMOTE = process.env.STUDIO_REMOTE === '1'
const STUDIO_URL = (process.env.STUDIO_URL || 'http://localhost:5173').replace(/\/+$/, '')
const PASSWORD = process.env.STUDIO_PASSWORD
const USER = process.env.STUDIO_USER || 'agent'

// ---- where the design comes from ----
/** Remote: the deployed studio. The password is only ever sent to STUDIO_URL's origin. */
function remoteSource() {
  const base = new URL(STUDIO_URL + '/')
  const headers = PASSWORD ? { Authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}` } : {}
  return builtDesign(STUDIO_URL, async (path, as) => {
    const url = new URL(path.split('/').map(encodeURIComponent).join('/'), base)
    if (url.origin !== base.origin) throw new Fail(`${url.href} is not on ${base.origin}.`)
    let res
    try {
      res = await fetch(url, { headers, redirect: 'manual' })
    } catch (e) {
      throw new Fail(`The studio at ${base.origin} is not reachable: ${e.message}`)
    }
    if (res.status === 401) throw new Fail(PASSWORD ? `The studio at ${base.origin} rejected the user name or password (STUDIO_USER, STUDIO_PASSWORD).` : `The studio at ${base.origin} needs a password: set STUDIO_PASSWORD in this MCP server's env.`)
    if (res.status === 404) return null
    if (!res.ok) throw new Fail(`${url.pathname}: HTTP ${res.status}`)
    // a site deployed before a path existed answers it with the studio's page (single-page fallback): it is missing
    if (/text\/html/.test(res.headers.get('content-type') ?? '')) return null
    return as === 'json' ? res.json() : as === 'buffer' ? Buffer.from(await res.arrayBuffer()) : res.text()
  })
}

/** Local: the project folder (design/ of the workspace). Read fresh on every call, so edits show up. */
function localSource() {
  const project = activeProject()
  const dir = projectDir(project)
  const specs = createSpecs(workspaceRoot(), project)
  const fresh = () => {
    specs.invalidate()
    invalidateFrames()
  }
  return {
    url: STUDIO_URL,
    where: 'local design/',
    index: () => {
      fresh()
      return buildIndex({ project, origin: STUDIO_URL })
    },
    components: async () => componentRows(dir),
    tokens: async () => JSON.parse(readFileSync(join(dir, 'generated', 'tokens.index.json'), 'utf8')),
    tokenFile: async (name) => (existsSync(join(dir, 'generated', name)) ? readFileSync(join(dir, 'generated', name), 'utf8') : null),
    assets: async () => assetList(dir),
    asset: async (name) => readAsset(dir, name),
    section: async (file, path) => {
      fresh()
      return sectionSpecFor(project, file, path, STUDIO_URL, specs)
    },
    spec: async (file, frame) => {
      fresh()
      return (await frameSpecFor(project, file, frame, STUDIO_URL, specs))?.markdown ?? null
    },
  }
}

const src = REMOTE ? remoteSource() : localSource()
/** The design a call reads: always this server's. A link to another site is refused, not read from here. */
function open({ link }) {
  if (REMOTE && /^https?:/.test(link ?? '') && new URL(link).origin !== new URL(STUDIO_URL).origin)
    throw new Fail(`This link is on ${new URL(link).origin}, but this MCP server reads ${new URL(STUDIO_URL).origin}. Add a design-studio MCP server for that site (args: mcp --url ${new URL(link).origin}).`)
  return src
}

const server = new McpServer({ name: 'design-studio', version: '1.1.0' })
registerReadTools(server, { open, frameAssets, save })

const sameFolder = (a, b) => {
  const [x, y] = [a, b].map((p) => statSync(p, { throwIfNoEntry: false }))
  // a folder that is not on this machine (a dev server elsewhere) cannot be compared
  return !x || !y || (x.dev === y.dev && x.ino === y.ino)
}
/** Fails with the reason when the studio cannot show the frame, before a browser opens and waits for it. */
async function checkShown(t) {
  const start = 'Start this workspace\u2019s studio with specbeacon dev; when the port is taken, use specbeacon dev --port <free port> and set STUDIO_URL to that address for this MCP server.'
  let res
  let page
  try {
    res = await fetch(`${STUDIO_URL}/f/${encodeURIComponent(t.file)}/${encodeURIComponent(t.frame)}`, { headers: { Accept: 'text/html', ...(PASSWORD ? { Authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}` } : {}) } })
    page = await res.text()
  } catch (e) {
    throw new Fail(`Studio not reachable at ${STUDIO_URL}${REMOTE ? '' : ' (start it with specbeacon dev)'}: ${e.cause?.code || e.message}`)
  }
  if (res.status === 401) throw new Fail(PASSWORD ? 'The studio rejected the user name or password (STUDIO_USER, STUDIO_PASSWORD).' : 'The studio needs a password: set STUDIO_PASSWORD.')
  const shown = decodeURIComponent(res.headers.get('x-design-studio-project') ?? '')
  if (!REMOTE && shown && !sameFolder(shown, projectDir(activeProject()))) throw new Fail(`The studio at ${STUDIO_URL} shows another project (${shown}), not this workspace\u2019s (${projectDir(activeProject())}). ${start}`)
  // a frame's page carries its spec (injectSpec in frame-spec.mjs); another app, or a site without the frame, can
  // answer with a page of its own
  if (res.status !== 404 && (REMOTE || !res.ok || page.includes('id="frame-spec"'))) return
  if (!REMOTE && (await src.index()).frames.some((f) => f.id === t.frame && f.file === t.file)) throw new Fail(`Frame "${t.frame}" of file "${t.file}" is in this workspace, but ${STUDIO_URL} does not have it: another project or app runs there, or it is a deployed site from before the frame. ${start}`)
  throw new Fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
}

/** Says that a <canvas> in an element is blank in its picture, or gives ''. */
async function blankIn(element) {
  const blank = await element.evaluate((el) => [el, ...el.querySelectorAll('canvas')].some((c) => c.blank && c.checkVisibility({ visibilityProperty: true }) && c.getBoundingClientRect().width > 0))
  return blank ? 'A <canvas> is blank in this picture: what it draws, if anything, could not be read. It is not missing in the design: open the frame in the studio to see it.' : ''
}

/**
 * Renders a frame in a browser and calls fn(page, root): the frame copied onto a blank page at 1:1 (no canvas zoom),
 * `scale` device pixels per CSS pixel, and a locator of its design root. Uses Chrome or Playwright's Chromium.
 */
async function withFrame(t, scale, fn) {
  await checkShown(t)
  let browser
  try {
    browser = await launchBrowser()
  } catch (e) {
    throw new Fail(e.message)
  }
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: scale, ...(PASSWORD ? { httpCredentials: { username: USER, password: PASSWORD, origin: new URL(STUDIO_URL).origin } } : {}) })
    const page = await ctx.newPage()
    // the file, not the frame's own link: that one draws every frame of a page without known sizes before it is ready
    const res = await page.goto(`${STUDIO_URL}/s/${encodeURIComponent(t.file)}`).catch((e) => e)
    if (res instanceof Error) throw new Fail(`Studio not reachable at ${STUDIO_URL}${REMOTE ? '' : ' (start it with specbeacon dev)'}: ${res.message}`)
    await page.waitForFunction(() => window.__studio && window.__studio.frames().length > 0, null, { timeout: 30000 }).catch(() => {
      throw new Fail(`The page at ${STUDIO_URL} did not open as a design studio with frames in 30 seconds.${REMOTE ? '' : ' The design may not compile: run check.'}`)
    })
    const ok = await page.evaluate((id) => {
      if (!window.__studio.frames().some((f) => f.id === id)) return false
      window.__studio.renderOnly(id)
      return true
    }, t.frame)
    if (!ok) throw new Fail(`No frame "${t.frame}" in file "${t.file}".`)
    await page.waitForTimeout(800)
    // the studio shows a card in place of a frame whose code throws (src/studio/FrameBoundary.tsx): not the design
    const broken = await page.evaluate((id) => document.querySelector(`[data-frame-id="${id}"] [data-frame-error]`)?.getAttribute('data-frame-error'), t.frame)
    if (broken != null) throw new Fail(`Frame "${t.frame}" in file "${t.file}" could not be drawn, its code throws: ${broken}`)
    // What each <canvas> shows, which markup does not hold. null: it is empty (a WebGL one is, once it is on the screen), or a picture of another site closes it to reading.
    const drawings = await page.evaluate(async (id) => {
      const canvases = [...document.querySelectorAll(`[data-frame-id="${id}"] canvas`)]
      if (canvases.length) await new Promise((r) => setTimeout(r, 1200)) // a chart takes about a second to grow to its values
      return canvases.map((c) => {
        try {
          const drawn = c.toDataURL()
          return drawn === Object.assign(document.createElement('canvas'), { width: c.width, height: c.height }).toDataURL() ? null : drawn
        } catch {
          return null
        }
      })
    }, t.frame)
    // copy the rendered frame and the studio's styles onto a blank page, so it is captured at 1:1 without canvas zoom
    const { html, css } = await page.evaluate((id) => ({
      html: document.querySelector(`[data-frame-id="${id}"]`)?.outerHTML ?? '',
      // url(...) in rules is relative to its sheet: make it absolute so fonts and images load on the blank page
      css: [...document.styleSheets]
        .map((sh) => {
          try {
            const base = sh.href || location.href
            return [...sh.cssRules].map((r) => r.cssText.replace(/url\(["']?([^"')]+)["']?\)/g, (_, u) => `url("${new URL(u, base).href}")`)).join('\n')
          } catch {
            return ''
          }
        })
        .join('\n'),
    }), t.frame)
    const clean = await ctx.newPage()
    // a blank page on the studio's origin (served by the route, never hits the network): fonts stay same-origin
    await clean.route(`${STUDIO_URL}/__frame-shot`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body></body></html>' }))
    await clean.goto(`${STUDIO_URL}/__frame-shot`)
    await clean.setContent(`<style>${css}</style><body style="margin:0;background:#fff"><div style="display:inline-block">${html}</div></body>`)
    await clean.evaluate(async (drawings) => {
      for (const [i, canvas] of document.querySelectorAll('[data-frame-id] canvas').entries()) {
        if (!drawings[i]) {
          canvas.blank = true // for blankIn
          continue
        }
        const drawn = Object.assign(new Image(), { src: drawings[i] })
        await drawn.decode()
        Object.assign(canvas, { width: drawn.width, height: drawn.height }).getContext('2d').drawImage(drawn, 0, 0)
      }
    }, drawings)
    await clean.evaluate(() => document.fonts.ready)
    await clean.waitForFunction(() => [...document.images].every((i) => i.complete))
    await clean.waitForTimeout(400)
    return await fn(clean, clean.locator(`[data-frame-id="${t.frame}"] > *`).first())
  } finally {
    await browser.close()
  }
}

// Every picture stays in the agent's conversation and is sent again with each request: a few long pages at full weight
// end the session. The Claude API refuses a picture with a side longer than SHOT_SIDE.
const SHOT_BYTES = 300 * 1024
const SHOT_SIDE = 8000
/** The picture of a frame's root, or of the first element in the frame that a selector finds, for a conversation: the PNG at 1:1, or a JPEG as large as the limits allow. */
async function framePicture(page, frame, selector) {
  // a frame can have several elements side by side, and the root is the first
  let parts = selector ? frame.locator('xpath=..').locator(`css=${selector}`) : frame
  const none = async () =>
    !(await parts.count().catch(() => {
      throw new Fail(`Not a valid CSS selector: ${selector}`)
    }))
  // Inside a locator, Playwright matches nothing by the element it starts at, and a reference copied from the canvas can start at the frame.
  if (selector && (await none())) parts = page.locator('[data-frame-id] *').and(page.locator(`css=${selector}`))
  if (await none()) throw new Fail(`No element matches \`${selector}\` in this frame.`)
  const root = parts.first()
  if (!(await root.isVisible())) throw new Fail(`${selector ? `\`${selector}\`` : 'The frame'} has no size or is hidden.`)
  const blank = await blankIn(root)
  const png = await root.screenshot({ type: 'png' })
  const box = await root.boundingBox()
  const long = Math.max(box.width, box.height)
  if (png.length <= SHOT_BYTES && long <= SHOT_SIDE) return { data: png, mimeType: 'image/png', about: blank }
  const cdp = await page.context().newCDPSession(page)
  // Chrome counts from the top of the page, and the box from what is scrolled into view.
  const [x, y] = await page.evaluate(() => [scrollX, scrollY])
  const clip = { ...box, x: box.x + x, y: box.y + y }
  let scale = Math.min(1, SHOT_SIDE / long)
  for (;;) {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80, captureBeyondViewport: true, clip: { ...clip, scale } })
    const data = Buffer.from(shot.data, 'base64')
    if (data.length <= SHOT_BYTES) return { data, mimeType: 'image/jpeg', about: [`It is ${px(box.width)}×${px(box.height)} px and ${kb(png.length)} as PNG, so this is a JPEG at ${Math.round(scale * 100)}%. To see a part of it larger, give that part's element.`, blank].filter(Boolean).join('\n') }
    scale *= Math.min(0.9, Math.sqrt(SHOT_BYTES / data.length))
  }
}

server.registerTool(
  'screenshot_frame',
  { description: `Picture of a frame, rendered by the studio at ${STUDIO_URL}: PNG at 1:1, or a smaller JPEG of a long or heavy one, and then it says so. Use it to compare a build with the design.`, inputSchema: { ...target, element: z.string().optional().describe('CSS selector of a part to show instead of the whole frame, as it looks there') }, annotations: { readOnlyHint: true } },
  tool(async (args) => {
    open(args)
    const t = parseTarget(args)
    if (!t) return fail('Give a frame link or file and frame.')
    const { data, mimeType, about } = await withFrame(t, 1, (page, root) => framePicture(page, root, args.element?.trim()))
    return { content: [{ type: 'image', data: data.toString('base64'), mimeType }, { type: 'text', text: [`${t.file}/${t.frame}`, about].filter(Boolean).join('\n') }] }
  }),
)

// ---- assets: the files, and elements of a frame rendered as PNG or SVG ----
/** Writes bytes to save_to and says where. */
function save(to, name, data) {
  try {
    const { path, replaced } = saveFile(process.env.STUDIO_SAVE_DIR || process.cwd(), to, name, data)
    return `${replaced ? 'Replaced' : 'Saved'} ${path} (${kb(data.length)}).`
  } catch (e) {
    throw new Fail(e.message)
  }
}

/** Asset rows by sha256 and svgKey, or an empty map when the design does not publish them (older deploy). */
async function assetsByHash() {
  try {
    return new Map((await src.assets()).flatMap((r) => [[r.sha256, r], ...(r.svgKey ? [[r.svgKey, r]] : [])]))
  } catch (e) {
    if (e instanceof Fail) return new Map()
    throw e
  }
}

/**
 * Runs in the browser. Graphics of a frame: <img>, top-level <svg> and elements with a background image. Pieces of
 * one picture (two or more graphics absolutely positioned inside an ancestor that holds no text, as Figma imports
 * logos and illustrations) are one group. Returns the items with a selector relative to the frame root.
 */
function pageGraphics(root) {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0
  }
  const bgUrls = (el) => [...getComputedStyle(el).backgroundImage.matchAll(/url\("?([^")]+)"?\)/g)].map((m) => m[1])
  const graphics = []
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.parentElement?.closest('svg') || !visible(el)) continue
    if (el.localName === 'svg') graphics.push({ el, kind: 'vector', urls: [] })
    else if (el.localName === 'img') graphics.push({ el, kind: 'image', urls: [el.currentSrc || el.src].filter(Boolean) })
    // a background image under other content (a pattern, a hero) is a background
    else if (bgUrls(el).length) graphics.push({ el, kind: el.children.length || el.innerText?.trim() ? 'background' : 'image', urls: bgUrls(el) })
  }
  // memoized per element: a frame can have hundreds of graphics inside deep trees
  const memo = (fn) => {
    const m = new Map()
    return (el) => (m.has(el) ? m.get(el) : (m.set(el, fn(el)), m.get(el)))
  }
  const textFree = memo((el) => !el.innerText?.trim() && !el.querySelector('input, textarea, select, video, canvas, iframe'))
  const positioned = memo((el) => ['absolute', 'fixed'].includes(getComputedStyle(el).position))
  const absoluteIn = (el, upTo) => {
    for (let e = el; e && e !== upTo; e = e.parentElement) if (positioned(e)) return true
    return false
  }
  const inside = memo((a) => graphics.filter((g) => g.el !== a && a.contains(g.el)))
  const isPicture = memo((a) => inside(a).length >= 2 && inside(a).every((p) => absoluteIn(p.el, a)))
  const groupOf = new Map()
  for (const g of graphics) {
    let best = null
    for (let a = g.el.parentElement; a && a !== root && root.contains(a) && textFree(a); a = a.parentElement) if (isPicture(a)) best = a
    if (best) groupOf.set(g, best)
  }
  const path = (el) => {
    if (el === root) return ':scope'
    const parts = []
    for (let e = el; e !== root; e = e.parentElement) parts.unshift(`${e.localName}:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`)
    return ':scope > ' + parts.join(' > ')
  }
  const describe = (el) => {
    const r = el.getBoundingClientRect()
    let near = null
    // the closest text around it (not the whole screen's)
    for (let a = el.parentElement; a && a !== root && root.contains(a) && !near; a = a.parentElement) near = a.innerText?.trim().split('\n')[0].slice(0, 40) || null
    const title = el.localName === 'svg' ? el.querySelector(':scope > title')?.textContent : null
    return {
      element: path(el),
      width: r.width,
      height: r.height,
      label: el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('title') || title || null,
      component: el.closest('[data-component]')?.getAttribute('data-component') ?? null,
      near,
    }
  }
  const items = []
  const byKey = new Map()
  for (const g of graphics) {
    const group = groupOf.get(g)
    if (group) {
      if (byKey.has(group)) continue
      const parts = inside(group)
      const item = { kind: 'group', ...describe(group), parts: { images: parts.filter((p) => p.kind !== 'vector').length, vectors: parts.filter((p) => p.kind === 'vector').length }, urls: [...new Set(parts.flatMap((p) => p.urls))], count: 1 }
      byKey.set(group, item)
      items.push(item)
      continue
    }
    // the same icon drawn many times is listed once
    const key = g.kind === 'vector' ? g.el.outerHTML : null
    if (key && byKey.has(key)) {
      byKey.get(key).count++
      continue
    }
    const item = { kind: g.kind, ...describe(g.el), urls: g.urls, count: 1 }
    if (key) byKey.set(key, item)
    items.push(item)
  }
  return items
}

/** What a frame shows (list_assets with a frame). */
async function frameAssets(t) {
  const items = await withFrame(t, 1, async (page, root) => {
    const list = await root.evaluate(pageGraphics)
    // name the image files each item draws: fetch each picture in the page (data: URLs too) and match its sha256
    const urls = [...new Set(list.flatMap((i) => i.urls))]
    const bodies = await page.evaluate(
      (us) =>
        Promise.all(
          us.map((u) =>
            fetch(u)
              .then((r) => r.arrayBuffer())
              .then((b) => {
                let s = ''
                const a = new Uint8Array(b)
                for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000))
                return btoa(s)
              })
              .catch(() => null),
          ),
        ),
      urls,
    )
    const byHash = await assetsByHash()
    const match = (b64) => {
      const buf = Buffer.from(b64, 'base64')
      return (byHash.get(sha256(buf)) ?? byHash.get(svgKey(buf)))?.name ?? null
    }
    const nameOf = new Map(urls.map((u, i) => [u, bodies[i] ? match(bodies[i]) : null]))
    return list.map((i) => ({ ...i, files: [...new Set(i.urls.map((u) => nameOf.get(u) ?? (u.startsWith('data:') ? '(inline image, not a design file)' : u)))] }))
  })
  if (!items.length) return text(`${t.file}/${t.frame} shows no images or vectors.`)
  const line = (i) => {
    const kind = i.kind === 'group' ? `group of ${[i.parts.images && `${i.parts.images} image${i.parts.images > 1 ? 's' : ''}`, i.parts.vectors && `${i.parts.vectors} vector${i.parts.vectors > 1 ? 's' : ''}`].filter(Boolean).join(' and ')}` : i.kind
    const bits = [
      `${kind}${i.count > 1 ? ` ×${i.count}` : ''}`,
      `${px(i.width)}×${px(i.height)}`,
      i.label && `"${i.label}"`,
      i.component && `in ${i.component}`,
      i.near && `near "${i.near}"`,
      i.files.length && `files: ${i.files.map((f) => `\`${f}\``).join(', ')}`,
    ]
    return `- ${bits.filter(Boolean).join(' · ')}\n  element: \`${i.element}\``
  }
  return text(
    [
      `# Assets in ${t.file}/${t.frame}`,
      '',
      'Sizes in CSS px. export_node with the element renders it (png at scale 1-4, or svg for a vector); get_asset returns a file as the designer added it.',
      '',
      ...items.slice(0, 200).map(line),
      ...(items.length > 200 ? [`… ${items.length - 200} more`] : []),
    ].join('\n'),
  )
}

server.registerTool(
  'export_node',
  {
    description:
      'Renders one element (layer) of a frame: a logo, icon, illustration or any part of the screen. format png (default): transparent background, at scale 1-4 (2 and 3 for @2x / @3x assets). format svg: the vector markup of an <svg> element (or of an element holding a single one, or an <img> of an SVG file). ' +
      'element: a CSS selector relative to the frame root, as list_assets with the frame gives it, or your own (e.g. img[alt="Logo"]); omit it for the whole frame. With save_to the file is written into your project; without, the PNG comes back as an image and the SVG as text.',
    inputSchema: {
      ...target,
      element: z.string().optional().describe('CSS selector inside the frame (list_assets with the frame); omit for the whole frame'),
      format: z.enum(['png', 'svg']).optional().describe('png (default) or svg'),
      scale: z.number().min(1).max(4).optional().describe('png: device pixels per CSS pixel, 1-4 (default 1)'),
      save_to: z.string().optional().describe('file or folder (ending with /) to write it to, e.g. src/assets/logo@2x.png. Name the file when you take several pictures of one frame, or to replace one'),
    },
  },
  tool(async (args) => {
    open(args)
    const t = parseTarget(args)
    if (!t) return fail('Give a frame link (…/f/<file>/<frame>) or file and frame.')
    const format = args.format ?? 'png'
    const scale = args.scale ?? 1
    const selector = args.element?.trim() || ':scope'
    const out = await withFrame(t, format === 'png' ? scale : 1, async (page, root) => {
      // find the element; count the matches so an ambiguous selector is reported
      const found = await root.evaluate((r, sel) => {
        let all
        try {
          all = sel === ':scope' ? [r] : [...r.querySelectorAll(sel)]
          // a reference copied from the canvas can mean the frame's first element itself, or one beside it
          if (!all.length) all = [...document.querySelectorAll('[data-frame-id] *')].filter((e) => e.matches(sel))
        } catch (e) {
          return { error: `Not a valid CSS selector: ${e.message.split('\n')[0]}` }
        }
        if (!all.length) return { count: 0 }
        all[0].setAttribute('data-export-target', '')
        const b = all[0].getBoundingClientRect()
        return { count: all.length, tag: all[0].localName, width: b.width, height: b.height }
      }, selector)
      if (found.error) throw new Fail(found.error)
      if (!found.count) throw new Fail(`No element matches \`${selector}\` in ${t.file}/${t.frame}. Use list_assets with the frame for the selectors.`)
      if (!found.width || !found.height) throw new Fail(`\`${selector}\` has no size in ${t.file}/${t.frame} (hidden in this frame).`)
      const note = found.count > 1 ? ` (${found.count} elements match; this is the first: make the selector more specific for another)` : ''
      const el = page.locator('[data-export-target]')
      if (format === 'png') {
        // only the element paints: the frame and everything else around it is hidden, the page is transparent
        const clip = await page.evaluate(
          ([id, k]) => {
            document.body.style.background = 'transparent'
            document.querySelector(`[data-frame-id="${id}"]`).style.visibility = 'hidden'
            const t = document.querySelector('[data-export-target]')
            t.style.setProperty('visibility', 'visible', 'important')
            // elements sit at fractional positions (left: 21.61): move the frame so this one starts on a whole device
            // pixel, then cut exactly its size, so a 20×20 icon at 2x is 40×40
            const frac = (v) => (v * k - Math.floor(v * k)) / k
            const before = t.getBoundingClientRect()
            const wrap = document.body.firstElementChild
            wrap.style.position = 'relative'
            wrap.style.left = `${-frac(before.left + scrollX)}px`
            wrap.style.top = `${-frac(before.top + scrollY)}px`
            const r = t.getBoundingClientRect()
            const snap = (v) => Math.round(v * k) / k
            return { x: snap(r.left + scrollX), y: snap(r.top + scrollY), width: Math.max(1 / k, snap(r.width)), height: Math.max(1 / k, snap(r.height)) }
          },
          [t.frame, scale],
        )
        const png = await page.screenshot({ type: 'png', omitBackground: true, fullPage: true, clip })
        return { data: png, tag: found.tag, about: [`${found.tag} ${px(found.width)}×${px(found.height)} CSS px, PNG at ${scale}x${note}`, await blankIn(el)].filter(Boolean).join('\n') }
      }
      const svg = await el.evaluate(async (node) => {
        let s = node.localName === 'svg' ? node : null
        if (!s && node.localName === 'img') {
          const res = await fetch(node.currentSrc || node.src).catch(() => null)
          const body = res && (await res.text().catch(() => ''))
          if (body && /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(body)) return { markup: body, from: 'the SVG file the <img> shows' }
          return { error: 'it is an <img> of a raster file: export it as png, or get_asset its file' }
        }
        if (!s) {
          const svgs = [...node.querySelectorAll('svg')].filter((x) => !x.parentElement.closest('svg'))
          const raster = [node, ...node.querySelectorAll('*')].some((x) => x.localName === 'img' || (!x.closest('svg') && /url\(/.test(getComputedStyle(x).backgroundImage)))
          if (svgs.length !== 1 || raster) return { error: svgs.length ? `it holds ${svgs.length} vectors${raster ? ' and images' : ''}, not one: export it as png, or pick one <svg> inside` : 'it is not a vector: export it as png' }
          s = svgs[0]
        }
        const copy = s.cloneNode(true)
        // token colours are CSS variables (fill: var(--x-color-...)), which a file of its own does not have: write the
        // values they have here, and say which tokens they were
        const tokens = {}
        const originals = [s, ...s.querySelectorAll('*')]
        ;[copy, ...copy.querySelectorAll('*')].forEach((c, i) => {
          const cs = getComputedStyle(originals[i])
          const resolve = (prop, value, set) => {
            if (!value.includes('var(')) return
            const v = cs.getPropertyValue(prop).trim()
            for (const m of value.matchAll(/var\(\s*(--[\w-]+)/g)) tokens[m[1]] = v
            set(v)
          }
          for (const prop of [...c.style]) resolve(prop, c.style.getPropertyValue(prop), (v) => c.style.setProperty(prop, v, c.style.getPropertyPriority(prop)))
          for (const a of [...c.attributes]) if (a.name !== 'style') resolve(a.name, a.value, (v) => c.setAttribute(a.name, v))
          c.removeAttribute('data-export-target')
        })
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
        if (copy.innerHTML.includes('xlink:')) copy.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
        const b = s.getBoundingClientRect()
        if (!copy.getAttribute('width')) copy.setAttribute('width', String(Math.round(b.width * 100) / 100))
        if (!copy.getAttribute('height')) copy.setAttribute('height', String(Math.round(b.height * 100) / 100))
        // placement in the screen means nothing in a file of its own
        for (const p of ['position', 'left', 'top', 'right', 'bottom', 'inset', 'margin', 'flex-shrink', 'flex-grow', 'flex', 'z-index', 'order', 'align-self', 'justify-self']) copy.style.removeProperty(p)
        if (!copy.getAttribute('style')) copy.removeAttribute('style')
        // currentColor takes the colour of the text around it: set the colour it has here
        const current = /currentColor/i.test(copy.outerHTML) ? getComputedStyle(s).color : null
        if (current && !copy.getAttribute('color')) copy.setAttribute('color', current)
        return { markup: copy.outerHTML, from: node === s ? null : 'the <svg> inside it', current, tokens }
      })
      if (svg.error) throw new Fail(`\`${selector}\` cannot be exported as SVG: ${svg.error}.`)
      const tokens = Object.entries(svg.tokens ?? {})
      const about = [
        `${found.tag} ${px(found.width)}×${px(found.height)} CSS px, SVG${svg.from ? ` (${svg.from})` : ''}${note}`,
        tokens.length && `Token values written in: ${tokens.map(([k, v]) => `${k} = ${v}`).join(', ')} (list_tokens for their names in your code).`,
        svg.current && `Its colour is currentColor, here ${svg.current} (set as the color attribute; remove it to take the colour from the text around it).`,
      ]
        .filter(Boolean)
        .join('\n')
      return { data: Buffer.from(svg.markup, 'utf8'), tag: found.tag, about }
    })
    // file name when save_to is a folder
    const name = `${t.frame}${selector === ':scope' ? '' : `-${out.tag}`}${format === 'png' && scale !== 1 ? `@${scale}x` : ''}.${format}`
    if (args.save_to) return text(`${save(args.save_to, name, out.data)}\n${out.about}`)
    if (format === 'svg') {
      if (out.data.length > INLINE_SVG) return fail(`${out.about}\nThe SVG is ${kb(out.data.length)}: pass save_to to write it into your project.`)
      return text(`${out.about}\n\n${out.data.toString('utf8')}`)
    }
    if (out.data.length > INLINE_IMAGE) return fail(`${out.about}\nThe PNG is ${kb(out.data.length)}: pass save_to to write it into your project.`)
    return { content: [{ type: 'image', data: out.data.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: out.about }] }
  }),
)

// ---- specs: write tools for BA and design (local mode only; developers read specs through the tools above) ----
if (!REMOTE) {
  const project = activeProject()
  const dir = projectDir(project)
  const rel = (p) => p && relative(workspaceRoot(), p)
  const describeRules = (r) =>
    `Required sections: ${r.required.map((x) => x.replace(/\|/g, ' / ')).join(', ')}. Recommended: ${r.recommended.map((x) => x.replace(/\|/g, ' / ')).join(', ')}. Implementation notes for: ${r.implementations.map((i) => i.label).join(', ')} ` +
    `(one "## Implementation" section with a "**<platform>:**" paragraph each, or headings naming the platform). Set the rules in design/studio.json "spec".`
  /** Spec file for a link / file + frame / path: { specFile, exists, frames } or a Fail. */
  const resolveSpec = async ({ link, file, frame, path }) => {
    if (path) {
      let abs
      try {
        abs = safeSpecPath(dir, path)
      } catch (e) {
        throw new Fail(e.message)
      }
      return { specFile: abs, exists: existsSync(abs), frames: [], targets: undefined }
    }
    const t = parseTarget({ link, file, frame })
    if (!t) throw new Fail('Give a frame link (…/f/<file>/<frame>), file and frame, or the spec path (screens/<area>/<Screen>.md).')
    invalidateFrames()
    const scan = createSpecs(workspaceRoot(), project)
    const list = await frameList(project, '', scan)
    const f = list.frames.find((x) => x.id === t.frame && x.file === t.file) ?? list.frames.find((x) => x.id === t.frame)
    if (!f) throw new Fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
    const comps = componentFiles(dir)
    const texts = specTexts(dir)
    const of = (x) => specTargetFor(project, x.file, x.id, scan, list.components[x.id], comps, list.notes[x.id], texts)
    const target = of(f)
    if (!target?.specFile)
      throw new Fail(`Frame "${f.id}" is not traced to a screen component, so its spec file is unknown. Pass path (the .md beside the screen's component, e.g. screens/<area>/<Screen>.md) and import it as the frame's notes in frames.tsx: import notes from './<Screen>.md?raw'.`)
    // the other frames that share this spec
    const shared = list.frames.filter((x) => x.file === f.file && of(x)?.specFile === target.specFile).map((x) => x.id)
    return { ...target, frames: shared, frame: f, targets: targetsOf(project, list.files, f.file) }
  }

  server.registerTool(
    'get_spec_target',
    {
      description:
        'BA / design: where a frame\u2019s spec is written and what it still needs. Returns the spec file (<Screen>.md beside the screen component; may not exist yet), the frames that share it, its current text, the project\u2019s spec rules and what is missing. Call it before writing a spec with update_spec.',
      inputSchema: { ...target, path: z.string().optional().describe('spec file in design/, e.g. screens/sign-up/SignUpMethod.md') },
      annotations: { readOnlyHint: true },
    },
    tool(async (args) => {
      const t = await resolveSpec(args)
      const rules = specRules(dir, t.targets)
      const md = t.exists ? readFileSync(t.specFile, 'utf8') : ''
      const check = t.exists ? checkSpecText(md, rules) : null
      const lines = [
        `Spec file: ${rel(t.specFile)}${t.exists ? '' : ' (does not exist yet: update_spec creates it)'}`,
        ...(t.componentFile ? [`Screen component: ${rel(t.componentFile)}`] : []),
        ...(t.frames.length ? [`Frames using this spec: ${t.frames.join(', ')}`] : []),
        '',
        describeRules(rules),
        ...(check
          ? [
              '',
              `Sections: ${check.sections.join(', ') || '(none)'}`,
              `Missing: ${[...check.missing, ...check.missingImplementations.map((x) => `implementation (${x})`)].join(', ') || 'nothing required'}`,
              ...(check.empty.length ? [`Empty: ${check.empty.join(', ')}`] : []),
              ...(check.missingRecommended.length ? [`Recommended, not there: ${check.missingRecommended.join(', ')}`] : []),
            ]
          : []),
        '',
        ...(() => {
          const tg = t.targets?.length ? t.targets : targetsInUseIn(dir)
          const stack = readStack(dir)
          const lines = stackLines(stack, tg)
          const none = tg.filter((x) => !stack[x])
          return [
            ...(lines.length ? ['', 'Developer stack (studio.json "stack"):', ...lines.map((l) => `- ${l}`), 'Implementation notes name only these libraries, at these versions. Do not research other libraries: if a spec needs one that is not here (audio, sign-in, maps…), ask the user which to add to the stack.'] : []),
            ...(none.length ? ['', `No developer stack for ${none.join(', ')}: ask the user to run specbeacon stack --refresh (or say which libraries the app uses) before writing implementation notes for it.`] : []),
          ]
        })(),
        '',
        ...(parseSource(md).length ? [] : ['No PRD recorded: after writing the spec, call set_spec_source with the PRD and the sections it was written from.', '']),
        'Write facts from the PRD only; mark guesses as open points. The spec is what developers\u2019 agents build from (it is served with every frame link and on the deployed site).',
        ...(t.exists ? ['', '--- current text ---', md] : []),
      ]
      return text(lines.join('\n'))
    }),
  )

  server.registerTool(
    'update_spec',
    {
      description:
        'BA / design: write one section of a screen\u2019s spec (<Screen>.md). Replaces the "## <section>" with your text (mode "append" adds to it), adds the section when it is missing, and creates the file when it does not exist. Other sections are kept. Target a frame (link, or file + frame) or the spec path. Returns what is still missing.',
      inputSchema: {
        ...target,
        path: z.string().optional().describe('spec file in design/, e.g. screens/sign-up/SignUpMethod.md'),
        section: z.string().describe('section title, e.g. "Acceptance criteria", "API (expected)", "Implementation"'),
        content: z.string().describe('markdown body of the section, without its heading'),
        mode: z.enum(['replace', 'append']).optional(),
        title: z.string().optional().describe('title (# heading) when the file is created'),
      },
    },
    tool(async ({ section, content, mode, title, ...where }) => {
      if (!content.trim()) return fail('content is empty. To leave a section out, do not write it; to clear one, write what is still open.')
      const t = await resolveSpec(where)
      const r = updateSpecFile(t.specFile, { section, content, mode, title: title ?? t.frame?.title })
      invalidateFrames()
      const check = checkSpecText(readFileSync(t.specFile, 'utf8'), specRules(dir, t.targets))
      const still = [...check.missing, ...check.missingImplementations.map((x) => `implementation (${x})`)]
      return text(
        `${r.created ? 'Created' : 'Updated'} ${rel(t.specFile)}: ${r.replaced ? `replaced "## ${section}"` : `added "## ${section}"`}${mode === 'append' && r.replaced ? ' (appended)' : ''}.\n` +
          (still.length ? `Still missing: ${still.join(', ')}.` : 'All required sections and implementation notes are there.') +
          (r.created ? `\nNew file: show it on the frames with  import notes from './${relative(dirname(t.specFile), t.specFile)}?raw'  in their frames.tsx entry (notes).` : ''),
      )
    }),
  )

  const sourceSections = z.array(z.string()).optional().describe('headings of the PRD the screen is built from, exactly as written there. Left out: the sections recorded before; []: the whole PRD')
  server.registerTool(
    'set_spec_source',
    {
      description:
        'BA / design: record which PRD a screen\u2019s spec was written from ("## Source": path, sections, and the PRD\u2019s current version and content hashes, which this tool reads itself). Call it after writing the spec from the PRD, and again after bringing the spec up to date with a changed PRD. Never before: it marks the spec as matching the PRD. The spec goes stale when one of its sections changes, so name every section the screen is built from. Target a frame (link, or file + frame) or the spec path; for several specs or PRDs, pass records and call it once.',
      inputSchema: {
        ...target,
        path: z.string().optional().describe('spec file in design/, e.g. screens/sign-up/SignUpMethod.md'),
        prd: z.string().optional().describe('PRD path in the workspace, e.g. docs/prd/01-sign-up.md; with records, the PRD of those that name none'),
        sections: sourceSections,
        records: z
          .array(z.object({ ...target, path: z.string().optional(), prd: z.string().optional(), sections: sourceSections }))
          .optional()
          .describe('several at once: each names its spec (path, link, or file + frame), and its own prd and sections when they differ'),
      },
    },
    tool(async ({ records, ...one }) => {
      const done = []
      const failed = []
      for (const { prd = one.prd, sections, ...where } of records?.length ? records : [one]) {
        const name = where.path ?? where.link ?? [where.file, where.frame].filter(Boolean).join('/')
        try {
          if (!prd) throw new Fail('Give prd: the PRD path in the workspace.')
          const t = await resolveSpec(where)
          const { entry } = setSpecSource(t.specFile, { workspace: workspaceRoot(), prd, sections, title: t.frame?.title })
          done.push(`${rel(t.specFile)}: source ${entry.prd}, version ${entry.version}${entry.sections.length ? `, sections ${entry.sections.join('; ')}` : ', the whole PRD'}.`)
        } catch (e) {
          failed.push(records?.length ? `Not recorded: ${name}: ${e.message}` : e.message)
        }
      }
      invalidateFrames()
      return (failed.length ? fail : text)([...failed, ...done].join('\n'))
    }),
  )

  server.registerTool(
    'check_specs',
    {
      description:
        'BA / design: what is missing across the whole design: screens without a spec file, specs missing required sections or implementation notes for the project\u2019s targets, frames without notes, frames not traced to a spec, and specs whose PRD changed since they were written. Run it after writing specs, before deploying.',
      inputSchema: { query: z.string().optional().describe('only specs or frames matching this text') },
      annotations: { readOnlyHint: true },
    },
    tool(async ({ query }) => {
      const r = await checkProjectSpecs(project)
      const drift = driftReport(dir, { workspace: workspaceRoot() })
      const q = query?.toLowerCase()
      const hit = (x) => !q || JSON.stringify(x).toLowerCase().includes(q)
      const inc = r.incomplete.filter(hit)
      const lines = [
        `# Spec check (${r.specs.length} spec files, ${r.specs.reduce((n, s) => n + s.frames.length, 0)} frames)`,
        '',
        `Rules: required ${r.rules.required.join(', ')}; recommended ${r.rules.recommended.join(', ')}; implementation notes for each spec\u2019s targets (its files\u2019: ${Object.entries(r.rules.fileTargets).map(([f, t]) => `${f} ${t.join('+')}`).join(', ')}).`,
        '',
        ...(() => {
          const stack = readStack(dir)
          const used = [...new Set(Object.values(r.rules.fileTargets).flat())]
          const none = used.filter((t) => !stack[t])
          return none.length ? [`## Targets without a developer stack (${none.length})`, `- ${none.join(', ')}: run specbeacon stack --refresh`, ''] : []
        })(),
        `## Screens without a spec file (${r.withoutSpec.filter(hit).length})`,
        ...r.withoutSpec.filter(hit).map((s) => `- ${s} (frames: ${r.specs.find((x) => x.spec === s).frames.join(', ')})`),
        '',
        `## Specs missing something (${inc.length})`,
        ...inc.map((s) => `- ${s.spec} (${s.targets.join(', ')}): ${[...s.missing.map((m) => `no ${m}`), ...s.empty.map((m) => `${m} is empty`), ...s.missingImplementations.map((m) => `no ${m} implementation`)].join('; ')}`),
        '',
        `## Frames without notes (${r.framesWithoutNotes.filter(hit).length})`,
        ...r.framesWithoutNotes.filter(hit).slice(0, 100).map((f) => `- ${f.file}/${f.id} (${f.title})`),
        '',
        `## Frames not traced to a spec file (${r.framesWithoutSpecFile.filter(hit).length})`,
        ...r.framesWithoutSpecFile.filter(hit).slice(0, 100).map((f) => `- ${f.file}/${f.id} (${f.title})${f.source ? ` in ${f.source}` : ''}`),
        ...(r.framesWithoutSpecFile.length ? ['', 'Give these frames their screen spec as notes (import notes from \'./<Screen>.md?raw\') or render the screen component directly.'] : []),
        '',
        formatDrift({ prd: null, specs: drift.specs.filter(hit), withoutSource: drift.withoutSource.filter(hit) }),
      ]
      return text(lines.join('\n'))
    }),
  )
}

if (!REMOTE)
  server.registerTool(
    'check',
    {
      description:
        'Checks the design (specbeacon check): types; flows (every step and hotspot resolves); prototypes (clicks through every branch, button and link of the interactive prototypes: errors, ways to screens that do not exist, branches it could not try); heights (declared frame height against the real one); looks (each frame of a screen says how it differs); links (studio links in the PRDs and specs). It opens a studio and a browser of its own, so do not write scripts for this. After each edit run only: ["types"] (seconds); the rest when a feature is done, with match for that feature alone.',
      inputSchema: {
        only: z.array(z.enum(PARTS)).optional().describe('some of the checks; all when left out'),
        match: z.string().optional().describe('only flows, prototypes, frames and links that contain this text, e.g. log-in'),
        fix: z.boolean().optional().describe('heights: write the real height into the frames that state it as a number'),
      },
    },
    async ({ only, match, fix }) =>
      new Promise((resolve) =>
        execFile(process.execPath, [join(STUDIO, 'scripts', 'check.mjs'), ...(only?.length ? ['--only', only.join(',')] : []), ...(match ? ['--match', match] : []), ...(fix ? ['--fix'] : [])], { cwd: workspaceRoot(), timeout: 300000 }, (err, stdout, stderr) => {
          if (fix) invalidateFrames()
          resolve((err ? fail : text)((stdout.trim() || stderr.trim() || String(err)).slice(0, 12000)))
        }),
      ),
  )

if (!REMOTE)
  server.registerTool(
    'publish',
    {
      description:
        'Build the design and publish it to the team at the hosted studio (specbeacon publish). Only when the user asks. Returns the address of the version. The first time the user runs specbeacon publish in a terminal, to sign in and choose the project. It stops when the design\'s code could not be run, or none of its frames has a hash, because such a version ends every approval of the branch: correct what it names. Publishing anyway is for a person, in a terminal.',
      inputSchema: { note: z.string().optional().describe('One line on what changed, in plain words for people who do not read code. Default: the subject of the commit.') },
    },
    async ({ note }) =>
      new Promise((resolve) =>
        execFile(process.execPath, [join(STUDIO, 'bin', 'design-studio.mjs'), 'publish', ...(note ? ['--note', note] : [])], { cwd: workspaceRoot(), timeout: 900000, maxBuffer: 2 ** 26 }, (err, stdout, stderr) => resolve(err ? fail((stdout + stderr).trim().slice(-8000) || String(err)) : text(stdout.trim().slice(-2000)))),
      ),
  )

await server.connect(new StdioServerTransport())
