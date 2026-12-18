// Runs a code-first screen in the prototype player: provides useScreen() (navigation, toasts, modals, scenarios).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ScreenContext, type ScreenApi } from '../screen'
import type { LiveKit, ModalSpec, ToastSpec } from './engine'

interface Props {
  render: () => ReactNode
  kit: LiveKit
  session: Record<string, unknown>
  go: (id: string) => void
  replace: (id: string) => void
  back: () => void
  decide: (key: string) => string
  layer: HTMLElement | null
  /** Pass the layer here too when the screen's own dialogs and sheets should stay inside it (the phone). */
  overlayRoot?: HTMLElement | null
}

export function CodeScreen({ render, kit, session, go, replace, back, decide, layer, overlayRoot }: Props) {
  const [toast, setToast] = useState<ToastSpec | null>(null)
  const [modal, setModal] = useState<ModalSpec | null>(null)
  const timers = useRef<number[]>([])
  // one dismiss timer for the toast: a new toast restarts it (an older toast's timer must not hide the new one)
  const toastTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => (timers.current.forEach(clearTimeout), window.clearTimeout(toastTimer.current)), [])
  const api: ScreenApi = useMemo(() => {
    const after = (ms: number, fn: () => void) => void timers.current.push(window.setTimeout(fn, ms))
    return {
      live: true,
      go,
      replace,
      back,
      after,
      session,
      decide,
      scenario: (k) => (session.scenario as Record<string, string> | undefined)?.[k] ?? '',
      toast: (t) => {
        setToast(typeof t === 'string' ? { message: t } : t)
        window.clearTimeout(toastTimer.current)
        toastTimer.current = window.setTimeout(() => setToast(null), 3200)
      },
      modal: setModal,
      overlayRoot,
    }
  }, [go, replace, back, decide, session, overlayRoot])
  // modal buttons call back into the screen with its api (go, toast, after, modal...); the kit Modal's LiveApi
  // type is the legacy engine's, of which it uses modal() only
  const modalApi = api as never
  return (
    <ScreenContext.Provider value={api}>
      <div className="live-screen code-screen">{render()}</div>
      {layer &&
        createPortal(
          <>
            {toast && (
              <div className="live-toast" data-live-ui>
                <kit.Toast toast={toast} />
              </div>
            )}
            {modal && (
              <div className="live-modal" data-live-ui onClick={(e) => e.target === e.currentTarget && setModal(null)}>
                <kit.Modal modal={{ ...modal, onPrimary: modal.onPrimary && (() => modal.onPrimary!(modalApi)), onSecondary: modal.onSecondary && (() => modal.onSecondary!(modalApi)) }} api={modalApi} close={() => setModal(null)} />
              </div>
            )}
          </>,
          layer,
        )}
    </ScreenContext.Provider>
  )
}
