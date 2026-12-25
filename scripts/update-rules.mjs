// `specbeacon update-rules`: replaces the design-studio section of the workspace's AGENTS.md with the current
// rules (templates/workspace/AGENTS.md), so rule changes in new studio versions reach existing workspaces.
// The section runs from `<!-- design-studio -->` to `<!-- /design-studio -->`. Sections written before the end
// marker existed end at the first heading that is not one of the studio's. Everything else in AGENTS.md is kept.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, projectSettings } from './project.mjs'

const START = '<!-- design-studio -->'
const END = '<!-- /design-studio -->'
// headings the studio has written in this section, in any version (to find the end of a section without an end marker)
const OURS = /^(design \(design\/\)|commands \(run in this workspace\)|layout of design\/|concepts, designs, pages, subpages|rules|developers building from the deployed design|writing specs \(ba and design\))/i

/** The rules for a workspace, with its project's title and token prefix filled in. */
export function workspaceRules(designDir) {
  const s = projectSettings(designDir)
  return readFileSync(join(ROOT, 'templates', 'workspace', 'AGENTS.md'), 'utf8')
    .replaceAll('__TITLE__', () => s.title)
    .replaceAll('__PREFIX__', s.prefix)
    .trimEnd()
}

/** Where the studio's section is in AGENTS.md text: [start, end) character offsets, or null. */
function findSection(md) {
  const start = md.indexOf(START)
  if (start < 0) return null
  const close = md.indexOf(END, start)
  if (close >= 0) return [start, close + END.length]
  // no end marker (written by an older studio): up to the first heading that is not the studio's
  const lines = md.slice(start).split('\n')
  let offset = start
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^#{1,6}\s+(.*)$/)
    if (i > 0 && h && !OURS.test(h[1].trim())) return [start, offset]
    offset += lines[i].length + 1
  }
  return [start, md.length]
}

/** Updates (or adds) the section. Returns { status: 'created' | 'added' | 'updated' | 'unchanged', file }. */
export function updateRules(workspace, designDir, { dryRun = false } = {}) {
  const file = join(workspace, 'AGENTS.md')
  const rules = workspaceRules(designDir)
  if (!existsSync(file)) {
    if (!dryRun) writeFileSync(file, rules + '\n')
    return { status: 'created', file }
  }
  const md = readFileSync(file, 'utf8')
  const at = findSection(md)
  let next
  if (!at) next = `${md.trimEnd()}\n\n${rules}\n`
  else {
    const before = md.slice(0, at[0])
    const after = md.slice(at[1]).replace(/^\s*\n/, '')
    next = `${before}${rules}\n${after ? `\n${after}` : ''}`
  }
  if (next === md) return { status: 'unchanged', file }
  if (!dryRun) writeFileSync(file, next)
  return { status: at ? 'updated' : 'added', file, before: md, after: next }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [workspace, designDir] = process.argv.slice(2)
  const dryRun = process.argv.includes('--dry-run')
  const r = updateRules(workspace, designDir, { dryRun })
  const what = { created: 'created AGENTS.md with the design rules', added: 'added the design rules to AGENTS.md', updated: 'updated the design rules in AGENTS.md', unchanged: 'AGENTS.md already has the current design rules' }[r.status]
  console.log(`${dryRun && r.status !== 'unchanged' ? '(dry run) would have ' : ''}${what}.`)
  if (r.status === 'updated' || r.status === 'added') {
    const a = new Set(r.before.split('\n'))
    const b = new Set(r.after.split('\n'))
    const added = r.after.split('\n').filter((l) => l.trim() && !a.has(l))
    const removed = r.before.split('\n').filter((l) => l.trim() && !b.has(l))
    console.log(`  ${added.length} line(s) new or changed, ${removed.length} replaced. The rest of AGENTS.md is unchanged.`)
    if (dryRun) for (const l of added.slice(0, 40)) console.log(`  + ${l.slice(0, 160)}`)
  }
  if (r.status !== 'unchanged' && !dryRun) console.log('Restart the agent (or start a new session) so it reads the new rules.')
}
