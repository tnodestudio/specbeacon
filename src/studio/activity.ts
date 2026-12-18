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
let keys = 0

/** The changes list, and `onEvent` for each edit as it comes. Only the dev server sends edits (import.meta.hot). */
export function useActivity(onEvent: (e: ActivityEvent) => void) {
  const [entries, setEntries] = useState<ActivityEntry[]>([])
  const handler = useRef(onEvent)
  handler.current = onEvent
  useEffect(() => {
    const hot = import.meta.hot
    if (!hot) return
    const on = (e: ActivityEvent) => {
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
    hot.on('studio:activity', on)
    return () => hot.off('studio:activity', on)
  }, [])
  return { entries, clear: () => setEntries([]), live: !!import.meta.hot }
}

/** How a frame is named in lists outside the canvas: "Welcome · default". */
export function frameLabel(f: ActivityFrame) {
  const where = f.section ?? f.group ?? f.page?.split(' / ').pop()
  return where && where !== f.title ? `${where} · ${f.title}` : f.title
}
