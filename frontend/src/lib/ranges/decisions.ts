/**
 * The decision grid of the Ranges tab (docs/specs/MODERN-UI.md "Ranges"): for the spot in the
 * filter, how each starting hand's decisions split into fold / call / raise (check / bet where the
 * spot has them). Mimir Poker's own reading: every number is a POST /api/reports/preflop-range
 * count, read once for the spot and once per decision with the decision's step after it; a share
 * is one count over the other, nothing is computed on the backend for it.
 *
 * Where the filter stands (`rangePlan`):
 *
 * - The last spot step is the hand-start "Unopened" situation (`faced preflop unopened`): its hit is
 *   the player's own first action, so no `next` step can follow it. The decision is read with the
 *   quick filters Raise 1st In (P02) and Limp (P22) after it; the fold is what is left of each
 *   hand's count. Their totals are the Spots tree's lines for the same node (fold / call / raise).
 *   Not checked against Hand2Note: chosen: a check there (straddle pots) would count with the folds.
 * - "Posted Blind" (the other hand-start situation whose hit is his own action): no step splits
 *   it: `unsplit`.
 * - An opponent's action ends the filter (spot kind `villain`): the first Next Actions group is the
 *   decision (as the Spots card reads it, `ownDecision`); each row's step is pushed after the
 *   filter. Hands of the spot with no decision of his in that group are `rest`.
 * - The filter ends on his own action (`hero_*`): every hand took it; `own_action` with the steps
 *   one decision back.
 * - Anything else (no spot step, a hand value, a session): `none`, the grid counts hands.
 *
 * Pure; tests in tests/range-decisions.test.ts.
 */
import { t } from '@/lib/i18n';
import { tokenAlpha } from '@/lib/chart-theme';
import { LINE_MIN_SAMPLE } from '@/lib/focus/lines';
import { grouped, handCount, moneyTone, pct, plural } from '@/lib/format';
import { isSpotStep } from '@/lib/modern/filter';
import { ALL_CLASSES } from '@/lib/reports/range-grid';
import type { SpotKind, SplitRow, Step, Street } from '@/lib/reports/types';
import { decisionGroups, streetName, verbName, type Verb } from '@/lib/spots/decisions';

/**
 * Hands of a starting hand under which its split is drawn faded and its money is not coloured: the
 * same count under which the Spots card calls a line's frequency thin (`LINE_MIN_SAMPLE`).
 */
export const RANGE_CELL_MIN_HANDS = LINE_MIN_SAMPLE;

/** The order the parts of a hand are drawn and listed in: the most aggressive first. */
export const VERB_ORDER: readonly Verb[] = ['raise', 'bet', 'call', 'check', 'fold'];

/** Quick filters that read the Unopened decision (backend General rows): Raise 1st In, Limp. */
export const UNOPENED_ROWS = { raise: 'P02', call: 'P22' } as const;

/** Quick filters of a first-in action: one decision back is the Unopened situation. */
const FIRST_IN_ROWS: ReadonlySet<string> = new Set(['P01', 'P02', 'P22']);

/** The hand-start step "nobody had entered the pot", as the Spots tree pushes it. */
export const UNOPENED_STEP: Step = { k: 'faced', street: 'preflop', a: 'unopened', label: 'Unopened' };
/** The hand-start step "one open raise in front". */
export const OPEN_RAISE_STEP: Step = { k: 'faced', street: 'preflop', a: 'open_raise', label: 'Open Raise' };

/** One decision of the plan; `step` null = the hands left after the other decisions (the fold). */
export interface PlannedAction {
  verb: Verb;
  step: Step | null;
}

export type RangePlan =
  | { kind: 'decision'; title: string; street: Street; actions: PlannedAction[] }
  | { kind: 'own_action'; action: Step; back: Step[] }
  | { kind: 'unsplit' }
  | { kind: 'none' };

/** The last spot step of a chain (it sets the hit point), or null. */
export function lastSpotStep(steps: readonly Step[]): Step | null {
  for (let i = steps.length - 1; i >= 0; i--) if (isSpotStep(steps[i])) return steps[i];
  return null;
}

function isStart(step: Step | null, a: string): boolean {
  return step !== null && step.k === 'faced' && step.street === 'preflop' && step.a === a;
}

