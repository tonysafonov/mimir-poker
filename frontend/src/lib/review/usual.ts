/**
 * Review tab: how a session differed from the player's usual game (docs/specs/MODERN-UI.md ›
 * Review). A fixed set of General cells in three groups (preflop, postflop, showdown), each the
 * session's number from GET /api/general over the session (the matrix chain, which turns the
 * session into its date range) next to the same cell over the usual hands: the Stats tab's own
 * request, the filter without the session (lib/modern/matrix-params.ts, so its cached grid is
 * reused). The usual hands include the session; next to a career that is a small part. Pure.
 *
 * A frequency (a percent with a sample) gets the interval of its difference from usual
 * (lib/modern/compare.ts `rateChange`: Newcombe from two Wilson intervals). A difference is named
 * only when it is clear: the interval leaves out zero, both samples are at least
 * `COMPARE_THIN_SAMPLE` and the gap is at least `USUAL_MIN_GAP_POINTS`. Under the sample a row is
 * thin: no direction. Aggression is a ratio: two numbers, no interval. A direction says the number
 * moved, not that it moved the right way. Not checked against Hand2Note: chosen, all of it.
 */
import type { GeneralCell } from '@/lib/api-general';
import { cellNumber } from '@/lib/format';
import { COMPARE_THIN_SAMPLE, rateChange, sampleOfCell } from '@/lib/modern/compare';
import type { Interval } from '@/lib/spots/row';

/** Points between the session and the usual game before a difference is named. Not checked against Hand2Note: chosen. */
export const USUAL_MIN_GAP_POINTS = 3;
/**
 * Half-width of the differences chart, in points: one scale for every row, so a wide interval
 * shows a thin sample by itself; what reaches past it is cut at the edge. Not checked against
 * Hand2Note: chosen, wide enough for the usual session's clear differences.
 */
export const FOREST_AXIS_POINTS = 15;

export type UsualGroup = 'preflop' | 'postflop' | 'showdown';

export interface UsualStatDef {
  /** General cell id (lib/h2n-layout.ts). */
  id: string;
  caption: string;
  group: UsualGroup;
  /** A frequency with a sample, or a ratio (no interval). */
  kind: 'rate' | 'ratio';
  /**
   * An expression cell's denominator among its `inputs` (GET /api/general): the frequency's sample.
   * The cell's own `sample` is the largest input, which for W$SD is not the showdowns it divides by.
   */
  denominator?: string;
}

/** The block's stats, in their fixed order: a stat stays in its place from session to session. Stat names stay English (lib/i18n/README.md). */
export const USUAL_STATS: readonly UsualStatDef[] = [
  { id: 'summary.vpip.Total', caption: 'VPIP', group: 'preflop', kind: 'rate' },
  { id: 'summary.pfr.Total', caption: 'PFR', group: 'preflop', kind: 'rate' },
  { id: 'preflop.three_bet.Total', caption: '3-Bet', group: 'preflop', kind: 'rate' },
  { id: 'preflop.fold_to_3bet.Total', caption: 'Fold to 3-Bet', group: 'preflop', kind: 'rate' },
  { id: 'steal.steal.Total', caption: 'Steal', group: 'preflop', kind: 'rate' },
  { id: 'steal.vs_steal_fold.BB', caption: 'BB fold to steal', group: 'preflop', kind: 'rate' },
  { id: 'postflop.cbet.Flop', caption: 'C-bet flop', group: 'postflop', kind: 'rate' },
  { id: 'postflop.cbet.Turn', caption: 'C-bet turn', group: 'postflop', kind: 'rate' },
  { id: 'postflop.fold_to_cbet.Flop', caption: 'Fold to c-bet flop', group: 'postflop', kind: 'rate' },
  { id: 'postflop.donk.Flop', caption: 'Donk bet flop', group: 'postflop', kind: 'rate' },
  { id: 'postflop.afq.Flop', caption: 'AFq flop', group: 'postflop', kind: 'rate', denominator: 'any_action_hands' },
  { id: 'postflop.af.Flop', caption: 'Aggression flop', group: 'postflop', kind: 'ratio' },
  { id: 'postflop.wtsd.Total', caption: 'WTSD', group: 'showdown', kind: 'rate', denominator: 'flop_action_hands' },
  { id: 'postflop.wsd.Total', caption: 'W$SD', group: 'showdown', kind: 'rate', denominator: 'went_to_showdown' },
  { id: 'postflop.wwsf.Total', caption: 'WWSF', group: 'showdown', kind: 'rate', denominator: 'flop_action_hands' },
];

