import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import project from '@project/project'
import type { FrameDef } from '../types'
import { Draw, FrameBoundary } from './FrameBoundary'
import { useHostLooks, type Mark } from './pins'
import { GAP, NARROW, PAD, arrange, frameKey, isSeen, readAddress, type FrameName } from './together'
import './together.css'

interface Look extends FrameName {
  /** Null when the file could not be loaded: its place says so. */
  def: FrameDef | null
  error?: string
}

/** The frames the address names that this design has, once their files are loaded. Null while they load. */
function useLooks(names: FrameName[]): Look[] | null {
  const [looks, setLooks] = useState<Look[] | null>(null)
  useEffect(() => {
    let off = false
    const files = [...new Set(names.map((n) => n.file))].flatMap((id) => project.files.filter((f) => f.id === id))
    Promise.all(files.map((f) => (f.load ? f.load().then((frames) => ({ id: f.id, frames }), (e) => ({ id: f.id, frames: [] as FrameDef[], error: (e instanceof Error ? e.message : String(e)) || 'No reason given.' })) : Promise.resolve({ id: f.id, frames: f.frames })))).then((loaded) => {
      if (off) return
      const by = new Map(loaded.map((l) => [l.id, l]))
      setLooks(
        names.flatMap((n): Look[] => {
          const l = by.get(n.file)
          if (!l) return []
          if ('error' in l && l.error) return [{ ...n, def: null, error: l.error }]
          const def = l.frames.find((f) => f.id === n.frame && !f.linkedFrom)
          return def ? [{ ...n, def }] : []
        }),
      )
    })
    return () => {
      off = true
    }
  }, [names])
  return looks
}

// Frames are drawn at rest, as on the canvas (Canvas.tsx `settle`): an entrance animation jumps to its end, a loop stays on its first frame.
const settle = (e: React.AnimationEvent) => {
  const t = e.target as Element
  const body = t.closest('[data-frame-body]')
  if (!body || body.hasAttribute('data-live')) return
  for (const a of document.getAnimations()) {
    const fx = a.effect as KeyframeEffect | null
    if (fx?.target !== t || (a as CSSAnimation).animationName !== e.animationName) continue
    if (fx.getTiming().iterations === Infinity) {
      a.pause()
      a.currentTime = 0
    } else a.finish()
  }
}

const label = { approved: 'Approved', changes: 'Needs changes' }

/** A verdict on a frame, told by its shape and its words for a screen reader as well as by its colour. */
const Verdict = ({ kind }: { kind: 'approved' | 'changes' }) => (
  <svg className={`mark is-${kind}`} role="img" aria-label={label[kind]} width="18" height="18" viewBox="0 0 18 18">
    <title>{label[kind]}</title>
    {kind === 'approved' ? (
      <>
        <circle cx="9" cy="9" r="9" />
        <path d="M5 9.4l2.8 2.8L13 6.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ) : (
      <>
        <path d="M9 1.2l8.2 14.6H.8z" strokeLinejoin="round" />
        <path d="M9 6.6v4.4M9 13.2v.1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </>
    )}
  </svg>
)

interface LookViewProps {
  look: Look
  mark: Mark | undefined
  scale: number
  size: { w: number; h: number } | undefined
  onSize: (key: string, size: { w: number; h: number }) => void
  onSeen: (key: string) => void
}

