// `specbeacon init [name]`: sets up the design folder (design/) of the workspace you are in, from templates/project.
//
// The name is required (the user names the project: ask them when they have not). In a terminal the command asks
// for it; without one it stops with an error, so an agent cannot invent a name. What the design is for is asked too;
// without a terminal it is the web, and the output says how to choose phones.
//
// Creates design/ (tokens.json, studio.json, project.ts, master/, screens/, flows.ts, prototypes/, assets/), builds its
// tokens, writes design/tsconfig.json (for editors and the typecheck), adds the design rules to the workspace's AGENTS.md
// and registers the studio's MCP server for Claude Code, Kiro and opencode (scripts/setup-mcp.mjs).
// Nothing of the studio itself is copied: `specbeacon dev` runs it from the install.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { ask, inTerminal } from './ask.mjs'
import { git, offerRepository } from './git.mjs'
import { ROOT, TARGETS } from './project.mjs'
import { writeWorkspaceTsconfig } from './typecheck.mjs'
import { setupMcp } from './setup-mcp.mjs'
import { reachClaude, updateRules } from './update-rules.mjs'
import { initStack, stackLines } from './stack.mjs'
import { cli } from './cli-name.mjs'

const args = process.argv.slice(2)
const at = (k) => args.findIndex((a) => a === `--${k}` || a.startsWith(`--${k}=`))
const flag = (k) => at(k) >= 0
/** The value of `--key value` or `--key=value`. */
const opt = (k) => (!flag(k) ? undefined : args[at(k)] === `--${k}` ? args[at(k) + 1] : args[at(k)].slice(k.length + 3))
const valueOf = new Set(['--title', '--prefix', '--targets'])
/** The targets of a design, by what it is for. */
const USES = { web: ['react'], phones: ['react-native', 'flutter'], both: ['react', 'react-native', 'flutter'] }
const positional = args.filter((a, i) => !a.startsWith('--') && !valueOf.has(args[i - 1]))

if (flag('help') || args.includes('-h')) {
  console.log(`Usage: ${cli()} init [name] [--title "Display Title"] [--prefix <token-prefix>] [--targets nextjs]

  Run it in the workspace (the PRD folder) that should get a design/ folder.
  name      the project's name, e.g. "acme" or "Acme Dashboard"; required (asked for when missing)
  --title   display title (default: the name, title-cased)
  --prefix  prefix of the design-token names: --<prefix>-color-..., Flutter / Swift <Prefix>Colors (default: the slug)
  --targets platforms developers build it in, comma-separated: ${TARGETS.join(', ')} (asked for when missing;
            without a terminal ${USES.web}, for the web; for phones ${USES.phones})`)
  process.exit(0)
}

const fail = (msg) => {
  console.error(`\n${cli()} init: ${msg}\n`)
  process.exit(1)
}

const workspace = process.cwd()
const dest = join(workspace, 'design')
if (existsSync(dest)) fail(`design/ already exists in ${workspace}. Start it with:  ${cli()} dev`)
if (workspace === ROOT || workspace.startsWith(ROOT + '/')) fail('run this in a workspace (your PRD folder), not inside the studio install.')

