/**
 * Review tab: the session's result in a few numbers and its hands as facts (docs/specs/MODERN-UI.md
 * › Review). The hands come in groups that say only what happened, never how well it was played:
 * the player's own marks, the biggest wins, the biggest losses, the biggest calls and the biggest
 * folds. Each group holds a few hands; a hand is listed once, in the first group that has it (marks,
 * wins, losses, calls, folds), and a group with no hand is left out. Pure.
 *
 * The groups follow Home's record hands (backend app/career.py: biggest pot, biggest loss, a call,
 * a fold) over one session: cash by money, tournaments by big blinds. Our own definitions, nothing
 * to match in Hand2Note:
 * - wins / losses: the most won / lost (`won_usd`, tournaments `won_bb`);
 * - calls: the player's largest single call of a hand (GET /api/hands/biggest-calls);
 * - folds: the most lost in a hand lost without a showdown, that is folded: what was put in before
 *   the fold.
 */
import type { HandListParams, HandSummary } from '@/lib/api';
import { targetOf } from '@/lib/players/target';
import type { ReportQuery } from '@/lib/reports/types';
import type { SessionRow } from '@/lib/sessions/types';
import { sessionCurrency } from './days';
import { moneyTone } from '@/lib/format';
import type { BiggestCall, BiggestCallsParams } from './types';

/** Hands per group. Not checked against Hand2Note: chosen, about what one look takes in. */
export const FACT_GROUP_SIZE = 3;
/**
 * Hands asked for per list: more than a group shows, so a group still fills after the hands listed
 * in an earlier group leave it. Not checked against Hand2Note: chosen.
 */
export const FACT_FETCH = 3 * FACT_GROUP_SIZE;
/** Marks listed at most. Not checked against Hand2Note: chosen. */
export const FACT_MARKS_MAX = 8;
/**
 * A win, loss, call or fold smaller than this, in big blinds, is not listed: the blinds and small
 * pots of a short session say nothing. Not checked against Hand2Note: chosen.
 */
export const FACT_MIN_BB = 5;

/**
 * Under this many hands the session's header says the result can't say much about the play. Not
 * checked against Hand2Note: chosen: a few hundred hands is about one sitting of one table.
 */
export const SESSION_FEW_HANDS = 200;

export type FactGroupId = 'marks' | 'wins' | 'losses' | 'calls' | 'folds';
/** The order of the groups, on screen and when a hand is in several. */
export const FACT_GROUPS: readonly FactGroupId[] = ['marks', 'wins', 'losses', 'calls', 'folds'];

export interface FactHand {
  hand: HandSummary;
  group: FactGroupId;
  /** The hand's biggest call, when it was listed for it. */
  call?: Pick<BiggestCall, 'call_bb' | 'street'>;
}

export interface FactGroup {
  id: FactGroupId;
  hands: FactHand[];
}

/** A hand of the list: a hand can be listed once per marked player. */
export const lookKey = (h: Pick<HandSummary, 'id' | 'player_id'>) => `${h.id}:${h.player_id ?? ''}`;

export type FactListId = 'marks' | 'wins' | 'losses' | 'folds';

/** The hand-list requests over the filter's chain: marks, wins, losses, folds. */
export function factParams(q: ReportQuery): Record<FactListId, HandListParams> {
  const base = { page: 1, chain: q.chain, ...targetOf(q) };
  const sort = q.session_type === 'tournament' ? 'won_bb' : 'won_usd';
  return {
    marks: { ...base, per_page: FACT_MARKS_MAX, marked: true, sort: 'played_at', order: 'asc' },
    wins: { ...base, per_page: FACT_FETCH, result: 'won', sort, order: 'desc' },
    losses: { ...base, per_page: FACT_FETCH, result: 'lost', sort, order: 'asc' },
    folds: { ...base, per_page: FACT_FETCH, result: 'lost', stat_flag: ['!went_to_showdown'], sort, order: 'asc' },
  };
}

/** The biggest-calls request over the filter's chain. */
export function callsParams(q: ReportQuery): BiggestCallsParams {
  return { limit: FACT_FETCH, chain: q.chain, ...targetOf(q) };
}

/** The rows of the biggest calls, in the calls' order; a call whose row is missing is left out. */
export function callHands(calls: readonly BiggestCall[], rows: readonly HandSummary[]): { hand: HandSummary; call: BiggestCall }[] {
  const byKey = new Map(rows.map((r) => [lookKey(r), r]));
  return calls.flatMap((c) => {
    const hand = byKey.get(lookKey({ id: c.hand_id, player_id: c.player_id }));
    return hand ? [{ hand, call: c }] : [];
  });
}

