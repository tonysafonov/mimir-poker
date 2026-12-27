/**
 * The modern layout's global filter as React state (model: lib/modern/filter.ts). One per
 * workspace (ModernShell keys it by workspace), kept in localStorage; a `?f=<json>` link replaces
 * it once on arrival and leaves the URL. Every tab reads `query` and narrows it with `push`.
 *
 * A picked session is followed here, whichever tab is open: a live session's end moves with every
 * auto-import tick, so the step stays current and the session's queries refetch (`useFollowSession`).
 * Whether it stays on the next screen, or after a load, is `sessionOnArrival`.
 *
 * Back / Forward (lib/modern/nav-history.ts): every step the user takes on the filter is a history
 * entry of its own on the same URL, and each entry remembers its filter, so the browser's Back, the
 * frame's buttons and the mouse's restore it (`useNavHistory`). A click that takes a filter step and
 * also moves to another screen (a Stats link to Spots, Open in Hands, a saved spot opened) navigates
 * with `useFilterNavigate` (a `<Link>`: `useHandOff` in its onClick), so the new screen's entry takes
 * the step (`afterFilterChange`).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useNavigationType, useSearchParams, type NavigateFunction, type NavigateOptions, type To } from 'react-router-dom';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { ReportQuery, Step } from '@/lib/reports/types';
import type { ChipPart } from '@/lib/reports/steps';
import {
  EMPTY_FILTER, applySpot, carriesSession, clearAll, clearSpot, cleanPills, compareQuery, matrixChain, matrixIgnored, matrixNarrowed, parseFilter, pushStep, pushSteps,
  removeStepPart, resetScope, scopeStep, serializeFilter, sessionKept, sessionOnArrival, setCleanField, setScope, setSessionKept, setSpotPill, storageKey, toQuery, truncateTo,
  withSessionType, withSteps, withoutSpotPill,
  type CleanField, type CleanFields, type CleanPill, type CompareTarget, type FilterPlayer, type ModernFilter, type ScopeKind, type SpotSituation,
} from '@/lib/modern/filter';
import {
  EMPTY_NAV, FRESH_KEY, NAV_HISTORY_KEY, afterFilterChange, arrive, canGoBack, canGoForward, mount, parseNav, record, routerTakesClick, serializeNav, type NavHistory,
} from '@/lib/modern/nav-history';
import type { SessionType, SessionTypeCounts } from '@/lib/players/types';
import { isSessionChainQuery, sessionQueriesToRefetch } from '@/lib/query-policy';
import { modernTabFor } from '@/lib/screens';
import { resolveSessionType } from '@/lib/session-type';
import { getSessions, sessionsQueryKey } from '@/lib/sessions/api';
import type { SessionRow, SessionsQuery } from '@/lib/sessions/types';
import { useDayStartHour } from '@/hooks/useDayStart';
import { useSessionTypes } from '@/hooks/useSessionTypes';
import { listedRows, refreshedStep, sessionsListQueryOf } from '@/lib/review/scope';

export interface ModernFilterApi {
  filter: ModernFilter;
  /** The filter as a Reports query (presets resolved): what every tab fetches with. */
  query: ReportQuery;
  /** What the General matrix applies (see matrixChain). */
  matrixChain: Step[];
  /** Steps the matrix doesn't apply, clean view included: the screen names them. */
  matrixIgnored: Step[];
  /** The matrix applies more than the scope: its numbers have no Hand2Note reference, and the screen says so. */
  matrixNarrowed: boolean;
  /** The clean view of the session type shown, one pill each. */
  cleanPills: CleanPill[];
  /** The second column's query; null when no comparison is set, or it does not apply (compareQuery). */
  compareQuery: ReportQuery | null;
  /**
   * The Spots tab's queries: the filter without the spot pill (`ModernFilter.spot`), since the Spots
   * path is the tab's own (lib/spots/spot-path-state.ts) and the pill came from it.
   */
  spotsQuery: ReportQuery;
  spotsCompareQuery: ReportQuery | null;
  workspaceId: number;
  /** The session type shown (the pick, else the target's most relevant one) and the target's counts. */
  sessionType: SessionType;
  sessionCounts: SessionTypeCounts | null;
  setSessionType: (t: SessionType) => void;
  push: (step: Step) => void;
  pushMany: (steps: readonly Step[]) => void;
  /** × on a pill of step `index`; `part`: one part of an Actions-tab line (removeStepPart). */
  remove: (index: number, part?: ChipPart | null) => void;
  truncate: (index: number) => void;
  setScope: (kind: ScopeKind, step: Step | null) => void;
  setPlayer: (player: FilterPlayer | null) => void;
  /** Replace all steps (filter dialog Apply). */
  setSteps: (steps: Step[]) => void;
  clear: () => void;
  /** Everything that can leave a screen with no hands: "Clear filters" there (clearAll). */
  clearEverything: () => void;
  /** The scope strip's Reset (resetScope). */
  reset: () => void;
  /** The picked session stays on every screen (sessionKept). */
  sessionKept: boolean;
  setSessionKept: (keep: boolean) => void;
  setCompare: (compare: CompareTarget | null) => void;
  /**
   * The app's own fixes, not a step of the user's (no history entry: the current one takes them, so
   * Back past a restored entry never pushes a new one): a comparison whose checkpoint is gone, a
   * player gone from the database.
   */
  dropDeadCompare: () => void;
  dropGonePlayer: () => void;
  /** One field of the clean view (null clears it). */
  setClean: <K extends CleanField>(field: K, value: CleanFields[K] | null) => void;
  /** Open a spot: its situation replaces the current one (applySpot). */
  openSpot: (spot: SpotSituation) => void;
  /** "Use in other tabs": a Spots path's steps as the one spot pill (setSpotPill); a user step. */
  spotToOtherTabs: (steps: readonly Step[]) => void;
  /** The spot pill's ×. */
  removeSpotPill: () => void;
  /** Refetch the sessions list and every query of a session, whatever changed. */
  refreshSessions: () => void;
}

