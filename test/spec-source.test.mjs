import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { compareVersions, driftReport, formatDrift, formatUpgrade, parseSource, prdInfo, setSpecSource, upgradeSources } from '../scripts/spec-source.mjs'

const PRD = 'docs/prd/sign-up.md'
const SPEC = 'design/screens/sign-up/SignUp.md'
let ws

const write = (path, text) => {
  mkdirSync(dirname(join(ws, path)), { recursive: true })
  writeFileSync(join(ws, path), text)
}
const read = (path) => readFileSync(join(ws, path), 'utf8')
const prd = ({ rows = [['1.0', 'Initial document creation']], rule = 'Up to 50 characters.', name = 'Yes', more = '', clickup = '', designs = '' } = {}) =>
  `---
clickup-page: ${clickup}
---

# Sign Up as a Contractor

## Version History

| Version | Date | Changes |
|---|---|---|
${rows.map(([v, c]) => `| ${v} | 2026-12-15 | ${c} |`).join('\n')}

## Core Functionality

### Sign-Up Form

${rule}

### Form Fields

| Field | Required |
|---|---|
| Name | ${name} |
${more}${designs}`
const report = (opts) => driftReport(join(ws, 'design'), opts)
const statusOf = (opts) => report(opts).specs.map((s) => s.status)
/** mark() records one section; mark(undefined) leaves the sections out, as a call without them. */
const mark = (...args) => setSpecSource(join(ws, SPEC), { workspace: ws, prd: PRD, sections: args.length ? args[0] : ['Sign-Up Form'] })

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'studio-source-'))
  write('design/studio.json', '{}')
  write(PRD, prd())
  write(SPEC, '# Sign up\n\n## Layout\n\nOne column.\n')
})
afterEach(() => rmSync(ws, { recursive: true, force: true }))

test('versions compare as whole numbers, not decimals', () => {
  assert.ok(compareVersions('1.10', '1.9') > 0)
  assert.ok(compareVersions('2.0', '1.10') > 0)
  assert.equal(compareVersions('1.2', '1.2'), 0)
})

test('the latest PRD version is the bottom row of its history', () => {
  write(PRD, prd({ rows: [['1.9', 'a'], ['1.10', 'b']] }))
  assert.equal(prdInfo(join(ws, PRD)).version, '1.10')
})

