// The tools that read a design, for every MCP server that offers them: studio-mcp.mjs (a workspace, or a deployed studio)
// and the hosted studio, which runs them in a Cloudflare Worker. So neither this file nor what it imports uses a node:
// module, a browser or a disk: the server hands those in.
import { z } from 'zod'
import { sectionSpec, stackLines, TOKEN_FILES } from './index-text.mjs'
import { absoluteLinks } from './sections.mjs'

export const text = (t) => ({ content: [{ type: 'text', text: t }] })
export const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true })
const json = (v) => text(JSON.stringify(v, null, 2))

/** A problem to tell the agent about, in words. */
export class Fail extends Error {}

/** Runs a tool body; a Fail becomes a tool error with its message. */
export const tool = (fn) => async (args) => {
  try {
    return await fn(args ?? {})
  } catch (e) {
    if (e instanceof Fail) return fail(e.message)
    throw e
  }
}

/**
 * A built studio as a design. `read(path, as)` gives a file of the build as 'json', 'text' or 'buffer', or null when the
 * build does not have it. `url` is where people open the build: its links, relative in the files, are made absolute on it.
 */
export function builtDesign(url, read) {
  let loaded
  const index = async () => {
    loaded ??= await read('spec/index.json', 'json')
    if (!loaded) throw new Fail(`${url} has no /spec/index.json: it was built with a studio older than 0.3.0. Ask the designer to update the studio and deploy again.`)
    return loaded
  }
  return {
    url,
    where: url,
    index,
    components: async () => (await read('spec/components.json', 'json')) ?? [],
    tokens: async () => (await read('spec/tokens.json', 'json')) ?? [],
    tokenFile: (name) => read(`spec/tokens/${name}`, 'text'),
    assets: async () => {
      const rows = await read('spec/assets.json', 'json')
      if (!rows) throw new Fail(`${url} has no /spec/assets.json: it was built with a studio older than 0.19.0. Ask the designer to update the studio and deploy again.`)
      return rows
    },
    asset: (name) => read(`spec/assets/${name}`, 'buffer'),
    section: async (file, path) => sectionSpec(await index(), file, path, url),
    spec: async (file, frame) => {
      const md = await read(`f/${file}/${frame}.md`, 'text')
      return md == null ? null : absoluteLinks(md, url)
    },
  }
}

