// Decisions of a live screen: moments with more than one outcome that the user cannot type (what Singpass returns,
// whether a request gets through). A screen declares its own (`steps` on a LiveScreenDef or on a code screen); the
// player shows only those beside the phone. Pure logic, no React: the player (LivePlayer.tsx) holds the state.

export interface Choice {
  label: string
  /** Where this choice leads: a screen or a message. Shown under the label. */
  leads: string
  /** Why it cannot be picked right now. It still shows, so the list is always complete. */
  off?: string
}

export interface Decision {
  /** Names the switch: the screen reads the choice with `scenario(key)` or takes it with `decide(key)`. */
  key: string
  /** The moment, e.g. When you tap "Complete sign up". */
  title: string
  /** The first one is the default. */
  choices: readonly Choice[]
  /** The button in the phone that goes on with the chosen one. Left out when the title already says what to do. */
  button?: string
  /** The first decision of a journey: reaching it again starts the list of earlier steps over. */
  first?: boolean
}

/** What can be done next outside the app (open an email, go back to the app). Goes at once: nothing in the phone does. */
export interface Onward extends Choice {
  /** Screen id to go to. */
  go: string
}

/** What a live screen puts beside the phone while it shows. */
export interface LiveSteps {
  /** Picking one only selects it. The tap in the phone takes it (`decide(key)` in the screen's handler). */
  decisions?: readonly Decision[]
  next?: readonly Onward[]
  /** Entries worth typing, or what to look for. */
  hints?: readonly string[]
  /**
   * Entries the screen's form accepts, by field label ({ 'Postal code': '238801' }). `specbeacon check` types them;
   * needed only for a field with a format of its own, the others get a likely entry for their type.
   */
  fill?: Readonly<Record<string, string>>
  /** Shows an iOS / Android switch, for screens that look different on each. Read it with `scenario('Platform')`. */
  platform?: boolean
}

/** A decision met since the last restart, with the branch taken (once it was). */
export interface Met {
  decision: Decision
  taken?: string
}

export const PLATFORM: Decision = { key: 'Platform', title: 'Phone', choices: [{ label: 'iOS', leads: '' }, { label: 'Android', leads: '' }] }

/** Where the tester acts, for the panels' texts: the phone, or the browser window that a web prototype is drawn in. */
export const actIn = (platform: 'mobile' | 'web') => (platform === 'mobile' ? { tap: 'tap', place: 'the phone' } : { tap: 'click', place: 'the browser window' })

/** The same decision for another role, with its own ticks. */
export const forRole = (d: Decision, role: string): Decision => ({ ...d, key: `${d.key} (${role})` })

/** The key of the tick for one branch. */
export const tryKey = (d: Decision, label: string) => `${d.key}: ${label}`

/** The decisions a screen has, including where to go next when there is more than one way. */
export function decisionsOf(steps: LiveSteps | undefined): Decision[] {
  if (!steps) return []
  const next = steps.next ?? []
  const onward: Decision[] = next.length > 1 ? [{ key: next.map((n) => n.go).join(' '), title: 'Next, outside the app', choices: next }] : []
  return [...(steps.decisions ?? []), ...onward]
}

/** The label that is chosen: the picked one unless it is off now, else the first one that is on. */
export function chosenLabel(d: Decision, picked?: string): string {
  const open = d.choices.filter((c) => !c.off)
  return (open.find((c) => c.label === picked) ?? open[0] ?? d.choices[0]).label
}

/**
 * The list of met decisions after a screen with `here` shows. A first decision starts the list over. Coming back to a
 * step keeps what was taken there (until it is taken again) and drops the steps after it: they are not earlier now.
 */
export function meet(met: readonly Met[], here: readonly Decision[]): Met[] {
  const keys = new Set(here.map((d) => d.key))
  const at = met.findIndex((m) => keys.has(m.decision.key))
  const before = here.some((d) => d.first) ? [] : (at < 0 ? met : met.slice(0, at)).filter((m) => !keys.has(m.decision.key))
  return [...before, ...here.map((decision) => ({ decision, taken: met.find((m) => m.decision.key === decision.key)?.taken }))]
}

/** The earlier steps: the met decisions without the ones of the screen that shows. */
export const earlier = (met: readonly Met[], here: readonly Decision[]): Met[] => met.filter((m) => !here.some((d) => d.key === m.decision.key))
