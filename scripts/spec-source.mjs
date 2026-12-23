// Which PRD a screen's spec was written from, and whether that PRD has changed since.
//
// A spec (<Screen>.md) records its PRDs in a "## Source" section, written by set_spec_source (MCP) so the version and
// the content hash are computed, never typed:
//
//   ## Source
//
//   - PRD: `docs/prd/01-sign-up.md`
//   - Sections: Sign-Up Form; Form Fields
//   - PRD version: 1.2 (content 3f9a1c2b)
//   - Section content: 77aa01fe; 0b5cd913
//
// The version is the bottom row of the PRD's "## Version History" table. The content hash covers the requirements of
// the whole PRD: not the front matter, the version history, or the links to the design. "Section content" has one hash
// per recorded section, in the same order: with it, a change elsewhere in the PRD is only a note, not a stale spec.
// Records without it (no sections, or written before 0.31) are compared with the whole PRD.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { sections, updateSpecFile } from './spec-tools.mjs'
import { cli } from './cli-name.mjs'

const NOT_REQUIREMENTS = /^(version history|flows|designs)$/i
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim())

/** "1.10" is after "1.9": MAJOR and MINOR are whole numbers. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  return x[0] - y[0] || x[1] - y[1]
}

// table padding and line wrapping are formatting, not content
const hashOf = (text) => createHash('sha256').update(text.replace(/:?-{3,}:?/g, '---').replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 8)

/**
 * Version, history rows, content hash, and the requirement sections (name -> content hash) of a PRD, or null when it
 * has no version history. A PRD can use a heading twice ("Log-In Page" under Core Functionality and under Business
 * Rules): the name then stands for all of them.
 */
export function prdInfo(file) {
  const md = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '')
  const secs = sections(md)
  const history = secs.find((s) => s.level === 2 && same(s.title, 'Version History'))
  const changes = (history?.body.split('\n') ?? [])
    .map(cells)
    .filter((c) => /^\d+\.\d+$/.test(c[0]))
    .map(([version, date, ...text]) => ({ version, date, changes: text.join(' | ') }))
  if (!changes.length) return null
  const lines = md.split('\n')
  const left = secs.filter((x) => x.level === 2 && NOT_REQUIREMENTS.test(x.title))
  for (const s of left) lines.fill('', s.line, s.end)
  const texts = new Map()
  for (const s of secs.filter((x) => x.level > 1 && !left.some((l) => x.line >= l.line && x.line < l.end))) {
    const name = [...texts.keys()].find((k) => same(k, s.title)) ?? s.title
    texts.set(name, [...(texts.get(name) ?? []), s.body])
  }
  return {
    version: changes.at(-1).version,
    changes,
    sections: new Map([...texts].map(([name, bodies]) => [name, hashOf(bodies.join('\n\n'))])),
    hash: hashOf(lines.join('\n')),
  }
}
/** The PRD's own spelling of a section name, or undefined when it has no such requirement section. */
const headingOf = (info, name) => [...info.sections.keys()].find((h) => same(h, name))

