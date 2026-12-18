import { useEffect, useState } from 'react'
import { frameLabel, type ActivityEntry, type ActivityFrame } from './activity'

interface Props {
  entries: ActivityEntry[]
  follow: boolean
  onFollow: (on: boolean) => void
  /** Why Follow waits, when it does (a layer is selected). */
  paused?: string
  /** Show these frames on the canvas (they may be in another file). */
  onShow: (frames: ActivityFrame[]) => void
  onClear: () => void
  /** The open studio file: frames of other files carry their file's name. */
  fileId: string
  fileName: (id?: string) => string | undefined
}

const SHOWN = 6
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
function ago(at: number, now: number) {
  const s = Math.max(0, Math.round((now - at) / 1000))
  return s < 5 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : time(at)
}
const split = (p: string) => {
  const i = p.lastIndexOf('/')
  return { name: p.slice(i + 1), dir: i > 0 ? p.slice(0, i + 1) : '' }
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** What an entry did, in a few words: "2 frames", "3 tokens", "deleted". */
function summary(e: ActivityEntry) {
  if (e.error) return 'could not be read'
  if (e.kind === 'tokens') return e.tokens?.length ? plural(e.tokens.length, 'token') : 'no token changed'
  if (e.kind === 'unlink') return 'deleted'
  return e.frames.length ? plural(e.frames.length, 'frame') : 'no frame'
}

/** The changes list of the dev server (bottom left of the canvas): each edit, the frames it touched, and Follow. */
export function ActivityPanel({ entries, follow, onFollow, paused, onShow, onClear, fileId, fileName }: Props) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const latest = entries[0]
  // "12s ago" stays current while there is something to show
  useEffect(() => {
    if (!latest) return
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(t)
  }, [latest])
  useEffect(() => {
    if (!open) return
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  return (
    <div className="activity" onPointerDown={(e) => e.stopPropagation()}>
      {open && (
        <section className="activity-list" aria-label="Changes">
          <header>
            <h4>Changes</h4>
            {entries.length > 0 && (
              <button className="activity-clear" onClick={onClear}>
                Clear
              </button>
            )}
          </header>
          {entries.length ? (
            <ol role="log" aria-live="polite">
              {entries.map((e) => {
                const { name, dir } = split(e.path)
                const more = e.frames.length - SHOWN
                return (
                  <li key={e.key} className={`activity-entry${e.error ? ' is-error' : ''}`}>
                    <div className="activity-head">
                      <button className="activity-file" disabled={!e.frames.length} onClick={() => onShow(e.frames)} title={e.frames.length ? `Show ${plural(e.frames.length, 'frame')} on the canvas` : e.path}>
                        <b>{name}</b>
                        <span>{dir}</span>
                      </button>
                      {e.edits > 1 && <span className="activity-edits">{e.edits} saves ·</span>}
                      <time dateTime={new Date(e.at).toISOString()}>{time(e.at)}</time>
                    </div>
                    {e.error ? (
                      <p className="activity-note is-error">{e.error}</p>
                    ) : e.kind === 'tokens' ? (
                      e.tokens?.length ? (
                        <p className="activity-tokens">
                          {e.tokens.slice(0, SHOWN).map((t) => (
                            <code key={t}>{t}</code>
                          ))}
                          {e.tokens.length > SHOWN && <span>+{e.tokens.length - SHOWN} more</span>}
                        </p>
                      ) : (
                        <p className="activity-note">Saved without changing a value.</p>
                      )
                    ) : e.frames.length ? (
                      <div className="activity-frames">
                        {e.frames.slice(0, SHOWN).map((f) => (
                          <button key={f.id} className="activity-frame" onClick={() => onShow([f])} disabled={!f.file} title={f.id}>
                            {f.file && f.file !== fileId && <span>{fileName(f.file)} ›</span>}
                            {frameLabel(f)}
                          </button>
                        ))}
                        {more > 0 && (
                          <button className="activity-more" onClick={() => onShow(e.frames)}>
                            +{more} more
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="activity-note">{e.kind === 'unlink' ? 'Deleted.' : 'No frame uses what changed.'}</p>
                    )}
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="activity-empty">Edits in the design folder show up here as they are saved, with the frames they touch.</p>
          )}
        </section>
      )}
      <div className="activity-bar">
        <button className="activity-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={open ? 'Hide changes' : 'Show changes'}>
          <i key={latest?.at} className={`activity-dot${latest ? ' is-fresh' : ''}`} aria-hidden />
          {latest ? (
            <span className="activity-sum">
              <b>{split(latest.path).name}</b> · {summary(latest)} · {ago(latest.at, now)}
            </span>
          ) : (
            <span className="activity-sum is-quiet">No changes yet</span>
          )}
          <svg className="activity-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m3 7.5 3-3 3 3" />
          </svg>
        </button>
        <button className={`activity-follow${follow ? ' is-on' : ''}${paused ? ' is-paused' : ''}`} role="switch" aria-checked={follow} onClick={() => onFollow(!follow)} title={paused ?? (follow ? 'The canvas moves to each frame an edit touches' : 'Move the canvas to each frame an edit touches')}>
          <i className="switch" aria-hidden />
          Follow
        </button>
      </div>
    </div>
  )
}
