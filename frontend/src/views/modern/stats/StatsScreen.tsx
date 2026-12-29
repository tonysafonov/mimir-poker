/**
 * Stats tab of the modern layout (docs/specs/MODERN-UI.md): Hand2Note's Statistics screen and its
 * stat popup, one level deep. The General matrix (Hand2Note-compatible cells) for the filter's
 * scope fills the tab; a click on a stat opens its detail in a side panel inside the tab
 * (StatDetailPanel). A pick in the panel (category, board, bet size, 13x13 classes, a Next Actions
 * row) shows its hands in the matrix's place, with the panel still open to change the pick.
 * The matrix takes the scope, the clean view and the steps known before the first decision
 * (`matrixChain`, `MATRIX_KINDS`). Steps it can't apply get the current spot's own stats above it
 * (a stat there narrows the filter) and one quiet line naming them; steps it does apply get a line
 * saying the numbers have no Hand2Note reference, because the matrix was only matched over a whole
 * scope. Filtered numbers are not checked against Hand2Note: chosen to count as the cells do, over
 * fewer hands.
 */
import { idsKey, idsOfKey, targetCaption } from '@/lib/players/target';
import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import EmptyState from '@/components/EmptyState';
import GeneralGrid from '@/components/general/GeneralGrid';
import { useMatrixCompare } from '@/components/reports/compare-context';
import FindStat from '@/components/statistics/FindStat';
import ReferenceControl from '@/components/statistics/ReferenceControl';
import { useReferenceValues } from '@/hooks/useReferenceValues';
import SpotStrip from '@/components/statistics/SpotStrip';
import { useStatExport } from '@/components/statistics/useStatExport';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { PLAYER_GONE_MESSAGE, isPlayerNotFound } from '@/lib/api-error';
import { generalQueryKey, getGeneral } from '@/lib/api-general';
import type { GeneralCell, GeneralFilterParams, GeneralResponse } from '@/lib/api-general';
import { GENERAL_CELLS, layoutStatIds, SUMMARY_CELL_IDS } from '@/lib/h2n-layout';
import { resolveCellDisplay } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { referenceAvailable, referenceDeviationIds, referenceSummary, referenceVerdicts } from '@/lib/statistics/reference-values';
import { lastPillKey, pillLabel } from '@/lib/modern/filter';
import { matrixParams } from '@/lib/modern/matrix-params';
import { HEAVY_QUERY } from '@/lib/query-policy';
import type { Step } from '@/lib/reports/types';
import { gridName } from '@/lib/statistics/definitions';
import { findStats } from '@/lib/statistics/find';
import { cn } from '@/lib/utils';
import { useFilterNavigate, useModernFilter } from '../filter/FilterContext';
import { matrixFiltered, narrowingLabels, withoutMatrixSteps } from '@/lib/modern/clean';
import { exploreSteps, type StatPick } from '@/lib/modern/explore';
import { searchWithPath, takeSpotPath } from '@/lib/spots/spot-path-state';
import StudyLink from '../training/StudyLink';
import StatDetailPanel from './StatDetailPanel';
import StatHands from './StatHands';
import { t } from '@/lib/i18n';

/** Stat cells in the matrix's reading order: tables top to bottom, rows, then columns. */
const MATRIX_ORDER: readonly string[] = layoutStatIds();

/** Hands and bb/100 also travel as top-level fields; make sure the grid sees them as cells. */
function cellsWithSummary(res: GeneralResponse): Record<string, GeneralCell> {
  const cells: Record<string, GeneralCell> = { ...res.cells };
  cells[SUMMARY_CELL_IDS.hands] ??= { value: res.hands, sample: null };
  cells[SUMMARY_CELL_IDS.bb100] ??= { value: res.bb100, sample: res.hands };
  return cells;
}

