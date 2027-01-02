// Design tokens that an app keeps as CSS variables (`:root`, Tailwind v4 `@theme`), put into a new design's tokens.json.
// `specbeacon init --from-code` uses it, so that the Foundations pages show the app's colours, radius and fonts from the start.
//
// Every colour goes to color.app under the app's own name. The ones with a well-known name (primary, background, ...) also
// fill the starter token with that role, which the starter's pages and helpers use. Only the light theme is read, and only
// values that are certain: what is set at run time, in a theme file of another language or in a Tailwind config is left
// for the agent (design/FROM-CODE.md).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss from 'postcss'

/** Starter token -> the names an app gives to that role, the surest first. */
const ROLES = {
  'primary.normal': ['primary', 'brand', 'primary-500', 'brand-500'],
  'aux.red.500': ['destructive', 'danger', 'error'],
  'aux.green.500': ['success'],
  'aux.yellow.500': ['warning'],
  'aux.blue.500': ['info'],
  'grey.100': ['border'],
  'text.disabled': ['muted-foreground', 'text-muted'],
}
/** Text and the page behind it: taken together from one stylesheet or not at all, so that text stays readable. */
const PAGE = { 'text.normal': ['foreground', 'text'], 'background.50': ['background', 'bg'] }
const RADII = { sm: 'small', md: 'medium', lg: 'large', xl: 'xlarge' }
const GENERIC = /^(ui-)?(sans-serif|serif|monospace|rounded|system-ui|cursive|fantasy|inherit|initial|-apple-system|BlinkMacSystemFont)$/i

const clamp = (x) => Math.min(1, Math.max(0, x))
const byte = (x) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0')
const hex = (rgb, a) => `#${rgb.map(byte).join('')}${a < 1 ? byte(a) : ''}`.toUpperCase()

function hsl(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}
function oklab(L, a, b) {
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3)
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
}

/** A CSS colour as #RRGGBB or #RRGGBBAA, or null when it is not one we can be sure of. Takes "222 47% 11%", the HSL of older shadcn themes, too. */
export function toHex(css) {
  const v = css.trim().toLowerCase()
  const named = { white: '#FFFFFF', black: '#000000', transparent: '#00000000' }[v]
  if (named) return named
  const h = v.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/)?.[1]
  if (h) return `#${(h.length < 6 ? h.replace(/./g, '$&$&') : h).replace(/^(.{6})ff$/, '$1')}`.toUpperCase()
  const fn = v.match(/^(rgb|hsl|oklch|oklab)a?\(([^()]*)\)$/) ?? (/^[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%(\s*\/\s*[\d.]+%?)?$/.test(v) ? [v, 'hsl', v] : null)
  if (!fn) return null
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3 || parts.length > 4 || parts.some((p) => !/^(none|[+-]?(\d+\.?\d*|\.\d+)(e-?\d+)?(%|deg)?)$/.test(p))) return null
  /** The number, where 100% is `full`. */
  const num = (i, full = 1) => (parts[i] === 'none' ? 0 : parseFloat(parts[i]) * (parts[i].endsWith('%') ? full / 100 : 1))
  const a = parts[3] ? clamp(num(3)) : 1
  const turn = (i) => ((num(i) % 360) + 360) % 360
  if (fn[1] === 'rgb') return hex([0, 1, 2].map((i) => num(i, 255) / 255), a)
  if (fn[1] === 'hsl') return hex(hsl(turn(0), clamp(parseFloat(parts[1]) / 100 || 0), clamp(parseFloat(parts[2]) / 100 || 0)), a)
  if (fn[1] === 'oklab') return hex(oklab(num(0), num(1, 0.4), num(2, 0.4)), a)
  const angle = (turn(2) * Math.PI) / 180
  return hex(oklab(num(0), num(1, 0.4) * Math.cos(angle), num(1, 0.4) * Math.sin(angle)), a)
}

/** A length in px, rem or em ("0.5rem", "calc(0.5rem - 2px)") as "8px", or null. */
export function toPx(css) {
  const one = (s) => {
    const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem|em)?$/)
    return m ? { n: parseFloat(m[1]) * (m[2] && m[2] !== 'px' ? 16 : 1), unit: Boolean(m[2]) || parseFloat(m[1]) === 0 } : null
  }
  const px = (n) => (n >= 0 ? `${+n.toFixed(2)}px` : '0px')
  const calc = css.trim().match(/^calc\(\s*(\S+)\s+([-+*/])\s+(\S+)\s*\)$/) ?? css.trim().match(/^calc\(\s*([^\s*/]+)\s*([*/])\s*([^\s*/]+)\s*\)$/)
  if (!calc) {
    const v = one(css.trim())
    return v?.unit ? px(v.n) : null
  }
  const [a, b] = [one(calc[1]), one(calc[3])]
  if (!a || !b) return null
  if (calc[2] === '*') return a.unit !== b.unit ? px(a.n * b.n) : null
  if (calc[2] === '/') return a.unit && !b.unit && b.n ? px(a.n / b.n) : null
  return a.unit && b.unit ? px(calc[2] === '+' ? a.n + b.n : a.n - b.n) : null
}

