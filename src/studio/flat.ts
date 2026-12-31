// Draws the 3D transforms of designs flat while the canvas is zoomed out. The browser keeps each element with a 3D
// transform, and what lies over it, on a layer of its own, and one in perspective takes full-size memory at any zoom.
// A page with dozens of them runs out of that memory, and parts of the page are then left out: frames, and the studio's
// own panels. At a small zoom the nearest 2D transform looks almost the same and needs no layer.
// The design's own `transform` stays as it is: a rule in in-design.css, for the canvas alone, puts the flat one over it.

/** Below this zoom, 3D transforms are drawn flat. */
export const FLAT_K = 0.5
const ATTR = 'data-studio-flat'
const VAR = '--studio-flat'

type Box = { x: number; y: number; w: number; h: number }

/** The 2D transform nearest to a 3D one (its 16 numbers, as in matrix3d) for the part of `box` that lands in `seen`. Both boxes are measured from the transform's origin, whose depth is `z`. */
export function flatOf(m: number[], box: Box, seen: Box, z = 0): number[] | undefined {
  const STEPS = 24
  const all: number[][] = []
  for (let i = 0; i <= STEPS; i++)
    for (let j = 0; j <= STEPS; j++) {
      const x = box.x + (box.w * i) / STEPS
      const y = box.y + (box.h * j) / STEPS
      const w = m[3] * x + m[7] * y - m[11] * z + m[15]
      if (w > 1e-3) all.push([x, y, (m[0] * x + m[4] * y - m[8] * z + m[12]) / w, (m[1] * x + m[5] * y - m[9] * z + m[13]) / w])
    }
  const inside = all.filter(([, , x, y]) => x >= seen.x && x <= seen.x + seen.w && y >= seen.y && y <= seen.y + seen.h)
  return fit(inside) ?? fit(all)
}

/** Least squares: the matrix(a, b, c, d, e, f) that brings each [x, y] nearest to its [X, Y]. None when the points lie on one line. */
function fit(points: number[][]): number[] | undefined {
  const n = points.length
  if (n < 3) return
  const mean = [0, 1, 2, 3].map((i) => points.reduce((sum, p) => sum + p[i], 0) / n)
  const sum = (i: number, j: number) => points.reduce((s, p) => s + (p[i] - mean[i]) * (p[j] - mean[j]), 0)
  const xx = sum(0, 0)
  const xy = sum(0, 1)
  const yy = sum(1, 1)
  const det = xx * yy - xy * xy
  if (det <= 1e-9 * xx * yy) return
  const [a, c, b, d] = [2, 3].flatMap((to) => [(sum(0, to) * yy - sum(1, to) * xy) / det, (sum(1, to) * xx - sum(0, to) * xy) / det])
  return [a, b, c, d, mean[2] - a * mean[0] - c * mean[1], mean[3] - b * mean[0] - d * mean[1]]
}

const clear = (root: Element) => {
  for (const el of root.querySelectorAll<HTMLElement>(`[${ATTR}]`)) {
    el.removeAttribute(ATTR)
    el.style.removeProperty(VAR)
  }
}

/** Flattens what is 3D in these frame bodies. A scene (preserve-3d, a parent's perspective, a hidden back) stays: one flat element would change what the others show. */
function flatten(bodies: Iterable<Element>, k: number) {
  const found: { el: HTMLElement; body: Element; m: number[]; origin: number[] }[] = []
  for (const body of bodies) {
    clear(body)
    for (const el of body.querySelectorAll<HTMLElement>('*')) {
      if ((el as unknown as SVGElement).ownerSVGElement) continue // the inside of an svg has no layers
      const cs = getComputedStyle(el)
      if (!cs.transform.startsWith('matrix3d') || cs.transformStyle === 'preserve-3d' || cs.backfaceVisibility === 'hidden') continue
      const parent = getComputedStyle(el.parentElement!)
      if (parent.transformStyle === 'preserve-3d' || parent.perspective !== 'none') continue
      found.push({ el, body, m: cs.transform.slice(9, -1).split(',').map(Number), origin: cs.transformOrigin.split(' ').map(parseFloat) })
    }
  }
  // all untransformed first, then all measured, so that the page is laid out once
  for (const { el } of found) {
    el.style.setProperty(VAR, 'none')
    el.setAttribute(ATTR, '')
  }
  const flat = found.map(({ el, body, m, origin: [ox, oy, oz = 0] }) => {
    const r = el.getBoundingClientRect()
    const b = body.getBoundingClientRect()
    return flatOf(m, { x: -ox, y: -oy, w: r.width / k, h: r.height / k }, { x: (b.x - r.x) / k - ox, y: (b.y - r.y) / k - oy, w: b.width / k, h: b.height / k }, oz)
  })
  found.forEach(({ el }, i) => {
    if (flat[i]) el.style.setProperty(VAR, `matrix(${flat[i].map((v) => +v.toFixed(6)).join(', ')})`)
    else {
      el.removeAttribute(ATTR)
      el.style.removeProperty(VAR)
    }
  })
}

/** Keeps the frames in `world` flat, as they are drawn and as they change, until the returned function is called. Live frames stay as they are. */
export function keepFlat(world: HTMLElement): () => void {
  const zoom = () => new DOMMatrix(getComputedStyle(world).transform).a
  const BODY = '[data-frame-body]:not([data-live])'
  flatten(world.querySelectorAll(BODY), zoom())
  const seen = new MutationObserver((changes) => {
    const bodies = new Set<Element>()
    for (const { target, addedNodes } of changes) {
      const body = (target as Element).closest(BODY)
      if (body) bodies.add(body)
      else for (const n of addedNodes) if (n instanceof Element) for (const b of n.matches(BODY) ? [n] : n.querySelectorAll(BODY)) bodies.add(b)
    }
    if (!bodies.size) return
    flatten(bodies, zoom())
    seen.takeRecords() // its own changes
  })
  seen.observe(world, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] })
  return () => {
    seen.disconnect()
    clear(world)
  }
}