const Ctx = createContext<ModernFilterApi | null>(null);

/** Back / Forward over the app's steps, screens and filter together (lib/modern/nav-history.ts). */
export interface NavHistoryApi {
  canBack: boolean;
  canForward: boolean;
  /** One entry back (-1) or forward (1). */
  go: (delta: -1 | 1) => void;
}

const NavCtx = createContext<NavHistoryApi | null>(null);

/** Marks a navigation that leaves the location `from` in the same click as a filter step (`useHandOff`). */
const HandOffCtx = createContext<((from: string) => void) | null>(null);

function readStored(workspaceId: number): ModernFilter {
  try {
    return parseFilter(localStorage.getItem(storageKey(workspaceId)));
  } catch {
    return EMPTY_FILTER;
  }
}

const onReview = (pathname: string) => modernTabFor(pathname)?.id === 'review';

/** `/` is only on its way to the last tab: the rule runs on arriving there. */
function loadedFilter(workspaceId: number, pathname: string): ModernFilter {
  const stored = readStored(workspaceId);
  return pathname === '/' ? stored : sessionOnArrival(stored, { review: onReview(pathname), carried: false });
}

/** The sessions list. */
export const sessionsList = (q: SessionsQuery) => ({
  queryKey: sessionsQueryKey(q),
  queryFn: ({ signal }: { signal: AbortSignal }) => getSessions(q, signal),
  // Changes with imports and the live flip, which invalidate it (lib/query-policy.ts)
  staleTime: Infinity,
});

/**
 * Keeps a picked session current on every tab. Its list is only watched while a session is picked
 * (Review watches it either way, under the same key).
 */