function LookView({ look, mark, scale, size, onSize, onSeen }: LookViewProps) {
  const key = frameKey(look)
  const { def } = look
  const body = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  // a look of spaces only is none, as `specbeacon check` reads it
  const name = def ? def.look?.trim() || def.title : look.frame
  // the size the design has when nothing scales it: measured, and again whenever it changes (fonts, images)
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const measure = () => el.offsetWidth && onSize(key, { w: el.offsetWidth, h: el.offsetHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [key, onSize, def])
  const measured = !!size
  useEffect(() => {
    const el = box.current
    if (!el || !measured) return
    // the heights of what shows and of the frame as drawn, against the window's: a frame narrower than the window is never half of its area
    let raf = 0
    const check = () => {
      raf = 0
      const r = el.getBoundingClientRect()
      if (document.visibilityState !== 'visible' || !r.height) return
      if (isSeen(Math.min(r.bottom, innerHeight) - Math.max(r.top, 0), r.height, innerHeight)) onSeen(key)
    }
    const soon = () => void (raf ||= requestAnimationFrame(check))
    check()
    addEventListener('scroll', soon, { passive: true })
    addEventListener('resize', soon)
    document.addEventListener('visibilitychange', soon)
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('scroll', soon)
      removeEventListener('resize', soon)
      document.removeEventListener('visibilitychange', soon)
    }
  }, [key, measured, onSeen, scale, size?.h])
  const w = size?.w ?? def?.width ?? 320
  const h = size?.h ?? def?.height ?? 200
  return (
    <figure className={`look${mark?.out ? ' is-out' : ''}`} data-file={look.file} data-frame={look.frame} style={{ width: Math.ceil(w * scale), visibility: measured ? 'visible' : 'hidden' }}>
      <figcaption>
        <span className="look-name" title={name}>
          {name}
        </span>
        {mark?.mark ? <Verdict kind={mark.mark} /> : null}
        {mark?.out ? <span className="sr-only">Left out</span> : null}
      </figcaption>
      <div className="look-box" ref={box} style={{ width: Math.ceil(w * scale), height: Math.ceil(h * scale) }} onAnimationStart={settle}>
        {def ? (
          <>
            <div ref={body} className={`frame-body ${def.bare ? 'is-bare' : ''}`} data-frame-body data-frame-id={def.id} data-live={def.live || undefined} style={{ transform: `scale(${scale})`, transformOrigin: '0 0', position: 'absolute', left: 0, top: 0 }}>
              <FrameBoundary source={def.render}>
                <Draw render={def.render} />
              </FrameBoundary>
            </div>
            {!def.live && <div className="frame-cover" data-frame-cover={def.id} />}
          </>
        ) : (
          <div ref={body} className="frame-error" role="alert" data-frame-error={look.error} style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}>
            <b>This design could not be drawn</b>
            <code>{look.error}</code>
          </div>
        )}
      </div>
    </figure>
  )
}

/** The page /together/?f=<file>/<frame>&f=...: the frames its address names, and nothing else. */
export function Together() {
  const names = useMemo(() => readAddress(location.search), [])
  const looks = useLooks(names)
  const host = useHostLooks()
  const root = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(innerWidth)
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({})
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    document.documentElement.classList.add('is-together')
    document.title = 'Frames together'
  }, [])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [looks])
  const onSize = useCallback((key: string, s: { w: number; h: number }) => setSizes((m) => (m[key]?.w === s.w && m[key]?.h === s.h ? m : { ...m, [key]: s })), [])
  const onSeen = useCallback((key: string) => setSeen((s) => (s.has(key) ? s : new Set(s).add(key))), [])
  const { setSeen: tell } = host
  useEffect(() => {
    if (looks) tell(looks.filter((l) => seen.has(frameKey(l))))
  }, [looks, seen, tell])

  const marks = useMemo(() => new Map(host.marks.map((m) => [frameKey(m), m])), [host.marks])
  const narrow = width < NARROW
  const pad = narrow ? PAD.narrow : PAD.wide
  const placed = useMemo(
    () =>
      arrange(
        (looks ?? []).map((l) => sizes[frameKey(l)]?.w ?? l.def?.width ?? 320),
        width - 2 * pad,
        narrow,
      ),
    [looks, sizes, width, pad, narrow],
  )

  if (!looks) {
    return (
      <main className="together-page is-empty" ref={root}>
        <p role="status">Drawing frames…</p>
      </main>
    )
  }
  if (!looks.length) {
    return (
      <main className="together-page is-empty" ref={root}>
        <p>None of the frames in this address are in this design.</p>
      </main>
    )
  }
  const rows = placed.reduce<number[][]>((r, p, i) => ((r[p.row] ??= []).push(i), r), [])
  return (
    <main className="together-page" ref={root} style={{ '--pad': `${pad}px`, '--gap': `${GAP}px` } as CSSProperties}>
      {rows.map((row, n) => (
        <div className="together-row" key={n}>
          {row.map((i) => (
            <LookView key={frameKey(looks[i])} look={looks[i]} mark={marks.get(frameKey(looks[i]))} scale={placed[i].scale} size={sizes[frameKey(looks[i])]} onSize={onSize} onSeen={onSeen} />
          ))}
        </div>
      ))}
    </main>
  )
}
