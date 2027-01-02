// tokens.json (DTCG-like) -> CSS variables, Flutter (Dart), SwiftUI, Tailwind v4 theme, TypeScript (web: React /
// Next.js), React Native, and a flat index for the inspector.
// Usage: node scripts/build-tokens.mjs [projectName]   (default: the active project, see scripts/project.mjs)
// The CSS variables are --<prefix>-..., the Flutter classes and Swift enums <Prefix>Colors, ...: the prefix is in
// <project>/studio.json.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { activeProject, projectDir, projectSettings, targetsInUse } from './project.mjs'

const project = process.argv[2] || activeProject()
const abs = projectDir(project) // the workspace's design/ folder, or projects/<name> of the studio repo
const dir = process.env.STUDIO_PROJECT_DIR ? 'design' : `projects/${project}` // as shown in messages and banners
const src = JSON.parse(await readFile(`${abs}/tokens.json`, 'utf8'))
const { prefix: PREFIX, dart: DART, targets: projectTargets } = projectSettings(abs)
// targets in use: the project's (studio.json) and any file's own (`targets: [...]` in project.ts). Only their token
// files are written; tokens.css and tokens.index.json always are (the studio uses them).
const used = new Set(targetsInUse(existsSync(`${abs}/project.ts`) ? readFileSync(`${abs}/project.ts`, 'utf8') : '', projectTargets))
const web = used.has('react') || used.has('nextjs') || used.has('hono')
const wants = { 'tailwind.css': web, 'tokens.ts': web, 'tokens.native.ts': used.has('react-native'), 'tokens.dart': used.has('flutter'), 'tokens.swift': used.has('swift'), 'tokens.email.json': used.has('email') }

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const camel = (parts) =>
  parts
    .map((p, i) => {
      const k = kebab(p).split('-').map((w, j) => (j === 0 && i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('')
      return i === 0 ? k : k[0].toUpperCase() + k.slice(1)
    })
    .join('')

const flat = []
const walk = (node, path) => {
  if (node && typeof node === 'object' && '$value' in node) {
    flat.push({ path, type: node.$type, value: node.$value, figma: node.$extensions?.figma?.name, description: node.$description, use: node.$extensions?.[PREFIX]?.use })
    return
  }
  for (const [k, v] of Object.entries(node)) if (!k.startsWith('$')) walk(v, [...path, k])
}
walk(src, [])

const pct = (v) => (typeof v === 'string' && v.endsWith('%') ? `${parseFloat(v) / 100}em` : v)
const shadowCss = (arr) => arr.map((s) => `${s.offsetX} ${s.offsetY} ${s.blur} ${s.spread} ${s.color}`).join(', ')
const hex8ToDart = (hex) => {
  const h = hex.replace('#', '')
  const [r, g, b, a] = h.length === 8 ? [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6), h.slice(6, 8)] : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6), 'FF']
  return `Color(0x${a}${r}${g}${b})`.toUpperCase().replace('COLOR(0X', 'Color(0x')
}
const px = (v) => parseFloat(v)
/** "{motion.duration.normal}" -> the token it points to */
const ref = (v) => (typeof v === 'string' && v.startsWith('{') ? flat.find((t) => t.path.join('.') === v.slice(1, -1)) : undefined)
const ms = (v) => parseFloat(v)
const bezier = (b) => `cubic-bezier(${b.join(', ')})`
const tokenCss = (t) => `var(--${PREFIX}-${t.path.map(kebab).join('-')})`
const DART_KEYWORDS = new Set('assert await break case catch class const continue default do else enum extends false final finally for if in is new null rethrow return super switch this throw true try var void while with yield'.split(' '))
/** A Dart identifier for a token name: "2xl" -> "$2xl", "default" -> "$default" (a leading _ would make it private to the file). */
const dartId = (s) => (/^\d/.test(s) || DART_KEYWORDS.has(s) ? `$${s}` : s)
/** A token name as a key of an object in TypeScript, and how code reaches it: "2xl" -> '2xl' and ['2xl']. */
const jsKey = (s) => (/^[a-zA-Z_$][\w$]*$/.test(s) ? s : `'${s}'`)
const jsAt = (s) => (jsKey(s) === s ? `.${s}` : `[${jsKey(s)}]`)
const dartName = (t) => `${{ duration: `${DART}Durations`, cubicBezier: `${DART}Curves` }[t.type]}.${dartId(camel(t.path.slice(2)))}`
// SwiftUI: the same type prefix as Flutter (AcmeColors, ...), as caseless enums of static lets
const SWIFT_KEYWORDS = new Set('as case catch class continue default defer do else enum extension false for func guard if import in init inout internal is let nil operator private protocol public repeat return self static struct subscript super switch throw throws true try typealias var where while Any Self Type'.split(' '))
/** A Swift identifier for a token name: "2xl" -> "_2xl", "default" -> "`default`". */
const swiftId = (s) => (/^\d/.test(s) ? `_${s}` : SWIFT_KEYWORDS.has(s) ? `\`${s}\`` : s)
const swiftColor = (hex) => {
  const h = hex.replace('#', '')
  const c = (i) => +(parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)
  return `Color(.sRGB, red: ${c(0)}, green: ${c(2)}, blue: ${c(4)}, opacity: ${h.length === 8 ? c(6) : 1})`
}
const swiftName = (t) => `${DART}${{ duration: 'Durations', cubicBezier: 'Curves' }[t.type]}.${swiftId(camel(t.path.slice(2)))}`
const swiftWeight = { 100: 'ultraLight', 200: 'thin', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'heavy', 900: 'black' }

