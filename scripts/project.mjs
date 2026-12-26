// Where the design project lives, shared by the dev server, the build scripts, the MCP server and the tests.
//
// Installed once, used in many workspaces: `specbeacon <command>` run inside a PRD workspace finds that
// workspace's design/ folder and sets STUDIO_PROJECT_DIR (and STUDIO_WORKSPACE). Without it (inside this repo)
// the project is projects/$PROJECT (default: the first folder under projects/, which is git-ignored: a local project).
//
//   <project dir>/studio.json   { "title": "Acme", "prefix": "acme", "deploy": "<Cloudflare Pages project>", "icon": "assets/logo.svg" }
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

/** The studio install (this repo). */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
/** The node_modules folder holding the studio's dependencies (inside the install, or hoisted next to it). */
export const MODULES = dirname(dirname(require.resolve('react/package.json')))
/** Path of a file inside a dependency, e.g. resolveDep('vite', 'bin/vite.js') (works for packages with an "exports" map). */
export const resolveDep = (pkg, file) => join(dirname(require.resolve(`${pkg}/package.json`)), file)
/** The workspace's private cache folder (vite's pre-bundle cache, the built site). */
export const cacheDir = (dir = process.env.STUDIO_PROJECT_DIR) => (dir ? join(dirname(resolve(dir)), '.design-studio') : join(ROOT, 'node_modules/.vite'))
/**
 * The config to start Vite with: a file in the cache folder that hands on the studio's vite.config.ts. Vite writes a
 * bundle of its config into the node_modules nearest to the file it is given, and an agent's sandbox lets nothing write
 * in the install. Its loaders that write no file are no way out: `native` reads no TypeScript in node_modules, and after
 * `runner` every import() of the scripts fails, so a build passes without its frames' hashes and flows.
 * Each install has a file of its own, written once: a dev server restarts when its config is written. It comes into
 * place whole, because two commands may start at the same moment.
 */
export function viteConfig(dir) {
  const cache = cacheDir(dir)
  const text = `export { default } from ${JSON.stringify(join(ROOT, 'vite.config.ts'))}\n`
  const file = join(cache, `vite.config.${createHash('sha256').update(text).digest('hex').slice(0, 8)}.mjs`)
  // without a node_modules here Vite takes one further up, which a sandbox may refuse too
  mkdirSync(join(cache, 'node_modules'), { recursive: true })
  if (!existsSync(file)) {
    writeFileSync(`${file}.${process.pid}`, text)
    renameSync(`${file}.${process.pid}`, file)
  }
  return file
}
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})

/** Name of the local project used inside the studio repo: $PROJECT, else the first folder under projects/. */
export const activeProject = () => process.env.PROJECT || (existsSync(join(ROOT, 'projects')) ? readdirSync(join(ROOT, 'projects'), { withFileTypes: true }).find((e) => e.isDirectory())?.name : undefined) || 'main'
/** Folder of the design project: the workspace's design/ folder, else projects/<name> of this repo. */
export const projectDir = (name = activeProject()) => (process.env.STUDIO_PROJECT_DIR ? resolve(process.env.STUDIO_PROJECT_DIR) : join(ROOT, 'projects', name))
/** Root that source paths are shown relative to: the workspace, else this repo. */
export const workspaceRoot = () => (process.env.STUDIO_PROJECT_DIR ? dirname(projectDir()) : ROOT)
/** Where `vite build` writes the static site. */
export const outDir = () => (process.env.STUDIO_PROJECT_DIR ? join(workspaceRoot(), '.design-studio', 'dist') : join(ROOT, 'dist'))

/** Written by `specbeacon deploy`: { project, url } of the last deployment (next to the built site). */
export const deployStateFile = () => join(dirname(outDir()), process.env.STUDIO_PROJECT_DIR ? 'deploy.json' : 'node_modules/.design-studio-deploy.json')

/** First design/ folder (with a studio.json) in `from` or one of its parents, else null. */
export function findWorkspaceProject(from = process.cwd()) {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, 'design', 'studio.json'))) return join(d, 'design')
    if (dirname(d) === d) return null
  }
}

const words = (s) => String(s).split(/[^a-zA-Z0-9]+/).filter(Boolean)
const titleCase = (s) => words(s).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
/** "acme-app" -> "AcmeApp": the prefix of the generated Flutter classes and Swift enums (AcmeAppColors, ...). */
export const pascal = (s) => words(s).map((w) => w[0].toUpperCase() + w.slice(1)).join('')

