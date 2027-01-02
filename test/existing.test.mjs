// `specbeacon init` where there is an app already: what it finds, and that the user decides where the design starts
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { findExisting, fromCode } from '../scripts/existing.mjs'
import { ROOT } from '../scripts/project.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'ds-existing-'))
after(() => rmSync(tmp, { recursive: true, force: true }))
let n = 0
/** A workspace with these files ({ path: text or JSON }). */
const workspace = (files) => {
  const ws = join(tmp, `ws${n++}`)
  mkdirSync(ws)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(ws, path)), { recursive: true })
    writeFileSync(join(ws, path), typeof body === 'string' ? body : JSON.stringify(body))
  }
  return ws
}
const init = (cwd, ...args) => spawnSync(process.execPath, [join(ROOT, 'bin', 'design-studio.mjs'), 'init', ...args], { cwd, encoding: 'utf8', input: '' })
const NEXT = {
  'package.json': { dependencies: { next: '^15.1.0', react: '19.0.0' } },
  'node_modules/next/package.json': { version: '15.3.2' },
  'node_modules/other/theme.css': '',
  'app/globals.css': ':root { --primary: #123456 }',
  'app/page.tsx': '',
  'components/ui/button.tsx': '',
  'public/logo.svg': '',
}

test('a folder with no app gives nothing: documents, a server, a Dart package, a script', () => {
  assert.equal(findExisting(workspace({})), null)
  assert.equal(
    findExisting(workspace({ 'prd/login.md': '# Login', 'package.json': { dependencies: { express: '5.0.0' } }, 'tool/pubspec.yaml': 'name: tool\ndependencies:\n  path: ^1.9.0\n', 'run.swift': 'import Foundation\n', 'bad/package.json': '{' })),
    null,
  )
})

test('a Next.js app: its installed versions, and where its design lives', () => {
  const found = findExisting(workspace(NEXT))
  assert.deepEqual(found, {
    apps: [{ dir: '', target: 'nextjs' }],
    targets: ['nextjs'],
    stack: { nextjs: { framework: 'next@15.3.2', react: 'react@19.0.0' } },
    styles: ['app/globals.css'],
    components: ['components'],
    screens: ['app'],
    assets: ['public'],
  })
  assert.match(fromCode(found, 'Shop'), /- `app\/globals\.css`/)
  assert.match(fromCode(found, 'Shop'), /`\.\.\.componentFrames` to `masterFrames` in `master\/index\.ts`/)
})

test('each platform of a repository is found once, and the ios folder of a phone app is not an app', () => {
  const found = findExisting(
    workspace({
      'package.json': { private: true },
      'apps/admin/package.json': { dependencies: { vue: '^3.5.1' }, devDependencies: { vite: 'catalog:' } },
      'apps/rn/package.json': { dependencies: { react: '19.0.0', 'react-native': '0.80.1' } },
      'apps/rn/ios/AppDelegate.swift': 'import UIKit\n',
      'mobile/pubspec.yaml': 'environment:\n  flutter: ">=3.24.0"\ndependencies:\n  flutter:\n    sdk: flutter\n  go_router: ^14.2.0\n',
      'mobile/lib/theme/app_colors.dart': '',
      'native/mac/App.xcodeproj/project.pbxproj': '',
      'native/mac/App/Main.swift': 'import SwiftUI\n',
    }),
  )
  assert.deepEqual(found.apps, [
    { dir: 'mobile', target: 'flutter' },
    { dir: 'apps/admin', target: 'react' },
    { dir: 'apps/rn', target: 'react-native' },
    { dir: 'native/mac', target: 'swift' },
  ])
  assert.deepEqual(found.stack.react, { framework: 'vue@3.5.1', build: 'vite' })
  assert.deepEqual(found.stack['react-native'], { framework: 'react-native@0.80.1' })
  assert.deepEqual(found.stack.flutter, { framework: 'flutter@3.24.0', navigation: 'go_router@14.2.0' })
  assert.deepEqual(found.styles, ['mobile/lib/theme/app_colors.dart'])
})

test('a site without a framework is for the web', () => {
  const found = findExisting(workspace({ 'manage.py': '', 'static/site.css': '' }))
  assert.deepEqual([found.targets, found.stack, found.styles], [['react'], {}, ['static/site.css']])
})

test('without a terminal init creates nothing until the user has decided', () => {
  const ws = workspace(NEXT)
  const r = init(ws, 'Joe Shop', '--prefix', 'joe')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /nextjs in this folder[\s\S]*Ask the user/)
  assert.ok(r.stderr.includes('specbeacon init "Joe Shop" --prefix joe --from-code'), r.stderr)
  assert.match(init(ws).stderr, /init <name>[\s\S]*Ask the user whether/) // both questions at once
  assert.equal(init(ws, 'Shop', '--from-code', '--starter').status, 1)
  assert.equal(existsSync(join(ws, 'design')), false)
  assert.match(init(workspace({}), 'Shop', '--from-code').stderr, /no app found/)
})

test('--from-code takes the platforms and versions of the code; --starter and --targets are obeyed', () => {
  const read = (ws) => JSON.parse(readFileSync(join(ws, 'design', 'studio.json'), 'utf8'))
  const ws = workspace(NEXT)
  const r = init(ws, 'Shop', '--from-code')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual([read(ws).targets, read(ws).stack], [['nextjs'], { nextjs: { framework: 'next@15.3.2', react: 'react@19.0.0' } }])
  assert.match(r.stdout, /Read design\/FROM-CODE\.md/)
  // the app's colour is in the tokens and in the CSS that the Foundations pages are drawn with
  assert.match(r.stdout, /tokens\.json has 1 colour from its CSS/)
  assert.match(readFileSync(join(ws, 'design', 'generated', 'tokens.css'), 'utf8'), /--shop-color-primary-normal: #123456;[\s\S]*--shop-color-app-primary: #123456;/)
  assert.match(readFileSync(join(ws, 'design', 'FROM-CODE.md'), 'utf8'), /existing design of Shop/)
  const starter = workspace(NEXT)
  assert.equal(init(starter, 'Shop', '--starter').status, 0)
  assert.deepEqual([read(starter).targets, existsSync(join(starter, 'design', 'FROM-CODE.md'))], [['react'], false])
  const phones = workspace(NEXT)
  assert.equal(init(phones, 'Shop', '--from-code', '--targets', 'flutter').status, 0)
  assert.deepEqual(read(phones).targets, ['flutter'])
})
