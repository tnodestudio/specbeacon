import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { writeWorkspaceTsconfig } from '../scripts/typecheck.mjs'

// the dev server reloads the page whenever design/tsconfig.json is written (Vite clears its cache), and agents run the
// typecheck after their edits: the file is written only when its content changes
test('the workspace tsconfig is written only when it changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-tsconfig-'))
  try {
    const file = join(dir, 'tsconfig.json')
    writeWorkspaceTsconfig(dir)
    const text = readFileSync(file, 'utf8')
    const old = new Date(Date.now() - 60_000)
    utimesSync(file, old, old)
    writeWorkspaceTsconfig(dir)
    assert.equal(statSync(file).mtimeMs, old.getTime())
    writeFileSync(file, '{}\n')
    writeWorkspaceTsconfig(dir)
    assert.equal(readFileSync(file, 'utf8'), text)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
