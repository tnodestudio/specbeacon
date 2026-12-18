// The project's frames exactly as the canvas has them (file, id, title, page, section, group, notes): project.ts is
// bundled with esbuild and run in Node, including each file's lazy load(). Frames are not rendered. Used for section
// links and the agents' index; when the project cannot run outside the browser, callers fall back to scanning the
// source (scripts/frame-spec.mjs).
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODULES, ROOT } from './project.mjs'

const ENTRY = `import project from '@project/project'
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
      out.push({ file: f.id, id: fr.id, title: fr.title, page: fr.page, section: fr.section, group: fr.group, notes: typeof fr.notes === 'string' ? fr.notes : undefined, component: componentOf(fr.render) })
    }
  }
  return { name: project.name, parents: project.parents ?? {}, files: project.files.map((f) => ({ id: f.id, name: f.name, parent: f.parent, kind: f.kind, platform: f.platform, targets: f.targets })), frames: out }
}
`

// files an import can name besides code, styles, JSON and markdown (Vite gives their URL): Vite's KNOWN_ASSET_TYPES,
// in any case, and tif / tiff
const ASSET = /\.(apng|bmp|png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|tiff?|mp4|webm|ogg|mp3|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|webmanifest|pdf|txt)$/i

/**
 * Vite-only syntax made harmless for Node: ?raw / ?url imports, import.meta.glob (import.meta.env is runProject's
 * define, so it is replaced in code only, never in a string). Optional hooks:
 * `asset(path)` is what an imported file (?url, an image, a font) stands for, else an empty string; `css(path)` is
 * called for each imported stylesheet and returns the JS that stands for it; `source(text, path)` rewrites a project
 * source file first.
 */
const viteShims = (dir, { asset, css, source } = {}) => ({
  name: 'vite-shims',
  setup(build) {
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
      if (src === text && !src.includes('import.meta.glob')) return undefined
      return {
        contents: src.replace(/import\.meta\.glob(?:<[^>]*>)?\(/g, '((..._a) => ({}))('),
        loader: a.path.endsWith('x') ? (a.path.endsWith('.jsx') ? 'jsx' : 'tsx') : 'ts',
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

/** Minimal browser globals, so modules that read them at import time load (nothing is rendered). */
function withBrowserGlobals(fn) {
  const store = new Map()
  const shims = {
    window: globalThis,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { origin: 'http://localhost', pathname: '/', hash: '', search: '', href: 'http://localhost/' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  const added = Object.keys(shims).filter((k) => !(k in globalThis))
  for (const k of added) globalThis[k] = shims[k]
  return fn().finally(() => {
    for (const k of added) delete globalThis[k]
  })
}

/** { name, files, frames } of the project in `dir`, or throws (callers fall back). */
export const loadProjectFrames = (dir) => runProject(dir, ENTRY)

/**
 * Bundles `entry` (TSX that imports '@project/project') with the project and returns what its default export
 * resolves to. `opts` takes viteShims' hooks, and `metafile(meta)` receives esbuild's metafile (the import graph).
 */
export async function runProject(dir, entry, opts) {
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
    plugins: [viteShims(dir, opts), studioDeps()],
    loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.gif': 'empty', '.webp': 'empty', '.svg': 'empty', '.woff': 'empty', '.woff2': 'empty', '.json': 'json' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ DEV: false, PROD: true, MODE: 'production', BASE_URL: '/' }) },
    metafile: !!opts?.metafile,
  })
  opts?.metafile?.(out.metafile)
  const tmp = join(tmpdir(), `design-studio-frames-${process.pid}-${Date.now()}.mjs`)
  writeFileSync(tmp, out.outputFiles[0].text)
  try {
    return await withBrowserGlobals(async () => (await import(pathToFileURL(tmp).href)).default())
  } finally {
    rmSync(tmp, { force: true })
  }
}