// ---- the name ----
let name = positional[0]?.trim()
if (!name) {
  if (!process.stdin.isTTY) {
    console.error(`\n${cli()} init: the project needs a name, and none was given.\nAsk the user what the project should be called, then run:  specbeacon init <name>\n`)
    process.exit(2)
  }
  name = await ask('What is the project called? ').catch(() => fail('cancelled. Nothing was created.'))
  if (!name) fail('no name given.')
}
// letters keep their place without their marks: "Cà phê" gives ca-phe
const words = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, (d) => (d === 'đ' ? 'd' : 'D')).split(/[^a-zA-Z0-9]+/).filter(Boolean)
const slug = words.join('-').toLowerCase()
if (!/^[a-z][a-z0-9-]{1,29}$/.test(slug)) fail(`"${name}" is not a usable project name: use 2 to 30 letters, digits or hyphens, starting with a letter.`)
const title = opt('title') ?? (/[\p{Lu}\s]/u.test(name) ? name.trim().replace(/\s+/g, ' ') : words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' '))
if (/["'\\`$<>{}]/.test(title)) fail(`the title "${title}" has a character that cannot go into the project files (" ' \\ \` $ < > { }); pass another with --title.`)
const prefix = opt('prefix') ?? slug
let use = flag('targets') || inTerminal() ? undefined : 'web'
while (!flag('targets') && !use) {
  const said = await ask('What is it for: the web, phones or both? [web] ').catch(() => fail('cancelled. Nothing was created.'))
  use = Object.keys(USES).find((k) => k.startsWith(said.toLowerCase())) // Enter is the first, the web
}
const targets = (use ? USES[use].join(',') : opt('targets') ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
const unknown = targets.filter((t) => !TARGETS.includes(t))
if (unknown.length || !targets.length) fail(`unknown target ${unknown.join(', ') || '(none)'}: use ${TARGETS.join(', ')}.`)
if (!/^[a-z][a-z0-9-]*$/.test(prefix)) fail(`the token prefix "${prefix}" must be lowercase letters, digits and hyphens, starting with a letter.`)

// what this command may write, so that a first commit holds only the files it made
const mine = ['design', 'AGENTS.md', 'CLAUDE.md', '.gitignore', '.mcp.json', '.kiro/settings/mcp.json', 'opencode.json'].filter((f) => !existsSync(join(workspace, f)))

const template = join(ROOT, 'templates', 'project')
if (!existsSync(template)) fail('templates/project is missing from the studio install.')

// ---- copy the template, filling in the name, the title and the token prefix ----
const prompts = readFileSync(join(ROOT, 'templates', 'workspace', 'prompts.md'), 'utf8').trim()
const fill = (s) => s.replaceAll('["__TARGETS__"]', JSON.stringify(targets)).replaceAll('__PROMPTS__', prompts).replaceAll('__NAME__', slug).replaceAll('__TITLE__', title).replaceAll('__PREFIX__', prefix)
// the starter is drawn for a phone; a design that is only for the web starts with pages instead
const PAGES = [
  ["platform: 'mobile'", "platform: 'web'"],
  ['Mobile · App', 'Web · App'],
  ['mobile-', 'desktop-'],
  ['390 wide', '1280 wide'],
  ['width: 390', 'width: 1280'],
  ['minHeight: 844', 'minHeight: 800'],
  ["padding: '64px 24px 40px'", "padding: '64px max(24px, 50% - 220px) 40px'"],
  ['padding 64 / 24 / 40', 'padding 64 / 40 around a column of 440 in the middle'],
  ["justifyContent: 'space-between'", "justifyContent: 'center'"],
  ['pinned to the bottom', 'below it'],
  ["look: 'Phone'", "look: 'Web'"],
  ["look: 'Small phone'", "look: 'Phone'"],
]
const phone = targets.some((t) => ['react-native', 'flutter', 'swift'].includes(t))
const draw = (s) => (phone ? s : PAGES.reduce((text, [from, to]) => text.replaceAll(from, to), s))
const copy = (from, to) => {
  mkdirSync(to, { recursive: true })
  for (const f of readdirSync(from)) {
    const a = join(from, f)
    const b = join(to, f)
    if (statSync(a).isDirectory()) copy(a, b)
    else writeFileSync(b, draw(fill(readFileSync(a, 'utf8'))))
  }
}
try {
  copy(template, dest)
  writeFileSync(join(dest, '.gitignore'), 'tsconfig.json\n')
  const t = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-tokens.mjs')], { cwd: workspace, stdio: 'inherit', env: { ...process.env, STUDIO_PROJECT_DIR: dest } })
  if (t.status !== 0) throw new Error('the token build failed')
  writeWorkspaceTsconfig(dest)
} catch (e) {
  rmSync(dest, { recursive: true, force: true })
  fail(`${e.message}. Nothing was created.`)
}

// ---- workspace files: the design rules for agents, and the studio's build folder ignored ----
const changed = []
const rules = updateRules(workspace, dest)
if (rules.status !== 'unchanged') changed.push({ created: 'AGENTS.md (created)', added: 'AGENTS.md (design rules added)', updated: 'AGENTS.md (design rules updated)' }[rules.status])
const claude = reachClaude(workspace)
if (claude) changed.push(`CLAUDE.md (${claude}: @AGENTS.md, so that Claude Code reads the design rules)`)
// the developer stack: today's releases of each target's libraries, pinned in studio.json
console.log('Looking up the current releases for the developer stack...')
const stack = await initStack(dest, targets)
changed.push(`design/studio.json (stack: ${stackLines(stack.stack, targets).map((l) => l.split(':')[0]).join(', ')})`)
if (stack.missing.length) console.warn(`  could not look up: ${stack.missing.join(', ')} (offline?). Later: ${cli()} stack --refresh`)
// the studio's MCP server for agents in this workspace (Claude Code, Kiro, opencode)
for (const l of setupMcp(workspace)) changed.push(l)
const ignore = join(workspace, '.gitignore')
if (!existsSync(ignore) || !/^\.design-studio\/?$/m.test(readFileSync(ignore, 'utf8'))) {
  appendFileSync(ignore, `${existsSync(ignore) && !readFileSync(ignore, 'utf8').endsWith('\n') ? '\n' : ''}.design-studio/\n`)
  changed.push('.gitignore (.design-studio/)')
}

const samples = [
  ['Create a concept', 'Create a concept for <feature> from <path to the PRD>. Two pages: the form and a confirmation. Use only the tokens.'],
  ['Confirm and design', 'The <feature> concept is confirmed. Create the design screens from it: every state, notes, fake data and the prototype flow.'],
  ['Create a design', 'Read <PRD path> and design the <module>: every screen with its states, notes for developers and one flow through the main journey.'],
  ['Create a page', 'Add a page "<Settings>" to the App file: <what is on it>, with notes and a hotspot from Home.'],
  ['Create a subpage', 'Add a subpage "<Change password>" to <Settings>, opened from its row, with back. Add it to the flow and give it a spec.'],
]
  .map(([t, p]) => `  ${t}:\n    > ${p}`)
  .join('\n')

console.log(`
Created ${relative(workspace, dest)}/  (${title}, token prefix "${prefix}", targets ${targets.join(", ")}, Flutter / Swift types ${prefix.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')}Colors, ...)
${changed.map((c) => `  updated ${c}`).join('\n')}
${use && !inTerminal() ? `\nMade for the web, because nothing said otherwise. For phones, delete design/ and run this again with  --targets ${USES.phones}\n` : ''}
Next:
  1. ${cli()} dev                    the studio opens on the starter (an example Welcome / Home flow)
  2. edit design/tokens.json           the starter values are placeholders: put the brand's colours, type, spacing, radius, shadows (${cli()} tokens)
  3. build screens in design/screens, frames in screens/frames.tsx, flows in flows.ts, prototypes in prototypes/
  4. delete the example (screens/Example.*) once the first real screen is in
  5. ${cli()} typecheck
  6. commit design/, then ${cli()} publish   your team opens it at https://studio.tnodes.com; ${cli()} browse opens it for you
  Agents: restart them to load the studio's MCP tools (Claude Code asks once to approve the project's server).

Your design stays on this computer until you run  ${cli()} publish  or  ${cli()} deploy. Your coding agent sends what it reads to its own provider.
What is sent, and when: https://studio.tnodes.com/docs/where

Sample prompts to give your agent (more in design/README.md):
${samples}
`)

const made = mine.filter((f) => existsSync(join(workspace, f)))
const message = `Start the design of ${title}`
if (inTerminal()) await offerRepository(workspace, made, message, ask).catch((e) => fail(e.message))
else if (!git(workspace, 'rev-parse', '--git-dir')) console.log(`Publishing needs git, and this folder has no repository. Run:\n  git init\n  git add ${made.join(' ')}\n  git commit -m "${message}"\n`)
