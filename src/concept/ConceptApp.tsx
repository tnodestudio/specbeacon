// Concept pages: /concept lists them, /concept/<id>[/<page>] opens one as a real page (no canvas, no scaling),
// phone width for mobile concepts. Pages are code-first components; useScreen() works here: go(page) switches
// page (with browser history), toasts and dialogs show over the page.
import { useEffect, useState } from 'react'
import project from '@project/project'
import type { ConceptDef } from '../types'
import { CodeScreen } from '../proto/live/CodeScreen'
import { FrameBoundary } from '../studio/FrameBoundary'
import './concept.css'

const parse = () => {
  const [, id, page] = location.pathname.match(/^\/concept\/?([^/]*)\/?([^/]*)/) ?? []
  return { id: decodeURIComponent(id ?? ''), page: decodeURIComponent(page ?? '') }
}

function List({ concepts }: { concepts: ConceptDef[] }) {
  return (
    <main className="concept-list">
      <h1>Concepts · {project.name}</h1>
      <p>Real pages built from the project's components and tokens. Open one, try it, and confirm it before design screens are generated.</p>
      <ul>
        {concepts.map((cn) => (
          <li key={cn.id}>
            <a href={`/concept/${cn.id}`}>{cn.title}</a>
            <span className={`concept-badge is-${cn.status}`}>{cn.status}</span>
            <span className="concept-meta">
              {cn.platform} · {Object.keys(cn.pages).length} page{Object.keys(cn.pages).length > 1 ? 's' : ''}
              {cn.screens && <> · screens: {cn.screens}</>}
            </span>
          </li>
        ))}
      </ul>
      <a href="/">Open the studio</a>
    </main>
  )
}

export function ConceptApp() {
  const concepts = project.concepts ?? []
  const [{ id, page }, setRoute] = useState(parse)
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  // shared by the concept's pages for this visit (e.g. a scanned waybill handed back to the form)
  const [session] = useState<Record<string, unknown>>(() => ({}))
  useEffect(() => {
    const onPop = () => setRoute(parse())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const concept = concepts.find((cn) => cn.id === id)
  if (!concept) return <List concepts={concepts} />
  const current = concept.pages[page] ? page : concept.start
  const go = (p: string) => {
    if (!concept.pages[p]) return
    history.pushState(null, '', `/concept/${concept.id}/${p}`)
    setRoute({ id: concept.id, page: p })
    window.scrollTo(0, 0)
  }
  const mobile = concept.platform === 'mobile'
  const w = width ?? (mobile ? 440 : null)
  document.title = `${concept.title} · concept`
  return (
    <div className="concept">
      <header className="concept-bar">
        <a href="/concept" className="concept-back">
          Concepts
        </a>
        <b>{concept.title}</b>
        <span className={`concept-badge is-${concept.status}`}>{concept.status}</span>
        <nav>
          {Object.entries(concept.pages).map(([pid, p]) => (
            <button key={pid} className={pid === current ? 'is-on' : ''} onClick={() => go(pid)}>
              {p.title}
            </button>
          ))}
        </nav>
        <span className="concept-widths">
          {[
            ['Phone', 390],
            ['Large phone', 440],
            ['Desktop', 0],
          ].map(([l, px]) => (
            <button key={l} className={(w ?? 0) === px ? 'is-on' : ''} onClick={() => setWidth(px as number)}>
              {l}
            </button>
          ))}
        </span>
        <a href="/" className="concept-studio">
          Studio
        </a>
      </header>
      <div className="concept-stage">
        <div className="concept-page" style={{ width: w || '100%' }}>
          <FrameBoundary key={`${concept.id}/${current}`} source={concept.pages[current].render}>
            <CodeScreen
              render={concept.pages[current].render}
              kit={project.live!.kit}
              session={session}
              go={go}
              replace={go}
              back={() => history.back()}
              // concept pages have no decision panel: nothing is chosen
              decide={() => ''}
              layer={layer}
            />
          </FrameBoundary>
          <div ref={setLayer} className="concept-layer" />
        </div>
      </div>
    </div>
  )
}
