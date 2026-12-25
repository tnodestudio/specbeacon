import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, before, test } from 'node:test'
import { ROOT } from '../scripts/project.mjs'

// a folder without design/: a command that ran instead of printing the help stops there
let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds-help-'))
})
after(() => rmSync(dir, { recursive: true, force: true }))

for (const args of [['dev', '--help'], ['mcp', '--help'], ['mcp', '--url', 'https://x.example', '-h'], ['tokens', '--help'], ['deploy', '-h'], ['publish', '--help'], ['browse', '--help'], ['status', '-h'], ['init', '--help'], ['help'], ['--help']])
  test(`${args.join(' ')} prints the usage and runs nothing`, () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'design-studio.mjs'), ...args], { cwd: dir, encoding: 'utf8', timeout: 10_000, input: '' })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^specbeacon <command>/)
    assert.equal(existsSync(join(dir, 'design')), false)
  })

// A person reads the name they typed. Each bin is started by its own path, as npm's symlinks and Windows shims do.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['STUDIO_PROJECT_DIR', 'PROJECT', 'SPECBEACON_CALLED_AS'].includes(k)))
const { bin } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
for (const [says, other] of [['sb', 'specbeacon'], ['specbeacon', 'sb']])
  test(`called as ${says}: help, errors and hints say ${says}, what is for an agent says specbeacon`, () => {
    const ws = join(dir, `${says}-ws`)
    mkdirSync(join(ws, 'design'), { recursive: true })
    writeFileSync(join(ws, 'design', 'studio.json'), JSON.stringify({ title: "Kid$' Shop" }))
    // the name an outer run left in the environment does not count
    const run = (args, cwd = ws) => spawnSync(process.execPath, [join(ROOT, bin[says]), ...args], { cwd, encoding: 'utf8', timeout: 20_000, input: '', env: { ...clean, SPECBEACON_CALLED_AS: other } })
    assert.match(run(['help']).stdout, says === 'sb' ? /^sb <command>, short for specbeacon <command>\n/ : /^specbeacon <command>, or sb <command> for short\n/)
    assert.match(run(['nope']).stderr, new RegExp(`^${says}: unknown command "nope"`))
    // typecheck is started as a script of its own, in a folder that has design/ but no project
    assert.match(run(['typecheck']).stderr, new RegExp(`\\(${says} init\\)`))
    // what an agent reads or is given to run is written the same whoever ran the command (`sb` is also Storybook's)
    const rules = run(['update-rules'])
    assert.equal(rules.status, 0, rules.stderr)
    const written = readFileSync(join(ws, 'AGENTS.md'), 'utf8')
    assert.ok(written.includes("Kid$' Shop"))
    assert.match(written, /specbeacon (dev|init|publish)/)
    assert.doesNotMatch(written, /\bsb (dev|init|publish|check)\b/)
    // init without a terminal has no name to ask for and tells the agent what to run
    const empty = join(dir, `${says}-empty`)
    mkdirSync(empty)
    assert.match(run(['init'], empty).stderr, /then run:  specbeacon init <name>/)
    // the line for a developer's agent after an upload; npx is a stand-in, so nothing reaches Cloudflare
    const stubs = join(ws, 'stubs')
    mkdirSync(join(ws, '.design-studio', 'dist'), { recursive: true })
    mkdirSync(stubs)
    writeFileSync(join(stubs, 'npx'), '#!/bin/sh\n', { mode: 0o755 })
    const deployed = spawnSync(process.execPath, [join(ROOT, 'scripts', 'deploy.mjs'), 'upload', '--project', 'x'], { encoding: 'utf8', timeout: 20_000, env: { ...clean, SPECBEACON_CALLED_AS: says, STUDIO_PROJECT_DIR: join(ws, 'design'), PATH: `${stubs}${delimiter}${clean.PATH}` } })
    assert.match(deployed.stdout, /Developers' agents: specbeacon mcp --url /, deployed.stderr)
  })
