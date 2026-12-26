import '@fontsource-variable/reddit-sans'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/roboto/400.css'
import '@fontsource/roboto/500.css'
import '@fontsource/roboto/700.css'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
import '@project/generated/tokens.css'
import './studio.css'
import './studio/in-design.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ConceptApp } from './concept/ConceptApp'

// /together/ draws some frames and nothing else (studio/together.ts); /concept/... opens concept pages on their own (real pages); everything else is the studio
const root = createRoot(document.getElementById('root')!)
if (location.pathname.replace(/\/+$/, '') === '/together') import('./studio/TogetherPage').then(({ TogetherPage }) => root.render(<TogetherPage />))
else root.render(location.pathname.startsWith('/concept') ? <ConceptApp /> : <App />)
