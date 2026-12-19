// Which frames an edit touched, for the dev server's activity stream (vite.config.ts, liveActivity()).
//
// Works on the source text, a declaration at a time: an edit of a file changes the top-level declarations whose text
// changed (a comment above one belongs to it). A changed declaration reaches every declaration that names it, in the
// same file and, through imports, in the files that import it. A frame is touched when its entry in a frame list (the
// `{ id: '...', ... }` object, or the line of a helper call) names a touched declaration or import, or the entry itself
// changed. Nothing is rendered: an edit that changes a declaration's text without changing what it draws still counts.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const CODE = /\.(tsx?|jsx?|mjs)$/
const SKIP = new Set(['node_modules', 'generated', '.git'])
const EXTS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '/index.tsx', '/index.ts', '/index.js']
/** Every name of a module (a new or deleted file, a stylesheet, a top-level statement that is no declaration). */
export const ALL = '*'

const START = /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/
const COMMENT = /^(\/\/|\/\*)/
const WORD = /[A-Za-z_$][\w$]*/g
const ID = (id) => new RegExp(`\\bid:\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`)

const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => (SKIP.has(f) ? [] : statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)])) : [])
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null)

/**
 * Top-level declarations of a module: name -> text (with the comment above it), the names it exports (exported name ->
 * local name), and the rest of the top level (imports, export lists, other statements) as `prelude`.
 */
