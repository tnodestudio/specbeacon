import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { reachClaude } from '../scripts/update-rules.mjs'

let top, ws
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'rules-'))
  ws = join(top, 'app')
  mkdirSync(ws)
  writeFileSync(join(ws, 'AGENTS.md'), 'rules')
})
afterEach(() => rmSync(top, { recursive: true, force: true }))
const put = (path, text) => {
  mkdirSync(dirname(join(top, path)), { recursive: true })
  writeFileSync(join(top, path), text)
}
const own = () => readFileSync(join(ws, 'CLAUDE.md'), 'utf8')

test('without a CLAUDE.md Claude Code reads AGENTS.md itself, and nothing is written', () => {
  assert.equal(reachClaude(ws), null)
  assert.ok(!existsSync(join(ws, 'CLAUDE.md')))
})

test('a CLAUDE.md gets one line at its end, once', () => {
  put('app/CLAUDE.md', '# Shop\nUse pnpm. See AGENTS.md.')
  assert.equal(reachClaude(ws, { dryRun: true }), 'one line added')
  assert.equal(own(), '# Shop\nUse pnpm. See AGENTS.md.')
  assert.equal(reachClaude(ws), 'one line added')
  assert.equal(own(), '# Shop\nUse pnpm. See AGENTS.md.\n\n@AGENTS.md\n')
  assert.equal(reachClaude(ws), null)
})

for (const path of ['CLAUDE.md', 'app/.claude/CLAUDE.md', 'app/CLAUDE.local.md'])
  test(`${path} alone also keeps Claude Code from AGENTS.md, so the workspace gets a CLAUDE.md`, () => {
    put(path, 'Use pnpm.')
    assert.equal(reachClaude(ws), 'created')
    assert.equal(own(), '@AGENTS.md\n')
    assert.equal(readFileSync(join(top, path), 'utf8'), 'Use pnpm.')
  })

test('a file that imports AGENTS.md already is enough, and one that imports another AGENTS.md is not', () => {
  put('app/.claude/CLAUDE.md', 'Read @../AGENTS.md first.')
  assert.equal(reachClaude(ws), null)
  put('app/.claude/CLAUDE.md', '@AGENTS.md')
  put('app/CLAUDE.md', '@../AGENTS.md')
  assert.equal(reachClaude(ws), 'one line added')
  assert.equal(own(), '@../AGENTS.md\n\n@AGENTS.md\n')
})
