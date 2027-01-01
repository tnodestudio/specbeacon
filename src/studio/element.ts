// Which element of a frame is under the pointer, and what the canvas's right-click menu copies of it: its text, and a
// reference that tells an agent which element is meant.

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)
const quoted = (s: string) => `"${s.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`

/**
 * The element of a frame that is drawn at a point of the window. The browser also gives an element where only its
 * ::before or ::after is (a link stretched over its card): those are skipped, for what one sees there.
 */
export function layerAt(x: number, y: number): Element | null {
  // 1px of slack: the browser rounds boxes to whole pixels, and a hairline is thinner than one when zoomed out
  const inside = (el: Element) => [...el.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1)
  // a shape in an svg has no pseudo-elements, and its box leaves out its stroke
  return document.elementsFromPoint(x, y).find((el) => el.closest('[data-frame-body]') && (el instanceof SVGElement || inside(el))) ?? null
}

/** The text one reads on an element, line by line: what is typed in a field (else its placeholder), or the name of what shows no text (an icon, a picture). */
export function textOf(el: Element): string {
  // the value of a checkbox or a radio is not on the screen, and is "on" where the design gives none
  if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type)) return el.getAttribute('aria-label') ?? ''
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value || el.placeholder || el.getAttribute('aria-label') || ''
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? ''
  const text = el instanceof HTMLElement ? el.innerText : el.textContent
  return text?.trim() || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || ''
}

/** What an element is called in the menu and in a reference: its component when it is the root of one, else its layer, else its tag. */
export const nameOf = (el: Element) => el.getAttribute('data-component') || el.getAttribute('data-layer') || `<${el.localName}>`

/**
 * An id from React's useId, alone or inside a longer one: `_r_1_`, `«r1»` in 19.1, `:r1:` before. React counts them over
 * all frames on the canvas, so the same element has another one where its frame is drawn alone, as the MCP server does.
 */
const COUNTED = /_r_[0-9a-v]+_|«r[0-9a-v]+»|:r[0-9a-v]+:/

/**
 * A CSS selector that finds this element alone in its frame. It starts at the nearest element that a name of its own
 * tells apart, else at the frame. The MCP server's tools take it as `element` (scripts/studio-mcp.mjs), so it has no
 * `:scope`, which is not the same element in all of them.
 */
export function selectorOf(el: Element, body: Element): string {
  const path: string[] = []
  for (let e = el; e !== body; e = e.parentElement!) {
    for (const attr of ['id', 'data-component', 'data-layer', 'aria-label', 'alt']) {
      const value = e.getAttribute(attr)
      if (!value || COUNTED.test(value)) continue
      const own = `${e.localName}[${attr}=${quoted(value)}]`
      if (body.querySelectorAll(own).length === 1) return [own, ...path].join(' > ')
    }
    path.unshift(`${e.localName}:nth-child(${[...e.parentElement!.children].indexOf(e) + 1})`)
  }
  return [`[data-frame-id=${quoted(body.getAttribute('data-frame-id') ?? '')}]`, ...path].join(' > ')
}

/** A reference to paste to an agent: the frame's link and name, then which element of it. For a whole frame, the first two lines. */
export function referenceTo(el: Element, body: Element, frame: { link: string; name: string }): string {
  const lines = [frame.link, `Frame: ${frame.name}`]
  if (el === body) return lines.join('\n')
  const text = short(squash(textOf(el)), 80)
  lines.push(`Element: <${el.localName}>${text ? ` "${text}"` : ''}`)
  const host = el.closest('[data-component]')
  if (host && body.contains(host)) {
    const variant = host.getAttribute('data-variant')
    lines.push(`Component: ${host.getAttribute('data-component')}${variant && variant !== '{}' ? ` ${variant}` : ''}${host === el ? '' : ' (the element is inside it)'}`)
  }
  lines.push(`Selector: ${selectorOf(el, body)}`)
  return lines.join('\n')
}
