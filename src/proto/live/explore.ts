// Walks one interactive prototype the way a tester would, for `specbeacon check` (scripts/check.mjs imports this file
// in the page; the studio itself never loads it). From the first screen on: it takes every branch of every decision,
// taps every button and link, with the form empty and filled, goes on from what a tap adds to the screen (a dialog, a
// row), and follows each new screen. Screens' timers run on a clock of its own, so a 30 second countdown costs no time.
import { tryKey, type Decision, type LiveSteps, type Onward } from './decisions'

/** What the player (LivePlayer.tsx) offers scripts as window.__live. */
export interface LiveHook {
  go(id: string): void
  screens(): string[]
  /** The screen that shows. `nav` changes with every navigation; `tried` has the tryKey of each branch taken so far. */
  now(): { id: string; nav: number; title: string; loading: boolean; missing: boolean; decisions: readonly Decision[]; next: readonly Onward[]; fill: LiveSteps['fill']; tried: string[] }
  pick(key: string, label: string): void
  leave(n: Onward): void
  /** Remembers the prototype as it is now; the returned function puts it back, with the screen started afresh. */
  save(): () => void
  restart(): void
  /** What the screens have stored so far, as text: an account signed up earlier can open ways a first visit has not. */
  stored(): string
}

export interface Walk {
  screens: string[]
  taps: number
  /** Broken: an error, or a way on to a screen that does not exist. */
  problems: string[]
  /** Branches of decisions the walk could not take, e.g. behind a form that refuses its sample entries. */
  untaken: string[]
  /** Taps that change nothing, e.g. a menu item that is not designed yet. */
  idle: { screen: string; tap: string }[]
  /** The walk ended at its time limit. */
  stopped: boolean
}

interface Step {
  fill?: boolean
  pick?: [key: string, label: string]
  tap?: string
  leave?: Onward
}
interface Place {
  id: string
  title: string
  restore: () => void
  /** Steps on this screen that lead here: they open a dialog, add a row, …. */
  inside: Step[]
  /** It has ways on outside the app that were not there before. */
  ways: boolean
  /** The screen goes on by itself: its taps happen before that. */
  moves: boolean
  again?: boolean
}

/** How long a step may take on the screens' clock. Longer than a resend countdown. */
const WAIT = 65000
/** Places looked at on one screen: the screen, its dialogs, what its taps add. */
const PLACES = 16
/** How often a screen is passed again with other things stored, to find what that opens further on. */
const VISITS = 6
const TAPPABLE = 'button, a, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=combobox]:not(input), [data-component="button"]'
const OPTION = '[role=option], [role=radio], input[type=radio]'
const DIALOG = '[role=dialog], [role=alertdialog], .live-modal'
const tidy = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const roots = () => [...document.querySelectorAll('.live-screen, .live-layer')]

function shown(el: Element) {
  const s = getComputedStyle(el)
  return el.getClientRects().length > 0 && s.visibility !== 'hidden' && s.pointerEvents !== 'none' && !el.closest('[inert], [aria-hidden=true]')
}
/** The dialog on top, else the whole screen: what a person can reach now. */
const reach = () => {
  const dialogs = roots().flatMap((r) => [...r.querySelectorAll(DIALOG)]).filter(shown)
  return dialogs.length ? [dialogs[dialogs.length - 1]] : roots()
}
const inReach = (selector: string) => reach().flatMap((r) => [...r.querySelectorAll(selector)])
const textOf = (el: Element | null | undefined) => tidy(el instanceof HTMLElement ? el.innerText : el?.textContent)
/** What a person would call it. A dropdown goes by its field's label: its own text is the choice, or "Select". */
function labelOf(el: Element) {
  const by = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(' ')
  const field = el.matches('[role=combobox]') ? textOf((el as HTMLButtonElement).labels?.[0]) : ''
  return tidy(el.getAttribute('aria-label') || by || field || textOf(el) || el.getAttribute('title') || el.querySelector('img')?.alt).slice(0, 60)
}
const look = () => roots().map((r) => r.innerHTML).join()