function byVerb(a: { verb: Verb }, b: { verb: Verb }): number {
  return VERB_ORDER.indexOf(a.verb) - VERB_ORDER.indexOf(b.verb);
}

/** True when the plan needs the Next Actions rows of the filter: an opponent's action ends it. */
export function needsNextActions(steps: readonly Step[], spotKind: SpotKind | undefined): boolean {
  const last = lastSpotStep(steps);
  return spotKind === 'villain' && !isStart(last, 'unopened') && !isStart(last, 'posted_blind');
}

/**
 * The filter one decision back: without its last spot step. A first-in quick filter (Open Raise,
 * Raise 1st In, Limp) with no other spot step becomes the Unopened situation it was taken in.
 */
export function stepBack(steps: readonly Step[]): Step[] {
  const last = lastSpotStep(steps);
  if (!last) return [...steps];
  const i = steps.lastIndexOf(last);
  const out = steps.filter((_, j) => j !== i);
  if (last.k === 'row' && FIRST_IN_ROWS.has(last.key) && !out.some(isSpotStep)) out.splice(i, 0, UNOPENED_STEP);
  return out;
}

/**
 * What the grid can read for these filter steps. `spotKind` and `nextRows` are the spot's and the
 * Next Actions split's answers; null = an answer the plan needs has not arrived.
 */
export function rangePlan(steps: readonly Step[], spotKind: SpotKind | undefined, nextRows: readonly SplitRow[] | undefined): RangePlan | null {
  const last = lastSpotStep(steps);
  if (!last) return { kind: 'none' };
  if (isStart(last, 'unopened')) {
    return {
      kind: 'decision',
      title: t('{street}, first decision', { street: streetName('preflop') }),
      street: 'preflop',
      actions: [
        { verb: 'raise', step: { k: 'row', key: UNOPENED_ROWS.raise, label: 'Raise 1st In' } },
        { verb: 'call', step: { k: 'row', key: UNOPENED_ROWS.call, label: 'Limp' } },
        { verb: 'fold', step: null },
      ],
    };
  }
  if (isStart(last, 'posted_blind')) return { kind: 'unsplit' };
  if (spotKind === undefined) return null;
  if (spotKind === 'villain') {
    if (!nextRows) return null;
    const [own] = decisionGroups(nextRows);
    const actions = (own?.rows ?? [])
      .flatMap((r) => (r.verb && r.step ? [{ verb: r.verb, step: r.step }] : []))
      .sort(byVerb);
    if (!own || actions.length === 0) return { kind: 'unsplit' };
    return { kind: 'decision', title: own.title, street: own.street, actions };
  }
  if (spotKind.startsWith('hero_')) return { kind: 'own_action', action: last, back: stepBack(steps) };
  return { kind: 'none' };
}

// ── the merge ─────────────────────────────────────────────────────────────────────────────────

/** What the merge reads of a preflop-range answer. */
export interface RangeCounts {
  total: number;
  cells: readonly { cls: string; hands: number; ap_bb: number }[];
}

export interface ActionPart {
  verb: Verb;
  hands: number;
  /** Of the hands it is part of, 0-100; null without hands. */
  share: number | null;
  /** Summed Action Profit of these hands, bb (a fold's is 0). */
  ap_bb: number;
}

export interface DecisionCell {
  cls: string;
  /** The starting hand's hands in the spot. */
  hands: number;
  /** Every decision of the plan, in `VERB_ORDER`. */
  parts: ActionPart[];
  /** Hands with no decision of his in the group (all-in before it, for one). */
  rest: number;
  /** Summed Action Profit of the decisions, bb. */
  ap_bb: number;
  thin: boolean;
}

export interface DecisionGrid {
  total: number;
  cells: Map<string, DecisionCell>;
  /** The decisions over every hand of the spot. */
  totals: ActionPart[];
  rest: number;
}

function part(verb: Verb, hands: number, of: number, apBb: number): ActionPart {
  return { verb, hands, share: of > 0 ? (100 * hands) / of : null, ap_bb: apBb };
}

/**
 * The spot's range (`base`) and one range per decision as one grid. A decision without an answer
 * (`data` null) takes what is left of each hand's count; Action Profit counts against folding, so
 * that part (the fold) adds no money.
 */
