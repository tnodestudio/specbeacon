#!/usr/bin/env node
// MCP server for the design studio (stdio). Lets AI agents read designs: list files, frames and flows, read a
// frame's spec (code, components, tokens, notes, behaviour, acceptance criteria), take a screenshot of a frame, look up
// components and tokens, fetch the token files to use in an app, and get the design's assets: its files (images, fonts, audio), and any
// element of a frame (a logo, icon, illustration) rendered as PNG at 1x-4x or as SVG.
//
// Two modes:
//   local   design-studio mcp                 in a workspace with design/ (designers and their agents); also `check`, `publish`
//   remote  design-studio mcp --url <site>    a deployed studio (developers building the app); reads /spec/* and
//                                             /f/<file>/<frame>.md, sends STUDIO_USER and STUDIO_PASSWORD as HTTP Basic auth
// env: STUDIO_URL (the studio: dev server or deployed site), STUDIO_PASSWORD (deployed site's password: the shared one,
//      or yours when the site has one per person), STUDIO_USER (your user name on such a site; default "agent"),
//      STUDIO_REMOTE=1 (remote mode; set by --url), STUDIO_PROJECT_DIR (local mode; set by design-studio)
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetList, readAsset, saveTarget, sha256, svgKey } from './assets.mjs'
import { createSpecs } from './frame-spec.mjs'
import { activeProject, projectDir, targetsInUseIn, workspaceRoot } from './project.mjs'
import { absoluteLinks } from './sections.mjs'
import { buildIndex, componentRows, frameList, frameSpecFor, invalidateFrames, sectionSpec, sectionSpecFor, targetsOf, TOKEN_FILES } from './spec-index.mjs'
import { driftReport, formatDrift, parseSource, setSpecSource } from './spec-source.mjs'
import { readStack, stackLines } from './stack.mjs'
import { checkProjectSpecs, checkSpecText, componentFiles, safeSpecPath, specRules, specTargetFor, specTexts, updateSpecFile } from './spec-tools.mjs'

const STUDIO = join(dirname(fileURLToPath(import.meta.url)), '..')
const REMOTE = process.env.STUDIO_REMOTE === '1'
const STUDIO_URL = (process.env.STUDIO_URL || 'http://localhost:5173').replace(/\/+$/, '')
const PASSWORD = process.env.STUDIO_PASSWORD
const USER = process.env.STUDIO_USER || 'agent'
const text = (t) => ({ content: [{ type: 'text', text: t }] })
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true })
const json = (v) => text(JSON.stringify(v, null, 2))

// ---- where the design comes from ----
class Fail extends Error {}

