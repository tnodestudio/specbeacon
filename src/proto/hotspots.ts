import type { Hotspot } from '../types'

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Find the element a hotspot points at inside a rendered screen. */
export function findHotspot(screen: Element, h: Hotspot): Element | null {
  if (h.after !== undefined && !h.text && !h.component && !h.selector) return null
  let matches: Element[] = []
  if (h.selector) matches = [...screen.querySelectorAll(h.selector)]
  else if (h.component) {
    const want = norm(h.component)
    matches = [...screen.querySelectorAll('[data-component]')].filter((e) => norm(e.getAttribute('data-component')) === want)
  } else if (h.text) {
    const want = norm(h.text)
    // deepest elements whose own visible text is exactly the wanted text
    matches = [...screen.querySelectorAll('span, div, p, a, button, label, summary')].filter((e) => norm(e.textContent) === want && ![...e.children].some((c) => norm(c.textContent) === want))
  }
  const el = matches[h.nth ?? 0]
  if (!el) return null
  if (h.closest) return el.closest(h.closest) ?? el
  // a label inside a button: widen to the nearest master component that is control-sized (not a whole
  // page template or section), so the tap target is the full button / row / card
  const sr = screen.getBoundingClientRect()
  const limit = sr.width * sr.height * 0.2
  for (let a: Element | null = el.closest('[data-component]'); a && screen.contains(a); a = a.parentElement?.closest('[data-component]') ?? null) {
    const r = a.getBoundingClientRect()
    if (r.width * r.height <= limit) return a
  }
  return el
}

export const hotspotLabel = (h: Hotspot) => h.label ?? h.text ?? h.component ?? (h.after !== undefined ? `after ${h.after / 1000}s` : 'tap')
