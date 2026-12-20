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

/** The box nearest to a point of the window, or the first of those that are as near. Its own box is at no distance. */
export function nearest<T extends { x: number; y: number; w: number; h: number }>(v: View, p: Point, boxes: T[]): T | undefined {
  const x = (p.x - v.x) / v.k
  const y = (p.y - v.y) / v.k
  const away = (b: T) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h))
  return boxes.reduce<T | undefined>((best, b) => (best && away(best) <= away(b) ? best : b), undefined)
}
