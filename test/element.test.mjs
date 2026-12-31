import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { launchBrowser } from '../scripts/browser.mjs'

// element.ts reads a real page: it runs in Chrome, its types stripped by Node (22.13 on). Skipped where either is missing.
const strip = nodeModule.stripTypeScriptTypes
const browser = strip ? await launchBrowser().catch(() => null) : null
const opts = { skip: browser ? false : 'needs Chrome or Chromium, and Node with type stripping' }
let page

async function addElement(page) {
  const code = strip(readFileSync(new URL('../src/studio/element.ts', import.meta.url), 'utf8'))
  await page.addScriptTag({ type: 'module', content: `${code}\nwindow.element = { textOf, selectorOf, referenceTo }` })
  await page.waitForFunction(() => window.element)
}

before(async () => {
  if (!browser) return
  page = await browser.newPage()
  await page.setContent(`
    <button aria-label="Close">other frame</button>
    <div data-frame-body data-frame-id='a"b'>
      <main>
        <h1>Your  <b>ride</b></h1>
        <div data-component="Button" data-variant='{"kind":"primary"}'><span>Start</span></div>
        <div data-component="Button" data-variant="{}"><span>Cancel</span></div>
        <div data-component="Card"><p>First line</p><p>Second line</p></div>
        <button aria-label="Close"><svg><path d="M0 0"/></svg></button>
        <input placeholder="Email"><input value="typed" placeholder="Name">
        <input type="checkbox"><input type="radio" aria-label="Monthly">
      </main>
    </div>`)
  await addElement(page)
})
after(() => browser?.close())

test('the text of an element is what one reads on it', opts, async () => {
  const texts = await page.evaluate(() => ['h1', '[data-component=Card]', 'main > button', 'input', 'input + input', '[type=checkbox]', '[type=radio]', 'main svg'].map((s) => window.element.textOf(document.querySelector(`[data-frame-body] ${s}`))))
  assert.deepEqual(texts.map((t) => t.replace(/\n+/g, '\n')), ['Your ride', 'First line\nSecond line', 'Close', 'Email', 'typed', '', 'Monthly', ''])
})

test('the selector of each element finds that element alone', opts, async () => {
  const wrong = await page.evaluate(() => {
    const body = document.querySelector('[data-frame-body]')
    return [...body.querySelectorAll('*')].map((el) => [window.element.selectorOf(el, body), el]).filter(([s, el]) => { const all = body.querySelectorAll(s); return all.length !== 1 || all[0] !== el }).map(([s]) => s)
  })
  assert.deepEqual(wrong, [])
})

// The canvas draws every frame of a page, the MCP server one frame alone: React's useId then gives the same field another id.
test('a selector from the canvas finds the same element where its frame is drawn alone', opts, async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: 'jsx',
      contents: `
        import { useId } from 'react'
        import { createRoot } from 'react-dom/client'
        import { flushSync } from 'react-dom'
        const Field = ({ name }) => { const id = useId(); return <p><label htmlFor={id}>{name}</label><input id={id} /><button id={'radix-' + id + '-trigger'} data-layer={'hint ' + id}>?</button></p> }
        const frames = { sign: ['Code'], contact: ['Name', 'Email', 'Phone'] }
        window.draw = (ids) => flushSync(() => createRoot(document.body.appendChild(document.createElement('div'))).render(
          ids.map((id) => <div key={id} data-frame-body="" data-frame-id={id}><form id="contact_form">{frames[id].map((name) => <Field key={name} name={name} />)}</form></div>)))`,
    },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  })
  const open = async (ids) => {
    const p = await browser.newPage()
    await p.addScriptTag({ content: outputFiles[0].text })
    await p.evaluate((ids) => window.draw(ids), ids)
    return p
  }
  const canvas = await open(['sign', 'contact'])
  await addElement(canvas)
  const selectors = await canvas.evaluate(() => {
    const body = document.querySelector('[data-frame-id=contact]')
    return [...body.querySelectorAll('*')].map((el) => window.element.selectorOf(el, body))
  })
  const alone = await open(['contact'])
  const wrong = await alone.evaluate((selectors) => {
    const all = [...document.querySelectorAll('[data-frame-id=contact] *')]
    return selectors.filter((s, i) => { const found = document.querySelectorAll(s); return found.length !== 1 || found[0] !== all[i] })
  }, selectors)
  assert.deepEqual(wrong, [])
  assert.equal(selectors[0], 'form[id="contact_form"]') // an id that the design wrote stays in use
})

test('an id that React counted is not in a selector, however React writes it', opts, async () => {
  const used = await page.evaluate(() => {
    const body = document.createElement('div')
    return ['_r_1_', '_r_1v_', ':r1:', '«r1»', 'radix-_r_1_', 'radix-:r1:-content', 'email', 'user_role', 'step:review'].filter((id) => {
      body.innerHTML = '<input>'
      body.firstChild.id = id
      return window.element.selectorOf(body.firstChild, body).includes('[id=')
    })
  })
  assert.deepEqual(used, ['email', 'user_role', 'step:review'])
})

test('a reference names the frame, the element and its component', opts, async () => {
  const [inside, whole] = await page.evaluate(() => {
    const body = document.querySelector('[data-frame-body]')
    const frame = { link: 'http://localhost:5173/f/app/ride', name: 'Ride / start' }
    return [body.querySelector('[data-component=Button] span'), body].map((el) => window.element.referenceTo(el, body, frame))
  })
  assert.equal(inside, `http://localhost:5173/f/app/ride
Frame: Ride / start
Element: <span> "Start"
Component: Button {"kind":"primary"} (the element is inside it)
Selector: [data-frame-id="a\\"b"] > main:nth-child(1) > div:nth-child(2) > span:nth-child(1)`)
  assert.equal(whole, 'http://localhost:5173/f/app/ride\nFrame: Ride / start')
})
