import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { ROOT, TARGETS } from '../scripts/project.mjs'
import { tokenColumns, tokenFiles } from '../scripts/frame-spec.mjs'
import { checkSpecText, specRules } from '../scripts/spec-tools.mjs'
import { DEFAULT_STACK } from '../scripts/stack.mjs'

test('hono is a target: web token files and columns, and a default stack', () => {
  assert.ok(TARGETS.includes('hono'))
  assert.deepEqual(tokenFiles(['hono']), ['tokens.css', 'tailwind.css', 'tokens.ts'])
  assert.ok(tokenColumns(['hono']).some((c) => c.key === 'tailwind'))
  assert.equal(DEFAULT_STACK.hono.framework, 'hono')
})

test('swift is a target: tokens.swift, a SwiftUI token column and a default stack', () => {
  assert.ok(TARGETS.includes('swift'))
  assert.deepEqual(tokenFiles(['swift']), ['tokens.swift'])
  assert.deepEqual(tokenColumns(['swift']), [{ key: 'swift', label: 'SwiftUI' }])
  assert.equal(DEFAULT_STACK.swift.framework, 'swift')
})

// a design/ folder with swift as its only target, built by scripts/build-tokens.mjs
const tmp = mkdtempSync(join(tmpdir(), 'ds-swift-'))
after(() => rmSync(tmp, { recursive: true, force: true }))
const design = join(tmp, 'design')
function buildSwift() {
  mkdirSync(design, { recursive: true })
  writeFileSync(join(design, 'studio.json'), JSON.stringify({ title: 'Acme', prefix: 'acme-app', targets: ['swift'] }))
  writeFileSync(join(design, 'project.ts'), 'export {}\n')
  writeFileSync(
    join(design, 'tokens.json'),
    JSON.stringify({
      color: { default: { $type: 'color', $value: '#11223380' } },
      typography: { link: { $type: 'typography', $value: { fontFamily: 'Inter', fontWeight: 600, fontSize: '15px', lineHeight: '150%', letterSpacing: '2%', textDecoration: 'UNDERLINE' } } },
      spacing: { '2xl': { $type: 'dimension', $value: '48px' } },
      shadow: { card: { $type: 'shadow', $value: [{ color: '#00000033', offsetX: '0px', offsetY: '2px', blur: '6px', spread: '2px' }] } },
      motion: {
        duration: { normal: { $type: 'duration', $value: '250ms' } },
        easing: { standard: { $type: 'cubicBezier', $value: [0.2, 0, 0, 1] } },
        transition: { pop: { $type: 'transition', $description: 'Pops in.', $value: { duration: '{motion.duration.normal}', timingFunction: '{motion.easing.standard}', delay: '50ms' } } },
      },
    }),
  )
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-tokens.mjs')], { env: { ...process.env, STUDIO_PROJECT_DIR: design }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return readFileSync(join(design, 'generated', 'tokens.swift'), 'utf8')
}

test('tokens.swift: SwiftUI values under the Flutter type prefix, names that are not Swift identifiers escaped', () => {
  const swift = buildSwift()
  assert.match(swift, /^import SwiftUI$/m)
  assert.match(swift, /static let `default` = Color\(\.sRGB, red: 0\.0667, green: 0\.1333, blue: 0\.2, opacity: 0\.502\) \/\/ #11223380/)
  assert.match(swift, /enum AcmeAppSpacing \{\n {2}static let _2xl: CGFloat = 48\n\}/)
  // blur 6px is radius 3; spread is noted, SwiftUI has none
  assert.match(swift, /AcmeAppShadow\(color: .+, radius: 3, x: 0, y: 2\), \/\/ spread 2px: not in SwiftUI/)
  assert.match(swift, /static let link = AcmeAppTextStyle\(family: "Inter", size: 15, weight: \.semibold, lineHeight: 22\.5, tracking: 0\.3, underline: true\)/)
  assert.match(swift, /static let normal: TimeInterval = 0\.25/)
  assert.match(swift, /\/\/\/ Pops in\.\n {2}static let pop = AcmeAppCurves\.standard\.animation\(duration: AcmeAppDurations\.normal\)\.delay\(0\.05\)/)
  // the inspector and the specs name tokens as in this file; only the swift target's files are written
  const index = JSON.parse(readFileSync(join(design, 'generated', 'tokens.index.json'), 'utf8'))
  assert.deepEqual(
    index.map((t) => t.swift),
    ['AcmeAppColors.`default`', 'AcmeAppText.link', 'AcmeAppSpacing._2xl', 'AcmeAppShadows.card', 'AcmeAppDurations.normal', 'AcmeAppCurves.standard', 'AcmeAppMotion.pop'],
  )
  assert.throws(() => readFileSync(join(design, 'generated', 'tokens.dart')))
})

// SwiftUI is in the macOS SDK only: elsewhere (Linux CI, or no Xcode tools) this is skipped
const swiftc = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).status === 0
test('tokens.swift compiles against SwiftUI in Swift 6 mode', { skip: !swiftc && 'no swiftc with the macOS SDK' }, () => {
  buildSwift()
  const usage = join(tmp, 'usage.swift')
  writeFileSync(
    usage,
    'import SwiftUI\n@MainActor func demo(on: Bool) -> some View {\n  Text("Hi").textStyle(AcmeAppText.link).foregroundStyle(AcmeAppColors.`default`)\n    .padding(AcmeAppSpacing._2xl).shadow(AcmeAppShadows.card).animation(AcmeAppMotion.pop, value: on)\n}\n',
  )
  const r = spawnSync('xcrun', ['swiftc', '-typecheck', '-swift-version', '6', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13`, join(design, 'generated', 'tokens.swift'), usage], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
})

test('a SwiftUI implementation note counts for the swift target', () => {
  const rules = specRules(design, ['swift'])
  assert.deepEqual(rules.implementations.map((i) => i.label), ['SwiftUI'])
  const spec = (impl) => `## API\n\nGET /x\n\n## Acceptance criteria\n\n- ok\n\n## Implementation\n\n${impl}\n`
  assert.deepEqual(checkSpecText(spec('**SwiftUI:** a List of rows.'), rules).missingImplementations, [])
  assert.deepEqual(checkSpecText(spec('### Swift\n\nA List of rows.'), rules).missingImplementations, [])
  assert.deepEqual(checkSpecText(spec('**Flutter:** a ListView.'), rules).missingImplementations, ['SwiftUI'])
})
