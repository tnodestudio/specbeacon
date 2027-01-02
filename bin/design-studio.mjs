#!/usr/bin/env node
// specbeacon, or sb for short: install once (npm link in the studio repo), run in any workspace.
//   specbeacon init [name]           create design/ in this workspace
//   specbeacon dev [--port N]        the studio on http://localhost:5173
//   specbeacon build                 static site in .design-studio/dist
//   specbeacon tokens                regenerate design/generated from design/tokens.json
//   specbeacon typecheck             tsc over design/
//   specbeacon check [--only flows,links] [--match <text>] [--fix]   types, flows, prototypes, frame heights, looks, links
//   specbeacon deploy [--project <cloudflare-pages-project>]   build, then upload (only when you run it)
//   specbeacon publish [--note <text>] [--project <id>] [--branch <name>] [--end-approvals]   build, then publish to your team at the hosted studio,
//                                    https://studio.tnodes.com (only when you run it; the first time, in a terminal, it
//                                    signs in and lets you pick or create the project)
//   specbeacon browse                open this design's project at the hosted studio
//   specbeacon browse dev [--port N] open the studio on this computer, and run it if it is not running
//   specbeacon status                who is signed in there, and the approvals and comments of this branch's newest version
//   specbeacon login, logout         sign in to the hosted studio in the browser, or out of it
//   specbeacon mcp                   the studio's MCP server (stdio) for agents, on this workspace's design/
//   specbeacon mcp --url <site>      the MCP server on a deployed studio (for developers; STUDIO_PASSWORD, STUDIO_USER in env)
//   specbeacon drift [--prd <path>] [--json]   specs whose PRD sections changed since they were written
//   specbeacon drift --upgrade       add section hashes to the sources recorded before 0.31
//   specbeacon setup-mcp             register the MCP server for Claude Code, Kiro and opencode in this workspace
//   specbeacon stack [--refresh]     the developer stack (libraries and versions); --refresh looks up newer releases
//   specbeacon update-rules          refresh the design rules in this workspace's AGENTS.md (after a studio update)
//   specbeacon update                install the newest version (from npm; in a git clone, git pull + npm install), then show what changed (RELEASE.md)
//   specbeacon --version
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ROOT, findWorkspaceProject, outDir, resolveDep, viteConfig } from '../scripts/project.mjs'
import { writeWorkspaceTsconfig } from '../scripts/typecheck.mjs'
import { CALLED_AS, cli } from '../scripts/cli-name.mjs'

// the name this command was called by, for every hint printed here and by the scripts it starts (scripts/cli-name.mjs)
process.env[CALLED_AS] = globalThis.specbeaconCalledAs ?? 'specbeacon'

