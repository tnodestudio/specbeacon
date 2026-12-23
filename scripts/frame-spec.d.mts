export interface FrameSpec {
  title: string
  markdown: string
}
export function createSpecs(
  root: string,
  project: string,
): {
  spec(fileId: string, frameId: string, origin?: string): FrameSpec | null
  allFrames(): { id: string; title: string; file: string; list?: string; page?: string; group?: string; section?: string; screen?: string; look?: string }[]
  invalidate(): void
}
export function fileIdFor(root: string, project: string, source: string, id: string, list?: string): string
export function injectSpec(html: string, spec: FrameSpec, mdHref: string): string
