import { lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';
import { LEGACY_PATHS } from '@/lib/routes';
import { ImportProvider } from '@/contexts/ImportContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import ImportOverlay from '@/components/ImportOverlay';
import DragDropOverlay from '@/components/DragDropOverlay';
import WelcomeGate from '@/components/WelcomeGate';
import { HomeRedirect, LegacyRedirect } from '@/components/shell/Redirects';
import { Toaster } from '@/components/ui/sonner';
import { RouteFallback } from '@/components/shell/RouteFallback';
import { ShellFallback } from '@/components/shell/ShellFallback';
import {
  FOCUS_HIDDEN, FOCUS_PATH, HIDDEN_MODERN_PATHS, MODERN_HOME, MODERN_SHELL, MODERN_TABS, MODERN_TAB_SCREENS, OLD_SCREEN_REDIRECTS, SCREENS, SCREEN_IDS, SPOT_REVIEW_PATH, SPOT_REVIEW_SCREEN,
  type ModernTabId, type ScreenId, type ScreenLoader,
} from '@/lib/screens';

// Every screen is its own chunk (08/F11): the first paint parses the frame and one screen, not the
// whole app. Chunks load from local disk (app://ohm), so the fallback only flashes on first visit.
const SCREEN_COMPONENTS = Object.fromEntries(
  SCREEN_IDS.map((id) => [id, lazy(SCREENS[id] as ScreenLoader)]),
) as Record<ScreenId, LazyExoticComponent<ComponentType>>;
const TAB_COMPONENTS = Object.fromEntries(
  Object.entries(MODERN_TAB_SCREENS).map(([id, loader]) => [id, lazy(loader)]),
) as Record<ModernTabId, LazyExoticComponent<ComponentType>>;
const ModernShell = lazy(MODERN_SHELL);
const SpotReviewScreen = lazy(SPOT_REVIEW_SCREEN);

/** A page without a tab (Databases, Configuration, the Extras). */
function Screen({ id }: { id: ScreenId }) {
  const Component = SCREEN_COMPONENTS[id];
  return <Component />;
}

function Tab({ id }: { id: ModernTabId }) {
  const Component = TAB_COMPONENTS[id];
  return <Component />;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <ModernShell>{children}</ModernShell>
    </Suspense>
  );
}

/** An old screen URL: its tab, query kept (/marked?tag=3 -> /explore/hands?view=marked&tag=3). */
function ToTab({ to }: { to: string }) {
  const { search } = useLocation();
  const [path, own = ''] = to.split('?');
  const params = new URLSearchParams(own);
  for (const [k, v] of new URLSearchParams(search)) if (!params.has(k)) params.set(k, v);
  const qs = params.toString();
  return <Navigate to={qs ? `${path}?${qs}` : path} replace />;
}

const PlayerProfilePage = lazy(() => import('./pages/PlayerProfilePage'));
const IdentityDetailPage = lazy(() => import('./pages/IdentityDetailPage'));
const DesignPage = lazy(() => import('./pages/DesignPage'));
const DataGridDemo = lazy(() => import('./pages/design/DataGridDemo'));
const BrandPage = lazy(() => import('./pages/design/BrandPage'));
const SpotColumnsDemo = lazy(() => import('./pages/design/SpotColumnsDemo'));

interface AppProps {
  /** The router: the browser's URL in the app, a MemoryRouter in the landing's live demo. */
  Router?: ComponentType<{ children: ReactNode }>;
  /** Extra components inside the router (the landing demo's tour bridge). */
  children?: ReactNode;
}

export default function App({ Router = BrowserRouter, children }: AppProps) {
  return (
    <QueryClientProvider client={queryClient}>
    <WorkspaceProvider>
    <Router>
      <ImportProvider>
        <Shell>
          <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomeRedirect />} />

            {/* Tabs; old screen URLs redirect to their tab */}
            {MODERN_TABS.map((t) => (
              <Route key={t.id} path={t.path} element={<WelcomeGate><Tab id={t.id} /></WelcomeGate>} />
            ))}
            {FOCUS_HIDDEN ? (
              HIDDEN_MODERN_PATHS.map((p) => <Route key={p} path={p} element={<Navigate to={MODERN_HOME} replace />} />)
            ) : (
              <>
                <Route path={SPOT_REVIEW_PATH} element={<WelcomeGate><SpotReviewScreen /></WelcomeGate>} />
                <Route path="/training/*" element={<Navigate to={FOCUS_PATH} replace />} />
              </>
            )}
            {Object.entries(OLD_SCREEN_REDIRECTS).map(([from, to]) => (
              <Route key={from} path={from} element={<ToTab to={to} />} />
            ))}

            {/* Extras */}
            <Route path="/extras/stats" element={<Screen id="stats" />} />
            <Route path="/extras/stats/:statKey" element={<Screen id="stats" />} />
            <Route path="/extras/compare" element={<Screen id="compare" />} />
            <Route path="/extras/cash-drop" element={<Screen id="cashDrop" />} />
            <Route path="/extras/population" element={<Screen id="population" />} />
            <Route path="/extras/players" element={<Screen id="players" />} />
            <Route path="/extras/players/identity/:identityId" element={<IdentityDetailPage />} />
            <Route path="/extras/players/:playerId" element={<PlayerProfilePage />} />

            {/* System */}
            <Route path="/databases" element={<Screen id="databases" />} />
            <Route path="/configuration" element={<Screen id="configuration" />} />
            <Route path="/configuration/:section" element={<Screen id="configuration" />} />
            <Route path="/design" element={<DesignPage />} />
            <Route path="/design/data-grid" element={<div className="p-4"><DataGridDemo /></div>} />
            <Route path="/design/brand" element={<BrandPage />} />
            <Route path="/design/spot-columns" element={<SpotColumnsDemo />} />

            {/* Old URLs keep working: /graph -> /explore/results, /stats/x -> /extras/stats/x ... */}
            {LEGACY_PATHS.map((from) => (
              <Route key={from} path={from} element={<LegacyRedirect from={from} />} />
            ))}

            <Route path="*" element={<Navigate to={MODERN_HOME} replace />} />
          </Routes>
          </Suspense>
        </Shell>
        <ImportOverlay />
        <DragDropOverlay />
        <Toaster position="bottom-right" offset={{ bottom: 40, right: 16 }} />
        {children}
      </ImportProvider>
    </Router>
    </WorkspaceProvider>
    </QueryClientProvider>
  );
}
