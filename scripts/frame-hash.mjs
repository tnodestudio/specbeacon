// Content hashes of a project's frames, written into the build's index (spec/index.json, frames[].hash) so that a
// host can tell which frames a new build changed. A frame's hash covers what the canvas draws for it:
//   - its markup: render() prerendered in Node (react-dom/static, so lazy parts load), with every imported file
//     (images, fonts, import.meta.glob, new URL(..., import.meta.url)) standing for its bytes' hash (a stylesheet
//     imported ?url or ?inline: for its rules and the files they load, and only when its address or text gets into
//     the markup)
//   - its artboard: width, height, bare
//   - the rules of the project's stylesheets (in the order the canvas loads them) that can apply to it: those whose
//     selectors name only classes, elements and attributes that its markup or the canvas around it has (mayApply),
//     without the other selectors of the same rule, and with their @media, @supports, @layer and @import conditions;
//     the @font-face, @keyframes and @property blocks it refers to; the bytes of the files those load
//   - every rule that sets a CSS variable it uses, token files included (generated/tokens.css), followed through
//     variables that use variables
// So a change to a rule, token, image or font changes the hash of the frames that use it, and of no other frame.
// Beside it, frames[].markup says whether the content changed: it covers the markup, the artboard and the pictures that
// the frame's CSS draws, and leaves out rules, variables and fonts. A new `hash` with the same `markup` is a change in
// style only. A picture is content however it is drawn, and so is whatever cannot be told from content, such as an
// inline style or a stylesheet imported ?url or ?inline into the markup.
// Hosts keep approvals by `hash`: the same frame must give the same one in every version of this file.
// Left out: the studio's own styles, and whatever only the browser draws (effects, state set after mount).
// A frame gets neither when any part of its render() throws or does not finish in Node (10 s; once three frames have
// run out of time, a tenth of that, so a project of hanging frames still builds), when two renders differ
// (time or randomness in render), or when another frame of its file has its id; no frame gets one when the project's
// code builds a glob pattern or new URL path at run time. A host must treat no hash as changed.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { runProject, whyFailed } from './load-frames.mjs'
import { MODULES } from './project.mjs'

const entry = (limit) => `import project from '@project/project'
import { createElement } from 'react'
import { prerender } from 'react-dom/static'

// render() is called as a component, as the canvas does (Draw in src/studio/FrameBoundary.tsx), so it may use hooks
const Draw = ({ render }) => render()

const read = async (stream) => {
  let text = ''
  const decoder = new TextDecoder()
  for await (const chunk of stream) text += decoder.decode(chunk, { stream: true })
  return text
}
// the frame's HTML once everything it loads has loaded; none when any part of it throws or it is not done in time
const render = async (fr, ms) => {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  let failed = false
  let error
  try {
    const { prelude } = await prerender(createElement(Draw, { render: fr.render }), { signal: ac.signal, onError: (e) => (failed || (error = e), (failed = true)) })
    const html = await read(prelude)
    return { html: failed || ac.signal.aborted ? undefined : html, late: ac.signal.aborted, error }
  } catch (e) {
    return { late: ac.signal.aborted, error: failed ? error : e }
  } finally {
    clearTimeout(timer)
  }
}
export default async function frames() {
  const out = []
  const { error, warn } = console
  console.error = console.warn = () => {}
  // a frame that never finishes is waited for ${limit} ms; once three have been, the others get a tenth of that
  let late = 0
  try {
    for (const f of project.files) {
      const list = f.load ? await f.load() : f.frames
      for (const fr of list) {
        if (fr.linkedFrom) continue
        const ms = late < 3 ? ${limit} : ${Math.ceil(limit / 10)}
        const a = await render(fr, ms)
        const b = a.html === undefined ? a : await render(fr, ms)
        if (a.late || b.late) late++
        out.push({ file: f.id, id: fr.id, width: fr.width, height: fr.height, bare: fr.bare, markup: a.html === b.html ? a.html : undefined, failed: a.html === undefined || b.html === undefined, late: a.late || b.late, error: a.error ?? b.error })
      }
    }
  } finally {
    Object.assign(console, { error, warn })
  }
  return out
}
`

// the studio draws each frame inside these (src/App.tsx, src/studio/Canvas.tsx), so rules may name them as ancestors
const CANVAS = ['studio', 'canvas', 'world', 'frame', 'frame-body']
const CANVAS_TAGS = ['html', 'body', 'div']