/** The entries of a spec's "## Source" section: [{ prd, sections, version, hash, sectionHashes }] (sectionHashes: null when not recorded). */
export function parseSource(md) {
  const body = sections(md).find((s) => s.level === 2 && same(s.title, 'Source'))?.body ?? ''
  const entries = []
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*[-*]\s*(PRD version|PRD|Sections|Section content):\s*(.*)$/i)
    if (!m) continue
    const [key, value] = [m[1].toLowerCase(), m[2].trim()]
    if (key === 'prd') entries.push({ prd: value.replace(/`/g, ''), sections: [], version: null, hash: null, sectionHashes: null })
    else if (!entries.length) continue
    else if (key === 'sections') entries.at(-1).sections = value.split(';').map((x) => x.trim()).filter(Boolean)
    else if (key === 'section content') entries.at(-1).sectionHashes = value.split(';').map((x) => x.trim()).filter(Boolean)
    else Object.assign(entries.at(-1), { version: value.match(/^\d+\.\d+/)?.[0] ?? null, hash: value.match(/content ([0-9a-f]{8})/)?.[1] ?? null })
  }
  // edited by hand: the hashes no longer say which section they belong to
  for (const e of entries) if (e.sectionHashes?.length !== e.sections.length) e.sectionHashes = null
  return entries
}

/** PRDs a spec without a Source section names in its text (`docs/prd/x.md`, then `y.md` for a file beside it). */
function citedPrds(md, workspace, designDir) {
  const found = []
  for (const [, path] of md.matchAll(/`([\w./ -]+\.md)`/g)) {
    const beside = path.includes('/') ? [] : found.map((f) => join(dirname(f), path))
    const hit = [path, ...beside].find((p) => {
      const abs = resolve(workspace, p)
      return inside(workspace, abs) && !inside(designDir, abs) && existsSync(abs) && prdInfo(abs)
    })
    if (hit && !found.includes(hit)) found.push(hit)
  }
  return found
}

const inside = (root, abs) => {
  const r = relative(root, abs)
  return r !== '' && !r.startsWith('..') && !isAbsolute(r)
}

/** The "## Source" body for these entries. */
const sourceText = (entries) =>
  entries
    .map((e) =>
      [
        `- PRD: \`${e.prd}\``,
        ...(e.sections.length ? [`- Sections: ${e.sections.join('; ')}`] : []),
        ...(e.version ? [`- PRD version: ${e.version}${e.hash ? ` (content ${e.hash})` : ''}`] : []),
        ...(e.sections.length && e.sectionHashes ? [`- Section content: ${e.sectionHashes.join('; ')}`] : []),
      ].join('\n'),
    )
    .join('\n\n')

/**
 * Records (or refreshes) one PRD in the spec's "## Source". Without `sections` the ones recorded before are kept; []
 * records the whole PRD. Throws when the PRD or a section does not exist.
 */
export function setSpecSource(specFile, { workspace, prd, sections: names, title }) {
  const abs = resolve(workspace, prd)
  if (!inside(workspace, abs)) throw new Error(`${prd} is outside the workspace.`)
  if (!existsSync(abs)) throw new Error(`PRD ${prd} not found in the workspace.`)
  const info = prdInfo(abs)
  if (!info) throw new Error(`${prd} has no "## Version History" table, so its version is unknown.`)
  const entries = existsSync(specFile) ? parseSource(readFileSync(specFile, 'utf8')) : []
  const at = entries.findIndex((e) => resolve(workspace, e.prd) === abs)
  const wanted = (names ?? entries[at]?.sections ?? []).map((n) => {
    const heading = headingOf(info, n)
    if (!heading) throw new Error(`${prd} has no section "${n}". Its sections: ${[...info.sections.keys()].join('; ')}.`)
    return heading
  })
  const entry = { prd: relative(workspace, abs), sections: wanted, version: info.version, hash: info.hash, sectionHashes: wanted.length ? wanted.map((h) => info.sections.get(h)) : null }
  if (at < 0) entries.push(entry)
  else entries[at] = entry
  return { ...updateSpecFile(specFile, { section: 'Source', content: sourceText(entries), title }), entry }
}

/**
 * current | stale (reason: version, content) | ahead | unversioned | missing-prd. A stale spec with section hashes has
 * `changedSections` [{ name, change: 'edited' | 'gone' }]; a current one has `elsewhere` (version rows) when the PRD
 * changed in sections the spec does not use.
 */
function sourceStatus(entry, workspace) {
  const abs = resolve(workspace, entry.prd)
  const info = inside(workspace, abs) && existsSync(abs) ? prdInfo(abs) : null
  if (!info) return { status: 'missing-prd' }
  const latest = { prdVersion: info.version }
  if (!entry.version) return { ...latest, status: 'unversioned' }
  const d = compareVersions(entry.version, info.version)
  if (d > 0) return { ...latest, status: 'ahead' }
  // the same content under a newer version (a new design link) changes nothing a spec is written from
  const changed = entry.hash ? entry.hash !== info.hash : d < 0
  if (!changed) return { ...latest, status: 'current' }
  const changes = d < 0 ? info.changes.filter((c) => compareVersions(c.version, entry.version) > 0) : info.changes.slice(-1)
  const changedSections = entry.sectionHashes?.flatMap((hash, i) => {
    const now = info.sections.get(headingOf(info, entry.sections[i]))
    return now === hash ? [] : [{ name: entry.sections[i], change: now ? 'edited' : 'gone' }]
  })
  if (changedSections && !changedSections.length) return { ...latest, status: 'current', elsewhere: changes }
  return { ...latest, status: 'stale', reason: d < 0 ? 'version' : 'content', changes, ...(changedSections ? { changedSections } : {}) }
}

const specFiles = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? specFiles(join(d, e.name)) : e.name.endsWith('.md') ? [join(d, e.name)] : [])) : []).sort()

