// The machine-readable index of a design project, shared by the MCP server (local mode) and the build, which
// publishes it on the deployed studio (behind its password) for the MCP server's remote mode:
//   /spec/index.json        project (title, targets), files, frames (with links, page, group, screen, look, width, and the hashes
//                           of scripts/frame-hash.mjs), notes (frame id to the first line of its notes), flows, token files
//   /spec/components.json   components with their props
//   /spec/tokens.json       every token: CSS variable, value, TS / React Native, Tailwind, Flutter names
//   /spec/tokens/<file>     tokens.css, tailwind.css, tokens.ts, tokens.native.ts, tokens.dart, tokens.swift, tokens.email.json
//   /f/<file>/<frame>.md    one frame's spec (already there: frame links)
//   /spec/assets.json, /spec/assets/<name>   the asset files: images, fonts, audio (scripts/assets.mjs)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assetNames, writeAssets } from './assets.mjs'
import { frameHashes } from './frame-hash.mjs'
import { createSpecs, fileIdFor, tokenFiles } from './frame-spec.mjs'
import { sectionSpec, TOKEN_FILES } from './index-text.mjs'
import { loadProjectFrames, whyFailed } from './load-frames.mjs'
import { readStack } from './stack.mjs'
import { firstLine, sectionKey, sectionPath, sectionsOf } from './sections.mjs'
import { MODULES, ROOT, projectDir, projectSettings, workspaceRoot } from './project.mjs'

export { sectionSpec, TOKEN_FILES }
const version = () => JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

/** Studio files from project.ts: id, name, parent, kind, platform. */
export function projectFiles(dir) {
  const src = readFileSync(join(dir, 'project.ts'), 'utf8')
  const name = src.match(/\bname: '([^']+)'/)?.[1]
  const files = [...src.matchAll(/\{\s*id: '([^']+)',\s*name: '([^']+)',(?:\s*parent: '([^']+)',)?\s*kind: '(\w+)',\s*platform: '(\w+)'/g)].map((m) => ({ id: m[1], name: m[2], parent: m[3], kind: m[4], platform: m[5] }))
  return { name, files }
}

/** Flows of flows.ts, loaded by bundling the file (it is TypeScript and may import helpers). */
export async function loadFlows(dir) {
  const file = join(dir, 'flows.ts')
  if (!existsSync(file)) return []
  const { build } = await import(pathToFileURL(join(MODULES, 'esbuild', 'lib', 'main.js')).href).then((m) => m.default ?? m)
  const out = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    logLevel: 'silent',
    alias: { '@studio': join(ROOT, 'src'), '@project': dir },
    nodePaths: [MODULES],
    loader: { '.md': 'text', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.css': 'empty' },
  })
  const tmp = join(tmpdir(), `design-studio-flows-${process.pid}-${Date.now()}.mjs`)
  writeFileSync(tmp, out.outputFiles[0].text)
  try {
    const { flows = [] } = await import(pathToFileURL(tmp).href)
    return flows.map((f) => ({
      id: f.id,
      name: f.name,
      file: f.file,
      group: f.group,
      description: f.description,
      refs: f.refs,
      steps: (f.steps ?? []).map((s) => ({ screen: s.screen, note: s.note, taps: (s.hotspots ?? []).map((h) => ({ on: h.text ?? h.label ?? h.component ?? h.selector, to: h.to, after: h.after })) })),
    }))
  } finally {
    rmSync(tmp, { force: true })
  }
}