// blocks whose url()s are fonts or stylesheets (a statement is an @import of a remote sheet), not pictures
const NO_PICTURE = new Set(['font-face', 'statement'])
// a url() that names no file of the project: a data: or remote picture stands for its text
const OUTSIDE_URL = /url\(\s*(?:"(?:data:|https?:|\/\/)(?:\\.|[^"\\])*"|'(?:data:|https?:|\/\/)(?:\\.|[^'\\])*'|(?:data:|https?:|\/\/)[^)]*)/gi

const sha = (data) => createHash('sha256').update(data).digest('hex')
const squash = (s) => s.replace(/\s+/g, ' ').trim()

/**
 * Map of `<file>/<id>` to the frame's { hash, markup } (16 hex digits each). Throws when the project cannot run in Node, or uses an
 * import Node cannot follow (a computed glob or new URL: `unfollowed` tells that error). `timeout`: ms a frame's render
 * may take. `failed` is called with each frame whose render threw or did not finish, and why.
 */
export async function frameHashes(dir, { timeout = 10000, failed } = {}) {
  if (!(Number.isFinite(timeout) && timeout > 0)) throw new TypeError(`frame hashes: timeout must be a positive number of ms, not ${timeout}`)
  // esbuild gives real paths, so the folder must be one too (the macOS temp folder is reached through a symlink)
  dir = realpathSync(dir)
  const fileHash = new Map()
  const bytes = (p) => {
    if (!fileHash.has(p)) fileHash.set(p, existsSync(p) ? sha(readFileSync(p)) : 'missing')
    return fileHash.get(p)
  }
  // a stylesheet as Vite gives it as a file (?inline, ?url) has its @imports inlined and its url()s pointing at
  // hashed files: it stands for its rules and the bytes of the files they load
  const sheet = (p) => sha(JSON.stringify(parseSheets([p], dir).flatMap((b) => [b, ...(b.sets ?? [])]).map((b) => [b.text, b.files.map((f) => [fileKey(f, dir), bytes(f)])])))
  const asset = (p) => `asset:${/\.css$/i.test(p) ? sheet(p) : bytes(p)}`
  let graph
  const frames = await runProject(dir, entry(timeout), {
    asset,
    css: (p) => (/\.module\.css$/.test(p) ? cssModule(p) : ''),
    source: (text, p) => rewriteSource(text, p, dir, asset),
    metafile: (m) => (graph = m),
    thrown: (all) => all.map((f) => f.error),
  })
  // the studio loads the token file first; then the project's stylesheets in the order its modules import them
  const tokens = join(dir, 'generated', 'tokens.css')
  const blocks = parseSheets([...(existsSync(tokens) ? [tokens] : []), ...stylesheetsInOrder(graph)], dir)
  // each declaration of a CSS variable, with the selector and conditions it is set under
  const sets = blocks.flatMap((b) => b.sets ?? [])

  const seen = new Map()
  for (const f of frames) seen.set(`${f.file}/${f.id}`, (seen.get(`${f.file}/${f.id}`) ?? 0) + 1)
  const shared = [...seen].filter(([, n]) => n > 1).map(([k]) => k)
  if (shared.length) console.warn(`frame hashes: more than one frame has the id ${shared.join(', ')}: they get no hash`)

  const out = new Map()
  for (const f of frames) {
    const key = `${f.file}/${f.id}`
    if (f.failed) failed?.(key, f.late ? 'it did not finish in time' : whyFailed(f.error, dir))
    if (f.markup === undefined || seen.get(key) > 1) continue
    const has = namesIn(f.markup, f.bare)
    const rules = blocks.flatMap((b) => {
      const on = b.kind === 'rule' ? b.selectors.filter((s) => mayApply(s.need, has)) : []
      return on.length ? [{ text: b.textFor(on.map((s) => s.text)), files: b.files }] : []
    })
    // variables and the @font-face / @keyframes / @property blocks named so far, until nothing new turns up
    let refs = []
    let vars = []
    for (let n = -1; n !== refs.length + vars.length; ) {
      n = refs.length + vars.length
      const text = [f.markup, ...rules.map((b) => b.text), ...refs.map((b) => b.text)].join('\n')
      const names = usedVars(text, sets)
      vars = sets.filter((d) => names.has(d.name))
      const used = (text + vars.map((d) => d.text).join('\n')).toLowerCase()
      refs = blocks.filter((b) => b.refersTo?.(used))
    }
    const files = [...new Set([...rules, ...refs, ...vars].flatMap((b) => b.files))].map((p) => [fileKey(p, dir), bytes(p)]).sort()
    const input = { markup: f.markup, artboard: [f.width ?? null, f.height ?? null, !!f.bare], rules: rules.map((b) => b.text), refs: refs.map((b) => b.text), vars: vars.map((d) => d.text), files }
    const pictures = [...rules, ...refs, ...vars].filter((b) => !NO_PICTURE.has(b.kind)).flatMap((b) => [...b.files.map(bytes), ...(b.text.match(OUTSIDE_URL) ?? [])])
    const content = { markup: input.markup, artboard: input.artboard, pictures }
    out.set(key, { hash: sha(JSON.stringify(input)).slice(0, 16), markup: sha(JSON.stringify(content)).slice(0, 16) })
  }
  return out
}