/** Every spec under screens/ against the PRDs it was written from; `prd` (a path) keeps only the specs of that PRD. */
export function driftReport(designDir, { prd, workspace = dirname(resolve(designDir)) } = {}) {
  const only = prd && resolve(workspace, prd)
  if (only && !existsSync(only)) throw new Error(`PRD ${prd} not found in the workspace.`)
  const specs = []
  const withoutSource = []
  for (const file of specFiles(join(designDir, 'screens'))) {
    const md = readFileSync(file, 'utf8')
    const recorded = parseSource(md)
    const entries = recorded.length ? recorded : citedPrds(md, workspace, resolve(designDir)).map((p) => ({ prd: p, sections: [], version: null, hash: null, sectionHashes: null }))
    const spec = relative(workspace, file)
    if (!entries.length) withoutSource.push(spec)
    for (const e of entries) {
      if (only && resolve(workspace, e.prd) !== only) continue
      specs.push({ spec, prd: e.prd, sections: e.sections, specVersion: e.version, bySection: !!e.sectionHashes, ...sourceStatus(e, workspace) })
    }
  }
  return { prd: only ? relative(workspace, only) : null, specs, withoutSource: only ? [] : withoutSource }
}

/**
 * Adds the section hashes to records written before 0.31, where the PRD has not changed since: the sections are then
 * what the spec was written from. Returns the specs it changed, and the ones to bring up to date first.
 */
export function upgradeSources(designDir, { workspace = dirname(resolve(designDir)) } = {}) {
  const upgraded = []
  const left = []
  for (const file of specFiles(join(designDir, 'screens'))) {
    const entries = parseSource(readFileSync(file, 'utf8'))
    let added = false
    for (const e of entries.filter((x) => x.sections.length && !x.sectionHashes)) {
      const abs = resolve(workspace, e.prd)
      const info = existsSync(abs) ? prdInfo(abs) : null
      const names = e.sections.map((n) => info && headingOf(info, n))
      if (!info || e.hash !== info.hash || names.includes(undefined)) {
        left.push({ spec: relative(workspace, file), prd: e.prd })
        continue
      }
      e.sectionHashes = names.map((n) => info.sections.get(n))
      added = true
    }
    if (!added) continue
    updateSpecFile(file, { section: 'Source', content: sourceText(entries) })
    upgraded.push(relative(workspace, file))
  }
  return { upgraded, left }
}

