import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { projectIcon } from '../scripts/project.mjs'

let dir
const settings = (s) => writeFileSync(join(dir, 'studio.json'), JSON.stringify(s))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds-icon-'))
  mkdirSync(join(dir, 'assets'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("without an icon setting the studio's own icon is used", () => {
  settings({ title: 'Acme' })
  const icon = projectIcon(dir)
  assert.ok(existsSync(icon.file))
  assert.equal(icon.type, 'image/png')
  assert.equal(icon.problem, undefined)
})

test("studio.json icon replaces it with the project's logo", () => {
  writeFileSync(join(dir, 'assets', 'logo.svg'), '<svg/>')
  settings({ icon: 'assets/logo.svg' })
  assert.deepEqual(projectIcon(dir), { file: join(dir, 'assets', 'logo.svg'), type: 'image/svg+xml' })
})

test("a missing file or one that is not an image falls back to the studio's icon and says why", () => {
  const studio = projectIcon(dir).file
  settings({ icon: 'assets/gone.png' })
  assert.equal(projectIcon(dir).file, studio)
  assert.match(projectIcon(dir).problem, /assets\/gone\.png does not exist/)
  settings({ icon: 'studio.json' })
  assert.equal(projectIcon(dir).file, studio)
  assert.match(projectIcon(dir).problem, /is not an image/)
})