/** Components a screen is built from: code-first components, ui wrappers, imported masters, with their props. */
export function componentRows(dir) {
  const rows = []
  const props = (src, name) =>
    (src.match(new RegExp(`(?:export )?(?:interface|type) ${name}Props(?: =)? \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^[\w"]+\??: /.test(l))
  const scan = (sub, kind) => {
    const d = join(dir, sub)
    if (!existsSync(d)) return
    for (const f of readdirSync(d).filter((f) => f.endsWith('.tsx'))) {
      const src = readFileSync(join(d, f), 'utf8')
      for (const m of src.matchAll(/export (?:function|const) ([A-Z]\w*)/g)) {
        if (/Frames?$|Gallery$|Page$/.test(m[1])) continue
        const p = props(src, m[1]).filter((x) => !/^(texts|show|restyle|slots|style)\?/.test(x))
        rows.push({ kind, name: m[1], file: `${sub}/${f}`, props: p })
      }
    }
  }
  scan('components', 'component')
  scan('ui', 'ui')
  scan(join('master', 'generated'), 'master')
  return rows
}

/**
 * A studio file's targets: its own ("targets" in project.ts), else its main file's (project.ts "parents"), else the
 * project's (studio.json). `files` may carry `parents` (frameList adds it).
 */
export function targetsOf(project, files, fileId) {
  const f = files?.find((x) => x.id === fileId)
  if (f?.targets?.length) return f.targets
  const main = f?.parent && files?.parents?.[f.parent]?.targets
  if (main?.length) return main
  return projectSettings(projectDir(project)).targets
}

/** A frame's width for the index: a whole number of CSS pixels, above 0 and below 100,000, or none (never a guess). */
export const widthOf = (w) => (typeof w === 'number' && Math.round(w) > 0 && Math.round(w) < 100000 ? Math.round(w) : undefined)
const isNotes = (n) => n && !/^[A-Za-z_$][\w$]*$/.test(n)
const cache = new Map()
/** Forget loaded frames (the dev server calls it when files change). */
export const invalidateFrames = () => cache.clear()

/**
 * Frames with their studio file, page, section and link, and their notes by id. Exact (the project run in Node,
 * scripts/load-frames.mjs) when possible, else scanned from the source. `source` comes from the scan; `origins` (exact
 * only) gives each frame's module and top-level variable; `failed` says why the project could not run.
 */
export async function frameList(project, origin = '', specs = createSpecs(ROOT, project)) {
  const dir = projectDir(project)
  const scanned = specs.allFrames()
  const sourceOf = new Map(scanned.map((f) => [f.id, relative(workspaceRoot(), f.file)]))
  let run = cache.get(dir)
  if (!run) {
    run = await loadProjectFrames(dir).then(
      (loaded) => ({ loaded }),
      (e) => ({ failed: whyFailed(e, dir) }),
    )
    if (run.failed) console.warn(`frames: could not run project.ts in Node (${run.failed}); scanning the source instead`)
    cache.set(dir, run)
  }
  const { loaded, failed } = run
  const raw = loaded
    ? loaded.frames
    : scanned.map((f) => ({ file: fileIdFor(ROOT, project, f.file, f.id, f.list), id: f.id, title: f.title, page: f.page, section: f.section, group: f.group, screen: f.screen, look: f.look, notes: f.notes }))
  const notes = Object.fromEntries(raw.filter((f) => isNotes(f.notes)).map((f) => [f.id, f.notes]))
  const frames = raw.map((f) => ({ id: f.id, title: f.title, file: f.file, page: f.page, section: f.section, group: f.group, screen: f.screen, look: f.look, width: widthOf(f.width), source: sourceOf.get(f.id), link: `${origin}/f/${f.file}/${encodeURIComponent(f.id)}` }))
  const components = Object.fromEntries(raw.filter((f) => f.component).map((f) => [f.id, f.component]))
  // files carry the main files' targets for targetsOf
  const files = loaded?.files ? Object.assign([...loaded.files], { parents: loaded.parents ?? {} }) : undefined
  // where each frame is written (absolute paths): for the dev server's activity stream, never published
  const origins = Object.fromEntries((loaded?.frames ?? []).filter((f) => f.origin).map((f) => [f.id, f.origin]))
  return { frames, notes, components, files, origins, exact: !!loaded, failed }
}

/** Section markdown straight from the project (dev server, MCP local mode). Null when the section has no frames. */
export async function sectionSpecFor(project, fileId, path, origin = '', specs) {
  const { frames, notes, files } = await frameList(project, '', specs)
  return sectionSpec({ frames, notes, files: files ?? projectFiles(projectDir(project)).files }, fileId, path, origin)
}

/**
 * A frame's spec: the full one from its source (frame-spec.mjs) when the scan finds the frame, else a short one from
 * the frame as the canvas has it (title, page, section, notes, link). Null when there is no such frame.
 */
export async function frameSpecFor(project, fileId, frameId, origin = '', specs = createSpecs(ROOT, project), list) {
  list ??= await frameList(project, '', specs)
  const full = specs.spec(fileId, frameId, origin, { targets: targetsOf(project, list.files, fileId) })
  if (full) return full
  const { frames, notes } = list
  const f = frames.find((x) => x.id === frameId && x.file === fileId) ?? frames.find((x) => x.id === frameId)
  if (!f) return null
  const where = [f.page, f.section].filter(Boolean).join(' / ')
  const title = f.section || f.group ? `${f.section ?? f.group} · ${f.title}` : f.title
  const lines = [
    `# ${title}`,
    '',
    `Frame \`${f.id}\` in studio file \`${f.file}\` (${projectSettings(projectDir(project)).title}).`,
    `- Studio link: ${origin}/f/${f.file}/${encodeURIComponent(f.id)}`,
    ...(where ? [`- Page: ${where}${f.section ? ` (section link: ${origin}/s/${f.file}/${sectionPath(sectionKey(f))})` : ''}`] : []),
    ...(f.source ? [`- Source: \`${f.source}\``] : []),
    '',
  ]
  if (notes[f.id]) lines.push('## Developer notes', '', notes[f.id], '')
  lines.push('The frame is built in code that the spec scanner could not read (an id or title computed at run time), so this spec has no code, components or tokens: use screenshot_frame and the notes, or ask the designer to write the frame as a plain FrameDef.', '')
  return { title, markdown: lines.join('\n') }
}

/** The whole index. `origin` prefixes frame links (empty: relative links); `list` is what frameList gave, when it was asked. */
export async function buildIndex({ project, origin = '', list }) {
  const dir = projectDir(project)
  const settings = projectSettings(dir)
  const scannedFiles = projectFiles(dir)
  const { frames, notes: notesById, files: loadedFiles } = list ?? (await frameList(project, origin))
  const name = scannedFiles.name
  const files = loadedFiles ?? scannedFiles.files
  let flows = []
  try {
    flows = await loadFlows(dir)
  } catch (e) {
    console.warn(`spec index: flows.ts could not be loaded (${e.message.split('\n')[0]}); the index has no flows`)
  }
  return {
    studio: version(),
    // the built site has /together/ (src/studio/together.ts); an older build has no such field
    together: 1,
    project: { name, title: settings.title, prefix: settings.prefix, targets: settings.targets, stack: readStack(dir) },
    files: files.map((f) => ({ ...f, targets: targetsOf(project, files, f.id), frames: frames.filter((x) => x.file === f.id).length })),
    frames,
    sections: Object.fromEntries(files.map((f) => [f.id, sectionsOf(frames, f.id)]).filter(([, l]) => l.length)),
    notes: notesById,
    flows,
    // token files any file needs (each file's own list is tokenFiles(file.targets))
    tokenFiles: tokenFiles([...new Set(files.flatMap((f) => targetsOf(project, files, f.id)))]),
    allTokenFiles: TOKEN_FILES.filter((f) => existsSync(join(dir, 'generated', f))),
    // files in design/assets/ (list_assets, get_asset)
    assets: assetNames(dir).length,
  }
}

/** What the hosted studio reads of spec/index.json. */
const INDEX_LIMITS = { bytes: 4_000_000, frames: 5000 }

/** The warning for an index of `bytes` and `frames` from 80 % of the hosted studio's limits; '' below. */
export function indexWarning(bytes, frames) {
  if (bytes < INDEX_LIMITS.bytes * 0.8 && frames < INDEX_LIMITS.frames * 0.8) return ''
  const n = (x) => x.toLocaleString('en')
  return `spec index: ${n(bytes)} bytes and ${n(frames)} frames; the hosted studio takes at most ${n(INDEX_LIMITS.bytes)} bytes and ${n(INDEX_LIMITS.frames)} frames and does not take a larger index`
}

/**
 * Writes the index next to a built site (dist/spec/...), with relative links and each frame's hashes, and returns it
 * as written: `notes` holds only the first line of each frame's notes (firstLine), the local tools keep the whole.
 * Warns from 80 % of the hosted studio's limits. `report` names a file for `specbeacon publish`, which gets { why } when
 * the list of frames could not be read, or when the design has frames and none of them has a hash.
 */
export async function writeSpecIndex(dist, { project, report }) {
  const dir = projectDir(project)
  const out = join(dist, 'spec')
  mkdirSync(join(out, 'tokens'), { recursive: true })
  const list = await frameList(project)
  const index = await buildIndex({ project, list })
  let why // no frame has a hash
  const hashes = await frameHashes(dir, {
    missed: ({ file, id }, reason) => {
      // origins go by the id alone, which another studio file can have too
      const from = list.frames.every((f) => f.id !== id || f.file === file) && list.origins[id]?.path
      why ??= `none of the frames has a hash; the first, ${file}/${id}${from ? ` in ${relative(dir, from).split(sep).join('/')}` : ''}, ${reason}`
    },
  }).catch((e) => {
    why = whyFailed(e, dir)
    console.warn(`spec index: frames could not be hashed in Node (${why}); the index has no frame hashes`)
    return new Map()
  })
  if (hashes.size || !index.frames.length) why = undefined
  // a list scanned from the source can be empty or lack frames, so this counts without any
  if (list.failed) why = `the design's code could not be run: ${list.failed}`
  if (report) writeFileSync(report, JSON.stringify({ why }))
  for (const f of index.frames) {
    Object.assign(f, hashes.get(`${f.file}/${f.id}`))
  }
  // the hosted studio reads the index up to a size and a frame count; a reader takes only the first line of a frame's notes
  const written = { ...index, notes: Object.fromEntries(Object.entries(index.notes).map(([id, n]) => [id, firstLine(n)])) }
  const text = JSON.stringify(written, null, 1)
  writeFileSync(join(out, 'index.json'), text)
  const bytes = Buffer.byteLength(text)
  const warning = indexWarning(bytes, index.frames.length)
  if (warning) console.warn(warning)
  writeFileSync(join(out, 'components.json'), JSON.stringify(componentRows(dir), null, 1))
  writeFileSync(join(out, 'tokens.json'), readFileSync(join(dir, 'generated', 'tokens.index.json')))
  for (const f of index.allTokenFiles) writeFileSync(join(out, 'tokens', f), readFileSync(join(dir, 'generated', f)))
  writeAssets(dist, dir)
  return written
}

/** Section pages for a static build: /s/<file>/<path>/index.html (the studio, with the spec embedded) and <path>.md, with relative links. */
export function writeSectionPages(dist, index, html, inject) {
  let n = 0
  for (const fileId of new Set(index.frames.map((f) => f.file))) {
    // the file itself: /s/<file> and /s/<file>.md
    const md = sectionSpec(index, fileId, '')
    const file = index.files?.find((f) => f.id === fileId)
    mkdirSync(join(dist, 's', fileId), { recursive: true })
    writeFileSync(join(dist, 's', fileId, 'index.html'), inject(html, { title: file?.name ?? fileId, markdown: md }, `/s/${fileId}.md`))
    writeFileSync(join(dist, 's', `${fileId}.md`), md)
    n++
  }
  for (const [fileId, list] of Object.entries(index.sections ?? {}))
    for (const s of list) {
      if (s.path.includes('%')) continue // non-Latin names: the studio still opens them (SPA fallback), without a .md
      const md = sectionSpec(index, fileId, s.path)
      if (!md) continue
      const base = join(dist, 's', fileId, ...s.path.split('/'))
      mkdirSync(base, { recursive: true })
      writeFileSync(join(base, 'index.html'), inject(html, { title: s.key.split(' / ').pop(), markdown: md }, `/s/${fileId}/${s.path}.md`))
      writeFileSync(`${base}.md`, md)
      n++
    }
  return n
}
