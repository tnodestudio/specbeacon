import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FileDef, FlowDef, Hotspot } from '../types'
import { findHotspot, hotspotLabel } from './hotspots'
import { Draw, FrameBoundary } from '../studio/FrameBoundary'
import { fullTitle } from '../studio/pages'

interface Props {
  flow: FlowDef
  file: FileDef
  /** The project's short name (browser bar label). */
  site: string
  startAt?: string
  onClose: () => void
}

interface Bound {
  h: Hotspot
  el: Element
  rect: { x: number; y: number; w: number; h: number }
}

/** Click-through presenter: one screen at a time in a device frame, hotspots navigate. */
export function Player({ flow, file, site, startAt, onClose }: Props) {
  const [current, setCurrent] = useState(startAt ?? flow.steps[0]?.screen)
  const [history, setHistory] = useState<string[]>([])
  const [flash, setFlash] = useState(0)
  const [bound, setBound] = useState<Bound[]>([])
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const contentRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)

  const step = flow.steps.find((s) => s.screen === current)
  const frame = file.frames.find((f) => f.id === current)
  const index = flow.steps.findIndex((s) => s.screen === current)
  const mobile = file.platform === 'mobile'
  const deviceW = frame?.width ?? (mobile ? 440 : 1440)
  // a phone is 956 tall; shorter screens (camera views are 892) set the device height so nothing shows below them
  const deviceH = mobile ? Math.min(956, frame?.height ?? 956) : 900
  const chrome = mobile ? 28 : 40
  const scale = Math.min(1, (vp.h - 150) / (deviceH + chrome), (vp.w - 120) / (deviceW + (mobile ? 28 : 0)))

  const go = useCallback(
    (to: string) => {
      if (to === 'back') {
        setHistory((h) => {
          if (!h.length) return h
          setCurrent(h[h.length - 1])
          return h.slice(0, -1)
        })
        return
      }
      if (!flow.steps.some((s) => s.screen === to) && !file.frames.some((f) => f.id === to)) return
      setHistory((h) => [...h, current])
      setCurrent(to)
    },
    [current, flow, file],
  )

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' || e.key === 'Backspace') go('back')
      if (e.key === 'r' || e.key === 'R') {
        setHistory([])
        setCurrent(flow.steps[0]?.screen)
      }
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey)
    }
  }, [go, onClose, flow])

  // bind hotspots after the screen renders
  useLayoutEffect(() => {
    viewportRef.current?.scrollTo(0, 0)
    const id = requestAnimationFrame(() => {
      const root = contentRef.current
      if (!root || !step) return setBound([])
      const cr = root.getBoundingClientRect()
      const out: Bound[] = []
      for (const h of step.hotspots ?? []) {
        const el = findHotspot(root, h)
        if (!el) continue
        const r = el.getBoundingClientRect()
        out.push({ h, el, rect: { x: (r.left - cr.left) / scale, y: (r.top - cr.top) / scale, w: r.width / scale, h: r.height / scale } })
      }
      setBound(out)
    })
    const timers = (step?.hotspots ?? []).filter((h) => h.after !== undefined && !h.text && !h.component && !h.selector).map((h) => window.setTimeout(() => go(h.to), h.after))
    return () => {
      cancelAnimationFrame(id)
      timers.forEach(clearTimeout)
    }
  }, [current, step, scale, go])

  const onClick = (e: React.MouseEvent) => {
    const hit = bound.find((b) => b.el.contains(e.target as Node))
    if (hit) {
      e.preventDefault()
      go(hit.h.to)
    } else setFlash((f) => f + 1)
  }

  if (!frame || !step) {
    return (
      <div className="player">
        <div className="player-bar">
          <span>Screen not found: {current}</span>
          <button className="player-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    )
  }

  const auto = (step.hotspots ?? []).find((h) => h.after !== undefined && !h.text && !h.component && !h.selector)
  return (
    <div className="player" role="dialog" aria-label={`Prototype: ${flow.name}`}>
      <div className="player-bar">
        <div className="player-title">
          <b>{flow.name}</b>
          <span>
            Step {index + 1} of {flow.steps.length} · {fullTitle(frame)}
          </span>
        </div>
        <div className="player-steps" aria-label="Steps">
          {flow.steps.map((s, i) => (
            <button key={s.screen} className={`player-dot ${s.screen === current ? 'is-on' : ''}`} title={`${i + 1}. ${(() => { const f = file.frames.find((x) => x.id === s.screen); return f ? fullTitle(f) : s.screen })()}`} onClick={() => go(s.screen)} />
          ))}
        </div>
        <div className="player-actions">
          <button className="player-btn" onClick={() => go('back')} disabled={!history.length}>
            Back
          </button>
          <button
            className="player-btn"
            onClick={() => {
              setHistory([])
              setCurrent(flow.steps[0].screen)
            }}
          >
            Restart
          </button>
          <button className="player-btn is-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="player-stage">
        <div className={`device ${mobile ? 'device--phone' : 'device--browser'}`} style={{ width: (deviceW + (mobile ? 28 : 0)) * scale, height: (deviceH + chrome) * scale }}>
          <div style={{ width: deviceW + (mobile ? 28 : 0), height: deviceH + chrome, transform: `scale(${scale})`, transformOrigin: '0 0' }} className="device-inner">
            {!mobile && (
              <div className="browser-bar">
                <i />
                <i />
                <i />
                <span>{site}-{file.name.toLowerCase()} · {frame.title}</span>
              </div>
            )}
            <div ref={viewportRef} className="device-viewport" style={{ width: deviceW, height: deviceH }}>
              <div ref={contentRef} className="device-content" data-frame-body onClickCapture={onClick} style={{ position: 'relative', width: deviceW }}>
                <FrameBoundary source={frame.render}>
                  <Draw render={frame.render} />
                </FrameBoundary>
                {bound.map((b, i) => (
                  <span key={`${flash}-${i}`} className={`proto-hotspot ${flash ? 'is-flash' : ''}`} style={{ left: b.rect.x, top: b.rect.y, width: b.rect.w, height: b.rect.h }} />
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="player-hint">
          {auto ? `Continues automatically in ${auto.after! / 1000}s` : bound.length ? `Tap ${bound.map((b) => `“${hotspotLabel(b.h)}”`).join(' or ')}` : 'End of flow'}
          <span> · ← back · R restart · Esc close</span>
        </div>
      </div>
    </div>
  )
}
