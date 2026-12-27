import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import project from '@project/project'
import tokenRecords from '@project/generated/tokens.index.json'
import studioSettings from '@project/studio.json'
import { Canvas, type CanvasHandle } from './studio/Canvas'
import { Inspector } from './studio/Inspector'
import { Sidebar } from './studio/Sidebar'
import { ActivityPanel } from './studio/ActivityPanel'
import { useActivity, type ActivityFrame } from './studio/activity'
import { pageOf } from './studio/pages'
import { useHostPins } from './studio/pins'
import { inSection, sectionPath } from './studio/sections'
import { buildTokenIndex, type TokenIndex, type TokenRecord } from './inspect/tokens'
import { formatsFor, inspectElement, type Format } from './inspect/spec'
import type { FileDef, FlowDef, FrameDef, Hotspot } from './types'
import { FlowMap } from './proto/FlowMap'
import { FlowPanel } from './proto/FlowPanel'
import { findHotspot, hotspotLabel } from './proto/hotspots'
import { Player } from './proto/Player'
import { LivePlayer } from './proto/live/LivePlayer'

type Mode = 'design' | 'prototype'

/** In the page of a service that hosts the design, which may have a panel of its own beside it. */
const framed = window.parent !== window

/** The flow a #prototype/<flowId> link names; `fileId` (the path's file) decides when two files have a flow with that id. */
function flowFromHash(fileId?: string): FlowDef | undefined {
  const id = location.hash.match(/^#prototype\/(.+)$/)?.[1]
  const named = (project.flows ?? []).filter((f) => (f.id === id || encodeURIComponent(f.id) === id) && project.files.some((x) => x.id === f.file))
  return named.find((f) => f.file === fileId) ?? named[0]
}

export function App() {
  // /f/<fileId>/<frameId> (a copied frame link) opens that frame; /s/<fileId>/<section path> a section
  const linked = useRef(location.pathname.match(/^\/f\/([^/]+)\/([^/]+?)\/?$/)?.slice(1).map(decodeURIComponent) as [string, string] | undefined)
  // /s/<fileId> opens a file; /s/<fileId>/<path> a page or section of it
  const linkedSection = useRef(location.pathname.match(/^\/s\/([^/]+)(?:\/(.+?))?\/?$/)?.slice(1).map((x) => x ?? '') as [string, string] | undefined)
  // #prototype/<flowId> opens that flow: its file and page win over the path's, which can be of a file opened before
  const linkedFlow = useRef(flowFromHash(linked.current?.[0] ?? linkedSection.current?.[0]))
  const [fileId, setFileId] = useState(() => {
    if (linkedFlow.current) return linkedFlow.current.file
    const want = linked.current?.[0] ?? (linkedSection.current && decodeURIComponent(linkedSection.current[0]))
    if (want && project.files.some((f) => f.id === want)) return want
    // without a link: the first file with screens, not the master's colours and type
    return (project.files.find((f) => f.kind !== 'master' && (f.frames.length || f.load)) ?? project.files[0]).id
  })
  const [selected, setSelected] = useState<{ el: Element; scale: number } | null>(null)
  const [savedFormat, setFormat] = useState<Format>(() => localStorage.getItem('format') as Format)
  const canvas = useRef<CanvasHandle>(null)
  const [mode, setMode] = useState<Mode>(() => (location.hash.startsWith('#prototype') ? 'prototype' : 'design'))
  const [flowId, setFlowId] = useState<string | null>(() => linkedFlow.current?.id ?? null)
  const [playing, setPlaying] = useState<{ from?: string } | null>(null)
  // the panel that shows over the canvas in a narrow window, where both are folded (studio.css, "narrow windows")
  const [open, setOpen] = useState<'files' | 'inspect' | null>(null)
  // #play/<entry id> opens an interactive prototype directly (also the entries not listed on any page)
  const [liveId, setLiveId] = useState<string | null>(() => location.hash.match(/^#play\/(.+)$/)?.[1] ?? null)
  const liveEntry = project.live?.entries.find((e) => e.id === liveId) ?? null
  const baseFile = project.files.find((f) => f.id === fileId) ?? project.files[0]
  // Frames of lazy files, with the file entry they came from: an edit of the design replaces the entry (hot update keeps
  // this state), and the file loads again. Its frames stay on the canvas until the new ones are in.
  const [loaded, setLoaded] = useState<Record<string, { from: FileDef; frames: FrameDef[] }>>({})
  const [failed, setFailed] = useState<{ from: FileDef; message: string } | null>(null)
  useEffect(() => {
    if (!baseFile.load || loaded[baseFile.id]?.from === baseFile) return
    let off = false
    baseFile.load().then(
      (frames) => !off && setLoaded((l) => ({ ...l, [baseFile.id]: { from: baseFile, frames } })),
      (e) => {
        console.error(e)
        if (!off) setFailed({ from: baseFile, message: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => {
      off = true
    }
  }, [baseFile, loaded])
  const loadError = failed?.from === baseFile && loaded[baseFile.id]?.from !== baseFile ? failed.message : null
  const loading = !!baseFile.load && !loaded[baseFile.id] && !loadError
  const file = useMemo(() => ({ ...baseFile, frames: loaded[baseFile.id]?.frames ?? baseFile.frames }), [baseFile, loaded])

  // Hooks for scripts (compare, visual-diff) and the studio MCP server's screenshots.
  const [only, setOnly] = useState<string | null>(null)
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__studio = {
      frameIdForNode: (nodeId: string) => file.frames.find((f) => f.figmaNodeId === nodeId)?.id,
      renderOnly: (id: string | null) => setOnly(id),
      frames: () => file.frames.map((f) => ({ id: f.id, node: f.figmaNodeId, title: f.title, height: f.height, linkedFrom: f.linkedFrom })),
      /** Hotspots of this file's flows that find nothing in a frame, as `renderOnly` draws it (`specbeacon check`). */
      lostHotspots: (id: string) => {
        const body = document.querySelector(`[data-frame-body][data-frame-id="${CSS.escape(id)}"]`)
        const timed = (h: Hotspot) => h.after !== undefined && !h.text && !h.component && !h.selector
        return (project.flows ?? [])
          .filter((f) => f.file === file.id)
          .flatMap((f) => f.steps.filter((s) => s.screen === id).flatMap((s) => (s.hotspots ?? []).filter((h) => !timed(h) && !(body && findHotspot(body, h))).map((h) => ({ flow: f.id, hotspot: h.text ?? h.selector ?? h.component ?? hotspotLabel(h) }))))
      },
      /** Open an interactive prototype by id, or by part of its name (and group), wherever it is listed. */
      play: (name: string, group?: string) => {
        // by id, else by name (case-insensitive): exact, then starts with, then contains
        const all = (project.live?.entries ?? []).filter((x) => !group || x.group.includes(group))
        const q = name.toLowerCase()
        const e = project.live?.entries.find((x) => x.id === name) ?? all.find((x) => x.name.toLowerCase() === q) ?? all.find((x) => x.name.toLowerCase().startsWith(q)) ?? all.find((x) => x.name.toLowerCase().includes(q))
        if (e) setLiveId(e.id)
        return e?.id ?? null
      },
      entries: () => (project.live?.entries ?? []).map((e) => ({ id: e.id, name: e.name, group: e.group })),
      /** Show a flow of this file on the Prototype tab (switches to the page it is listed on). */
      openFlow: (id: string) => {
        const f = (project.flows ?? []).find((x) => x.id === id && x.file === file.id)
        if (!f) return false
        setPageByFile((m) => ({ ...m, [file.id]: flowPageRef.current(f) }))
        setMode('prototype')
        setFlowId(id)
        return true
      },
    }
  }, [file])

  // Each Figma page gets its own canvas: only the current page's frames are laid out and rendered.
  const pages = useMemo(() => [...new Set(file.frames.filter((f) => !f.linkedFrom).map(pageOf))], [file])
  const [pageByFile, setPageByFile] = useState<Record<string, string>>({})
  // The frame of a link is known before the first drawing, so its page is the first one drawn, and the canvas goes straight to it.
  const asked = !linkedFlow.current && linked.current?.[0] === file.id ? file.frames.find((f) => f.id === linked.current![1] && !f.linkedFrom) : undefined
  const page = asked ? pageOf(asked) : pageByFile[file.id] && pages.includes(pageByFile[file.id]) ? pageByFile[file.id] : pages[0]
  const pageFrames = useMemo(() => file.frames.filter((f) => !f.linkedFrom && pageOf(f) === page), [file, page])
  const [focusOnOpen, setFocusOnOpen] = useState<string | undefined>()
  const openPage = useCallback(
    (p: string, focus?: string) => {
      setPageByFile((m) => ({ ...m, [file.id]: p }))
      setFocusOnOpen(focus)
      setSelected(null)
    },
    [file.id],
  )
  const goToFrame = useCallback(
    (id: string) => {
      const f = file.frames.find((x) => x.id === id)
      if (f && pageOf(f) !== page) openPage(pageOf(f), id)
      else canvas.current?.focusFrame(id)
    },
    [file, page, openPage],
  )
  // finish opening a flow link: switch to the page the flow is listed on
  useEffect(() => {
    const f = linkedFlow.current
    if (!f || f.file !== file.id || !file.frames.length) return
    linkedFlow.current = linked.current = linkedSection.current = undefined
    openPage(flowPageRef.current(f))
  }, [file, openPage])
  // finish opening a frame link: switch to its page, zoom to it, select it once rendered
  useEffect(() => {
    const l = linked.current
    if (!l || l[0] !== file.id) return
    const f = file.frames.find((x) => x.id === l[1])
    if (!f) return
    linked.current = undefined
    openPage(pageOf(f), f.id)
    let tries = 0
    const tick = () => {
      if (canvas.current?.selectFrame(f.id) || ++tries > 60) return
      window.setTimeout(tick, 100)
    }
    window.setTimeout(tick, 300)
  }, [file, openPage])
  // finish opening a section link: switch to its page, zoom to the section once its frames are measured
  useEffect(() => {
    const l = linkedSection.current
    if (!l || decodeURIComponent(l[0]) !== file.id) return
    if (!l[1]) {
      linkedSection.current = undefined // the file itself: it opens on its first page
      return
    }
    const f = file.frames.find((x) => inSection(x, l[1]))
    if (!f) return
    linkedSection.current = undefined
    openPage(pageOf(f))
    let tries = 0
    const tick = () => {
      if (canvas.current?.focusSection(l[1]) || ++tries > 60) return
      window.setTimeout(tick, 100)
    }
    window.setTimeout(tick, 300)
  }, [file, openPage])
  const sectionLinkFor = useCallback((key: string) => `${location.origin}/s/${file.id}/${sectionPath(key)}`, [file.id])
  const fileLinkFor = useCallback((id: string) => `${location.origin}/s/${encodeURIComponent(id)}`, [])
  // frames without a page share one canvas ("Frames"): its link is the file's
  const pageLinkFor = useCallback((p: string) => (file.frames.some((f) => f.page === p) ? sectionLinkFor(p) : fileLinkFor(file.id)), [file, sectionLinkFor, fileLinkFor])
  // copy formats follow the open file's targets, else its main file's (project.parents), else the project's (studio.json)
  const formats = useMemo(() => {
    const main = file.parent ? project.parents?.[file.parent]?.targets : undefined
    return formatsFor(file.targets?.length ? file.targets : main?.length ? main : (studioSettings as { targets?: string[] }).targets)
  }, [file])
  const format = formats.some((f) => f.id === savedFormat) ? savedFormat : formats[0].id
  const linkFor = useCallback((frameId: string) => `${location.origin}/f/${file.id}/${encodeURIComponent(frameId)}`, [file.id])
  const figmaLinkFor = useCallback(
    (frameId: string) => {
      const f = file.frames.find((x) => x.id === frameId)
      const key = f?.figmaFileKey ?? file.figmaFileKey ?? project.figmaFileKey
      return f?.figmaNodeId && key ? `https://www.figma.com/design/${key}?node-id=${f.figmaNodeId.replace(':', '-')}` : null
    },
    [file],
  )
  const visibleFrames = useMemo(() => (only ? file.frames.filter((f) => f.id === only).map((f) => ({ ...f, x: 0, y: 0, width: undefined, height: undefined })) : pageFrames), [file, only, pageFrames])

  // The Prototype tab lists what belongs to the selected page: flows whose group is the page (else the page of their
  // first step) and the interactive prototypes whose `pages` include it.
  const pageLabel = (p?: string) => p?.split(' / ').pop() ?? ''
  const fileFlows = useMemo(() => (project.flows ?? []).filter((f) => f.file === file.id), [file.id])
  const flowPage = useCallback(
    (f: FlowDef) => pages.find((p) => pageLabel(p) === f.group) ?? pageOf(file.frames.find((x) => x.id === f.steps[0]?.screen) ?? { id: '', title: '', render: () => null }),
    [pages, file],
  )
  const flowPageRef = useRef(flowPage)
  flowPageRef.current = flowPage
  const flows = useMemo(() => fileFlows.filter((f) => flowPage(f) === page), [fileFlows, flowPage, page])
  const flow: FlowDef | null = flows.find((f) => f.id === flowId) ?? flows[0] ?? null
  const liveGroups = useMemo(() => {
    const m = new Map<string, NonNullable<typeof project.live>['entries']>()
    for (const e of project.live?.entries ?? []) if (e.pages?.[file.id]?.includes(pageLabel(page))) m.set(e.group, [...(m.get(e.group) ?? []), e])
    return m
  }, [file.id, page])
  useEffect(() => {
    history.replaceState(null, '', liveId ? `#play/${liveId}` : mode === 'prototype' ? `#prototype${flow ? `/${encodeURIComponent(flow.id)}` : ''}` : location.pathname)
  }, [mode, flow, liveId])

  const tokenIndex = useMemo<TokenIndex>(() => buildTokenIndex(tokenRecords as unknown as TokenRecord[]), [])

  const onSelect = useCallback((el: Element | null, scale: number) => setSelected(el ? { el, scale } : null), [])
  const spec = useMemo(
    () => {
      if (!selected || !selected.el.isConnected) return null
      // a whole frame (picked by its label or a link): inspect the design's root, not the studio artboard around it
      const el = selected.el.hasAttribute('data-frame-body') ? (selected.el.firstElementChild ?? selected.el) : selected.el
      return inspectElement(el, tokenIndex, { scale: selected.scale, platform: file.platform ?? 'web' })
    },
    [selected, tokenIndex, file.platform],
  )
  const frame = useMemo(() => {
    const id = selected?.el.closest('[data-frame-id]')?.getAttribute('data-frame-id')
    return file.frames.find((f) => f.id === id) ?? null
  }, [selected, file])

  // Activity (dev server): each edit rings the frames it touched; Follow moves the canvas to them, except while a layer
  // is selected (inspecting). Frames in another file, or not drawn yet, are shown once their file has them.
  const [follow, setFollow] = useState(() => localStorage.getItem('follow') === '1')
  const [pulse, setPulse] = useState<Record<string, number>>({})
  const pending = useRef<{ ids: string[]; open: boolean; opened?: boolean; tries: number } | null>(null)
  const showFrames = (list: ActivityFrame[]) => {
    const known = list.filter((f) => f.file && project.files.some((x) => x.id === f.file))
    const here = known.filter((f) => f.file === file.id)
    const target = here.length ? here : known.filter((f) => f.file === known[0]?.file)
    if (!target.length) return
    setSelected(null)
    setOpen(null)
    // another file, or the Prototype tab: the canvas opens again first
    const open = mode !== 'design' || target[0].file !== file.id
    pending.current = { ids: target.map((f) => f.id), open, tries: 0 }
    if (open) {
      setMode('design')
      setFlowId(null)
      setFileId(target[0].file!)
    } else showPending.current()
  }
  // runs again as the file loads, the page opens and the frames are laid out (a new frame is measured once drawn)
  const showPending = useRef(() => {})
  showPending.current = () => {
    const p = pending.current
    if (!p || mode !== 'design') return
    const found = p.ids.map((id) => file.frames.find((x) => x.id === id)).filter((f): f is FrameDef => !!f && !f.linkedFrom)
    if (!found.length) return // not in this file yet: it is loading, or the edit is not applied yet
    const target = pageOf(found[0])
    if (!p.opened && (p.open || target !== page)) {
      p.opened = true
      openPage(target, found[0].id)
    } else if (target === page && canvas.current?.focusFrames(found.filter((f) => pageOf(f) === target).map((f) => f.id))) {
      pending.current = null
      return
    }
    if (++p.tries > 30) pending.current = null
    else window.setTimeout(() => showPending.current(), 100)
  }
  useEffect(() => showPending.current(), [mode, file, page])
  const activity = useActivity((e) => {
    if (!e.frames.length) return
    const at = Date.now()
    setPulse((p) => ({ ...p, ...Object.fromEntries(e.frames.map((f) => [f.id, at])) }))
    window.setTimeout(() => setPulse((p) => Object.fromEntries(Object.entries(p).filter(([, t]) => t !== at))), 2600)
    if (follow && !selected && !liveEntry && !playing) showFrames(e.frames)
  })

  // Comments of the page around the studio (pins.ts).
  const host = useHostPins((id, frame) => showFrames([{ file: id, id: frame, title: '' }]))
  const pins = useMemo(() => host.pins.filter((p) => p.file === file.id), [host.pins, file.id])
  const onPin = useCallback((id: string) => host.send({ type: 'studio:pin', id }), [host.send])
  const onPick = useMemo(
    () =>
      host.picking
        ? (at: { frame: string; x: number; y: number } | null) => host.send(at ? { type: 'studio:place', file: file.id, ...at } : { type: 'studio:cancel' })
        : undefined,
    [host.picking, host.send, file.id],
  )

  const onAt = useCallback((id: string) => host.setAt(file.id, id), [host.setAt, file.id])
  useEffect(() => {
    if (frame) onAt(frame.id)
  }, [frame, onAt])

  const flowGroups = useMemo(() => {
    const m = new Map<string, FlowDef[]>()
    for (const f of flows) m.set(f.group ?? 'Flows', [...(m.get(f.group ?? 'Flows') ?? []), f])
    return m
  }, [flows])

  return (
    <div className={framed ? 'studio is-framed' : 'studio'} data-open={open ?? undefined}>
      <main>
        {loading && <div className="loading">Loading {file.name}</div>}
        {loadError && (
          <div className="loading is-failed" role="alert">
            Could not load {file.name}: {loadError}
          </div>
        )}
        {mode === 'design' || !flow ? (
          <Canvas ref={canvas} frames={visibleFrames} fileKey={`${file.id}::${only ? 'only' : page}`} focusOnOpen={asked?.id ?? focusOnOpen} linkFor={linkFor} sectionLinkFor={sectionLinkFor} figmaLinkFor={figmaLinkFor} selected={selected?.el ?? null} onSelect={onSelect} pulse={pulse} pins={pins} openPin={host.open} still={host.still} pinColor={host.color} onPin={onPin} onPick={onPick} onAt={onAt} />
        ) : (
          <FlowMap ref={canvas} flow={flow} file={file} selected={selected?.el ?? null} onSelect={onSelect} onAt={onAt} />
        )}
        {activity.live && (
          <ActivityPanel
            entries={activity.entries}
            follow={follow}
            onFollow={(on) => {
              setFollow(on)
              localStorage.setItem('follow', on ? '1' : '0')
            }}
            paused={follow && selected ? 'Follow waits while a layer is selected (Esc to deselect)' : undefined}
            onShow={showFrames}
            onClear={activity.clear}
            fileId={file.id}
            fileName={(id) => project.files.find((f) => f.id === id)?.name}
          />
        )}
        <div className="mode-switch" role="tablist" aria-label="View">
          {(['design', 'prototype'] as Mode[]).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              className={mode === m ? 'is-on' : ''}
              onClick={() => {
                setMode(m)
                setSelected(null)
              }}
            >
              {m === 'design' ? 'Design' : 'Prototype'}
            </button>
          ))}
        </div>
      </main>
      <button className="panel-toggle is-files" aria-expanded={open === 'files'} onClick={() => setOpen(open === 'files' ? null : 'files')}>
        Files
      </button>
      <button className={`panel-toggle is-inspect ${selected ? 'has-layer' : ''}`} aria-expanded={open === 'inspect'} onClick={() => setOpen(open === 'inspect' ? null : 'inspect')}>
        {mode === 'prototype' && !selected ? 'Flow' : 'Inspect'}
      </button>
      <Sidebar
        project={{ ...project, files: project.files.map((f) => ({ ...f, frames: loaded[f.id]?.frames ?? f.frames })) }}
        file={file}
        pages={pages}
        page={page}
        onPage={(p) => openPage(p)}
        onFile={(id) => {
          setFileId(id)
          setSelected(null)
          setFlowId(null)
        }}
        onFrame={(id) => {
          setOpen(null)
          goToFrame(id)
        }}
        fileLinkFor={fileLinkFor}
        pageLinkFor={pageLinkFor}
        sectionLinkFor={sectionLinkFor}
      >
        {mode === 'prototype' ? (
          <div className="tree flow-list">
            {[...liveGroups].map(([g, list]) => (
              <div key={g} className="tree-group is-top">
                <div className="tree-head" style={{ paddingLeft: 4 }}>
                  <span>Interactive · {g}</span>
                </div>
                {list.map((e) => (
                  <button key={e.id} className="tree-item flow-item" style={{ paddingLeft: 18 }} onClick={() => setLiveId(e.id)} title="Play the interactive prototype">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>
                      <path d="M5 3.5v9l7-4.5z" />
                    </svg>
                    <span>{e.name}</span>
                  </button>
                ))}
              </div>
            ))}
            {!flows.length && !liveGroups.size && <p className="tree-empty">Nothing to play on {pageLabel(page)} yet.</p>}
            {[...flowGroups].map(([g, list]) => (
              <div key={g} className="tree-group is-top">
                <div className="tree-head" style={{ paddingLeft: 4 }}>
                  <span>{g}</span>
                </div>
                {list.map((f) => (
                  <button key={f.id} className={`tree-item flow-item ${flow?.id === f.id ? 'is-active' : ''}`} style={{ paddingLeft: 18 }} onClick={() => { setFlowId(f.id); setOpen(null) }} onDoubleClick={() => setPlaying({})}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <circle cx="3.5" cy="8" r="1.8" />
                      <circle cx="12.5" cy="8" r="1.8" />
                      <path d="M5.3 8h5.4M9 6l1.7 2L9 10" />
                    </svg>
                    <span>{f.name}</span>
                    <span className="count">{f.steps.length}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : undefined}
      </Sidebar>
      {mode === 'prototype' && !selected ? (
        <FlowPanel flow={flow} file={file} others={fileFlows.map((f) => ({ flow: f, page: pageLabel(flowPage(f)) }))} onFlow={(f) => { openPage(flowPage(f)); setFlowId(f.id); setOpen(null) }} onPlay={(from) => setPlaying({ from })} onFocus={(id) => { setOpen(null); canvas.current?.focusFrame(id) }} />
      ) : (
        <Inspector
          spec={spec}
          frame={frame}
          format={format}
          formats={formats}
          onFormat={(f) => {
            setFormat(f)
            localStorage.setItem('format', f)
          }}
          figmaFileKey={project.figmaFileKey}
          frameFileKey={frame?.figmaFileKey ?? file.figmaFileKey ?? project.figmaFileKey}
          frameSelected={!!selected?.el.hasAttribute('data-frame-body')}
          frameLink={frame ? linkFor(frame.id) : undefined}
          isScreen={file.kind === 'platform'}
        />
      )}
      {liveEntry && <LivePlayer project={project} entry={liveEntry} onClose={() => setLiveId(null)} />}
      {playing && flow && <Player flow={flow} file={file} site={project.short ?? project.name} startAt={playing.from} onClose={() => setPlaying(null)} />}
    </div>
  )
}
