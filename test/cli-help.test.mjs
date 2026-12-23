import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

// A person reads the name they typed: through a link named sb, sb; through any other name, specbeacon.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['STUDIO_PROJECT_DIR', 'PROJECT', 'SPECBEACON_CALLED_AS'].includes(k)))
const NAMES = [['sb', 'sb'], ['specbeacon', 'specbeacon'], ['renamed', 'specbeacon']]
for (const [link, says] of NAMES)
  test(`called as ${link}: help, an unknown command and a hint of a started script say ${says}`, () => {
    const bin = join(dir, `${link}-bin`)
    mkdirSync(bin, { recursive: true })
    symlinkSync(join(ROOT, 'bin', 'design-studio.mjs'), join(bin, link))
    const run = (...args) => spawnSync(process.execPath, [join(bin, link), ...args], { cwd: dir, encoding: 'utf8', timeout: 20_000, input: '', env: clean })
    const help = run('help')
    assert.match(help.stdout, says === 'sb' ? /^sb <command>, short for specbeacon <command>\n/ : /^specbeacon <command>, or sb <command> for short\n/)
    assert.match(run('nope').stderr, new RegExp(`^${says}: unknown command "nope"`))
    // typecheck is started as a script of its own, in a folder that has design/ but no project
    mkdirSync(join(dir, `${link}-ws`, 'design'), { recursive: true })
    writeFileSync(join(dir, `${link}-ws`, 'design', 'studio.json'), '{}')
    const started = spawnSync(process.execPath, [join(bin, link), 'typecheck'], { cwd: join(dir, `${link}-ws`), encoding: 'utf8', timeout: 20_000, env: clean })
    assert.match(started.stderr, new RegExp(`\\(${says} init\\)`))
    // what an agent reads is written the same whoever ran the command (`sb` is also Storybook's)
    const rules = spawnSync(process.execPath, [join(bin, link), 'update-rules'], { cwd: join(dir, `${link}-ws`), encoding: 'utf8', timeout: 20_000, env: clean })
    assert.equal(rules.status, 0, rules.stderr)
    const written = readFileSync(join(dir, `${link}-ws`, 'AGENTS.md'), 'utf8')
    assert.match(written, /specbeacon (dev|init|publish)/)
    assert.doesNotMatch(written, /\bsb (dev|init|publish|check)\b/)
  })
