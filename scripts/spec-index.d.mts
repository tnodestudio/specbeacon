export const TOKEN_FILES: string[]
export interface SpecIndex {
  /** hash: the frame's content hash in a built site's index (scripts/frame-hash.mjs). A frame without one may have changed. */
  frames: { id: string; title: string; file: string; page?: string; section?: string; group?: string; link: string; hash?: string }[]
  sections: Record<string, { key: string; path: string }[]>
  flows: unknown[]
  allTokenFiles: string[]
  assets?: number
}
export function writeSpecIndex(dist: string, opts: { project: string }): Promise<SpecIndex>
export function buildIndex(opts: { project: string; origin?: string }): Promise<SpecIndex>
export function sectionSpec(index: SpecIndex, fileId: string, path: string, origin?: string): string | null
export function sectionSpecFor(project: string, fileId: string, path: string, origin?: string, specs?: unknown): Promise<string | null>
export function invalidateFrames(): void
export function writeSectionPages(dist: string, index: SpecIndex, html: string, inject: (html: string, spec: { title: string; markdown: string }, mdHref: string) => string): number
export function frameSpecFor(project: string, fileId: string, frameId: string, origin?: string, specs?: unknown, list?: unknown): Promise<{ title: string; markdown: string } | null>
export function frameList(project: string, origin?: string, specs?: unknown): Promise<{ frames: SpecIndex['frames']; notes: Record<string, string>; origins: Record<string, { path: string; decl: string }>; exact: boolean }>
export function targetsOf(project: string, files: { id: string; targets?: string[] }[] | undefined, fileId: string): string[]