export function mergeDecisions(base: RangeCounts, actions: readonly { verb: Verb; data: RangeCounts | null }[]): DecisionGrid {
  const index = (r: RangeCounts) => new Map(r.cells.map((c) => [c.cls, c]));
  const baseBy = index(base);
  const sorted = [...actions].sort(byVerb).map((a) => ({ verb: a.verb, by: a.data ? index(a.data) : null }));

  const cells = new Map<string, DecisionCell>();
  const sums = new Map<Verb, { hands: number; ap: number }>(sorted.map((a) => [a.verb, { hands: 0, ap: 0 }]));
  let rest = 0;
  for (const cls of ALL_CLASSES) {
    const hands = baseBy.get(cls)?.hands ?? 0;
    const known = sorted.reduce((s, a) => s + (a.by?.get(cls)?.hands ?? 0), 0);
    const left = Math.max(0, hands - known);
    const leftover = sorted.some((a) => a.by === null);
    const parts = sorted.map((a) => {
      const c = a.by?.get(cls);
      const n = a.by ? (c?.hands ?? 0) : left;
      const ap = a.by ? (c?.ap_bb ?? 0) : 0;
      const sum = sums.get(a.verb);
      if (sum) {
        sum.hands += n;
        sum.ap += ap;
      }
      return part(a.verb, n, hands, ap);
    });
    const cellRest = leftover ? 0 : left;
    rest += cellRest;
    cells.set(cls, {
      cls,
      hands,
      parts,
      rest: cellRest,
      ap_bb: parts.reduce((s, p) => s + p.ap_bb, 0),
      thin: hands < RANGE_CELL_MIN_HANDS,
    });
  }
  const totals = sorted.map((a) => {
    const s = sums.get(a.verb) ?? { hands: 0, ap: 0 };
    return part(a.verb, s.hands, base.total, s.ap);
  });
  return { total: base.total, cells, totals, rest };
}

/** The decisions over a set of starting hands (a selection): counts summed, shares of their hands. */
export function sumCells(cells: readonly DecisionCell[]): { hands: number; parts: ActionPart[]; rest: number } {
  const hands = cells.reduce((s, c) => s + c.hands, 0);
  const verbs = cells[0]?.parts.map((p) => p.verb) ?? [];
  const parts = verbs.map((verb) => {
    let n = 0;
    let ap = 0;
    for (const c of cells) {
      const p = c.parts.find((x) => x.verb === verb);
      n += p?.hands ?? 0;
      ap += p?.ap_bb ?? 0;
    }
    return part(verb, n, hands, ap);
  });
  return { hands, parts, rest: cells.reduce((s, c) => s + c.rest, 0) };
}

/** Each starting hand's hands that did not fold: what a target range is read against. */
export function playedCells(grid: DecisionGrid): { cls: string; hands: number }[] {
  return [...grid.cells.values()].map((c) => ({
    cls: c.cls,
    hands: c.parts.reduce((s, p) => s + (p.verb === 'fold' ? 0 : p.hands), 0),
  }));
}

// ── as text and colour ────────────────────────────────────────────────────────────────────────

/** What a cell shows: every decision drawn side by side, or one decision's share. */
export type RangeLens = 'all' | Verb;

/** A share as the grid says it: whole percents, "<1%" for a share that is there but rounds to 0. */
export function shareText(share: number | null): string {
  if (share === null) return '--';
  if (share > 0 && share < 0.5) return '<1%';
  return pct(share, 0);
}

/** "raise 98% · call 2%": the decisions with hands, most taken first. */
export function partsText(parts: readonly ActionPart[], digits = 0): string {
  return parts
    .filter((p) => p.hands > 0)
    .sort((a, b) => b.hands - a.hands)
    .map((p) => `${verbName(p.verb).toLowerCase()} ${digits === 0 ? shareText(p.share) : pct(p.share ?? 0, digits)}`)
    .join(' · ');
}

/** "AKs: raise 98% · call 2% · 41 hands" (the line under the grid, a cell's label). */
export function cellText(cell: DecisionCell): string {
  if (cell.hands === 0) return t('{cls}: no hands', { cls: cell.cls });
  const pieces = [partsText(cell.parts), handCount(cell.hands, grouped)];
  if (cell.rest > 0) pieces.push(t('{n} without a decision', { n: grouped(cell.rest) }));
  return `${cell.cls}: ${pieces.filter(Boolean).join(' · ')}`;
}

