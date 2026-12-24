// `specbeacon update`: updates the install (a git clone: git pull --ff-only + npm install; from npm: npm install -g <name>@latest) and prints the
// RELEASE.md entries newer than the version that was installed before. Existing workspaces use the new version
// at their next command; "Needs action" lines in the changelog say what to change in an existing design/ folder.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './project.mjs'
import { cli } from './cli-name.mjs'

const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' })
const version = () => JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const fail = (msg) => {
  console.error(`\n${cli()} update: ${msg}\n`)
  process.exit(1)
}
const num = (v) => v.split('.').map(Number)
const newer = (a, b) => {
  const [x, y] = [num(a), num(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const before = pkg.version
const isGit = run('git', ['rev-parse', '--show-toplevel']).stdout.trim() === ROOT
if (isGit) {
  // a clone of the studio repo (npm link)
  if (!run('git', ['remote']).stdout.trim()) fail('this checkout has no git remote. Add one (git remote add origin <url>) and push the studio there first.')
  if (run('git', ['status', '--porcelain']).stdout.trim()) fail('the studio install has uncommitted changes. Commit or stash them, then run update again.')
  if (spawnSync('git', ['pull', '--ff-only'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) fail('git pull failed (the install has local commits that are not on the remote?). Nothing was changed.')
  if (spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) fail('npm install failed.')
} else {
  // installed from npm (npm install -g)
  console.log(`updating ${pkg.name} from npm`)
  if (spawnSync('npm', ['install', '-g', `${pkg.name}@latest`], { stdio: 'inherit' }).status !== 0) fail(`npm install -g ${pkg.name}@latest failed (permissions? run it yourself).`)
}

const after = version()
if (!newer(after, before)) {
  console.log(`\nStudio ${after}: already up to date.`)
  process.exit(0)
}
console.log(`\nStudio updated: ${before} -> ${after}\n`)
let log = ''
try {
  log = readFileSync(join(ROOT, 'RELEASE.md'), 'utf8')
} catch {}
const entries = log.split(/^(?=## \d)/m).filter((e) => /^## \d/.test(e) && newer(e.match(/^## (\d+\.\d+\.\d+)/)?.[1] ?? '0.0.0', before))
console.log(entries.length ? entries.join('').trim() : 'No changelog entries for this range.')
console.log(`\nIn each workspace: ${cli()} update-rules (the design rules in AGENTS.md for this version), then restart the agent.`)
if (entries.some((e) => /needs action/i.test(e))) console.log(`\nSome entries say "Needs action": check the design/ folder of each workspace (${cli()} typecheck shows breakage).`)
