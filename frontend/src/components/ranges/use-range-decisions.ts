/**
 * The requests of the Ranges decision grid (lib/ranges/decisions.ts): the spot (its hands and kind),
 * the spot's preflop range, the Next Actions rows when an opponent's action ends the filter, then one
 * preflop range per decision. Every one is the screen's existing query, so Spots' answers are reused
 * and a filter seen once comes back from the cache. Off on the postflop streets (`enabled`).
 */
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { mergeDecisions, needsNextActions, rangePlan, type DecisionGrid, type RangePlan } from '@/lib/ranges/decisions';
import { preflopRangeQuery, spotQuery, splitQuery } from '@/lib/reports/queries';
import type { PreflopRangeResponse, ReportQuery, SpotResponse, Step } from '@/lib/reports/types';

export interface RangeDecisions {
  spot: SpotResponse | undefined;
  base: PreflopRangeResponse | undefined;
  /** Null while an answer the plan needs is on its way. */
  plan: RangePlan | null;
  /** The merged grid once every decision's range is in; null otherwise (or without a decision). */
  grid: DecisionGrid | null;
  /** The spot or the range is still loading: nothing to draw yet. */
  pending: boolean;
  /** The decisions' ranges are loading (the grid can show the plain count meanwhile). */
  splitting: boolean;
  error: unknown;
}

/** Module level, so the combined value stays the same object while the answers do. */
function combineRanges(results: readonly { data?: PreflopRangeResponse; error: unknown }[]) {
  return { data: results.map((r) => r.data), error: results.find((r) => r.error)?.error ?? null };
}

export function useRangeDecisions(query: ReportQuery, steps: readonly Step[], enabled = true): RangeDecisions {
  // the head reads it on every street
  const spot = useQuery(spotQuery(query));
  const base = useQuery({ ...preflopRangeQuery(query), enabled });
  const wantsNext = needsNextActions(steps, spot.data?.kind);
  const next = useQuery({ ...splitQuery('next_actions', query), enabled: enabled && wantsNext });
  const nextRows = next.data?.type === 'next_actions' ? next.data.rows : undefined;
  const plan = useMemo(() => rangePlan(steps, spot.data?.kind, nextRows), [steps, spot.data?.kind, nextRows]);

  const asked = plan?.kind === 'decision' ? plan.actions : [];
  const ranges = useQueries({
    queries: asked.map((a) => ({
      ...preflopRangeQuery({ ...query, chain: a.step ? [...query.chain, a.step] : query.chain }),
      enabled: enabled && a.step !== null && (base.data?.total ?? 0) > 0,
    })),
    combine: combineRanges,
  });

  const baseData = base.data;
  const rangeData = ranges.data;
  const grid = useMemo(() => {
    if (plan?.kind !== 'decision' || !baseData) return null;
    const actions = plan.actions;
    if (!actions.every((a, i) => a.step === null || rangeData[i] !== undefined)) return null;
    return mergeDecisions(baseData, actions.map((a, i) => ({ verb: a.verb, data: a.step ? (rangeData[i] ?? null) : null })));
  }, [plan, baseData, rangeData]);

  const error = spot.error ?? base.error ?? next.error ?? ranges.error;
  return {
    spot: spot.data,
    base: baseData,
    plan,
    grid,
    pending: spot.isPending || base.isPending,
    splitting: plan?.kind === 'decision' && (baseData?.total ?? 0) > 0 && !grid,
    error,
  };
}