function useFollowSession(query: ReportQuery, filter: ModernFilter, setScopeStep: (k: ScopeKind, s: Step | null) => void) {
  const queryClient = useQueryClient();
  const step = scopeStep(filter, 'session');
  const { q, lastOnly } = useMemo(() => sessionsListQueryOf(query), [query]);
  const list = useQuery({ ...sessionsList(q), enabled: step !== undefined });
  const fresh = list.data?.sessions;

  // A live session grows with every auto-import tick: keep the picked step's end current, so
  // every tab follows the session (new keys refetch on their own)
  const rows = useMemo(() => listedRows(fresh, lastOnly), [fresh, lastOnly]);
  useEffect(() => {
    const next = refreshedStep(rows, step);
    if (next) setScopeStep('session', next);
  }, [rows, step, setScopeStep]);

  // Session-scoped queries are only marked stale by imports (lib/query-policy.ts): when the list
  // returns new rows, refetch the visible ones whose session changed, drop hidden ones of moved
  // windows
  const listKey = JSON.stringify(sessionsQueryKey(q));
  const seen = useRef<{ key: string; rows: SessionRow[] } | null>(null);
  const forceRefetch = useRef(false);
  useEffect(() => {
    if (!fresh) return;
    const prev = seen.current?.key === listKey ? seen.current.rows : null;
    seen.current = { key: listKey, rows: fresh };
    const force = forceRefetch.current;
    forceRefetch.current = false;
    const cache = queryClient.getQueryCache();
    const plan = sessionQueriesToRefetch(cache.findAll({ predicate: isSessionChainQuery }), prev, fresh, force);
    for (const x of plan.remove) cache.remove(x);
    if (plan.refetch.length > 0) {
      const due = new Set(plan.refetch);
      void queryClient.refetchQueries({ predicate: (x) => due.has(x), type: 'active' });
    }
  }, [fresh, listKey, queryClient]);

  return useCallback(() => {
    forceRefetch.current = true;
    void queryClient.invalidateQueries({ predicate: isSessionChainQuery, refetchType: 'none' });
    void queryClient.invalidateQueries({ queryKey: ['sessions'] });
  }, [queryClient]);
}

function readNav(): NavHistory {
  try {
    return parseNav(sessionStorage.getItem(NAV_HISTORY_KEY));
  } catch {
    return EMPTY_NAV;
  }
}

/**
 * The router's position of the current entry in the window's history (React Router keeps it in
 * `history.state.idx`), when the window's state belongs to `key`; undefined in the landing's
 * MemoryRouter and anywhere else the window's state is not the router's.
 */
function routerIdx(key: string): number | undefined {
  try {
    const s = window.history.state as { key?: unknown; idx?: unknown } | null;
    if (!s || !Number.isInteger(s.idx)) return undefined;
    return (typeof s.key === 'string' ? s.key : FRESH_KEY) === key ? (s.idx as number) : undefined;
  } catch {
    return undefined;
  }
}

/** Set once the first provider of the page has mounted (an effect, so StrictMode's second call of a state initializer gives the same answer). */
let pageLoadMounted = false;

/**
 * True on the first mount after a new navigation to the app (a typed URL, a first start), not after
 * a reload or the browser's Back / Forward into the page, nor on a later remount (a workspace switch).
 */
function isFreshLoad(key: string): boolean {
  if (pageLoadMounted || key !== FRESH_KEY) return false;
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return nav?.type === 'navigate';
  } catch {
    return false;
  }
}

