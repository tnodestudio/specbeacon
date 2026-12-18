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
//
// The version is the bottom row of the PRD's "## Version History" table. The hash catches edits made inside the same
// version. It covers the requirements only: not the front matter, the version history, or the links to the design.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { sections, updateSpecFile } from './spec-tools.mjs'

const NOT_REQUIREMENTS = /^(version history|flows|designs)$/i
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim())

/** "1.10" is after "1.9": MAJOR and MINOR are whole numbers. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  return x[0] - y[0] || x[1] - y[1]
}

/** Version, history rows, headings and content hash of a PRD, or null when it has no version history. */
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
  for (const s of secs.filter((x) => x.level === 2 && NOT_REQUIREMENTS.test(x.title))) lines.fill('', s.line, s.end)
  // table padding and line wrapping are formatting, not content
  const content = lines.join('\n').replace(/:?-{3,}:?/g, '---').replace(/\s+/g, ' ').trim()
  return { version: changes.at(-1).version, changes, headings: secs.filter((s) => s.level > 1).map((s) => s.title), hash: createHash('sha256').update(content).digest('hex').slice(0, 8) }
}

/** The entries of a spec's "## Source" section: [{ prd, sections, version, hash }]. */
export function parseSource(md) {
  const body = sections(md).find((s) => s.level === 2 && same(s.title, 'Source'))?.body ?? ''
  const entries = []
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*[-*]\s*(PRD version|PRD|Sections):\s*(.*)$/i)
    if (!m) continue
    const [key, value] = [m[1].toLowerCase(), m[2].trim()]
    if (key === 'prd') entries.push({ prd: value.replace(/`/g, ''), sections: [], version: null, hash: null })
    else if (!entries.length) continue
    else if (key === 'sections') entries.at(-1).sections = value.split(';').map((x) => x.trim()).filter(Boolean)
    else Object.assign(entries.at(-1), { version: value.match(/^\d+\.\d+/)?.[0] ?? null, hash: value.match(/content ([0-9a-f]{8})/)?.[1] ?? null })
  }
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

/** Records (or refreshes) one PRD in the spec's "## Source". Throws when the PRD or a section does not exist. */
export function setSpecSource(specFile, { workspace, prd, sections: names = [], title }) {
  const abs = resolve(workspace, prd)
  if (!inside(workspace, abs)) throw new Error(`${prd} is outside the workspace.`)
  if (!existsSync(abs)) throw new Error(`PRD ${prd} not found in the workspace.`)
  const info = prdInfo(abs)
  if (!info) throw new Error(`${prd} has no "## Version History" table, so its version is unknown.`)
  const wanted = names.map((n) => {
    const heading = info.headings.find((h) => same(h, n))
    if (!heading) throw new Error(`${prd} has no section "${n}". Its sections: ${info.headings.join('; ')}.`)
    return heading
  })
  const path = relative(workspace, abs)
  const entry = { prd: path, sections: wanted, version: info.version, hash: info.hash }
  const entries = existsSync(specFile) ? parseSource(readFileSync(specFile, 'utf8')) : []
  const at = entries.findIndex((e) => resolve(workspace, e.prd) === abs)
  if (at < 0) entries.push(entry)
  else entries[at] = entry
  const content = entries
    .map((e) =>
      [`- PRD: \`${e.prd}\``, ...(e.sections.length ? [`- Sections: ${e.sections.join('; ')}`] : []), ...(e.version ? [`- PRD version: ${e.version}${e.hash ? ` (content ${e.hash})` : ''}`] : [])].join('\n'),
    )
    .join('\n\n')
  return { ...updateSpecFile(specFile, { section: 'Source', content, title }), entry }
}

/** current | stale (reason: version, content) | ahead | unversioned | missing-prd */
function sourceStatus(entry, workspace) {
  const abs = resolve(workspace, entry.prd)
  const info = inside(workspace, abs) && existsSync(abs) ? prdInfo(abs) : null
  if (!info) return { status: 'missing-prd' }
  const latest = { prdVersion: info.version }
  if (!entry.version) return { ...latest, status: 'unversioned' }
  const d = compareVersions(entry.version, info.version)
  if (d > 0) return { ...latest, status: 'ahead' }
  if (d < 0) return { ...latest, status: 'stale', reason: 'version', changes: info.changes.filter((c) => compareVersions(c.version, entry.version) > 0) }
  if (entry.hash && entry.hash !== info.hash) return { ...latest, status: 'stale', reason: 'content', changes: info.changes.slice(-1) }
  return { ...latest, status: 'current' }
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
    const entries = recorded.length ? recorded : citedPrds(md, workspace, resolve(designDir)).map((p) => ({ prd: p, sections: [], version: null, hash: null }))
    const spec = relative(workspace, file)
    if (!entries.length) withoutSource.push(spec)
    for (const e of entries) {
      if (only && resolve(workspace, e.prd) !== only) continue
      specs.push({ spec, prd: e.prd, sections: e.sections, specVersion: e.version, ...sourceStatus(e, workspace) })
    }
  }
  return { prd: only ? relative(workspace, only) : null, specs, withoutSource: only ? [] : withoutSource }
}

/** The report as markdown (the CLI and check_specs print it). */
export function formatDrift({ prd, specs, withoutSource }) {
  const of = (status) => specs.filter((s) => s.status === status)
  const list = (title, rows, line) => (rows.length ? ['', `## ${title} (${rows.length})`, ...rows.flatMap(line)] : [])
  return [
    `# Specs against their PRD${prd ? `: ${prd}` : ''}`,
    '',
    specs.length ? `${of('current').length} of ${specs.length} current.` : prd ? 'No spec names this PRD as its source.' : 'No spec names a PRD as its source.',
    ...list('Stale', of('stale'), (s) => [
      `- ${s.spec}: written from ${s.specVersion}, ${s.reason === 'version' ? `the PRD is ${s.prdVersion}` : `the PRD was edited since, inside ${s.prdVersion}`} (${s.prd})${s.sections.length ? `. Sections: ${s.sections.join('; ')}` : ''}`,
      ...s.changes.map((c) => `  - ${c.version} (${c.date}): ${c.changes}`),
    ]),
    ...list('Version not recorded', of('unversioned'), (s) => [`- ${s.spec}: ${s.prd}, now ${s.prdVersion}. Compare the two, then record it with set_spec_source.`]),
    ...list('Recorded version is newer than the PRD', of('ahead'), (s) => [`- ${s.spec}: ${s.specVersion}, the PRD is ${s.prdVersion} (${s.prd})`]),
    ...list('PRD not found, or without a version history', of('missing-prd'), (s) => [`- ${s.spec}: ${s.prd}`]),
    ...list('No PRD named', withoutSource, (s) => [`- ${s}`]),
  ].join('\n')
}

// design-studio drift [--prd <path>] [--json]   (STUDIO_PROJECT_DIR: the design folder)
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--prd')
  try {
    if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) throw new Error('--prd needs a path.')
    const report = driftReport(process.env.STUDIO_PROJECT_DIR, { prd: at >= 0 ? args[at + 1] : undefined })
    console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatDrift(report))
  } catch (e) {
    console.error(`design-studio drift: ${e.message}`)
    process.exit(1)
  }
}