/** Remote: the deployed studio. The password is only ever sent to STUDIO_URL's origin. */
function remoteSource() {
  const base = new URL(STUDIO_URL + '/')
  const headers = PASSWORD ? { Authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}` } : {}
  const get = async (path, as = 'json') => {
    const url = new URL(path.replace(/^\//, ''), base)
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
  }
  let index
  const this_index = async () => {
    index ??= await get('spec/index.json')
    if (!index) throw new Fail(`${base.origin} has no /spec/index.json: it was deployed with a studio older than 0.3.0. Ask the designer to redeploy (design-studio deploy).`)
    return index
  }
  return {
    index: this_index,
    components: async () => (await get('spec/components.json')) ?? [],
    tokens: async () => (await get('spec/tokens.json')) ?? [],
    tokenFile: (name) => get(`spec/tokens/${name}`, 'text'),
    assets: async () => {
      const rows = await get('spec/assets.json')
      if (!rows) throw new Fail(`${base.origin} has no /spec/assets.json: it was deployed with a studio older than 0.19.0. Ask the designer to redeploy (design-studio deploy).`)
      return rows
    },
    asset: (name) => get(`spec/assets/${name.split('/').map(encodeURIComponent).join('/')}`, 'buffer'),
    // builds carry relative links: make them point at this site
    section: async (file, path) => {
      const i = await this_index()
      return sectionSpec(i, file, path, base.origin)
    },
    spec: async (file, frame) => {
      const md = await get(`f/${encodeURIComponent(file)}/${encodeURIComponent(frame)}.md`, 'text')
      return md == null ? null : absoluteLinks(md, base.origin)
    },
  }
}

/** Local: the project folder (design/ of the workspace). Read fresh on every call, so edits show up. */
function localSource() {
  const project = activeProject()
  const dir = projectDir(project)
  const specs = createSpecs(workspaceRoot(), project)
  return {
    index: () => buildIndex({ project, origin: STUDIO_URL }),
    components: async () => componentRows(dir),
    tokens: async () => JSON.parse(readFileSync(join(dir, 'generated', 'tokens.index.json'), 'utf8')),
    tokenFile: async (name) => (existsSync(join(dir, 'generated', name)) ? readFileSync(join(dir, 'generated', name), 'utf8') : null),
    assets: async () => assetList(dir),
    asset: async (name) => readAsset(dir, name),
    section: async (file, path) => sectionSpecFor(project, file, path, STUDIO_URL, specs),
    spec: async (file, frame) => {
      specs.invalidate()
      return (await frameSpecFor(project, file, frame, STUDIO_URL, specs))?.markdown ?? null
    },
  }
}

const src = REMOTE ? remoteSource() : localSource()
/** Runs a tool body; a Fail becomes a tool error with its message. */
const tool = (fn) => async (args) => {
  try {
    return await fn(args ?? {})
  } catch (e) {
    if (e instanceof Fail) return fail(e.message)
    throw e
  }
}

/** A section link (…/s/<file>/<section path>[.md]) -> { file, path }, or null. */
function parseSection(link) {
  const m = link.match(/\/s\/([^/?#.]+)(?:\/([^?#]+?))?(?:\.md)?\/?(?:[?#].*)?$/)
  if (!m) return null
  if (REMOTE && /^https?:/.test(link) && new URL(link).origin !== new URL(STUDIO_URL).origin)
    throw new Fail(`This link is on ${new URL(link).origin}, but this MCP server reads ${new URL(STUDIO_URL).origin}. Add a design-studio MCP server for that site (args: mcp --url ${new URL(link).origin}).`)
  return { file: decodeURIComponent(m[1]), path: m[2] ?? '' }
}
const noSection = (t) => `No frames found in ${t.path ? `section "${t.path}" of ` : ''}file "${t.file}". Use list_frames (each frame has its page and section).`

/** A frame link (…/f/<file>/<frame>[.md]) or file + frame ids. */
function parseTarget({ link, file, frame }) {
  if (link) {
    const m = link.match(/\/f\/([^/]+)\/([^/?#]+?)(?:\.md)?\/?(?:[?#].*)?$/)
    if (!m) return null
    if (REMOTE && /^https?:/.test(link) && new URL(link).origin !== new URL(STUDIO_URL).origin)
      throw new Fail(`This link is on ${new URL(link).origin}, but this MCP server reads ${new URL(STUDIO_URL).origin}. Add a design-studio MCP server for that site (args: mcp --url ${new URL(link).origin}).`)
    return { file: decodeURIComponent(m[1]), frame: decodeURIComponent(m[2]) }
  }
  return file && frame ? { file, frame } : null
}

const TARGET_NOTES = {
  react: 'React (web): tokens.css (CSS variables) or tailwind.css (Tailwind v4 theme) for styles; tokens.ts for values in code.',
  nextjs: "Next.js: as React; components with state or handlers need 'use client'; load the fonts with next/font.",
  hono: 'Hono (server-rendered web): tokens.css (CSS variables) or tailwind.css for styles, linked from the layout; tokens.ts for values in code. Build the markup as hono/jsx components (class, not className; no client-side state or hooks unless hydrated by your own script); interactive behaviour is a form post or a small client script.',
  'react-native': 'React Native: tokens.native.ts (StyleSheet units; spread typography and shadows into styles). Element mapping: div -> View, text -> Text, button -> Pressable, input -> TextInput, scroll areas -> ScrollView / FlatList.',
  flutter: 'Flutter: tokens.dart (<Prefix>Colors, <Prefix>Text, <Prefix>Spacing, <Prefix>Radius, <Prefix>Shadows, <Prefix>Motion).',
  swift: 'Swift (SwiftUI, iOS 16+): tokens.swift (<Prefix>Colors, <Prefix>Text, <Prefix>Spacing, <Prefix>Radius, <Prefix>Shadows, <Prefix>Durations, <Prefix>Curves, <Prefix>Motion; sizes in points): Text(...).textStyle(<Prefix>Text.x), .shadow(<Prefix>Shadows.x), withAnimation(<Prefix>Motion.x). Element mapping: div -> VStack / HStack (flex direction; gap -> spacing) or ZStack, text -> Text, button -> Button, input -> TextField / SecureField, scroll areas -> ScrollView / List / LazyVStack.',
  email: 'Email: tokens.email.json (resolved values: most email clients ignore CSS variables). Inline styles, table layout for structure, fonts with web-safe fallbacks, no box-shadow, gap or animation; set widths in px (600 wide is usual).',
}

/** What an agent needs to start: the project, its files, flows and token files, and how to use the tools. */
async function overview() {
  const i = await src.index()
  const lines = [
    `# ${i.project.title} design (${REMOTE ? STUDIO_URL : 'local design/'})`,
    '',
    ...(() => {
      // only the notes for the targets in use; each file says which ones it is built in
      const used = [...new Set(i.files.flatMap((f) => f.targets ?? i.project.targets))]
      return [`Targets: ${used.join(', ')}. ${used.map((t) => TARGET_NOTES[t]).filter(Boolean).join(' ')}`]
    })(),
    '',
    '## Files',
    ...i.files.map((f) => `- \`${f.id}\` ${f.parent ? `${f.parent} / ` : ''}${f.name} (${f.platform}, ${f.frames} frames; build in ${(f.targets ?? i.project.targets).join(', ')})`),
    '',
    '## Stack',
    ...(() => {
      const used = [...new Set(i.files.flatMap((f) => f.targets ?? i.project.targets))]
      const lines = stackLines(i.project.stack ?? {}, used)
      return lines.length ? [...lines.map((l) => `- ${l}`), '', 'Use these libraries and versions; the specs are written against them.'] : ['(not defined: ask the designer to run design-studio stack --refresh)']
    })(),
    '',
    '## Flows',
    ...(i.flows.length ? i.flows.map((f) => `- \`${f.id}\` ${f.group ? `${f.group} · ` : ''}${f.name} (file ${f.file}, ${f.steps.length} steps)`) : ['(none)']),
    '',
    `## Token files`,
    `${i.tokenFiles.join(', ')} (get_token_file).`,
    '',
    '## Assets',
    `${i.assets != null ? `${i.assets} files` : 'Files'}: images, fonts, audio (list_assets, get_asset). For a logo, icon or illustration as the frame shows it: list_assets with the frame, then export_node (PNG at 1x-4x, or SVG for vectors).`,
    '',
    '## How to build a screen from this design',
    '1. Find the frames: list_frames with file and/or query (matches id, title, page, section and group), get_section for a page or section link (right-click a section > Copy section link), or list_flows for the journey.',
    "2. For each screen: get_frame_spec (states, fields and validation, actions, API, acceptance criteria, components and tokens) and screenshot_frame to compare your build against.",
    '3. Install the token files for your target (get_token_file) and use tokens by name, not raw values.',
    '4. Components: list_components (props) for the building blocks the design uses.',
    '5. Images and icons: list_assets with the frame lists what it shows; export_node or get_asset saves each into your project (save_to).',
  ]
  return lines.join('\n')
}