/** "AKs: 205 hands", for the grid that counts hands. */
export function countText(cls: string, hands: number): string {
  return hands === 0 ? t('{cls}: no hands', { cls }) : `${cls}: ${handCount(hands, grouped)}`;
}

/** The number a cell prints under its name: the lens decision's share; nothing in the side-by-side view. */
export function cellShareText(cell: DecisionCell, lens: RangeLens): string | null {
  if (lens === 'all' || cell.hands === 0) return null;
  const p = cell.parts.find((x) => x.verb === lens);
  return p ? shareText(p.share) : null;
}

const ACT_VAR: Record<Verb, string> = {
  fold: '--act-fold', check: '--act-check', call: '--act-call', bet: '--act-bet', raise: '--act-raise',
};

/**
 * Strength of a cell's fill: a full sample at 55 % of the action colour (the label stays readable on
 * it), a thin one at 22 %. Not checked against Hand2Note: chosen.
 */
const FILL_MIX = { full: 55, thin: 22 } as const;

function actColor(verb: Verb, thin: boolean): string {
  return tokenAlpha(ACT_VAR[verb], thin ? FILL_MIX.thin : FILL_MIX.full);
}

/** Two decimals of a percent, so the stops of a gradient never drift past 100. */
function stop(v: number): string {
  return `${Math.round(v * 100) / 100}%`;
}

/**
 * A cell's background image: side by side, each decision a band as wide as its share, most
 * aggressive at the left, the hands without a decision left empty; one decision, a fill from the
 * bottom as high as its share. Null for a hand with no hands.
 */
export function cellFill(cell: DecisionCell, lens: RangeLens): string | null {
  if (cell.hands === 0) return null;
  if (lens !== 'all') {
    const p = cell.parts.find((x) => x.verb === lens);
    const h = p?.share ?? 0;
    if (h <= 0) return null;
    const c = actColor(lens, cell.thin);
    return `linear-gradient(to top, ${c} 0%, ${c} ${stop(h)}, transparent ${stop(h)})`;
  }
  const bands: string[] = [];
  let at = 0;
  for (const p of cell.parts) {
    const w = p.share ?? 0;
    if (w <= 0) continue;
    const c = actColor(p.verb, cell.thin);
    bands.push(`${c} ${stop(at)}`, `${c} ${stop(at + w)}`);
    at += w;
  }
  if (bands.length === 0) return null;
  if (at < 100) bands.push(`transparent ${stop(at)}`, 'transparent 100%');
  return `linear-gradient(to right, ${bands.join(', ')})`;
}

/** The CSS colour of a decision (a legend swatch, a header figure). */
export function verbColor(verb: Verb): string {
  return `var(${ACT_VAR[verb]})`;
}

// ── money ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Profit per hand a cell shows in the money view: of all its decisions (the side-by-side view), or
 * of one decision's hands. Null without hands.
 */
export function cellProfitPerHand(cell: DecisionCell, lens: RangeLens): { value: number; hands: number } | null {
  if (lens === 'all') return cell.hands > 0 ? { value: cell.ap_bb / cell.hands, hands: cell.hands } : null;
  const p = cell.parts.find((x) => x.verb === lens);
  return p && p.hands > 0 ? { value: p.ap_bb / p.hands, hands: p.hands } : null;
}

/** True when the plan's decisions carry no money at all (nothing to colour in the money view). */
export function hasProfit(cells: Iterable<{ ap_bb: number }>): boolean {
  for (const c of cells) if (c.ap_bb !== 0) return true;
  return false;
}

/**
 * A cell's fill in the money view (a background image): the money colour by sign at the full strength, none for a thin
 * sample (small samples are never coloured as money), none for a value that prints as 0.00.
 */
export function profitFill(value: number | null, hands: number): string | null {
  if (value === null || moneyTone(value, 2) === 'zero' || hands < RANGE_CELL_MIN_HANDS) return null;
  const c = tokenAlpha(value > 0 ? '--money-pos' : '--money-neg', 40);
  // a background image, as the decision fills are
  return `linear-gradient(${c}, ${c})`;
}

/** "Selected 2 starting hands", the header's caption over a selection. */
export function selectionCaption(n: number): string {
  return t('Selected {n} {noun}', { n: grouped(n), noun: plural(n, 'starting hand') });
}
