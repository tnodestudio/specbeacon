import {
  normEasing,
  toMs,
  type MotionValue,
  isTransparent,
  matchColor,
  matchRadius,
  matchShadow,
  matchSpacing,
  matchTypography,
  rgbToHex,
  type TokenIndex,
  type TokenRecord,
  type TypographyValue,
} from './tokens'

export type Format = 'flutter' | 'swift' | 'css' | 'tailwind' | 'react' | 'native' | 'email'
export const FORMATS: { id: Format; label: string }[] = [
  { id: 'react', label: 'React' },
  { id: 'css', label: 'CSS' },
  { id: 'tailwind', label: 'Tailwind' },
  { id: 'native', label: 'React Native' },
  { id: 'flutter', label: 'Flutter' },
  { id: 'swift', label: 'SwiftUI' },
  { id: 'email', label: 'Email' },
]

/** Copy formats for the targets: react / nextjs / hono, react-native, flutter, swift, email. */
export function formatsFor(targets: string[] = ['react-native', 'flutter']) {
  const want = new Set<Format>()
  for (const t of targets) {
    if (t === 'react' || t === 'nextjs' || t === 'hono') ['react', 'css', 'tailwind'].forEach((f) => want.add(f as Format))
    if (t === 'react-native') want.add('native')
    if (t === 'flutter') want.add('flutter')
    if (t === 'swift') want.add('swift')
    if (t === 'email') want.add('email')
  }
  const list = FORMATS.filter((f) => want.has(f.id))
  return list.length ? list : FORMATS
}

/** Token name in tokens.ts / tokens.native.ts, or a literal. */
const js = (t: TokenRecord | undefined, literal: string) => t?.js ?? literal
/** Name in tokens.swift, or a literal. */
const sw = (t: TokenRecord | undefined, literal: string) => t?.swift ?? literal
const q = (s: string) => `'${s}'`

export interface SpecRow {
  group: 'Layout' | 'Appearance' | 'Text' | 'Motion'
  label: string
  /** Human-readable value, e.g. "12px" or "#085169". */
  value: string
  swatch?: string
  token?: TokenRecord
  alternatives?: TokenRecord[]
  code: Omit<Record<Format, string>, 'email'> & { email?: string }
}

export interface ElementSpec {
  tag: string
  width: number
  height: number
  rows: SpecRow[]
  component?: { name: string; variant: Record<string, string>; figmaNodeId?: string }
}

export interface InspectOptions {
  scale: number
  /** Prefer mobile or desktop typography tokens when both match. */
  platform: 'mobile' | 'web'
}

const n = (v: string) => Math.round(parseFloat(v) * 100) / 100
const num = (v: number) => String(Math.round(v * 100) / 100)

const pickTypo = (list: TokenRecord[], platform: 'mobile' | 'web') => {
  const want = platform === 'mobile' ? 'typography/mobile' : 'typography/desktop'
  return [...list].sort((a, b) => Number(b.path.startsWith(want)) - Number(a.path.startsWith(want)))
}