const server = new McpServer({ name: 'design-studio', version: '1.1.0' })
const target = { link: z.string().optional().describe('frame link …/f/<file>/<frame>'), file: z.string().optional(), frame: z.string().optional() }

server.registerTool(
  'read_design_link',
  {
    description: 'Start here when given a design link. A frame link (…/f/<file>/<frame>) returns that frame\u2019s spec; a section link (…/s/<file>/<section>) the section\u2019s frames with their links; any other link to the studio (its home page) returns the overview: project, targets, files, flows, token files and how to use the other tools.',
    inputSchema: { link: z.string() },
  },
  tool(async ({ link }) => {
    const sec = parseSection(link)
    if (sec) {
      const md = await src.section(sec.file, sec.path)
      return md ? text(md) : fail(noSection(sec))
    }
    if (/\/f\/[^/]+\/[^/?#]+/.test(link)) {
      const t = parseTarget({ link })
      const md = await src.spec(t.file, t.frame)
      return md ? text(md) : fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
    }
    if (REMOTE && /^https?:/.test(link) && new URL(link).origin !== new URL(STUDIO_URL).origin)
      return fail(`This link is on ${new URL(link).origin}, but this MCP server reads ${new URL(STUDIO_URL).origin}. Add a design-studio MCP server for that site (args: mcp --url ${new URL(link).origin}).`)
    return text(await overview())
  }),
)

server.registerTool('get_overview', { description: 'The design at a glance: project, targets, files, flows, token files, and how to build from it.', inputSchema: {} }, tool(async () => text(await overview())))

server.registerTool(
  'list_files',
  { description: 'Studio files of the project (design system master, one file per app / platform / role), with frame counts.', inputSchema: {} },
  tool(async () => json((await src.index()).files)),
)

server.registerTool(
  'list_frames',
  {
    description: 'Frames (screens and their states, component galleries) with id, title, file, page, section, group and link. Filter by file id and/or a text query (matches id, title, page, section and group).',
    inputSchema: { file: z.string().optional().describe('studio file id (list_files)'), query: z.string().optional() },
  },
  tool(async ({ file, query }) => {
    const q = query?.toLowerCase()
    const list = (await src.index()).frames.map(({ notes, ...f }) => f).filter((f) => (!file || f.file === file) && (!q || [f.id, f.title, f.page, f.section, f.group].join(' ').toLowerCase().includes(q)))
    const link = (f) => (f.link.startsWith('http') ? f.link : `${STUDIO_URL}${f.link}`)
    return text(JSON.stringify(list.slice(0, 300).map((f) => ({ ...f, link: link(f) })), null, 2) + (list.length > 300 ? `\n… ${list.length - 300} more, narrow with file/query` : ''))
  }),
)

server.registerTool(
  'list_flows',
  { description: 'Prototype flows (user journeys): ordered screens (frame ids) and what each tap leads to. Filter by text.', inputSchema: { query: z.string().optional() } },
  tool(async ({ query }) => {
    const q = query?.toLowerCase()
    return json((await src.index()).flows.filter((f) => !q || [f.id, f.name, f.group, f.description].join(' ').toLowerCase().includes(q)))
  }),
)

server.registerTool(
  'get_section',
  {
    description: 'A studio file, page or section (a group of frames inside a page): its frames in order with titles, links and the first line of their notes, and the pages or sections inside it. Pass a link (…/s/<file> for a file, …/s/<file>/<page>[/<section>]) or file (+ section path, e.g. app-init/launch-animation-ios; empty for the whole file).',
    inputSchema: { link: z.string().optional(), file: z.string().optional(), section: z.string().optional().describe('section path, as in section links') },
  },
  tool(async ({ link, file, section }) => {
    const t = link ? parseSection(link) : file ? { file, path: section ?? '' } : null
    if (!t) return fail('Give a link (…/s/<file>[/<page>[/<section>]]) or a file id.')
    const md = await src.section(t.file, t.path)
    return md ? text(md) : fail(noSection(t))
  }),
)

server.registerTool(
  'get_frame_spec',
  {
    description: 'Markdown spec of a frame: purpose, states, fields and validation, actions, API, acceptance criteria, source code, components and props, tokens (CSS / TS / React Native / Tailwind / Flutter / SwiftUI names), developer notes, prototype behaviour. Pass a frame link or file + frame.',
    inputSchema: target,
  },
  tool(async (args) => {
    const t = parseTarget(args)
    if (!t) return fail('Give a frame link (…/f/<file>/<frame>) or file and frame.')
    const md = await src.spec(t.file, t.frame)
    return md ? text(md) : fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
  }),
)

/**
 * Renders a frame in a browser and calls fn(page, root): the frame copied onto a blank page at 1:1 (no canvas zoom),
 * `scale` device pixels per CSS pixel, and a locator of its design root. Uses Chrome or Playwright's Chromium.
 */
async function withFrame(t, scale, fn) {
  let chromium
  try {
    ;({ chromium } = await import('playwright-core'))
  } catch {
    throw new Fail('playwright-core is not installed.')
  }
  const exe = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => existsSync(p))
  let browser
  try {
    browser = await chromium.launch(exe ? { executablePath: exe } : {})
  } catch (e) {
    throw new Fail(`No browser for screenshots: install Google Chrome (or run npx playwright install chromium). ${e.message.split('\n')[0]}`)
  }
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: scale, ...(PASSWORD ? { httpCredentials: { username: USER, password: PASSWORD, origin: new URL(STUDIO_URL).origin } } : {}) })
    const page = await ctx.newPage()
    const res = await page.goto(`${STUDIO_URL}/f/${t.file}/${encodeURIComponent(t.frame)}`).catch((e) => e)
    if (res instanceof Error) throw new Fail(`Studio not reachable at ${STUDIO_URL}${REMOTE ? '' : ' (start it with design-studio dev)'}: ${res.message}`)
    if (res?.status() === 401) throw new Fail(PASSWORD ? 'The studio rejected the user name or password (STUDIO_USER, STUDIO_PASSWORD).' : 'The studio needs a password: set STUDIO_PASSWORD.')
    await page.waitForFunction(() => window.__studio && window.__studio.frames().length > 0, null, { timeout: 30000 })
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
    await clean.evaluate(() => document.fonts.ready)
    await clean.waitForFunction(() => [...document.images].every((i) => i.complete))
    await clean.waitForTimeout(400)
    return await fn(clean, clean.locator(`[data-frame-id="${t.frame}"] > *`).first())
  } finally {
    await browser.close()
  }
}

