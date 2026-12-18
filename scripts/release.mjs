// Release step of CI (.github/workflows/release.yml), run on every merge to main:
//   1. reads the commits since the last tag (v<version>)
//   2. picks the bump from them (conventional commits):
//        "BREAKING CHANGE" in a body or "type!:" -> major (minor while the version is 0.x)
//        "feat:"                                -> minor
//        anything else                          -> patch
//   3. writes the version to package.json and package-lock.json and a "## <version>" entry on top of RELEASE.md
//      (one line per commit subject; a "Needs action: ..." line in a commit body is copied as **Needs action**)
//   4. prints version=<v> to $GITHUB_OUTPUT (empty when there is nothing to release)
// Local dry run: node scripts/release.mjs --dry-run
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const dry = process.argv.includes('--dry-run')
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim()
const out = (k, v) => (process.env.GITHUB_OUTPUT ? appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`) : console.log(`${k}=${v}`))

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
let last = ''
try {
  last = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*')
} catch {}
const range = last ? [`${last}..HEAD`] : []
const raw = git('log', ...range, '--no-merges', '--format=%s%x1f%b%x1e')
const commits = raw
  .split('\x1e')
  .map((c) => c.trim())
  .filter(Boolean)
  .map((c) => {
    const [subject, body = ''] = c.split('\x1f')
    return { subject: subject.trim(), body: body.trim() }
  })
  .filter((c) => !/^chore\(release\)/.test(c.subject) && !/\[skip release\]/i.test(c.subject + c.body))

if (!commits.length) {
  console.log(`nothing to release since ${last || 'the start'}`)
  out('version', '')
  process.exit(0)
}

const [maj, min, pat] = pkg.version.split('-')[0].split('.').map(Number)
const breaking = commits.some((c) => /^\w+(\([^)]*\))?!:/.test(c.subject) || /BREAKING[ -]CHANGE/.test(c.body))
const feat = commits.some((c) => /^feat(\([^)]*\))?!?:/.test(c.subject))
const next = breaking ? (maj === 0 ? `0.${min + 1}.0` : `${maj + 1}.0.0`) : feat ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`

// "feat(scope): text" -> "text" (scope kept as a prefix)
const clean = (s) => {
  const m = s.match(/^(\w+)(?:\(([^)]*)\))?!?:\s*(.*)$/)
  if (!m) return s
  const text = m[3][0]?.toUpperCase() + m[3].slice(1)
  return m[2] ? `${m[2]}: ${text}` : text
}
const lines = []
for (const c of commits.reverse()) {
  lines.push(`- ${clean(c.subject)}`)
  for (const l of c.body.split('\n')) {
    const m = l.match(/^\s*needs action:?\s*(.+)$/i)
    if (m) lines.push(`  - **Needs action**: ${m[1]}`)
  }
}
const date = new Date().toISOString().slice(0, 10)
const entry = `## ${next} (${date})\n${lines.join('\n')}\n`

if (dry) {
  console.log(`${pkg.version} -> ${next}\n\n${entry}`)
  process.exit(0)
}

pkg.version = next
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n')
if (existsSync('package-lock.json')) {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  lock.version = next
  if (lock.packages?.['']) lock.packages[''].version = next
  writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n')
}
const rel = existsSync('RELEASE.md') ? readFileSync('RELEASE.md', 'utf8') : '# Releases\n\n'
const at = rel.search(/^## \d/m)
writeFileSync('RELEASE.md', at < 0 ? `${rel.trimEnd()}\n\n${entry}` : `${rel.slice(0, at)}${entry}\n${rel.slice(at)}`)
console.log(`released ${next}`)
out('version', next)
