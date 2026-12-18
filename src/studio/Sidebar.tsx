import React, { useMemo, useState } from 'react'
import type { FileDef, ProjectDef } from '../types'
import { groupInPage, pageOf } from './pages'
import { absoluteLinks } from './sections'
import { IconChevron, IconComponents, IconFrame, IconMail, IconMonitor, IconPhone, IconSearch } from './Icons'

interface Props {
  project: ProjectDef
  file: FileDef
  onFile: (id: string) => void
  /** Pages of the current file; each is its own canvas. */
  pages: string[]
  page: string
  onPage: (page: string) => void
  onFrame: (id: string) => void
  /** Shareable links (right click a file or a page > Copy link). */
  fileLinkFor?: (fileId: string) => string
  pageLinkFor?: (page: string) => string
  /** Link to a section or group of the tree ("Page / Group / Sub-group"). */
  sectionLinkFor?: (key: string) => string
  /** Replaces the search + layer tree (prototype mode shows flows here). */
  children?: React.ReactNode
}

/** The page's icon: the project's (studio.json "icon"), else the studio's (vite.config.ts studioIcon). */
const brandIcon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href

const fileIcon = (f: FileDef) => (f.kind === 'master' ? <IconComponents /> : /mail|notif/i.test(f.id) ? <IconMail /> : f.platform === 'mobile' ? <IconPhone /> : <IconMonitor />)

/** "job details · status: created" -> ["job details", "status: created"] */
const split = (title: string) => {
  const i = title.indexOf(' · ')
  return i < 0 ? [title, ''] : [title.slice(0, i), title.slice(i + 3)]
}