/** Buttons and links by label; of several with one label, the first. */
function tappables() {
  const out = new Map<string, HTMLElement>()
  // of a long list (banks, countries) the first few stand for all
  const listed = new Map<Element | null, number>()
  for (const el of inReach(TAPPABLE) as HTMLElement[]) {
    if (el.matches(OPTION)) {
      const list = el.closest('[role=listbox], [role=radiogroup]')
      listed.set(list, (listed.get(list) ?? 0) + 1)
      if (listed.get(list)! > 3) continue
    }
    const label = labelOf(el)
    if (label && !out.has(label) && shown(el) && !el.matches(':disabled, [aria-disabled=true]')) out.set(label, el)
  }
  return out
}

type Field = HTMLInputElement | HTMLTextAreaElement
const fieldName = (el: Field) => tidy(el.getAttribute('aria-label') || textOf(el.labels?.[0]) || el.placeholder || el.name)
const entryFor = (name: string, own: LiveSteps['fill']) => Object.entries(own ?? {}).find(([label]) => name.toLowerCase().startsWith(label.toLowerCase()))?.[1]

/** What to type into a field: the screen's own entry for it (`steps.fill`), else one a form is likely to accept. */
function sample(el: Field, own: LiveSteps['fill']) {
  const kind = `${el.type} ${el.inputMode} ${el.autocomplete}`
  const label = fieldName(el)
  const given = entryFor(label, own)
  if (given !== undefined) return given
  // "e.g. 123-45678-9": the design's own example
  const example = el.placeholder.match(/^(?:e\.g\.?|for example)[:,]?\s+(.+)$/i)?.[1]
  if (/email/.test(kind)) return 'sam.tan@example.com'
  if (/password/.test(kind)) return 'Harbour-Lime-42'
  if (example) return example
  if (/one-time-code/.test(kind) || el.maxLength === 1) return '123456'.slice(0, el.maxLength > 0 ? el.maxLength : 6)
  // the number keyboard also serves account and card numbers
  if (/\btel\b/.test(kind)) return /phone|mobile|contact/i.test(label) ? '91234567' : '1234567890'
  if (el.type === 'number') return (el as HTMLInputElement).min || '1'
  if (/numeric|decimal/.test(kind)) return '123456789'.slice(0, el.maxLength > 0 ? el.maxLength : 9)
  return { date: '2030-01-15', time: '09:00', month: '2030-01', week: '2030-W03', 'datetime-local': '2030-01-15T09:00', url: 'https://example.com' }[el.type] ?? 'Sample text'
}

/** Fills the empty fields in reach, dropdowns and boxes made of buttons too; false when there are none. */
async function fillForm(own: LiveSteps['fill'], refused: Set<string>, wait: () => Promise<void>) {
  let any = false
  const press = async (el: Element | undefined) => {
    if (!el) return
    ;(el as HTMLElement).click()
    any = true
    await wait()
  }
  const set = (el: Field | HTMLSelectElement, value: string) => {
    // React hears of the change only through the native setter and its event
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    any = true
  }
  for (const el of inReach('input, textarea, select')) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || el.disabled) continue
    if (el instanceof HTMLSelectElement) {
      const option = [...el.options].find((o) => o.value && !o.disabled)
      if (!el.value && option) set(el, option.value)
    } else if (el.type === 'checkbox' || el.type === 'radio') {
      const group = el.type === 'radio' && el.name ? inReach(`input[type=radio][name="${CSS.escape(el.name)}"]`) : [el]
      if (!group.some((x) => (x as HTMLInputElement).checked)) {
        el.click()
        any = true
      }
    } else if (!/hidden|file|range|color|button|submit|reset|image/.test(el.type) && !el.readOnly && !el.value && !refused.has(fieldName(el))) set(el, sample(el, own))
  }
  await wait()
  for (const el of inReach('[role=checkbox][aria-checked=false]:not(input)')) if (shown(el)) await press(el)
  for (const el of inReach('[role=radiogroup]')) if (shown(el) && !el.querySelector('[aria-checked=true], :checked')) await press(el.querySelector('[role=radio]:not([aria-disabled=true]), input[type=radio]:enabled') ?? undefined)
  for (const el of inReach('[role=combobox]:not(input, select, :disabled)')) {
    if (!shown(el)) continue
    const before = new Set(inReach(OPTION))
    await press(el)
    await press(inReach(OPTION).find((o) => !before.has(o) && shown(o)))
    if (el.getAttribute('aria-expanded') === 'true') document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }
  return any
}

