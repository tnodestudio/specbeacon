// The developer stack of a project: per target, the framework and the library for each job, with versions. Agents
// writing specs name only these libraries (no researching alternatives); developers' agents read it in the overview.
//
//   design/studio.json  "stack": { "react-native": { "framework": "expo@58.1.3", "react-native": "react-native@0.88.2",
//                                   "navigation": "@react-navigation/native@7.5.3", ... }, "flutter": { ... } }
//
// `design-studio init` looks up the current releases (npm, pub.dev, Flutter's and swift.org's release lists) and pins them in the
// project; `design-studio stack --refresh` shows newer releases and updates the ones you accept. For React Native,
// versions come from the Expo SDK's list of compatible modules when the library is in it.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The default library for each job, per target (names only: versions are looked up). */
export const DEFAULT_STACK = {
  'react-native': {
    framework: 'expo',
    'react-native': 'react-native',
    navigation: '@react-navigation/native',
    animation: 'react-native-reanimated',
    gestures: 'react-native-gesture-handler',
    svg: 'react-native-svg',
    fonts: 'expo-font',
  },
  react: { framework: 'react', dom: 'react-dom', build: 'vite' },
  nextjs: { framework: 'next', react: 'react' },
  flutter: { framework: 'flutter', navigation: 'go_router', svg: 'flutter_svg' },
  email: { framework: 'mjml' },
  hono: { framework: 'hono' },
  swift: { framework: 'swift' },
}
// Swift packages (SwiftPM) have no registry to ask: a library added to a swift stack keeps the version written for it
const REGISTRY = { 'react-native': 'npm', react: 'npm', nextjs: 'npm', email: 'npm', hono: 'npm', flutter: 'pub', swift: 'none' }

const getJson = async (url) => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 15000)
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } })
    return r.ok ? await r.json() : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}
const npmLatest = async (pkg) => (await getJson(`https://registry.npmjs.org/${pkg.replace('/', '%2f')}/latest`))?.version ?? null
const pubLatest = async (pkg) => (await getJson(`https://pub.dev/api/packages/${pkg}`))?.latest?.version ?? null
async function flutterStable() {
  const d = await getJson('https://storage.googleapis.com/flutter_infra_release/releases/releases_macos.json')
  const h = d?.current_release?.stable
  return d?.releases?.find((r) => r.hash === h)?.version ?? null
}
/** The newest Swift release on swift.org ("6.4.3"). */
async function swiftLatest() {
  const d = await getJson('https://www.swift.org/api/v1/install/releases.json')
  const parts = (v) => v.split('.').map(Number)
  const newer = (a, b) => parts(a).reduce((c, x, i) => c || x - (parts(b)[i] ?? 0), 0) > 0
  const names = Array.isArray(d) ? d.map((r) => r?.name).filter((v) => /^\d+(\.\d+)*$/.test(v ?? '')) : []
  return names.reduce((best, v) => (!best || newer(v, best) ? v : best), null)
}

/** "name@1.2.3" -> { name, version }; scoped names keep their @. */
export function parseEntry(s) {
  const at = s.lastIndexOf('@')
  return at > 0 ? { name: s.slice(0, at), version: s.slice(at + 1) } : { name: s, version: '' }
}
const strip = (v) => String(v ?? '').replace(/^[~^>=<\s]+/, '')

/**
 * Current releases for a target's libraries ({ job: name } or { job: "name@version" }): { job: "name@version" }.
 * Libraries that cannot be looked up keep their old version (or none).
 */
export async function lookUp(target, libs) {
  const out = {}
  const reg = REGISTRY[target] ?? 'npm'
  // React Native on Expo: the SDK says which versions of its modules work together
  let bundled = {}
  const expo = Object.values(libs).map((v) => parseEntry(v)).find((e) => e.name === 'expo')
  if (target === 'react-native' && expo) {
    const v = await npmLatest('expo')
    if (v) bundled = (await getJson(`https://cdn.jsdelivr.net/npm/expo@${v}/bundledNativeModules.json`)) ?? {}
    bundled.expo = v
  }
  const found = await Promise.all(
    Object.entries(libs).map(async ([job, entry]) => {
      const { name, version: old } = parseEntry(entry)
      let v = null
      if (name === 'flutter') v = await flutterStable()
      else if (name === 'swift') v = await swiftLatest()
      else if (bundled[name]) v = strip(bundled[name])
      else if (reg !== 'none') v = reg === 'pub' ? await pubLatest(name) : await npmLatest(name)
      return [job, v ? `${name}@${v}` : old ? `${name}@${old}` : name]
    }),
  )
  for (const [job, e] of found) out[job] = e // in the stack's order
  return out
}

