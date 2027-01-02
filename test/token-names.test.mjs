// Token names that are no identifiers ("2xl", "default") still give code that compiles (scripts/build-tokens.mjs)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import ts from 'typescript'
import { ROOT } from '../scripts/project.mjs'

const dir = mkdtempSync(join(tmpdir(), 'ds-names-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('names that start with a digit or are keywords: quoted in TypeScript, with a $ in Dart', () => {
  const px = (v) => ({ $type: 'dimension', $value: v })
  writeFileSync(join(dir, 'studio.json'), JSON.stringify({ title: 'Acme', prefix: 'acme', targets: ['nextjs', 'react-native', 'flutter'] }))
  writeFileSync(join(dir, 'project.ts'), 'export {}\n')
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ color: { default: { $type: 'color', $value: '#112233' } }, radius: { large: px('10px'), '2xl': px('18px') } }))
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-tokens.mjs')], { env: { ...process.env, STUDIO_PROJECT_DIR: dir }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const read = (f) => readFileSync(join(dir, 'generated', f), 'utf8')
  for (const f of ['tokens.ts', 'tokens.native.ts']) {
    assert.deepEqual(ts.transpileModule(read(f), { reportDiagnostics: true }).diagnostics.map((d) => d.messageText), [], f)
    assert.match(read(f), /^ {2}large: 10,\n {2}'2xl': 18,$/m)
  }
  assert.match(read('tokens.dart'), /static const double \$2xl = 18;/)
  assert.match(read('tokens.dart'), /static const \$default = Color/)
  const token = JSON.parse(read('tokens.index.json')).find((t) => t.cssVar === '--acme-radius-2xl')
  assert.deepEqual([token.js, token.dart], ["radius['2xl']", 'AcmeRadius.$2xl'])
})
