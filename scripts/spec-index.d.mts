export const TOKEN_FILES: string[]
export interface SpecIndex {
  /**
   * screen, look: as the author wrote them on the FrameDef. width: the CSS pixels the frame is drawn at (a whole number from 1 to 99,999), when known. hash, markup: in a built site's index only
   * (scripts/frame-hash.mjs), both or neither. A frame without them may have changed.
   */
  frames: { id: string; title: string; file: string; page?: string; section?: string; group?: string; screen?: string; look?: string; width?: number; link: string; hash?: string; markup?: string }[]
  /** frame id to its notes: whole from buildIndex, the first line (firstLine in scripts/sections.mjs) from writeSpecIndex */
  notes?: Record<string, string>
  sections: Record<string, { key: string; path: string }[]>
  flows: unknown[]
  allTokenFiles: string[]
  assets?: number
}
export function writeSpecIndex(dist: string, opts: { project: string; report?: string }): Promise<SpecIndex>
export function indexWarning(bytes: number, frames: number): string
export function buildIndex(opts: { project: string; origin?: string; list?: Awaited<ReturnType<typeof frameList>> }): Promise<SpecIndex>
export function sectionSpec(index: SpecIndex, fileId: string, path: string, origin?: string): string | null
export function sectionSpecFor(project: string, fileId: string, path: string, origin?: string, specs?: unknown): Promise<string | null>
export function invalidateFrames(): void
export function writeSectionPages(dist: string, index: SpecIndex, html: string, inject: (html: string, spec: { title: string; markdown: string }, mdHref: string) => string): number
export function frameSpecFor(project: string, fileId: string, frameId: string, origin?: string, specs?: unknown, list?: unknown): Promise<{ title: string; markdown: string } | null>
export function frameList(project: string, origin?: string, specs?: unknown): Promise<{ frames: SpecIndex['frames']; notes: Record<string, string>; origins: Record<string, { path: string; decl: string }>; exact: boolean; failed?: string }>
export function targetsOf(project: string, files: { id: string; targets?: string[] }[] | undefined, fileId: string): string[]