export interface FactInputs {
  marks: readonly HandSummary[];
  wins: readonly HandSummary[];
  losses: readonly HandSummary[];
  calls: readonly { hand: HandSummary; call: BiggestCall }[];
  folds: readonly HandSummary[];
}

/**
 * The groups as the screen shows them: in `FACT_GROUPS` order, each with up to `size` hands that
 * pass `FACT_MIN_BB` and are not in an earlier group; marks always count, up to
 * `FACT_MARKS_MAX`, in played order. Empty groups are left out.
 */
export function factGroups(inputs: FactInputs, size: number = FACT_GROUP_SIZE): FactGroup[] {
  const seen = new Set<string>();
  const take = (id: FactGroupId, items: readonly FactHand[], max: number): FactGroup => {
    const hands: FactHand[] = [];
    for (const item of items) {
      if (hands.length >= max) break;
      const key = lookKey(item.hand);
      if (seen.has(key)) continue;
      seen.add(key);
      hands.push(item);
    }
    return { id, hands };
  };
  const plain = (group: FactGroupId, list: readonly HandSummary[], keep: (h: HandSummary) => boolean) =>
    list.filter(keep).map((hand): FactHand => ({ hand, group }));
  const groups = [
    take('marks', plain('marks', inputs.marks, () => true), FACT_MARKS_MAX),
    take('wins', plain('wins', inputs.wins, (h) => h.won_bb >= FACT_MIN_BB), size),
    take('losses', plain('losses', inputs.losses, (h) => h.won_bb <= -FACT_MIN_BB), size),
    take('calls', inputs.calls.filter((c) => c.call.call_bb >= FACT_MIN_BB)
      .map(({ hand, call }): FactHand => ({ hand, group: 'calls', call: { call_bb: call.call_bb, street: call.street } })), size),
    take('folds', plain('folds', inputs.folds, (h) => h.won_bb <= -FACT_MIN_BB), size),
  ];
  return groups.filter((g) => g.hands.length > 0);
}

/** Every listed hand in the shown order, for stepping through them and for the graph's marks. */
export const factOrder = (groups: readonly FactGroup[]): FactHand[] => groups.flatMap((g) => g.hands);

/** The hand before or after one in the list; the same hand at either end, or once it has left the list. */
export function neighbourHand(list: readonly FactHand[], hand: HandSummary, step: 1 | -1): HandSummary {
  const i = list.findIndex((x) => lookKey(x.hand) === lookKey(hand));
  return i < 0 ? hand : list[i + step]?.hand ?? hand;
}

export interface ResultBrief {
  currency?: string | null;
  result: number | null;
  ev: number | null;
  /** Result minus all-in EV: what the cards added or took on all-ins. */
  luck: number | null;
  resultBb: number;
  evBb: number;
}

/** Money or chips as the row states them (cash money, a tournament list chips). */
export function resultBrief(row: Pick<SessionRow, 'won' | 'won_ev' | 'won_bb' | 'won_ev_bb'>): ResultBrief {
  return { result: row.won, ev: row.won_ev, luck: row.won === null || row.won_ev === null ? null : row.won - row.won_ev, resultBb: row.won_bb, evBb: row.won_ev_bb };
}

export type LuckWords = 'below' | 'above' | 'even';

/**
 * The cards' part of a result, in words: all-ins that ran below or above their equity, or at it
 * (what rounds to zero cents or chips). Luck, never skill: the screen calls it the cards.
 */
export function luckWords(luck: number, digits = 2): LuckWords {
  const tone = moneyTone(luck, digits);
  return tone === 'neg' ? 'below' : tone === 'pos' ? 'above' : 'even';
}

/** The listed sessions together, in the rows' unit. */
export function scopeBrief(rows: readonly SessionRow[]): ResultBrief {
  const sum = (pick: (r: SessionRow) => number) => rows.reduce((t, r) => t + pick(r), 0);
  const currency = sessionCurrency(rows);
  return {
    currency,
    ...resultBrief({
      won: currency ? sum((r) => r.won ?? 0) : null,
      won_ev: currency ? sum((r) => r.won_ev ?? 0) : null,
      won_bb: sum((r) => r.won_bb),
      won_ev_bb: sum((r) => r.won_ev_bb),
    }),
  };
}
