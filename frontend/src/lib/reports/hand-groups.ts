/**
 * Hand groups (components/reports/HandGroupReport.tsx): the page's hands by what the player held,
 * before the flop (the Preflop Hand Categories rows) or at the decision (the Flop / Turn / River
 * Hand rows), ordered by Action Profit with a line where it turns negative. Action Profit counts
 * the decision against folding at that point, so a group under 0 did worse than folding there.
 *
 * Reads the existing split rows and changes no number. Only known hole cards are in these rows.
 * Pure; tests in tests/hand-groups.test.ts.
 */
import { st, t } from '@/lib/i18n';
import { HV_CATEGORY_LABELS, isHvKey, type HvKey } from '@/lib/hv-color';
import type { ActionItem, HandListParams, HandSummary } from '@/lib/api';
import { targetOf } from '@/lib/players/target';
import type { ReportQuery, SpotKind, SplitRow, SplitType, Step, Street } from './types';

/** Hands a group needs to be listed. Not checked against Hand2Note: chosen: counts up to about 35 still read as thin in a hand-group table, and a group's profit swings on a few hands below that. */
export const HAND_GROUP_MIN_HANDS = 35;

/** Hands the list of a group shows. Not checked against Hand2Note: chosen: about what one review session reads from a group. */
export const HAND_GROUP_LIST_SIZE = 10;

/** Latest hands of a group the lines are read from. Not checked against Hand2Note: chosen: the most one hand list page holds (backend `per_page`). */
export const HAND_GROUP_LINES_READ = 200;

export const WORSE_THAN_FOLDING = t('Worse than folding');
export const WORSE_THAN_FOLDING_HINT = t('Under this line the decision did worse than folding would have, on these hands. A sign to look at, not a verdict.');

export type HandGroupKind = 'preflop' | 'made';
export type PostflopStreet = Exclude<Street, 'preflop'>;

const MADE_SPLITS: Record<PostflopStreet, SplitType> = { flop: 'flop_hand', turn: 'turn_hand', river: 'river_hand' };

export function groupSplitType(kind: HandGroupKind, street: PostflopStreet): SplitType {
  return kind === 'preflop' ? 'preflop_category' : MADE_SPLITS[street];
}

/** The preflop categories in words; the row's own notation stays beside them. */
const PREFLOP_WORDS: Record<string, string> = {
  'TT-AA': t('Big pairs'),
  '22-99': t('Pairs below tens'),
  'A2s-A9s': t('Suited aces'),
  'A2o-A9o': t('Offsuit aces'),
  '32s-T9s': t('Suited connectors'),
  '32o-T9o': t('Offsuit connectors'),
  '42s-J9s': t('Suited one-gappers'),
  '42o-J9o': t('Offsuit one-gappers'),
};

// Expand poker shorthand where it adds information to the short caption.
const MADE_WORDS: Partial<Record<HvKey, string>> = {
  three_kind: t('Set or trips'),
  overpair: t('Pocket pair over the board'),
  top_pair: t('Top pair with any kicker'),
  combo_draw: t('Flush and straight draws'),
  inside_draw: t('Inside straight draw'),
  board_plays: t('The board makes the best hand'),
  other: t('Fits no other group'),
};

export function madeHandWords(key: string): string | null {
  return isHvKey(key) ? MADE_WORDS[key] ?? st(HV_CATEGORY_LABELS[key]) : null;
}

export interface HandGroup {
  key: string;
  /** The group in words. */
  name: string;
  /** The report's own short name. */
  caption: string;
  /** Hand-value key for a colour swatch (support only); null for a preflop group. */
  value_key: string | null;
  hands: number;
  /** Of the spot's hands (`handGroups`' `spotHands`, else the hands in every group), 0-1. */
  share: number;
  ap_bbh: number | null;
  ap_sample: number | null;
  ev_bb100: number | null;
  /** The step that narrows to this group. */
  step: Step;
}

