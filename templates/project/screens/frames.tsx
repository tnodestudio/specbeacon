// Canvas frames of the app file (see project.ts): one entry per screen state. A frame needs an id (unique in the file),
// a title, the page it is drawn on (frames of a page sit in one labelled section), its width and the developer
// notes. Frames that draw one screen share a `screen`, and each says in `look` how it differs (AGENTS.md, Rules).
// `figmaNodeId` links a frame to its reference design when there is one.
import type { FrameDef } from '@studio/types'
import { Home, Welcome } from './Example'
import notes from './Example.md?raw'

export const appFrames: FrameDef[] = [
  { id: 'app-welcome', title: 'default', page: 'Onboarding', group: 'Welcome', screen: 'welcome', look: 'Phone', width: 390, notes, render: () => <Welcome /> },
  { id: 'app-welcome-small', title: 'small', page: 'Onboarding', group: 'Welcome', screen: 'welcome', look: 'Small phone', width: 320, notes, render: () => <Welcome width={320} /> },
  { id: 'app-home', title: 'default', page: 'Home', group: 'Home', width: 390, notes, render: () => <Home /> },
]
