/**
 * One row of a Spots column as text (docs/specs/MODERN-UI.md "Spots" › "Columns"): its cells, its
 * rate line, its tooltips, the thresholds below which a number is withheld or muted, and the
 * comparison's cells. The rows come from lib/spots/columns.ts. Pure; tests in
 * tests/spots-column-row.test.ts.
 *
 * - Level rows: Hands, % of the column's parent, **EV bb** (won, all-in adjusted: hands × EV bb/100
 *   / 100), full numbers so the visible ones add up. The tooltip: EV bb/100 with its interval, the
 *   field's bb/100 where the tree read one, actual won, contribution.
 * - Your moves: Hands and EV bb muted; the rate line ("68% · field 64%") is the row's number.
 * - Answers (and every line row): Hands, % and the rate with the field, never money: a line's money
 *   is chosen by how it ended (lib/spots/row.ts `LINE_MONEY_NOTE`). A summed row has no field.
 * - Money is "—" under `MONEY_MIN_HANDS` hands and muted while its interval holds 0; a rate is
 *   muted under `RATE_MIN_DECISIONS` decisions.
 * - Comparison (own past): money cells become "bb/100 now · then" (totals over two periods don't
 *   compare), rates "68% · then 61%"; ▲ / ▼ only when the two intervals part. The field moves to
 *   the tooltip.
 *
 * Not checked against Hand2Note: our own figures and thresholds.
 */
import { t } from '@/lib/i18n';
import { grouped, moneyTone, pct, signed, signedGrouped } from '@/lib/format';
import { FOCUS_MIN_DECISIONS } from '@/lib/focus/rank';
import type { LineRate, SpotNode } from '@/lib/focus/types';
import { evBb, sumNodes, type ColumnItem } from '@/lib/spots/columns';
import { multiwayWords, rateWords } from '@/lib/spots/lines';
import { bandText, type Interval } from '@/lib/spots/row';

/** Hands under which a row's money says nothing: shown as "—". Not checked against Hand2Note: chosen. */
export const MONEY_MIN_HANDS = 50;

/** Decisions under which a rate reads as thin (muted): Focus's threshold (lib/focus/rank.ts). */
export const RATE_MIN_DECISIONS = FOCUS_MIN_DECISIONS;

/** A withheld number. */
export const NO_NUMBER = '—';

/** The field's fixed tooltip, wherever "field" is written. */
export const FIELD_HINT = t('Every other player in this database in the same spot and games (room, stake, table size), weighted to how your hands spread across those games.');

/** Why a decision row's money is muted. */
export const MOVE_MONEY_NOTE = t('Money follows the hands you chose for each action, not the action’s value.');

/** The money column's header with a comparison on. */
export const COMPARE_MONEY_HEADER = t('bb/100 now · then');

/** `muted`: shown, but not to be read (an interval holding 0, a decision's money, a thin rate). */
export type CellTone = 'pos' | 'neg' | 'zero' | 'muted';

export interface Cell {
  text: string;
  tone: CellTone;
  /** Lines of the tooltip; null: none. */
  title: string | null;
}

export interface RateView {
  /** "68%". */
  text: string;
  /** "field 64%"; null without a field (a summed row, a comparison, none read). */
  field: string | null;
  /** Under `RATE_MIN_DECISIONS` decisions. */
  thin: boolean;
  title: string;
}

/** The same row in the comparison's hands (own past): joined on the row's members. */
export interface ItemCompare {
  hands: number;
  ev_bb100: number | null;
  ev_ci: Interval | null;
  rate: LineRate | null;
}

export interface ColumnRowView {
  /** Full number, never shortened: "2,141". */
  hands: string;
  /** Of the column's parent: "11%"; null where the row has none. */
  share: string | null;
  /** EV bb, or with a comparison bb/100 now · then; null: the row carries no money. */
  money: Cell | null;
  rate: RateView | null;
  /** The comparison's rate cell ("68% · then 61% ▲"); null without one. */
  compare_rate: Cell | null;
  /** The row's words, for its tooltip. */
  title: string;
}

/** Whether an interval holds 0 (an endpoint at 0 holds it); an unknown one is treated the same. */
export function holdsZero(ci: Interval | null): boolean {
  return ci === null || (ci[0] <= 0 && ci[1] >= 0);
}

/** Two intervals part: neither holds the other's values. Unknown ones never part. */
export function intervalsPart(a: Interval | null, b: Interval | null): boolean {
  return a !== null && b !== null && (a[1] < b[0] || b[1] < a[0]);
}

