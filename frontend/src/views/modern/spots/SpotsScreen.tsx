/**
 * Spots tab of the modern layout (docs/specs/MODERN-UI.md "Spots"): Finder-style columns over the
 * Spots path, the detail panel of the selected row under them (beside them from 1600 px).
 *
 * - **The path is the tab's own** (views/modern/spots/use-spot-path.ts): `?spot=` in the URL, kept
 *   per workspace, never written to the global filter; a row click is a new history entry (Back /
 *   Forward), an arrow key replaces it. "Use in other tabs" (the panel) hands it to the bar as one pill.
 * - **Columns** (lib/spots/columns.ts `buildColumns`, drawn by SpotColumnStrip): the root's two
 *   entries (Preflop: what you faced, Pots that saw a flop; No flop muted below), the pots or
 *   situations, Matchup (the levels as sections, the Levels gear on its header), per street your
 *   move and the answers; a path past the map (a Stats link, a saved spot) adds one split column per
 *   step (SplitColumnBody). Columns that don't fit fold into the path line.
 * - **States**: no hands at all (EmptyState), the scope empties the tree (a notice with
 *   the scope to loosen), a path cut by the scope (a note naming what is shown instead), loading and
 *   failed columns (the strip's own), a refetch or a running rebuild (greyed). Tournaments:
 *   their own default levels, money in bb. Comparison: own-past comparisons join each row's
 *   nodes by id (lib/spots/column-row.ts `itemCompare`); the regulars' line stays in the tooltips.
 *
 * - **The bar's spot steps** (a row or line added with "+ Filter", a stat opened elsewhere) stay
 *   global: the trees can't start from a decision, so they aren't asked; a note offers to move
 *   them into the columns (one step of the user's) or to take them off the bar.
 * - **Thin rows** (lib/spots/columns.ts `THIN_ROW_HANDS`) merge per section; a click on the merged
 *   row shows them (kept per section until the page is left).
 *
 * Data: POST /api/reports/spot-tree (the `pot` tree on entry, the `start` tree once that branch is
 * open, one street per `under` the path reads, each with its comparison twin), /split per column
 * past the map; the panel's own (SpotPanel). An arrow move asks for its street only once the
 * selection has held still for 250 ms (the previous street greyed meanwhile); a click asks at once.
 *
 * Not checked against Hand2Note: our own layout (Hand2Note's page chain made compact).
 */
import { t } from '@/lib/i18n';
import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import EmptyState from '@/components/EmptyState';
import { rebuildRequiredQueryKey } from '@/components/configuration/useConfigSection';
import { LevelsGear } from '@/components/spots/columns/LevelsGear';
import SplitColumnBody from '@/components/spots/columns/SplitColumnBody';
import { SpotColumnStrip } from '@/components/spots/columns/SpotColumnStrip';
import { useSpotStreets, useSpotTree } from '@/components/spots/use-spot-tree';
import { Button } from '@/components/ui/button';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getHealth } from '@/lib/api';
import type { SpotDim, SpotKeys, SpotNode, SpotView } from '@/lib/focus/types';
import { NO_HERO_MESSAGE, noHeroYet } from '@/lib/import-ui';
import { useSettled } from '@/hooks/useSettled';
import { pillLabel, scopeStep } from '@/lib/modern/filter';
import { hasTarget } from '@/lib/players/target';
import type { Step } from '@/lib/reports/types';
import { itemCompare, type ItemCompare } from '@/lib/spots/column-row';
import {
  ROOT_PATH, buildColumns, pathStreets, readPath, underId, type ColumnItem, type ColumnsInput, type SpotColumn, type SpotPath,
} from '@/lib/spots/columns';
import { takeSpotPath } from '@/lib/spots/spot-path-state';
import { DEFAULT_TREE_DIMS, dimsKey, readStoredDims, storeDims, treeBlockerIndex, type StoredDims } from '@/lib/spots/tree';
import { cn } from '@/lib/utils';
import { useModernFilter } from '../filter/FilterContext';
import StudyLink from '../training/StudyLink';
import Notice from './Notice';
import SpotPanel from './SpotPanel';
import { useSpotPath } from './use-spot-path';