export function ModernFilterProvider({ workspaceId, children }: { workspaceId: number; children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const linked = searchParams.get('f');
  const location = useLocation();
  const { pathname, search, hash, state: routeState, key: locationKey } = location;
  const action = useNavigationType();
  const navigate = useNavigate();
  const [start] = useState<ModernFilter>(() => (linked ? parseFilter(linked) : loadedFilter(workspaceId, pathname)));
  const [filter, setFilter] = useState<ModernFilter>(start);
  // Back / Forward (lib/modern/nav-history.ts): the filter shown on every history entry
  const [nav, setNav] = useState<NavHistory>(() => mount(
    readNav(), { key: locationKey, path: pathname + search, workspace: workspaceId, filter: start, idx: routerIdx(locationKey) }, isFreshLoad(locationKey),
  ));
  useEffect(() => { pageLoadMounted = true; }, []);

  // Every location change, render-time so the new screen's first request already has the right
  // filter: a `?f=` link replaces it once (the link then leaves the URL); a new screen applies the
  // session rule; Back / Forward bring back the filter that entry showed.
  const [seen, setSeen] = useState({ key: locationKey, pathname, link: linked });
  if (locationKey !== seen.key) {
    setSeen({ key: locationKey, pathname, link: linked });
    const arrived = linked && linked !== seen.link
      ? parseFilter(linked)
      : !linked && pathname !== seen.pathname
        ? sessionOnArrival(filter, { review: onReview(pathname), carried: carriesSession(routeState) })
        : filter;
    const { history, restore } = arrive(nav, action, { key: locationKey, path: pathname + search, workspace: workspaceId, filter: arrived, idx: routerIdx(locationKey) }, !linked);
    setNav(history);
    const next = restore ?? arrived;
    if (next !== filter) setFilter(next);
  }

  useEffect(() => {
    if (linked) setSearchParams((prev) => { prev.delete('f'); return prev; }, { replace: true });
  }, [linked, setSearchParams]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(workspaceId), serializeFilter(filter));
    } catch {
      // localStorage unavailable
    }
  }, [workspaceId, filter]);

  useEffect(() => {
    try {
      sessionStorage.setItem(NAV_HISTORY_KEY, serializeNav(nav));
    } catch {
      // sessionStorage unavailable: Back works until a reload
    }
  }, [nav]);

  // A step the user took is a history entry of its own on the same URL; any other change (a live
  // session's end, the app's own corrections) updates the current entry
  const byUser = useRef(false);
  const step = useCallback((fn: (f: ModernFilter) => ModernFilter) => setFilter((f) => {
    const next = fn(f);
    if (next !== f) byUser.current = true;
    return next;
  }), []);
  // The location a navigation of the same click is leaving (`useHandOff`): until the router renders
  // the new one, the filter waits for it, whatever router (lib/modern/nav-history.ts afterFilterChange)
  const handOff = useRef<string | null>(null);
  const markHandOff = useCallback((from: string) => { handOff.current = from; }, []);
  useEffect(() => {
    const user = byUser.current;
    byUser.current = false;
    if (handOff.current !== null && handOff.current !== locationKey) handOff.current = null;
    const next = afterFilterChange(nav, filter, user, { key: locationKey, handOff: handOff.current });
    if (next === 'push') navigate({ pathname, search, hash }, { state: routeState });
    else if (next === 'record') setNav((h) => record(h, filter));
  }, [filter, nav, navigate, pathname, search, hash, routeState, locationKey]);

  const go = useCallback((delta: -1 | 1) => navigate(delta), [navigate]);
  const navApi = useMemo<NavHistoryApi>(() => ({ canBack: canGoBack(nav), canForward: canGoForward(nav), go }), [nav, go]);

  const push = useCallback((s: Step) => step((f) => pushStep(f, s)), [step]);
  const pushMany = useCallback((steps: readonly Step[]) => step((f) => pushSteps(f, steps)), [step]);
  const remove = useCallback((i: number, part?: ChipPart | null) => step((f) => removeStepPart(f, i, part ?? null)), [step]);
  const truncate = useCallback((i: number) => step((f) => truncateTo(f, i)), [step]);
  const setScopeCb = useCallback((k: ScopeKind, s: Step | null) => step((f) => setScope(f, k, s)), [step]);
  // A live session's end, moved by the follow below: not a step of the user's
  const followScope = useCallback((k: ScopeKind, s: Step | null) => setFilter((f) => setScope(f, k, s)), []);
  const setPlayer = useCallback((player: FilterPlayer | null) => step((f) => ({ ...f, player })), [step]);
  const setSteps = useCallback((steps: Step[]) => step((f) => withSteps(f, steps)), [step]);
  const clear = useCallback(() => step((f) => clearSpot(f)), [step]);
  const setSessionType = useCallback((t: SessionType) => step((f) => withSessionType(f, t)), [step]);
  const setCompare = useCallback((compare: CompareTarget | null) => step((f) => {
    if (compare) return { ...f, compare };
    const next = { ...f };
    delete next.compare;
    return next;
  }), [step]);
  // The app's own corrections: like the live session's end, recorded on the current entry
  const dropDeadCompare = useCallback(() => setFilter((f) => {
    if (!f.compare) return f;
    const next = { ...f };
    delete next.compare;
    return next;
  }), []);
  const dropGonePlayer = useCallback(() => setFilter((f) => (f.player == null ? f : { ...f, player: null })), []);
  const setClean = useCallback(<K extends CleanField>(field: K, value: CleanFields[K] | null) => step((f) => setCleanField(f, field, value)), [step]);
  const openSpot = useCallback((spot: SpotSituation) => step((f) => applySpot(f, spot)), [step]);
  const spotToOtherTabs = useCallback((steps: readonly Step[]) => step((f) => setSpotPill(f, steps)), [step]);
  const removeSpotPill = useCallback(() => step((f) => withoutSpotPill(f)), [step]);

  const counts = useSessionTypes(workspaceId, filter.player);
  const sessionType = resolveSessionType(filter.session_type, counts.data);
  const sessionCounts = counts.data ?? null;
  const { checkpoints } = useWorkspace();

  // One moment per filter: a baseline computed later on another clock would be a new request key,
  // and a cold fetch, on every auto-import tick
  const dayStart = useDayStartHour();
  const { now, query, spotsQuery } = useMemo(() => {
    const moment = new Date();
    const query = toQuery(filter, workspaceId, moment, sessionType, dayStart);
    return { now: moment, query, spotsQuery: filter.spot ? toQuery(withoutSpotPill(filter), workspaceId, moment, sessionType, dayStart) : query };
  }, [filter, workspaceId, sessionType, dayStart]);
  const refreshSessions = useFollowSession(query, filter, followScope);

  const clearEverything = useCallback(() => step((f) => clearAll(f, sessionType)), [step, sessionType]);
  const reset = useCallback(() => step((f) => resetScope(f, sessionType)), [step, sessionType]);
  const setKept = useCallback((keep: boolean) => step((f) => setSessionKept(f, keep)), [step]);

  const api = useMemo<ModernFilterApi>(() => {
    return {
      filter,
      query,
      matrixChain: matrixChain(filter, now, sessionType),
      matrixIgnored: matrixIgnored(filter, sessionType),
      matrixNarrowed: matrixNarrowed(filter, sessionType),
      cleanPills: cleanPills(filter, sessionType),
      compareQuery: filter.compare ? compareQuery(filter, filter.compare, workspaceId, now, sessionType, checkpoints) : null,
      spotsQuery,
      spotsCompareQuery: filter.compare ? compareQuery(withoutSpotPill(filter), filter.compare, workspaceId, now, sessionType, checkpoints) : null,
      workspaceId,
      sessionType, sessionCounts, setSessionType,
      push, pushMany, remove, truncate, setScope: setScopeCb, setPlayer, setSteps, clear, clearEverything, reset, setCompare, dropDeadCompare, dropGonePlayer, setClean, openSpot, refreshSessions,
      spotToOtherTabs, removeSpotPill,
      sessionKept: sessionKept(filter), setSessionKept: setKept,
    };
  }, [filter, query, spotsQuery, now, workspaceId, sessionType, sessionCounts, checkpoints, setSessionType, push, pushMany, remove, truncate, setScopeCb, setPlayer, setSteps, clear, clearEverything, reset, setKept, setCompare, dropDeadCompare, dropGonePlayer, setClean, openSpot, refreshSessions, spotToOtherTabs, removeSpotPill]);

  return (
    <NavCtx.Provider value={navApi}>
      <HandOffCtx.Provider value={markHandOff}>
        <Ctx.Provider value={api}>{children}</Ctx.Provider>
      </HandOffCtx.Provider>
    </NavCtx.Provider>
  );
}

