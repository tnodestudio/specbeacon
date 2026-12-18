import type { ReactNode } from 'react'
import type { LiveKit, LiveScreenDef } from './engine'
import type { LiveSteps } from './decisions'

export type { Choice, Decision, LiveSteps, Onward } from './decisions'
export { PLATFORM, forRole } from './decisions'

/** One playable prototype: where it starts and which studio files its frames come from. */
export interface LiveEntry {
  id: string
  name: string
  /** Sidebar group, e.g. "Mobile · Generic". */
  group: string
  platform: 'mobile' | 'web'
  /** Live screen id, or a frame id (shown as a plain screen). */
  start: string
  /** Studio file ids whose frames the prototype can show (loaded on open). */
  files: string[]
  /**
   * Where the Prototype tab lists it: file id → canvas pages it covers (the page label, e.g. "Job Details" for
   * "Group / Screen"). Not listed without it (open with a #play/<id> link, e.g. QA entries).
   */
  pages?: Record<string, string[]>
  /** Fake data that triggers the designed error paths; shown in the player on every step. For per-step hints use `steps.hints` on the screen. */
  testData?: string[]
  /** Switches in the player on every step, for outcomes the user cannot type (Myinfo down, ...). First option is the default. For switches that matter on one step only, declare `steps.decisions` on that screen. */
  scenarios?: { key: string; options: string[] }[]
  /** Shortcuts on every step for things that happen outside the app (opening an email link). For one step use `steps.next` on that screen. */
  actions?: { label: string; go: string }[]
}

export interface LiveProject {
  kit: LiveKit
  screens: LiveScreenDef[]
  /** Code-first screens by id (projects/<p>/screens); take precedence over screens and frames with the same id. */
  components?: Record<string, { title: string; render: () => ReactNode; steps?: LiveSteps | ((session: Record<string, unknown>) => LiveSteps) }>
  entries: LiveEntry[]
  /** Player motion for dialogs and toasts entering: the time part of a CSS `animation` (the project's motion tokens). */
  motion?: { modal?: string; toast?: string }
}
