/**
 * Spot Review as a model: which spot the filter holds, its figures against folding and the norm or,
 * for a stat opened from the Focus checklist, against the field, the frequency bars, the price of a call
 * against a typical open, and starting work on the spot.
 *
 * Mimir Poker's own analytics, not checked against Hand2Note. The money is the spot tree's, the
 * fold baseline Focus's (lib/focus/fold-cost.ts); nothing here changes a stat. A number that can't
 * be worked out stays null and the screen leaves it out. Pure (no React).
 */
import { t } from '@/lib/i18n';
import type { HandSummary } from '@/lib/api';
import { readableField } from '@/lib/focus/checklist';
import { normName } from '@/lib/focus/field-money';
import { FOLD_BASELINE_BB, FOLD_BASELINE_SB, foldBaseline, foldBaselines, vsFold } from '@/lib/focus/fold-cost';
import { fieldView, frequencyView, type FrequencyView } from '@/lib/focus/lines';
import { FOCUS_MIN_DECISIONS } from '@/lib/focus/rank';
import type { SpotNode, SpotNorm, SpotOverlap, SpotTreeResponse, SpotView } from '@/lib/focus/types';
import { bb100, grouped, moneyTone } from '@/lib/format';
import { isSpotStep, type ModernFilter } from '@/lib/modern/filter';
import type { SessionType } from '@/lib/players/types';
import type { HandGroup, HandGroups } from '@/lib/reports/hand-groups';
import type { SplitRow, Step } from '@/lib/reports/types';
import { bandText, normHint, spotSampleState, type Interval, type SpotFigure } from '@/lib/spots/row';
import { addSpot, isOpenSpot, nextSpotId, resumeWork, shownName, situationSteps, startWork } from '@/lib/spots/saved';
import type { SavedSpot, SavedSpotsDoc } from '@/lib/spots/types';

/** Spots the pick list shows. Not checked against Hand2Note: chosen: a short list to pick from. */
export const SPOT_PICK_SIZE = 5;

/** Most expensive hands listed. Not checked against Hand2Note: chosen: what one review reads. */
export const EXPENSIVE_HANDS = 10;

/** Opens needed before one is called typical. Not checked against Hand2Note: chosen: under this a median is a few hands. */
export const TYPICAL_OPEN_MIN_HANDS = 10;

const EV_BAND_DIGITS = 1;
const NO_VALUE: SpotFigure = { text: '--', band: null, tone: 'subtle' };

// ── The spot in the filter ────────────────────────────────────────────────────────────────

/** The tree's row a filter stands on: `key` is the top-level key of `view`. */
export interface SpotAnchor {
  view: SpotView;
  key: string;
}

/** The situations at the player's first preflop action: the only `faced` steps the tree has a row for. */
const HAND_START_ROWS: ReadonlySet<string> = new Set([
  'unopened', 'one_limp', 'two_plus_limps', 'posted_blind', 'open_raise', 'open_raise_3bet',
  'raise_and_call', 'raise_and_calls', 'open_raise_allin', 'limp_and_raise', 'open_complete',
]);

/** Whether the filter names a spot: a decision, or how preflop ended. Positions alone are a pick list's narrowing. */
export function hasSpot(steps: readonly Step[]): boolean {
  return steps.some((s) => isSpotStep(s) || s.k === 'pot');
}

/**
 * The tree's row for these steps, or null when none says it: a spot further into the hand. The other
 * plain steps stay in the tree's chain, so that row holds exactly the filter's hands.
 */
export function spotAnchor(steps: readonly Step[]): SpotAnchor | null {
  const spotSteps = steps.filter(isSpotStep);
  if (spotSteps.length > 1) return null;
  const [only] = spotSteps;
  if (only) return only.k === 'faced' && only.street === 'preflop' && HAND_START_ROWS.has(only.a) ? { view: 'start', key: only.a } : null;
  const pot = steps.find((s) => s.k === 'pot');
  return pot?.k === 'pot' && pot.v.length === 1 ? { view: 'pot', key: pot.v[0] } : null;
}

export function anchorNode(tree: SpotTreeResponse, anchor: SpotAnchor): SpotNode | null {
  return tree.nodes.find((n) => n.parent === null && n.key === anchor.key) ?? null;
}

/**
 * The key of the stat a filter stands on: its only spot step, when that is a `row`. A stat cuts
 * across the tree's rows, so `spotAnchor` has none for it; the tree lists it among its overlaps.
 */
export function spotRowKey(steps: readonly Step[]): string | null {
  const [only, ...more] = steps.filter(isSpotStep);
  return only?.k === 'row' && more.length === 0 ? only.key : null;
}