const [cmd, ...rest] = process.argv.slice(2)
const script = (f) => join(ROOT, 'scripts', f)
const node = (file, args = [], env = {}) => {
  const r = spawnSync(process.execPath, [file, ...args], { stdio: 'inherit', cwd: ROOT, env: { ...process.env, ...env } })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
/** The server for agents. A file that one asks for is saved where it was started, and not in the install. */
const mcp = (env) => node(script('studio-mcp.mjs'), [], { ...env, STUDIO_SAVE_DIR: process.cwd() })
const usage = `${cli() === 'sb' ? 'sb <command>, short for specbeacon <command>' : 'specbeacon <command>, or sb <command> for short'}

  init [name]      create design/ in this workspace (asks for the name when none is given;
                   --targets nextjs or react-native,flutter says what it is built with). Where there is an app already,
                   it asks whether to start from its design (--from-code) or from the starter (--starter)
  dev [--port N]   run the studio
  build            build the static site (.design-studio/dist)
  tokens           regenerate design/generated from design/tokens.json
  typecheck        typecheck design/
  check            everything that can break without a type error: every flow hotspot, every branch and button of the
                   interactive prototypes, frame heights (--fix corrects them), looks of a screen that nothing tells
                   apart, and studio links in the PRDs and specs; and the typecheck. --only
                   types,flows,prototypes,heights,looks,links for some, --match <text> for one feature, --json for agents
  deploy           publish to Cloudflare Pages behind a password (logs in, creates the project and sets the password
                   when needed; project: "deploy" in design/studio.json, --project <name> to override)
  publish          build, then publish to your team at the hosted studio, https://studio.tnodes.com. The first time, in a
                   terminal, it signs in and lets you pick or create the project (kept as "publish" in
                   design/studio.json; --project <id> to override; in CI, a project token in STUDIO_TOKEN).
                   --note "<what changed>" describes the version for the team (default: the commit's subject).
                   It stops when the design's code could not be run, or none of its frames can be told apart from a
                   changed one, because such a version ends every approval of the branch; --end-approvals publishes
                   it anyway
  browse           open this design's project at the hosted studio
  browse dev       open the studio on this computer, and run it if it is not running (--port N)
  status           who is signed in to the hosted studio, and the approvals and comments of this branch's newest version
  login, logout    sign in to the hosted studio in the browser, or out of it
  mcp              the studio's MCP server for agents (stdio), on this workspace's design/
  mcp --url <site> the MCP server on a deployed studio, for developers (password in STUDIO_PASSWORD; user name in
                   STUDIO_USER when the site gives each person their own)
  drift            specs whose PRD sections changed since they were written (--prd <path> for one PRD, --json for
                   agents; --upgrade once: adds section hashes to the sources recorded before 0.31)
  setup-mcp        register the MCP server in this workspace (.mcp.json for Claude Code, .kiro/settings/mcp.json for Kiro,
                   opencode.json for opencode)
  stack            the developer stack per target (studio.json "stack"); --refresh looks up newer releases (--yes applies)
  update-rules     refresh the design rules in this workspace's AGENTS.md to this studio version (--dry-run to preview)
  update           install the newest version and show what changed (npm install -g; in a git clone of the studio, git
                   pull and npm install). dev and publish say when there is one: they ask npm at most once a day, only
                   in a terminal, and not with STUDIO_NO_UPDATE_CHECK=1
  --version        the installed studio version`

const stop = (e) => {
  console.error(`\n${cli()} ${cmd}: ${e.message}\n`)
  process.exit(1)
}

// also after a command (specbeacon dev --help): the help only, the command does not run
if (!cmd || cmd === 'help' || process.argv.slice(2).some((a) => a === '-h' || a === '--help')) {
  console.log(usage)
  process.exit(0)
}
if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
  console.log(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version)
  process.exit(0)
}
if (cmd === 'update') {
  const r = spawnSync(process.execPath, [script('update.mjs')], { stdio: 'inherit', cwd: ROOT })
  process.exit(r.status ?? 1)
}
if (cmd === 'login' || cmd === 'logout') {
  const account = await import('../scripts/account.mjs')
  const said = await account[cmd]().catch(stop)
  console.log(said ?? `Publish with  ${cli()} publish`)
  process.exit(0)
}
if (cmd === 'status' || (cmd === 'browse' && rest[0] !== 'dev')) {
  if (cmd === 'browse' && rest.length) stop(new Error(`there is no "${rest.join(' ')}" to open. Use  ${cli()} browse  or  ${cli()} browse dev`))
  const hosted = await import('../scripts/hosted.mjs')
  const dir = findWorkspaceProject()
  if (cmd === 'browse') hosted.browse(dir)
  else console.log(await hosted.status(dir).catch(stop))
  process.exit(0)
}
if (cmd === 'init') {
  // runs in the current directory
  const r = spawnSync(process.execPath, [script('init.mjs'), ...rest], { stdio: 'inherit', cwd: process.cwd() })
  process.exit(r.status ?? 1)
}

