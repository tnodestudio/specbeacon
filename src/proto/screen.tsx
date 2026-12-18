// Runtime for code-first screens (projects/<p>/screens). A screen is one component; its props set its state, so
// the canvas renders it once per state and the prototype player renders the same component live.
// useScreen() gives navigation, toasts, modals, scenarios and session; on the canvas these are harmless no-ops.
import { createContext, useContext } from 'react'
import type { ModalSpec, ToastSpec } from './live/engine'

export interface ScreenApi {
  /** True inside the prototype player (false on the canvas). */
  live: boolean
  go(screen: string): void
  replace(screen: string): void
  back(): void
  toast(t: ToastSpec | string): void
  modal(m: ModalSpec | null): void
  /** Player scenario switch (first option when not set). */
  scenario(key: string): string
  /**
   * The moment of a decision the screen declared (`steps.decisions` in the live entry) has come: returns the label
   * chosen beside the phone and ticks it as tried. Call it in the handler of the tap that takes the decision.
   * On the canvas: the first choice's label is not known, so it returns ''.
   */
  decide(key: string): string
  /** Shared across the screens of one prototype run. */
  session: Record<string, unknown>
  /** Runs fn after ms unless the screen is left first. */
  after(ms: number, fn: () => void): void
  /**
   * Where a screen's own dialogs and sheets go: the prototype player's layer over the phone screen. Unset on the
   * canvas and on concept pages (there they cover the page).
   */
  overlayRoot?: HTMLElement | null
}

const canvas: ScreenApi = {
  live: false,
  go: () => {},
  replace: () => {},
  back: () => {},
  toast: () => {},
  modal: () => {},
  scenario: () => '',
  decide: () => '',
  session: {},
  after: () => {},
}

export const ScreenContext = createContext<ScreenApi>(canvas)
export const useScreen = () => useContext(ScreenContext)