export function inspectElement(el: Element, idx: TokenIndex, opts: InspectOptions): ElementSpec {
  const cs = getComputedStyle(el)
  const rect = el.getBoundingClientRect()
  const width = Math.round((rect.width / opts.scale) * 100) / 100
  const height = Math.round((rect.height / opts.scale) * 100) / 100
  const rows: SpecRow[] = []

  // Size
  rows.push({
    group: 'Layout',
    label: 'Size',
    value: `${num(width)} × ${num(height)}`,
    code: {
      css: `width: ${num(width)}px;\nheight: ${num(height)}px;`,
      flutter: `width: ${num(width)},\nheight: ${num(height)},`,
      tailwind: `w-[${num(width)}px] h-[${num(height)}px]`,
      react: `width: ${num(width)},\nheight: ${num(height)},`,
      native: `width: ${num(width)},\nheight: ${num(height)},`,
      swift: `.frame(width: ${num(width)}, height: ${num(height)})`,
    },
  })

  // Padding
  const pad = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(n)
  if (pad.some((p) => p > 0)) {
    const [t, r, b, l] = pad
    const tok = (px: number) => matchSpacing(idx, px)[0]
    const cssSide = (px: number) => (tok(px) ? `var(${tok(px).cssVar})` : `${num(px)}px`)
    const dartSide = (px: number) => tok(px)?.dart ?? num(px)
    const jsSide = (px: number) => js(tok(px), num(px))
    const swSide = (px: number) => sw(tok(px), num(px))
    const twAxis = (prefix: string, px: number) => (px % 4 === 0 ? `${prefix}-${px / 4}` : `${prefix}-[${num(px)}px]`)
    const all = t === r && r === b && b === l
    const sym = t === b && l === r
    rows.push({
      group: 'Layout',
      label: 'Padding',
      value: all ? `${num(t)}` : sym ? `${num(t)} ${num(r)}` : `${num(t)} ${num(r)} ${num(b)} ${num(l)}`,
      token: all ? tok(t) : undefined,
      alternatives: all ? matchSpacing(idx, t) : undefined,
      code: {
        css: `padding: ${all ? cssSide(t) : sym ? `${cssSide(t)} ${cssSide(r)}` : `${cssSide(t)} ${cssSide(r)} ${cssSide(b)} ${cssSide(l)}`};`,
        flutter: all
          ? `padding: EdgeInsets.all(${dartSide(t)}),`
          : sym
            ? `padding: EdgeInsets.symmetric(horizontal: ${dartSide(l)}, vertical: ${dartSide(t)}),`
            : `padding: EdgeInsets.fromLTRB(${dartSide(l)}, ${dartSide(t)}, ${dartSide(r)}, ${dartSide(b)}),`,
        tailwind: all ? twAxis('p', t) : sym ? `${twAxis('px', l)} ${twAxis('py', t)}` : `${twAxis('pt', t)} ${twAxis('pr', r)} ${twAxis('pb', b)} ${twAxis('pl', l)}`,
        react: all ? `padding: ${jsSide(t)},` : `paddingTop: ${jsSide(t)},\npaddingRight: ${jsSide(r)},\npaddingBottom: ${jsSide(b)},\npaddingLeft: ${jsSide(l)},`,
        native: all
          ? `padding: ${jsSide(t)},`
          : sym
            ? `paddingVertical: ${jsSide(t)},\npaddingHorizontal: ${jsSide(l)},`
            : `paddingTop: ${jsSide(t)},\npaddingRight: ${jsSide(r)},\npaddingBottom: ${jsSide(b)},\npaddingLeft: ${jsSide(l)},`,
        swift: all
          ? `.padding(${swSide(t)})`
          : sym
            ? `.padding(.horizontal, ${swSide(l)})\n.padding(.vertical, ${swSide(t)})`
            : `.padding(EdgeInsets(top: ${swSide(t)}, leading: ${swSide(l)}, bottom: ${swSide(b)}, trailing: ${swSide(r)}))`,
      },
    })
  }

  // Gap (flex/grid containers)
  const gap = n(cs.columnGap === 'normal' ? '0' : cs.columnGap)
  const rgap = n(cs.rowGap === 'normal' ? '0' : cs.rowGap)
  const gapPx = Math.max(gap, rgap)
  if (gapPx > 0 && (cs.display.includes('flex') || cs.display.includes('grid'))) {
    const tk = matchSpacing(idx, gapPx)[0]
    rows.push({
      group: 'Layout',
      label: 'Gap',
      value: `${num(gapPx)}`,
      token: tk,
      alternatives: matchSpacing(idx, gapPx),
      code: {
        css: `gap: ${tk ? `var(${tk.cssVar})` : `${num(gapPx)}px`};`,
        flutter: `// spacing between children\nSizedBox(${cs.flexDirection === 'column' ? 'height' : 'width'}: ${tk?.dart ?? num(gapPx)})`,
        tailwind: gapPx % 4 === 0 ? `gap-${gapPx / 4}` : `gap-[${num(gapPx)}px]`,
        react: `gap: ${js(tk, num(gapPx))},`,
        native: `gap: ${js(tk, num(gapPx))},`,
        swift: `// spacing between children\n${cs.flexDirection === 'column' ? 'VStack' : 'HStack'}(spacing: ${sw(tk, num(gapPx))}) { ... }`,
      },
    })
  }

  // Fill
  if (!isTransparent(cs.backgroundColor)) {
    const m = matchColor(idx, cs.backgroundColor)
    const hex = rgbToHex(cs.backgroundColor)
    rows.push({
      group: 'Appearance',
      label: 'Fill',
      value: hex,
      swatch: cs.backgroundColor,
      token: m[0],
      alternatives: m,
      code: {
        css: `background: ${m[0] ? `var(${m[0].cssVar})` : hex};`,
        flutter: `color: ${m[0]?.dart ?? dartColor(hex)},`,
        tailwind: m[0]?.tailwind ? `bg-${m[0].tailwind}` : `bg-[${hex}]`,
        react: `backgroundColor: ${js(m[0], q(hex))},`,
        native: `backgroundColor: ${js(m[0], q(hex))},`,
        swift: `.background(${sw(m[0], swiftColor(hex))})`,
      },
    })
  }

  // Border
  const bw = n(cs.borderTopWidth)
  if (bw > 0 && cs.borderTopStyle !== 'none') {
    const m = matchColor(idx, cs.borderTopColor)
    const hex = rgbToHex(cs.borderTopColor)
    // SwiftUI: a rounded element strokes its own shape; .border is a plain rectangle
    const br = n(cs.borderTopLeftRadius)
    const swBorder = sw(m[0], swiftColor(hex))
    rows.push({
      group: 'Appearance',
      label: 'Border',
      value: `${num(bw)} ${hex}`,
      swatch: cs.borderTopColor,
      token: m[0],
      alternatives: m,
      code: {
        css: `border: ${num(bw)}px solid ${m[0] ? `var(${m[0].cssVar})` : hex};`,
        flutter: `border: Border.all(color: ${m[0]?.dart ?? dartColor(hex)}, width: ${num(bw)}),`,
        tailwind: `${bw === 1 ? 'border' : `border-[${num(bw)}px]`} ${m[0]?.tailwind ? `border-${m[0].tailwind}` : `border-[${hex}]`}`,
        react: m[0]?.js ? `border: \`${num(bw)}px solid \${${m[0].js}}\`,` : `border: '${num(bw)}px solid ${hex}',`,
        native: `borderWidth: ${num(bw)},\nborderColor: ${js(m[0], q(hex))},`,
        swift: br > 0
          ? `.overlay(RoundedRectangle(cornerRadius: ${sw(matchRadius(idx, br)[0], num(br))}).strokeBorder(${swBorder}, lineWidth: ${num(bw)}))`
          : `.border(${swBorder}, width: ${num(bw)})`,
      },
    })
  }

  // Radius
  const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(n)
  if (radii.some((r) => r > 0)) {
    const uniform = radii.every((r) => r === radii[0])
    const r0 = radii[0]
    const m = uniform ? matchRadius(idx, r0) : []
    const css = (r: number) => (matchRadius(idx, r)[0] ? `var(${matchRadius(idx, r)[0].cssVar})` : `${num(r)}px`)
    const dart = (r: number) => matchRadius(idx, r)[0]?.dart ?? num(r)
    const jsR = (r: number) => js(matchRadius(idx, r)[0], num(r))
    const swR = (r: number) => sw(matchRadius(idx, r)[0], num(r))
    const corners = `borderTopLeftRadius: ${jsR(radii[0])},\nborderTopRightRadius: ${jsR(radii[1])},\nborderBottomRightRadius: ${jsR(radii[2])},\nborderBottomLeftRadius: ${jsR(radii[3])},`
    rows.push({
      group: 'Appearance',
      label: 'Radius',
      value: uniform ? `${num(r0)}` : radii.map(num).join(' '),
      token: m[0],
      alternatives: m,
      code: {
        css: `border-radius: ${uniform ? css(r0) : radii.map(css).join(' ')};`,
        flutter: uniform
          ? `borderRadius: BorderRadius.circular(${dart(r0)}),`
          : `borderRadius: BorderRadius.only(topLeft: Radius.circular(${dart(radii[0])}), topRight: Radius.circular(${dart(radii[1])}), bottomRight: Radius.circular(${dart(radii[2])}), bottomLeft: Radius.circular(${dart(radii[3])})),`,
        tailwind: uniform
          ? m[0]?.tailwind
            ? `rounded-${m[0].tailwind}`
            : `rounded-[${num(r0)}px]`
          : `rounded-tl-[${num(radii[0])}px] rounded-tr-[${num(radii[1])}px] rounded-br-[${num(radii[2])}px] rounded-bl-[${num(radii[3])}px]`,
        react: uniform ? `borderRadius: ${jsR(r0)},` : corners,
        native: uniform ? `borderRadius: ${jsR(r0)},` : corners,
        swift: uniform
          ? `.clipShape(RoundedRectangle(cornerRadius: ${swR(r0)}))`
          : `.clipShape(UnevenRoundedRectangle(topLeadingRadius: ${swR(radii[0])}, bottomLeadingRadius: ${swR(radii[3])}, bottomTrailingRadius: ${swR(radii[2])}, topTrailingRadius: ${swR(radii[1])})) // iOS 17+`,
      },
    })
  }

  // Shadow
  if (cs.boxShadow && cs.boxShadow !== 'none') {
    const m = matchShadow(idx, cs.boxShadow)
    rows.push({
      group: 'Appearance',
      label: 'Shadow',
      value: m ? m.path.split('/').slice(1).join('/') : 'custom',
      token: m,
      code: {
        css: `box-shadow: ${m ? `var(${m.cssVar})` : cs.boxShadow};`,
        flutter: m ? `boxShadow: ${m.dart},` : `// custom shadow: ${cs.boxShadow}`,
        tailwind: m?.tailwind ? `shadow-${m.tailwind}` : `shadow-[${cs.boxShadow.replace(/ /g, '_')}]`,
        react: `boxShadow: ${js(m, q(cs.boxShadow))},`,
        native: m?.js ? `...${m.js}, // React Native 0.76+; older: ...${m.js.replace('shadows.', 'legacyShadows.')}` : `boxShadow: ${q(cs.boxShadow)}, // React Native 0.76+`,
        swift: m?.swift ? `.shadow(${m.swift})` : `// custom shadow: ${cs.boxShadow}`,
      },
    })
  }

  // Opacity
  const op = parseFloat(cs.opacity)
  if (op < 1) {
    rows.push({
      group: 'Appearance',
      label: 'Opacity',
      value: `${Math.round(op * 100)}%`,
      code: { css: `opacity: ${op};`, flutter: `Opacity(opacity: ${op}, child: ...)`, tailwind: `opacity-${Math.round(op * 100)}`, react: `opacity: ${op},`, native: `opacity: ${op},`, swift: `.opacity(${op})` },
    })
  }

  // Text
  const ownText = Array.from(el.childNodes)
    .filter((c) => c.nodeType === Node.TEXT_NODE)
    .map((c) => c.textContent?.trim() ?? '')
    .join('')
  const isSvg = el instanceof SVGElement
  if (ownText || isSvg) {
    const m = matchColor(idx, cs.color)
    const hex = rgbToHex(cs.color)
    rows.push({
      group: 'Text',
      label: isSvg ? 'Icon color' : 'Text color',
      value: hex,
      swatch: cs.color,
      token: m[0],
      alternatives: m,
      code: {
        css: `color: ${m[0] ? `var(${m[0].cssVar})` : hex};`,
        flutter: `color: ${m[0]?.dart ?? dartColor(hex)},`,
        tailwind: m[0]?.tailwind ? `text-${m[0].tailwind}` : `text-[${hex}]`,
        react: `color: ${js(m[0], q(hex))},`,
        native: `${isSvg ? '// icon: color prop\n' : ''}color: ${js(m[0], q(hex))},`,
        swift: `${isSvg ? '// icon: a template image takes the foreground style\n' : ''}.foregroundStyle(${sw(m[0], swiftColor(hex))})`,
      },
    })
  }
  if (ownText) {
    const size = n(cs.fontSize)
    const weight = Number(cs.fontWeight)
    const lh = cs.lineHeight === 'normal' ? Math.round(size * 1.2) : n(cs.lineHeight)
    const family = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim()
    const found = pickTypo(matchTypography(idx, { fontFamily: cs.fontFamily, fontSize: size, fontWeight: weight, lineHeight: lh }), opts.platform)
    const t = found[0]
    const weightName: Record<number, string> = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'normal', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black' }
    rows.push({
      group: 'Text',
      label: 'Typography',
      value: `${family} ${weight} ${num(size)}/${num(lh)}`,
      token: t,
      alternatives: found,
      code: {
        css: t
          ? `/* ${t.path} */\nfont-family: "${family}";\nfont-weight: ${weight};\nfont-size: var(${t.cssVar}-font-size);\nline-height: var(${t.cssVar}-line-height);`
          : `font-family: "${family}";\nfont-weight: ${weight};\nfont-size: ${num(size)}px;\nline-height: ${num(lh)}px;`,
        flutter: t?.dart
          ? `style: ${t.dart},`
          : `style: TextStyle(fontFamily: '${family}', fontSize: ${num(size)}, height: ${+(lh / size).toFixed(4)}, fontWeight: FontWeight.w${weight}),`,
        tailwind: t?.tailwind ? t.tailwind : `text-[${num(size)}px] leading-[${num(lh)}px] font-${weightName[weight] ?? `[${weight}]`}`,
        react: t?.js ? `...${t.js},` : `fontFamily: '${family}',\nfontWeight: ${weight},\nfontSize: ${num(size)},\nlineHeight: '${num(lh)}px',`,
        native: t?.js ? `...${t.js},` : `fontFamily: '${family}',\nfontWeight: '${weight}',\nfontSize: ${num(size)},\nlineHeight: ${num(lh)},`,
        swift: t?.swift
          ? `.textStyle(${t.swift})`
          : `.font(.custom("${family}", size: ${num(size)}).weight(.${SWIFT_WEIGHT[weight] ?? 'regular'}))\n.lineSpacing(${num(Math.max(0, lh - size * 1.2))}) // line height ${num(lh)}`,
      },
    })
    if (cs.textDecorationLine && cs.textDecorationLine !== 'none') {
      rows.push({
        group: 'Text',
        label: 'Decoration',
        value: cs.textDecorationLine,
        code: {
          css: `text-decoration: ${cs.textDecorationLine};`,
          flutter: `decoration: TextDecoration.${cs.textDecorationLine.includes('underline') ? 'underline' : 'lineThrough'},`,
          tailwind: cs.textDecorationLine.includes('underline') ? 'underline' : 'line-through',
          react: `textDecoration: '${cs.textDecorationLine}',`,
          native: `textDecorationLine: '${cs.textDecorationLine}',`,
          swift: cs.textDecorationLine.includes('underline') ? '.underline()' : '.strikethrough()',
        },
      })
    }
  }

  // Motion: the recipe the element (or its nearest ancestor) declares, then its own CSS transitions and animations;
  // a layer inside a component (a button's label) shows the component root's motion
  let motion = motionRows(el, cs, idx)
  const root = el.closest<HTMLElement>('[data-component]')
  if (!motion.some((r) => r.label !== 'Recipe') && root && root !== el) {
    const own = motion.filter((r) => r.label === 'Recipe')
    const inherited = motionRows(root, getComputedStyle(root), idx).filter((r) => r.label !== 'Recipe' || !own.length)
    motion = [...own, ...inherited.map((r) => ({ ...r, label: `${r.label} (on ${root.dataset.component})` }))]
  }
  rows.push(...motion)

  // Component metadata from the nearest annotated ancestor
  const host = el.closest<HTMLElement>('[data-component]')
  let component: ElementSpec['component']
  if (host) {
    let variant: Record<string, string> = {}
    try {
      variant = JSON.parse(host.dataset.variant ?? '{}')
    } catch {
      /* ignore malformed variant metadata */
    }
    component = { name: host.dataset.component!, variant, figmaNodeId: host.dataset.figma }
  }

  for (const r of rows) r.code.email = emailCode(r, idx)
  return { tag: el.tagName.toLowerCase(), width, height, rows, component }
}