/** Timers on a clock that only moves when told to. */
function ownClock() {
  const timers = new Map<number, { due: number; every?: number; fn: () => void }>()
  let at = 0
  let ids = 1e6
  const add = (every: boolean) => (fn: TimerHandler, ms = 0, ...args: unknown[]) => {
    const wait = Math.max(0, Number(ms) || 0)
    timers.set(++ids, { due: at + wait, every: every ? Math.max(1, wait) : undefined, fn: () => typeof fn === 'function' && fn(...args) })
    return ids
  }
  const clear = window.clearTimeout.bind(window)
  Object.assign(window, { setTimeout: add(false), setInterval: add(true) })
  window.clearTimeout = window.clearInterval = (id) => void (timers.delete(Number(id)) || clear(id))
  // a few turns of the event loop: React renders in one and runs effects in the next
  const channel = new MessageChannel()
  const turn = () =>
    new Promise<void>((done) => {
      channel.port1.onmessage = () => done()
      channel.port2.postMessage(0)
    })
  const turns = async () => {
    for (let i = 0; i < 4; i++) await turn()
  }
  return {
    turns,
    reset: () => timers.clear(),
    /** Runs the timers of the next `ms`, until `stop` (asked after each one) says so. */
    async run(ms: number, stop: () => boolean) {
      const end = at + ms
      await turns()
      for (let i = 0; i < 500 && !stop(); i++) {
        // an animation that a screen waits for (onAnimationEnd) ends at once; loops go on
        const playing = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity && roots().some((r) => r.contains((a.effect as KeyframeEffect).target)))
        if (playing.length) {
          for (const a of playing) a.finish()
          await new Promise((r) => requestAnimationFrame(r))
          await turns()
          continue
        }
        const next = [...timers].reduce<[number, number] | null>((a, [id, t]) => (t.due <= end && (!a || t.due < a[1]) ? [id, t.due] : a), null)
        if (!next) break
        const t = timers.get(next[0])!
        at = t.due
        if (t.every) t.due += t.every
        else timers.delete(next[0])
        try {
          t.fn()
        } catch (e) {
          reportError(e)
        }
        await turns()
      }
      at = Math.max(at, end)
    },
  }
}