function groupOf(row: SplitRow, total: number): HandGroup {
  const value_key = row.filter.k === 'hv' ? (row.filter.cats[0] ?? row.key) : null;
  const words = value_key === null ? PREFLOP_WORDS[row.caption] : madeHandWords(value_key);
  const caption = st(row.caption);
  const hands = row.values.hands ?? 0;
  return {
    key: row.key,
    name: words ?? caption,
    caption,
    value_key,
    hands,
    share: total > 0 ? hands / total : 0,
    ap_bbh: row.values.ap_bbh ?? null,
    ap_sample: row.values.ap_n ?? null,
    ev_bb100: row.values.ev_bb100 ?? null,
    step: row.filter,
  };
}

/**
 * What Action Profit can say on this page: `rated` the groups have one; `fold` the decision is the
 * fold itself, so every group sits at 0 and the line means nothing; `none` no decision to rate.
 */
export type ProfitState = 'rated' | 'fold' | 'none';

export interface HandGroups {
  state: ProfitState;
  /** At least as good as folding, best first. On `none` and `fold`: every listed group by hands. */
  above: HandGroup[];
  /** Worse than folding, the closest to 0 first. */
  below: HandGroup[];
  /** Enough hands, but no Action Profit in a rated report. */
  unrated: HandGroup[];
  /** Groups under the sample rule. */
  hidden: { groups: number; hands: number };
  /** Hands in every group, the hidden ones too. */
  total_hands: number;
  /** The spot's hands in no group (e.g. unknown cards or other decisions); 0 when the spot's count isn't given. */
  outside: number;
  /** What `share` is of: the spot's hands, else the hands in every group. */
  share_base: number;
}

const byHands = (a: HandGroup, b: HandGroup) => b.hands - a.hands;
const byProfit = (a: HandGroup, b: HandGroup) => (b.ap_bbh as number) - (a.ap_bbh as number);

/**
 * The rows of one report as groups. `kind`: the page's category (`SpotResponse.kind`). `spotHands`:
 * the hands the report reads (`SplitResponse.total_hands`): the shares are of them, so a group's
 * share reads as a share of the spot like every other number of the card, and the hands in no group
 * are counted in `outside`. On a decision the base can include other actions.
 */
export function handGroups(
  rows: readonly SplitRow[],
  kind: SpotKind | undefined,
  minHands: number = HAND_GROUP_MIN_HANDS,
  spotHands?: number,
): HandGroups {
  const total_hands = rows.reduce((sum, r) => sum + (r.values.hands ?? 0), 0);
  const share_base = Math.max(spotHands ?? 0, total_hands);
  const outside = spotHands === undefined ? 0 : Math.max(0, spotHands - total_hands);
  const all = rows.map((r) => groupOf(r, share_base));
  const listed = all.filter((g) => g.hands >= minHands);
  const small = all.filter((g) => g.hands < minHands);
  const hidden = { groups: small.length, hands: small.reduce((sum, g) => sum + g.hands, 0) };
  const state: ProfitState = kind === 'hero_fold' ? 'fold' : all.some((g) => g.ap_bbh !== null) ? 'rated' : 'none';
  const base = { hidden, total_hands, outside, share_base };
  if (state !== 'rated') return { state, above: [...listed].sort(byHands), below: [], unrated: [], ...base };
  const rated = listed.filter((g) => g.ap_bbh !== null).sort(byProfit);
  return {
    state,
    above: rated.filter((g) => (g.ap_bbh as number) >= 0),
    below: rated.filter((g) => (g.ap_bbh as number) < 0),
    unrated: listed.filter((g) => g.ap_bbh === null).sort(byHands),
    ...base,
  };
}

/** The steps that move the page's decision. */
const SPOT_KINDS: readonly Step['k'][] = ['row', 'next', 'faced', 'betsize', 'line'];

/** Hand-start rows whose `faced` hit is the player's own action: nothing follows it to pick. */
const OWN_ACTION_ROWS: ReadonlySet<string> = new Set(['unopened', 'posted_blind']);

/** What a page ending on a raise he faced can go on to. A fold is left out: it has nothing to set against folding. */
const DECISIONS: readonly { a: 'call' | 'raise'; label: string }[] = [{ a: 'call', label: 'Call' }, { a: 'raise', label: 'Raise' }];

