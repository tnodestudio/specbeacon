import type { FrameDef } from '../types'

/** Frame name with its Figma section when it has one ("Draft Jobs · filled"), for lists outside the canvas. */
export const fullTitle = (f: FrameDef) => (f.section ? `${f.section} · ${f.title}` : f.title)

/** The canvas page a frame sits on (its Figma page). Frames without one share a single page. */
export const pageOf = (f: FrameDef) => f.page ?? 'Frames'

/** Group label relative to its page: "Jobs / Job Listing" on page "Jobs" -> "Job Listing"; "" when it is the page itself. */
export function groupInPage(f: FrameDef) {
  // frames in a Figma section are grouped by it, even when it is named like the page ("Job Management")
  if (f.section) return f.section
  const page = pageOf(f)
  const g = f.group ?? ''
  const last = page.split(' / ').pop()
  if (g === page || g === last) return ''
  if (g.startsWith(`${page} / `)) return g.slice(page.length + 3)
  return g
}
