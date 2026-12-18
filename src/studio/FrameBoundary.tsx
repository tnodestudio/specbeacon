import { Component, type ReactNode } from 'react'

interface Props {
  /** The design code drawn inside (e.g. FrameDef.render). A new one, after an edit, clears the error. */
  source: unknown
  children: ReactNode
}

/** Draws a design inside FrameBoundary: an error thrown by the render function itself is caught too. */
export const Draw = ({ render }: { render: () => ReactNode }) => render()

/**
 * Keeps an error in one design (a frame, a prototype screen, a concept page) out of the rest of the studio: it shows
 * the message in the design's place until the code changes. The MCP server's screenshots read data-frame-error.
 */
export class FrameBoundary extends Component<Props, { message: string | null }> {
  state = { message: null as string | null }

  static getDerivedStateFromError(e: unknown) {
    return { message: e instanceof Error ? e.message : String(e) }
  }

  // still an uncaught error for the scripts that listen to the page's errors (scripts/live-smoke, frame-shots)
  componentDidCatch(e: unknown) {
    reportError(e)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.message !== null && prev.source !== this.props.source) this.setState({ message: null })
  }

  render() {
    if (this.state.message === null) return this.props.children
    return (
      <div className="frame-error" role="alert" data-frame-error={this.state.message}>
        <b>This design could not be drawn</b>
        <code>{this.state.message}</code>
        <span>It is drawn again when its code changes.</span>
      </div>
    )
  }
}
