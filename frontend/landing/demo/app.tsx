/** The demo app: the real App in a MemoryRouter, loaded by main.tsx once the language is set. */
import { Component, StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Navigate, useLocation, useNavigate } from 'react-router-dom';
import App from '@/App';
import { startAnalytics } from '../analytics';
import { liveDemo } from './mode';
import { MISS_MESSAGE } from './messages';

const recordRoute = startAnalytics();
const START = new URLSearchParams(window.location.search).get('screen') ?? '/home';

function DemoRouter({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={[START]}>
      <RouteAnalytics />
      <RecordedScreen>{children}</RecordedScreen>
    </MemoryRouter>
  );
}

function RouteAnalytics() {
  const { pathname } = useLocation();
  useEffect(() => { recordRoute?.(pathname); }, [pathname]);
  return null;
}

const RU = document.documentElement.lang === 'ru';

// Never mount a live study, journal or grant dialog over the recorded API.
function RecordedScreen({ children }: { children: ReactNode }) {
  const { pathname, hash, key } = useLocation();
  const navigate = useNavigate();
  const study = pathname === '/focus' || pathname.startsWith('/training/');
  const connections = pathname === '/configuration' && hash === '#connections';
  if (liveDemo && (pathname.startsWith('/configuration') || pathname === '/databases' || pathname.startsWith('/design'))) {
    return <Navigate to="/review" replace />;
  }
  if ((!study || liveDemo) && !connections) return children;
  return (
    <main className="grid h-svh place-items-center bg-background p-gutter text-center">
      <section className="flex max-w-md flex-col items-center gap-3">
        <h1 className="text-lg font-semibold">{RU ? 'Доступно в приложении' : 'Available in the desktop app'}</h1>
        <p className="text-sm text-muted-foreground">
          {connections
            ? (RU ? 'Подключить ИИ к своей базе можно в настольном Mimir.' : 'Connect an AI assistant to your own database in the desktop app.')
            : (RU ? 'Для тренировки и сохранения ответов нужна локальная база. В демо можно разобрать сессию или открыть раздачу.' : 'Practice and saved answers need a local database. In the demo you can review a session or replay a hand.')}
        </p>
        <button type="button" className="rounded-control border border-border px-3 py-2 hover:bg-overlay-hover"
          onClick={() => key === 'default' ? navigate('/home', { replace: true }) : navigate(-1)}>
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