const css = []
// TypeScript (web) and React Native modules: same export names (colors, spacing, radius, shadows, typography, fonts,
// durations, easings, motion), so a token is `colors.primaryNormal` in both; values differ where the platforms do.
const js = { colors: [], spacing: [], radius: [], shadows: [], typography: [], fonts: [], durations: [], easings: [], motion: [] }
const rn = { colors: [], spacing: [], radius: [], shadows: [], legacyShadows: [], typography: [], fonts: [], durations: [], easings: [], motion: [] }
const q = (v) => JSON.stringify(v)
/** "#RRGGBBAA" -> ["#RRGGBB", alpha 0..1] */
const splitAlpha = (hex) => {
  const h = hex.replace('#', '')
  return h.length === 8 ? [`#${h.slice(0, 6)}`, +(parseInt(h.slice(6, 8), 16) / 255).toFixed(3)] : [`#${h.slice(0, 6)}`, 1]
}
const dart = Object.fromEntries(['Colors', 'Spacing', 'Radius', 'Shadows', 'Text', 'Fonts', 'Durations', 'Curves', 'Motion'].map((k) => [`${DART}${k}`, []]))
const swift = Object.fromEntries(['Colors', 'Spacing', 'Radius', 'Shadows', 'Text', 'Fonts', 'Durations', 'Curves', 'Motion'].map((k) => [`${DART}${k}`, []]))
const tw = []
const records = []