/** The error for a file that the code names at run time: nothing failed, but what the frames show cannot be known. */
const cannotFollow = (message) => Object.assign(new Error(message), { unfollowed: true })
/** Whether `frameHashes` threw because of such names alone (esbuild wraps what a source file's rewriting threw). */
export const unfollowed = (e) => !!e?.errors?.length && e.errors.every((x) => x.detail?.unfollowed)

/** A file's name in the hash: from the project folder, or from node_modules (wherever that is installed). */
function fileKey(p, dir) {
  const posix = p.split(sep).join('/')
  const at = posix.lastIndexOf('/node_modules/')
  return at >= 0 ? posix.slice(at + 1) : relative(dir, p).split(sep).join('/')
}

const RESERVED = new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '))

/** A CSS Module stands for its class names as written, so its rules match the markup like any other sheet's. */
function cssModule(p) {
  const names = [...new Set([...stripComments(readFileSync(p, 'utf8')).matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]))]
  const named = names.filter((n) => /^[A-Za-z_]\w*$/.test(n) && !RESERVED.has(n))
  return [...named.map((n) => `export const ${n} = ${JSON.stringify(n)}`), 'export default new Proxy({}, { get: (_, k) => (typeof k === "string" ? k : undefined) })'].join('\n')
}

/** Names of the variables `text` uses, followed through the values `sets` gives them. */
function usedVars(text, sets) {
  const found = new Set()
  const queue = [...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])
  while (queue.length) {
    const name = queue.pop()
    if (found.has(name)) continue
    found.add(name)
    for (const d of sets) if (d.name === name) for (const m of d.value.matchAll(/var\(\s*(--[\w-]+)/g)) queue.push(m[1])
  }
  return found
}

/** Project stylesheets in the order the canvas loads them: depth first through the import graph. */
function stylesheetsInOrder(meta) {
  const out = []
  const seen = new Set()
  const visit = (key) => {
    if (seen.has(key)) return
    seen.add(key)
    if (/\.css$/.test(key) && !key.includes(':')) out.push(resolve(key))
    for (const i of meta.inputs[key]?.imports ?? []) visit(i.path)
  }
  visit('<stdin>')
  return out
}

/**
 * A source file with what Node cannot give rewritten to stand for file contents: import.meta.glob (the template's
 * asset() helper uses one), new URL('<file>', import.meta.url), and import.meta.url itself (no temp paths). A glob or
 * new URL that cannot be followed throws: the frames using it would be hashed without the files they show.
 */
