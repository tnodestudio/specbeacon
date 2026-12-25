import { useCallback, useEffect, useRef, useState } from 'react'
import type { FrameName } from './together'

// A page that frames the studio can keep comments on its frames. It sends the pins to draw, and the studio tells it
// which place or pin a person clicked, and which frame they are at. The comments' text stays with that page. Messages,
// all plain objects:
//   page to studio: { type: 'studio:hello' }, { type: 'studio:pins', pins: Pin[], picking: boolean, open?: id, still?: boolean, color?: string },
//                   { type: 'studio:show', file, frame }
//                   (`open` is the pin whose comments the page shows: it gets a ring. None without it.
//                   `still: true` rings `open` and nothing more: the view stays wherever the pin is. Without it a pin that
//                   becomes the open one comes in sight, and so does the open one when `still` goes from true to absent or
//                   false (a comment opened on purpose that was only rung before). A message that repeats the last
//                   `open` and `still` moves nothing. A studio before this key ignores it and brings the pin in sight.
//                   `color` is the page's own colour for its pins, '#7a3ff2' or 'rgb(122, 63, 242)' as getComputedStyle
//                   gives it. The studio's accent without it.)
//   studio to page: { type: 'studio:ready' } (once it listens, and after each hello), { type: 'studio:pin', id },
//                   { type: 'studio:place', file, frame, x, y }, { type: 'studio:cancel' } (Escape while picking),
//                   { type: 'studio:at', file, frame } (each time it is another one, and after each hello)
//
// The frames of one screen drawn together, for one verdict (TogetherPage.tsx). Its address, in the built site and in
// `specbeacon dev`: /together/?f=<file id>/<frame id>&f=... (the ids encoded as in a URL; at most 30 frames, in this order;
// a name the design does not have is left out, and with none left the page says so). `spec/index.json` has `"together": 1`
// in builds that have the page: a host reads it before it uses the address. The hosted studio also looks for the page's code,
// `assets/Together*.js`, so the name of its module keeps that beginning. The same two ends, and nothing else leaves it:
//   page to studio: { type: 'studio:marks', marks: { file, frame, mark: 'approved' | 'changes' | null, out: boolean }[] }
//                   (`mark` shows beside the frame's name, as a shape and for a screen reader, not only in colour; `out` dims
//                   the frame: the person left it out. Frames it does not name keep none; the list replaces the last one.)
//   studio to page: { type: 'studio:seen', frames: { file, frame }[] } (every frame that has been on the screen so far, in
//                   the address's order; whenever it grows, and after each hello. Seen: at least half of the frame has been
//                   on the screen, or half of the window's height is full of it for a frame taller than that: `isSeen`, together.ts)
// The page also sends studio:ready and answers studio:hello as above. A key pressed in it is not sent to the page around it.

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

/** Whether a message rings its open pin without moving the view. Only `true` does. */
export const readStill = (v: unknown): boolean => v === true

/** The colour in a message for the pins, with the ink that reads best on it, or null. Only an opaque hex or rgb() colour: it goes into a style. */
export function readColor(color: unknown): { fill: string; ink: string } | null {
  if (!text(color)) return null
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color)
  const rgb = hex ? hex.slice(1).map((v) => parseInt(v, 16)) : /^rgb\((\d{1,3}), ?(\d{1,3}), ?(\d{1,3})\)$/.exec(color)?.slice(1).map(Number)
  if (!rgb || rgb.some((v) => v > 255)) return null
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  // above this luminance black has more contrast (WCAG) than white; the better of the two is always 4.5:1 or more
  return { fill: `rgb(${rgb.join(', ')})`, ink: 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff' }
}

/** The pins of the page around the studio. None, and nothing is sent, when the studio is a page of its own. */
export function useHostPins(onShow: (file: string, frame: string) => void) {
  const [state, setState] = useState<{ pins: Pin[]; picking: boolean; open: string | null; still: boolean; color: ReturnType<typeof readColor> }>({ pins: [], picking: false, open: null, still: false, color: null })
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
      if (e.data?.type === 'studio:pins') setState({ pins: readPins(e.data.pins), picking: e.data.picking === true, open: readOpen(e.data.open), still: readStill(e.data.still), color: readColor(e.data.color) })
      if (e.data?.type === 'studio:show' && text(e.data.file) && text(e.data.frame)) show.current(e.data.file, e.data.frame)
    }
    window.addEventListener('message', on)
    send({ type: 'studio:ready' })
    return () => window.removeEventListener('message', on)
  }, [send])
  return { ...state, send, setAt }
}

export interface Mark extends FrameName {
  mark: 'approved' | 'changes' | null
  out: boolean
}

/** The marks in a message, without any entry that does not name a frame. A mark that is not one of the two is none; `out` is true only when it is. */
export function readMarks(list: unknown): Mark[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((m) => {
    if (!text(m?.file) || !text(m.frame)) return []
    return [{ file: m.file, frame: m.frame, mark: m.mark === 'approved' || m.mark === 'changes' ? m.mark : null, out: m.out === true }]
  })
}

/** The page around the frames drawn together (/together/): the marks it sends, and what is told it. None, and nothing is sent, when the page is on its own. */
export function useHostLooks() {
  const [marks, setMarks] = useState<Mark[]>([])
  const seen = useRef<FrameName[]>([])
  const send = useCallback((message: object) => window.parent !== window && window.parent.postMessage(message, '*'), [])
  // the names only
  const tell = useCallback(() => send({ type: 'studio:seen', frames: seen.current.map((f) => ({ file: f.file, frame: f.frame })) }), [send])
  const setSeen = useCallback(
    (frames: FrameName[]) => {
      if (frames.length === seen.current.length && frames.every((f, i) => f.file === seen.current[i].file && f.frame === seen.current[i].frame)) return
      seen.current = frames
      tell()
    },
    [tell],
  )
  useEffect(() => {
    if (window.parent === window) return
    const on = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      if (e.data?.type === 'studio:hello') {
        send({ type: 'studio:ready' })
        tell()
      }
      if (e.data?.type === 'studio:marks') setMarks(readMarks(e.data.marks))
    }
    window.addEventListener('message', on)
    send({ type: 'studio:ready' })
    return () => window.removeEventListener('message', on)
  }, [send, tell])
  return { marks, setSeen }
}
