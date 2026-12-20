// The panels beside the phone in the prototype player, from the decisions the live screen declares (`steps`).
// Right (StepsNow): what can be decided on the screen that shows, as branches that say where each one leads.
// Left (StepsEarlier): the decisions of the earlier steps, which can no longer be changed, with a tick at every
// branch that was tried, so the missed ones stand out. The player (LivePlayer.tsx) holds the state.
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { PLATFORM, actIn, chosenLabel, type Choice, type Decision, type LiveSteps, type Met, type Onward } from './decisions'

export interface StepsState {
  /** The picked label of a decision (before the fallback to the first one that is on). */
  picked(key: string): string | undefined
  /** Picking only selects it; the tap in the phone takes it. */
  pick(key: string, label: string): void
  /** Whether the branch was tried, in any run since the player opened. */
  tried(d: Decision, label: string): boolean
  /** A way on outside the app was used: ticks it and goes there. */
  leave(onward: Decision | undefined, n: Onward): void
}

function Branches({ title, how, children }: { title: string; how?: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      {how && <p className="steps-how">{how}</p>}
      <ul className="steps-branches">{children}</ul>
    </section>
  )
}

const Label = ({ label, leads, off, tried }: Choice & { tried?: boolean }) => (
  <>
    <b>
      {label}
      {tried && <i> ✓ tried</i>}
    </b>
    {leads && <span>→ {leads}</span>}
    {off && <span>{off}</span>}
  </>
)

export function StepsNow({ steps, onward, state, on }: { steps: LiveSteps; onward?: Decision; state: StepsState; on: 'mobile' | 'web' }) {
  const id = useId()
  const { tap, place } = actIn(on)
  const { decisions = [], next = [], hints = [], platform } = steps
  const radio = (d: Decision, c: Choice) => {
    const chosen = chosenLabel(d, state.picked(d.key)) === c.label
    return (
      <label key={c.label} className={`steps-choice${c.off ? ' is-off' : chosen ? ' is-chosen' : ''}`}>
        <input type="radio" name={`${id}-${d.key}`} disabled={!!c.off} checked={!c.off && chosen} onChange={() => state.pick(d.key, c.label)} />
        <Label {...c} tried={state.tried(d, c.label)} />
      </label>
    )
  }
  if (!decisions.length && !next.length && !hints.length && !platform) return <p className="steps-none">Nothing to decide on this step. Go on in {place}.</p>
  return (
    <div className="steps">
      {decisions.map((d) => (
        <Branches key={d.key} title={d.title} how={d.button ? `Pick one, then ${tap} "${d.button}" in ${place}.` : `Pick what happens, then do it in ${place}.`}>
          {d.choices.map((c) => (
            <li key={c.label}>{radio(d, c)}</li>
          ))}
        </Branches>
      ))}
      {next.length > 0 && (
        <Branches title="Next, outside the app">
          {next.map((n) => (
            <li key={n.label}>
              <button type="button" className="steps-choice" onClick={() => state.leave(onward, n)}>
                <Label {...n} tried={!!onward && state.tried(onward, n.label)} />
              </button>
            </li>
          ))}
        </Branches>
      )}
      {hints.length > 0 && (
        <section>
          <h4>Good to know</h4>
          <ul>
            {hints.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </section>
      )}
      {platform && (
        <section aria-label={PLATFORM.title}>
          <h4>{PLATFORM.title}</h4>
          <div className="steps-platform">{PLATFORM.choices.map((c) => radio(PLATFORM, c))}</div>
        </section>
      )}
    </div>
  )
}

export function StepsEarlier({ list, state }: { list: readonly Met[]; state: StepsState }) {
  const end = useRef<HTMLDivElement>(null)
  // a long list opens at the step just before this one
  useLayoutEffect(() => {
    const box = end.current?.closest('.steps--earlier')
    if (box) box.scrollTop = box.scrollHeight
  }, [list.length])
  return (
    <div className="steps steps--earlier">
      <section>
        <h4>Earlier steps</h4>
        <p className="steps-how">{list.length ? '✓ tried · ○ not tried yet. To try another one, go Back or Restart; the ticks stay.' : 'The decisions you pass show here, with the branches you have not tried.'}</p>
      </section>
      {list.map(({ decision: d, taken }) => (
        <section key={d.key} aria-label={`${d.title}, earlier step`}>
          <h5>
            {d.title}
            <span>
              {d.choices.filter((c) => state.tried(d, c.label)).length} of {d.choices.length}
            </span>
          </h5>
          <ul className="steps-past">
            {d.choices.map((c) => {
              const tried = state.tried(d, c.label)
              return (
                <li key={c.label} aria-disabled className={[tried ? 'is-tried' : '', taken === c.label ? 'is-taken' : ''].join(' ').trim()} aria-label={`${c.label}: ${taken === c.label ? 'taken in this run' : tried ? 'tried before' : 'not tried yet'}`} title={c.leads ? `→ ${c.leads}` : undefined}>
                  <span aria-hidden>{tried ? '✓' : '○'}</span>
                  {c.label}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      <div ref={end} />
    </div>
  )
}
