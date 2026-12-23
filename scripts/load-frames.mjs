// The project's frames exactly as the canvas has them (file, id, title, page, section, group, screen, look, width, notes): project.ts is
// bundled with esbuild and run in Node, including each file's lazy load(). Frames are not rendered. Used for section
// links and the agents' index; when the project cannot run outside the browser, callers fall back to scanning the
// source (scripts/frame-spec.mjs).
// Each frame also gets its origin: the module and top-level variable that held it first (the frame list it is written
// in, even when a helper made its id), for the dev server's activity stream (scripts/activity.mjs).
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODULES, ROOT } from './project.mjs'

const ENTRY = `import { held } from 'studio:held'
import project from '@project/project'
// the screen component a frame renders: render() only creates the element (nothing is drawn); wrappers (divs,
// fragments, providers) are looked through for the first component
const componentOf = (render) => {
  let el
  try {
    el = render()
  } catch {
    return undefined
  }
  // every component in the element tree, outermost first (a layout wrapper, then the screen passed into it)
  const names = []
  const queue = [el]
  for (let i = 0; i < 60 && queue.length; i++) {
    const e = queue.shift()
    if (!e || typeof e !== 'object') continue
    if (Array.isArray(e)) { queue.push(...e); continue }
    const t = e.type
    const name = typeof t === 'function' ? t.displayName || t.name : t && typeof t === 'object' ? t.displayName || t.render?.name : undefined
    if (name && /^[A-Z]/.test(name) && !names.includes(name)) names.push(name)
    for (const v of Object.values(e.props ?? {})) if (v && typeof v === 'object') queue.push(...(Array.isArray(v) ? v : [v]))
  }
  return names.length ? names : undefined
}
export default async function frames() {
  const out = []
  for (const f of project.files) {
    const list = f.load ? await f.load() : f.frames
    for (const fr of list) {
      if (fr.linkedFrom) continue
      out.push({ file: f.id, id: fr.id, title: fr.title, page: fr.page, section: fr.section, group: fr.group, screen: fr.screen, look: fr.look, width: fr.width, notes: typeof fr.notes === 'string' ? fr.notes : undefined, component: componentOf(fr.render), origin: held.get(fr) })
    }
  }
  return { name: project.name, parents: project.parents ?? {}, files: project.files.map((f) => ({ id: f.id, name: f.name, parent: f.parent, kind: f.kind, platform: f.platform, targets: f.targets })), frames: out,
    flows: (project.flows ?? []).map((f) => ({ id: f.id, name: f.name, file: f.file, group: f.group, steps: f.steps.map((s) => ({ screen: s.screen, to: (s.hotspots ?? []).map((h) => h.to) })) })),
    entries: (project.live?.entries ?? []).map((e) => ({ id: e.id, name: e.name, start: e.start, files: e.files, pages: e.pages, scenarios: e.scenarios, platform: e.platform })),
    concepts: (project.concepts ?? []).map((c) => ({ id: c.id, pages: Object.keys(c.pages ?? {}) })) }
}
`

// files an import can name besides code, styles, JSON and markdown (Vite gives their URL): Vite's KNOWN_ASSET_TYPES,
// in any case, and tif / tiff
const ASSET = /\.(apng|bmp|png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|tiff?|mp4|webm|ogg|mp3|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|webmanifest|pdf|txt)$/i

