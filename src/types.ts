import type { ReactNode } from 'react'

/** One artboard on the canvas (a screen, or a component variant matrix). */
export interface FrameDef {
  id: string
  title: string
  /** Optional absolute position in canvas units. When omitted the studio shelf-packs the frame. */
  x?: number
  y?: number
  /** Group label shown in the sidebar (e.g. "Forms", "Statuses"). */
  group?: string
  /** Figma page the frame came from. Frames of one page are drawn inside one labelled section. */
  page?: string
  /**
   * Figma section inside the page (e.g. "Activate Payment Account", "Modals/ Application Submitted"). Frames of one
   * section are drawn in a row inside a labelled box, like Figma; the title is then just the state ("default").
   */
  section?: string
  /**
   * An id that the frames of one screen share, across files (e.g. "cart" on its web and its phone frame). Say in `look`
   * how each differs. The hosted studio shows and approves them as one screen; a frame without it is a screen of its own.
   */
  screen?: string
  /** How the frame differs from the others of its `screen`, e.g. "Phone, dark". Each frame of a screen has another. */
  look?: string
  /** Figma node id this frame was recreated from (for traceability). */
  figmaNodeId?: string
  /** Figma file of figmaNodeId when it is not the studio file's (reference designs kept in another Figma file). */
  figmaFileKey?: string
  /** Size in canvas units. Lets the canvas skip rendering frames that are off screen. */
  width?: number
  height?: number
  /** Draw straight on the canvas, without the white artboard (component sets, like Figma). */
  bare?: boolean
  /**
   * Live on the canvas: the pointer reaches the content and its animations play (the Motion foundations demos).
   * Other frames are drawn at rest: a cover takes the pointer (no hover states, ripples or the screen's own actions;
   * inspection still finds the layers), entrance animations jump to their end and loops (spinners) stay still.
   * Screens are used in the Prototype tab.
   */
  live?: boolean
  /** Developer-facing notes in markdown-ish plain text. Shown in the spec panel. */
  notes?: string
  /**
   * Set when the frame belongs to another file (that file's id): it is kept here only so this file's flows and
   * prototypes can show it, and is not drawn on this file's canvas or listed in its sidebar.
   */
  linkedFrom?: string
  render: () => ReactNode
}

/** A platform developers build a design in. */
export type Target = 'react' | 'nextjs' | 'react-native' | 'flutter' | 'swift' | 'email' | 'hono'

export interface FileDef {
  id: string
  name: string
  kind: 'master' | 'platform'
  /** Groups files in the Files list, e.g. 'Mobile App' for its per-role sub-files. */
  parent?: string
  /** Figma file the screens come from, when it is not the project's master file. */
  figmaFileKey?: string
  /** Drives which typography tokens the inspector prefers (mobile vs desktop). */
  platform?: 'mobile' | 'web'
  /**
   * Platforms developers build this file in: the inspector's copy formats, the token columns of its specs and the
   * implementation notes its specs need. E.g. a mobile app ['react-native'], an admin site ['nextjs']. Without it a
   * sub-file uses its main file's (`ProjectDef.parents[parent].targets`), and a main file the project's (studio.json).
   */
  targets?: Target[]
  description?: string
  frames: FrameDef[]
  /** Lazy loader for large files (generated screens). Takes precedence over `frames`. */
  load?: () => Promise<FrameDef[]>
}

/**
 * A tap target on a screen in a prototype flow. Matched inside the rendered screen, in this order:
 * `selector` (CSS), `component` (master component name, case-insensitive), `text` (exact visible text).
 * The matched element is widened to its nearest `closest` ancestor, else to the master component it sits in.
 */
export interface Hotspot {
  to: string | 'back'
  text?: string
  component?: string
  selector?: string
  /** Pick the nth match (0-based). */
  nth?: number
  closest?: string
  /** Advance automatically after this many ms (no tap target), e.g. a loading or scanning screen. */
  after?: number
  /** Short description shown on the flow map, e.g. "Submit". Defaults to the matched text. */
  label?: string
}

export interface FlowStep {
  /** Frame id of the screen in the flow's file. */
  screen: string
  hotspots?: Hotspot[]
  note?: string
}

export interface FlowDef {
  id: string
  name: string
  /** File id (project.files[].id) whose frames the steps use. */
  file: string
  /** Sidebar group, e.g. "Onboarding". */
  group?: string
  description?: string
  /** Spec or QA references for developers. */
  refs?: string[]
  steps: FlowStep[]
}

export interface ProjectDef {
  name: string
  /**
   * Main files that group sub-files in the Files list (FileDef.parent, e.g. 'Mobile App' over Walker and Contractor),
   * with the targets their sub-files inherit: { 'Mobile App': { targets: ['react-native'] } }.
   */
  parents?: Record<string, { targets?: Target[] }>
  /** Short name shown in the prototype players' browser bar, e.g. "acme". Default: the project name. */
  short?: string
  domain?: string
  figmaFileKey?: string
  files: FileDef[]
  flows?: FlowDef[]
  /** Interactive prototypes (see src/proto/live). */
  live?: import('./proto/live/types').LiveProject
  /** Concept pages: real interactive pages to confirm layout and style before design screens (see src/concept). */
  concepts?: ConceptDef[]
}

/**
 * A concept: one or more real pages built from the project's components, opened at /concept/<id> (and shown on the
 * canvas). Pages navigate with useScreen().go(pageId). Once confirmed, design screens are generated from it.
 */
export interface ConceptDef {
  id: string
  title: string
  platform: 'mobile' | 'web'
  status: 'draft' | 'confirmed'
  /** What to look at and decide (markdown). */
  notes?: string
  start: string
  pages: Record<string, { title: string; render: () => ReactNode }>
  /** Where the design screens generated from this concept live, once confirmed. */
  screens?: string
}
