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
