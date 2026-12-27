/**
 * A spot tree with the bar's comparison joined on, for the Spots columns (the trees over the scope and
 * the path's steps the map can't say). Data: POST /api/reports/spot-tree (lib/focus/types.ts),
 * twice when a comparison is on: the shown tree and the same tree over the baseline's hands.
 *
 * The map's line levels come one street per request (`SpotTreeQuery.under`, `useSpotStreets`), each
 * with its comparison twin (docs/specs/MODERN-UI.md "Spots" › "Columns").
 */
import { useCallback, useMemo } from 'react';
import { keepPreviousData, useQueries, useQuery, type QueryObserverResult } from '@tanstack/react-query';
import { useCompare } from '@/components/reports/compare-context';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { comparedSpot, nodesById, regularsNote, treeCompareNote } from '@/lib/focus/rank';
import type { SpotDim, SpotKeys, SpotTreeResponse, SpotView } from '@/lib/focus/types';
import { baselineFor } from '@/lib/modern/compare';
import type { ReportQuery } from '@/lib/reports/types';
import {
  keptLines, spotStreetCompareQuery, spotStreetQuery, spotTreeCompareQuery, spotTreeQuery, streetState,
  type StreetState, type TreeCompareOf,
} from '@/lib/spots/tree';

export function useSpotTree(query: ReportQuery, view: SpotView, dims: readonly SpotDim[] | undefined, options: {
  enabled?: boolean;
  /**
   * `filter`: the comparison's own request (the Spots tree: the shown tree is the filter's).
   * `shown`: the baseline carried over to `query` (the card's tree over the steps before its node).
   */
  baseline?: 'filter' | 'shown';
} = {}) {
  const { enabled = true, baseline: mode = 'filter' } = options;
  const compare = useCompare();
  const { checkpoints } = useWorkspace();
  const tree = useQuery({
    ...spotTreeQuery(query, view, dims, compare?.target?.kind === 'regulars'),
    placeholderData: keepPreviousData,
    enabled,
  });
  const data = tree.data?.view === view ? tree.data : undefined;

  const over = useMemo<ReportQuery | null>(() => {
    if (!compare?.target || !compare.baseline) return null;
    return mode === 'filter' ? compare.baseline : baselineFor(query, compare.baseline, compare.target);
  }, [compare, query, mode]);
  const other = useQuery({ ...spotTreeCompareQuery(over ?? query, view, data?.dims), enabled: enabled && over !== null && data !== undefined });
  const others = useMemo(() => (over ? nodesById(other.data) : undefined), [over, other.data]);
  const compareOf = useCallback<TreeCompareOf>(
    (node) => (data ? comparedSpot(node, data, compare, others, checkpoints) : null),
    [data, compare, others, checkpoints],
  );
  const compareNote = treeCompareNote(compare) ?? (data ? regularsNote(compare?.target, data) : null);
  return { tree, data, compareOf, compareNote, compare, other, over, others, checkpoints };
}

/** One street request's answer as the map reads it. */
export interface SpotStreet {
  under: SpotKeys;
  data: SpotTreeResponse | undefined;
  state: StreetState;
  /** A previous answer shown while the next one loads. */
  placeholder: boolean;
  refetch: () => void;
}

type StreetResult = Pick<QueryObserverResult<SpotTreeResponse>, 'data' | 'isError' | 'error' | 'isPlaceholderData' | 'refetch'>;

// Module-level: useQueries re-runs `combine` only when a result changes, so these keep their reference
const pickResults = (results: StreetResult[]) => results.map(({ data, isError, error, isPlaceholderData, refetch }) => ({ data, isError, error, isPlaceholderData, refetch }));
const pickData = (results: Pick<StreetResult, 'data'>[]) => results.map((r) => r.data);

/**
 * The line levels of streets under nodes of the tree `(query, view, dims)`, one request per `under`
 * (a node's keys), all at once; with a comparison (`over`, the tree's), each street's twin over the
 * comparison's hands, sent once the shown answer is in (it carries the kept lines). Not checked
 * against Hand2Note: our own.
 */
export function useSpotStreets(query: ReportQuery, view: SpotView, dims: readonly SpotDim[] | undefined, unders: readonly SpotKeys[], options: {
  enabled?: boolean;
  /** The comparison's request (`useSpotTree`'s `over`); null without one. */
  over?: ReportQuery | null;
} = {}) {
  const { enabled = true, over = null } = options;
  const shown = useQueries({
    queries: unders.map((under) => ({ ...spotStreetQuery(query, view, dims, under), placeholderData: keepPreviousData, enabled })),
    combine: pickResults,
  });
  const compared = useQueries({
    queries: unders.map((under, i) => {
      const r = shown[i];
      const ok = r?.data !== undefined && r.data.under !== undefined && !r.isPlaceholderData;
      return {
        ...spotStreetCompareQuery(over ?? query, view, dims, under, ok && r.data ? keptLines(r.data.nodes) : []),
        enabled: enabled && over !== null && ok,
      };
    }),
    combine: pickData,
  });
  const streets = useMemo<SpotStreet[]>(() => unders.map((under, i) => {
    const r = shown[i];
    return {
      under,
      data: r?.data,
      state: r ? streetState(r) : { status: 'loading' },
      placeholder: r?.isPlaceholderData ?? false,
      refetch: () => { void r?.refetch(); },
    };
  }), [unders, shown]);
  return { streets, compared: over ? compared : [] };
}