function dartColor(hex: string) {
  const h = hex.replace('#', '')
  const [r, g, b, a] = h.length === 8 ? [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6), h.slice(6, 8)] : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6), 'FF']
  return `Color(0x${a}${r}${g}${b})`
}

/** "#RRGGBB(AA)" -> a SwiftUI sRGB Color. */
function swiftColor(hex: string) {
  const h = hex.replace('#', '')
  const c = (i: number) => +(parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)
  return `Color(.sRGB, red: ${c(0)}, green: ${c(2)}, blue: ${c(4)}, opacity: ${h.length === 8 ? c(6) : 1})`
}
const SWIFT_WEIGHT: Record<number, string> = { 100: 'ultraLight', 200: 'thin', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'heavy', 900: 'black' }
/** Seconds, as SwiftUI animations take them. */
const sec = (ms: number) => String(+(ms / 1000).toFixed(4))
/** A SwiftUI Animation from duration and easing tokens (or literals). */
const swiftAnimation = (ms: number, ease: string, d?: TokenRecord, e?: TokenRecord) =>
  e?.swift ? `${e.swift}.animation(duration: ${sw(d, sec(ms))})` : `.timingCurve(${bezierArgs(ease)}, duration: ${sw(d, sec(ms))})`

const short = (path?: string) => path?.split('/').pop() ?? ''

