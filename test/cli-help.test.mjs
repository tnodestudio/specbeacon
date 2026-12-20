import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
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