const known = ['dev', 'browse', 'build', 'tokens', 'typecheck', 'check', 'deploy', 'publish', 'mcp', 'setup-mcp', 'update-rules', 'stack', 'drift']
if (!known.includes(cmd)) {
  console.error(`${cli()}: unknown command "${cmd}".\n\n${usage}`)
  process.exit(1)
}
if (cmd === 'mcp' && rest.includes('--url')) {
  // remote: a deployed studio; no design/ folder needed
  const url = rest[rest.indexOf('--url') + 1]
  if (!url || !/^https?:\/\//.test(url)) {
    console.error(`${cli()} mcp --url <https://your-design.pages.dev>: give the deployed studio's address.`)
    process.exit(1)
  }
  mcp({ STUDIO_URL: url, STUDIO_REMOTE: '1' })
  process.exit(0)
}
const dir = findWorkspaceProject()
if (!dir) {
  console.error(`${cli()}: no design/ folder in this directory or its parents. Run  ${cli()} init  in the workspace first.`)
  process.exit(1)
}
const env = { STUDIO_PROJECT_DIR: dir }
const vite = resolveDep('vite', 'bin/vite.js')
const build = (extra = {}) => {
  node(script('build-tokens.mjs'), [], env)
  node(script('typecheck.mjs'), [], env)
  node(vite, ['build', '--config', viteConfig(dir)], { ...env, ...extra })
}
if (cmd === 'drift') {
  // a path is relative to where the command runs; the report itself works from the workspace
  const at = rest.indexOf('--prd') + 1
  const args = rest.map((a, i) => (at && i === at && !a.startsWith('--') ? resolve(a) : a))
  node(script('spec-source.mjs'), args, env)
  process.exit(0)
}
if (cmd === 'stack') {
  const { targetsInUseIn } = await import('../scripts/project.mjs')
  const r = spawnSync(process.execPath, [script('stack.mjs'), dir, ...rest, targetsInUseIn(dir).join(',')], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
if (cmd === 'update-rules') {
  const r = spawnSync(process.execPath, [script('update-rules.mjs'), dirname(dir), dir, ...rest], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
if (cmd === 'setup-mcp') {
  const r = spawnSync(process.execPath, [script('setup-mcp.mjs'), dirname(dir), ...rest], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
if (cmd === 'tokens') node(script('build-tokens.mjs'), [], env)
else if (cmd === 'typecheck') node(script('typecheck.mjs'), [], env)
else if (cmd === 'check') node(script('check.mjs'), rest, env)
else if (cmd === 'dev' || cmd === 'browse') {
  const port = rest.includes('--port') ? [rest[rest.indexOf('--port') + 1]] : []
  if (cmd === 'browse') {
    const { openBrowser } = await import('../scripts/account.mjs')
    const { runningStudio } = await import('../scripts/hosted.mjs')
    const url = await runningStudio(dir, ...port)
    if (url) {
      console.log(url)
      openBrowser(url)
      process.exit(0)
    }
  }
  node(script('build-tokens.mjs'), [], env)
  writeWorkspaceTsconfig(dir) // keeps the editor's paths current
  node(vite, ['--config', viteConfig(dir), ...port.flatMap((p) => ['--port', p]), ...(cmd === 'browse' ? ['--open'] : [])], env)
} else if (cmd === 'build') build()
else if (cmd === 'deploy') {
  // login, Pages project and password first (nothing is built or uploaded when they are missing), then build, then upload
  node(script('deploy.mjs'), ['preflight', ...rest], env)
  build()
  node(script('deploy.mjs'), ['upload', ...rest], env)
} else if (cmd === 'publish') {
  // sign-in, project and commit first (nothing is built when one is missing), then build, then upload
  const { preparePublish, publish } = await import('../scripts/publish.mjs')
  const { ask, inTerminal } = await import('../scripts/ask.mjs')
  const plan = await preparePublish(dir, rest, { ask: inTerminal() ? ask : undefined }).catch(stop)
  process.env.STUDIO_PROJECT_DIR = dir // outDir() reads it
  const { addShots } = await import('../scripts/shots.mjs')
  const file = join(dirname(outDir()), 'report.json') // what the build says of the frames
  rmSync(file, { force: true })
  build({ STUDIO_BUILD_REPORT: file })
  const report = JSON.parse(readFileSync(file, 'utf8'))
  const { newVersion } = await import('../scripts/new-version.mjs')
  const news = newVersion() // asked during the upload, so that nobody waits for it
  console.log(`\nPublished: ${await publish(plan, outDir(), { report, shots: addShots }).catch(stop)}`)
  const line = await news
  if (line) console.log(`\n${line}`)
  process.exit(0) // a name that no server resolves would hold the process
} else if (cmd === 'mcp') mcp(env)