export const USUAL_GROUPS: readonly UsualGroup[] = ['preflop', 'postflop', 'showdown'];

export type UsualVerdict =
  /** Clearly higher or lower than usual. */
  | 'higher' | 'lower'
  /** Within what a session of this size moves by. */
  | 'usual'
  /** The session's sample is under `COMPARE_THIN_SAMPLE`: too few to tell. */
  | 'thin'
  /** Nothing to compare: no session number, no usual one (loading, no hands), or a ratio. */
  | 'none';

export interface UsualRow extends UsualStatDef {
  /** The session's number (0-100 for a rate); null without one. */
  value: number | null;
  sample: number | null;
  usual: number | null;
  usualSample: number | null;
  /** Session minus usual, points (a ratio: plain difference); null without both. */
  diff: number | null;
  /** 95% interval of the difference, points; rates only, null without two samples. */
  ci: Interval | null;
  verdict: UsualVerdict;
}

interface Num { value: number | null; sample: number | null }

function cellOf(cells: Readonly<Record<string, GeneralCell>> | null, def: UsualStatDef): Num | null {
  const cell = cells?.[def.id];
  if (!cell) return null;
  const v = cellNumber(cell);
  const input = def.denominator ? cell.inputs?.[def.denominator] : undefined;
  const sample = typeof input === 'number' ? input : sampleOfCell(cell);
  // No chance at it (0 / 0) is no number, not 0%
  return { value: Number.isFinite(v) && sample !== 0 ? v : null, sample };
}

export function usualVerdict(now: Num, usual: Num | null): UsualVerdict {
  if (now.value === null || !now.sample) return 'none';
  if (now.sample < COMPARE_THIN_SAMPLE) return 'thin';
  if (!usual || usual.value === null || !usual.sample) return 'none';
  const change = rateChange(now, usual);
  if (!change || change.direction === 'unclear' || Math.abs(change.value) < USUAL_MIN_GAP_POINTS) return 'usual';
  return change.direction === 'up' ? 'higher' : 'lower';
}

/**
 * The block's rows in `USUAL_STATS` order; a stat the session's grid lacks is left out. `usual`
 * null: still loading or failed; the rows keep the session's numbers, a thin one still says so.
 */
export function usualRows(
  session: Readonly<Record<string, GeneralCell>>,
  usual: Readonly<Record<string, GeneralCell>> | null,
): UsualRow[] {
  return USUAL_STATS.flatMap((def): UsualRow[] => {
    const now = cellOf(session, def);
    if (!now) return [];
    const then = cellOf(usual, def);
    const diff = now.value !== null && then?.value != null ? now.value - then.value : null;
    if (def.kind === 'ratio') {
      return [{ ...def, ...now, usual: then?.value ?? null, usualSample: then?.sample ?? null, diff, ci: null, verdict: 'none' }];
    }
    const thin = now.value !== null && now.sample !== null && now.sample > 0 && now.sample < COMPARE_THIN_SAMPLE;
    const verdict: UsualVerdict = usual === null ? (thin ? 'thin' : 'none') : usualVerdict(now, then);
    const change = then && now.value !== null && then.value !== null ? rateChange(now, then) : null;
    return [{ ...def, ...now, usual: then?.value ?? null, usualSample: then?.sample ?? null, diff, ci: change?.ci ?? null, verdict }];
  });
}

/** The clear differences, in the block's order: the line on top ("VPIP ↑ PFR ↑"). */
export const clearDifferences = (rows: readonly UsualRow[]) => rows.filter((r) => r.verdict === 'higher' || r.verdict === 'lower');

/** Where a difference sits on the chart, 0-100 % of its width; cut at the edges. */
export function forestPosition(points: number, axis: number = FOREST_AXIS_POINTS): number {
  const p = 50 + (points / axis) * 50;
  return Math.min(Math.max(p, 0), 100);
}

/** The interval on the chart: its ends (0-100 %) and whether each end was cut at the edge. */
export function forestSpan(ci: Interval, axis: number = FOREST_AXIS_POINTS): { from: number; to: number; cutLow: boolean; cutHigh: boolean } {
  return { from: forestPosition(ci[0], axis), to: forestPosition(ci[1], axis), cutLow: ci[0] < -axis, cutHigh: ci[1] > axis };
}
