import type { FileDef, FlowDef } from '../types'
import { hotspotLabel } from './hotspots'
import { fullTitle } from '../studio/pages'

/** Right panel in prototype mode: the flow's steps and links, with Play. */
export function FlowPanel({ flow, file, onPlay, onFocus }: { flow: FlowDef | null; file: FileDef; onPlay: (from?: string) => void; onFocus: (screen: string) => void }) {
  if (!flow) {
    return (
      <aside className="panel inspector" aria-label="Flow">
        <div className="insp-empty">
          <p className="insp-lead">No prototype flows for {file.name} yet.</p>
          <p className="muted">Flows live in projects/&lt;project&gt;/flows.ts. Ask the AI to add one: name the screens in order and what each tap does.</p>
        </div>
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