test('set_spec_source records path, sections, version and hash, and keeps the other sections', () => {
  mark(['Sign-Up Form', 'Form Fields'])
  const [entry] = parseSource(read(SPEC))
  assert.equal(entry.prd, PRD)
  assert.deepEqual(entry.sections, ['Sign-Up Form', 'Form Fields'])
  assert.equal(entry.version, '1.0')
  assert.match(entry.hash, /^[0-9a-f]{8}$/)
  assert.match(read(SPEC), /## Layout\n\nOne column\./)
  assert.deepEqual(statusOf(), ['current'])
})

test('setting the same PRD again replaces its entry; another PRD is added', () => {
  mark()
  mark(['Form Fields'])
  write('docs/prd/email.md', prd())
  setSpecSource(join(ws, SPEC), { workspace: ws, prd: 'docs/prd/email.md', sections: [] })
  assert.deepEqual(parseSource(read(SPEC)).map((e) => [e.prd, e.sections]), [[PRD, ['Form Fields']], ['docs/prd/email.md', []]])
})

test('a section the PRD does not have is refused, with the headings it has', () => {
  assert.throws(() => mark(['Sign Up Form Typo']), /no section "Sign Up Form Typo".*Sign-Up Form/s)
})

test('a PRD outside the workspace, or without a version history, is refused', () => {
  assert.throws(() => setSpecSource(join(ws, SPEC), { workspace: ws, prd: '../x.md', sections: [] }), /outside the workspace/)
  write('docs/note.md', '# Note\n')
  assert.throws(() => setSpecSource(join(ws, SPEC), { workspace: ws, prd: 'docs/note.md', sections: [] }), /Version History/)
})

test('a newer PRD version makes the spec stale and lists what changed since', () => {
  mark()
  write(PRD, prd({ rows: [['1.0', 'Initial'], ['1.1', 'Names take 100 characters'], ['1.2', 'New order']], rule: 'Up to 100 characters.' }))
  const [s] = report().specs
  assert.equal(s.status, 'stale')
  assert.equal(s.reason, 'version')
  assert.deepEqual(s.changes.map((c) => c.version), ['1.1', '1.2'])
})

test('an edit inside the same version (EDIT_LATEST) is stale too', () => {
  mark()
  write(PRD, prd({ rule: 'Up to 100 characters.' }))
  const [s] = report().specs
  assert.deepEqual([s.status, s.reason], ['stale', 'content'])
})

test('metadata, design links and table formatting do not make a spec stale', () => {
  mark()
  write(PRD, prd({ clickup: 'https://example.com/1', designs: '\n## Flows\n\n### Flow\nhttps://x.pages.dev/#play/a\n\n## Designs\n\n### Screen\nhttps://x.pages.dev/s/app\n' }).replace('| Name | Yes |', '| Name   | Yes      |').replace('|---|---|\n| Name', '|--------|----------|\n| Name'))
  assert.deepEqual(statusOf(), ['current'])
})

test('a spec that names a PRD only in prose is unversioned, not current', () => {
  write(SPEC, `# Sign up\n\nAll texts come from \`${PRD}\` (Sign-Up Form).\n`)
  const [s] = report().specs
  assert.deepEqual([s.status, s.prd], ['unversioned', PRD])
})

test('a second file named without its folder in prose is found beside the first', () => {
  write('docs/prd/welcome.md', prd())
  write(SPEC, `# Emails\n\nTexts: \`${PRD}\` and \`welcome.md\`.\n`)
  assert.deepEqual(report().specs.map((s) => s.prd), [PRD, 'docs/prd/welcome.md'])
})

test('missing PRD, impossible version and spec without any PRD are told apart', () => {
  mark()
  rmSync(join(ws, PRD))
  assert.deepEqual(statusOf(), ['missing-prd'])
  write(PRD, prd())
  write(SPEC, `# S\n\n## Source\n\n- PRD: \`${PRD}\`\n- PRD version: 9.0\n`)
  assert.deepEqual(statusOf(), ['ahead'])
  write(SPEC, '# S\n')
  assert.deepEqual(report().specs, [])
  assert.deepEqual(report().withoutSource, [SPEC])
})

test('--prd keeps only that PRD, given relative or absolute', () => {
  mark()
  write('docs/prd/other.md', prd())
  write('design/screens/other/Other.md', '# Other\n')
  setSpecSource(join(ws, 'design/screens/other/Other.md'), { workspace: ws, prd: 'docs/prd/other.md', sections: [] })
  assert.equal(report().specs.length, 2)
  assert.deepEqual(report({ prd: PRD }).specs.map((s) => s.spec), [SPEC])
  assert.deepEqual(report({ prd: join(ws, PRD) }).specs.map((s) => s.spec), [SPEC])
  assert.throws(() => report({ prd: 'docs/prd/nope.md' }), /not found/)
})

test('the text report names stale specs, their sections and the changes', () => {
  mark()
  write(PRD, prd({ rows: [['1.0', 'Initial'], ['1.1', 'Names take 100 characters']], rule: 'Up to 100 characters.' }))
  const text = formatDrift(report())
  assert.match(text, /## Stale \(1\)/)
  assert.match(text, /SignUp\.md.*1\.0.*1\.1.*Changed: Sign-Up Form\./)
  assert.match(text, /Names take 100 characters/)
})

test('a change in a section the spec does not use is a note, not a stale spec', () => {
  mark()
  write(PRD, prd({ rows: [['1.0', 'Initial'], ['1.1', 'The name is optional']], name: 'No' }))
  const [s] = report().specs
  assert.equal(s.status, 'current')
  assert.deepEqual(s.elsewhere.map((c) => c.version), ['1.1'])
  const text = formatDrift(report())
  assert.match(text, /1 of 1 current/)
  assert.doesNotMatch(text, /## Stale/)
  assert.match(text, /not the sections these specs use \(1\)[\s\S]*SignUp\.md[\s\S]*The name is optional/)
  mark(undefined)
  assert.equal(report().specs[0].elsewhere, undefined)
})

test('only the changed sections are named; a renamed one is reported as gone', () => {
  mark(['Sign-Up Form', 'Form Fields'])
  write(PRD, prd({ name: 'No' }))
  assert.deepEqual(report().specs[0].changedSections, [{ name: 'Form Fields', change: 'edited' }])
  write(PRD, prd().replace('### Form Fields', '### Fields'))
  assert.deepEqual(report().specs[0].changedSections, [{ name: 'Form Fields', change: 'gone' }])
  assert.match(formatDrift(report()), /No longer in the PRD: Form Fields/)
})

test('a heading used twice stands for both sections, and not for the one under Designs', () => {
  const rules = (text) => `\n## Business Rules\n\n### Sign-Up Form\n\n${text}\n`
  const designs = (link) => `\n## Designs\n\n### Sign-Up Form\n${link}\n\n### Error Screens\n${link}\n`
  write(PRD, prd({ more: rules('One account per email.'), designs: designs('https://x.pages.dev/s/app/a') }))
  mark()
  write(PRD, prd({ more: rules('One account per email.'), designs: designs('https://x.pages.dev/s/app/b') }))
  assert.deepEqual(statusOf(), ['current'])
  write(PRD, prd({ more: rules('Two accounts per email.'), designs: designs('https://x.pages.dev/s/app/b') }))
  assert.deepEqual(report().specs[0].changedSections, [{ name: 'Sign-Up Form', change: 'edited' }])
  assert.throws(() => mark(['Error Screens']), /no section "Error Screens"/)
})

test('a new version with the same requirements does not make a spec stale', () => {
  mark([])
  write(PRD, prd({ rows: [['1.0', 'Initial'], ['1.1', 'Link the prototype']] }))
  assert.deepEqual(statusOf(), ['current'])
})

test('a spec without sections is compared with the whole PRD', () => {
  mark([])
  write(PRD, prd({ name: 'No' }))
  const [s] = report().specs
  assert.deepEqual([s.status, s.changedSections], ['stale', undefined])
})

test('recording again without sections keeps the ones recorded before', () => {
  mark(['Form Fields'])
  write(PRD, prd({ name: 'No' }))
  mark(undefined)
  assert.deepEqual(parseSource(read(SPEC))[0].sections, ['Form Fields'])
  assert.deepEqual(statusOf(), ['current'])
  write(PRD, prd().replace('### Form Fields', '### Fields'))
  assert.throws(() => mark(undefined), /no section "Form Fields"/)
})

/** The Source section as studios before 0.31 wrote it. */
const asBefore = (path = SPEC) => write(path, read(path).replace(/^- Section content:.*\n/m, ''))

test('a record from before section hashes is compared with the whole PRD, until upgraded', () => {
  mark()
  asBefore()
  assert.match(formatDrift(report()), /1 record compares with the whole PRD.*drift --upgrade/)
  write(PRD, prd({ name: 'No' }))
  assert.deepEqual(statusOf(), ['stale'])
  // not what the spec was written from any more: nothing is claimed about its sections
  const refused = upgradeSources(join(ws, 'design'))
  assert.deepEqual(refused, { upgraded: [], left: [{ spec: SPEC, prd: PRD }] })
  assert.match(formatUpgrade(refused), /Not upgraded[\s\S]*SignUp\.md/)

  write(PRD, prd())
  const before = read(SPEC)
  assert.deepEqual(upgradeSources(join(ws, 'design')), { upgraded: [SPEC], left: [] })
  assert.equal(read(SPEC).replace(/^- Section content:.*\n/m, ''), before)
  write(PRD, prd({ name: 'No' }))
  assert.deepEqual(statusOf(), ['current'])
  assert.deepEqual(upgradeSources(join(ws, 'design')), { upgraded: [], left: [] })
})

test('section hashes that no longer fit the sections are ignored', () => {
  mark()
  write(SPEC, read(SPEC).replace('- Sections: Sign-Up Form', '- Sections: Sign-Up Form; Form Fields'))
  assert.equal(parseSource(read(SPEC))[0].sectionHashes, null)
  assert.deepEqual(statusOf(), ['current'])
})