export function declarations(src) {
  const decls = new Map()
  const exports = new Map()
  let prelude = ''
  let cur = null // the declaration being read, or null for the prelude
  let pending = '' // comment lines at the top level, given to the declaration after them
  let inComment = false
  let inTemplate = false // inside a multi-line template literal: its lines at column 0 are not statements
  for (const line of src.split('\n')) {
    const top = !inTemplate && line && !/^\s/.test(line)
    inTemplate = (inTemplate ? 1 : 0) + (line.match(/(?<!\\)`/g)?.length ?? 0) % 2 === 1
    if (inComment || (top && COMMENT.test(line))) {
      pending += line + '\n'
      inComment = (inComment || line.startsWith('/*')) && !line.includes('*/')
      continue
    }
    const m = top ? line.match(START) : null
    if (m) {
      cur = m[1]
      decls.set(cur, pending + line + '\n')
      pending = ''
      if (/^export\s+default\b/.test(line)) exports.set('default', cur)
      else if (line.startsWith('export')) exports.set(cur, cur)
      continue
    }
    if (top && !/^[}\])>]/.test(line)) {
      // another statement at the top level: an anonymous default export is a declaration of its own
      if (/^export\s+default\b/.test(line) && !/^export\s+default\s+[A-Za-z_$][\w$]*\s*;?\s*$/.test(line)) {
        cur = 'default'
        decls.set(cur, pending + line + '\n')
        exports.set('default', 'default')
        pending = ''
        continue
      }
      cur = null
      const alias = line.match(/^export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/)
      if (alias) exports.set('default', alias[1])
    }
    if (pending) {
      prelude += pending
      pending = ''
    }
    if (cur === null) prelude += line + '\n'
    else decls.set(cur, decls.get(cur) + line + '\n')
  }
  prelude += pending
  // export lists: export { a, b as c } (re-exports with "from" are bindings, see bindings())
  for (const m of prelude.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/gm))
    for (const part of m[1].split(',')) {
      const [local, as] = part.replace(/^\s*type\s+/, '').trim().split(/\s+as\s+/)
      if (local) exports.set(as ?? local, local)
    }
  return { decls, exports, prelude }
}

/** What a module takes from others: { from (absolute path, or null for a package), imported ('default', a name or ALL), local (or null), reexport }. */
export function bindings(src, file, dir) {
  const out = []
  const at = (spec) => {
    const s = spec.replace(/\?.*$/, '')
    const base = s.startsWith('.') ? resolve(dirname(file), s) : s.startsWith('@project/') ? join(dir, s.slice(9)) : null
    if (!base) return null
    return EXTS.map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile()) ?? base
  }
  for (const m of src.matchAll(/^import\s+(?!type\s)([\w$]+\s*,?\s*)?(\*\s+as\s+[\w$]+|\{[^}]*\})?\s*from\s*["']([^"']+)["']/gm)) {
    const from = at(m[3])
    const def = m[1]?.replace(/[\s,]/g, '')
    if (def) out.push({ from, imported: 'default', local: def })
    const rest = m[2]?.trim()
    if (rest?.startsWith('*')) out.push({ from, imported: ALL, local: rest.split(/\s+as\s+/)[1] })
    else if (rest)
      for (const part of rest.slice(1, -1).split(',')) {
        if (/^\s*type\s/.test(part)) continue
        const [name, as] = part.trim().split(/\s+as\s+/)
        if (name) out.push({ from, imported: name, local: as ?? name })
      }
  }
  // side effects only (stylesheets): the whole importing module depends on it
  for (const m of src.matchAll(/^import\s+["']([^"']+)["']/gm)) out.push({ from: at(m[1]), imported: ALL, local: null })
  for (const m of src.matchAll(/^export\s+\*\s+(?:as\s+([\w$]+)\s+)?from\s*["']([^"']+)["']/gm)) out.push({ from: at(m[2]), imported: ALL, local: m[1] ?? null, reexport: m[1] ?? ALL })
  for (const m of src.matchAll(/^export\s+(?!type\s)\{([^}]*)\}\s*from\s*["']([^"']+)["']/gm))
    for (const part of m[1].split(',')) {
      if (/^\s*type\s/.test(part)) continue
      const [name, as] = part.trim().split(/\s+as\s+/)
      if (name) out.push({ from: at(m[2]), imported: name, local: null, reexport: as ?? name })
    }
  return out
}

/** The prelude without imports, export lists and comments: what else runs at the top level. */
const statements = (prelude) =>
  prelude
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^import\s[^'"]*?["'][^"']+["'];?/gm, '')
    .replace(/^export\s+(?:type\s+)?(?:\*|\{[^}]*\})[^'"\n]*?(?:from\s*["'][^"']+["'])?;?/gm, '')
    .replace(/^export\s+default\s+[\w$]+\s*;?\s*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
/** Names a piece of code uses: its identifiers, leaving out the words inside quoted strings ('Home' as a page name). */
const namesIn = (code) => code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, '').match(WORD) ?? []

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The call or statement starting on the line of `at`: its lines up to the one where its brackets close. */
function statementAt(src, at) {
  const start = src.lastIndexOf('\n', at) + 1
  let depth = 0
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') {
      // the bracket of the list around it (the last entry, without a comma after it)
      if (--depth < 0) return src.slice(start, i)
    } else if (c === '\n' && i > at && depth <= 0) return src.slice(start, i)
  }
  return src.slice(start)
}
/** Whether `text` holds `s` as a quoted string. */
const quotes = (text, s) => [`'${s.replace(/'/g, "\\'")}'`, `'${s}'`, `"${s}"`, `\`${s}\``].some((q) => text.includes(q))

/**
 * The entry of a frame in a frame list: its { id: ... } object, else the line naming the id, else a helper call that
 * names the end of the id and the title (`page('login', 'As it opens', ...)` for `admin-login`), else the top-level
 * declaration holding the frame (`decl`, from scripts/load-frames.mjs: ids and titles made at run time).
 */
function entryOf(src, { id, title, decl }, declsOf) {
  if (!src) return null
  const literal = literalEntry(src, id)
  if (literal !== null) return literal
  // the call is in the declaration holding the frame, not in the helper that makes it (its body may name both)
  const scope = decl ? declsOf(src).get(decl) : src
  if (title && scope) {
    // the ends of the id after a separator, longest first: 'admin-login-wrong' -> 'login-wrong', 'wrong'
    const ends = [...id.matchAll(/[-_./:]/g)].map((m) => id.slice(m.index + 1)).filter(Boolean)
    for (const end of ends)
      for (const m of scope.matchAll(new RegExp(`["'\`]${esc(end)}["'\`]`, 'g'))) {
        const text = statementAt(scope, m.index)
        if (quotes(text, title)) return text
      }
  }
  return decl ? (scope ?? null) : null
}
/** The { id: ... } object of a frame, else the line naming its id; null when the source does not name it. */
function literalEntry(src, id) {
  const at = src.search(ID(id))
  if (at >= 0) {
    let i = at
    for (let depth = 0; i > 0; i--) {
      if (src[i] === '}') depth++
      if (src[i] === '{' && depth-- === 0) break
    }
    for (let j = i, depth = 0; j < src.length; j++) {
      if (src[j] === '{') depth++
      if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1)
    }
    return src.slice(i)
  }
  const q = src.search(new RegExp(`["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`))
  if (q < 0) return null
  return src.slice(src.lastIndexOf('\n', q) + 1, (src.indexOf('\n', q) + 1 || src.length + 1) - 1)
}

/**
 * The project's sources in `dir`, remembered so that an edit can be compared with what was there before.
 * change(file, frames) reads the file again and returns the ids of the frames it touched; `frames` lists the frames
 * after the edit with the frame list file each sits in (`source`, an absolute path), and when known their title and
 * the top-level declaration holding them (`decl`), which find entries whose source does not name the id.
 */
export function createActivity(dir) {
  const mods = new Map() // file -> { src, parsed, binds, words }
  const importers = new Map() // imported file -> Set of files importing it
  const link = (file, binds, add) => {
    for (const b of binds) {
      if (!b.from) continue
      if (!importers.has(b.from)) importers.set(b.from, new Set())
      if (add) importers.get(b.from).add(file)
      else importers.get(b.from).delete(file)
    }
  }
  const load = (file, src) => {
    const old = mods.get(file)
    if (old) link(file, old.binds, false)
    if (src === null) return mods.delete(file)
    const m = { src, binds: bindings(src, file, dir), parsed: null, words: new Map() }
    mods.set(file, m)
    link(file, m.binds, true)
  }
  const parsed = (m) => (m.parsed ??= declarations(m.src))
  const wordsOf = (m, name) => {
    if (!m.words.has(name)) m.words.set(name, new Set(namesIn(parsed(m).decls.get(name) ?? '')))
    return m.words.get(name)
  }
  for (const f of walk(dir)) if (CODE.test(f)) load(f, readFileSync(f, 'utf8'))

  /** Declarations of `m` reached from `seed` (names of the module: declarations or imported names). */
  const spread = (m, seed) => {
    if (seed.has(ALL)) return seed
    const out = new Set(seed)
    for (let grew = true; grew; ) {
      grew = false
      for (const name of parsed(m).decls.keys())
        if (!out.has(name) && [...wordsOf(m, name)].some((w) => w !== name && out.has(w))) {
          out.add(name)
          grew = true
        }
    }
    return out
  }
  /** Exported names of `m` (with its re-exports) reached by the touched names. */
  const exported = (m, touched) => {
    if (touched.has(ALL)) return new Set([ALL])
    const out = new Set()
    for (const [as, local] of parsed(m).exports) if (touched.has(local)) out.add(as)
    return out
  }

  return {
    change(file, frames) {
      const code = CODE.test(file)
      const before = mods.get(file)?.src ?? null
      const after = code ? read(file) : null
      if (code) load(file, after)
      if (before === after && code) return []
      // the names of the edited file that changed
      let seed
      if (!code || before === null || after === null) seed = new Set([ALL])
      else {
        const o = declarations(before)
        const n = declarations(after)
        seed = new Set()
        for (const name of new Set([...o.decls.keys(), ...n.decls.keys()])) if (o.decls.get(name) !== n.decls.get(name)) seed.add(name)
        const key = (b) => `${b.from}|${b.imported}`
        const ob = new Map(bindings(before, file, dir).filter((b) => b.local).map((b) => [b.local, key(b)]))
        for (const b of mods.get(file).binds) if (b.local && ob.get(b.local) !== key(b)) seed.add(b.local)
        for (const [as, local] of n.exports) if (o.exports.get(as) !== local) seed.add(local)
        if (statements(o.prelude) !== statements(n.prelude)) seed = new Set([ALL])
      }
      // through the importers: touched names per file
      const touched = new Map()
      const queue = []
      const add = (f, names) => {
        const m = mods.get(f)
        if (!m || !names.size) return
        const had = touched.get(f) ?? new Set()
        if (had.has(ALL) || [...names].every((x) => had.has(x))) return
        const next = spread(m, new Set([...had, ...names]))
        touched.set(f, next)
        queue.push(f)
      }
      if (code && after !== null) add(file, seed)
      // the modules importing `from` that use one of its touched exports; re-exports pass them on
      const passed = new Set()
      const reach = (from, names) => {
        for (const g of importers.get(from) ?? []) {
          const m = mods.get(g)
          if (!m) continue
          const hit = new Set()
          const through = new Set()
          for (const b of m.binds) {
            if (b.from !== from || !(names.has(ALL) || b.imported === ALL || names.has(b.imported))) continue
            if (b.reexport === ALL) names.forEach((x) => through.add(x)) // export * from
            else if (b.reexport) through.add(b.reexport) // export { a as b } from, export * as ns from
            else hit.add(b.local ?? ALL) // a side-effect import (a stylesheet) reaches the whole module
          }
          if (hit.size) add(g, hit)
          const key = `${g}|${[...through].sort().join()}`
          if (through.size && !passed.has(key)) {
            passed.add(key)
            reach(g, through)
          }
        }
      }
      if (!code || before === null || after === null) reach(file, new Set([ALL]))
      for (let i = 0; i < queue.length; i++) {
        const f = queue[i]
        reach(f, exported(mods.get(f), touched.get(f)))
      }
      // the frames whose entries changed or name a touched declaration or import
      const out = []
      const decls = new Map() // source text -> its declarations, for entries that are a whole declaration
      const declsOf = (src) => (decls.has(src) ? decls : decls.set(src, declarations(src).decls)).get(src)
      for (const fr of frames()) {
        if (fr.source !== file && !touched.has(fr.source)) continue // a frame list the edit did not reach
        const m = mods.get(fr.source)
        const entry = entryOf(m?.src, fr, declsOf)
        if (fr.source === file && entryOf(before, fr, declsOf) !== entry) out.push(fr.id)
        else {
          const names = touched.get(fr.source)
          if (names && (names.has(ALL) || namesIn(entry ?? '').some((w) => names.has(w)))) out.push(fr.id)
        }
      }
      return out
    },
  }
}

/**
 * The events the dev server sent (the last `keep`), each with a distinct, increasing `at`. Vite reloads the page for
 * some edits (a new asset, a tsconfig change): the page then asks for the events it missed, so Follow and the changes
 * list carry on. since(at): the events after `at` (none when `at` is null: the page saw nothing yet) and `now`, the
 * time to ask from next.
 */
export function createActivityLog(keep = 100) {
  const sent = []
  let last = 0
  return {
    add(event) {
      const e = { ...event, at: Math.max(Date.now(), last + 1) }
      last = e.at
      sent.push(e)
      if (sent.length > keep) sent.shift()
      return e
    },
    since(at) {
      return { now: Math.max(Date.now(), last), events: typeof at === 'number' ? sent.filter((e) => e.at > at) : [] }
    },
  }
}
