// Live (interactive) prototype engine. Project-independent.
//
// A live screen is one or more generated Figma state frames of the same screen (default, filled, error, ...).
// The engine keeps the form state (values, flags, errors), picks which state frame to show, and lets master
// components read that state through `useLiveContext()` (see projects/<p>/master/live.tsx), so typed values,
// focus, errors and toggles carry across frame switches. Taps are delegated by visible text, so screen
// definitions never touch generated code.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FrameDef } from '../../types'
import type { LiveSteps } from './decisions'

export interface LiveField {
  type?: 'text' | 'email' | 'password' | 'code' | 'tel' | 'number' | 'select'
  /** false for optional fields. */
  required?: boolean
  /** Choices for type 'select'. */
  options?: string[]
}

export interface Tap {
  /** Visible text of the tapped element (its own text, then its component's). */
  text: string
  /** Component name, normalized: lowercase letters and digits ("input field" and "InputField" -> "inputfield"). */
  component?: string
  layer?: string
  /** Field label when the tap is inside an input field component. */
  field?: string
  el: Element
}

export interface ModalSpec {
  title: string
  body: string
  primary?: string
  secondary?: string
  onPrimary?: (api: LiveApi) => void
  onSecondary?: (api: LiveApi) => void
}

export interface ToastSpec {
  message: string
  type?: 'error' | 'success' | 'warning' | 'information'
}

export interface LiveApi {
  /** Field values by field label. */
  values: Record<string, string>
  /** Free-form screen state (reveal toggles, checkboxes, countdowns, ...). */
  flags: Record<string, unknown>
  /** Errors currently shown, by field label. */
  errors: Record<string, string>
  /** Persists across screens for the whole prototype session (e.g. the email entered on sign in). */
  session: Record<string, unknown>
  /** Facts collected while rendering the current frame, e.g. rendered.rules[field] = password rules shown. */
  rendered: { rules: Record<string, string[]>; prefill: Record<string, string> }
  /** The player's scenario switch for key (first option when not set), e.g. scenario('Myinfo'). */
  scenario(key: string): string
  /** The moment of a declared decision (`steps.decisions`) has come: returns the label chosen beside the phone and ticks it as tried. Call it in the tap that takes the decision. */
  decide(key: string): string
  value(field: string): string
  set(field: string, v: string): void
  flag<T = unknown>(k: string, fallback?: T): T
  /** Set a flag; pass a function to update from the latest value (safe for several updates in one tick). */
  setFlag(k: string, v: unknown | ((prev: unknown) => unknown)): void
  toggle(k: string): void
  showErrors(e: Record<string, string>): void
  clearErrors(): void
  go(screen: string): void
  /** Like go, without adding a history step (transient states: refreshing, loading). */
  replace(screen: string): void
  back(): void
  toast(t: ToastSpec | string): void
  modal(m: ModalSpec | null): void
  /** Runs fn after ms unless the screen is left first. */
  after(ms: number, fn: () => void): void
  /** Starts a countdown under key; read the seconds left with secondsLeft(key). */
  countdown(key: string, seconds: number): void
  secondsLeft(key: string): number
}

export interface LiveOverlay {
  /** CSS selector inside the screen; the last match is used (deepest of nested same-named layers). */
  selector: string
  all?: boolean
  render: (ctx: { api: LiveApi; el: Element; rect: { x: number; y: number; w: number; h: number } }) => ReactNode
  /** Hide the original layer under the overlay. */
  hide?: boolean
  /** The overlay takes clicks and typing itself (e.g. a code input); otherwise taps pass through to the screen. */
  interactive?: boolean
}

/**
 * Live content rendered inside a layer of the frame, replacing its static children (lists that grow or shrink,
 * e.g. time-slots). Uses master components, so it keeps the design system.
 */
export interface LiveRegion {
  selector: string
  render: (ctx: { api: LiveApi; el: Element; index: number }) => ReactNode
}

