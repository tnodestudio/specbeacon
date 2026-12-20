import { Fragment, useRef, useState, type KeyboardEvent } from 'react'
import { FORMATS, specToCode, type ElementSpec, type Format, type SpecRow } from '../inspect/spec'
import type { FrameDef } from '../types'
import { FORMAT_INFO } from './FormatLogos'
import { IconExternal } from './Icons'

interface Props {
  spec: ElementSpec | null
  frame: FrameDef | null
  format: Format
  /** Copy formats for the project's targets. */
  formats?: { id: Format; label: string }[]
  onFormat: (f: Format) => void
  figmaFileKey?: string
  /** Figma file of the current studio file's screens (frame links); defaults to figmaFileKey. */
  frameFileKey?: string
  /** True when the selection is a whole frame (picked by its label). */
  frameSelected?: boolean
  /** Shareable link to the selected frame. */
  frameLink?: string
  /** True for a frame of an app's file: its notes are a screen's spec (the master's pages have notes only). */
  isScreen?: boolean
}

function useCopy() {
  const [done, setDone] = useState<string | null>(null)
  return {
    done,
    copy: async (key: string, text: string) => {
      await navigator.clipboard.writeText(text)
      setDone(key)
      setTimeout(() => setDone((d) => (d === key ? null : d)), 1200)
    },
  }
}