/** "cubic-bezier(0.2, 0, 0, 1)" -> "0.2, 0, 0, 1" (Easing.bezier arguments); keywords map to their curves. */
function bezierArgs(ease: string) {
  const m = ease.match(/cubic-bezier\(([^)]+)\)/)
  if (m) return m[1].split(',').map((x) => x.trim()).join(', ')
  return ({ linear: '0, 0, 1, 1', ease: '0.25, 0.1, 0.25, 1', 'ease-in': '0.42, 0, 1, 1', 'ease-out': '0, 0, 0.58, 1', 'ease-in-out': '0.42, 0, 0.58, 1' } as Record<string, string>)[ease.trim()] ?? '0.25, 0.1, 0.25, 1'
}
/** React Native Animated.timing call with the given duration, easing arguments and delay expressions. */
const nativeTiming = (duration: string, easing: string, delay: string, bare = false) =>
  `Animated.timing(value, {\n  toValue,\n  duration: ${duration},\n  ${delay !== '0' ? `delay: ${delay},\n  ` : ''}easing: Easing.bezier(${easing}),\n  useNativeDriver: true,\n})${bare ? '' : '.start()'}`

/** Rows for the Motion group: declared recipe (data-motion) and computed transitions / animations, as tokens. */
function motionRows(el: Element, cs: CSSStyleDeclaration, idx: TokenIndex): SpecRow[] {
  const rows: SpecRow[] = []
  const host = el.closest<HTMLElement>('[data-motion]')
  const recipe = host && idx.motion.get(host.dataset.motion!)
  if (recipe) {
    const v = recipe.value as MotionValue
    const desc = (recipe as unknown as { description?: string }).description
    rows.push({
      group: 'Motion',
      label: 'Recipe',
      value: `${host!.dataset.motion} · ${v.duration} · ${short(v.easingToken)}`,
      token: recipe,
      code: {
        flutter: `// ${desc ?? ''}\nduration: ${recipe.dart}.duration,\ncurve: ${recipe.dart}.curve,`,
        css: `animation: <keyframes> var(${recipe.cssVar}); /* or transition: <property> var(${recipe.cssVar}) */`,
        tailwind: recipe.tailwind ?? '',
        react: recipe.js ? `transition: \`<property> \${${recipe.js}.css}\`,` : `transition: '<property> ${v.duration} ${v.easing}',`,
        native: nativeTiming(recipe.js ? `${recipe.js}.duration` : String(toMs(v.duration)), recipe.js ? `...${recipe.js}.easing` : bezierArgs(v.easing), recipe.js ? `${recipe.js}.delay` : String(toMs(v.delay))),
        swift: `${desc ? `// ${desc}\n` : ''}.animation(${recipe.swift ?? `${swiftAnimation(toMs(v.duration), v.easing)}${toMs(v.delay) ? `.delay(${sec(toMs(v.delay))})` : ''}`}, value: state)`,
      },
    })
  }
  // computed transitions (one row per property with a duration)
  const split = (s: string) => s.split(/,(?![^(]*\))/).map((x) => x.trim())
  const props = split(cs.transitionProperty)
  const durs = split(cs.transitionDuration)
  const eases = split(cs.transitionTimingFunction)
  const byTiming = new Map<string, { ms: number; ease: string; props: string[] }>()
  props.forEach((prop, i) => {
    const ms = toMs(durs[i % durs.length] ?? '0s')
    if (!ms || prop === 'all') return
    const ease = eases[i % eases.length] ?? ''
    const k = `${ms}|${normEasing(ease)}`
    byTiming.set(k, { ms, ease, props: [...(byTiming.get(k)?.props ?? []), prop] })
  })
  for (const { ms, ease, props: list } of byTiming.values()) {
    const d = idx.durations.get(ms)
    const e = idx.easings.get(normEasing(ease))
    const dCss = d ? `var(${d.cssVar})` : `${ms}ms`
    const eCss = e ? `var(${e.cssVar})` : ease
    // recipes with this duration and curve (several can share one: hover / focus)
    const recipes = [...idx.motion.entries()].filter(([, r]) => toMs((r.value as MotionValue).duration) === ms && normEasing((r.value as MotionValue).easing) === normEasing(ease))
    const one = recipes.length === 1 ? recipes[0][1] : undefined
    rows.push({
      group: 'Motion',
      label: `Transition · ${list.join(', ')}`,
      value: `${recipes.length ? `${recipes.map(([k]) => k).join(' / ')} · ` : ''}${ms}ms · ${e ? short(e.path) : ease}`,
      token: one ?? d,
      code: {
        flutter: one ? `duration: ${one.dart}.duration,\ncurve: ${one.dart}.curve,` : `duration: ${d?.dart ?? `Duration(milliseconds: ${ms})`},\ncurve: ${e?.dart ?? 'Curves.ease'},`,
        css: `transition: ${list.map((p) => `${p} ${dCss} ${eCss}`).join(', ')};`,
        tailwind: `transition duration-[${ms}ms] ${e?.tailwind ?? ''}`.trim(),
        react: one?.js ? `transition: \`${list.map((p) => `${p} \${${one.js}.css}`).join(', ')}\`,` : `transition: '${list.map((p) => `${p} ${ms}ms ${ease}`).join(', ')}',`,
        swift: `// ${list.join(', ')}\n.animation(${one?.swift ?? swiftAnimation(ms, ease, d, e)}, value: state)`,
        native: `// ${list.join(', ')}\n${nativeTiming(one?.js ? `${one.js}.duration` : (d?.js ?? String(ms)), one?.js ? `...${one.js}.easing` : e?.js ? `...${e.js}` : bezierArgs(ease), one?.js ? `${one.js}.delay` : '0')}`,
      },
    })
  }
  // computed animations
  const names = split(cs.animationName)
  const adurs = split(cs.animationDuration)
  const aeases = split(cs.animationTimingFunction)
  const counts = split(cs.animationIterationCount)
  names.forEach((name, i) => {
    const ms = toMs(adurs[i % adurs.length] ?? '0s')
    if (name === 'none' || !ms) return
    const d = idx.durations.get(ms)
    const e = idx.easings.get(normEasing(aeases[i % aeases.length] ?? ''))
    const loop = counts[i % counts.length] === 'infinite'
    rows.push({
      group: 'Motion',
      label: `Animation · ${name}`,
      value: `${ms}ms · ${e ? short(e.path) : aeases[i % aeases.length]}${loop ? ' · loop' : ''}`,
      token: d,
      code: {
        flutter: `AnimationController(duration: ${d?.dart ?? `Duration(milliseconds: ${ms})`}, vsync: this)${loop ? '..repeat()' : '..forward()'}; // curve: ${e?.dart ?? 'Curves.ease'}`,
        css: `animation: ${name} ${d ? `var(${d.cssVar})` : `${ms}ms`} ${e ? `var(${e.cssVar})` : aeases[i % aeases.length]}${loop ? ' infinite' : ''};`,
        tailwind: `animate-[${name}_${ms}ms${loop ? '_infinite' : ''}]`,
        react: `animation: '${name} ${ms}ms ${aeases[i % aeases.length]}${loop ? ' infinite' : ''}', // @keyframes ${name} in CSS`,
        swift: `// ${name}\nwithAnimation(${swiftAnimation(ms, aeases[i % aeases.length] ?? 'ease', d, e)}${loop ? '.repeatForever(autoreverses: false)' : ''}) { ... }`,
        native: `// ${name}\n${loop ? 'Animated.loop(' : ''}${nativeTiming(d?.js ?? String(ms), e?.js ? `...${e.js}` : bezierArgs(aeases[i % aeases.length] ?? 'ease'), '0', true)}${loop ? ').start()' : '.start()'}`,
      },
    })
  })
  return rows
}