export interface LiveScreenDef {
  id: string
  title: string
  /** State name -> generated frame id. 'default' is required. */
  frames: Record<string, string>
  /** Which state frame to show; default: defaultView. */
  view?: (api: LiveApi, def: LiveScreenDef) => string
  fields?: Record<string, LiveField>
  /** Field definitions by pattern, for keys not known up front (rows added at run time). */
  fieldFor?: (key: string) => LiveField | undefined
  /** Untouched fields keep the value Figma shows (edit forms); placeholders like "Select" do not count. */
  prefill?: boolean
  /** Values the screen opens with (pre-filled from Myinfo, Apple, ...). Read-only fields show them too. */
  initial?: (session: Record<string, unknown>) => Record<string, string>
  /** Taps no text handler took (cards, icons, whole-screen mocks). */
  onTap?: (api: LiveApi, tap: Tap) => void
  /** Tap handlers by visible text ("Sign In", "Forgot password?"). */
  taps?: Record<string, (api: LiveApi, tap: Tap) => void>
  overlays?: LiveOverlay[]
  regions?: LiveRegion[]
  /** Runs when the screen opens. */
  enter?: (api: LiveApi) => void
  notes?: string
  /**
   * What the player shows beside the phone while this screen shows: its decisions (outcomes the user cannot type),
   * where to go next outside the app, hints. A function gets the session, for choices that are off depending on earlier ones.
   */
  steps?: LiveSteps | ((session: Record<string, unknown>) => LiveSteps)
}

/** Project hooks: how fields are typed when a screen does not say, and how toasts/modals look. */
export interface LiveKit {
  fieldType?: (label: string) => LiveField['type']
  overlays?: LiveOverlay[]
  onTap?: (api: LiveApi, tap: Tap) => boolean
  Toast: (p: { toast: ToastSpec }) => ReactNode
  Modal: (p: { modal: ModalSpec; api: LiveApi; close: () => void }) => ReactNode
}

export interface LiveContextValue {
  api: LiveApi
  def: LiveScreenDef
  fieldType(label: string): NonNullable<LiveField['type']>
  field(label: string): LiveField
  focus: string | null
  setFocus: React.Dispatch<React.SetStateAction<string | null>>
  /** Render-order cursor: the last input field rendered (validation messages belong to it). */
  cursor: { field: string | null }
}

const Ctx = createContext<LiveContextValue | null>(null)
/** Null outside a live prototype (design canvas): components then render exactly as generated. */
export const useLiveContext = () => useContext(Ctx)

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim())
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
/** Master roots carry the Figma title ("input field"), inlined instances the TS name ("InputField"). */
export const compKey = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Default state choice: error frame while errors show, revealed while a password is shown, filled once typed. */
export function defaultView(api: LiveApi, def: LiveScreenDef) {
  const has = (k: string) => k in def.frames
  if (Object.keys(api.errors).length && has('error')) return 'error'
  if (Object.entries(api.flags).some(([k, v]) => k.startsWith('reveal:') && v) && has('revealed')) return 'revealed'
  if (Object.values(api.values).some(Boolean) && has('filled')) return 'filled'
  return 'default'
}

/** Required-field and email-format checks for the given fields; returns errors by label. */
export function validate(api: LiveApi, fields: Record<string, LiveField>, messages = { required: 'This field is required', email: 'Invalid email format' }) {
  const out: Record<string, string> = {}
  for (const [label, f] of Object.entries(fields)) {
    const v = api.value(label)
    if (f.required !== false && !v.trim()) out[label] = f.type === 'select' ? 'Please select an option' : messages.required
    else if (f.type === 'email' && v && !isEmail(v)) out[label] = messages.email
  }
  return out
}

interface ScreenProps {
  def: LiveScreenDef
  frames: Map<string, FrameDef>
  kit: LiveKit
  session: Record<string, unknown>
  scale: number
  go: (id: string) => void
  replace: (id: string) => void
  back: () => void
  decide: (key: string) => string
  onFrame?: (f: FrameDef | undefined) => void
  /** Non-scrolling element over the device screen; toasts and modals render here. */
  layer: HTMLElement | null
}