const NO_UNDERS: readonly SpotKeys[] = [];

/** Street requests in order, each once. */
function distinctUnders(lists: readonly (readonly SpotKeys[])[]): SpotKeys[] {
  const seen = new Set<string>();
  const out: SpotKeys[] = [];
  for (const list of lists) {
    for (const u of list) {
      const id = underId(u);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(u);
    }
  }
  return out;
}

/** How long an arrow-key selection holds still before its street is asked for. */
const STREET_SETTLE_MS = 250;

export default function SpotsScreen() {
  const { filter, spotsQuery, sessionType, setScope, setSteps, clearEverything } = useModernFilter();
  const { activeWorkspace } = useWorkspace();
  const { phase } = useImport();
  const health = useQuery({ queryKey: rebuildRequiredQueryKey, queryFn: getHealth, retry: false });
  const rebuilding = phase === 'rebuilding' || health.data?.rebuilding === true;
  const nav = useSpotPath();
  const { path } = nav;
  // the bar's spot steps: the trees can't take them (a 422), so nothing is asked while they're there
  const blocked = useMemo(() => {
    const at = treeBlockerIndex(filter.steps);
    return at < 0 ? null : filter.steps[at];
  }, [filter.steps]);
  const taken = useMemo(() => takeSpotPath(filter.steps), [filter.steps]);

  // ── the trees: over the scope and the path's steps the map can't say ──
  const reading = useMemo(() => readPath(path), [path]);
  const baseKey = JSON.stringify(reading.base);
  const treeQuery = useMemo(
    () => ({ ...spotsQuery, chain: [...spotsQuery.chain, ...(JSON.parse(baseKey) as Step[])] }),
    [spotsQuery, baseKey],
  );

  // ── levels, per branch and session type (the Matchup column's gear) ──
  const [stored, setStored] = useState<StoredDims>(readStoredDims);
  const pickedOf = (v: SpotView): SpotDim[] | undefined => stored[dimsKey(v, sessionType)];
  const changeDims = useCallback((v: SpotView, dims: SpotDim[] | null) => {
    setStored((prev) => {
      const next = { ...prev };
      if (dims) next[dimsKey(v, sessionType)] = dims;
      else delete next[dimsKey(v, sessionType)];
      storeDims(next);
      return next;
    });
  }, [sessionType]);

  const view: SpotView | null = reading.branch;
  const pot = useSpotTree(treeQuery, 'pot', pickedOf('pot'), { baseline: 'shown', enabled: blocked === null });
  const start = useSpotTree(treeQuery, 'start', pickedOf('start'), { baseline: 'shown', enabled: view === 'start' && blocked === null });
  const branchTree = view === 'start' ? start : pot;
  const picked = view ? pickedOf(view) : undefined;
  const dims = useMemo<readonly SpotDim[]>(
    () => (view ? picked ?? branchTree.data?.dims ?? DEFAULT_TREE_DIMS[view][sessionType] : []),
    [view, picked, branchTree.data?.dims, sessionType],
  );

  // ── the streets: read off the path's steps (sent with the tree), plus any the columns reached ──
  // an arrow move waits until the selection holds still; a click (or Back / Forward) asks at once
  const [lastHow, setLastHow] = useState<'click' | 'move'>('click');
  const settledPath = useSettled(path, JSON.stringify(path), STREET_SETTLE_MS);
  const streetPath = lastHow === 'move' ? settledPath.value : path;
  const livePathUnders = useMemo(() => (view ? pathStreets(path, dims) : NO_UNDERS), [view, path, dims]);
  const pathUnders = useMemo(() => (view ? pathStreets(streetPath, dims) : NO_UNDERS), [view, streetPath, dims]);
  const [reached, setReached] = useState<readonly SpotKeys[]>(NO_UNDERS);
  const unders = useMemo(() => distinctUnders([pathUnders, reached]), [pathUnders, reached]);
  const streets = useSpotStreets(treeQuery, view ?? 'pot', picked, unders, { enabled: view !== null && blocked === null, over: branchTree.over });
  const byUnder = useMemo(() => new Map(streets.streets.map((s) => [underId(s.under), s])), [streets.streets]);

  // ── thin rows shown, per section ──
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const onToggle = useCallback((key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  }), []);

  const input = useMemo<ColumnsInput>(() => ({
    path,
    pot: { data: pot.data, error: pot.tree.isError ? pot.tree.error : undefined },
    start: view === 'start' ? { data: start.data, error: start.tree.isError ? start.tree.error : undefined } : undefined,
    street: (under) => {
      const s = byUnder.get(underId(under));
      if (s) return { data: s.data, error: s.state.status === 'error' ? s.state.error : undefined };
      // not asked yet (the selection is settling): the street asked at the same depth, greyed
      const at = livePathUnders.findIndex((u) => underId(u) === underId(under));
      const prev = at >= 0 ? byUnder.get(underId(pathUnders[at] ?? {})) : undefined;
      return prev?.data ? { data: prev.data, stale: true } : undefined;
    },
    expanded,
  }), [path, pot.data, pot.tree.isError, pot.tree.error, view, start.data, start.tree.isError, start.tree.error, byUnder, livePathUnders, pathUnders, expanded]);
  const model = useMemo(() => buildColumns(input), [input]);

  // A street the columns reached that the steps alone didn't name (a node found by its keys after a
  // change of levels): asked on the next render, set while rendering so no effect cascades
  const reachedKey = JSON.stringify(model.streets.filter((u) => !livePathUnders.some((p) => underId(p) === underId(u))));
  if (reachedKey !== JSON.stringify(reached)) setReached(JSON.parse(reachedKey) as SpotKeys[]);

  // ── the comparison: own past only (a period, a checkpoint, a player), joined on node ids ──
  const compareTarget = pot.compare?.target ?? null;
  const ownPast = compareTarget !== null && compareTarget.kind !== 'regulars' && pot.over !== null;
  const compareById = useMemo(() => {
    if (!ownPast) return null;
    const m = new Map<string, SpotNode>();
    for (const src of [pot.others, start.others]) if (src) for (const [id, n] of src) m.set(id, n);
    for (const sub of streets.compared) for (const n of sub?.nodes ?? []) m.set(n.id, n);
    return m;
  }, [ownPast, pot.others, start.others, streets.compared]);
  const ciZ = branchTree.data?.rules.ci_z ?? pot.data?.rules.ci_z ?? 1.96;
  const compareOf = useMemo(() => {
    if (!compareById) return null;
    // a column's rows split its hands, so its hands then are its rows' hands then
    const totals = new WeakMap<SpotColumn, number>();
    const thenTotal = (column: SpotColumn) => {
      let n = totals.get(column);
      if (n === undefined) {
        n = column.sections.flatMap((s) => s.items).reduce((sum, it) => sum + (itemCompare(it, compareById, null, ciZ)?.hands ?? 0), 0);
        totals.set(column, n);
      }
      return n;
    };
    return (item: ColumnItem, column: SpotColumn): ItemCompare | null => itemCompare(item, compareById, item.summed ? thenTotal(column) : null, ciZ);
  }, [compareById, ciZ]);

  // ── what the strip hands back ──
  const { select, move } = nav;
  const onSelect = useCallback((next: SpotPath, how: 'click' | 'move') => {
    setLastHow(how);
    if (how === 'click') select(next);
    else move(next);
  }, [select, move]);
  const onRetry = useCallback((column: SpotColumn) => {
    if (column.under) {
      byUnder.get(underId(column.under))?.refetch();
      return;
    }
    if (column.kind === 'situations' || (view === 'start' && column.kind === 'matchup')) void start.tree.refetch();
    else void pot.tree.refetch();
  }, [byUnder, view, start.tree, pot.tree]);
  const controls = useCallback((column: SpotColumn) => (column.kind === 'matchup' && view ? (
    <LevelsGear
      view={view}
      session={sessionType}
      dims={dims}
      custom={picked !== undefined}
      onChange={(d) => changeDims(view, d)}
      onReset={() => changeDims(view, null)}
    />
  ) : null), [view, sessionType, dims, picked, changeDims]);
  const splitBranch = model.selection.path.branch ?? path.branch;
  const renderSplit = useCallback((column: SpotColumn) => (
    <SplitColumnBody column={column} query={spotsQuery} branch={splitBranch} onSelect={select} />
  ), [spotsQuery, splitBranch, select]);

  // ── states ──
  const total = pot.data?.total_hands;
  const atRoot = path.branch === null && path.steps.length === 0;
  const nothingImported = total === 0 && spotsQuery.chain.length === 0 && !hasTarget(spotsQuery);
  const greyed = rebuilding || pot.tree.isPlaceholderData || (view === 'start' && start.tree.isPlaceholderData) || streets.streets.some((s) => s.placeholder);
  const compareNote = branchTree.compareNote ?? pot.compareNote;

  let content;
  if (blocked) {
    content = (
      <Notice
        title={t('The bar’s filter ends on a decision')}
        detail={t('“{name}” picks one decision, and the spot columns start from whole hands. Open it in the columns, or take it off the bar.', { name: pillLabel(blocked) })}
      >
        {taken && <Button variant="outline" size="sm" onClick={nav.adopt}>{t('Open it in the columns')}</Button>}
        {taken && <Button variant="outline" size="sm" onClick={() => setSteps(taken.kept)}>{t('Take it off the bar')}</Button>}
      </Notice>
    );
  } else if (nothingImported) {
    content = noHeroYet(activeWorkspace) ? <EmptyState variant="no-match" message={NO_HERO_MESSAGE} /> : <EmptyState variant="no-data" />;
  } else if (total === 0) {
    content = (
      <Notice title={t('No hands in this scope')} detail={t('Nothing in the date, stakes and filters on the bar. Loosen one of them.')}>
        {scopeStep(filter, 'date') && <Button variant="outline" size="sm" onClick={() => setScope('date', null)}>{t('All dates')}</Button>}
        {scopeStep(filter, 'stakes') && <Button variant="outline" size="sm" onClick={() => setScope('stakes', null)}>{t('All stakes')}</Button>}
        {scopeStep(filter, 'mode') && <Button variant="outline" size="sm" onClick={() => setScope('mode', null)}>{t('All games')}</Button>}
        {!atRoot && <Button variant="outline" size="sm" onClick={() => select(ROOT_PATH)}>{t('Back to all hands')}</Button>}
        <Button variant="outline" size="sm" onClick={clearEverything}>{t('Clear filters')}</Button>
      </Notice>
    );
  } else {
    content = (
      <div className="flex min-w-0 flex-col gap-block min-[1600px]:grid min-[1600px]:grid-cols-[minmax(0,1fr)_minmax(26rem,32%)] min-[1600px]:items-start">
        <section aria-label={t('Spot columns')} className="flex min-w-0 flex-col gap-1 min-[1600px]:sticky min-[1600px]:top-0">
          <SpotColumnStrip
            model={model}
            onSelect={onSelect}
            compareOf={compareOf}
            controls={controls}
            renderSplit={renderSplit}
            onRetry={onRetry}
            onToggle={onToggle}
            autoFocus
            className={cn('h-[40vh] min-[1600px]:h-[calc(var(--app-h)-12rem)]', greyed && 'opacity-60')}
          />
          {model.cut && (
            <p role="status" className="px-1 text-xs text-muted-foreground">
              {t('{missing} has no hands in this scope; showing {shown}.', model.cut)}
            </p>
          )}
          {rebuilding && <p role="status" className="px-1 text-xs text-muted-foreground">{t('Stats are being rebuilt: these numbers change once it ends.')}</p>}
          {sessionType === 'tournament' && (
            <p className="px-1 text-xs text-subtle-foreground">
              {/* Not checked against Hand2Note: chosen bb (its tournament stats use chips) */}
              {t('Tournament money is in big blinds, all-in adjusted: chips across blind levels don’t add up.')}
            </p>
          )}
          {compareNote && <p className="px-1 text-xs text-subtle-foreground">{compareNote}</p>}
        </section>
        <SpotPanel model={model} start={start.data} />
      </div>
    );
  }

  return (
    <div aria-label={t('Spot report')} className="flex min-w-0 flex-col gap-block">
      <h1 className="sr-only">{t('Spots')}</h1>
      <div><StudyLink steps={path.steps} /></div>
      {content}
    </div>
  );
}