/** Walks the prototype that is open in the player. */
export async function explore(limitMs = 45000): Promise<Walk> {
  // the player replaces the hook on every render: always ask the latest
  const live = () => (window as unknown as { __live: LiveHook }).__live
  const clock = ownClock()
  const start = performance.now()
  const errors: string[] = []
  let left = false
  const addError = (e: unknown) => errors.push(tidy(e instanceof Error ? e.message : String(e)).slice(0, 240))
  window.addEventListener('error', (e) => addError(e.error ?? e.message))
  window.addEventListener('unhandledrejection', (e) => addError(e.reason))
  const log = console.error
  console.error = (...args: unknown[]) => {
    // React's messages are a format and its values
    const [format, ...values] = args
    addError(typeof format === 'string' ? format.replace(/%[sdo]/g, () => String(values.shift() ?? '')) : format)
    log(...args)
  }
  // links out of the prototype work, but must not take the page away
  window.addEventListener('click', (e) => {
    const a = (e.target as Element).closest?.('a[href]')
    if (!a || e.defaultPrevented || /^#?$/.test(a.getAttribute('href')!)) return
    e.preventDefault()
    left = true
  })
  window.open = () => ((left = true), null)
  window.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return
    e.preventDefault()
    addError('the form is sent by the browser, which reloads the page (its onSubmit does not call preventDefault)')
  })

  const out: Walk = { screens: [], taps: 0, problems: [], untaken: [], idle: [], stopped: false }
  const problem = (text: string) => void (out.problems.includes(text) || out.problems.push(text))
  const queue: Place[] = []
  /** Screens seen before, reached with other things stored: only the taps that led on are followed again. */
  const again: Place[] = []
  const visits = new Map<string, Set<string>>()
  const onward = new Map<string, { inside: Step[]; step: Step }[]>()
  const known = new Set<string>()
  /** Per screen: the taps it has offered so far, and the places looked at. */
  const offered = new Map<string, Set<string>>()
  const places = new Map<string, number>()
  /** Per screen: the fields that took no likely entry. Left empty from then on, as optional ones can be. */
  const refused = new Map<string, Set<string>>()
  const decisions = new Map<string, { d: Decision; title: string }>()
  const idle = new Map<string, { screen: string; tap: string; is: boolean }>()
  /** The tap that takes a decision, once found. */
  const triggers = new Map<string, string>()

  const add = (inside: Step[], from?: Place) => {
    const { id, title, decisions: ds, next } = live().now()
    // what can be decided here, and the ways on outside the app: they can depend on what happened before
    const on = [id, ...ds.map((d) => `${d.key}: ${d.choices.filter((c) => !c.off).map((c) => c.label)}`), ...next.map((n) => n.label)].join('\n')
    const ways = !known.has(on)
    const taps = offered.get(id) ?? offered.set(id, new Set()).get(id)!
    if (inside.length) {
      // the same screen: a new place only when it offers something that was not there before
      const fresh = [...tappables().keys()].filter((l) => !taps.has(l))
      if (!(fresh.length || ways) || inside.length > 4 || (places.get(id) ?? 0) >= PLACES) return
      for (const l of fresh) taps.add(l)
    } else {
      const seen = visits.get(id) ?? visits.set(id, new Set()).get(id)!
      const stored = live().stored()
      if (!ways) {
        if (!seen.has(stored) && seen.size < VISITS) again.push({ id, title, restore: live().save(), inside, ways, moves: false, again: true })
        seen.add(stored)
        return
      }
      seen.add(stored)
    }
    known.add(on)
    places.set(id, (places.get(id) ?? 0) + 1)
    if (!out.screens.includes(id)) out.screens.push(id)
    for (const d of ds) if (!decisions.has(d.key)) decisions.set(d.key, { d, title })
    queue.push({ id, title, restore: inside.length ? from!.restore : live().save(), inside, ways, moves: from?.moves ?? false })
  }

  const fill = () => {
    const { id, nav, fill: own } = live().now()
    return fillForm(own, refused.get(id) ?? refused.set(id, new Set()).get(id)!, () => clock.run(WAIT, () => live().now().nav !== nav))
  }
  /** Does one step and says what came of it. */
  const act = async (step: Step) => {
    if (step.pick) live().pick(...step.pick)
    if (step.fill) await fill()
    await clock.turns()
    const before = { nav: live().now().nav, look: look() }
    let changed = false
    const gone = () => {
      changed ||= look() !== before.look
      return live().now().nav !== before.nav
    }
    left = false
    if (step.leave) live().leave(step.leave)
    if (step.tap) tappables().get(step.tap)?.click()
    out.taps++
    await clock.run(WAIT, gone)
    const moved = gone()
    return { moved, changed: changed || left || moved }
  }
  /** Back to a place, as it is when a person gets there. */
  const open = async (p: Place) => {
    clock.reset()
    p.restore()
    await clock.turns()
    const { nav } = live().now()
    if (!p.moves) await clock.run(WAIT, () => live().now().nav !== nav)
    for (const s of p.inside) await act(s)
  }
  const name = (s: Step) =>
    [s.fill && 'form filled', s.pick && `"${s.pick[1]}"`, s.tap && `tap "${s.tap}"`, s.leave && `"${s.leave.label}"`].filter(Boolean).join(', ')
  /** From a place, does a step and notes what is wrong with it and where it leads. */
  const go = async (p: Place, step: Step): Promise<{ moved: boolean; changed: boolean }> => {
    await open(p)
    errors.length = 0
    const r = await act(step)
    if (step.fill && !r.moved) {
      const no = refused.get(p.id)!
      const bad = (inReach('input[aria-invalid=true], textarea[aria-invalid=true]') as Field[]).filter((el) => el.value && !no.has(fieldName(el)) && entryFor(fieldName(el), live().now().fill) === undefined)
      for (const el of bad) no.add(fieldName(el))
      if (bad.length) return go(p, step)
    }
    const where = [`${p.title} (${p.id})`, ...p.inside.map(name), name(step)].join(' › ')
    for (const e of new Set(errors)) problem(`${where}: ${e}`)
    const now = live().now()
    if (r.moved && now.missing) problem(`${where}: goes to "${now.id}", which is not a screen or a frame of this prototype`)
    else if (r.moved) {
      add([])
      const ahead = onward.get(p.id) ?? onward.set(p.id, []).get(p.id)!
      if (!ahead.some((x) => name(x.step) === name(step) && x.inside.length === p.inside.length)) ahead.push({ inside: p.inside, step })
    } else if (r.changed) add([...p.inside, step], p)
    return r
  }

  for (let i = 0; i < 600 && live().now().loading; i++) await new Promise((r) => requestAnimationFrame(r))
  // from the start, on the clock: a launch screen may have gone on already
  errors.length = 0
  live().restart()
  await clock.turns()
  const first = live().now()
  if (first.missing) return { ...out, problems: [`It starts at "${first.id}", which is not a screen or a frame of this prototype`] }
  for (const e of new Set(errors)) problem(`${first.title} (${first.id}): ${e}`)
  add([])

  const late = () => (out.stopped ||= performance.now() - start > limitMs)
  for (let p = queue.shift(); p && !late(); p = queue.shift() ?? again.shift()) {
    if (!p.inside.length) {
      // the screen itself: what it does when nobody touches it
      clock.reset()
      errors.length = 0
      p.restore()
      await clock.turns()
      const { nav } = live().now()
      await clock.run(WAIT, () => live().now().nav !== nav)
      for (const e of new Set(errors)) problem(`${p.title} (${p.id}): ${e}`)
      if (live().now().nav !== nav) {
        p.moves = true
        if (live().now().missing) problem(`${p.title} (${p.id}): goes on to "${live().now().id}", which is not a screen or a frame of this prototype`)
        else add([])
      }
    }
    if (p.again) {
      for (const { inside, step } of [...(onward.get(p.id) ?? [])]) if (!late()) await go({ ...p, inside }, step)
      continue
    }
    await open(p)
    const here = live().now()
    const empty = [...tappables().keys()]
    const form = !p.moves && (await fill())
    const filled = [...tappables().keys()]
    const used = new Set<string>()
    for (const l of [...empty, ...filled]) offered.get(p.id)!.add(l)

    for (const d of here.decisions.filter((x) => !here.next.some((n) => x.choices.includes(n)))) {
      for (const c of d.choices) {
        if (c.off || late() || live().now().tried.includes(tryKey(d, c.label))) continue
        const named = (l: string) => Number(l === d.button) * 2 + Number(d.title.includes(`"${l}"`))
        const known = triggers.get(d.key)
        const taps = known ? [known] : [...filled].sort((a, b) => named(b) - named(a)).slice(0, 12)
        for (const tap of taps) {
          await go(p, { fill: form, pick: [d.key, c.label], tap })
          if (!live().now().tried.includes(tryKey(d, c.label))) continue
          triggers.set(d.key, tap)
          used.add(tap)
          break
        }
        if (!triggers.has(d.key)) break // not from here: perhaps from a dialog of this screen
      }
    }
    for (const n of here.next) if (!late() && p.ways) await go(p, { leave: n })
    for (const tap of new Set([...empty, ...filled])) {
      if (late()) break
      let works = used.has(tap)
      if (empty.includes(tap) && (form || !works)) works = (await go(p, { tap })).changed || works
      if (form && !used.has(tap)) works = (await go(p, { fill: true, tap })).changed || works
      const key = `${p.id} ${tap}`
      idle.set(key, { screen: p.title, tap, is: (idle.get(key)?.is ?? true) && !works })
    }
  }

  out.idle = [...idle.values()].filter((x) => x.is).map(({ screen, tap }) => ({ screen, tap }))
  const { tried } = live().now()
  for (const { d, title } of decisions.values()) {
    const missed = d.choices.filter((c) => !tried.includes(tryKey(d, c.label)))
    if (missed.length) out.untaken.push(`${title} › ${d.title}: ${missed.map((c) => `"${c.label}"`).join(', ')}`)
  }
  return out
}