/** The overlap of that stat; null when the tree has none (no chances, or a stat it doesn't list). */
export function overlapOf(tree: SpotTreeResponse, key: string): SpotOverlap | null {
  return tree.overlaps.find((o) => o.key === key) ?? null;
}

/** The seats of a node with hands in them, from the tree's `pos` level. */
function seatsOf(tree: SpotTreeResponse, node: SpotNode): SpotNode[] {
  return tree.nodes.filter((n) => n.parent === node.id && n.dim === 'pos' && n.hands > 0);
}

// ── Figures ───────────────────────────────────────────────────────────────────────────────

const holdsZero = (ci: Interval | null) => ci !== null && ci[0] <= 0 && ci[1] >= 0;

function figureOf(value: number | null, ci: Interval | null, hands: number): SpotFigure {
  if (value === null) return NO_VALUE;
  const state = spotSampleState(hands);
  const tone = state === 'none' || state === 'thin' ? 'subtle' : holdsZero(ci) ? 'plain' : moneyTone(value, 2);
  return { text: bb100(value), band: bandText(ci, EV_BAND_DIGITS), tone };
}

export interface ReviewFigures {
  /** bb/100; null = not worked out. */
  baseline: number | null;
  fold: SpotFigure | null;
  ev: SpotFigure;
  /** The norm's EV, named by its source; null without a norm. */
  norm: NormFigure | null;
  vs_fold: SpotFigure | null;
}

export interface NormFigure {
  label: string;
  hint: string;
  figure: SpotFigure;
}

function normFigure(norm: SpotNorm | null): NormFigure | null {
  if (norm === null) return null;
  return {
    label: t('{name} EV', { name: normName(norm.source) }),
    hint: normHint(norm),
    figure: { text: bb100(norm.ev_bb100), band: bandText(norm.ci, EV_BAND_DIGITS), tone: 'plain' },
  };
}

export function reviewFigures(tree: SpotTreeResponse, node: SpotNode): ReviewFigures {
  const ev = figureOf(node.ev_bb100, node.ev_ci, node.hands);
  const norm = normFigure(node.norm);
  const baseline = foldBaselines(tree).get(node.id) ?? null;
  if (baseline === null) return { baseline, fold: null, ev, norm, vs_fold: null };
  const fold: SpotFigure = { text: bb100(baseline), band: null, tone: 'plain' };
  const diff = vsFold(node, baseline);
  return { baseline, fold, ev, norm, vs_fold: diff && figureOf(diff.value, diff.ci, node.hands) };
}

/** Without a tree row the spot's own EV stands alone, with no interval. */
export function plainFigures(ev: number | null, hands: number): ReviewFigures {
  return { baseline: null, fold: null, ev: figureOf(ev, null, hands), norm: null, vs_fold: null };
}

export interface RowFigures {
  chances: SpotFigure;
  you: SpotFigure;
  field: SpotFigure;
  /** Over every chance, not only the hands where he took the action. */
  ev: SpotFigure;
}

function rateFigure(view: FrequencyView, thin: boolean): SpotFigure {
  return { text: view.text, band: view.band, tone: thin ? 'subtle' : 'plain' };
}

/** A stat's figures, from the tree's overlap: the numbers of its row on the Focus checklist. */
export function rowFigures(tree: SpotTreeResponse, row: SpotOverlap): RowFigures {
  const thin = row.opps < FOCUS_MIN_DECISIONS;
  const you = frequencyView(row);
  const field = fieldView(readableField(row.field, tree.rules));
  return {
    chances: { text: grouped(row.opps), band: null, tone: thin ? 'subtle' : 'plain' },
    you: you ? rateFigure(you, thin) : NO_VALUE,
    field: field ? rateFigure(field, thin) : NO_VALUE,
    ev: figureOf(row.ev_bb100, row.ev_ci, row.opps),
  };
}

// ── Frequencies ───────────────────────────────────────────────────────────────────────────

export interface FrequencyBar {
  key: string;
  label: string;
  /** 0-100. */
  own: number;
  own_text: string;
  field: number | null;
  field_text: string | null;
  thin: boolean;
  /** Lines for the row's tooltip. */
  details: string[];
}

