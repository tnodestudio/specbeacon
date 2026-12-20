import { forwardRef, useLayoutEffect, useMemo, useState } from 'react'
import { Canvas, type CanvasHandle } from '../studio/Canvas'
import type { FileDef, FlowDef, FrameDef } from '../types'
import { findHotspot, hotspotLabel } from './hotspots'
import { fullTitle } from '../studio/pages'

const GAP = 280

interface Arrow {
  key: string
  from: { x: number; y: number; w: number; h: number } | null
  sx: number
  sy: number
  tx: number
  ty: number
  back: boolean
  label: string
}

/** Lays a flow's screens out left to right and draws its links. */
export const FlowMap = forwardRef<CanvasHandle, { flow: FlowDef; file: FileDef; selected: Element | null; onSelect: (el: Element | null, k: number) => void; onAt?: (frame: string) => void }>(function FlowMap(
  { flow, file, selected, onSelect, onAt },
  ref,
) {
  const frames = useMemo<FrameDef[]>(() => {
    let x = 0
    const out: FrameDef[] = []
    flow.steps.forEach((st, i) => {
      const f = file.frames.find((fr) => fr.id === st.screen)
      if (!f) return
      out.push({ ...f, id: f.id, title: `${i + 1}. ${fullTitle(f)}`, group: undefined, section: undefined, page: flow.name, x, y: 0 })
      x += (f.width ?? 440) + GAP
    })
    return out
  }, [flow, file])

  return (
    <Canvas
      ref={ref}
      frames={frames}
      fileKey={`flow:${flow.id}`}
      selected={selected}
      onSelect={onSelect}
      onAt={onAt}
      worldOverlay={({ world, k, positions }) => <Arrows flow={flow} frames={frames} world={world} k={k} positions={positions} />}
    />
  )
})

function Arrows({ flow, frames, world, k, positions }: { flow: FlowDef; frames: FrameDef[]; world: HTMLDivElement | null; k: number; positions: Record<string, { x: number; y: number }> }) {
  const [arrows, setArrows] = useState<Arrow[]>([])
  useLayoutEffect(() => {
    if (!world) return
    const measure = () => {
      const wr = world.getBoundingClientRect()
      const out: Arrow[] = []
      for (const st of flow.steps) {
        const src = frames.find((f) => f.id === st.screen)
        const sp = positions[st.screen]
        if (!src || !sp) continue
        const body = world.querySelector(`[data-frame-id="${CSS.escape(st.screen)}"]`)
        ;(st.hotspots ?? []).forEach((h, i) => {
          const target = h.to === 'back' ? null : frames.find((f) => f.id === h.to)
          const tp = target ? positions[target.id] : null
          const el = body ? findHotspot(body, h) : null
          let from: Arrow['from'] = null
          let sx = sp.x + (src.width ?? 440)
          let sy = sp.y + 120 + i * 40
          if (el) {
            const r = el.getBoundingClientRect()
            from = { x: (r.left - wr.left) / k, y: (r.top - wr.top) / k, w: r.width / k, h: r.height / k }
            sx = from.x + from.w
            sy = from.y + from.h / 2
          }
          if (h.to === 'back') {
            out.push({ key: `${st.screen}-${i}`, from, sx, sy, tx: sx + 60, ty: sy, back: true, label: `${hotspotLabel(h)} → back` })
            return
          }
          if (!tp || !target) return
          const back = tp.x <= sp.x
          out.push({ key: `${st.screen}-${i}`, from, sx, sy, tx: back ? tp.x + (target.width ?? 440) / 2 : tp.x, ty: back ? tp.y + (target.height ?? 900) + 8 : tp.y + 60, back, label: hotspotLabel(h) })
        })
      }
      setArrows(out)
    }
    const id = requestAnimationFrame(measure)
    const ro = new ResizeObserver(() => requestAnimationFrame(measure))
    ro.observe(world)
    return () => {
      cancelAnimationFrame(id)
      ro.disconnect()
    }
  }, [world, flow, frames, k, positions])

  const sw = Math.max(1.5, 2 / k)
  return (
    <svg className="flow-arrows" style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none' }}>
      <defs>
        <marker id="flow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="var(--accent)" />
        </marker>
      </defs>
      {arrows.map((a) => {
        const d = a.back
          ? `M${a.sx} ${a.sy} C ${a.sx + 160} ${a.sy}, ${a.tx} ${a.ty + 320}, ${a.tx} ${a.ty}`
          : `M${a.sx} ${a.sy} C ${a.sx + (a.tx - a.sx) / 2} ${a.sy}, ${a.sx + (a.tx - a.sx) / 2} ${a.ty}, ${a.tx} ${a.ty}`
        return (
          <g key={a.key}>
            {a.from && <rect x={a.from.x} y={a.from.y} width={a.from.w} height={a.from.h} rx={4} fill="color-mix(in oklab, var(--accent) 14%, transparent)" stroke="var(--accent)" strokeWidth={sw} />}
            <path d={d} fill="none" stroke="var(--accent)" strokeWidth={sw} markerEnd="url(#flow-head)" strokeDasharray={a.back ? `${6 / k} ${4 / k}` : undefined} />
            <circle cx={a.sx} cy={a.sy} r={4 / k + 1} fill="var(--accent)" />
          </g>
        )
      })}
    </svg>
  )
}
