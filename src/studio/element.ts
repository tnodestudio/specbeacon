// What the canvas's right-click menu copies of an element in a frame: its text, and a reference that tells an agent
// which element is meant.

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)
const quoted = (s: string) => `"${s.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`

/** The text one reads on an element, line by line: what is typed in a field (else its placeholder), or the name of what shows no text (an icon, a picture). */
export function textOf(el: Element): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value || el.placeholder || el.getAttribute('aria-label') || ''
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? ''
  const text = el instanceof HTMLElement ? el.innerText : el.textContent
  return text?.trim() || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || ''
}

/** What an element is called in the menu and in a reference: its component when it is the root of one, else its layer, else its tag. */
export const nameOf = (el: Element) => el.getAttribute('data-component') || el.getAttribute('data-layer') || `<${el.localName}>`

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
      if (!value) continue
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