/**
 * Email: inline-style declarations with the values resolved (most email clients ignore CSS variables), from the CSS.
 * Properties email clients do not support get a note instead.
 */
function emailCode(r: SpecRow, idx: TokenIndex): string {
  if (r.group === 'Motion') return '/* no animation in email: show the end state */'
  if (r.label === 'Shadow') return '/* box-shadow: not supported by most email clients (use a border, or leave it out) */'
  if (r.label === 'Gap') return `/* gap: not supported in email; space children with table cell padding (${r.value}px) */`
  const vars = new Map<string, string>()
  for (const t of idx.records) {
    if (typeof t.value === 'string') vars.set(t.cssVar, t.value)
    else if (t.type === 'typography' && t.value) {
      const v = t.value as TypographyValue
      vars.set(`${t.cssVar}-font-size`, v.fontSize)
      vars.set(`${t.cssVar}-line-height`, v.lineHeight)
    }
  }
  // background-color, not the shorthand: some clients (Outlook) drop `background`
  let css = r.code.css.replace(/var\((--[\w-]+)\)/g, (m, name) => vars.get(name) ?? m).replace(/^background:/m, 'background-color:')
  // fonts: a web-safe fallback after the brand font
  css = css.replace(/font-family: "([^"]+)";/, (_, f) => `font-family: '${f}', ${/serif/i.test(f) && !/sans/i.test(f) ? 'Georgia, serif' : /mono/i.test(f) ? "'Courier New', monospace" : 'Arial, Helvetica, sans-serif'};`)
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ')
}

/** Joined code for the whole selection in one format. */
export function specToCode(spec: ElementSpec, format: Format): string {
  if (format === 'email') {
    // one inline style attribute, then the notes for what email cannot do
    const decl = spec.rows.map((r) => r.code.email ?? '').filter((c) => c && !c.startsWith('/*'))
    const notes = spec.rows.map((r) => r.code.email ?? '').filter((c) => c.startsWith('/*'))
    return [`style="${decl.join(' ')}"`, ...new Set(notes)].join('\n')
  }
  return spec.rows.map((r) => r.code[format]).filter(Boolean).join(format === 'tailwind' ? ' ' : '\n')
}
