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
  return (
    <MemoryRouter initialEntries={[START]}>
      <TourBridge />
      <RecordedScreen>{children}</RecordedScreen>
    </MemoryRouter>
  );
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

// Never mount a live study, journal or grant dialog over the recorded API.
// Keep the bridge outside this guard so all four tour tabs still work.
function RecordedScreen({ children }: { children: ReactNode }) {
  const { pathname, hash, key } = useLocation();
  const navigate = useNavigate();
  const study = pathname === '/focus' || pathname.startsWith('/training/');
  const connections = pathname === '/configuration' && hash === '#connections';
  if (!study && !connections) return children;
  return (
    <main className="grid h-svh place-items-center bg-background p-gutter text-center">
      <section className="flex max-w-md flex-col items-center gap-3">
        <h1 className="text-lg font-semibold">{RU ? 'Доступно в приложении' : 'Available in the desktop app'}</h1>
        <p className="text-sm text-muted-foreground">
          {RU
            ? 'В демо можно изучить записанные раздачи. В приложении откройте «Фокус» в пустой базе и выберите «Разобрать учебный пример».'
            : 'This tour uses recorded hands. In the app, open Focus in an empty workspace and select Study a fictional example.'}
        </p>
        <button type="button" className="rounded-control border border-border px-3 py-2 hover:bg-overlay-hover"
          onClick={() => key === 'default' ? navigate(TOUR[0].path, { replace: true }) : navigate(-1)}>
          {RU ? 'Вернуться в демо' : 'Return to the demo'}
        </button>
      </section>
    </main>
  );
}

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
      <App Router={DemoRouter} />
    </DemoBoundary>
  </StrictMode>,
);