/**
 * For a click that takes a filter step and navigates: call it before both, so the screen it opens
 * takes the step (no entry of the screen being left). A `<Link>`'s onClick passes its event: a click
 * the router leaves alone (a modifier, another button) is no hand-off, its step stays an entry of
 * this screen (`routerTakesClick`). Outside the frame it does nothing.
 */
export function useHandOff(): (click?: MouseEvent<HTMLElement>) => void {
  const mark = useContext(HandOffCtx);
  const { key } = useLocation();
  return useCallback((click?: MouseEvent<HTMLElement>) => {
    if (click && !routerTakesClick(click, click.currentTarget.getAttribute('target'))) return;
    mark?.(key);
  }, [mark, key]);
}

/**
 * `useNavigate` for a click that may also take a filter step (a Stats link to Spots, Open in Hands,
 * a saved spot opened on Spots): the screen it opens takes the step as its own history entry.
 * Back / Forward by a number (`navigate(-1)`) is no hand-off.
 */
export function useFilterNavigate(): NavigateFunction {
  const navigate = useNavigate();
  const handOff = useHandOff();
  const go = useCallback((to: To | number, options?: NavigateOptions) => {
    if (typeof to === 'number') return navigate(to);
    handOff();
    return navigate(to, options);
  }, [navigate, handOff]);
  return go as NavigateFunction;
}

/** Back / Forward; inside the frame only. */
export function useNavHistory(): NavHistoryApi {
  const api = useContext(NavCtx);
  if (!api) throw new Error('useNavHistory outside ModernFilterProvider');
  return api;
}

export function useModernFilter(): ModernFilterApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useModernFilter outside ModernFilterProvider');
  return api;
}