/** A rate without decimals; a rare action never rounds to 0% or 100%. */
export function ratePct(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_NUMBER;
  if (value > 0 && value < 0.5) return `<${pct(1, 0)}`;
  if (value < 100 && value >= 99.5) return `>${pct(99, 0)}`;
  return pct(value, 0);
}

const arrow = (now: Interval | null, then: Interval | null, nowValue: number, thenValue: number) =>
  (intervalsPart(now, then) ? (nowValue > thenValue ? ' ▲' : ' ▼') : '');

/** Where the tree read no field money (the columns don't ask for it: it costs a second scan). */
export const NO_FIELD_MONEY = t('No field bb/100 here: the columns read the field’s rates, not its money.');

type MoneyItem = Pick<ColumnItem, 'hands' | 'ev_bb100' | 'ev_ci' | 'bb100' | 'contribution_bb100' | 'norm' | 'kind'> & Partial<Pick<ColumnItem, 'toggle'>>;

/** Money that is shown but not to be read as the row's value: your decisions, merged thin rows. */
const quietMoney = (it: Pick<MoneyItem, 'kind' | 'toggle'>) => it.kind === 'move' || (it.toggle ?? null) !== null;

/** The money tooltip's lines: EV bb/100 with its interval, the field, actual won, contribution. */
export function moneyTitle(it: MoneyItem): string {
  const lines: string[] = [];
  if (it.ev_bb100 !== null) {
    const band = bandText(it.ev_ci, 1);
    lines.push(band
      ? t('EV {value} bb/100, likely {band}', { value: signed(it.ev_bb100, 1), band })
      : t('EV {value} bb/100', { value: signed(it.ev_bb100, 1) }));
  }
  if (it.norm?.source === 'pool') lines.push(t('field {value} bb/100', { value: signed(it.norm.ev_bb100, 1) }));
  else if (it.ev_bb100 !== null) lines.push(NO_FIELD_MONEY);
  const actual = evBb(it.hands, it.bb100);
  if (actual !== null) lines.push(t('actual {value} bb', { value: signedGrouped(actual, 0) }));
  if (it.contribution_bb100 !== null) lines.push(t('contribution {value} bb/100 of all hands', { value: signed(it.contribution_bb100, 2) }));
  if (it.kind === 'move') lines.push(MOVE_MONEY_NOTE);
  if (it.hands < MONEY_MIN_HANDS) lines.push(t('Under {n} hands the money says nothing yet.', { n: MONEY_MIN_HANDS }));
  return lines.join('\n');
}

/** A row's EV bb: "—" under the hands threshold, muted while its interval holds 0 (always on your moves). */
export function moneyCell(it: MoneyItem): Cell {
  const title = moneyTitle(it);
  const value = evBb(it.hands, it.ev_bb100);
  if (value === null || it.hands < MONEY_MIN_HANDS) return { text: NO_NUMBER, tone: 'muted', title };
  const muted = quietMoney(it) || holdsZero(it.ev_ci);
  return { text: signedGrouped(value, 0), tone: muted ? 'muted' : moneyTone(value, 0), title };
}

/** The rate line of a row: its rate and the field's, muted when thin. */
export function rateView(it: Pick<ColumnItem, 'rate' | 'summed' | 'key'>, withField = true): RateView | null {
  const rate = it.rate;
  if (!rate) return null;
  const words = rateWords(rate, it.key);
  const field = withField && !it.summed && rate.field ? t('field {pct}', { pct: ratePct(rate.field.pct) }) : null;
  const decisions = t('{hits} of {opps}', { hits: grouped(rate.hits), opps: grouped(rate.opps) });
  const title = [
    `${words.own} (${decisions})`,
    ...(rate.field ? [`${t('field {pct}', { pct: ratePct(rate.field.pct) })}: ${FIELD_HINT}`] : []),
    ...(rate.opps < RATE_MIN_DECISIONS ? [t('Under {n} decisions: read the rate as a hint.', { n: RATE_MIN_DECISIONS })] : []),
  ].join('\n');
  return { text: ratePct(rate.pct), field, thin: rate.opps < RATE_MIN_DECISIONS, title };
}

/**
 * Money with a comparison: bb/100 now · then, ▲ / ▼ only when the intervals part. Your decisions'
 * money stays muted (the arrow kept): it follows the hands you chose, not the action's value.
 */