/** The node's actions; a field covering too little of the sample isn't drawn. */
export function frequencyBars(tree: SpotTreeResponse, node: SpotNode): FrequencyBar[] {
  return node.actions.flatMap((action) => {
    const own = frequencyView(action);
    if (action.pct === null || own === null) return [];
    const field = readableField(action.field, tree.rules);
    const fieldText = fieldView(field);
    return [{
      key: action.key,
      label: action.label,
      own: action.pct,
      own_text: own.text,
      field: field?.pct ?? null,
      field_text: fieldText?.text ?? null,
      thin: own.thin,
      details: [t('You: {sample}', { sample: `${own.sample}${own.band ? `, ${own.band}` : ''}` }), ...(fieldText ? [fieldText.hint] : [])],
    }];
  });
}

// ── The price of a call ───────────────────────────────────────────────────────────────────

export interface OpenPrice {
  open_bb: number;
  call_bb: number;
  pot_bb: number;
  /** Equity a call needs, 0-100. */
  needed: number;
  /** Opens the typical one was read from. */
  opens: number;
}

/** The raise in front of the player, to the amount raised to. */
function openOf(hand: Pick<HandSummary, 'preflop_actions'>): number | null {
  const raise = hand.preflop_actions.find((a) => a.a === 'R');
  return raise && !raise.h && raise.v ? raise.v : null;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Whether the small blind made the raise, so it isn't dead money. Only the big blind can face that;
 * null when the filter leaves it open.
 */
function raiserInBlind(steps: readonly Step[], seat: string): boolean | null {
  if (seat === 'BBHU') return true;
  const raiser = steps.find((s) => s.k === 'raiser');
  if (raiser?.k !== 'raiser') return seat === 'BB' ? null : false;
  const blind = raiser.v.map((p) => p === 'SB' || p === 'SBHU');
  if (blind.every(Boolean)) return true;
  return blind.some(Boolean) ? null : false;
}

/**
 * What a call costs against the median open of `hands`: call / (pot + call), blinds in bb as the
 * fold baseline counts them. No rake, no later street. Arithmetic on stated amounts, not a norm. For one seat
 * facing one open in a cash game; anything else is null.
 */
export function openPrice(tree: SpotTreeResponse, node: SpotNode, steps: readonly Step[], hands: readonly HandSummary[]): OpenPrice | null {
  if (tree.session_type !== 'cash' || node.key !== 'open_raise') return null;
  const seats = seatsOf(tree, node);
  if (seats.length !== 1 || seats[0].key === 'other') return null;
  const seat = seats[0].key;
  const inBlind = raiserInBlind(steps, seat);
  const opens = hands.flatMap((h) => openOf(h) ?? []);
  if (inBlind === null || opens.length < TYPICAL_OPEN_MIN_HANDS) return null;
  const open = median(opens);
  const big = -FOLD_BASELINE_BB / 100;
  const small = -FOLD_BASELINE_SB / 100;
  const pot = open + big + (inBlind ? 0 : small);
  const call = open + foldBaseline(seat) / 100;
  if (call <= 0) return null;
  return { open_bb: open, call_bb: call, pot_bb: pot, needed: (call / (pot + call)) * 100, opens: opens.length };
}

// ── Hand groups ───────────────────────────────────────────────────────────────────────────

/** Under the fold baseline when there is one, else under the report's own line. */
export function worseThanFolding(group: HandGroup, groups: HandGroups, baseline: number | null): boolean {
  if (baseline === null) return groups.below.includes(group);
  return group.ev_bb100 !== null && group.ev_bb100 < baseline;
}

/** Hands per row key of a report over one more step. */
export function handsByKey(rows: readonly SplitRow[] | undefined): Map<string, number> {
  return new Map((rows ?? []).map((r) => [r.key, r.values.hands ?? 0]));
}

// ── Work on this ──────────────────────────────────────────────────────────────────────────

export function savedSituation(doc: SavedSpotsDoc, f: ModernFilter, session: SessionType): SavedSpot | undefined {
  return doc.spots.find((s) => s.session_type === session && isOpenSpot(f, s));
}

/** The name a new saved spot gets: the situation it saves (the pills, then the spot pill), labels included. */
export function spotName(f: ModernFilter): string {
  return shownName(f);
}

/** Start work on the filter's spot, saving it first if needed. The document unchanged when it is in progress already. */
export function workOnSpot(doc: SavedSpotsDoc, f: ModernFilter, session: SessionType, now: Date): SavedSpotsDoc {
  const saved = savedSituation(doc, f, session);
  if (saved?.work?.status === 'active') return doc;
  if (saved) return saved.work ? resumeWork(doc, saved.id) : startWork(doc, saved.id, now);
  const added = addSpot(doc, { name: spotName(f), steps: situationSteps(f), session_type: session }, now);
  return startWork(added, nextSpotId(doc), now);
}
