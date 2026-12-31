import { type CSSProperties, forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FrameDef } from '../types'
import { FLAT_K, keepFlat } from './flat'
import { Draw, FrameBoundary } from './FrameBoundary'
import type { Pin } from './pins'
import { absoluteLinks, inSection, sectionKey, sectionPath } from './sections'
import { fitting, inSight, keptIn, middleOf, nearest, pinched, zoomed, type Area, type Point, type View } from './view'
import { nameOf, referenceTo, textOf } from './element'

export interface CanvasHandle {
  focusFrame: (id: string) => void
  /** Zoom to these frames together. False while none of them is laid out yet. */
  focusFrames: (ids: string[]) => boolean
  /** Zoom to a section (its path, as in section links: "app-init/launch-animation-ios"). False when it is not on the canvas. */
  focusSection: (path: string) => boolean
  /** Select a whole frame (as clicking its label does). Returns false while it is not rendered yet. */
  selectFrame: (id: string) => boolean
  fit: () => void
  zoomBy: (factor: number) => void
}

interface Size {
  w: number
  h: number
}

const GAP = 96
const ROW_WIDTH = 3200
const TITLE_H = 28
const PAGE_GAP = 200
/** Section boxes: padding around their frames and the label row above them (outer boxes: 2.5x and 3x). */
const SEC_PAD = 64
const SEC_HEAD = 56

interface Props {
  frames: FrameDef[]
  /** Identifies what is shown (file + page). The view fits again whenever it changes. */
  fileKey: string
  /** Frame to zoom to when this fileKey first opens, instead of fitting the whole page. */
  focusOnOpen?: string
  selected: Element | null
  onSelect: (el: Element | null, scale: number) => void
  /** Extra content drawn in world coordinates above the frames (e.g. prototype arrows). */
  /** Shareable link to a frame (right click > Copy link). */
  linkFor?: (frameId: string) => string
  /** Shareable link to a section (right click a section's label or its empty area > Copy link). */
  sectionLinkFor?: (key: string) => string
  figmaLinkFor?: (frameId: string) => string | null
  /** Frames an edit just touched (dev server): frame id -> when; each shows a fading ring. */
  pulse?: Record<string, number>
  /** Pins of the page around the studio (pins.ts), drawn on their frames. */
  pins?: Pin[]
  /** The pin whose comments are open there: it gets a ring. */
  openPin?: string | null
  /** The ring is all that is asked: the open pin does not come in sight. */
  still?: boolean
  /** The pins' colour and the ink on it, from the page around the studio; the accent without it. */
  pinColor?: { fill: string; ink: string } | null
  onPin?: (id: string) => void
  /** While set, a click gives the place it hits in a frame instead of selecting, and Escape gives null. */
  onPick?: (at: { frame: string; x: number; y: number } | null) => void
  /** The frame in the middle of the view, told each time the view comes to rest. */
  onAt?: (frame: string) => void
  worldOverlay?: (ctx: { world: HTMLDivElement | null; k: number; positions: Record<string, { x: number; y: number }> }) => React.ReactNode
}

