/** What the canvas shows: the world's origin in the canvas, and the zoom. */
export interface View {
  x: number
  y: number
  k: number
}
export interface Point {
  x: number
  y: number
}

export const MIN_K = 0.05
export const MAX_K = 8

/** The view zoomed by `factor`, with what was at `from` now at `to`. */
export function zoomed(v: View, factor: number, from: Point, to: Point = from): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor))
  const f = k / v.k
  return { k, x: to.x - (from.x - v.x) * f, y: to.y - (from.y - v.y) * f }
}

/** The view after two fingers moved: what was under each stays under it. */
export function pinched(v: View, from: [Point, Point], to: [Point, Point]): View {
  const apart = ([a, b]: [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y) || 1
  const middle = ([a, b]: [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  return zoomed(v, apart(to) / apart(from), middle(from), middle(to))
}

/** The part of the window that the panels leave free. */
export interface Area extends Point {
  w: number
  h: number
}
export const middleOf = (a: Area): Point => ({ x: a.x + a.w / 2, y: a.y + a.h / 2 })

/** The view in a window whose free part changed: what was in the middle still is, as large as it was. */
export const keptIn = (v: View, was: Area, now: Area): View => ({ ...v, x: v.x + middleOf(now).x - middleOf(was).x, y: v.y + middleOf(now).y - middleOf(was).y })

/** The view with a place of the world in sight, moved no further than that takes. The same view if it is in sight. */
export function inSight(v: View, place: Point, a: Area): View {
  const at = { x: v.x + place.x * v.k, y: v.y + place.y * v.k }
  const x = Math.min(Math.max(at.x, a.x), a.x + a.w)
  const y = Math.min(Math.max(at.y, a.y), a.y + a.h)
  return x === at.x && y === at.y ? v : { ...v, x: v.x + x - at.x, y: v.y + y - at.y }
}

/** Below this height a whole frame is too small to read, as in what a panel leaves of a phone. */
const LOW = 420
/** The view that shows a box as large as fits, at most `maxK`. A single frame in a low window takes the width, from its top. */
export function fitting(b: Area, a: Area, maxK: number, single: boolean): View {
  const wide = a.w / b.w
  const k = Math.max(MIN_K, single && a.h < LOW ? Math.min(1, wide) : Math.min(maxK, wide, a.h / b.h))
  const m = middleOf(a)
  const top = a.y - b.y * k
  return { k, x: m.x - (b.x + b.w / 2) * k, y: b.h * k > a.h + 1 ? top : m.y - (b.y + b.h / 2) * k }
}

/** The box nearest to a point of the window, or the first of those that are as near. Its own box is at no distance. */
export function nearest<T extends { x: number; y: number; w: number; h: number }>(v: View, p: Point, boxes: T[]): T | undefined {
  const x = (p.x - v.x) / v.k
  const y = (p.y - v.y) / v.k
  const away = (b: T) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h))
  return boxes.reduce<T | undefined>((best, b) => (best && away(best) <= away(b) ? best : b), undefined)
}