function rewriteSource(text, file, dir, asset) {
  const here = dirname(file)
  const where = relative(dir, file).split(sep).join('/')
  // like Vite (whose root is the studio): a path from this file, ./ or not, quoted or in backticks without ${ }, that
  // names a file stands for its bytes, with its ?query or #hash kept; a remote or data: URL, a /path, a folder or a
  // missing file is left for the browser
  let out = replaceInCode(text, /new URL\(\s*(?:(['"])([^'"]+)\1|`([^`]+)`)\s*,\s*import\.meta\.url\s*\)/g, (call, q, quoted, ticked) => {
    const p = quoted ?? ticked
    if (p.includes('${')) return call
    const [, path, postfix] = p.match(/^([^?#]*)(.*)$/)
    const target = join(here, path)
    return /^([a-z][a-z0-9+.-]*:|\/)/i.test(p) || !isFile(target) ? call : `new URL(${JSON.stringify(asset(target) + postfix)})`
  })
  const code = codeOnly(out)
  for (const m of code.matchAll(/\bnew URL\(/g)) {
    const args = callArgs(out, m.index + m[0].length)
    // a string (backticks without ${ } too) names a remote file, the folder ('.') or nothing in the project; only a
    // computed path is unknown
    if (args.includes('import.meta.url') && !/^\s*(?:import\.meta\.url|(?:(['"])[^'"]*\1|`(?:[^`$]|\$(?!\{))*`)\s*,\s*import\.meta\.url)\s*$/.test(args))
      throw cannotFollow(`${where}: new URL(${squash(args).slice(0, 80)}) names its file at run time, so the frames using it cannot be hashed`)
  }
  out = replaceGlobs(out, file, asset, where)
  return replaceInCode(out, /import\.meta\.url/g, () => JSON.stringify(`file:///@project/${where}`))
}

/** `text` with each match of `re` (global) that starts in code, not in a string or comment, replaced by `fn(match, ...groups)`. */
function replaceInCode(text, re, fn) {
  const code = codeOnly(text)
  return text.replace(re, (...m) => {
    const at = m[m.length - 2]
    return code[at] === text[at] ? fn(...m) : m[0]
  })
}

/** import.meta.glob calls become the object Vite gives (code files imported, assets standing for their bytes). */
function replaceGlobs(text, file, asset, where) {
  let out = ''
  let at = 0
  const imports = []
  for (const m of codeOnly(text).matchAll(/import\.meta\.glob(?:<[^>]*>)?\(/g)) {
    const args = callArgs(text, m.index + m[0].length)
    const end = m.index + m[0].length + args.length + 1
    const value = globValue(args, file, asset, imports)
    if (value === null) throw cannotFollow(`${where}: import.meta.glob(${squash(args).slice(0, 80)}) cannot be followed outside Vite (relative string patterns can), so the frames using it cannot be hashed`)
    out += text.slice(at, m.index) + value
    at = end
  }
  return imports.length ? `${imports.join('\n')}\n${out}${text.slice(at)}` : out + text.slice(at)
}

/**
 * `text` with its comments and string literals blanked out (same length), so calls are found only in code. The ${ }
 * parts of a template literal are code. A quote that does not close on its line is taken as text (JSX text such as
 * "don't"), not as the start of a string.
 */
function codeOnly(text) {
  let out = ''
  // for each template literal ${ } we are in, the depth of the braces opened inside it: the } at depth 0 closes it
  const open = []
  for (let i = 0; i < text.length; ) {
    const c = text[i]
    let end = -1
    if (c === '/' && text[i + 1] === '/') end = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i)
    else if (c === '/' && text[i + 1] === '*') end = text.indexOf('*/', i + 2) < 0 ? text.length : text.indexOf('*/', i + 2) + 2
    else if (c === '`' || (c === '}' && open.at(-1) === 0)) {
      if (c === '}') open.pop()
      end = templateText(text, i + 1)
      if (text[end - 1] === '{' && text[end - 2] === '$') open.push(0)
    } else if (c === "'" || c === '"') {
      end = Math.min(stringEnd(text, i) + 1, text.length)
      if (text.slice(i, end).includes('\n')) end = -1
    } else if (open.length && (c === '{' || c === '}')) open[open.length - 1] += c === '{' ? 1 : -1
    if (end < 0) {
      out += c
      i++
    } else {
      out += text.slice(i, end).replace(/[^\n]/g, ' ')
      i = end
    }
  }
  return out
}

/** End of the template literal text that starts at `i`: just past its closing backtick, or past the `${` that ends it. */
function templateText(text, i) {
  for (let j = i; j < text.length; j++) {
    if (text[j] === '\\') j++
    else if (text[j] === '`') return j + 1
    else if (text[j] === '$' && text[j + 1] === '{') return j + 2
  }
  return text.length
}

/** The arguments of a call whose `(` ends just before `from`: the text up to its matching `)`. */
function callArgs(text, from) {
  let depth = 1
  let end = from
  for (; end < text.length && depth; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0
  return text.slice(from, depth ? end : end - 1)
}

/**
 * The object one glob call gives, or null when its patterns are not relative string literals (a negative one may also
 * start with **, as Vite allows).
 */
function globValue(args, file, asset, imports) {
  const here = dirname(file)
  const first = args.match(/^\s*(\[[^\]]*\]|(['"])[^'"]*\2)/)?.[1]
  if (!first) return null
  const patterns = [...first.matchAll(/(['"])([^'"]*)\1/g)].map((x) => x[2])
  if (!patterns.length || patterns.some((p) => !/^(!?\.{1,2}\/|!\*\*)/.test(p) || /[[\]()]/.test(p))) return null
  const opts = args.slice(args.indexOf(first) + first.length)
  const eager = /\beager\s*:\s*true/.test(opts)
  // `as: 'url'` (older Vite) gives the value itself; `query: '?url'` gives a module unless `import: 'default'`
  const as = opts.match(/\bas\s*:\s*(['"])(\w+)\1/)?.[2]
  const query = opts.match(/\bquery\s*:\s*(['"])\??(\w+)\1/)?.[2] ?? as
  const named = opts.match(/\bimport\s*:\s*(['"])(\w+)\1/)?.[2]
  if (query && !['url', 'raw', 'inline'].includes(query)) return null
  const keep = patterns.filter((p) => !p.startsWith('!')).map(globRegex)
  const drop = patterns.filter((p) => p.startsWith('!')).map((p) => globRegex(p.slice(1)))
  const roots = [...new Set(patterns.filter((p) => !p.startsWith('!')).map((p) => p.split('/').slice(0, p.split('/').findIndex((s) => /[*?{[]/.test(s))).join('/')))]
  const files = roots.flatMap((r) => listFiles(join(here, r))).map((f) => relative(here, f).split(sep).join('/')).map((f) => (f.startsWith('.') ? f : `./${f}`))
  // like Vite, * does not match dotfiles (assets/.gitkeep), and a file's glob leaves the file itself out
  const matched = [...new Set(files)].filter((f) => join(here, f) !== file && !/(^|\/)\.[^./]/.test(f.replace(/^(\.\.?\/)+/, '')) && keep.some((r) => r.test(f)) && !drop.some((r) => r.test(f))).sort()
  const entries = matched.map((f) => {
    if (!query) {
      // a module, imported as Vite would (an asset's module gives its URL, which here stands for its bytes)
      const pick = named ? `[${JSON.stringify(named)}]` : ''
      if (!eager) return `${JSON.stringify(f)}: () => import(${JSON.stringify(f)})${named ? `.then((m) => m${pick})` : ''}`
      const id = `__glob_${imports.length}`
      imports.push(`import * as ${id} from ${JSON.stringify(f)}`)
      return `${JSON.stringify(f)}: ${id}${pick}`
    }
    const v = JSON.stringify(query === 'raw' ? readFileSync(join(here, f), 'utf8') : asset(join(here, f)))
    const mod = as || named === 'default' ? v : `{ default: ${v} }`
    return `${JSON.stringify(f)}: ${eager ? mod : `() => Promise.resolve(${mod})`}`
  })
  return `({ ${entries.join(', ')} })`
}

const isFile = (p) => existsSync(p) && statSync(p).isFile()

// like Vite, globs do not look in node_modules
const listFiles = (d) => (existsSync(d) && statSync(d).isDirectory() ? readdirSync(d).flatMap((f) => (f === 'node_modules' ? [] : statSync(join(d, f)).isDirectory() ? listFiles(join(d, f)) : [join(d, f)])) : [])

function globRegex(pattern) {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*') {
      re += pattern[i + 2] === '/' ? '(?:[^/]+/)*' : '.*'
      i += pattern[i + 2] === '/' ? 2 : 1
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '{') re += '(?:'
    else if (c === '}') re += ')'
    else if (c === ',') re += '|'
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

/**
 * The blocks of the stylesheets, their @imports followed: style rules (with what their selectors need, and
 * the variables they set apart), @font-face, @keyframes, @property and other at-rule blocks (with the name they are
 * referred to by), and statements such as @layer orders. Each block's text carries the conditions around it.
 */
function parseSheets(files, dir) {
  const out = []
  const read = new Set()
  const sheet = (file, context) => {
    if (read.has(file)) return
    read.add(file)
    walk(stripComments(readFileSync(file, 'utf8')), context, file)
  }
  const urls = (body, file) =>
    [...body.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)]
      .map((m) => m[2])
      .filter((u) => !/^(data:|https?:|#)/.test(u))
      .map((u) => (u.startsWith('/') ? join(dir, u) : join(dirname(file), u.split(/[?#]/)[0])))
  const walk = (css, context, file) => {
    for (const { prelude, body } of topLevel(css)) {
      const at = prelude.match(/^@([\w-]+)\s*([\s\S]*)$/)
      if (body === undefined) {
        if (at?.[1] === 'import') {
          const imp = at[2].match(/^(?:url\(\s*)?(['"]?)([^'")\s]+)\1\s*\)?\s*([\s\S]*)$/)
          if (!imp) continue
          if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(imp[2])) out.push({ kind: 'statement', text: squash([...context, prelude].join(' ')), files: [], refersTo: () => true })
          else sheet(importPath(imp[2], file, dir), imp[3] ? [...context, `@import ${squash(imp[3])}`] : context)
        } else if (at && at[1] !== 'charset') out.push({ kind: 'statement', text: squash([...context, prelude].join(' ')), files: [], refersTo: () => true })
        continue
      }
      if (at && /^(media|supports|container|layer|scope|document)$/.test(at[1])) {
        walk(body, [...context, squash(prelude)], file)
      } else if (at) {
        const name = (at[1] === 'font-face' ? body.match(/font-family\s*:\s*(['"]?)([^;'"]+)\1/)?.[2] : at[2])?.trim().toLowerCase()
        out.push({ kind: at[1], text: squash([...context, `${prelude} { ${body} }`].join(' ')), files: urls(body, file), refersTo: (used) => !name || used.includes(name) })
      } else {
        const set = [...body.matchAll(/(?:^|[;{])\s*(--[\w-]+)\s*:\s*([^;}]*)/g)]
        const decls = body
          .replace(/(^|[;{])\s*--[\w-]+\s*:[^;}]*/g, '$1')
          .replace(/;(\s*;)+/g, ';')
          .replace(/^[\s;]+|[\s;]+$/g, '')
        const where = [...context, prelude]
        const textFor = (selectors) => squash([...context, selectors.join(', '), `{ ${decls} }`].join(' '))
        out.push({
          // a rule that only sets variables draws nothing itself: it counts for the frames that use them
          kind: decls ? 'rule' : 'vars',
          selectors: splitTop(prelude, ',').map((s) => ({ text: squash(s), need: needsOf(s) })),
          textFor,
          text: squash([...where, `{ ${decls} }`].join(' ')),
          files: urls(decls, file),
          sets: set.map((m) => ({ name: m[1], value: m[2], text: squash([...where, `{ ${m[1]}: ${m[2]} }`].join(' ')), files: urls(m[2], file) })),
        })
      }
    }
  }
  for (const f of files) sheet(f, [])
  return out
}

/**
 * The file an @import names, found as Vite's CSS resolver finds it: from the project's root, next to the sheet (a bare
 * name too), or a package's stylesheet (packageSheet). Throws when there is none, or it is not a stylesheet.
 */
function importPath(spec, file, dir) {
  const fail = (why = 'names no file') => {
    throw new Error(`${relative(dir, file)}: @import "${spec}" ${why}`)
  }
  if (spec.startsWith('/')) return existsSync(join(dir, spec)) ? join(dir, spec) : fail()
  if (isFile(join(dirname(file), spec))) return join(dirname(file), spec)
  if (/^\.{1,2}\//.test(spec)) fail()
  const p = packageSheet(spec, dirname(file)) ?? fail()
  return /\.css$/i.test(p) ? p : fail(`names ${fileKey(p, dir)}, which is not a stylesheet`)
}

// the conditions Vite's CSS resolver matches a package's exports with in a build (resolve.exports adds default)
const STYLE_CONDITIONS = ['style', 'production', 'import', 'default']

/**
 * The file a package import in CSS names, as Vite finds it: the package's exports under STYLE_CONDITIONS, else (no
 * exports) its style field, then its main, or the file under the package. The package is looked for from `from` up,
 * then in the studio's node_modules (where a workspace's design/ folder gets its packages).
 */
function packageSheet(spec, from) {
  const [, name, sub] = spec.match(/^((?:@[^/]+\/)?[^/]+)(.*)$/) ?? []
  if (!name) return undefined
  let at
  for (let d = from; !at; d = dirname(d)) {
    if (existsSync(join(d, 'node_modules', name, 'package.json'))) at = join(d, 'node_modules', name)
    else if (dirname(d) === d) break
  }
  at ??= existsSync(join(MODULES, name, 'package.json')) ? join(MODULES, name) : undefined
  if (!at) return undefined
  const pkg = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'))
  const entry = pkg.exports ? exportsTarget(pkg.exports, `.${sub}`, STYLE_CONDITIONS) : sub ? `.${sub}` : typeof pkg.style === 'string' ? pkg.style : (pkg.main ?? 'index.js')
  if (entry === undefined) return undefined
  // like Vite, a file named without its .css is found
  const p = join(at, entry)
  return !isFile(p) && isFile(`${p}.css`) ? `${p}.css` : p
}

/** The target a package's `exports` gives `key` ('.' or './sub') under `conditions`, matched as resolve.exports (Vite's) does. */
function exportsTarget(exports, key, conditions) {
  const map = typeof exports === 'string' || Array.isArray(exports) || !Object.keys(exports)[0]?.startsWith('.') ? { '.': exports } : exports
  let found = map[key] === undefined ? undefined : key
  let rest
  // else the longest key that ends in / and starts the key, or has a * the key fills in
  if (found === undefined)
    for (const k of Object.keys(map)) {
      if (found !== undefined && k.length < found.length) continue
      const star = k.indexOf('*', 1)
      const m = k.endsWith('/') && key.startsWith(k) ? [k, key.slice(k.length)] : star > 0 ? key.match(new RegExp(`^${escapeRegex(k.slice(0, star))}(.*)${escapeRegex(k.slice(star + 1))}$`)) : null
      if (m?.[1]) [found, rest] = [k, m[1]]
    }
  if (found === undefined) return undefined
  // a string; the first of an array that gives one; or the value of the object's first condition that is matched
  const pick = (t) => (typeof t === 'string' ? t : Array.isArray(t) ? t.map(pick).find(Boolean) : t && typeof t === 'object' ? pick(t[Object.keys(t).find((c) => conditions.includes(c))]) : undefined)
  const target = pick(map[found])
  return target === undefined || rest === undefined ? target : target.includes('*') ? target.replaceAll('*', rest) : target.endsWith('/') ? target + rest : target
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The classes, element names and attributes in a frame's markup, and those of the canvas around it. A word too many does no harm. */
function namesIn(markup, bare) {
  const text = (s) => s.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" })[e])
  return {
    classes: new Set([...CANVAS, ...(bare ? ['is-bare'] : []), ...[...markup.matchAll(/\sclass=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].flatMap((m) => text(m[1] ?? m[2] ?? m[3]).split(/\s+/))]),
    tags: new Set([...CANVAS_TAGS, ...[...markup.matchAll(/<([a-z][^\s/>]*)/gi)].map((m) => m[1].toLowerCase())]),
    attrs: new Set(
      [...markup.matchAll(/\s([^\s=/"'<>]+)(?=\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))|[\s/>])/g)].flatMap(([, name, a, b, c]) => [name, `${name}=${text(a ?? b ?? c ?? '')}`].map((s) => s.toLowerCase())),
    ),
  }
}

// the elements that have these parts
const PART_OF = { 'file-selector-button': ['input[type=file]'], placeholder: ['input', 'textarea'], 'details-content': ['details'], 'details-marker': ['summary'] }

/**
 * What a selector needs to apply: `classes`, `tags` and `attrs` (`name` or `name=value`) that are all there, and one
 * of each list in `any` (the arguments of :is(), :where() and :has(), the elements that have a ::part). Left out, so
 * the rule counts: ids, the arguments of :not() and the like, and the attributes that the page may have set on what is
 * around the frame, such as a theme on <html>: those of any element but the last, and all of them in a selector that
 * names nothing of the frame's own.
 */
function needsOf(selector) {
  selector = selector.trim()
  const need = { classes: [], tags: [], attrs: [], any: [] }
  const loosen = (n) => {
    n.attrs = []
    n.any.flat().forEach(loosen)
  }
  const name = /(?:\\[0-9a-f]{1,6}\s?|\\.|[\w-]|[^\x00-\x7f])+/iy
  const nameAt = (i) => {
    name.lastIndex = i
    return name.exec(selector)?.[0] ?? ''
  }
  const plain = (s) => s.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex, ch) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ch))
  for (let i = 0; i < selector.length; ) {
    const ch = selector[i]
    if (ch === '[') {
      const end = closing(selector, i)
      const [, attr, a, b, c] = selector.slice(i + 1, end).match(/^\s*(?:[^\s|=]*\|(?!=))?([^\s~|^$*=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/) ?? []
      const value = a ?? b ?? c
      // a value with an escape in it is left out, so the attribute is enough
      if (attr) need.attrs.push((value === undefined || value.includes('\\') ? plain(attr) : `${plain(attr)}=${value}`).toLowerCase())
      i = end + 1
    } else if (ch === ':') {
      const start = i + (selector[i + 1] === ':' ? 2 : 1)
      const of = nameAt(start).toLowerCase()
      i = start + of.length
      if (selector[i] === '(') {
        const end = closing(selector, i)
        if (/^(is|where|has|matches|-webkit-any|-moz-any)$/.test(of)) need.any.push(splitTop(selector.slice(i + 1, end), ',').map(needsOf))
        i = end + 1
      }
      const tags = PART_OF[of.replace(/^-(webkit|moz)-/, '')]
      if (tags) need.any.push(tags.map(needsOf))
    } else if (/[\s>+~]/.test(ch)) {
      loosen(need)
      i++
    } else {
      const named = nameAt(/[.#]/.test(ch) ? i + 1 : i)
      i += named.length + (named && !/[.#]/.test(ch) ? 0 : 1)
      if (!named || ch === '#' || (selector[i] === '|' && ch !== '.')) continue // `svg|a` names a namespace first
      if (ch === '.') need.classes.push(plain(named))
      else need.tags.push(plain(named).toLowerCase())
    }
  }
  if (need.classes.every((c) => CANVAS.includes(c)) && need.tags.every((t) => CANVAS_TAGS.includes(t))) need.attrs = []
  return need
}

/** Whether a rule whose selector needs this can apply to a frame that has those names. */
const mayApply = (need, has) =>
  need.classes.every((c) => has.classes.has(c)) && need.tags.every((t) => has.tags.has(t)) && need.attrs.every((a) => has.attrs.has(a)) && need.any.every((list) => list.some((n) => mayApply(n, has)))

/** Index of the bracket that closes the one at `i` (strings and escapes skipped). */
function closing(s, i) {
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') j++
    else if (s[j] === '"' || s[j] === "'") j = stringEnd(s, j)
    else if ('(['.includes(s[j])) depth++
    else if (')]'.includes(s[j]) && --depth === 0) return j
  }
  return s.length
}

/** CSS without comments (strings kept whole). */
function stripComments(css) {
  let out = ''
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '"' || ch === "'") {
      const end = stringEnd(css, i)
      out += css.slice(i, end + 1)
      i = end
    } else if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 1
      out += ' '
    } else out += ch
  }
  return out
}

/** Index of the quote that ends the string opening at `i` (backslash escapes skipped). */
function stringEnd(css, i) {
  for (let j = i + 1; j < css.length; j++) {
    if (css[j] === '\\') j++
    else if (css[j] === css[i]) return j
  }
  return css.length
}

/** Top-level `prelude { body }` blocks and `statement;`s of CSS (body undefined for a statement). */
function* topLevel(css) {
  let start = 0
  let depth = 0
  let open = -1
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '"' || ch === "'") i = stringEnd(css, i)
    else if (ch === '{') {
      if (depth++ === 0) open = i
    } else if (ch === '}') {
      if (--depth === 0) {
        yield { prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i) }
        start = i + 1
      }
    } else if (ch === ';' && depth === 0) {
      yield { prelude: css.slice(start, i).trim() }
      start = i + 1
    }
  }
}

/** `s` split at each `sep` outside brackets and parentheses. */
function splitTop(s, sep) {
  const parts = []
  let depth = 0
  let last = 0
  for (let i = 0; i < s.length; i++) {
    if ('([{'.includes(s[i])) depth++
    else if (')]}'.includes(s[i])) depth--
    else if (s[i] === sep && depth === 0) {
      parts.push(s.slice(last, i).trim())
      last = i + 1
    }
  }
  parts.push(s.slice(last).trim())
  return parts
}
