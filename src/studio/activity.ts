import { useEffect, useRef, useState } from 'react'

/** A frame an edit touched (sent by the dev server, vite.config.ts liveActivity()). */
export interface ActivityFrame {
  id: string
  /** Studio file id; unknown for a frame the server cannot place. */
  file?: string
  title: string
  page?: string
  section?: string
  group?: string
}

/** One edit in the design folder, as the dev server sends it ('studio:activity'). */
export interface ActivityEvent {
  at: number
  /** The edited file, relative to the workspace (design/screens/Home.tsx). */
  path: string
  kind: 'add' | 'change' | 'unlink' | 'tokens'
  frames: ActivityFrame[]
  /** kind 'tokens': the tokens whose values changed. */
  tokens?: string[]
  error?: string
}

/** A line of the changes list: edits of one file in a row, a few seconds apart, are one line. */
export interface ActivityEntry extends ActivityEvent {
  key: number
  edits: number
}

const MERGE_MS = 4000
const KEEP = 100
// kept per tab: a page Vite reloads carries on from its list and the time of the last event it saw
const LIST = 'studio:activity'
const SEEN = 'studio:activity:seen'
let keys = 0

const read = (key: string) => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as unknown
  } catch {
    return null // unreadable: start again
  }
}
const store = (key: string, value: unknown) => {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
  } catch {
    // full or blocked: not kept over a reload
  }
}
/** The changes list kept for this tab (dev server only). */
function restore(): ActivityEntry[] {
  const list = import.meta.hot ? read(LIST) : null
  const entries = Array.isArray(list) ? (list as ActivityEntry[]) : []
  keys = Math.max(keys, ...entries.map((e) => e.key))
  return entries
}

/**
 * The changes list, and `onEvent` for each edit as it comes. Only the dev server sends edits (import.meta.hot). Vite
 * reloads the page for some edits (a new asset, a tsconfig change), often before the edit's event comes: the page then
 * asks for the events after the last it saw, and they come as if live (Follow moves to the latest).
 */
export function useActivity(onEvent: (e: ActivityEvent) => void) {
  const [entries, setEntries] = useState<ActivityEntry[]>(restore)
  const handler = useRef(onEvent)
  handler.current = onEvent
  useEffect(() => {
    if (import.meta.hot) store(LIST, entries)
  }, [entries])
  useEffect(() => {
    const hot = import.meta.hot
    if (!hot) return
    const last = read(SEEN)
    let seen = typeof last === 'number' ? last : null
    const see = (at: number) => store(SEEN, (seen = Math.max(seen ?? 0, at)))
    const on = (e: ActivityEvent) => {
      if (seen !== null && e.at <= seen) return // shown already (asked again after a hot update of this page)
      see(e.at)
      handler.current(e)
      setEntries((list) => {
        const top = list[0]
        if (top && top.path === e.path && top.kind !== 'unlink' && e.at - top.at < MERGE_MS && !e.error && !top.error) {
          const frames = [...e.frames, ...top.frames.filter((f) => !e.frames.some((x) => x.id === f.id))]
          const tokens = e.tokens || top.tokens ? [...new Set([...(e.tokens ?? []), ...(top.tokens ?? [])])] : undefined
          return [{ ...e, frames, tokens, key: top.key, edits: top.edits + 1 }, ...list.slice(1)]
        }
        return [{ ...e, key: ++keys, edits: 1 }, ...list].slice(0, KEEP)
      })
    }
    const replay = ({ now, events }: { now: number; events: ActivityEvent[] }) => {
      events.forEach(on)
      see(now)
    }
    hot.on('studio:activity', on)
    hot.on('studio:activity:replay', replay)
    hot.send('studio:activity:since', { at: seen })
    return () => {
      hot.off('studio:activity', on)
      hot.off('studio:activity:replay', replay)
    }
  }, [])
  return { entries, clear: () => setEntries([]), live: !!import.meta.hot }
}

/** How a frame is named in lists outside the canvas: "Welcome · default". */
export function frameLabel(f: ActivityFrame) {
  const where = f.section ?? f.group ?? f.page?.split(' / ').pop()
  return where && where !== f.title ? `${where} · ${f.title}` : f.title
}