const readStudio = (dir) => JSON.parse(readFileSync(join(dir, 'studio.json'), 'utf8'))
const writeStudio = (dir, d) => writeFileSync(join(dir, 'studio.json'), JSON.stringify(d, null, 2) + '\n')

/** The project's stack (studio.json "stack"), {} when none. */
export function readStack(dir) {
  try {
    return readStudio(dir).stack ?? {}
  } catch {
    return {}
  }
}

/** Pins the current releases for these targets into studio.json (init). Returns the stack and what failed. */
export async function initStack(dir, targets) {
  const stack = {}
  const missing = []
  for (const t of targets) {
    if (!DEFAULT_STACK[t]) continue
    stack[t] = await lookUp(t, DEFAULT_STACK[t])
    for (const [job, e] of Object.entries(stack[t])) if (!parseEntry(e).version) missing.push(`${t} ${job} (${e})`)
  }
  const d = readStudio(dir)
  d.stack = stack
  writeStudio(dir, d)
  return { stack, missing }
}

/** Newer releases than the pinned ones: [{ target, job, name, from, to }], plus targets in use with no stack. */
export async function refreshPlan(dir, targetsInUse) {
  const stack = readStack(dir)
  const changes = []
  for (const t of new Set([...Object.keys(stack), ...targetsInUse])) {
    const libs = stack[t] ?? DEFAULT_STACK[t]
    if (!libs) continue
    const next = await lookUp(t, libs)
    for (const [job, e] of Object.entries(next)) {
      const to = parseEntry(e)
      const from = stack[t]?.[job] ? parseEntry(stack[t][job]).version : null
      if (to.version && to.version !== from) changes.push({ target: t, job, name: to.name, from, to: to.version })
    }
  }
  return changes
}

/** Writes accepted changes into studio.json. */
export function applyChanges(dir, changes) {
  const d = readStudio(dir)
  d.stack ??= {}
  for (const c of changes) {
    d.stack[c.target] ??= {}
    d.stack[c.target][c.job] = `${c.name}@${c.to}`
  }
  writeStudio(dir, d)
}

/** The stack as lines for agents ("react-native: framework expo@58.1.3, navigation @react-navigation/native@7.5.3"). */
export function stackLines(stack, targets) {
  return targets.filter((t) => stack[t]).map((t) => `${t}: ${Object.entries(stack[t]).map(([job, e]) => `${job} ${e}`).join(', ')}`)
}

// CLI: node scripts/stack.mjs <design dir> [--refresh] [--yes] [targets in use, comma-separated]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, ...rest] = process.argv.slice(2)
  const used = (rest.find((a) => !a.startsWith('--')) ?? '').split(',').filter(Boolean)
  const stack = readStack(dir)
  if (!rest.includes('--refresh')) {
    const lines = stackLines(stack, Object.keys(stack))
    console.log(lines.length ? lines.map((l) => `  ${l}`).join('\n') : '  No stack yet: run design-studio stack --refresh to look up the current releases.')
    const none = used.filter((t) => !stack[t])
    if (none.length) console.log(`\n  No stack for ${none.join(', ')} (in use): design-studio stack --refresh adds it.`)
    process.exit(0)
  }
  console.log('Looking up the current releases...')
  const changes = await refreshPlan(dir, used)
  if (!changes.length) {
    console.log('The stack is up to date.')
    process.exit(0)
  }
  for (const c of changes) console.log(`  ${c.target.padEnd(13)} ${c.job.padEnd(16)} ${c.name}  ${c.from || '(new)'} -> ${c.to}`)
  let ok = rest.includes('--yes')
  if (!ok && process.stdin.isTTY) {
    const { createInterface } = await import('node:readline/promises')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    ok = /^y(es)?$/i.test((await rl.question('\nUpdate design/studio.json to these versions? [y/N] ')).trim())
    rl.close()
  } else if (!ok) console.log('\nNot changed (no terminal): run with --yes to apply.')
  if (ok) {
    applyChanges(dir, changes)
    console.log('Updated design/studio.json. New specs use these versions; check older specs that name a changed library (check_specs lists the stack).')
  }
}