/**
 * The steps that give a page a decision to rate, when it ends on what the player faced: a spot opened
 * from Focus or the tree stops there, and has no Action Profit until one of his actions is picked.
 */
export function decisionSteps(chain: readonly Step[], kind: SpotKind | undefined): Step[] {
  const faced = [...chain].reverse().find((s) => SPOT_KINDS.includes(s.k));
  if (kind !== 'villain' || faced?.k !== 'faced' || OWN_ACTION_ROWS.has(faced.a)) return [];
  return DECISIONS.map(({ a, label }) => ({ k: 'next', street: faced.street, a, label }));
}

/**
 * A group's step as a narrower filter: a group of hole cards goes inside a `cells` selection already
 * there, because the filter holds one such step and would otherwise widen to the whole group.
 */
export function narrowedGroupStep(steps: readonly Step[], step: Step): Step {
  if (step.k !== 'cells') return step;
  const own = steps.find((s) => s.k === 'cells');
  if (own?.k !== 'cells') return step;
  const inside = own.v.filter((cell) => step.v.includes(cell));
  return inside.length > 0 ? { ...own, v: inside } : step;
}

/** The list request of a group: the latest hands, read in order of line (`handsByLine`). */
export function groupHandsParams(q: ReportQuery, step: Step): HandListParams {
  return {
    page: 1,
    per_page: HAND_GROUP_LINES_READ,
    sort: 'played_at',
    order: 'desc',
    chain: [...q.chain, step],
    ...targetOf(q),
  };
}

const ACTION_WORDS: Record<string, string> = { R: t('Raise'), B: t('Bet'), C: t('Call'), X: t('Check'), F: t('Fold') };

const heroActions = (items: readonly ActionItem[] | undefined) => (items ?? []).filter((a) => a.h).map((a) => a.a);

type LineActions = Pick<HandSummary, 'preflop_actions' | 'flop_actions' | 'turn_actions' | 'river_actions'>;

/** The player's own actions street by street: `key` compares lines, `label` reads "Raise / Bet / Check, Call". */
export function handLine(hand: LineActions): { key: string; label: string } {
  const streets = [hand.preflop_actions, hand.flop_actions, hand.turn_actions, hand.river_actions].map(heroActions);
  const label = streets
    .filter((acts) => acts.length > 0)
    .map((acts) => acts.map((a) => ACTION_WORDS[a] ?? a).join(', '))
    .join(' / ');
  return { key: streets.map((acts) => acts.join('')).join('|'), label: label || t('No action') };
}

export interface HandLine<H> {
  key: string;
  label: string;
  /** Hands of the line among the hands read. */
  count: number;
  /** The ones picked to read, latest first. */
  hands: H[];
}

/**
 * Hands to read, by line rather than by loss: the lines by how often they came up, one hand of each
 * in turn until `limit`, so the common lines fill up and a rare line still gets its one hand.
 * `hands` in list order (latest first).
 */
export function handsByLine<H extends LineActions>(hands: readonly H[], limit: number = HAND_GROUP_LIST_SIZE): HandLine<H>[] {
  const lines = new Map<string, { key: string; label: string; all: H[] }>();
  for (const hand of hands) {
    const { key, label } = handLine(hand);
    const line = lines.get(key);
    if (line) line.all.push(hand);
    else lines.set(key, { key, label, all: [hand] });
  }
  const ordered = [...lines.values()].sort((a, b) => b.all.length - a.all.length || a.key.localeCompare(b.key));
  const picked = ordered.map(() => 0);
  let left = Math.min(limit, hands.length);
  for (let round = 0; left > 0; round += 1) {
    ordered.forEach((line, i) => {
      if (left > 0 && round < line.all.length) {
        picked[i] += 1;
        left -= 1;
      }
    });
  }
  return ordered
    .map((line, i) => ({ key: line.key, label: line.label, count: line.all.length, hands: line.all.slice(0, picked[i]) }))
    .filter((line) => line.hands.length > 0);
}
