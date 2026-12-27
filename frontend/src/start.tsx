import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './brand.css'
import App from './App'
import { queryClient } from '@/lib/query-client'
import { prefetchAtBoot, prefetchChunksWhenIdle } from '@/lib/prefetch'
import { railPathFor } from '@/lib/routes'
import { enablePersistedQueries } from '@/lib/persist/query-persist'
import { installErrorLog } from '@/lib/feedback/errors'

// Uncaught errors go into the feedback form's error log (technical info)
installErrorLog()

// The last session's responses for the opening screen, if the backend's data fingerprint still
// matches (restored entries revalidate in the background). Before the prefetch, so the prefetch
// shares its fingerprint request.
void enablePersistedQueries(queryClient)
// The frame's and the opening screen's chunks start now, in parallel with the render below
prefetchAtBoot()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Every other screen's chunk, once the first paint is done
prefetchChunksWhenIdle(railPathFor(window.location.pathname))
