// Reverse lookup: computed browser value -> design token.
// Each token is probed through the browser (`color: var(--token)`) so matching works on the canonical computed value.

export interface TokenRecord {
  path: string
  type: 'color' | 'fontFamily' | 'typography' | 'shadow' | 'dimension' | string
  figma?: string
  cssVar: string
  value: unknown
  dart?: string
  /** Name in tokens.swift, e.g. AcmeColors.primaryNormal. */
  swift?: string
  tailwind?: string
  /** Name in tokens.ts / tokens.native.ts, e.g. colors.primaryNormal. */
  js?: string
}

export interface TypographyValue {
  fontFamily: string
  fontWeight: number
  fontSize: string
  lineHeight: string
  letterSpacing: string
  textDecoration?: string
}

export interface TokenIndex {
  records: TokenRecord[]
  colors: Map<string, TokenRecord[]>
  shadows: Map<string, TokenRecord>
  radius: Map<number, TokenRecord[]>
  spacing: Map<number, TokenRecord[]>
  typography: TokenRecord[]
  /** Motion recipes by kebab name (page-push, press …), durations by ms, easings by normalized cubic-bezier. */
  motion: Map<string, TokenRecord>
  durations: Map<number, TokenRecord>
  easings: Map<string, TokenRecord>
}

export interface MotionValue {
  duration: string
  easing: string
  delay: string
  durationToken: string
  easingToken: string
}

/** "cubic-bezier(0.2, 0, 0, 1)" and "cubic-bezier(0.2,0,0,1)" compare equal; "linear" = cubic-bezier(0, 0, 1, 1). */
export const normEasing = (e: string) => (e.trim() === 'linear' ? 'cubic-bezier(0,0,1,1)' : e.replace(/\s+/g, ''))
/** "0.25s" / "250ms" -> 250 */
export const toMs = (t: string) => (t.trim().endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000)

const rank = (r: TokenRecord) => (r.path.startsWith('spacing/semantic') ? 0 : r.path.startsWith('spacing/unit') ? 1 : 2)

export function buildTokenIndex(records: TokenRecord[]): TokenIndex {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const computed = (prop: 'color' | 'boxShadow', cssVar: string) => {
    probe.style.removeProperty('color')
    probe.style.removeProperty('box-shadow')
    if (prop === 'color') probe.style.color = `var(${cssVar})`
    else probe.style.boxShadow = `var(${cssVar})`
    return getComputedStyle(probe)[prop]
  }
  const idx: TokenIndex = { records, colors: new Map(), shadows: new Map(), radius: new Map(), spacing: new Map(), typography: [], motion: new Map(), durations: new Map(), easings: new Map() }
  const push = <K,>(m: Map<K, TokenRecord[]>, k: K, r: TokenRecord) => m.set(k, [...(m.get(k) ?? []), r])
  for (const r of records) {
    if (r.type === 'color') push(idx.colors, computed('color', r.cssVar), r)
    else if (r.type === 'shadow') idx.shadows.set(computed('boxShadow', r.cssVar), r)
    else if (r.type === 'typography') idx.typography.push(r)
    else if (r.path.startsWith('radius/')) push(idx.radius, parseFloat(String(r.value)), r)
    else if (r.path.startsWith('spacing/')) push(idx.spacing, parseFloat(String(r.value)), r)
    else if (r.type === 'transition') idx.motion.set(r.cssVar.replace(/^--[a-z]+-motion-transition-/, ''), r)
    else if (r.type === 'duration') idx.durations.set(toMs(String(r.value)), r)
    else if (r.type === 'cubicBezier') idx.easings.set(normEasing(String(r.value)), r)
  }
  for (const list of idx.spacing.values()) list.sort((a, b) => rank(a) - rank(b))
  probe.remove()
  return idx
}

export const matchColor = (idx: TokenIndex, computed: string) => idx.colors.get(normalizeColor(computed)) ?? []
export const matchShadow = (idx: TokenIndex, computed: string) => idx.shadows.get(computed)
export const matchRadius = (idx: TokenIndex, px: number) => idx.radius.get(px) ?? []
export const matchSpacing = (idx: TokenIndex, px: number) => idx.spacing.get(px) ?? []

export function matchTypography(
  idx: TokenIndex,
  s: { fontFamily: string; fontSize: number; fontWeight: number; lineHeight: number },
): TokenRecord[] {
  return idx.typography.filter((r) => {
    const v = r.value as TypographyValue
    return (
      parseFloat(v.fontSize) === s.fontSize &&
      parseFloat(v.lineHeight) === s.lineHeight &&
      Number(v.fontWeight) === s.fontWeight &&
      s.fontFamily.replace(/["']/g, '').toLowerCase().startsWith(v.fontFamily.toLowerCase())
    )
  })
}

function normalizeColor(c: string) {
  // computed colors are already rgb()/rgba(); collapse "rgba(r, g, b, 1)" to rgb() so it matches the probe output
  const m = c.match(/^rgba\((\d+), (\d+), (\d+), 1\)$/)
  return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : c
}

export const rgbToHex = (c: string) => {
  const m = c.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/)
  if (!m) return c
  const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  const a = m[4] === undefined ? 1 : parseFloat(m[4])
  return `#${h(+m[1])}${h(+m[2])}${h(+m[3])}${a < 1 ? h(Math.round(a * 255)) : ''}`
}
export const isTransparent = (c: string) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent'
