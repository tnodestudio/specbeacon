// The CSS variables of an app, as tokens of a new design (scripts/css-tokens.mjs)
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { importCssTokens, toHex, tookLine, toPx } from '../scripts/css-tokens.mjs'
import { fromCode } from '../scripts/existing.mjs'
import { ROOT } from '../scripts/project.mjs'

const dir = mkdtempSync(join(tmpdir(), 'ds-css-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const starter = () => JSON.parse(readFileSync(join(ROOT, 'templates', 'project', 'tokens.json'), 'utf8'))
const take = (css, uses) => {
  writeFileSync(join(dir, 'a.css'), css)
  const tokens = starter()
  return { tokens, took: importCssTokens(dir, ['a.css'], tokens, uses) }
}

test('colours of every notation become hex, and anything else is no colour', () => {
  for (const [css, is] of [
    ['#abc', '#AABBCC'], ['#11223344', '#11223344'], ['#112233ff', '#112233'], ['white', '#FFFFFF'],
    ['rgb(255 0 0 / 50%)', '#FF000080'], ['rgba(0, 128, 255, 1)', '#0080FF'],
    ['hsl(0 100% 50%)', '#FF0000'], ['hsl(-120, 100%, 50%)', '#0000FF'], ['222.2 47.4% 11.2%', '#0F172A'],
    ['oklch(1 0 0)', '#FFFFFF'], ['oklch(0.205 0 0)', '#171717'], ['oklch(62.8% 0.2577 29.23)', '#FF0000'], ['oklab(0 none none)', '#000000'],
  ]) assert.equal(toHex(css), is, css)
  for (const css of ['', '4px', 'red-ish', 'color-mix(in srgb, red, blue)', 'rgb(1 2)', '1 2 3', 'hsl(var(--x))', '#12345']) assert.equal(toHex(css), null, css)
})

test('lengths come in px, with the sums that radius scales use', () => {
  for (const [css, is] of [['0.625rem', '10px'], ['6px', '6px'], ['0', '0px'], ['calc(0.625rem - 4px)', '6px'], ['calc(0.5rem * 1.5)', '12px'], ['calc(2px - 1rem)', '0px'], ['12', null], ['50%', null], ['calc(1px + 2)', null]]) assert.equal(toPx(css), is, css)
})

test('a shadcn theme: the light values, by their own names and in the roles of the starter', () => {
  const { tokens, took } = take(
    `@import "tailwindcss";
    @theme inline { --color-primary: var(--primary); --color-background: var(--background); --radius-sm: calc(var(--radius) - 4px); --radius-md: calc(var(--radius) - 2px); --radius-lg: var(--radius); --font-sans: var(--font-geist); }
    :root { --radius: 0.625rem; --background: oklch(1 0 0); --foreground: #111; --primary: hsl(var(--p)); --p: 0 100% 50%; --destructive: #c00; --loop: var(--loop); --tw-ring: #fff; }
    .dark { --background: #000; --primary: #0f0; }
    @media (prefers-color-scheme: dark) { :root { --foreground: #fff } }`,
    (name) => ['primary-normal', 'primary-light', 'text-normal', 'background-50'].includes(name),
  )
  const values = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.$value]))
  assert.deepEqual(values(tokens.color.app), { primary: '#FF0000', background: '#FFFFFF', foreground: '#111111', p: '#FF0000', destructive: '#CC0000' })
  assert.deepEqual([tokens.color.primary.normal.$value, tokens.color.text.normal.$value, tokens.color.background['50'].$value, tokens.color.aux.red['500'].$value], ['#FF0000', '#111111', '#FFFFFF', '#CC0000'])
  // what the starter needs stays and says so; its other colours go
  assert.match(tokens.color.primary.light.$description, /not from the app/)
  assert.deepEqual([tokens.color.primary.dark, tokens.color.secondary, tokens.color.aux.green], [undefined, undefined, undefined])
  assert.deepEqual(values(tokens.radius), { small: '6px', medium: '8px', large: '10px', xlarge: '28px' })
  assert.equal(tokens.typography.fontFamily.body.$value, 'Roboto') // set at run time: not known here
  assert.equal(tookLine(took), '5 colours, 3 radii')
})

test('fonts reach the text styles, one --radius is the usual corner, and a page colour without its text is not used', () => {
  const { tokens, took } = take(`:root { --font-body: "Inter", sans-serif; --font-heading: Lora; --radius: 8px; --background: #000; }`)
  assert.deepEqual([tokens.typography.desktop.body.small.regular.$value.fontFamily, tokens.typography.mobile.heading.h1.$value.fontFamily], ['Inter', 'Lora'])
  assert.deepEqual([tokens.radius.medium.$value, tokens.color.background['50'].$value], ['8px', '#FEFEFE'])
  assert.equal(tookLine(took), '1 colour, 1 radius, 2 fonts')
})

test('two apps: the first value stays, the other is named, and text and page come from one of them', () => {
  writeFileSync(join(dir, 'b.css'), ':root { --primary: #0f0; --background: #fff; --foreground: #111; --radius: 8px }')
  writeFileSync(join(dir, 'a.css'), ':root { --primary: #f00; --background: #000; --radius: 8px }')
  const tokens = starter()
  const { left } = importCssTokens(dir, ['a.css', 'b.css'], tokens)
  assert.deepEqual(left, { 'b.css': ['--primary', '--background'] })
  assert.deepEqual([tokens.color.primary.normal.$value, tokens.color.text.normal.$value, tokens.color.background['50'].$value], ['#FF0000', '#202020', '#FEFEFE'])
  assert.match(fromCode({ apps: [], styles: [], components: [], screens: [], assets: [] }, 'Shop', '1 colour', left), /`b\.css` \(--primary, --background\)/)
})

test('a stylesheet with no tokens, or that cannot be read, changes nothing', () => {
  for (const css of ['a { color: red; --own: #fff }', ':root { --x: ', '--a: #fff']) {
    const { tokens, took } = take(css)
    assert.deepEqual([tokens, tookLine(took)], [starter(), ''], css)
  }
})