export function Sidebar({ project, file, pages, page, onPage, onFile, onFrame, fileLinkFor, pageLinkFor, sectionLinkFor, children }: Props) {
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; title: string; link: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const say = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 1600)
  }
  const openMenu = (e: React.MouseEvent, title: string, link?: string) => {
    if (!link) return
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, title, link })
  }
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const q = query.trim().toLowerCase()

  // nested groups (split on " / ") -> templates -> states
  interface Node {
    name: string
    path: string
    children: Map<string, Node>
    templates: Map<string, { id: string; state: string }[]>
  }
  const tree = useMemo(() => {
    const root: Node = { name: '', path: '', children: new Map(), templates: new Map() }
    // the tree lists the current page; a search looks across every page of the file
    for (const f of file.frames) {
      if (f.linkedFrom) continue
      if (q ? !`${f.page} ${f.group} ${f.title}`.toLowerCase().includes(q) : pageOf(f) !== page) continue
      let node = root
      const group = q ? [pageOf(f), groupInPage(f)].filter(Boolean).join(' / ') : groupInPage(f)
      for (const part of group ? group.split(' / ') : []) {
        const path = node.path ? `${node.path} / ${part}` : part
        if (!node.children.has(part)) node.children.set(part, { name: part, path, children: new Map(), templates: new Map() })
        node = node.children.get(part)!
      }
      const [name, state] = split(f.title)
      node.templates.set(name, [...(node.templates.get(name) ?? []), { id: f.id, state }])
    }
    return root
  }, [file, q, page])

  const renderNode = (node: Node, depth: number): React.ReactNode => {
    const open = q ? true : !closed[node.path]
    const pad = 4 + depth * 14
    return (
      <div key={node.path} className={`tree-group ${depth === 0 ? 'is-top' : ''}`} role="treeitem" aria-expanded={open}>
        <button
          className="tree-head"
          style={{ paddingLeft: pad }}
          onClick={() => setClosed((c) => ({ ...c, [node.path]: open }))}
          // a search's tree starts at the page; frames without a page have no section link
          onContextMenu={(e) => openMenu(e, node.name, page === 'Frames' && !q ? undefined : sectionLinkFor?.(q ? node.path : `${page} / ${node.path}`))}
        >
          <IconChevron open={open} />
          <span>{node.name}</span>
        </button>
        {open && (
          <>
            {[...node.children.values()].map((c) => renderNode(c, depth + 1))}
            {renderTemplates(node, pad)}
          </>
        )}
      </div>
    )
  }

  const renderTemplates = (node: Node, pad: number) =>
            [...node.templates].map(([name, states]) =>
              states.length === 1 && !states[0].state ? (
                <button key={name} className="tree-item" style={{ paddingLeft: pad + 18 }} onClick={() => onFrame(states[0].id)}>
                  <IconFrame />
                  <span>{name}</span>
                </button>
              ) : (
                <div key={name} className="tree-template">
                  <button className="tree-item" style={{ paddingLeft: pad + 18 }} onClick={() => onFrame(states[0].id)}>
                    <IconFrame />
                    <span>{name}</span>
                    <span className="count">{states.length}</span>
                  </button>
                  {states.map((st) => (
                    <button key={st.id} className="tree-item tree-state" style={{ paddingLeft: pad + 42 }} onClick={() => onFrame(st.id)} title={st.state}>
                      <span>{st.state || 'default'}</span>
                    </button>
                  ))}
                </div>
              ),
            )

  return (
    <aside className="panel sidebar" aria-label="Files and pages">
      <header className="brand">
        <img className="brand-mark" src={brandIcon} alt="" />
        <div>
          <div className="brand-name">{project.name}</div>
          {project.domain && <div className="brand-domain">{project.domain}</div>}
        </div>
      </header>

      <nav className="files" aria-label="Files">
        <div className="label">Files</div>
        {project.files.map((f, i) => {
          const firstOfParent = f.parent && project.files.findIndex((x) => x.parent === f.parent) === i
          return (
            <div key={f.id} style={{ display: 'contents' }}>
              {firstOfParent && (
                <div className="file file-parent" aria-hidden>
                  <span className="file-icon">{fileIcon(f)}</span>
                  <span className="file-name">{f.parent}</span>
                </div>
              )}
              <button className={`file ${f.parent ? 'is-child' : ''} ${f.id === file.id ? 'is-active' : ''}`} onClick={() => onFile(f.id)} onContextMenu={(e) => openMenu(e, f.parent ? `${f.parent} / ${f.name}` : f.name, fileLinkFor?.(f.id))} aria-current={f.id === file.id ? 'page' : undefined}>
                <span className="file-icon">{f.parent ? <span className="file-branch" /> : fileIcon(f)}</span>
                <span className="file-name">{f.name}</span>
                <span className="count">{f.frames.length || (f.load ? '–' : 0)}</span>
              </button>
            </div>
          )
        })}
      </nav>

      {/* pages in both modes: the Prototype tab lists what belongs to the selected page */}
      {pages.length > 1 && (
        <nav className="pages" aria-label="Pages">
          <div className="label">Pages</div>
          <div className="pages-list">
            {pages.map((p) => (
              <button key={p} className={`page ${p === page ? 'is-active' : ''}`} onClick={() => onPage(p)} onContextMenu={(e) => openMenu(e, p, pageLinkFor?.(p))} aria-current={p === page ? 'page' : undefined} title={p}>
                <span className="file-name">{p}</span>
                <span className="count">{file.frames.filter((f) => !f.linkedFrom && pageOf(f) === p).length}</span>
              </button>
            ))}
          </div>
        </nav>
      )}

      {children ?? (
        <>
      <div className="search">
            <IconSearch />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={file.kind === 'master' ? 'Search components' : 'Search screens'} aria-label="Search" />
          </div>
    
          <div className="tree" role="tree">
            {[...tree.children.values()].map((n) => renderNode(n, 0))}
            {renderTemplates(tree, -14)}
            {!tree.children.size && !tree.templates.size && <p className="tree-empty">{q ? `Nothing matches “${query}”.` : file.load ? 'Loading…' : 'No frames yet.'}</p>}
          </div>
        </>
      )}
      {menu && (
        <>
          <div className="ctx-backdrop" style={{ position: 'fixed' }} onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }} />
          <div className="ctx-menu" role="menu" style={{ position: 'fixed', left: menu.x, top: menu.y }}>
            <div className="ctx-title">{menu.title}</div>
            <button
              role="menuitem"
              onClick={() => {
                navigator.clipboard.writeText(menu.link).then(() => say('Link copied'), () => say('Could not copy'))
                setMenu(null)
              }}
            >
              Copy link
            </button>
            <button
              role="menuitem"
              onClick={() => {
                fetch(`${menu.link}.md`)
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
          </div>
        </>
      )}
      {notice && <div className="canvas-notice" role="status" style={{ position: 'fixed', left: 150, bottom: 40, transform: 'none' }}>{notice}</div>}
    </aside>
  )
}