/** A section link (…/s/<file>/<section path>[.md]) -> { file, path }, or null. */
function parseSection(link) {
  const m = link.match(/\/s\/([^/?#.]+)(?:\/([^?#]+?))?(?:\.md)?\/?(?:[?#].*)?$/)
  if (!m) return null
  return { file: decodeURIComponent(m[1]), path: m[2] ?? '' }
}
const noSection = (t) => `No frames found in ${t.path ? `section "${t.path}" of ` : ''}file "${t.file}". Use list_frames (each frame has its page and section).`

/** A frame link (…/f/<file>/<frame>[.md]) or file + frame ids. */
export function parseTarget({ link, file, frame }) {
  const m = link?.match(/\/f\/([^/]+)\/([^/?#]+?)(?:\.md)?\/?(?:[?#].*)?$/)
  if (m) return { file: decodeURIComponent(m[1]), frame: decodeURIComponent(m[2]) }
  return file && frame ? { file, frame } : null
}

/** Input fields that name a frame (parseTarget). */
export const target = { link: z.string().optional().describe('frame link …/f/<file>/<frame>'), file: z.string().optional(), frame: z.string().optional() }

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
async function overview(design, browser) {
  const i = await design.index()
  const lines = [
    `# ${i.project.title} design (${design.where})`,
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
      return lines.length ? [...lines.map((l) => `- ${l}`), '', 'Use these libraries and versions; the specs are written against them.'] : ['(not defined: ask the designer to run specbeacon stack --refresh)']
    })(),
    '',
    '## Flows',
    ...(i.flows.length ? i.flows.map((f) => `- \`${f.id}\` ${f.group ? `${f.group} · ` : ''}${f.name} (file ${f.file}, ${f.steps.length} steps)`) : ['(none)']),
    '',
    `## Token files`,
    `${i.tokenFiles.join(', ')} (get_token_file).`,
    '',
    '## Assets',
    `${i.assets != null ? `${i.assets} files` : 'Files'}: images, fonts, audio (list_assets, get_asset).${browser ? ' For a logo, icon or illustration as the frame shows it: list_assets with the frame, then export_node (PNG at 1x-4x, or SVG for vectors).' : ''}`,
    '',
    '## How to build a screen from this design',
    '1. Find the frames: list_frames with file and/or query (matches id, title, page, section, group, screen and look), get_section for a page or section link (right-click a section > Copy section link), or list_flows for the journey.',
    `2. For each screen: get_frame_spec (states, fields and validation, actions, API, acceptance criteria, components and tokens)${browser ? ' and screenshot_frame to compare your build against' : ''}.`,
    '3. Install the token files for your target (get_token_file) and use tokens by name, not raw values.',
    '4. Components: list_components (props) for the building blocks the design uses.',
    browser ? '5. Images and icons: list_assets with the frame lists what it shows; export_node or get_asset saves each into your project (save_to).' : '5. Images: list_assets names the files; get_asset returns one.',
  ]
  return lines.join('\n')
}

export const INLINE_IMAGE = 1024 * 1024 // larger images only with save_to
export const INLINE_SVG = 50 * 1024 // larger SVG markup only with save_to
const VIEWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const kb = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)
export const px = (n) => Math.round(n * 100) / 100
/** "image", "font", "audio", "video" or "other", from a MIME type. */
const kindOf = (type) => (/^(image|font|audio|video)\//.exec(type)?.[1] ?? 'other')
/** An asset row in words; only images have a pixel size. */
const aboutAsset = (r) => [r.type, r.width != null ? `${px(r.width)}×${px(r.height)} px` : kindOf(r.type) === 'image' && 'size unknown', kb(r.bytes)].filter(Boolean).join(' · ')

/**
 * Adds the read tools to an MCP server.
 *   open(args)      the design this call reads (as builtDesign returns one), or a Fail; args are the call's
 *   inputs          input fields every tool has, for open
 *   frameAssets(t)  lists what a frame shows, for a server with a browser: that server has screenshot_frame and export_node
 *   save(to, name, data)  writes a file into the user's project and says where, for a server on the user's computer
 */
export function registerReadTools(server, { open, inputs = {}, frameAssets, save }) {
  const browser = !!frameAssets
  // Codex asks its person before each call of a tool that does not say it only reads. get_asset writes when it can save.
  const add = (name, config, run) => server.registerTool(name, { ...config, annotations: { readOnlyHint: !(save && name === 'get_asset') } }, run)
  add(
    'read_design_link',
    {
      description: 'Start here when given a design link. A frame link (…/f/<file>/<frame>) returns that frame\u2019s spec; a section link (…/s/<file>/<section>) the section\u2019s frames with their links; any other link to the studio (its home page) returns the overview: project, targets, files, flows, token files and how to use the other tools.',
      inputSchema: { ...inputs, link: z.string() },
    },
    tool(async (args) => {
      const { link } = args
      const design = await open(args)
      const sec = parseSection(link)
      if (sec) {
        const md = await design.section(sec.file, sec.path)
        return md ? text(md) : fail(noSection(sec))
      }
      if (/\/f\/[^/]+\/[^/?#]+/.test(link)) {
        const t = parseTarget({ link })
        const md = await design.spec(t.file, t.frame)
        return md ? text(md) : fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
      }
      return text(await overview(design, browser))
    }),
  )

  add('get_overview', { description: 'The design at a glance: project, targets, files, flows, token files, and how to build from it.', inputSchema: inputs }, tool(async (args) => text(await overview(await open(args), browser))))

  add(
    'list_files',
    { description: 'Studio files of the project (design system master, one file per app / platform / role), with frame counts.', inputSchema: inputs },
    tool(async (args) => json((await (await open(args)).index()).files)),
  )

  add(
    'list_frames',
    {
      description: 'Frames (screens and their states, component galleries) with id, title, file, page, section, group and link. Frames with the same screen are one screen drawn in several ways; look says how each differs. Filter by file id and/or a text query (matches id, title, page, section, group, screen and look).',
      inputSchema: { ...inputs, file: z.string().optional().describe('studio file id (list_files)'), query: z.string().optional() },
    },
    tool(async ({ file, query, ...args }) => {
      const q = query?.toLowerCase()
      const design = await open(args)
      const list = (await design.index()).frames.map(({ notes, markup, ...f }) => f).filter((f) => (!file || f.file === file) && (!q || [f.id, f.title, f.page, f.section, f.group, f.screen, f.look].join(' ').toLowerCase().includes(q)))
      const link = (f) => (f.link.startsWith('http') ? f.link : `${design.url}${f.link}`)
      return text(JSON.stringify(list.slice(0, 300).map((f) => ({ ...f, link: link(f) })), null, 2) + (list.length > 300 ? `\n… ${list.length - 300} more, narrow with file/query` : ''))
    }),
  )

  add(
    'list_flows',
    { description: 'Prototype flows (user journeys): ordered screens (frame ids) and what each tap leads to. Filter by text.', inputSchema: { ...inputs, query: z.string().optional() } },
    tool(async ({ query, ...args }) => {
      const q = query?.toLowerCase()
      return json((await (await open(args)).index()).flows.filter((f) => !q || [f.id, f.name, f.group, f.description].join(' ').toLowerCase().includes(q)))
    }),
  )

  add(
    'get_section',
    {
      description: 'A studio file, page or section (a group of frames inside a page): its frames in order with titles, links and the first line of their notes, and the pages or sections inside it. Pass a link (…/s/<file> for a file, …/s/<file>/<page>[/<section>]) or file (+ section path, e.g. app-init/launch-animation-ios; empty for the whole file).',
      inputSchema: { ...inputs, link: z.string().optional(), file: z.string().optional(), section: z.string().optional().describe('section path, as in section links') },
    },
    tool(async (args) => {
      const design = await open(args)
      const t = (args.link && parseSection(args.link)) || (args.file ? { file: args.file, path: args.section ?? '' } : null)
      if (!t) return fail('Give a link (…/s/<file>[/<page>[/<section>]]) or a file id.')
      const md = await design.section(t.file, t.path)
      return md ? text(md) : fail(noSection(t))
    }),
  )

  add(
    'get_frame_spec',
    {
      description: 'Markdown spec of a frame: purpose, states, fields and validation, actions, API, acceptance criteria, source code, components and props, tokens (CSS / TS / React Native / Tailwind / Flutter / SwiftUI names), developer notes, prototype behaviour. Pass a frame link or file + frame.',
      inputSchema: { ...inputs, ...target },
    },
    tool(async (args) => {
      const design = await open(args)
      const t = parseTarget(args)
      if (!t) return fail('Give a frame link (…/f/<file>/<frame>) or file and frame.')
      const md = await design.spec(t.file, t.frame)
      return md ? text(md) : fail(`No frame "${t.frame}" in file "${t.file}". Use list_frames.`)
    }),
  )

  add(
    'list_assets',
    {
      description: frameAssets
        ? 'Assets of the design. Without a frame: the files in design/assets/ (images, fonts, audio: name, type, pixel size of images, bytes, the source files that use them); fetch one with get_asset. ' +
          'With a frame link (or file + frame): what that frame shows, rendered by the studio: images, vectors (icons, drawn as SVG; one entry per distinct icon with how often it appears) and groups ' +
          '(pieces of one picture, such as a logo imported from Figma as several images), each with its size, label, the text near it and the asset files it uses, and an element selector to pass to export_node.'
        : 'Asset files of the design, in design/assets/ (images, fonts, audio: name, type, pixel size of images, bytes, the source files that use them); fetch one with get_asset.',
      inputSchema: { ...inputs, ...(frameAssets ? target : {}), query: z.string().optional().describe(`${frameAssets ? 'without a frame: ' : ''}filter files by name or the source files that use them`) },
    },
    tool(async (args) => {
      const design = await open(args)
      const t = frameAssets && parseTarget(args)
      if (!t) {
        if (frameAssets && (args.link || args.file || args.frame)) return fail('Give a frame link (…/f/<file>/<frame>) or file and frame, or neither to list the asset files.')
        const q = args.query?.toLowerCase()
        const rows = (await design.assets()).filter((r) => !q || [r.name, ...r.usedIn].join(' ').toLowerCase().includes(q))
        if (!rows.length) return text(q ? `No asset file matches "${args.query}".` : `The design has no asset files (design/assets/ is empty). Icons and vectors are drawn in code${frameAssets ? ': list_assets with a frame, then export_node' : ''}.`)
        const counts = rows.reduce((m, r) => ({ ...m, [kindOf(r.type)]: (m[kindOf(r.type)] ?? 0) + 1 }), {})
        const kinds = Object.entries(counts)
          .map(([k, n]) => `${n} ${k}`)
          .join(', ')
        const used = (r) => (r.usedIn.length ? `used in ${r.usedIn.slice(0, 3).join(', ')}${r.usedIn.length > 3 ? ` +${r.usedIn.length - 3} more` : ''}` : 'not used by any source file')
        return text(
          [
            `${rows.length} asset file${rows.length === 1 ? '' : 's'} (${kinds}). get_asset with the name returns one${save ? ' (save_to writes it into your project)' : ''}.${frameAssets && rows.some((r) => /^[0-9a-f]{32,}\./.test(r.name.split('/').pop())) ? ' Files named by a hash are images imported from Figma, often pieces of one picture: for a logo or illustration as it looks, use list_assets with a frame, then export_node.' : ''}`,
            '',
            ...rows.map((r) => `- \`${r.name}\` · ${aboutAsset(r)} · ${used(r)}`),
          ].join('\n'),
        )
      }
      return frameAssets(t)
    }),
  )

  add(
    'get_asset',
    {
      description: save
        ? 'One asset file of the design (an image, font or audio file; a name from list_assets), as the designer added it. With save_to (a file or folder path inside your project, relative to where this server runs) it is written there; without, a PNG, JPEG, GIF or WebP up to 1 MB comes back as an image and an SVG up to 50 KB as text; other files need save_to.'
        : 'One asset file of the design (a name from list_assets): a PNG, JPEG, GIF or WebP up to 1 MB as an image, an SVG up to 50 KB as text. For any other file, its place in the repository of the design.',
      inputSchema: {
        ...inputs,
        name: z.string().describe('name from list_assets, e.g. logo.svg or fonts/inter.woff2'),
        ...(save ? { save_to: z.string().optional().describe('file or folder (ending with /) to write it to, e.g. src/assets/') } : {}),
      },
    },
    tool(async ({ name, save_to, ...args }) => {
      const design = await open(args)
      const row = (await design.assets()).find((r) => r.name === name)
      if (!row) return fail(`No asset file "${name}". Use list_assets.`)
      const shown = (VIEWABLE.includes(row.type) && row.bytes <= INLINE_IMAGE) || (row.type === 'image/svg+xml' && row.bytes <= INLINE_SVG)
      if (!save && !shown) return text(`${name} · ${aboutAsset(row)}\nIt cannot be shown here (only images up to 1 MB and SVG up to 50 KB can). In the repository of the design it is design/assets/${name}.`)
      const data = await design.asset(name)
      if (!data) return fail(`"${name}" is listed but could not be read.`)
      const about = `${name} · ${aboutAsset(row)}`
      if (save_to) return text(`${save(save_to, name.split('/').pop(), data)}\n${about}`)
      if (VIEWABLE.includes(row.type) && data.length <= INLINE_IMAGE) return { content: [{ type: 'image', data: data.toString('base64'), mimeType: row.type }, { type: 'text', text: about }] }
      if (row.type === 'image/svg+xml' && data.length <= INLINE_SVG) return text(`${about}\n\n${data.toString('utf8')}`)
      return fail(`${about}: it cannot be shown here (only images up to 1 MB and SVG up to 50 KB can); pass save_to to write it into your project.`)
    }),
  )

  add(
    'list_components',
    { description: 'Building blocks the screens use (code-first components, ui wrappers, imported masters) with their props.', inputSchema: { ...inputs, query: z.string().optional() } },
    tool(async ({ query, ...args }) => {
      const q = query?.toLowerCase()
      const rows = (await (await open(args)).components()).filter((r) => !q || `${r.name} ${r.file}`.toLowerCase().includes(q))
      if (!rows.length) return text(q ? `No component matches "${query}".` : 'The project has no shared components yet (components/, ui/): each frame\u2019s spec has the code it is built from.')
      return text(rows.map((r) => `- ${r.kind} \`${r.name}\` (${r.file})${r.props.length ? `: ${r.props.join('; ')}` : ''}`).join('\n'))
    }),
  )

  add(
    'list_tokens',
    {
      description: 'Design tokens: CSS variable, value, and the names in tokens.ts / tokens.native.ts (TS), Tailwind, Flutter and SwiftUI.',
      inputSchema: { ...inputs, type: z.enum(['color', 'typography', 'spacing', 'radius', 'shadow', 'motion']).optional(), query: z.string().optional() },
    },
    tool(async ({ type, query, ...args }) => {
      const q = query?.toLowerCase()
      const is = (t) => !type || (type === 'spacing' ? t.path.startsWith('spacing/') : type === 'radius' ? t.path.startsWith('radius/') : type === 'motion' ? ['transition', 'duration', 'cubicBezier'].includes(t.type) : t.type === type)
      const list = (await (await open(args)).tokens()).filter((t) => is(t) && (!q || `${t.path} ${t.cssVar} ${t.js ?? ''}`.toLowerCase().includes(q)))
      const v = (t) => (typeof t.value === 'object' ? JSON.stringify(t.value) : t.value)
      return text(list.map((t) => [t.cssVar, `= ${v(t)}`, t.js && `TS ${t.js}`, t.tailwind && `Tailwind ${t.tailwind}`, t.dart && `Flutter ${t.dart}`, t.swift && `SwiftUI ${t.swift}`].filter(Boolean).join(' · ')).join('\n') || 'No match.')
    }),
  )

  add(
    'get_token_file',
    {
      description: 'A generated token file to add to the app: tokens.css (CSS variables), tailwind.css (Tailwind v4 theme), tokens.ts (React / Next.js / Hono), tokens.native.ts (React Native), tokens.dart (Flutter), tokens.swift (SwiftUI), tokens.email.json (email templates: resolved values). Save it in the app as is (it is generated: do not edit it by hand, fetch it again when the design changes).',
      inputSchema: { ...inputs, name: z.enum(TOKEN_FILES) },
    },
    tool(async ({ name, ...args }) => {
      const body = await (await open(args)).tokenFile(name)
      return body == null ? fail(`${name} is not generated: no file of this design targets that platform (targets are set per file in project.ts, or for the project in studio.json).`) : text(body)
    }),
  )
}