/** The custom properties of the light theme in these stylesheets: name -> { value, file, others }. The first file that has one wins; `others` are the files that give it another value. */
function variables(root, files) {
  const all = new Map()
  for (const file of files.filter((f) => f.endsWith('.css'))) {
    const mine = new Map()
    try {
      postcss.parse(readFileSync(join(root, file), 'utf8')).walkDecls(/^--/, (d) => {
        for (let p = d.parent; p && p.type !== 'root'; p = p.parent) {
          const light = p.type === 'rule' ? p.selectors.some((s) => /^(:root|html|:host|\.light|:root\.light|\[data-theme=["']?light["']?\])$/.test(s.trim())) : p.name === 'theme' || p.name === 'layer'
          if (!light) return
        }
        if (d.parent.type !== 'root') mine.set(d.prop, { value: d.value, file })
      })
    } catch {
      continue // not CSS that can be read
    }
    for (const [k, v] of mine) {
      if (!all.has(k)) all.set(k, { ...v, others: [] })
      else if (all.get(k).value !== v.value) all.get(k).others.push(file)
    }
  }
  return all
}

/** The value with every var() followed, or null when one is not defined here. */
function follow(vars, value, seen = []) {
  let known = true
  const out = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, name, fallback) => {
    const next = vars.has(name) && !seen.includes(name) ? follow(vars, vars.get(name).value, [...seen, name]) : fallback?.trim()
    if (!next) known = false
    return next ?? ''
  })
  return known && !/var\(/.test(out) ? out.trim() : null
}

/**
 * Puts the variables of these stylesheets into the starter's tokens (changed in place). `uses` says whether the starter
 * still needs a colour of its own ("primary-light"); the others go, because they are not the app's.
 * Returns what it took, { colours, radii, fonts } as counts, and `left`: the variables that another stylesheet (of a second
 * app, say) sets to another value, which was not taken: { file: names }.
 */
export function importCssTokens(root, files, tokens, uses = () => true) {
  const vars = variables(root, files)
  const from = (name) => `${name} in ${vars.get(name).file}`
  const colours = new Map() // the app's name without --color- -> { hex, from }
  const lengths = new Map()
  for (const [name, { value }] of vars) {
    if (name.startsWith('--tw-')) continue
    const v = follow(vars, value)
    if (!v) continue
    const key = name.replace(/^--(color-)?/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
    const colour = toHex(v)
    if (colour && key && !colours.has(key)) colours.set(key, { hex: colour, from: from(name), file: vars.get(name).file })
    const radius = name.match(/^--(?:border-)?radius(?:-([a-z0-9]+))?$/)
    if (radius && toPx(v)) lengths.set(radius[1] ?? '', { px: toPx(v), from: from(name) })
  }

  const set = (path, value, description) => {
    const keys = path.split('.')
    const group = keys.slice(0, -1).reduce((o, k) => (o[k] ??= {}), tokens)
    group[keys.at(-1)] = { $type: path.startsWith('color.') ? 'color' : 'dimension', $value: value, $description: description }
  }
  if (colours.size) {
    const pick = (names) => colours.get(names.find((n) => colours.has(n)))
    const roles = Object.entries(ROLES).map(([path, names]) => [path, pick(names)])
    const page = Object.entries(PAGE).map(([path, names]) => [path, pick(names)])
    const taken = [...roles, ...(page.every(([, c]) => c && c.file === page[0][1]?.file) ? page : [])].filter(([, c]) => c)
    const mine = new Set(taken.map(([path]) => path))
    const prune = (node, path) => {
      for (const [k, v] of Object.entries(node)) {
        const at = [...path, k]
        if (!('$value' in v)) prune(v, at)
        else if (uses(at.join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase())) v.$description = 'Starter value, not from the app.'
        else if (!mine.has(at.join('.'))) delete node[k]
        if (node[k] && !Object.keys(node[k]).length) delete node[k]
      }
    }
    prune(tokens.color, [])
    for (const [path, c] of taken) set(`color.${path}`, c.hex, c.from)
    for (const [name, c] of colours) set(`color.app.${name}`, c.hex, c.from)
  }

  // one --radius is the app's usual corner; with a scale it is only the scale's base
  if (lengths.has('') && !lengths.has('md')) lengths.set('md', lengths.get(''))
  const given = lengths.size
  for (const [name, r] of lengths) if (name) set(`radius.${RADII[name] ?? name}`, r.px, r.from)

  const font = (...names) => {
    for (const n of names) {
      const first = vars.has(n) && follow(vars, vars.get(n).value)?.split(',')[0].trim().replace(/^["']|["']$/g, '')
      if (first && /^[\w .-]+$/.test(first) && !GENERIC.test(first)) return { family: first, from: from(n) }
    }
  }
  const body = font('--font-sans', '--font-body', '--font-family', '--font-base')
  const display = font('--font-display', '--font-heading', '--font-title') ?? body
  for (const [name, f] of [['body', body], ['display', display]]) if (f) Object.assign(tokens.typography.fontFamily[name], { $value: f.family, $description: f.from })
  const styles = (node, heading) => {
    for (const [k, v] of Object.entries(node)) {
      const f = heading || k === 'heading' ? display : body
      if (v?.$type === 'typography') {
        if (f) v.$value.fontFamily = f.family
      } else if (v && typeof v === 'object' && k !== 'fontFamily') styles(v, heading || k === 'heading')
    }
  }
  styles(tokens.typography, false)
  const left = {}
  for (const [name, { value, others }] of vars) {
    const v = follow(vars, value)
    if (v && (toHex(v) || /^--(border-)?radius(-|$)|^--font-/.test(name))) for (const file of others) (left[file] ??= []).push(name)
  }
  return { left, colours: colours.size, radii: lengths.has('') && given > 1 ? given - 1 : given, fonts: new Set([body?.family, display?.family].filter(Boolean)).size }
}

/** "24 colours, 4 radii, 1 font", or '' when nothing was taken. */
export const tookLine = ({ colours, radii, fonts }) => [[colours, 'colour', 'colours'], [radii, 'radius', 'radii'], [fonts, 'font', 'fonts']].filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ')
