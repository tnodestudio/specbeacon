// The project's frames exactly as the canvas has them (file, id, title, page, section, group, notes): project.ts is
// bundled with esbuild and run in Node, including each file's lazy load(). Frames are not rendered. Used for section
// links and the agents' index; when the project cannot run outside the browser, callers fall back to scanning the
// source (scripts/frame-spec.mjs).
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

/** Vite-only syntax made harmless for Node: ?raw / ?url imports, import.meta.glob, import.meta.env. */
const viteShims = (dir) => ({
  name: 'vite-shims',
  setup(build) {
    build.onResolve({ filter: /\?(raw|url|inline)$/ }, (a) => {
      const [p, q] = a.path.split('?')
      const base = p.startsWith('@project/') ? join(dir, p.slice(9)) : p.startsWith('@studio/') ? join(ROOT, 'src', p.slice(8)) : join(a.resolveDir, p)
      return { path: base, namespace: q === 'raw' ? 'raw' : 'url' }
    })
    build.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: readFileSync(a.path, 'utf8'), loader: 'text' }))
    build.onLoad({ filter: /.*/, namespace: 'url' }, () => ({ contents: 'export default ""', loader: 'js' }))
    build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, (a) => {
      if (a.path.includes('node_modules')) return undefined
      const src = readFileSync(a.path, 'utf8')
      if (!src.includes('import.meta.glob') && !src.includes('import.meta.env')) return undefined
      return {
        contents: src.replace(/import\.meta\.glob(?:<[^>]*>)?\(/g, '((..._a) => ({}))(').replace(/import\.meta\.env/g, '({ DEV: false, PROD: true, MODE: "production", BASE_URL: "/" })'),
        loader: a.path.endsWith('x') ? (a.path.endsWith('.jsx') ? 'jsx' : 'tsx') : 'ts',
        resolveDir: dirname(a.path),
      }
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
export async function loadProjectFrames(dir) {
  const { build } = await import(pathToFileURL(join(MODULES, 'esbuild', 'lib', 'main.js')).href).then((m) => m.default ?? m)
  const out = await build({
    stdin: { contents: ENTRY, resolveDir: dir, loader: 'tsx' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    logLevel: 'silent',
    alias: { '@studio': join(ROOT, 'src'), '@project': dir },
    nodePaths: [MODULES],
    plugins: [viteShims(dir)],
    loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.gif': 'empty', '.webp': 'empty', '.svg': 'empty', '.woff': 'empty', '.woff2': 'empty', '.json': 'json' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const tmp = join(tmpdir(), `design-studio-frames-${process.pid}-${Date.now()}.mjs`)
  writeFileSync(tmp, out.outputFiles[0].text)
  try {
    return await withBrowserGlobals(async () => (await import(pathToFileURL(tmp).href)).default())
  } finally {
    rmSync(tmp, { force: true })
  }
}
