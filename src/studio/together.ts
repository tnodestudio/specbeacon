// The page that draws several frames together (/together/, TogetherPage.tsx): what is read from its address, how the frames
// are laid out, and what counts as seen. No imports: tests run this file as it is.

/** A frame by the id of its studio file and its own id. The ids of files hold no "/". */
export interface FrameName {
  file: string
  frame: string
}

export const TOGETHER_PATH = '/together/'
/** Frames drawn at most; the rest of an address is ignored. */
export const MAX_FRAMES = 30

export const frameKey = (n: FrameName) => `${n.file}/${n.frame}`

/** The frames an address names, in its order, once each: `?f=<file>/<frame>` for each, the frame's id encoded as in a URL. */
export function readAddress(search: string): FrameName[] {
  const seen = new Set<string>()
  const names: FrameName[] = []
  for (const value of new URLSearchParams(search).getAll('f')) {
    const slash = value.indexOf('/')
    const name = { file: value.slice(0, slash), frame: value.slice(slash + 1) }
    if (slash < 1 || !name.frame || seen.has(frameKey(name))) continue
    seen.add(frameKey(name))
    names.push(name)
  }
  return names.slice(0, MAX_FRAMES)
}

/** The address (path and query) that draws these frames together. */
export const addressFor = (names: FrameName[]) => `${TOGETHER_PATH}?${names.map((n) => `f=${encodeURIComponent(n.file)}/${encodeURIComponent(n.frame)}`).join('&')}`

/** Below this width of the window the frames stand one after the other. */
export const NARROW = 640
export const GAP = 24
export const PAD = { wide: 32, narrow: 16 }
/** Frames share a row only while they stay at least this large (their own size being 1). */
const MIN_SCALE = 0.3

/**
 * Where each frame goes: its row, and its scale (at most 1: a frame is never drawn larger than it is). `room` is the
 * width the rows have. Wide: beside each other, a new row once they would be drawn smaller than MIN_SCALE; the row's
 * frames share its scale. Narrow: one frame to a row, as wide as the room.
 */
export function arrange(widths: number[], room: number, narrow: boolean): { row: number; scale: number }[] {
  const fit = (w: number[]) => Math.min(1, Math.max(0, room - GAP * (w.length - 1)) / (w.reduce((a, b) => a + b, 0) || 1))
  if (narrow) return widths.map((w, row) => ({ row, scale: fit([w]) }))
  const rows: number[][] = []
  widths.forEach((w, i) => {
    const last = rows[rows.length - 1]
    if (last && fit([...last.map((j) => widths[j]), w]) >= MIN_SCALE) last.push(i)
    else rows.push([i])
  })
  return rows.flatMap((r, row) => r.map((i) => ({ i, row, scale: fit(r.map((j) => widths[j])) }))).sort((a, b) => a.i - b.i).map(({ row, scale }) => ({ row, scale }))
}

/**
 * A frame counts as seen once at least half of its height has been on the screen, or half of the window's height is
 * full of it for a frame taller than that: heights in pixels of what shows, of the frame as drawn, and of the window.
 * Heights, not areas: a frame narrower than the window can never fill half of it.
 */
export const isSeen = (visible: number, frame: number, screen: number) => frame > 0 && visible > 0 && visible >= Math.min(frame, screen) / 2
