/**
 * Prefetching: start what a screen needs before the user is on it.
 *
 * - **boot** (`prefetchAtBoot`, called from start.tsx before React renders): the frame and the
 *   opening screen's chunk, so they overlap the entry render instead of following it. No request:
 *   a tab's first requests start when it renders.
 * - **idle** (`prefetchChunksWhenIdle`): the other tabs' chunks, then Databases and Configuration
 *   (the Extras are reached by URL only), once the first paint is done.
 * - **intent** (`prefetchLowerTab`, on hover or focus of a breakdown): its first request.
 *
 * Intent prefetch stays cheap. It never starts a stat popup or a Next Actions / Faced / Bet Sizing
 * report: those cost seconds of backend work, and the backend runs two heavy requests at a time,
 * so a wrong guess would delay the click the user really makes. The screens' own queries and the
 * prefetched ones share keys and functions (`lib/reports/queries.ts`), so a prefetch is a cache hit.
 */
import type { QueryClient } from '@tanstack/react-query';
import { LAST_ROUTE_KEY, RAIL_PATHS, railPathFor, type RailPath } from '@/lib/routes';
import { firstHandPagesQuery, splitQuery } from '@/lib/reports/queries';
import type { ReportQuery, SplitType } from '@/lib/reports/types';
import { MODERN_SHELL, MODERN_TABS, MODERN_TAB_SCREENS, SCREENS, modernTabFor, resolveModernRoute, type ScreenId } from '@/lib/screens';

/** The screen of each page without a tab. */
const ROUTE_SCREEN: Record<RailPath, ScreenId> = {
  '/extras/stats': 'stats',
  '/extras/compare': 'compare',
  '/extras/cash-drop': 'cashDrop',
  '/extras/population': 'population',
  '/extras/players': 'players',
  '/databases': 'databases',
  '/configuration': 'configuration',
};

function loadChunk(path: RailPath): Promise<unknown> {
  return SCREENS[ROUTE_SCREEN[path]]();
}

/** Split reports a hover must not start (seconds of backend work, see the header). */
const HEAVY_SPLITS: ReadonlySet<string> = new Set(['next_actions', 'faced_next', 'bet_sizing']);

/** Hover or focus of a Reports / Sessions lower tab: its first request, unless it is a heavy report. */
export function prefetchLowerTab(qc: QueryClient, tab: 'hands' | SplitType, query: ReportQuery): void {
  if (tab === 'hands') void qc.prefetchInfiniteQuery(firstHandPagesQuery(query));
  else if (!HEAVY_SPLITS.has(tab)) void qc.prefetchQuery(splitQuery(tab, query));
}

function swallow(p: Promise<unknown>): void {
  p.catch(() => undefined);
}

function storedRoute(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Before React renders: the frame and the opening screen's chunk (see the header). */
export function prefetchAtBoot(pathname = window.location.pathname): void {
  swallow(MODERN_SHELL());
  const tab = modernTabFor(pathname === '/' ? resolveModernRoute(storedRoute(LAST_ROUTE_KEY)) : pathname);
  if (tab) {
    swallow(MODERN_TAB_SCREENS[tab.id]());
    return;
  }
  const rail = railPathFor(pathname);
  if (rail) swallow(loadChunk(rail));
}

/** The chunks idle time downloads, in order: the tabs, then the pages the rail links to. */
export function idleChunkLoaders(skip?: RailPath | null): (() => Promise<unknown>)[] {
  const own = RAIL_PATHS.filter((p) => p !== skip && !p.startsWith('/extras/'));
  return [...MODERN_TABS.map((t) => MODERN_TAB_SCREENS[t.id]), ...own.map((p) => () => loadChunk(p))];
}

type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };

/** After the first paint, when the main thread is idle: download every screen's chunk, one by one. */
export function prefetchChunksWhenIdle(skip?: RailPath | null): void {
  const queue = idleChunkLoaders(skip);
  const idle = (cb: () => void) => {
    const w = window as IdleWindow;
    if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 4000 });
    else setTimeout(cb, 1500);
  };
  const next = () => {
    const load = queue.shift();
    if (!load) return;
    swallow(load());
    idle(next);
  };
  const start = () => idle(next);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