// frame object -> { path, decl }. Modules run before the modules importing them, so the first top-level variable
// holding a frame is in the module that made it, not in the lists that gather it (screens/frames.tsx, project.ts).
const HELD = (key) => `export const held = new WeakMap()
globalThis[${JSON.stringify(key)}] = (path, vars) => {
  for (const [decl, v] of Object.entries(vars))
    if (Array.isArray(v)) for (const fr of v) if (fr && typeof fr === 'object' && typeof fr.id === 'string' && !held.has(fr)) held.set(fr, { path, decl })
}
`
// top-level variables of a module (`const enum` has no value)
const TOP = /^(?:export\s+)?(?:const|let|var)\s+(?!enum\b)([A-Za-z_$][\w$]*)/gm
/** The line added to a project module: its top-level variables, handed to the registry once the module has run. */
const holdLine = (key, path, src) => {
  const names = [...new Set([...src.matchAll(TOP)].map((m) => m[1]))]
  if (!names.length) return ''
  return `\n;globalThis[${JSON.stringify(key)}]?.(${JSON.stringify(path)}, { ${names.map((n) => `${JSON.stringify(n)}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(', ')} })\n`
}

/**
 * Vite-only syntax made harmless for Node: ?raw / ?url imports, import.meta.glob (import.meta.env is runProject's
 * define, so it is replaced in code only, never in a string). Optional hooks:
 * `asset(path)` is what an imported file (?url, an image, a font) stands for, else an empty string; `css(path)` is
 * called for each imported stylesheet and returns the JS that stands for it; `source(text, path)` rewrites a project
 * source file first. With `key`, the entry can import 'studio:held' and modules of the design folder report their
 * top-level variables to that registry (origins).
 */
const viteShims = (dir, { asset, css, source, key } = {}) => ({
  name: 'vite-shims',
  setup(build) {
    // esbuild gives real paths: origins are given under `dir` as the caller wrote it (macOS: /var is /private/var)
    const real = key ? realpathSync(dir) : dir
    const own = (p) => (!key ? null : p.startsWith(real + sep) ? join(dir, relative(real, p)) : p.startsWith(dir + sep) ? p : null)
    if (key) {
      build.onResolve({ filter: /^studio:held$/ }, () => ({ path: 'held', namespace: 'studio-held' }))
      build.onLoad({ filter: /.*/, namespace: 'studio-held' }, () => ({ contents: HELD(key), loader: 'js' }))
    }
    build.onResolve({ filter: /\?(raw|url|inline)$/ }, (a) => {
      const [p, q] = a.path.split('?')
      const base = p.startsWith('@project/') ? join(dir, p.slice(9)) : p.startsWith('@studio/') ? join(ROOT, 'src', p.slice(8)) : join(a.resolveDir, p)
      return { path: base, namespace: q === 'raw' ? 'raw' : 'url' }
    })
    build.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: readFileSync(a.path, 'utf8'), loader: 'text' }))
    const url = (a) => ({ contents: `export default ${JSON.stringify(asset?.(a.path) ?? '')}`, loader: 'js' })
    build.onLoad({ filter: /.*/, namespace: 'url' }, url)
    if (asset) build.onLoad({ filter: ASSET }, url)
    if (css) build.onLoad({ filter: /\.css$/ }, (a) => ({ contents: css(a.path) ?? '', loader: 'js' }))
    build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, (a) => {
      if (a.path.includes('node_modules')) return undefined
      const text = readFileSync(a.path, 'utf8')
      const src = source ? source(text, a.path) : text
      const path = own(a.path)
      const shim = src !== text || src.includes('import.meta.glob')
      if (!shim && !path) return undefined
      const code = src.replace(/import\.meta\.glob(?:<[^>]*>)?\(/g, '((..._a) => ({}))(')
      return {
        contents: path ? code + holdLine(key, path, src) : code,
        // own .js / .mjs files that need no shim keep esbuild's js loader
        loader: a.path.endsWith('x') ? (a.path.endsWith('.jsx') ? 'jsx' : 'tsx') : !shim && /\.[cm]?js$/.test(a.path) ? 'js' : 'ts',
        resolveDir: dirname(a.path),
      }
    })
  },
})

/**
 * Bare imports from outside the studio (a workspace's design/ folder and its packages, and the entry) resolve from the
 * studio's install first, as installDeps() in vite.config.ts does for the canvas: one React, whatever the workspace
 * installs. A package the studio does not have is looked up from the importer as usual.
 */
const studioDeps = () => ({
  name: 'studio-deps',
  setup(build) {
    const from = join(ROOT, 'index.html')
    build.onResolve({ filter: /^(@[\w-]+\/)?[a-z][\w.-]*(\/|$)/i }, async (a) => {
      if (a.importer.startsWith(ROOT + sep) || a.path.startsWith('@project') || a.path.startsWith('@studio')) return undefined
      const r = await build.resolve(a.path, { kind: a.kind, resolveDir: ROOT, importer: from })
      return r.errors.length ? undefined : { path: r.path, external: r.external, namespace: r.namespace, sideEffects: r.sideEffects, suffix: r.suffix, pluginData: r.pluginData }
    })
  },
})

/** The value of a global of Node's. Reading a localStorage that Node has no file for prints a warning, which is left out. */
function globalOf(name) {
  const { emitWarning } = process
  process.emitWarning = () => {}
  try {
    return globalThis[name]
  } finally {
    process.emitWarning = emitWarning
  }
}

/** Minimal browser globals, so modules that read them at import time load. One that works stays: a frame drawn with it keeps its hash. */
function withBrowserGlobals(fn) {
  const store = new Map()
  const shims = {
    window: globalThis,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { origin: 'http://localhost', pathname: '/', hash: '', search: '', href: 'http://localhost/' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  // Node from 25 has both storages; its localStorage is undefined unless Node is started with a file for it
  const added = Object.keys(shims).filter((k) => globalOf(k) === undefined).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)])
  for (const [k] of added) Object.defineProperty(globalThis, k, { value: shims[k], configurable: true, writable: true })
  return fn().finally(() => {
    for (const [k, was] of added) was ? Object.defineProperty(globalThis, k, was) : delete globalThis[k]
  })
}

/**
 * The design file whose code threw: the first call in `stack` that is in one. `text` is the bundle run as `tmp`, in
 * which esbuild names each module in a comment above it.
 */
function thrownIn(stack, text, tmp, dir) {
  const lines = text.split('\n')
  const real = realpathSync(dir)
  for (const m of String(stack).matchAll(new RegExp(`${basename(tmp)}:(\\d+):`, 'g'))) {
    const named = lines.slice(0, m[1]).findLast((l) => /^\s*\/\/ \S.*\.[cm]?[jt]sx?$/.test(l))
    const file = named && resolve(named.trim().slice(3))
    if (file?.startsWith(real + sep) && !file.includes(`${sep}node_modules${sep}`)) return relative(real, file).split(sep).join('/')
  }
}

/** Why running a project failed, on one line: the file of the design it is in, when known, and the error. */
export function whyFailed(e, dir) {
  // esbuild's message is "Build failed with 1 error:" and the errors after it: the first says it (its file is a real
  // path relative to the working folder; for an error of a plugin it is a file of the studio)
  const first = e?.errors?.[0]
  const file = first ? !first.pluginName && first.location && `${relative(realpathSync(dir), resolve(first.location.file)).split(sep).join('/')}:${first.location.line}` : e?.file
  return `${file ? `${file}: ` : ''}${(first?.text ?? String(e?.message ?? e)).split('\n')[0] || 'an error without a message'}`
}

// one project runs at a time: the browser globals are shared, and the first run to finish would take them from the others
let turn = Promise.resolve()

/** { name, files, frames, flows, entries, concepts } of the project in `dir` (each frame with its `origin` when known), or throws (callers fall back). */
export const loadProjectFrames = (dir) => runProject(dir, ENTRY, { origins: true })

/**
 * Bundles `entry` (TSX that imports '@project/project') with the project and returns what its default export
 * resolves to. `opts` takes viteShims' hooks, and `metafile(meta)` receives esbuild's metafile (the import graph);
 * `origins` gives the entry the 'studio:held' registry of the modules and top-level variables holding each frame.
 * An error that the design's code threw gets the `file` it is in; so does each of the errors `thrown(result)` lists.
 */
export async function runProject(dir, entry, opts) {
  // one registry per run: runs at the same time keep their own
  const key = opts?.origins ? `__studioHeld_${randomUUID()}` : undefined
  const { build } = await import(pathToFileURL(join(MODULES, 'esbuild', 'lib', 'main.js')).href).then((m) => m.default ?? m)
  const out = await build({
    stdin: { contents: entry, resolveDir: dir, loader: 'tsx' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    // bundled CommonJS (react-dom/server) may require Node's own modules
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    jsx: 'automatic',
    logLevel: 'silent',
    alias: { '@studio': join(ROOT, 'src'), '@project': dir },
    nodePaths: [MODULES],
    plugins: [viteShims(dir, { ...opts, key }), studioDeps()],
    loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.gif': 'empty', '.webp': 'empty', '.svg': 'empty', '.woff': 'empty', '.woff2': 'empty', '.json': 'json' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ DEV: false, PROD: true, MODE: 'production', BASE_URL: '/' }) },
    metafile: !!opts?.metafile,
  })
  opts?.metafile?.(out.metafile)
  const tmp = join(tmpdir(), `design-studio-frames-${process.pid}-${randomUUID()}.mjs`)
  const { text } = out.outputFiles[0]
  const locate = (e) => {
    if (e instanceof Error && Object.isExtensible(e)) e.file = thrownIn(e.stack, text, tmp, dir)
  }
  writeFileSync(tmp, text)
  try {
    const run = turn.then(() => withBrowserGlobals(async () => (await import(pathToFileURL(tmp).href)).default()))
    turn = run.catch(() => {})
    const result = await run
    opts?.thrown?.(result).forEach(locate)
    return result
  } catch (e) {
    locate(e)
    throw e
  } finally {
    if (key) delete globalThis[key]
    rmSync(tmp, { force: true })
  }
}
