/**
 * The session's hands as facts (lib/review/brief.ts): four small hand-list requests over the filter
 * (marks, wins, losses, folds), the biggest calls (GET /api/hands/biggest-calls), then the rows of
 * those calls (the hand list by id).
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { HandSummary } from '@/lib/api';
import { handsListQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { biggestCallsQuery } from '@/lib/review/api';
import { callHands, callsParams, factGroups, factOrder, factParams, type FactGroup, type FactHand } from '@/lib/review/brief';

const NO_HANDS: HandSummary[] = [];

export interface SessionHandsState {
  groups: FactGroup[];
  /** Every listed hand in the shown order. */
  order: FactHand[];
  pending: boolean;
  error: Error | null;
}

export function useSessionHands(query: ReportQuery, enabled: boolean): SessionHandsState {
  const params = useMemo(() => factParams(query), [query]);
  const calls = useMemo(() => callsParams(query), [query]);
  const marks = useQuery({ ...handsListQuery(params.marks), enabled });
  const wins = useQuery({ ...handsListQuery(params.wins), enabled });
  const losses = useQuery({ ...handsListQuery(params.losses), enabled });
  const folds = useQuery({ ...handsListQuery(params.folds), enabled });
  const called = useQuery({ ...biggestCallsQuery(query.workspace_id, calls), enabled });
  const ids = useMemo(() => [...new Set((called.data?.hands ?? []).map((c) => c.hand_id))], [called.data]);
  const callRows = useQuery({
    ...handsListQuery({ ...params.wins, result: undefined, sort: 'played_at', order: 'asc', hand_ids: ids, per_page: 2 * Math.max(ids.length, 1) }),
    enabled: enabled && ids.length > 0,
  });

  const markHands = marks.data?.hands ?? NO_HANDS;
  const winHands = wins.data?.hands ?? NO_HANDS;
  const lossHands = losses.data?.hands ?? NO_HANDS;
  const foldHands = folds.data?.hands ?? NO_HANDS;
  const rows = callRows.data?.hands ?? NO_HANDS;
  const groups = useMemo(() => factGroups({
    marks: markHands,
    wins: winHands,
    losses: lossHands,
    calls: callHands(called.data?.hands ?? [], rows),
    folds: foldHands,
  }), [markHands, winHands, lossHands, called.data, rows, foldHands]);
  const order = useMemo(() => factOrder(groups), [groups]);
  const callsPending = called.isPending || (ids.length > 0 && callRows.isPending);
  return {
    groups,
    order,
    pending: enabled && (marks.isPending || wins.isPending || losses.isPending || folds.isPending || callsPending),
    error: marks.error ?? wins.error ?? losses.error ?? folds.error ?? called.error ?? callRows.error,
  };
}
