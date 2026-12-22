import { useCallback, useEffect, useRef, useState } from 'react'

// A page that frames the studio can keep comments on its frames. It sends the pins to draw, and the studio tells it
// which place or pin a person clicked, and which frame they are at. The comments' text stays with that page. Messages,
// all plain objects:
//   page to studio: { type: 'studio:hello' }, { type: 'studio:pins', pins: Pin[], picking: boolean, open?: id },
//                   { type: 'studio:show', file, frame }
//                   (`open` is the pin whose comments the page shows: it gets a ring. None without it.)
//   studio to page: { type: 'studio:ready' } (once it listens, and after each hello), { type: 'studio:pin', id },
//                   { type: 'studio:place', file, frame, x, y }, { type: 'studio:cancel' } (Escape while picking),
//                   { type: 'studio:at', file, frame } (each time it is another one, and after each hello)

export interface Pin {
  id: string
  /** What the pin shows, such as its number in the page's list. */
  label: string
  file: string
  frame: string
  /** The point in the frame's own pixels. Null marks the whole frame. */
  x: number | null
  y: number | null
}

const text = (v: unknown): v is string => typeof v === 'string'
const point = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The pins in a message, without any that is not one. */
export function readPins(list: unknown): Pin[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((p) => {
    if (!text(p?.id) || !text(p.label) || !text(p.file) || !text(p.frame)) return []
    const at = point(p.x) && point(p.y) ? { x: p.x, y: p.y } : { x: null, y: null }
    return [{ id: p.id, label: p.label, file: p.file, frame: p.frame, ...at }]
  })
}

/** The pin in a message whose comments are open, or null. */
export const readOpen = (id: unknown): string | null => (text(id) ? id : null)

/** The pins of the page around the studio. None, and nothing is sent, when the studio is a page of its own. */
export function useHostPins(onShow: (file: string, frame: string) => void) {
  const [state, setState] = useState<{ pins: Pin[]; picking: boolean; open: string | null }>({ pins: [], picking: false, open: null })
  const show = useRef(onShow)
  show.current = onShow
  // '*', because a build does not know which host serves it. What is sent names a place and no content.
  const send = useCallback((message: object) => window.parent !== window && window.parent.postMessage(message, '*'), [])
  const at = useRef<{ file: string; frame: string } | null>(null)
  const setAt = useCallback(
    (file: string, frame: string) => {
      if (at.current?.file === file && at.current.frame === frame) return
      at.current = { file, frame }
      send({ type: 'studio:at', file, frame })
    },
    [send],
  )
  useEffect(() => {
    if (window.parent === window) return
    const on = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      if (e.data?.type === 'studio:hello') {
        send({ type: 'studio:ready' })
        if (at.current) send({ type: 'studio:at', ...at.current })
      }
      if (e.data?.type === 'studio:pins') setState({ pins: readPins(e.data.pins), picking: e.data.picking === true, open: readOpen(e.data.open) })
      if (e.data?.type === 'studio:show' && text(e.data.file) && text(e.data.frame)) show.current(e.data.file, e.data.frame)
    }
    window.addEventListener('message', on)
    send({ type: 'studio:ready' })
    return () => window.removeEventListener('message', on)
  }, [send])
  return { ...state, send, setAt }
}