for (const t of flat) {
  const [group, ...rest] = t.path
  const rec = { path: t.path.join('/'), type: t.type, figma: t.figma }
  const sid = swiftId(camel(t.type === 'duration' || t.type === 'cubicBezier' || t.type === 'transition' ? t.path.slice(2) : rest))
  if (t.type === 'fontFamily') {
    const name = `--${PREFIX}-font-family-${rest.map(kebab).join('-')}`
    css.push(`  ${name}: "${t.value}";`)
    dart[`${DART}Fonts`].push(`  static const ${dartId(camel(rest))} = '${t.value}';`)
    tw.push(`  --font-${rest.map(kebab).join('-')}: "${t.value}";`)
    js.fonts.push(`  ${jsKey(camel(rest))}: ${q(t.value)},`)
    rn.fonts.push(`  ${jsKey(camel(rest))}: ${q(t.value)},`)
    swift[`${DART}Fonts`].push(`  static let ${sid} = ${q(t.value)}`)
    Object.assign(rec, { cssVar: name, value: t.value, dart: `${DART}Fonts.${dartId(camel(rest))}`, swift: `${DART}Fonts.${sid}`, js: `fonts${jsAt(camel(rest))}` })
  } else if (t.type === 'color') {
    const name = `--${PREFIX}-color-${rest.map(kebab).join('-')}`
    css.push(`  ${name}: ${t.value};`)
    dart[`${DART}Colors`].push(`  static const ${dartId(camel(rest))} = ${hex8ToDart(t.value)};`)
    tw.push(`  --color-${rest.map(kebab).join('-')}: var(${name});`)
    js.colors.push(`  ${jsKey(camel(rest))}: ${q(t.value)},`)
    rn.colors.push(`  ${jsKey(camel(rest))}: ${q(t.value)},`)
    swift[`${DART}Colors`].push(`  static let ${sid} = ${swiftColor(t.value)} // ${t.value}`)
    Object.assign(rec, { cssVar: name, value: t.value, dart: `${DART}Colors.${dartId(camel(rest))}`, swift: `${DART}Colors.${sid}`, tailwind: rest.map(kebab).join('-'), js: `colors${jsAt(camel(rest))}` })
  } else if (group === 'spacing') {
    const name = `--${PREFIX}-spacing-${rest.map(kebab).join('-')}`
    css.push(`  ${name}: ${t.value};`)
    dart[`${DART}Spacing`].push(`  static const double ${dartId(camel(rest))} = ${px(t.value)};`)
    js.spacing.push(`  ${jsKey(camel(rest))}: ${px(t.value)},`)
    rn.spacing.push(`  ${jsKey(camel(rest))}: ${px(t.value)},`)
    swift[`${DART}Spacing`].push(`  static let ${sid}: CGFloat = ${px(t.value)}`)
    Object.assign(rec, { cssVar: name, value: t.value, dart: `${DART}Spacing.${dartId(camel(rest))}`, swift: `${DART}Spacing.${sid}`, js: `spacing${jsAt(camel(rest))}` })
  } else if (group === 'radius') {
    const name = `--${PREFIX}-radius-${rest.map(kebab).join('-')}`
    css.push(`  ${name}: ${t.value};`)
    dart[`${DART}Radius`].push(`  static const double ${dartId(camel(rest))} = ${px(t.value)};`)
    tw.push(`  --radius-${rest.map(kebab).join('-')}: var(${name});`)
    js.radius.push(`  ${jsKey(camel(rest))}: ${px(t.value)},`)
    rn.radius.push(`  ${jsKey(camel(rest))}: ${px(t.value)},`)
    swift[`${DART}Radius`].push(`  static let ${sid}: CGFloat = ${px(t.value)}`)
    Object.assign(rec, { cssVar: name, value: t.value, dart: `${DART}Radius.${dartId(camel(rest))}`, swift: `${DART}Radius.${sid}`, tailwind: rest.map(kebab).join('-'), js: `radius${jsAt(camel(rest))}` })
  } else if (t.type === 'shadow') {
    const name = `--${PREFIX}-shadow-${rest.map(kebab).join('-')}`
    css.push(`  ${name}: ${shadowCss(t.value)};`)
    const items = t.value
      .map((s) => `    BoxShadow(color: ${hex8ToDart(s.color)}, offset: Offset(${px(s.offsetX)}, ${px(s.offsetY)}), blurRadius: ${px(s.blur)}, spreadRadius: ${px(s.spread)}),`)
      .join('\n')
    dart[`${DART}Shadows`].push(`  static const ${dartId(camel(rest))} = <BoxShadow>[\n${items}\n  ];`)
    tw.push(`  --shadow-${rest.map(kebab).join('-')}: var(${name});`)
    js.shadows.push(`  ${jsKey(camel(rest))}: ${q(shadowCss(t.value))},`)
    // React Native 0.76+ (New Architecture) draws CSS box shadows, all layers; older versions draw one layer
    // (shadow* on iOS, elevation on Android): the middle layer of the stack is the closest single-layer look
    rn.shadows.push(`  ${jsKey(camel(rest))}: { boxShadow: ${q(shadowCss(t.value))} },`)
    const main = t.value[Math.floor((t.value.length - 1) / 2)]
    const [color, alpha] = splitAlpha(main.color)
    rn.legacyShadows.push(
      `  ${jsKey(camel(rest))}: { shadowColor: ${q(color)}, shadowOffset: { width: ${px(main.offsetX)}, height: ${px(main.offsetY)} }, shadowOpacity: ${alpha}, shadowRadius: ${+(px(main.blur) / 2).toFixed(2)}, elevation: ${Math.max(1, Math.round(px(main.blur) / 4))} },`,
    )
    // SwiftUI: radius is about half the CSS blur (as shadowRadius on iOS); it has no spread
    const layers = t.value
      .map((s) => `    ${DART}Shadow(color: ${swiftColor(s.color)}, radius: ${+(px(s.blur) / 2).toFixed(2)}, x: ${px(s.offsetX)}, y: ${px(s.offsetY)}),${px(s.spread) ? ` // spread ${s.spread}: not in SwiftUI` : ''}`)
      .join('\n')
    swift[`${DART}Shadows`].push(`  static let ${sid}: [${DART}Shadow] = [\n${layers}\n  ]`)
    Object.assign(rec, { cssVar: name, value: shadowCss(t.value), dart: `${DART}Shadows.${dartId(camel(rest))}`, swift: `${DART}Shadows.${sid}`, tailwind: rest.map(kebab).join('-'), js: `shadows${jsAt(camel(rest))}` })
  } else if (t.type === 'duration') {
    const name = `--${PREFIX}-${t.path.map(kebab).join('-')}`
    css.push(`  ${name}: ${t.value};`)
    dart[`${DART}Durations`].push(`  static const ${dartId(camel(t.path.slice(2)))} = Duration(milliseconds: ${ms(t.value)});`)
    js.durations.push(`  ${jsKey(camel(t.path.slice(2)))}: ${ms(t.value)},`)
    rn.durations.push(`  ${jsKey(camel(t.path.slice(2)))}: ${ms(t.value)},`)
    swift[`${DART}Durations`].push(`  static let ${sid}: TimeInterval = ${+(ms(t.value) / 1000).toFixed(4)} // ${t.value}`)
    Object.assign(rec, { cssVar: name, value: t.value, dart: dartName(t), swift: swiftName(t), description: t.description, js: `durations${jsAt(camel(t.path.slice(2)))}` })
  } else if (t.type === 'cubicBezier') {
    const name = `--${PREFIX}-${t.path.map(kebab).join('-')}`
    css.push(`  ${name}: ${bezier(t.value)};`)
    dart[`${DART}Curves`].push(`  static const ${dartId(camel(t.path.slice(2)))} = Cubic(${t.value.join(', ')});`)
    tw.push(`  --ease-${t.path.slice(2).map(kebab).join('-')}: var(${name});`)
    js.easings.push(`  ${jsKey(camel(t.path.slice(2)))}: [${t.value.join(', ')}] as const,`)
    rn.easings.push(`  ${jsKey(camel(t.path.slice(2)))}: [${t.value.join(', ')}] as const,`)
    swift[`${DART}Curves`].push(`  static let ${sid} = ${DART}Curve(${['x1', 'y1', 'x2', 'y2'].map((k, i) => `${k}: ${t.value[i]}`).join(', ')})`)
    Object.assign(rec, { cssVar: name, value: bezier(t.value), dart: dartName(t), swift: swiftName(t), tailwind: `ease-${t.path.slice(2).map(kebab).join('-')}`, description: t.description, js: `easings${jsAt(camel(t.path.slice(2)))}` })
  } else if (t.type === 'transition') {
    // a named recipe: duration + easing (+ delay), usable as the time part of `transition` / `animation`
    const name = `--${PREFIX}-${t.path.map(kebab).join('-')}`
    const d = ref(t.value.duration)
    const e = ref(t.value.timingFunction)
    const delay = ms(t.value.delay ?? '0ms')
    css.push(`  ${name}: ${tokenCss(d)} ${tokenCss(e)}${delay ? ` ${delay}ms` : ''};`)
    dart[`${DART}Motion`].push(`  /// ${t.description}\n  static const ${dartId(camel(t.path.slice(2)))} = ${DART}Transition(${dartName(d)}, ${dartName(e)}${delay ? `, delay: Duration(milliseconds: ${delay})` : ''});`)
    const recipe = `{ duration: ${ms(d.value)}, easing: [${e.value.join(', ')}] as const, delay: ${delay} }`
    js.motion.push(`  /** ${t.description ?? ''} */\n  ${jsKey(camel(t.path.slice(2)))}: { ${recipe.slice(1, -1).trim()}, css: ${q(`${ms(d.value)}ms ${bezier(e.value)}${delay ? ` ${delay}ms` : ''}`)} },`)
    rn.motion.push(`  /** ${t.description ?? ''} Animated.timing(v, { toValue, duration, delay, easing: Easing.bezier(...easing) }) */\n  ${jsKey(camel(t.path.slice(2)))}: ${recipe},`)
    swift[`${DART}Motion`].push(`${t.description ? `  /// ${t.description}\n` : ''}  static let ${sid} = ${swiftName(e)}.animation(duration: ${swiftName(d)})${delay ? `.delay(${+(delay / 1000).toFixed(4)})` : ''}`)
    Object.assign(rec, {
      js: `motion${jsAt(camel(t.path.slice(2)))}`,
      cssVar: name,
      value: { duration: d.value, easing: bezier(e.value), delay: `${delay}ms`, durationToken: d.path.join('/'), easingToken: e.path.join('/') },
      dart: `${DART}Motion.${dartId(camel(t.path.slice(2)))}`,
      swift: `${DART}Motion.${sid}`,
      tailwind: `duration-[${d.value}] ease-${e.path.slice(2).map(kebab).join('-')}`,
      description: t.description,
      use: t.use,
    })
  } else if (t.type === 'typography') {
    const base = `--${PREFIX}-typography-${rest.map(kebab).join('-')}`
    const v = t.value
    css.push(`  ${base}-font-family: "${v.fontFamily}";`)
    css.push(`  ${base}-font-weight: ${v.fontWeight};`)
    css.push(`  ${base}-font-size: ${v.fontSize};`)
    css.push(`  ${base}-line-height: ${v.lineHeight};`)
    css.push(`  ${base}-letter-spacing: ${pct(v.letterSpacing)};`)
    if (v.textDecoration && v.textDecoration !== 'none') css.push(`  ${base}-text-decoration: ${v.textDecoration.toLowerCase()};`)
    const deco = v.textDecoration && v.textDecoration !== 'none' ? `, decoration: TextDecoration.${v.textDecoration.toLowerCase() === 'underline' ? 'underline' : 'lineThrough'}` : ''
    const ls = px(pct(v.letterSpacing)) === 0 ? '' : `, letterSpacing: ${px(pct(v.letterSpacing)) * px(v.fontSize)}`
    dart[`${DART}Text`].push(
      `  static const ${dartId(camel(rest))} = TextStyle(fontFamily: '${v.fontFamily}', fontSize: ${px(v.fontSize)}, height: ${+(px(v.lineHeight) / px(v.fontSize)).toFixed(4)}, fontWeight: FontWeight.w${v.fontWeight}${ls}${deco});`,
    )
    const util = rest.map(kebab).join('-')
    tw.push(`@utility typo-${util} {\n  font-family: "${v.fontFamily}";\n  font-weight: ${v.fontWeight};\n  font-size: ${v.fontSize};\n  line-height: ${v.lineHeight};\n}`)
    const lhPx = /%$/.test(String(v.lineHeight)) ? (parseFloat(v.lineHeight) / 100) * px(v.fontSize) : px(v.lineHeight)
    const lsPx = +(px(pct(v.letterSpacing)) * px(v.fontSize)).toFixed(3) || 0
    const decoLine = v.textDecoration && v.textDecoration !== 'none' ? v.textDecoration.toLowerCase().replace('strikethrough', 'line-through') : ''
    // web: React inline styles add px to numbers, so lineHeight is a px string (a bare number would be a multiplier)
    js.typography.push(`  ${jsKey(camel(rest))}: { fontFamily: ${q(v.fontFamily)}, fontWeight: ${Number(v.fontWeight)}, fontSize: ${px(v.fontSize)}, lineHeight: ${q(`${lhPx}px`)}, letterSpacing: ${q(`${lsPx}px`)}${decoLine ? `, textDecoration: ${q(decoLine)}` : ''} },`)
    const swiftDeco = decoLine.includes('underline') ? ', underline: true' : decoLine.includes('line-through') ? ', strikethrough: true' : ''
    swift[`${DART}Text`].push(`  static let ${sid} = ${DART}TextStyle(family: ${q(v.fontFamily)}, size: ${px(v.fontSize)}, weight: .${swiftWeight[Number(v.fontWeight)] ?? 'regular'}, lineHeight: ${+lhPx.toFixed(2)}, tracking: ${lsPx}${swiftDeco})`)
    rn.typography.push(`  ${jsKey(camel(rest))}: { fontFamily: ${q(v.fontFamily)}, fontWeight: ${q(String(v.fontWeight))}, fontSize: ${px(v.fontSize)}, lineHeight: ${lhPx}, letterSpacing: ${lsPx}${decoLine ? `, textDecorationLine: ${q(decoLine)}` : ''} },`)
    Object.assign(rec, {
      js: `typography${jsAt(camel(rest))}`,
      cssVar: base,
      value: { ...v },
      dart: `${DART}Text.${dartId(camel(rest))}`,
      swift: `${DART}Text.${sid}`,
      tailwind: `typo-${util}`,
    })
  }
  records.push(rec)
}

await mkdir(`${abs}/generated`, { recursive: true })
const banner = `Generated from ${dir}/tokens.json by scripts/build-tokens.mjs. Do not edit.`
await writeFile(`${abs}/generated/tokens.css`, `/* ${banner} */\n:root {\n${css.join('\n')}\n}\n`)
const themeVars = tw.filter((l) => l.startsWith('  --'))
const utils = tw.filter((l) => l.startsWith('@utility'))
if (wants['tailwind.css']) await writeFile(`${abs}/generated/tailwind.css`, `/* ${banner} (Tailwind v4) */\n@import "./tokens.css";\n@theme {\n${themeVars.join('\n')}\n}\n\n${utils.join('\n\n')}\n`)
const dartBody = Object.entries(dart)
  .filter(([, v]) => v.length)
  .map(([cls, lines]) => `class ${cls} {\n  ${cls}._();\n${lines.join('\n')}\n}\n`)
  .join('\n')
const motionClass = dart[`${DART}Motion`].length
  ? `/// A named motion recipe: how long and with which curve (see ${DART}Motion).\nclass ${DART}Transition {\n  const ${DART}Transition(this.duration, this.curve, {this.delay = Duration.zero});\n  final Duration duration;\n  final Curve curve;\n  final Duration delay;\n}\n\n`
  : ''
if (wants['tokens.dart']) await writeFile(`${abs}/generated/tokens.dart`, `// ${banner}\nimport 'package:flutter/animation.dart';\nimport 'package:flutter/painting.dart';\n\n${motionClass}${dartBody}`)
// SwiftUI: caseless enums of static lets, plus the value types and View helpers they need
const swiftTypes = {
  [`${DART}Shadows`]: `/// One layer of a shadow token.\nstruct ${DART}Shadow: Sendable {\n  let color: Color\n  let radius: CGFloat\n  let x: CGFloat\n  let y: CGFloat\n}\n\nextension View {\n  /// Every layer of a shadow token: .shadow(${DART}Shadows.card). SwiftUI draws each layer under the view and the\n  /// layers before it, and has no spread.\n  func shadow(_ layers: [${DART}Shadow]) -> some View {\n    layers.reduce(AnyView(self)) { view, s in AnyView(view.shadow(color: s.color, radius: s.radius, x: s.x, y: s.y)) }\n  }\n}\n`,
  [`${DART}Text`]: `/// A text style: Text("Hi").textStyle(${DART}Text.bodyNormal). Sizes in points.\nstruct ${DART}TextStyle: Sendable {\n  let family: String\n  let size: CGFloat\n  let weight: Font.Weight\n  /// The design's line height. SwiftUI has no line height: textStyle() adds the difference to the font's own\n  /// (about 1.2 x size) as line spacing.\n  let lineHeight: CGFloat\n  let tracking: CGFloat\n  var underline = false\n  var strikethrough = false\n  /// The font, scaled with Dynamic Type like .body.\n  var font: Font { .custom(family, size: size).weight(weight) }\n}\n\nextension View {\n  /// Font, tracking, line spacing and decoration of a text style.\n  func textStyle(_ style: ${DART}TextStyle) -> some View {\n    font(style.font)\n      .tracking(style.tracking)\n      .lineSpacing(max(0, style.lineHeight - style.size * 1.2))\n      .underline(style.underline)\n      .strikethrough(style.strikethrough)\n  }\n}\n`,
  [`${DART}Curves`]: `/// A cubic Bezier timing curve: ${DART}Curves.standard.animation(duration: 0.25) is a SwiftUI Animation.\nstruct ${DART}Curve: Sendable {\n  let x1: Double, y1: Double, x2: Double, y2: Double\n  func animation(duration: TimeInterval) -> Animation { .timingCurve(x1, y1, x2, y2, duration: duration) }\n}\n`,
}
const swiftBody = Object.entries(swift)
  .filter(([, v]) => v.length)
  .map(([name, lines]) => `${swiftTypes[name] ? `${swiftTypes[name]}\n` : ''}enum ${name} {\n${lines.join('\n')}\n}\n`)
  .join('\n')
if (wants['tokens.swift']) await writeFile(
  `${abs}/generated/tokens.swift`,
  `// ${banner}\n// SwiftUI (iOS 16+, macOS 13+): sizes in points, durations in seconds. Text("Hi").textStyle(${DART}Text.x);\n// .shadow(${DART}Shadows.x); withAnimation(${DART}Motion.x) { ... } or .animation(${DART}Motion.x, value: state).\n// Fonts must be added to the app under these family names (Info.plist UIAppFonts).\nimport SwiftUI\n\n${swiftBody}`,
)
const tsModule = (groups, head) =>
  `${head}\n` +
  Object.entries(groups)
    .filter(([, lines]) => lines.length)
    .map(([name, lines]) => `export const ${name} = {\n${lines.join('\n')}\n} as const\n`)
    .join('\n')
if (wants['tokens.ts']) await writeFile(
  `${abs}/generated/tokens.ts`,
  tsModule(js, `// ${banner}\n// Web (React, Next.js): typed token values for code that cannot use the CSS variables (tokens.css), e.g. charts,\n// canvas or email. In components prefer the CSS variables or the Tailwind theme (tailwind.css).\n// Sizes are px numbers; typography objects can be spread into a React style ({ ...typography.bodyNormal }).`),
)
if (wants['tokens.native.ts']) await writeFile(
  `${abs}/generated/tokens.native.ts`,
  tsModule(
    rn,
    `// ${banner}\n// React Native: values in StyleSheet units (numbers are dp; lineHeight and letterSpacing in dp; fontWeight a string).\n// Spread typography and shadows into a style: { ...typography.bodyNormal, ...shadows.card }. shadows are CSS box\n// shadows (React Native 0.76+, New Architecture: every layer); legacyShadows are one layer with shadow* (iOS) and\n// elevation (Android) for older versions. Fonts must be loaded under the same family names (expo-font or react-native.config.js). Motion: Animated.timing(v, { duration, delay,\n// easing: Easing.bezier(...motion.x.easing) }).`,
  ),
)
// email templates: plain resolved values (no CSS variables), fonts with web-safe fallbacks; no shadows or motion
if (wants['tokens.email.json']) {
  const stack = (f) => `'${f}', ${/serif/i.test(f) && !/sans/i.test(f) ? 'Georgia, serif' : /mono/i.test(f) ? "'Courier New', monospace" : 'Arial, Helvetica, sans-serif'}`
  const email = { $comment: `${banner} For email templates: inline these values (most email clients ignore CSS variables, box-shadow and animation).`, colors: {}, fonts: {}, typography: {}, spacing: {}, radius: {} }
  for (const t of flat) {
    const [group, ...rest] = t.path
    const key = camel(rest)
    if (t.type === 'color') email.colors[key] = t.value
    else if (t.type === 'fontFamily') email.fonts[key] = stack(t.value)
    else if (t.type === 'typography') email.typography[key] = { fontFamily: stack(t.value.fontFamily), fontWeight: Number(t.value.fontWeight), fontSize: t.value.fontSize, lineHeight: /%$/.test(String(t.value.lineHeight)) ? `${(parseFloat(t.value.lineHeight) / 100) * px(t.value.fontSize)}px` : t.value.lineHeight }
    else if (group === 'spacing') email.spacing[key] = t.value
    else if (group === 'radius') email.radius[key] = t.value
  }
  await writeFile(`${abs}/generated/tokens.email.json`, JSON.stringify(email, null, 2) + '\n')
}
await writeFile(`${abs}/generated/tokens.index.json`, JSON.stringify(records, null, 1))
// files of targets no longer in use
for (const [f, keep] of Object.entries(wants)) if (!keep && existsSync(`${abs}/generated/${f}`)) await rm(`${abs}/generated/${f}`)
const written = ['tokens.css', ...Object.keys(wants).filter((f) => wants[f]), 'tokens.index.json']
console.log(`tokens: ${records.length} -> ${dir}/generated/{${written.join(',')}} (targets: ${[...used].join(', ')})`)
