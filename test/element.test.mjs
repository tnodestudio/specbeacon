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
  await page.addScriptTag({ type: 'module', content: `${code}\nwindow.element = { layerAt, textOf, selectorOf, referenceTo }` })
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
        ${['_r_1_', '_r_1v_', ':r1:', '«r1»', 'radix-_r_1_', 'radix-:r1:-content', 'email', 'user_role', 'step:review'].map((id) => `<i id="${id}"></i>`).join('')}
      </main>
    </div>`)
  await addElement(page)
})
after(() => browser?.close())

test('the text of an element is what one reads on it', opts, async () => {
  const texts = await page.evaluate(() => ['h1', '[data-component=Card]', 'main > button', 'input', 'input + input', '[type=checkbox]', '[type=radio]', 'main svg'].map((s) => window.element.textOf(document.querySelector(`[data-frame-body] ${s}`))))
  assert.deepEqual(texts.map((t) => t.replace(/\n+/g, '\n')), ['Your ride', 'First line\nSecond line', 'Close', 'Email', 'typed', '', 'Monthly', ''])
})

test('the selector of each element finds that element alone, by its id unless React counted it', opts, async () => {
  const [wrong, byId] = await page.evaluate(() => {
    const body = document.querySelector('[data-frame-body]')
    const wrong = [...body.querySelectorAll('*')].map((el) => [window.element.selectorOf(el, body), el]).filter(([s, el]) => { const all = body.querySelectorAll(s); return all.length !== 1 || all[0] !== el }).map(([s]) => s)
    return [wrong, [...body.querySelectorAll('i')].filter((el) => window.element.selectorOf(el, body).includes('[id=')).map((el) => el.id)]
  })
  assert.deepEqual(wrong, [])
  assert.deepEqual(byId, ['email', 'user_role', 'step:review'])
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

test('the element at a point is the one drawn there, not the owner of a pseudo-element stretched over it', opts, async () => {
  const p = await browser.newPage()
  await p.setContent(`
    <style>
      body { margin: 0 } [data-frame-body] { position: relative; width: 400px; height: 400px; font: 16px/20px monospace }
      #card { position: absolute; left: 0; top: 0; width: 200px; height: 200px }
      #photo { height: 100px } #link::before { content: ''; position: absolute; inset: 0; z-index: 2 }
      #hairline { position: absolute; left: 0; top: 250.3px; width: 100px; height: 0.4px; background: red }
      svg { position: absolute; left: 0; top: 300px }
    </style>
    <div data-frame-body>
      <div id="card"><div id="photo"></div><a id="link" href="#">Aesop</a></div>
      <div id="hairline"></div>
      <svg width="100" height="40"><path id="line" d="M0 20H100" stroke="red" stroke-width="10"/></svg>
    </div>`)
  await addElement(p)
  const at = (x, y) => p.evaluate(([x, y]) => { const el = window.element.layerAt(x, y); return el && (el.id || el.localName) }, [x, y])
  assert.equal(await p.evaluate(() => document.elementsFromPoint(50, 50)[0].id), 'link') // what the browser says
  assert.equal(await at(50, 50), 'photo')
  assert.equal(await at(150, 180), 'card')
  assert.equal(await at(10, 110), 'link')
  assert.equal(await at(50, 250), 'hairline')
  assert.equal(await at(50, 323), 'line')
  assert.equal(await at(300, 100), 'div') // the frame
  assert.equal(await at(600, 100), null)
  await p.close()
})

test('a badge or an icon drawn by a pseudo-element, and a text that runs out of its box, give their element', opts, async () => {
  const p = await browser.newPage()
  await p.setContent(`
    <style>
      body { margin: 0 } [data-frame-body] { position: relative; width: 400px; height: 400px; font: 16px/20px monospace }
      [data-frame-body] > * { position: absolute; margin: 0 }
      #text, #both { left: 0; width: 100px; height: 20px } #text { top: 0 } #both { top: 100px }
      #both::after { content: ''; position: absolute; left: 0; top: 0; width: 5px; height: 5px }
      #badge { left: 200px; top: 20px; width: 40px; height: 20px }
      #badge::after { content: ''; position: absolute; left: 50px; top: -20px; width: 20px; height: 20px; background: rgb(0, 0, 0) }
      #icon { left: 300px; top: 0 } #icon::before { content: '★'; position: absolute; left: 0; top: 0 }
      #ring { left: 200px; top: 100px } #ring::before { content: ''; position: absolute; width: 40px; height: 40px; border: 2px solid red }
      #faded { left: 200px; top: 200px } #faded::before { content: ''; position: absolute; width: 40px; height: 40px; background: red; opacity: 0 }
    </style>
    <div data-frame-body>
      <p id="text">one two three four five six</p><p id="both">one two three four five six</p>
      <span id="badge">Cart</span><i id="icon"></i><i id="ring"></i><i id="faded"></i>
    </div>`)
  await addElement(p)
  const at = (x, y) => p.evaluate(([x, y]) => { const el = window.element.layerAt(x, y); return el && (el.id || el.localName) }, [x, y])
  assert.equal(await at(10, 50), 'text') // its third line
  assert.equal(await at(10, 150), 'both') // and with an unseen pseudo-element
  assert.equal(await at(260, 10), 'badge')
  assert.equal(await at(304, 10), 'icon')
  assert.equal(await at(220, 120), 'ring')
  assert.equal(await at(220, 220), 'div') // nothing is seen there but the frame
  await p.close()
})

test('a hairline with a wider, unseen grab area is found at each zoom', opts, async () => {
  const p = await browser.newPage()
  await p.setContent(`
    <style>
      body { margin: 0 } [data-frame-body] { position: relative; width: 400px; height: 400px; transform-origin: 0 0 }
      #handle { position: absolute; left: 100px; top: 0; width: 1px; height: 400px; background: red }
      #handle::after { content: ''; position: absolute; inset: 0 -8px }
    </style>
    <div data-frame-body><div id="handle"></div></div>`)
  await addElement(p)
  const missed = await p.evaluate(() => {
    const body = document.querySelector('[data-frame-body]')
    const missed = []
    for (const zoom of [1, 0.5, 0.25]) for (let i = 0; i <= 10; i++) {
      body.style.transform = `translateX(${i / 10}px) scale(${zoom})`
      const r = document.querySelector('#handle').getBoundingClientRect()
      // the whole pixel that the line is painted in
      if (window.element.layerAt(Math.round(r.left), 50)?.id !== 'handle') missed.push([zoom, i])
    }
    return missed
  })
  assert.deepEqual(missed, [])
  await p.close()
})

test('a pseudo-element shows nothing where its shadow or gradient is fully transparent', opts, async () => {
  const p = await browser.newPage()
  const layers = {
    'box-shadow: 0 0 #0000': 'photo',
    'box-shadow: 0 0 #0000, 0 0 0 0 rgb(0 0 0 / 0)': 'photo',
    'background: linear-gradient(transparent, transparent)': 'photo',
    'background: oklch(0.5 0.1 200 / 0)': 'photo',
    'box-shadow: 0 0 #0000, 0 0 4px black': 'link',
    'background: linear-gradient(transparent, black)': 'link',
    'background: linear-gradient(transparent, currentcolor)': 'link',
    'background: url(data:image/gif;base64,R0lGODlhAQABAAAAACw=)': 'link',
  }
  await p.setContent(`
    <style>body { margin: 0 } .card { position: relative; width: 100px; height: 60px } .photo { height: 30px } .link::before { content: ''; position: absolute; inset: 0 }
    ${Object.keys(layers).map((css, i) => `#c${i} .link::before { ${css} }`).join('\n')}</style>
    <div data-frame-body>${Object.keys(layers).map((_, i) => `<div class="card" id="c${i}"><div class="photo"></div><a class="link">Aesop</a></div>`).join('')}</div>`)
  await addElement(p)
  const found = await p.evaluate((n) => Array.from({ length: n }, (_, i) => window.element.layerAt(50, i * 60 + 10)?.className), Object.keys(layers).length)
  assert.deepEqual(Object.fromEntries(Object.keys(layers).map((css, i) => [css, found[i]])), layers)
  await p.close()
})
