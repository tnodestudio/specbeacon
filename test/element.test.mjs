import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { after, before, test } from 'node:test'
import { launchBrowser } from '../scripts/browser.mjs'

// element.ts reads a real page: it runs in Chrome, its types stripped by Node (22.13 on). Skipped where either is missing.
const strip = nodeModule.stripTypeScriptTypes
const browser = strip ? await launchBrowser().catch(() => null) : null
const opts = { skip: browser ? false : 'needs Chrome or Chromium, and Node with type stripping' }
let page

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
      </main>
    </div>`)
  const code = strip(readFileSync(new URL('../src/studio/element.ts', import.meta.url), 'utf8'))
  await page.addScriptTag({ type: 'module', content: `${code}\nwindow.element = { textOf, selectorOf, referenceTo }` })
  await page.waitForFunction(() => window.element)
})
after(() => browser?.close())

test('the text of an element is what one reads on it', opts, async () => {
  const texts = await page.evaluate(() => ['h1', '[data-component=Card]', 'main > button', 'input', 'input + input', 'main svg'].map((s) => window.element.textOf(document.querySelector(`[data-frame-body] ${s}`))))
  assert.deepEqual(texts.map((t) => t.replace(/\n+/g, '\n')), ['Your ride', 'First line\nSecond line', 'Close', 'Email', 'typed', ''])
})

test('the selector of each element finds that element alone', opts, async () => {
  const wrong = await page.evaluate(() => {
    const body = document.querySelector('[data-frame-body]')
    return [...body.querySelectorAll('*')].map((el) => [window.element.selectorOf(el, body), el]).filter(([s, el]) => { const all = body.querySelectorAll(s); return all.length !== 1 || all[0] !== el }).map(([s]) => s)
  })
  assert.deepEqual(wrong, [])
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