export default function StatsScreen() {
  const navigate = useFilterNavigate();
  const { activeWorkspace } = useWorkspace();
  const {
    filter, query, matrixChain, matrixIgnored: ignored, matrixNarrowed, cleanPills, workspaceId, push, pushMany, clear, setPlayer, dropGonePlayer, setSteps, setClean,
  } = useModernFilter();
  const [cellId, setCellId] = useState<string | null>(null);
  // The pick inside the stat detail whose hands replace the matrix; tied to the stat and the scope
  // it was made in (a scope change returns to the matrix rather than show hands of another scope)
  const [picked, setPicked] = useState<{ cellId: string; scope: string; pick: StatPick } | null>(null);

  const { player_id: playerId, alias_id: aliasId, session_type: sessionType } = query;
  const multiKey = idsKey(query.player_ids);
  const params = useMemo<GeneralFilterParams>(
    () => matrixParams(workspaceId, { player_id: playerId, alias_id: aliasId, player_ids: idsOfKey(multiKey), session_type: sessionType }, matrixChain),
    [workspaceId, playerId, aliasId, multiKey, sessionType, matrixChain],
  );

  const scopeKey = JSON.stringify(params);
  const pick = picked && picked.cellId === cellId && picked.scope === scopeKey ? picked.pick : null;
  const setPick = (p: StatPick | null) => setPicked(p && cellId ? { cellId, scope: scopeKey, pick: p } : null);

  const general = useQuery({
    queryKey: generalQueryKey(params),
    queryFn: ({ signal }) => getGeneral(params, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    // A valid cached grid costs no request; an invalidated one refetches once on return
    refetchOnMount: (q) => q.state.isInvalidated,
    refetchOnWindowFocus: false,
    ...HEAVY_QUERY,
  });
  const data = general.data;
  const cells = useMemo(() => (data ? cellsWithSummary(data) : {}), [data]);
  const matrixCompare = useMatrixCompare(params, cells, { inline: true });

  // Compare with personal ranges (cash only)
  useStatAppearanceVersion();
  const { on: referenceOn, ranges, update: updateReferences } = useReferenceValues();
  const [onlyOutside, setOnlyOutside] = useState(false);
  const referenceReady = referenceAvailable(sessionType) && !data?.mock;
  const references = useMemo(() => {
    if (!referenceOn || !referenceReady) return undefined;
    return referenceVerdicts(cells, { ranges, session: sessionType ?? 'cash' });
  }, [cells, ranges, referenceOn, referenceReady, sessionType]);
  const referenceCounts = useMemo(() => (references ? referenceSummary(references) : null), [references]);
  const deviations = useMemo(() => (references ? referenceDeviationIds(references, MATRIX_ORDER) : []), [references]);
  const showOnlyOutside = onlyOutside && deviations.length > 0;
  // Peek: while Alt (⌥) is held, every number shows its gap from the personal range in its place
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!references) return;
    const down = (e: KeyboardEvent) => { if (e.key === 'Alt') setPeek(true); };
    const up = (e: KeyboardEvent) => { if (e.key === 'Alt') setPeek(false); };
    const off = () => setPeek(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', off);
      setPeek(false);
    };
  }, [references]);
  const [deviationAt, setDeviationAt] = useState(-1);
  const stepDeviation = () => {
    if (deviations.length === 0) return;
    const next = (deviationAt + 1) % deviations.length;
    setDeviationAt(next);
    const el = document.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(deviations[next])}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el?.focus();
  };

  // A linked / stored player that is gone from this database: back to the hero
  const playerGone = filter.player != null && isPlayerNotFound(general.error);
  useEffect(() => {
    if (!playerGone) return;
    // the app's fix, not a step: Back must not land on it again
    dropGonePlayer();
    toast.error(PLAYER_GONE_MESSAGE);
  }, [playerGone, dropGonePlayer]);

  const playerName = data?.player ?? (filter.player ? targetCaption(filter.player).name : null) ?? activeWorkspace?.hero_username ?? t('No hero yet');
  const meta = cellId ? GENERAL_CELLS[cellId] : undefined;
  // "Export As Json…" of the stat detail: the stat with the matrix's player and scope
  const exportStat = useStatExport(params, {
    name: 'Stats',
    player: {
      id: aliasId != null ? null : playerId ?? data?.player_id ?? null,
      name: data?.player ?? (filter.player ? targetCaption(filter.player).name : null) ?? activeWorkspace?.hero_username ?? null,
      site: data?.site ?? (filter.player ? null : activeWorkspace?.hero_site ?? null),
      ...(aliasId != null ? { alias_id: aliasId } : {}),
    },
    filters: matrixChain,
  });
  // Nothing to say about the filter when the matrix has no hands (the empty state says it)
  const matrixEmpty = !!data && data.hands === 0 && !data.mock;
  // Only for steps the matrix can't apply: for the others the current spot would repeat the grid
  const situation = ignored.length > 0 && !matrixEmpty;

  // Whether the matrix is cut on the right (the panel takes the room at 1280): a fade and a button say so
  const matrixRef = useRef<HTMLDivElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  const [moreLeft, setMoreLeft] = useState(false);
  useEffect(() => {
    const el = matrixRef.current;
    if (!el) return;
    const update = () => {
      setMoreRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
      setMoreLeft(el.scrollLeft > 4);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [data, cellId]);
  // The panel opening narrows the matrix: keep the picked stat in view
  useEffect(() => {
    if (!cellId) return;
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(cellId)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [cellId]);

  // Find a stat: matches in matrix order, the one in view scrolled to
  const [find, setFind] = useState('');
  const [foundAt, setFoundAt] = useState(0);
  const found = useMemo(() => findStats(find), [find]);
  const foundSet = useMemo(() => new Set(found), [found]);
  const showFound = (i: number) => {
    const id = found[i];
    if (!id) return;
    document.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const changeFind = (value: string) => {
    setFind(value);
    setFoundAt(0);
  };
  useEffect(() => {
    if (found.length === 0) return;
    const frame = requestAnimationFrame(() => {
      const id = found[0];
      document.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [found]);
  const stepFound = (dir: 1 | -1) => {
    const next = (foundAt + dir + found.length) % found.length;
    setFoundAt(next);
    showFound(next);
  };

  const selectCell = (id: string) => {
    const m = GENERAL_CELLS[id];
    // Expression stats have no hands (no detail) behind them
    if (m?.kind === 'action' && !data?.mock) setCellId(id);
  };

  const closePanel = () => {
    const id = cellId;
    setCellId(null);
    setPicked(null);
    // Back to the stat in the matrix for keyboard users
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.focus());
  };

  // The whole filter the matrix applies goes empty here: the player, its steps and the clean view
  const clearMatrixFilter = () => {
    setPlayer(null);
    setSteps(withoutMatrixSteps(filter.steps));
    for (const { field } of cleanPills) setClean(field, null);
  };

  // The stat's spot replaces the filter's situation; the steps the matrix applied come back with it
  // Spots takes the spot as its own path (`?spot=`); the steps before it stay on the bar
  const explore = (chain: Step[]) => {
    const steps = exploreSteps(chain, cleanPills.map((p) => p.step));
    const taken = takeSpotPath(steps);
    clear();
    pushMany(taken ? taken.kept : steps);
    navigate({ pathname: '/explore/spots', search: taken ? searchWithPath('', taken.moved, workspaceId) : '' });
  };

  return (
    // -m-4 + the shell's height: the tab fills the content area edge to edge and scrolls inside
    <div className="-m-4 flex h-[calc(100%+2rem)] min-h-0 min-w-0">
      {pick && cellId && meta && (
        <StatHands
          cellId={cellId}
          statTitle={gridName(meta)}
          params={params}
          pick={pick}
          onBack={() => setPicked(null)}
          onExplore={explore}
        />
      )}
      <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', pick && 'hidden')}>
        {/* Find a stat, and a refresh noted beside it: above the matrix, which never moves for them */}
        <div className="flex shrink-0 items-center gap-3 px-4 py-2">
          {data && !matrixEmpty && (
            <FindStat value={find} onChange={changeFind} count={found.length} current={foundAt} onStep={stepFound} />
          )}
          {data && !data.mock && (
            <ReferenceControl
              on={referenceOn}
              ranges={ranges}
              onChange={(on, next) => {
                if (!updateReferences(on, next)) return false;
                setOnlyOutside(false);
                setDeviationAt(-1);
                return true;
              }}
              available={referenceAvailable(sessionType)}
              summary={referenceCounts}
              onlyOutside={showOnlyOutside}
              onOnlyOutside={setOnlyOutside}
              onStep={stepDeviation}
              peek={peek}
            />
          )}
          {!data?.mock && <StudyLink />}
          {general.isFetching && data && (
            <span role="status" className="ml-auto text-xs text-subtle-foreground">{t('Updating…')}</span>
          )}
        </div>
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div ref={matrixRef} className="relative min-h-0 min-w-0 flex-1 overflow-auto">
            {situation && (
              <div className="mb-3">
                <SpotStrip
                  query={query}
                  ignored={ignored.map(pillLabel)}
                  gridHands={data && !general.isPlaceholderData ? data.hands : null}
                  onOpenStat={(step) => push(step)}
                  selectedKey={lastPillKey(filter)}
                />
              </div>
            )}
            {matrixNarrowed && !matrixEmpty && (
              <p className="px-4 pb-3 text-xs text-muted-foreground">
                {t('Filtered by {filters}: Mimir Poker\'s own numbers, not checked against another tracker.', { filters: narrowingLabels(matrixChain).join(' › ') })}
              </p>
            )}

            <div className="pb-6">
              {general.isPending ? (
                <p className="px-4 text-sm text-muted-foreground">{t('Loading statistics…')}</p>
              ) : general.isError && !data ? (
                <div role="alert" className="flex flex-col items-start gap-3 px-4">
                  <p className="text-sm text-foreground">{t('Could not load statistics.')}</p>
                  {general.error.message && <p className="text-sm text-muted-foreground">{general.error.message}</p>}
                  <Button variant="outline" size="sm" onClick={() => void general.refetch()} disabled={general.isFetching}>
                    <RefreshCw className={general.isFetching ? 'animate-spin' : undefined} /> {t('Retry')}
                  </Button>
                </div>
              ) : !data ? null : data.hands === 0 && !data.mock ? (
                matrixFiltered(filter, cleanPills) ? (
                  <EmptyState variant="no-match" message={t('No hands match this filter.')} onClearFilters={clearMatrixFilter} />
                ) : (
                  <EmptyState variant="no-data" />
                )
              ) : (
                <div
                  className="transition-opacity"
                  style={{ opacity: general.isPlaceholderData ? 0.6 : 1 }}
                  aria-busy={general.isPlaceholderData || undefined}
                >
                  {general.isError && (
                    <div role="alert" className="mb-3 flex items-center gap-3 px-4 text-sm text-muted-foreground">
                      <span>{t('Could not refresh statistics')}{general.error.message ? `: ${general.error.message}` : '.'}</span>
                      <Button variant="outline" size="sm" onClick={() => void general.refetch()} disabled={general.isFetching}>{t('Retry')}</Button>
                    </div>
                  )}
                  <GeneralGrid
                    cells={cells}
                    playerName={playerName}
                    selectedCellId={cellId}
                    onSelectCell={selectCell}
                    readable
                    foundIds={foundSet}
                    references={references}
                    onlyOutside={showOnlyOutside}
                    peek={peek && !!references}
                    {...matrixCompare}
                  />
                </div>
              )}
            </div>
          </div>
          {/* More matrix on a side (a narrow window with the stat detail open): say so, scroll on a click */}
          {moreLeft && (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex w-12 items-center bg-linear-to-r from-background to-transparent pl-1">
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-auto size-7 text-muted-foreground hover:text-foreground"
                aria-label={t('Scroll the matrix left')}
                title={t('More of the matrix to the left')}
                onClick={() => matrixRef.current?.scrollBy({ left: -matrixRef.current.clientWidth * 0.6, behavior: 'smooth' })}
              >
                <ChevronLeft aria-hidden />
              </Button>
            </div>
          )}
          {moreRight && (
            <div className="pointer-events-none absolute inset-y-0 right-0 flex w-12 items-center justify-end bg-linear-to-l from-background to-transparent pr-1">
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-auto size-7 text-muted-foreground hover:text-foreground"
                aria-label={t('Scroll the matrix right')}
                title={t('More of the matrix to the right')}
                onClick={() => matrixRef.current?.scrollBy({ left: matrixRef.current.clientWidth * 0.6, behavior: 'smooth' })}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          )}
        </div>
      </div>

      {cellId && meta && (
        <StatDetailPanel
          key={cellId}
          cellId={cellId}
          meta={meta}
          params={params}
          pick={pick}
          onPick={setPick}
          onClose={closePanel}
          onExplore={explore}
          onExport={() => exportStat(cellId)}
          reference={references?.[cellId] ?? null}
          referenceShown={cells[cellId] ? resolveCellDisplay(cells[cellId], meta.units).text : ''}
        />
      )}
    </div>
  );
}
