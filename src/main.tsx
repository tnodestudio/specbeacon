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
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ConceptApp } from './concept/ConceptApp'

// /concept/... opens concept pages on their own (real pages); everything else is the studio
const concept = location.pathname.startsWith('/concept')
createRoot(document.getElementById('root')!).render(concept ? <ConceptApp /> : <App />)