server.registerTool(
  'screenshot_frame',
  { description: `PNG screenshot of a frame at 1:1, rendered by the studio at ${STUDIO_URL}. Use it to compare a build with the design.`, inputSchema: target },
  tool(async (args) => {
    const t = parseTarget(args)
    if (!t) return fail('Give a frame link or file and frame.')
    const png = await withFrame(t, 1, (page, root) => root.screenshot({ type: 'png' }))
    return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: `${t.file}/${t.frame}` }] }
  }),
)

// ---- assets: the files, and elements of a frame rendered as PNG or SVG ----
const INLINE_IMAGE = 1024 * 1024 // larger images only with save_to
const INLINE_SVG = 50 * 1024 // larger SVG markup only with save_to
const VIEWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const kb = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)
const px = (n) => Math.round(n * 100) / 100
/** "image", "font", "audio", "video" or "other", from a MIME type. */
const kindOf = (type) => (/^(image|font|audio|video)\//.exec(type)?.[1] ?? 'other')
/** An asset row in words; only images have a pixel size. */
const aboutAsset = (r) => [r.type, r.width != null ? `${px(r.width)}×${px(r.height)} px` : kindOf(r.type) === 'image' && 'size unknown', kb(r.bytes)].filter(Boolean).join(' · ')

/** Writes bytes to save_to (inside this server's folder) and says where. */
function save(to, name, data) {
  let abs
  try {
    abs = saveTarget(process.cwd(), to, name)
  } catch (e) {
    throw new Fail(e.message)
  }
  mkdirSync(dirname(abs), { recursive: true })
  const existed = existsSync(abs)
  writeFileSync(abs, data)
  return `${existed ? 'Replaced' : 'Saved'} ${abs} (${kb(data.length)}).`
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

server.registerTool(
  'list_assets',
  {
    description:
      'Assets of the design. Without a frame: the files in design/assets/ (images, fonts, audio: name, type, pixel size of images, bytes, the source files that use them); fetch one with get_asset. ' +
      'With a frame link (or file + frame): what that frame shows, rendered by the studio: images, vectors (icons, drawn as SVG; one entry per distinct icon with how often it appears) and groups ' +
      '(pieces of one picture, such as a logo imported from Figma as several images), each with its size, label, the text near it and the asset files it uses, and an element selector to pass to export_node.',
    inputSchema: { ...target, query: z.string().optional().describe('without a frame: filter files by name or the source files that use them') },
  },
  tool(async (args) => {
    const t = parseTarget(args)
    if (!t) {
      if (args.link || args.file || args.frame) return fail('Give a frame link (…/f/<file>/<frame>) or file and frame, or neither to list the asset files.')
      const q = args.query?.toLowerCase()
      const rows = (await src.assets()).filter((r) => !q || [r.name, ...r.usedIn].join(' ').toLowerCase().includes(q))
      if (!rows.length) return text(q ? `No asset file matches "${args.query}".` : 'The design has no asset files (design/assets/ is empty). Icons and vectors are drawn in code: list_assets with a frame, then export_node.')
      const counts = rows.reduce((m, r) => ({ ...m, [kindOf(r.type)]: (m[kindOf(r.type)] ?? 0) + 1 }), {})
      const kinds = Object.entries(counts)
        .map(([k, n]) => `${n} ${k}`)
        .join(', ')
      const used = (r) => (r.usedIn.length ? `used in ${r.usedIn.slice(0, 3).join(', ')}${r.usedIn.length > 3 ? ` +${r.usedIn.length - 3} more` : ''}` : 'not used by any source file')
      return text(
        [
          `${rows.length} asset file${rows.length === 1 ? '' : 's'} (${kinds}). get_asset with the name returns one (save_to writes it into your project).${rows.some((r) => /^[0-9a-f]{32,}\./.test(basename(r.name))) ? ' Files named by a hash are images imported from Figma, often pieces of one picture: for a logo or illustration as it looks, use list_assets with a frame, then export_node.' : ''}`,
          '',
          ...rows.map((r) => `- \`${r.name}\` · ${aboutAsset(r)} · ${used(r)}`),
        ].join('\n'),
      )
    }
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
  }),
)

server.registerTool(
  'get_asset',
  {
    description:
      'One asset file of the design (an image, font or audio file; a name from list_assets), as the designer added it. With save_to (a file or folder path inside your project, relative to where this server runs) it is written there; without, a PNG, JPEG, GIF or WebP up to 1 MB comes back as an image and an SVG up to 50 KB as text; other files need save_to.',
    inputSchema: { name: z.string().describe('name from list_assets, e.g. logo.svg or fonts/inter.woff2'), save_to: z.string().optional().describe('file or folder (ending with /) to write it to, e.g. src/assets/') },
  },
  tool(async ({ name, save_to }) => {
    const row = (await src.assets()).find((r) => r.name === name)
    if (!row) return fail(`No asset file "${name}". Use list_assets.`)
    const data = await src.asset(name)
    if (!data) return fail(`"${name}" is listed but could not be read.`)
    const about = `${name} · ${aboutAsset(row)}`
    if (save_to) return text(`${save(save_to, basename(name), data)}\n${about}`)
    if (VIEWABLE.includes(row.type) && data.length <= INLINE_IMAGE) return { content: [{ type: 'image', data: data.toString('base64'), mimeType: row.type }, { type: 'text', text: about }] }
    if (row.type === 'image/svg+xml' && data.length <= INLINE_SVG) return text(`${about}\n\n${data.toString('utf8')}`)
    return fail(`${about}: it cannot be shown here (only images up to 1 MB and SVG up to 50 KB can); pass save_to to write it into your project.`)
  }),
)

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
      save_to: z.string().optional().describe('file or folder (ending with /) to write it to, e.g. src/assets/logo@2x.png'),
    },
  },
  tool(async (args) => {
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
        return { data: png, tag: found.tag, about: `${found.tag} ${px(found.width)}×${px(found.height)} CSS px, PNG at ${scale}x${note}` }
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

server.registerTool(
  'list_components',
  { description: 'Building blocks the screens use (code-first components, ui wrappers, imported masters) with their props.', inputSchema: { query: z.string().optional() } },
  tool(async ({ query }) => {
    const q = query?.toLowerCase()
    const rows = (await src.components()).filter((r) => !q || `${r.name} ${r.file}`.toLowerCase().includes(q))
    if (!rows.length) return text(q ? `No component matches "${query}".` : 'The project has no shared components yet (components/, ui/): each frame\u2019s spec has the code it is built from.')
    return text(rows.map((r) => `- ${r.kind} \`${r.name}\` (${r.file})${r.props.length ? `: ${r.props.join('; ')}` : ''}`).join('\n'))
  }),
)

server.registerTool(
  'list_tokens',
  {
    description: 'Design tokens: CSS variable, value, and the names in tokens.ts / tokens.native.ts (TS), Tailwind, Flutter and SwiftUI.',
    inputSchema: { type: z.enum(['color', 'typography', 'spacing', 'radius', 'shadow', 'motion']).optional(), query: z.string().optional() },
  },
  tool(async ({ type, query }) => {
    const q = query?.toLowerCase()
    const is = (t) => !type || (type === 'spacing' ? t.path.startsWith('spacing/') : type === 'radius' ? t.path.startsWith('radius/') : type === 'motion' ? ['transition', 'duration', 'cubicBezier'].includes(t.type) : t.type === type)
    const list = (await src.tokens()).filter((t) => is(t) && (!q || `${t.path} ${t.cssVar} ${t.js ?? ''}`.toLowerCase().includes(q)))
    const v = (t) => (typeof t.value === 'object' ? JSON.stringify(t.value) : t.value)
    return text(list.map((t) => [t.cssVar, `= ${v(t)}`, t.js && `TS ${t.js}`, t.tailwind && `Tailwind ${t.tailwind}`, t.dart && `Flutter ${t.dart}`, t.swift && `SwiftUI ${t.swift}`].filter(Boolean).join(' · ')).join('\n') || 'No match.')
  }),
)

server.registerTool(
  'get_token_file',
  {
    description: 'A generated token file to add to the app: tokens.css (CSS variables), tailwind.css (Tailwind v4 theme), tokens.ts (React / Next.js / Hono), tokens.native.ts (React Native), tokens.dart (Flutter), tokens.swift (SwiftUI), tokens.email.json (email templates: resolved values). Save it in the app as is (it is generated: do not edit it by hand, fetch it again when the design changes).',
    inputSchema: { name: z.enum(TOKEN_FILES) },
  },
  tool(async ({ name }) => {
    const body = await src.tokenFile(name)
    return body == null ? fail(`${name} is not generated: no file of this design targets that platform (targets are set per file in project.ts, or for the project in studio.json).`) : text(body)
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
            ...(none.length ? ['', `No developer stack for ${none.join(', ')}: ask the user to run design-studio stack --refresh (or say which libraries the app uses) before writing implementation notes for it.`] : []),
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

  server.registerTool(
    'set_spec_source',
    {
      description:
        'BA / design: record which PRD a screen\u2019s spec was written from ("## Source": path, sections, and the PRD\u2019s current version and content hash, which this tool reads itself). Call it after writing the spec from the PRD, and again after bringing the spec up to date with a changed PRD. Never before: it marks the spec as matching the PRD. Call once per PRD. Target a frame (link, or file + frame) or the spec path.',
      inputSchema: {
        ...target,
        path: z.string().optional().describe('spec file in design/, e.g. screens/sign-up/SignUpMethod.md'),
        prd: z.string().describe('PRD path in the workspace, e.g. docs/prd/01-sign-up.md'),
        sections: z.array(z.string()).optional().describe('headings of the PRD the screen is built from, exactly as written there'),
      },
    },
    tool(async ({ prd, sections, ...where }) => {
      const t = await resolveSpec(where)
      let r
      try {
        r = setSpecSource(t.specFile, { workspace: workspaceRoot(), prd, sections, title: t.frame?.title })
      } catch (e) {
        throw new Fail(e.message)
      }
      invalidateFrames()
      return text(`${rel(t.specFile)}: source ${r.entry.prd}, version ${r.entry.version}${r.entry.sections.length ? `, sections ${r.entry.sections.join('; ')}` : ''}.`)
    }),
  )

  server.registerTool(
    'check_specs',
    {
      description:
        'BA / design: what is missing across the whole design: screens without a spec file, specs missing required sections or implementation notes for the project\u2019s targets, frames without notes, frames not traced to a spec, and specs whose PRD changed since they were written. Run it after writing specs, before deploying.',
      inputSchema: { query: z.string().optional().describe('only specs or frames matching this text') },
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
          return none.length ? [`## Targets without a developer stack (${none.length})`, `- ${none.join(', ')}: run design-studio stack --refresh`, ''] : []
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
    { description: 'Typecheck the design project (design-studio typecheck). Run after editing screens or components.', inputSchema: {} },
    async () =>
      new Promise((resolve) =>
        execFile(process.execPath, [join(STUDIO, 'scripts', 'typecheck.mjs')], { cwd: workspaceRoot(), timeout: 300000 }, (err, stdout, stderr) => resolve(err ? fail((stdout + stderr).trim().slice(0, 8000) || String(err)) : text('Typecheck passed.'))),
      ),
  )

if (!REMOTE)
  server.registerTool(
    'publish',
    {
      description:
        'Build the design and publish it to the team at the hosted studio (design-studio publish). Only when the user asks. Returns the address of the version. The user signs in once, with design-studio login in a terminal.',
      inputSchema: {},
    },
    async () =>
      new Promise((resolve) =>
        execFile(process.execPath, [join(STUDIO, 'bin', 'design-studio.mjs'), 'publish'], { cwd: workspaceRoot(), timeout: 900000, maxBuffer: 2 ** 26 }, (err, stdout, stderr) => resolve(err ? fail((stdout + stderr).trim().slice(-8000) || String(err)) : text(stdout.trim().slice(-2000)))),
      ),
  )

await server.connect(new StdioServerTransport())