export function compareMoneyCell(now: Pick<ColumnItem, 'hands' | 'ev_bb100' | 'ev_ci' | 'norm'> & Partial<Pick<ColumnItem, 'kind' | 'toggle'>>, then: ItemCompare | null): Cell {
  const own = now.ev_bb100 === null || now.hands < MONEY_MIN_HANDS ? NO_NUMBER : signed(now.ev_bb100, 1);
  const field = now.norm?.source === 'pool' ? t('field {value} bb/100', { value: signed(now.norm.ev_bb100, 1) }) : null;
  if (!then || then.hands === 0) {
    return { text: `${own} · ${t('no hands then')}`, tone: 'muted', title: field };
  }
  const past = then.ev_bb100 === null || then.hands < MONEY_MIN_HANDS ? NO_NUMBER : signed(then.ev_bb100, 1);
  const shown = own !== NO_NUMBER && past !== NO_NUMBER;
  const mark = shown ? arrow(now.ev_ci, then.ev_ci, now.ev_bb100 as number, then.ev_bb100 as number) : '';
  const title = [
    t('now {value} bb/100 over {hands}', { value: own, hands: grouped(now.hands) }),
    t('then {value} bb/100 over {hands}', { value: past, hands: grouped(then.hands) }),
    ...(field ? [field] : []),
  ].join('\n');
  const quiet = now.kind !== undefined && quietMoney({ kind: now.kind, toggle: now.toggle });
  return { text: `${own} · ${past}${mark}`, tone: quiet ? 'muted' : mark === ' ▲' ? 'pos' : mark === ' ▼' ? 'neg' : 'muted', title };
}

/** A rate with a comparison: "68% · then 61% ▲". */
export function compareRateCell(now: LineRate | null, then: LineRate | null): Cell | null {
  if (!now) return null;
  if (!then || then.opps === 0) return { text: `${ratePct(now.pct)} · ${t('no hands then')}`, tone: 'muted', title: null };
  const mark = now.pct !== null && then.pct !== null ? arrow(now.ci, then.ci, now.pct, then.pct) : '';
  return {
    text: t('{now} · then {then}', { now: ratePct(now.pct), then: ratePct(then.pct) }) + mark,
    tone: now.opps < RATE_MIN_DECISIONS || then.opps < RATE_MIN_DECISIONS ? 'muted' : mark === ' ▲' ? 'pos' : mark === ' ▼' ? 'neg' : 'zero',
    title: t('{hits} of {opps}', { hits: grouped(then.hits), opps: grouped(then.opps) }),
  };
}

/**
 * The row in the comparison's nodes (joined on `members`, `SpotNode.id`): one node as it is, a
 * summed row summed again, its rate over `thenTotal` (the column's hands then). Null when none of
 * its members is there.
 */
export function itemCompare(it: Pick<ColumnItem, 'members' | 'summed' | 'rate'>, byId: ReadonlyMap<string, SpotNode>, thenTotal: number | null = null, ciZ = 1.96): ItemCompare | null {
  const nodes = it.members.map((id) => byId.get(id)).filter((n): n is SpotNode => n !== undefined);
  if (nodes.length === 0) return null;
  if (nodes.length === 1 && !it.summed) {
    const n = nodes[0];
    return { hands: n.hands, ev_bb100: n.ev_bb100, ev_ci: n.ev_ci, rate: n.rate ?? null };
  }
  const sum = sumNodes(nodes, ciZ);
  const rate: LineRate | null = it.rate && thenTotal !== null
    ? { ...it.rate, hits: sum.hands, opps: thenTotal, pct: thenTotal > 0 ? (sum.hands / thenTotal) * 100 : null, ci: null, field: null }
    : null;
  return { hands: sum.hands, ev_bb100: sum.ev_bb100, ev_ci: sum.ev_ci, rate };
}

const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Totals as the rows show them: each row's EV bb rounded as drawn, summed, so a section head and the
 * column's total are the sum of the numbers under them (the exact sums can be 1 bb apart). Rows
 * without money count as nothing; null when no row has any.
 */
export function shownSum(items: readonly Pick<ColumnItem, 'hands' | 'ev_bb100'>[]): number | null {
  const values = items.map((i) => evBb(i.hands, i.ev_bb100)).filter((v): v is number => v !== null);
  return values.length ? values.reduce((sum, v) => sum + Math.round(v), 0) : null;
}

/** A row as its cells. `compare`: the comparison is on (`then` null: no such row then). */
export function columnRowView(it: ColumnItem, compare?: { then: ItemCompare | null }): ColumnRowView {
  const words = it.multiway ? `${it.words.replace(/\.$/, '')}. ${upperFirst(multiwayWords())}.` : it.words;
  const on = compare !== undefined;
  return {
    hands: grouped(it.hands),
    // a share that isn't 0 never reads "0%"
    share: it.share === null ? null : ratePct(it.share * 100),
    money: !it.money ? null : on ? compareMoneyCell(it, compare.then) : moneyCell(it),
    rate: rateView(it, !on),
    compare_rate: on ? compareRateCell(it.rate, compare.then?.rate ?? null) : null,
    title: words,
  };
}