/** One live screen. Remount (key) to reset its state. */
export function LiveScreen({ def, frames, kit, session, scale, go, replace, back, decide, onFrame, layer }: ScreenProps) {
  const [values, setValues] = useState<Record<string, string>>(() => def.initial?.(session) ?? {})
  const [flags, setFlags] = useState<Record<string, unknown>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [focus, setFocus] = useState<string | null>(null)
  const [toast, setToast] = useState<ToastSpec | null>(null)
  const [modal, setModal] = useState<ModalSpec | null>(null)
  const [, tick] = useState(0)
  const timers = useRef<number[]>([])
  const rendered = useRef<LiveApi['rendered']>({ rules: {}, prefill: {} })
  rendered.current.rules = {} // refilled by components on every render
  rendered.current.prefill = {}
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // latest state for callbacks that run later (timers, taps)
  const live = useRef({ values, flags, errors })
  live.current = { values, flags, errors }

  // counts calls that change something, so a tap that nobody handled can be told apart from one that was
  const acted = useRef(0)
  const api: LiveApi = useMemo(() => {
    const a: LiveApi = {
      values,
      flags,
      errors,
      session,
      rendered: rendered.current,
      scenario: (k) => ((session.scenario as Record<string, string> | undefined)?.[k] ?? ''),
      decide,
      value: (f) => live.current.values[f] ?? rendered.current.prefill[f] ?? '',
      set: (f, v) => {
        setValues((s) => ({ ...s, [f]: v }))
        setErrors((e) => {
          if (!(f in e)) return e
          const { [f]: _, ...rest } = e
          return rest
        })
      },
      flag: (k, fallback) => (k in live.current.flags ? live.current.flags[k] : fallback) as never,
      setFlag: (k, v) => setFlags((s) => ({ ...s, [k]: typeof v === 'function' ? (v as (p: unknown) => unknown)(s[k]) : v })),
      toggle: (k) => setFlags((s) => ({ ...s, [k]: !s[k] })),
      showErrors: (e) => setErrors(e),
      clearErrors: () => setErrors({}),
      go,
      replace,
      back,
      toast: (t) => {
        setToast(typeof t === 'string' ? { message: t } : t)
        a.after(3200, () => setToast(null))
      },
      modal: (m) => setModal(m),
      after: (ms, fn) => {
        timers.current.push(window.setTimeout(fn, ms))
      },
      countdown: (key, seconds) => {
        setFlags((s) => ({ ...s, [`countdown:${key}`]: Date.now() + seconds * 1000 }))
        for (let i = 1; i <= seconds; i++) a.after(i * 1000, () => tick((n) => n + 1))
      },
      secondsLeft: (key) => {
        const end = live.current.flags[`countdown:${key}`] as number | undefined
        return end ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : 0
      },
    }
    for (const k of ['set', 'setFlag', 'toggle', 'showErrors', 'clearErrors', 'go', 'replace', 'back', 'toast', 'modal', 'after', 'countdown', 'decide'] as const) {
      const f = a[k] as (...x: unknown[]) => unknown
      ;(a as unknown as Record<string, unknown>)[k] = (...x: unknown[]) => {
        acted.current++
        return f(...x)
      }
    }
    return a
  }, [values, flags, errors, session, go, replace, back, decide])

  const entered = useRef(false)
  useEffect(() => {
    if (entered.current) return
    entered.current = true
    def.enter?.(api)
  }, [def, api])

  const stateName = (def.view ?? defaultView)(api, def)
  const frameId = def.frames[stateName] ?? def.frames.default
  const frame = frames.get(frameId)
  useEffect(() => {
    onFrame?.(frame)
  }, [frame, onFrame])

  const fieldDef = useCallback((label: string) => def.fields?.[label] ?? def.fieldFor?.(label), [def])
  const fieldType = useCallback((label: string) => fieldDef(label)?.type ?? kit.fieldType?.(label) ?? 'text', [fieldDef, kit])
  // reset every render and filled in render order; before any input field it points at the screen's first field
  const cursor = { field: (Object.keys(def.fields ?? {})[0] ?? null) as string | null }
  const field = useCallback((label: string) => ({ type: fieldType(label), ...fieldDef(label) }), [fieldDef, fieldType])
  const ctx: LiveContextValue = { api, def, fieldType, field, focus, setFocus, cursor }

  // overlays: measured after each render of a frame
  const [rects, setRects] = useState<{ o: LiveOverlay; el: Element; rect: { x: number; y: number; w: number; h: number } }[]>([])
  const overlays = useMemo(() => [...(kit.overlays ?? []), ...(def.overlays ?? [])], [kit, def])
  useLayoutEffect(() => {
    const r = root.current
    if (!r || !overlays.length) return setRects([])
    const base = r.getBoundingClientRect()
    const out: typeof rects = []
    for (const o of overlays) {
      const all = [...r.querySelectorAll(o.selector)]
      for (const el of o.all ? all : all.slice(-1)) {
        const b = el.getBoundingClientRect()
        out.push({ o, el, rect: { x: (b.left - base.left) / scale, y: (b.top - base.top) / scale, w: b.width / scale, h: b.height / scale } })
        if (o.hide) (el as HTMLElement).style.visibility = 'hidden'
      }
    }
    setRects(out)
  }, [frameId, overlays, scale])

  // regions: hide the layer's static children, portal live content into it
  const [regionEls, setRegionEls] = useState<{ r: LiveRegion; el: Element; index: number }[]>([])
  useLayoutEffect(() => {
    const root_ = root.current
    if (!root_ || !def.regions?.length) return setRegionEls([])
    const out: typeof regionEls = []
    for (const r of def.regions)
      root_.querySelectorAll(r.selector).forEach((el, index) => {
        for (const c of el.children) if (!(c as HTMLElement).dataset.liveRegion) (c as HTMLElement).style.display = 'none'
        out.push({ r, el, index })
      })
    setRegionEls(out)
  }, [frameId, def])

  const [flash, setFlash] = useState<{ x: number; y: number; w: number; h: number }[]>([])
  const onClick = (e: React.MouseEvent) => {
    const t = e.target as Element
    if (t.closest('input, textarea, [data-live-ui]')) return
    const comp = t.closest('[data-component]')
    const own = t.closest('span, p, a')
    const tap: Tap = {
      text: norm(own?.textContent) || norm(comp?.textContent),
      component: compKey(comp?.getAttribute('data-component')) || undefined,
      layer: t.closest('[data-layer]')?.getAttribute('data-layer') ?? undefined,
      field: comp?.querySelector('[data-field]')?.getAttribute('data-field') ?? undefined,
      el: t,
    }
    const taps = def.taps ?? {}
    // "Resend Code (25s)" matches the "Resend Code" handler
    const key = [norm(own?.textContent), norm(comp?.textContent)].flatMap((s) => [s, s.replace(/\s*\(\d+s\)$/, '')]).find((s) => s && s in taps)
    if (key) {
      taps[key](api, tap)
      return
    }
    if (kit.onTap?.(api, tap)) return
    const before = acted.current
    def.onTap?.(api, tap)
    if (acted.current !== before) return
    // a button nobody handles: say so instead of doing nothing
    const control = t.closest('[data-component="button"], [data-component="Button"], [data-component^="social"], [data-layer="action left"], [data-layer="action right"], [data-layer="icon right"], [data-layer="Icon Right"]')
    if (control) {
      const label = norm(control.textContent) || (/action right/.test(control.getAttribute('data-layer') ?? '') ? 'This menu' : 'This button')
      api.toast({ type: 'information', message: `${label.length > 40 ? 'This button' : `“${label}”`} isn’t designed yet.` })
      return
    }
    // nothing here: briefly show what can be tapped
    const r = root.current
    if (!r) return
    const base = r.getBoundingClientRect()
    const hits: typeof flash = []
    for (const el of r.querySelectorAll('[data-component], span')) {
      const txt = norm(el.textContent)
      if (!(txt in taps)) continue
      const b = (el.closest('[data-component]') ?? el).getBoundingClientRect()
      hits.push({ x: (b.left - base.left) / scale, y: (b.top - base.top) / scale, w: b.width / scale, h: b.height / scale })
    }
    setFlash(hits)
    window.setTimeout(() => setFlash([]), 600)
  }

  if (!frame) return <div className="live-missing">Frame not found: {frameId}</div>
  return (
    <Ctx.Provider value={ctx}>
      <div ref={root} className="live-screen" onClickCapture={onClick} style={{ position: 'relative', width: frame.width }}>
        {frame.render()}
        {rects.map(({ o, el, rect }, i) => (
          <div key={i} {...(o.interactive ? { 'data-live-ui': true } : {})} style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, pointerEvents: o.interactive ? 'auto' : 'none' }}>
            {o.render({ api, el, rect })}
          </div>
        ))}
        {regionEls.map(({ r, el, index }, i) =>
          createPortal(
            <div key={i} data-live-region="1" data-live-ui style={{ display: 'contents' }}>
              {r.render({ api, el, index })}
            </div>,
            el,
          ),
        )}
        {flash.map((b, i) => (
          <span key={i} className="proto-hotspot is-flash" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
        ))}
      </div>
      {layer &&
        createPortal(
          <>
            {toast && (
              <div className="live-toast" data-live-ui>
                <kit.Toast toast={toast} />
              </div>
            )}
            {modal && (
              <div className="live-modal" data-live-ui onClick={(e) => e.target === e.currentTarget && setModal(null)}>
                <kit.Modal modal={modal} api={api} close={() => setModal(null)} />
              </div>
            )}
          </>,
          layer,
        )}
    </Ctx.Provider>
  )
}