/** Platforms developers build the design in: "react" (web, also "nextjs" and "hono"), "react-native", "flutter", "swift" (SwiftUI), "email". */
export const TARGETS = ['react', 'nextjs', 'react-native', 'flutter', 'swift', 'email', 'hono']
export const DEFAULT_TARGETS = ['react-native', 'flutter']

/** Settings of the project: display title, token-name prefix (--<prefix>-color-...), Cloudflare Pages project, project at the hosted studio, targets. */
export function projectSettings(dir = projectDir()) {
  const s = read(join(dir, 'studio.json'))
  const name = process.env.STUDIO_PROJECT_DIR ? 'design' : activeProject()
  const prefix = s.prefix || name
  const targets = Array.isArray(s.targets) && s.targets.length ? s.targets.filter((t) => TARGETS.includes(t)) : DEFAULT_TARGETS
  return { title: s.title || titleCase(name), prefix, dart: pascal(prefix), deploy: s.deploy || `${prefix}-design`, publish: s.publish, targets }
}
const ICON_TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
/**
 * The icon of the browser tab and the sidebar: studio.json "icon" (an image path relative to design/), else the
 * studio's own. `problem` says why a configured icon is not used.
 */
export function projectIcon(dir = projectDir()) {
  const { icon } = read(join(dir, 'studio.json'))
  const studio = { file: join(ROOT, 'src', 'studio', 'icon.png'), type: 'image/png' }
  if (!icon) return studio
  const file = resolve(dir, String(icon))
  const type = ICON_TYPES[extname(file).toLowerCase()]
  if (!type) return { ...studio, problem: `studio.json "icon": ${icon} is not an image (${Object.keys(ICON_TYPES).join(', ')}); using the studio's icon` }
  if (!existsSync(file) || !statSync(file).isFile()) return { ...studio, problem: `studio.json "icon": ${icon} does not exist (the path is relative to ${dir}); using the studio's icon` }
  return { file, type }
}
/** Cloudflare Pages project the build is deployed to. */
export const deployTarget = () => projectSettings().deploy

/** `targets` of a main file in project.ts's `parents` block, as a regex match (group 1: the list), or null. */
function mainTargets(src, name) {
  const at = src.search(/\bparents:\s*\{/)
  if (at < 0) return null
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return src.slice(at).match(new RegExp(`['"]?${esc}['"]?\\s*:\\s*\\{[^}]*?\\btargets:\\s*\\[([^\\]]*)\\]`))
}

/** Targets of every file entry in project.ts (objects with `kind: 'master' | 'platform'`); the project's for files without. */
export function targetsInUse(src, fallback) {
  const out = new Set()
  let plain = false
  for (const m of src.matchAll(/\bkind:\s*['"](master|platform)['"]/g)) {
    // the object literal around this kind: back to its "{", forward to its "}"
    let i = m.index
    for (let depth = 0; i > 0; i--) {
      if (src[i] === '}') depth++
      if (src[i] === '{' && depth-- === 0) break
    }
    let j = i
    for (let depth = 0; j < src.length; j++) {
      if (src[j] === '{') depth++
      if (src[j] === '}' && --depth === 0) break
    }
    const obj = src.slice(i, j)
    if (/\bid:\s*['"]concepts['"]/.test(obj)) continue // concept pages are not built by developers
    // a sub-file without targets uses its main file's (parents: { 'Mobile App': { targets: [...] } })
    const parent = obj.match(/\bparent:\s*['"]([^'"]+)['"]/)?.[1]
    const own = obj.match(/\btargets:\s*\[([^\]]*)\]/) ?? (parent && mainTargets(src, parent))
    if (own) for (const x of own[1].matchAll(/['"]([\w-]+)['"]/g)) out.add(x[1])
    else plain = true
  }
  if (plain || !out.size) for (const t of fallback) out.add(t)
  return [...out]
}

/** Targets any file of the project in `dir` uses (project.ts and studio.json). */
export function targetsInUseIn(dir) {
  const file = join(dir, 'project.ts')
  return targetsInUse(existsSync(file) ? readFileSync(file, 'utf8') : '', projectSettings(dir).targets)
}