export function Inspector({ spec, frame, format, formats = FORMATS, onFormat, figmaFileKey, frameFileKey, frameSelected, frameLink, isScreen }: Props) {
  const frameKey = frameFileKey ?? figmaFileKey
  const { done, copy } = useCopy()
  const groups: SpecRow['group'][] = ['Layout', 'Appearance', 'Text', 'Motion']

  return (
    <aside className="panel inspector" aria-label="Inspect">
      <FormatPicker formats={formats} format={format} onFormat={onFormat} preview={spec?.rows[0] && ((f) => ({ label: spec.rows[0].label, code: spec.rows[0].code[f] }))} />

      {!spec && (
        <div className="insp-empty">
          <p className="insp-lead">Select a layer to see its size, spacing, colours and type, with code you can copy.</p>
          <dl className="keys">
            <dt>Inspect</dt><dd><kbd>Click</kbd></dd>
            <dt>Measure</dt><dd><kbd>Alt</kbd> + hover</dd>
            <dt>Pan</dt><dd><kbd>Scroll</kbd> or drag</dd>
            <dt>Zoom</dt><dd><kbd>⌘</kbd> + scroll</dd>
            <dt>Deselect</dt><dd><kbd>Esc</kbd></dd>
          </dl>
          {frame?.notes && <Notes frame={frame} isScreen={isScreen} />}
        </div>
      )}

      {spec && (
        <div className="insp-body">
          {frameSelected && frame ? (
            <section className="insp-head">
              <div className="comp-name">{frame.title}</div>
              {frame.group && <div className="chips"><span className="chip">{frame.group}</span></div>}
              <div className="insp-links">
                {frame.figmaNodeId && frameKey && (
                  <a className="link" target="_blank" rel="noreferrer" href={`https://www.figma.com/design/${frameKey}?node-id=${frame.figmaNodeId.replace(':', '-')}`}>
                    Open in Figma <IconExternal />
                  </a>
                )}
                {frameLink && (
                  <button className="link" onClick={() => copy('frame-link', frameLink)} title={frameLink}>
                    {done === 'frame-link' ? 'Link copied' : 'Copy link'}
                  </button>
                )}
              </div>
            </section>
          ) : spec.component ? (
            <section className="insp-head">
              <div className="comp-name">{spec.component.name}</div>
              <div className="chips">
                {Object.entries(spec.component.variant).map(([k, v]) => (
                  <span key={k} className="chip">
                    {k}: <b>{v}</b>
                  </span>
                ))}
              </div>
              {spec.component.figmaNodeId && figmaFileKey && (
                <a className="link" target="_blank" rel="noreferrer" href={`https://www.figma.com/design/${figmaFileKey}?node-id=${spec.component.figmaNodeId.replace(':', '-')}`}>
                  Open in Figma <IconExternal />
                </a>
              )}
            </section>
          ) : (
            <section className="insp-head">
              <div className="comp-name">&lt;{spec.tag}&gt;</div>
            </section>
          )}

          {groups.map((g) => {
            const rows = spec.rows.filter((r) => r.group === g)
            if (!rows.length) return null
            return (
              <section key={g}>
                <h4>{g}</h4>
                {rows.map((r, i) => (
                  <div className="row" key={r.label + i}>
                    <div className="row-top">
                      <span className="row-label">{r.label}</span>
                      <span className="row-value">
                        {r.swatch && <i className="swatch" style={{ background: r.swatch }} />}
                        {r.value}
                      </span>
                    </div>
                    {r.token && (
                      <div className="token" title={r.alternatives && r.alternatives.length > 1 ? `Also: ${r.alternatives.slice(1).map((a) => a.path).join(', ')}` : r.token.figma}>
                        {r.token.path}
                        {r.alternatives && r.alternatives.length > 1 && <em> +{r.alternatives.length - 1}</em>}
                      </div>
                    )}
                    <div className="code-line">
                      <pre>{r.code[format]}</pre>
                      <button className="copy" onClick={() => copy(r.label + i, r.code[format] ?? '')}>
                        {done === r.label + i ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )
          })}

          <button className="copy-all" onClick={() => copy('all', specToCode(spec, format))}>
            {(() => {
              const { Logo, name } = FORMAT_INFO[format]
              return (
                <>
                  <Logo />
                  {done === 'all' ? 'Copied' : `Copy all as ${name}`}
                </>
              )
            })()}
          </button>
          {frame?.notes && <Notes frame={frame} isScreen={isScreen} />}
        </div>
      )}
    </aside>
  )
}

interface PickerProps {
  formats: { id: Format; label: string }[]
  format: Format
  onFormat: (f: Format) => void
  /** The selected layer's first row in a format, shown when the pointer or focus is on it. */
  preview?: (f: Format) => { label: string; code?: string }
}

/**
 * The code format of the inspector, one tab per format with its mark. Up to three show their names; with more, the
 * tabs are marks grouped by platform (web, mobile, email) and only the chosen one shows its name, so they stay on one
 * line. The pointer or focus on a tab names it and previews the selected layer's code in it. Arrow keys, Home and End
 * move between tabs.
 */
function FormatPicker({ formats, format, onFormat, preview }: PickerProps) {
  const compact = formats.length > 3
  const tabs = useRef(new Map<Format, HTMLButtonElement>())
  const [tip, setTip] = useState<Format | null>(null)
  const move = (e: KeyboardEvent, i: number) => {
    const n = formats.length
    const to = ({ ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key]
    if (to === undefined) return
    e.preventDefault()
    onFormat(formats[to].id)
    tabs.current.get(formats[to].id)?.focus()
  }
  const tipFor = tip && formats.some((f) => f.id === tip) ? tip : null
  const shown = tipFor && preview?.(tipFor)
  const tab = tipFor ? tabs.current.get(tipFor) : undefined
  return (
    <div className={`formats${compact ? ' is-compact' : ''}`}>
      <div className="formats-row" role="tablist" aria-label="Code format" onMouseLeave={() => setTip(null)}>
        {formats.map((f, i) => {
          const { Logo, name, platform } = FORMAT_INFO[f.id]
          const on = f.id === format
          const divider = compact && i > 0 && FORMAT_INFO[formats[i - 1].id].platform !== platform
          return (
            <Fragment key={f.id}>
              {divider && <i className="formats-divider" aria-hidden />}
              <button
                ref={(el) => {
                  if (el) tabs.current.set(f.id, el)
                  else tabs.current.delete(f.id)
                }}
                role="tab"
                aria-selected={on}
                aria-label={name}
                tabIndex={on ? 0 : -1}
                className={on ? 'is-on' : ''}
                onClick={() => onFormat(f.id)}
                onKeyDown={(e) => move(e, i)}
                onMouseEnter={() => setTip(f.id)}
                onFocus={() => setTip(f.id)}
                onBlur={() => setTip(null)}
              >
                <Logo />
                <span className="formats-label">{f.label}</span>
              </button>
            </Fragment>
          )
        })}
      </div>
      {tipFor && tab && (compact || shown?.code) && (
        <div className="formats-tip" role="tooltip" style={{ left: `min(${tab.offsetLeft}px, calc(100% - 252px))` }}>
          <b>{FORMAT_INFO[tipFor].name}</b>
          <span>{FORMAT_INFO[tipFor].platform}</span>
          {shown?.code && (
            <>
              <em>{shown.label}</em>
              <pre>{shown.code}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Notes({ frame, isScreen }: { frame: FrameDef; isScreen?: boolean }) {
  return (
    <section className="notes">
      <h4>Developer notes · {frame.title}</h4>
      {isScreen && <p className="notes-role">The PRD holds the rules, and it wins. This spec says how to build this screen.</p>}
      <pre>{frame.notes}</pre>
    </section>
  )
}