/** Sizes of the frames by `<file>/<frame>`, which `publish` measures and writes into the built page (scripts/shots.mjs). With them the canvas draws only what is in view. */
const builtSizes = (window as { __sizes?: Record<string, Size> }).__sizes

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas({ frames, fileKey, focusOnOpen, selected, onSelect, worldOverlay, linkFor, sectionLinkFor, figmaLinkFor, pulse, pins, openPin, still, pinColor, onPin, onPick, onAt }, ref) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; section?: string; el?: Element } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const say = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 1600)
  }
  const worldRef = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const bodies = useRef(new Map<string, HTMLElement>())
  const [sizes, setSizes] = useState<Record<string, Size>>({})
  const [view, setView] = useState<View>({ x: 40, y: 60, k: 1 })
  const [hover, setHover] = useState<Element | null>(null)
  const [alt, setAlt] = useState(false)
  const viewRef = useRef(view)
  viewRef.current = view
  // While panning/zooming, let the browser scale a cached bitmap (fast). When idle, drop the hint so
  // text and vectors are re-rasterized at the current zoom (sharp, like Figma).
  const [moving, setMoving] = useState(false)
  const idle = useRef<number | undefined>(undefined)
  const prevView = useRef(view)
  useEffect(() => {
    if (prevView.current === view) return
    prevView.current = view
    setMoving(true)
    window.clearTimeout(idle.current)
    idle.current = window.setTimeout(() => setMoving(false), 160)
  }, [view])
  // A frame drawn alone (for a picture or a spec) keeps its 3D: one needs little memory.
  const flat = view.k < FLAT_K && frames.length > 1
  useLayoutEffect(() => (flat && worldRef.current ? keepFlat(worldRef.current) : undefined), [flat])
  const fitted = useRef<string | null>(null)

  // Sizes go by file and frame: two files may each have a frame of one id, and one that is out of sight is not measured.
  const file = fileKey.split('::')[0]
  const sizeOf = useCallback(
    (f: FrameDef): Size | undefined => sizes[`${file}/${f.id}`] ?? (f.width && f.height ? { w: f.width, h: f.height } : builtSizes?.[`${file}/${f.id}`]),
    [file, sizes],
  )

  // Shelf-pack frames that have no explicit position.
  const positions = useMemo(() => {
    const out: Record<string, { x: number; y: number }> = {}
    // unpositioned frames are packed below any positioned ones, so the two never overlap
    let floor = 0
    for (const f of frames) if (f.x !== undefined && f.y !== undefined) floor = Math.max(floor, f.y + (sizeOf(f)?.h ?? f.height ?? 0) + GAP * 2 + TITLE_H)
    let x = 0
    let y = floor
    let rowH = 0
    let lastPage: string | undefined
    // frames in Figma sections are packed as blocks (one block per section) that sit side by side, see below
    const blocks: { key: string; frames: FrameDef[] }[] = []
    for (const f of frames) {
      const s = sizeOf(f)
      if (f.x !== undefined && f.y !== undefined) {
        out[f.id] = { x: f.x, y: f.y }
        continue
      }
      if (!s) continue
      if (f.section) {
        const key = `${f.page} / ${f.section}`
        if (blocks.at(-1)?.key !== key) blocks.push({ key, frames: [] })
        blocks.at(-1)!.frames.push(f)
        continue
      }
      // a new page always starts on a new row, with extra space above it
      if (f.page !== lastPage && (x > 0 || y > floor || rowH > 0)) {
        y += rowH + GAP + TITLE_H + (lastPage === undefined ? 0 : PAGE_GAP)
        x = 0
        rowH = 0
      }
      lastPage = f.page
      if (x > 0 && x + s.w > ROW_WIDTH) {
        x = 0
        y += rowH + GAP + TITLE_H
        rowH = 0
      }
      out[f.id] = { x, y }
      x += s.w + GAP
      rowH = Math.max(rowH, s.h)
    }
    if (blocks.length) {
      // inside a block: rows of frames up to SECTION_ROW wide; blocks: left to right up to PAGE_ROW, then wrap.
      // The gaps leave room for the section boxes (padding, label) drawn around each block.
      const SECTION_ROW = 5200
      const PAGE_ROW = 9600
      const BLOCK_GAP_X = GAP + 2 * 64
      const BLOCK_GAP_Y = GAP + 2 * 64 + 56 + TITLE_H
      let bx = 0
      let by = x > 0 || rowH > 0 ? y + rowH + GAP + TITLE_H + PAGE_GAP : y
      let bandH = 0
      for (const blk of blocks) {
        const local: Record<string, { x: number; y: number }> = {}
        let lx = 0
        let ly = 0
        let lh = 0
        let w = 0
        for (const f of blk.frames) {
          const s = sizeOf(f)!
          if (lx > 0 && lx + s.w > SECTION_ROW) {
            lx = 0
            ly += lh + GAP + TITLE_H
            lh = 0
          }
          local[f.id] = { x: lx, y: ly }
          lx += s.w + GAP
          w = Math.max(w, lx - GAP)
          lh = Math.max(lh, s.h)
        }
        const h = ly + lh
        if (bx > 0 && bx + w > PAGE_ROW) {
          bx = 0
          by += bandH + BLOCK_GAP_Y
          bandH = 0
        }
        for (const [id, p] of Object.entries(local)) out[id] = { x: bx + p.x, y: by + p.y }
        bx += w + BLOCK_GAP_X
        bandH = Math.max(bandH, h)
      }
    }
    return out
  }, [frames, sizeOf])

  // Measure frame bodies. One that comes into view later is observed as it is drawn (its ref, below).
  const observer = useRef<ResizeObserver | null>(null)
  const observed = useRef(new WeakSet<Element>())
  const observe = (el: Element) => {
    if (!observer.current || observed.current.has(el)) return
    observed.current.add(el)
    observer.current.observe(el)
  }
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => {
      setSizes((prev) => {
        let changed = false
        const next = { ...prev }
        for (const [id, el] of bodies.current) {
          const w = el.offsetWidth
          const h = el.offsetHeight
          const key = `${file}/${id}`
          if (!prev[key] || prev[key].w !== w || prev[key].h !== h) {
            next[key] = { w, h }
            changed = true
          }
        }
        return changed ? next : prev
      })
    })
    observer.current = ro
    observed.current = new WeakSet()
    bodies.current.forEach(observe)
    return () => ro.disconnect()
  }, [file, frames])

  const bounds = useCallback(
    (ids?: string[]) => {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity
      for (const f of frames) {
        if (ids && !ids.includes(f.id)) continue
        const p = positions[f.id]
        const s = sizeOf(f)
        if (!p || !s) continue
        x0 = Math.min(x0, p.x)
        y0 = Math.min(y0, p.y - TITLE_H)
        x1 = Math.max(x1, p.x + s.w)
        y1 = Math.max(y1, p.y + s.h)
      }
      return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
    },
    [frames, positions, sizeOf],
  )

  // The floating panels on both sides take room: studio.css says how much, because it folds them in a narrow window.
  const areaOf = (c: HTMLElement): Area => {
    const room = getComputedStyle(c)
    const x = parseFloat(room.getPropertyValue('--fit-left'))
    const y = 72
    return { x, y, w: Math.max(1, c.clientWidth - x - parseFloat(room.getPropertyValue('--fit-right'))), h: Math.max(1, c.clientHeight - y * 2) }
  }
  const fitRect = useCallback((r: Area, maxK = 1, single = false) => {
    if (container.current) setView(fitting(r, areaOf(container.current), maxK, single))
  }, [])

  // Where the pin whose comments are open is in the world, once its frame is laid out.
  const open = pins?.find((p) => p.id === openPin)
  const openFrame = open && frames.find((f) => f.id === open.frame)
  const openAt = openFrame && positions[openFrame.id]
  const openSize = openFrame && sizeOf(openFrame)
  const place = open && openAt && openSize ? { x: openAt.x + Math.min(open.x ?? 0, openSize.w), y: openAt.y + Math.min(open.y ?? 0, openSize.h) } : null
  const placeRef = useRef(place)
  placeRef.current = place

  // The page around the studio opens a panel, or a phone is turned: what one looks at stays in the middle, as large as it
  // was, and the open pin stays in sight if it was.
  const area = useRef<Area | null>(null)
  useLayoutEffect(() => {
    if (container.current) area.current = areaOf(container.current)
  }, [view])
  useLayoutEffect(() => {
    const c = container.current
    if (!c) return
    const ro = new ResizeObserver(() => {
      if (!c.clientWidth || !c.clientHeight) return // hidden, not resized
      const was = area.current
      const now = areaOf(c)
      area.current = now
      const at = placeRef.current
      if (was && Object.entries(now).some(([side, v]) => was[side as keyof Area] !== v))
        setView((v) => {
          const kept = keptIn(v, was, now)
          return at && inSight(v, at, was) === v ? inSight(kept, at, now) : kept
        })
    })
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  // Fit once per file after first measurements are in.
  useEffect(() => {
    if (fitted.current === fileKey) return
    if (!frames.length || !frames.every((f) => sizeOf(f))) return
    const focus = focusOnOpen && frames.some((f) => f.id === focusOnOpen) ? focusOnOpen : undefined
    const r = bounds(focus ? [focus] : undefined)
    if (r) {
      fitRect(r, focus ? 1.5 : 1, !!focus)
      fitted.current = fileKey
    }
  }, [bounds, fileKey, fitRect, focusOnOpen, frames, sizeOf])

  useEffect(() => {
    const c = container.current
    if (!onAt || !c || moving || fitted.current !== fileKey) return
    const a = areaOf(c)
    const boxes = frames.flatMap((f) => (positions[f.id] && sizeOf(f) ? [{ id: f.id, ...positions[f.id], ...sizeOf(f)! }] : []))
    const at = nearest(view, middleOf(a), boxes)
    if (at) onAt(at.id)
  }, [fileKey, frames, moving, onAt, positions, sizeOf, view])

  // A pin that opens comes in sight unless it is only rung, and so does one that goes from rung to opened, and the open one when its frame is asked for again.
  const showOpenPin = () => {
    const c = container.current
    const at = placeRef.current
    if (c && at) setView((v) => inSight(v, at, areaOf(c)))
  }
  const opened = place ? openPin : null
  useEffect(() => {
    if (opened && !still) showOpenPin()
  }, [opened, still])

  useImperativeHandle(ref, () => ({
    focusFrame: (id) => {
      const b = bounds([id])
      if (b) fitRect(b, 1.5, true)
    },
    focusFrames: (ids) => {
      const b = bounds(ids)
      if (b) fitRect(b, ids.length > 1 ? 1 : 1.5, ids.length === 1)
      if (b && open && ids.includes(open.frame)) showOpenPin()
      return !!b
    },
    focusSection: (path) => {
      const ids = frames.filter((f) => inSection(f, path)).map((f) => f.id)
      const b = ids.length ? bounds(ids) : null
      if (!b) return false
      // the whole box, label included; a section holding other sections is drawn as an outer box
      // a group that is not a drawn section gets the inner box's margin
      const keys = new Set(frames.filter((f) => ids.includes(f.id)).map(sectionKey))
      const outer = keys.size > 1 && [...keys].some((k) => k && sectionPath(k).startsWith(`${path}/`))
      const pad = outer ? SEC_PAD * 2.5 : SEC_PAD
      const head = outer ? SEC_HEAD * 3 : SEC_HEAD
      fitRect({ x: b.x - pad, y: b.y - pad - head, w: b.w + pad * 2, h: b.h + pad * 2 + head }, 1)
      return true
    },
    selectFrame: (id) => {
      const el = bodies.current.get(id)
      if (!el) return false
      onSelect(el, viewRef.current.k)
      return true
    },
    fit: () => {
      const b = bounds()
      if (b) fitRect(b, 1)
    },
    zoomBy: (factor) => {
      const c = container.current
      if (!c) return
      zoomAt(c.clientWidth / 2, c.clientHeight / 2, factor)
    },
  }))

  const zoomAt = (x: number, y: number, factor: number) => setView((v) => zoomed(v, factor, { x, y }))

  // Wheel: pinch / ctrl = zoom at cursor, otherwise pan.
  useEffect(() => {
    const c = container.current
    if (!c) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01))
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => c.removeEventListener('wheel', onWheel)
  }, [])

  // Keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAlt(true)
      if (e.key === 'Escape') onPick ? onPick(null) : onSelect(null, viewRef.current.k)
    }
    const up = (e: KeyboardEvent) => e.key === 'Alt' && setAlt(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [onSelect, onPick])

  // Pointer: drag pans, click selects, two fingers zoom.
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const fingers = useRef(new Map<number, Point>())
  const pointIn = (e: React.PointerEvent): Point => {
    const r = container.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  // A frame's label selects the whole frame (its body), like Figma.
  const labelAt = (x: number, y: number): Element | null => {
    const t = document.elementsFromPoint(x, y).find((n) => n.closest('[data-frame-title]'))
    const id = t?.closest('[data-frame-title]')?.getAttribute('data-frame-title')
    return (id && bodies.current.get(id)) || null
  }
  const targetInFrame = (t: EventTarget | null): Element | null => {
    if (!(t instanceof Element)) return null
    if (!t.closest('[data-frame-body]')) return null
    // pick the svg root rather than its internals
    const svg = t.closest('svg')
    return svg && svg.closest('[data-frame-body]') ? svg : t
  }
  /** What a click on a point of the window selects: a frame by its label, else the layer there. */
  const elementAt = (x: number, y: number) => labelAt(x, y) ?? targetInFrame(document.elementsFromPoint(x, y).find((n) => n.closest('[data-frame-body]')) ?? null)
  /** The frame under a point of the window, and the point in that frame's own pixels. */
  const placeAt = (clientX: number, clientY: number) => {
    const r = container.current!.getBoundingClientRect()
    const wx = (clientX - r.left - view.x) / view.k
    const wy = (clientY - r.top - view.y) / view.k
    for (const f of frames) {
      const p = positions[f.id]
      const s = sizeOf(f)
      if (p && s && wx >= p.x && wx <= p.x + s.w && wy >= p.y && wy <= p.y + s.h) return { frame: f.id, x: Math.round(wx - p.x), y: Math.round(wy - p.y) }
    }
    return null
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    // controls floating over the canvas handle their own clicks
    if ((e.target as Element).closest('.zoom-hud, .host-pin')) return
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch') fingers.current.set(e.pointerId, pointIn(e))
    if (fingers.current.size > 1) drag.current = null
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (fingers.current.has(e.pointerId)) {
      const from = [...fingers.current.values()]
      fingers.current.set(e.pointerId, pointIn(e))
      const to = [...fingers.current.values()]
      if (to.length > 1) return setView((v) => pinched(v, [from[0], from[1]], [to[0], to[1]]))
    }
    const d = drag.current
    if (d) {
      const dx = e.clientX - d.x
      const dy = e.clientY - d.y
      if (d.moved || Math.hypot(dx, dy) > 4) {
        // step by step, because a finger may leave before the pinch's last view is drawn
        drag.current = { x: e.clientX, y: e.clientY, moved: true }
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
      }
      return
    }
    setHover(elementAt(e.clientX, e.clientY))
  }
  /** Forgets a finger that left. True when others stay: the last one pans on from where it is, and its release selects nothing. */
  const lifted = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId) || !fingers.current.size) return false
    const r = container.current!.getBoundingClientRect()
    const [last] = fingers.current.values()
    if (fingers.current.size === 1) drag.current = { x: last.x + r.left, y: last.y + r.top, moved: true }
    return true
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (lifted(e)) return
    if ((e.target as Element).closest('.zoom-hud, .host-pin')) return
    const d = drag.current
    drag.current = null
    if (d && !d.moved) {
      if (onPick) {
        const at = placeAt(e.clientX, e.clientY)
        if (at) onPick(at)
        return
      }
      onSelect(elementAt(e.clientX, e.clientY), view.k)
    }
  }

  const copy = (text: string, done: string) => {
    navigator.clipboard.writeText(text).then(() => say(done), () => say('Could not copy'))
    setMenu(null)
  }
  const reference = (id: string, el: Element) => {
    const f = frames.find((x) => x.id === id)
    return referenceTo(el, el.closest('[data-frame-body]')!, { link: linkFor!(id), name: [f?.page, f?.section, f?.group, f?.title].filter((part, i, all) => part && all.indexOf(part) === i).join(' / ') })
  }
  /** Keeps the menu whole and beside the panels when the pointer is near an edge. */
  const inWindow = (el: HTMLDivElement | null) => {
    if (!el || !menu || !container.current) return
    const a = areaOf(container.current)
    el.style.left = `${Math.max(0, Math.min(menu.x, a.x + a.w - el.offsetWidth))}px`
    el.style.top = `${Math.max(0, Math.min(menu.y, container.current.clientHeight - el.offsetHeight - 8))}px`
  }

  // Overlay rects, relative to the container.
  const cRect = container.current?.getBoundingClientRect()
  const rel = (el: Element | null) => {
    if (!el || !cRect || !el.isConnected) return null
    const r = el.getBoundingClientRect()
    return { x: r.left - cRect.left, y: r.top - cRect.top, w: r.width, h: r.height }
  }
  const selRect = rel(selected)
  const hovRect = hover && hover !== selected ? rel(hover) : null

  // Skip rendering frames that are far off screen (only possible when their size is known up front).
  const cw = container.current?.clientWidth ?? 1600
  const ch = container.current?.clientHeight ?? 1000
  const margin = 300
  const inView = (f: FrameDef) => {
    // measured alone does not count: a frame may change its size as long as it is drawn
    const s = f.width && f.height ? { w: f.width, h: f.height } : builtSizes?.[`${file}/${f.id}`] && sizeOf(f)
    if (!s) return true
    const p = positions[f.id]
    if (!p) return true
    const x0 = p.x * view.k + view.x
    const y0 = p.y * view.k + view.y
    return x0 < cw + margin && x0 + s.w * view.k > -margin && y0 < ch + margin && y0 + s.h * view.k > -margin
  }
  const selectedFrameId = selected?.closest('[data-frame-id]')?.getAttribute('data-frame-id')

  // Figma-style sections: one labelled area per source page
  const sections = useMemo(() => {
    const m = new Map<string, { x0: number; y0: number; x1: number; y1: number }>()
    for (const f of frames) {
      if (!f.page) continue
      const p = positions[f.id]
      const sz = sizeOf(f)
      if (!p || !sz) continue
      // frames in a Figma section: the page is the outer box, the section the inner one
      const key = f.section ? `${f.page} / ${f.section}` : f.page
      const b = m.get(key) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      m.set(key, { x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x + sz.w), y1: Math.max(b.y1, p.y + sz.h) })
    }
    // outer sections for the first level of nested pages ("Group / Page" -> "Group")
    const outer = new Map<string, { x0: number; y0: number; x1: number; y1: number }>()
    for (const [name, b] of m) {
      if (!name.includes(' / ')) continue
      const top = name.split(' / ')[0]
      const o = outer.get(top) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      outer.set(top, { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1) })
    }
    return [
      // an outer box drawn for a nested page ("Walker" around "Walker / Sign Up") links to that page: the same outer
      // name sits on every "Walker / …" page, and a canvas shows one page
      ...[...outer].map(([name, b]) => {
        const page = frames.find((f) => f.page?.startsWith(`${name} / `))?.page
        return { name, key: page ?? name, outer: true, ...b }
      }),
      ...[...m].map(([name, b]) => ({ name: name.includes(' / ') ? name.split(' / ').slice(1).join(' / ') : name, key: name, outer: false, ...b })),
    ]
  }, [frames, positions, sizeOf])
  // Frames are drawn at rest (FrameDef.live opts out): an animation that starts inside a frame jumps to its end
  // (entrances: messages, sheets) or, if it loops (spinners), stays on its first frame. The CSS stays declared, so
  // the inspector still reads the motion recipe.
  const settle = (e: React.AnimationEvent) => {
    const t = e.target as Element
    const body = t.closest('[data-frame-body]')
    if (!body || body.hasAttribute('data-live')) return
    for (const a of document.getAnimations()) {
      const fx = a.effect as KeyframeEffect | null
      if (fx?.target !== t || (a as CSSAnimation).animationName !== e.animationName) continue
      if (fx.getTiming().iterations === Infinity) {
        a.pause()
        a.currentTime = 0
      } else a.finish()
    }
  }

  return (
    <div
      ref={container}
      className={`canvas ${onPick ? 'is-picking' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => lifted(e) || (drag.current = null)}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(e) => {
        const t = e.target as Element
        const id = t.closest('[data-frame-title]')?.getAttribute('data-frame-title') ?? t.closest('[data-frame-cover]')?.getAttribute('data-frame-cover') ?? t.closest('[data-frame-id]')?.getAttribute('data-frame-id')
        const r = container.current!.getBoundingClientRect()
        if (id && linkFor) {
          e.preventDefault()
          // the menu is about the selected layer when the pointer is on it, else about what is under the pointer
          const at = elementAt(e.clientX, e.clientY) ?? bodies.current.get(id)
          const el = selected?.isConnected && !selected.hasAttribute('data-frame-body') && selected.contains(at ?? null) ? selected : at
          if (el && el !== selected && !onPick) onSelect(el, view.k)
          return setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, id, el })
        }
        // a section's label or its empty area (sections take no pointer events: hit-test their boxes; inner first)
        const wx = (e.clientX - r.left - view.x) / view.k
        const wy = (e.clientY - r.top - view.y) / view.k
        const hit = (outer: boolean) =>
          sections.find((s) => {
            if (s.outer !== outer) return false
            const pad = s.outer ? SEC_PAD * 2.5 : SEC_PAD
            const head = s.outer ? SEC_HEAD * 3 : SEC_HEAD
            return wx >= s.x0 - pad && wx <= s.x1 + pad && wy >= s.y0 - pad - TITLE_H - head && wy <= s.y1 + pad
          })
        const section = (hit(false) ?? hit(true))?.key
        if (section && sectionLinkFor) {
          e.preventDefault()
          setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, id: '', section })
        }
      }}
      style={{ backgroundSize: `${24 * view.k}px ${24 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    >
      <div ref={worldRef} className="world" onAnimationStart={settle} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, willChange: moving ? 'transform' : 'auto', ['--k' as string]: view.k }}>
        {sections.map((sec, i) => {
          const pad = sec.outer ? SEC_PAD * 2.5 : SEC_PAD
          const head = sec.outer ? SEC_HEAD * 3 : SEC_HEAD
          return (
          <div key={`${sec.name}-${i}`} className={`section ${sec.outer ? 'is-outer' : ''}`} data-section-key={sec.key} style={{ left: sec.x0 - pad, top: sec.y0 - pad - TITLE_H - head, width: sec.x1 - sec.x0 + pad * 2, height: sec.y1 - sec.y0 + pad * 2 + TITLE_H + head }}>
            <span
              className="section-label"
              style={(() => {
                // labels keep a readable on-screen size, but never grow past a few times their world size
                const f = Math.min(1 / view.k, sec.outer ? 6 : 3)
                const base = sec.outer ? 18 : 13
                return { fontSize: base * f, padding: `${6 * f}px ${10 * f}px`, borderRadius: 6 * f, left: 16 * f, top: 16 * f, display: !sec.outer && view.k < 0.12 ? 'none' : undefined }
              })()}
            >
              {sec.name}
            </span>
          </div>
          )
        })}
        {frames.map((f) => {
          const p = positions[f.id]
          return (
            <div key={f.id} className="frame" style={{ left: p?.x ?? 0, top: p?.y ?? 0, visibility: p ? 'visible' : 'hidden' }}>
              <div className={`frame-title ${selected && selected === bodies.current.get(f.id) ? 'is-selected' : ''} ${hover && hover === bodies.current.get(f.id) ? 'is-hover' : ''}`} data-frame-title={f.id} style={{ height: TITLE_H, top: -TITLE_H }}>
                {f.group && !f.section && <span className="frame-group">{f.group} /</span>} {f.title}
              </div>
              {inView(f) || f.id === selectedFrameId ? (
                <div
                  className={`frame-body ${f.bare ? 'is-bare' : ''}`}
                  data-frame-body
                  data-frame-id={f.id}
                  data-live={f.live || undefined}
                  ref={(el) => {
                    if (!el) return void bodies.current.delete(f.id)
                    bodies.current.set(f.id, el)
                    observe(el)
                  }}
                >
                  <FrameBoundary source={f.render}>
                    <Draw render={f.render} />
                  </FrameBoundary>
                </div>
              ) : (
                <div className={`frame-body ${f.bare ? 'is-bare' : ''}`} style={{ width: sizeOf(f)?.w, height: sizeOf(f)?.h }} />
              )}
              {/* frames are static on the canvas (FrameDef.live): the cover takes the pointer, inspection finds the
                  layers under it by position */}
              {!f.live && <div className="frame-cover" data-frame-cover={f.id} />}
              {pulse?.[f.id] && <span key={pulse[f.id]} className="frame-pulse" aria-hidden />}
              {pins?.map((pin) => {
                if (pin.frame !== f.id) return null
                // a frame that became smaller keeps its pins on its edge
                const s = sizeOf(f)
                const at = (v: number | null, max = 0) => Math.max(0, Math.min(v ?? 0, max))
                return (
                  <button key={pin.id} className="host-pin" aria-current={pin.id === openPin || undefined} style={{ left: at(pin.x, s?.w), top: at(pin.y, s?.h), ...(pinColor && { '--pin': pinColor.fill, '--pin-ink': pinColor.ink }) } as CSSProperties} onClick={() => onPin?.(pin.id)} aria-label={`Comment ${pin.label}`}>
                    {pin.label}
                  </button>
                )
              })}
            </div>
          )
        })}
        {worldOverlay?.({ world: worldRef.current, k: view.k, positions })}
      </div>

      <div className="overlay">
        {hovRect && <div className="box hover" style={{ left: hovRect.x, top: hovRect.y, width: hovRect.w, height: hovRect.h }} />}
        {selRect && (
          <>
            <div className="box selected" style={{ left: selRect.x, top: selRect.y, width: selRect.w, height: selRect.h }} />
            <div className="dim" style={{ left: selRect.x + selRect.w / 2, top: selRect.y + selRect.h + 6 }}>
              {Math.round((selRect.w / view.k) * 100) / 100} × {Math.round((selRect.h / view.k) * 100) / 100}
            </div>
          </>
        )}
        {alt && selRect && hovRect && <Redlines a={selRect} b={hovRect} k={view.k} />}
      </div>

      {menu && (
        <>
          <div className="ctx-backdrop" onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }} />
          <div ref={inWindow} className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
            {menu.section && <div className="ctx-title">{sections.find((s) => s.key === menu.section)?.name ?? menu.section.split(' / ').pop()}</div>}
            {menu.el && (
              <>
                <div className="ctx-title">{menu.el.hasAttribute('data-frame-body') ? frames.find((f) => f.id === menu.id)?.title : nameOf(menu.el)}</div>
                <button role="menuitem" disabled={!textOf(menu.el)} onClick={() => copy(textOf(menu.el!), 'Text copied')}>
                  Copy text
                </button>
                <button role="menuitem" onClick={() => copy(reference(menu.id, menu.el!), 'Reference copied')}>
                  Copy reference
                </button>
              </>
            )}
            <button
              role="menuitem"
              onClick={() => {
                if (menu.section) copy(sectionLinkFor!(menu.section), 'Section link copied')
                else copy(linkFor!(menu.id), 'Link copied')
              }}
            >
              {menu.section ? 'Copy section link' : 'Copy link'}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                fetch(`${menu.section ? sectionLinkFor!(menu.section) : linkFor!(menu.id)}.md`)
                  .then((r) => {
                    if (!r.ok) throw new Error(String(r.status))
                    return r.text()
                  })
                  // built specs carry relative links: give them this site's host, so the pasted spec's links open
                  .then((t) => navigator.clipboard.writeText(absoluteLinks(t, location.origin)))
                  .then(() => say('Spec copied as markdown'), () => say('Could not copy'))
                setMenu(null)
              }}
            >
              Copy spec (markdown)
            </button>
            {!menu.section && figmaLinkFor?.(menu.id) && (
              <a role="menuitem" href={figmaLinkFor(menu.id)!} target="_blank" rel="noreferrer" onClick={() => setMenu(null)}>
                Open in Figma
              </a>
            )}
          </div>
        </>
      )}
      {notice && <div className="canvas-notice" role="status">{notice}</div>}
      <div className="zoom-hud">
        <button onClick={() => zoomAt((container.current?.clientWidth ?? 0) / 2, (container.current?.clientHeight ?? 0) / 2, 1 / 1.25)}>−</button>
        <span>{Math.round(view.k * 100)}%</span>
        <button onClick={() => zoomAt((container.current?.clientWidth ?? 0) / 2, (container.current?.clientHeight ?? 0) / 2, 1.25)}>+</button>
        <button
          onClick={() => {
            const b = bounds()
            if (b) fitRect(b, 1)
          }}
        >
          Fit
        </button>
      </div>
      {frames.length === 0 && <div className="empty">This file has no frames yet. Ask the AI to add a screen under files/&lt;file&gt;/.</div>}
    </div>
  )
})