/** The report as markdown (the CLI and check_specs print it). */
export function formatDrift({ prd, specs, withoutSource }) {
  const of = (status) => specs.filter((s) => s.status === status)
  const list = (title, rows, line) => (rows.length ? ['', `## ${title} (${rows.length})`, ...rows.flatMap(line)] : [])
  const row = (c) => `  - ${c.version} (${c.date}): ${c.changes}`
  const moved = (s) => (s.prdVersion !== s.specVersion ? `the PRD is ${s.prdVersion}` : `the PRD was edited since, inside ${s.prdVersion}`)
  const named = (s, change) => s.changedSections?.filter((c) => c.change === change).map((c) => c.name).join('; ')
  // specs of one PRD share its version rows: list those once
  const groups = new Map()
  for (const s of of('current').filter((x) => x.elsewhere)) groups.set(`${s.prd} ${s.specVersion}`, [...(groups.get(`${s.prd} ${s.specVersion}`) ?? []), s])
  const elsewhere = [...groups.values()]
  const old = specs.filter((s) => s.sections.length && s.specVersion && !s.bySection).length
  return [
    `# Specs against their PRD${prd ? `: ${prd}` : ''}`,
    '',
    specs.length ? `${of('current').length} of ${specs.length} current.` : prd ? 'No spec names this PRD as its source.' : 'No spec names a PRD as its source.',
    ...list('Stale', of('stale'), (s) => [
      `- ${s.spec}: written from ${s.specVersion}, ${moved(s)} (${s.prd}).${s.changedSections ? `${named(s, 'edited') && ` Changed: ${named(s, 'edited')}.`}${named(s, 'gone') && ` No longer in the PRD: ${named(s, 'gone')}.`}` : s.sections.length ? ` Sections: ${s.sections.join('; ')}.` : ''}`,
      ...s.changes.map(row),
    ]),
    ...(elsewhere.length
      ? [
          '',
          `## PRD changed, but not the sections these specs use (${elsewhere.flat().length})`,
          'Still current. Read the changes once: a new rule can belong on a screen. When none does, record the specs again (set_spec_source) and this note goes.',
          ...elsewhere.flatMap((g) => [`- ${g[0].prd}: written from ${g[0].specVersion}, ${moved(g[0])}. Specs: ${g.map((s) => s.spec).join(', ')}`, ...g[0].elsewhere.map(row)]),
        ]
      : []),
    ...list('Version not recorded', of('unversioned'), (s) => [`- ${s.spec}: ${s.prd}, now ${s.prdVersion}. Compare the two, then record it with set_spec_source.`]),
    ...list('Recorded version is newer than the PRD', of('ahead'), (s) => [`- ${s.spec}: ${s.specVersion}, the PRD is ${s.prdVersion} (${s.prd})`]),
    ...list('PRD not found, or without a version history', of('missing-prd'), (s) => [`- ${s.spec}: ${s.prd}`]),
    ...list('No PRD named', withoutSource, (s) => [`- ${s}`]),
    ...(old ? ['', `${old} record${old === 1 ? '' : 's'} compare${old === 1 ? 's' : ''} with the whole PRD, so any edit of it makes the spec stale. Run ${cli()} drift --upgrade once to compare only the sections each spec uses.`] : []),
  ].join('\n')
}

/** What `--upgrade` did, as text. */
export const formatUpgrade = ({ upgraded, left }) =>
  [
    upgraded.length ? `Added section hashes to ${upgraded.length} spec${upgraded.length === 1 ? '' : 's'}: a change elsewhere in the PRD no longer makes them stale.` : 'No record to upgrade.',
    ...upgraded.map((s) => `- ${s}`),
    ...(left.length ? ['', 'Not upgraded: these do not match their PRD now. Bring them up to date, then record them with set_spec_source.', ...left.map((l) => `- ${l.spec}: ${l.prd}`)] : []),
  ].join('\n')

// specbeacon drift [--prd <path>] [--json] | --upgrade   (STUDIO_PROJECT_DIR: the design folder)
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--prd')
  try {
    if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) throw new Error('--prd needs a path.')
    if (args.includes('--upgrade')) console.log(formatUpgrade(upgradeSources(process.env.STUDIO_PROJECT_DIR)))
    else {
      const report = driftReport(process.env.STUDIO_PROJECT_DIR, { prd: at >= 0 ? args[at + 1] : undefined })
      console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatDrift(report))
    }
  } catch (e) {
    console.error(`${cli()} drift: ${e.message}`)
    process.exit(1)
  }
}
