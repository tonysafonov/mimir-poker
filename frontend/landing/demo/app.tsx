/** The demo app: the real App in a MemoryRouter, loaded by main.tsx once the language is set. */
import { Component, StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import App from '@/App';
import { startAnalytics } from '../analytics';
import { GO_MESSAGE, MISS_MESSAGE, ROUTE_MESSAGE, TOUR } from './messages';

const recordRoute = startAnalytics();
const START = new URLSearchParams(window.location.search).get('screen') ?? TOUR[0].path;

function DemoRouter({ children }: { children: ReactNode }) {
  return <MemoryRouter initialEntries={[START]}>{children}</MemoryRouter>;
}

/** Follows the landing's tour chips and reports every screen change back to it. */
function TourBridge() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== GO_MESSAGE) return;
      navigate(String(e.data.path));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [navigate]);

  useEffect(() => {
    recordRoute?.(pathname);
    if (window.parent !== window) window.parent.postMessage({ type: ROUTE_MESSAGE, path: pathname }, window.location.origin);
  }, [pathname]);

  return null;
}

const RU = document.documentElement.lang === 'ru';

/**
 * A screen that breaks on the recording (a view nobody recorded, answered with a 404) shows a
 * note and a way back instead of an empty frame. The real app has its backend and never lands here.
 */
class DemoBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    if (window.parent !== window) window.parent.postMessage({ type: MISS_MESSAGE, kind: 'missing', path: '' }, window.location.origin);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid h-svh place-items-center bg-background p-gutter text-center">
        <div className="flex max-w-md flex-col items-center gap-3">
          <p className="text-base font-medium text-foreground">
            {RU ? 'Этот экран не входит в запись демо.' : 'This screen isn’t part of the demo recording.'}
          </p>
          <p className="text-sm text-muted-foreground">
            {RU
              ? 'В приложении он считается по вашим раздачам. Здесь показаны только записанные экраны.'
              : 'In the app it is computed from your hands. The demo only has the recorded screens.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 h-control rounded-control border border-border px-3 text-sm font-medium text-foreground hover:bg-overlay-hover"
          >
            {RU ? 'Вернуться' : 'Go back'}
          </button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DemoBoundary>
      <App Router={DemoRouter}>
        <TourBridge />
      </App>
    </DemoBoundary>
  </StrictMode>,
);
