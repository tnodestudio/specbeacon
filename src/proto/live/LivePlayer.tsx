import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FrameDef, ProjectDef } from '../../types'
import { FrameBoundary } from '../../studio/FrameBoundary'
import { LiveScreen, type LiveScreenDef } from './engine'
import { CodeScreen } from './CodeScreen'
import type { LiveEntry } from './types'
import { PLATFORM, chosenLabel, decisionsOf, earlier, meet, tryKey, type Decision, type LiveSteps, type Met } from './decisions'
import { StepsEarlier, StepsNow, type StepsState } from './StepsPanel'
import type { LiveHook } from './explore'

/** A copy that later changes do not reach; what cannot be cloned (a function, an element) is shared. */
const copy = (s: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(s).map(([k, v]) => {
      try {
        return [k, structuredClone(v)]
      } catch {
        return [k, v]
      }
    }),
  )

/** Room for a column of earlier steps on each side of the phone; narrower, they go under the panel on the right. */
const WIDE = '(min-width: 1180px)'
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches)
  useEffect(() => {
    const m = window.matchMedia(WIDE)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

interface Props {
  project: ProjectDef
  entry: LiveEntry
  onClose: () => void
}

/** Full-screen device running a live prototype. Navigation keeps a history; revisiting a screen starts it fresh. */
export function LivePlayer({ project, entry, onClose }: Props) {
  const live = project.live!
  const [frames, setFrames] = useState<Map<string, FrameDef> | null>(null)
  const [stack, setStack] = useState<{ id: string; n: number }[]>([{ id: entry.start, n: 0 }])
  const [frame, setFrame] = useState<FrameDef | undefined>()
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const defaults = () => ({ scenario: Object.fromEntries((entry.scenarios ?? []).map((s) => [s.key, s.options[0]])) })
  const session = useRef<Record<string, unknown>>(defaults())
  const [, rerender] = useState(0)
  const nav = useRef(0)
  const wide = useWide()
  // decisions met since the last restart, and every branch tried since the player opened (survives Restart)
  const metRef = useRef<Met[]>([])
  const tries = useRef(new Set<string>())
  const viewport = useRef<HTMLDivElement>(null)

  // frames of every file the prototype may visit
  useEffect(() => {
    let off = false
    Promise.all(
      entry.files.map(async (id) => {
        const f = project.files.find((x) => x.id === id)
        return f ? (f.load ? await f.load() : f.frames) : []
      }),
    ).then((lists) => !off && setFrames(new Map(lists.flat().map((f) => [f.id, f]))))
    return () => {
      off = true
    }
  }, [entry, project])

  const defs = useMemo(() => new Map(live.screens.map((s) => [s.id, s])), [live])
  const current = stack[stack.length - 1]
  const code = live.components?.[current.id]
  const def: LiveScreenDef | undefined = useMemo(() => {
    if (code) return { id: current.id, title: code.title, frames: {} }
    const d = defs.get(current.id)
    if (d) return d
    const f = frames?.get(current.id)
    return f ? { id: f.id, title: f.title, frames: { default: f.id } } : undefined
  }, [defs, frames, current.id, code])

  const go = useCallback((id: string) => setStack((s) => [...s, { id, n: ++nav.current }]), [])
  const replace = useCallback((id: string) => setStack((s) => [...s.slice(0, -1), { id, n: ++nav.current }]), [])
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1).map((x, i, a) => (i === a.length - 1 ? { ...x, n: ++nav.current } : x)) : s)), [])
  const restart = () => {
    metRef.current = []
    session.current = { ...defaults(), scenario: session.current.scenario }
    setStack([{ id: entry.start, n: ++nav.current }])
  }
  // what the current screen declares for the panels beside the phone
  const declared = code ? code.steps : def?.steps
  const steps: LiveSteps | undefined = typeof declared === 'function' ? declared(session.current) : declared
  const here = decisionsOf(steps)
  const hereKey = here.map((d) => d.key).join('\n')
  // every decision has a choice from the start, so a screen reading scenario(key) never gets ''
  const picks = (session.current.scenario ??= {}) as Record<string, string>
  for (const d of steps?.decisions ?? []) picks[d.key] = chosenLabel(d, picks[d.key])
  if (steps?.platform) picks[PLATFORM.key] ??= PLATFORM.choices[0].label
  // before the screen's own effects, so decide() in its enter() finds the decision
  useLayoutEffect(() => {
    metRef.current = meet(metRef.current, here)
    rerender((n) => n + 1)
  }, [current, hereKey])
  const decide = useCallback((key: string) => {
    const picked = (session.current.scenario as Record<string, string>)?.[key] ?? ''
    const m = metRef.current.find((x) => x.decision.key === key)
    if (!m) return picked
    const label = chosenLabel(m.decision, picked)
    tries.current.add(tryKey(m.decision, label))
    m.taken = label
    rerender((n) => n + 1)
    return label
  }, [])
  const stepsState: StepsState = {
    picked: (key) => picks[key],
    pick: (key, label) => {
      picks[key] = label
      rerender((n) => n + 1)
    },
    tried: (d: Decision, label) => tries.current.has(tryKey(d, label)),
    leave: (onward, n) => {
      if (onward) {
        tries.current.add(tryKey(onward, n.label))
        const m = metRef.current.find((x) => x.decision.key === onward.key)
        if (m) m.taken = n.label
      }
      go(n.go)
    },
  }
  // the earlier steps need a column of their own when the project declares decisions anywhere
  const anySteps = useMemo(() => Object.values(live.components ?? {}).some((c) => c.steps) || live.screens.some((s) => s.steps), [live])
  const earlierList = earlier(metRef.current, here)

  useEffect(() => {
    viewport.current?.scrollTo(0, 0)
  }, [current])
  // hook for scripts: open any screen of this prototype directly, or walk it (explore.ts, `specbeacon check`)
  useEffect(() => {
    const hook: LiveHook = {
      go,
      screens: () => [...Object.keys(live.components ?? {}), ...live.screens.map((x) => x.id)],
      now: () => ({ id: current.id, nav: current.n, title: def?.title ?? current.id, loading: !frames, missing: !!frames && !def, decisions: here, next: steps?.next ?? [], fill: steps?.fill, tried: [...tries.current] }),
      pick: stepsState.pick,
      restart,
      stored: () => {
        try {
          return JSON.stringify(Object.entries(session.current).filter(([k]) => k !== 'scenario'))
        } catch {
          return Object.keys(session.current).join() // holds something JSON cannot
        }
      },
      leave: (n) => stepsState.leave(here.find((d) => d.choices.some((c) => c.label === n.label) && !steps?.decisions?.includes(d)), n),
      save: () => {
        const kept = { stack, met: metRef.current, session: copy(session.current) }
        return () => {
          metRef.current = kept.met
          session.current = copy(kept.session)
          setStack([...kept.stack.slice(0, -1), { id: kept.stack[kept.stack.length - 1].id, n: ++nav.current }])
        }
      },
    }
    ;(window as unknown as Record<string, unknown>).__live = hook
  })

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input, textarea')) return
      // a screen's own dialog or sheet takes Escape (it closes itself), as do its keyboard-driven controls
      if (e.key === 'Escape' && !document.querySelector('.live-layer [role=dialog]')) onClose()
      if (e.key === 'ArrowLeft' && !(e.target as Element).closest?.('[role=grid], [role=radiogroup]')) back()
      if (e.key === 'r' || e.key === 'R') restart()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey)
    }
  })

  const mobile = entry.platform === 'mobile'
  const deviceW = frame?.width ?? (mobile ? 440 : 1440)
  const deviceH = mobile ? 956 : 900
  const chrome = mobile ? 28 : 40
  // in a narrow window the device takes the whole width and the notes stand under it (studio.css, .live-stage)
  const narrow = vp.w <= 900
  const scale = Math.min(1, narrow ? 1 : (vp.h - 150) / (deviceH + chrome), (vp.w - (narrow ? 16 : 420) - (anySteps && wide ? 332 : 0)) / (deviceW + (mobile ? 28 : 0)))
  // dialogs and toasts animate with the project's motion; screens change at once, like the apps
  const m = live.motion ?? {}
  const motionVars = { '--live-modal': m.modal, '--live-toast': m.toast } as React.CSSProperties

  return (
    <div className="player" role="dialog" aria-label={`Prototype: ${entry.name}`} style={motionVars}>
      <div className="player-bar">
        <div className="player-title">
          <b>
            {entry.group} · {entry.name}
          </b>
          <span>{def?.title ?? current.id}</span>
        </div>
        <div />
        <div className="player-actions">
          <button className="player-btn" onClick={back} disabled={stack.length < 2}>
            Back
          </button>
          <button className="player-btn" onClick={restart}>
            Restart
          </button>
          <button className="player-btn is-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="player-stage live-stage">
        {anySteps && wide && <StepsEarlier list={earlierList} state={stepsState} />}
        <div className={`device ${mobile ? 'device--phone' : 'device--browser'}`} style={{ width: (deviceW + (mobile ? 28 : 0)) * scale, height: (deviceH + chrome) * scale }}>
          <div style={{ width: deviceW + (mobile ? 28 : 0), height: deviceH + chrome, transform: `scale(${scale})`, transformOrigin: '0 0' }} className="device-inner">
            {!mobile && (
              <div className="browser-bar">
                <i />
                <i />
                <i />
                <span>{project.short ?? project.name} · {def?.title}</span>
              </div>
            )}
            <div className="live-vp" style={{ width: deviceW, height: deviceH }}>
              <div ref={viewport} className="device-viewport device-content" style={{ width: deviceW, height: deviceH }}>
                {!frames ? (
                  <p className="live-missing">Loading…</p>
                ) : code ? (
                  <FrameBoundary key={`${current.id}-${current.n}`} source={code.render}>
                    <CodeScreen render={code.render} kit={live.kit} session={session.current} go={go} replace={replace} back={back} decide={decide} layer={layer} overlayRoot={layer} />
                  </FrameBoundary>
                ) : def ? (
                  <FrameBoundary key={`${current.id}-${current.n}`} source={def}>
                    <LiveScreen def={def} frames={frames} kit={live.kit} session={session.current} scale={scale} go={go} replace={replace} back={back} decide={decide} onFrame={setFrame} layer={layer} />
                  </FrameBoundary>
                ) : (
                  <p className="live-missing">Not built yet: {current.id}</p>
                )}
              </div>
              <div ref={setLayer} className="live-layer" />
            </div>
          </div>
        </div>
        <aside className="live-side">
          {def?.notes && <p>{def.notes}</p>}
          {steps && <StepsNow steps={steps} onward={here.find((d) => !steps.decisions?.includes(d))} state={stepsState} on={entry.platform} />}
          {entry.scenarios?.map((sc) => (
            <label key={sc.key} className="live-scenario">
              <span>{sc.key}</span>
              <select
                value={(session.current.scenario as Record<string, string>)[sc.key]}
                onChange={(e) => {
                  ;(session.current.scenario as Record<string, string>)[sc.key] = e.target.value
                  rerender((n) => n + 1)
                }}
              >
                {sc.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          ))}
          {entry.actions && (
            <div className="live-actions">
              {entry.actions.map((a) => (
                <button key={a.label} className="player-btn" onClick={() => go(a.go)}>
                  {a.label}
                </button>
              ))}
            </div>
          )}
          {entry.testData && (
            <>
              <h4>Test data</h4>
              <ul>
                {entry.testData.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          )}
          <p className="live-keys">Type into fields, tap buttons and links. ← back · R restart · Esc close</p>
          {anySteps && !wide && <StepsEarlier list={earlierList} state={stepsState} />}
        </aside>
      </div>
    </div>
  )
}