type R = { x: number; y: number; w: number; h: number }
/** Figma-style distances (hold Alt): selected vs hovered. */
function Redlines({ a, b, k }: { a: R; b: R; k: number }) {
  const lines: { x1: number; y1: number; x2: number; y2: number; label: string }[] = []
  const val = (px: number) => Math.round((px / k) * 100) / 100
  const cx = (r: R) => r.x + r.w / 2
  const cy = (r: R) => r.y + r.h / 2
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const [outer, inner] = b.w * b.h > a.w * a.h ? [b, a] : [a, b]
  const contains = inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h
  if (contains) {
    lines.push({ x1: outer.x, y1: cy(inner), x2: inner.x, y2: cy(inner), label: String(val(inner.x - outer.x)) })
    lines.push({ x1: inner.x + inner.w, y1: cy(inner), x2: outer.x + outer.w, y2: cy(inner), label: String(val(outer.x + outer.w - inner.x - inner.w)) })
    lines.push({ x1: cx(inner), y1: outer.y, x2: cx(inner), y2: inner.y, label: String(val(inner.y - outer.y)) })
    lines.push({ x1: cx(inner), y1: inner.y + inner.h, x2: cx(inner), y2: outer.y + outer.h, label: String(val(outer.y + outer.h - inner.y - inner.h)) })
  } else {
    if (overlapY > 0) {
      const [l, r] = a.x < b.x ? [a, b] : [b, a]
      const y = Math.max(a.y, b.y) + overlapY / 2
      lines.push({ x1: l.x + l.w, y1: y, x2: r.x, y2: y, label: String(val(r.x - l.x - l.w)) })
    }
    if (overlapX > 0) {
      const [t, bt] = a.y < b.y ? [a, b] : [b, a]
      const x = Math.max(a.x, b.x) + overlapX / 2
      lines.push({ x1: x, y1: t.y + t.h, x2: x, y2: bt.y, label: String(val(bt.y - t.y - t.h)) })
    }
  }
  return (
    <svg className="redlines">
      {lines.map((l, i) => (
        <g key={i}>
          <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
          <foreignObject x={(l.x1 + l.x2) / 2 - 20} y={(l.y1 + l.y2) / 2 - 10} width={40} height={20}>
            <div className="redline-label">{l.label}</div>
          </foreignObject>
        </g>
      ))}
    </svg>
  )
}
