import type { FileDef, FlowDef } from '../types'
import { hotspotLabel } from './hotspots'
import { fullTitle } from '../studio/pages'

interface Props {
  flow: FlowDef | null
  file: FileDef
  /** Every flow of the file with the page that lists it, for a page that has none. */
  others: { flow: FlowDef; page: string }[]
  onFlow: (flow: FlowDef) => void
  onPlay: (from?: string) => void
  onFocus: (screen: string) => void
}

/** Right panel in prototype mode: the flow's steps and links, with Play. */
export function FlowPanel({ flow, file, others, onFlow, onPlay, onFocus }: Props) {
  if (!flow) {
    return (
      <aside className="panel inspector" aria-label="Flow">
        <div className="insp-empty">
          <p className="insp-lead">{others.length ? 'No flow starts on this page.' : `No prototype flows for ${file.name} yet.`}</p>
          {/* a published design is read by people who cannot change it */}
          {!others.length && import.meta.env.DEV && <p className="muted">Flows live in design/flows.ts. Ask your agent to add one: name the screens in order and what each tap does.</p>}
        </div>
        {others.length > 0 && (
          <section>
            <h4 className="flow-h">Flows on other pages</h4>
            <ol className="flow-steps">
              {others.map(({ flow: f, page }) => (
                <li key={f.id}>
                  <button className="flow-step" onClick={() => onFlow(f)}>
                    <span className="flow-name">{f.name}</span>
                    <span className="flow-page">{page}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}
      </aside>
    )
  }
  const title = (id: string) => {
    const f = file.frames.find((x) => x.id === id)
    return f ? fullTitle(f) : id
  }
  return (
    <aside className="panel inspector" aria-label="Flow">
      <section className="insp-head">
        <div className="comp-name">{flow.name}</div>
        {flow.description && <p className="flow-desc">{flow.description}</p>}
        <button className="copy-all flow-play" onClick={() => onPlay()}>
          Play flow
        </button>
      </section>
      <section>
        <h4 className="flow-h">Steps</h4>
        <ol className="flow-steps">
          {flow.steps.map((s, i) => (
            <li key={s.screen}>
              <button className="flow-step" onClick={() => onFocus(s.screen)} onDoubleClick={() => onPlay(s.screen)} title="Click to focus · double-click to play from here">
                <span className="flow-num">{i + 1}</span>
                <span className="flow-name">{title(s.screen)}</span>
              </button>
              {(s.hotspots ?? []).map((h, j) => (
                <div key={j} className="flow-link">
                  <span className="token">{hotspotLabel(h)}</span>
                  <span className="muted">→ {h.to === 'back' ? 'back' : title(h.to)}</span>
                </div>
              ))}
              {s.note && <p className="flow-note">{s.note}</p>}
            </li>
          ))}
        </ol>
      </section>
      {flow.refs?.length ? (
        <section className="notes">
          <h4>Specs</h4>
          <pre>{flow.refs.join('\n')}</pre>
        </section>
      ) : null}
    </aside>
  )
}
