/** Pure helpers for the filter steps a Reports page edits itself (FilterDialog). */
import { HV_CATEGORY_LABELS, isHvKey } from '@/lib/hv-color';
import { needsStrengthSelection } from './strength-filter';
import { pluralWord, st, t } from '@/lib/i18n';
import { formatLocalDate } from '../format/date';
import { sessionCaption } from '../sessions/format';
import { describeRowParts, rowsWithoutPart, type RowsPart } from '../lines/dsl';
import { actionsLineStep, isActionsLineStep, LINE_UI_FIELDS, type LineStep } from '../lines/step';
import { answerOf, heroWords } from '../spots/lines';
import { resultLabel } from './result-step';
import type { BountyKind, CoveringSide, PotPlace, PotPlayers, PotRole, PotType, Pos, Step, Street, VsKind } from './types';

/** The filter dialog's tabs, in Hand2Note's order (Tournaments has no tab here yet). */
export type FilterTab = 'quick' | 'positions' | 'general' | 'actions' | 'strength' | 'session';

type Of<K extends Step['k']> = Extract<Step, { k: K }>;

export interface OwnSteps {
  /**
   * The Quick Filters toggles: one row step each, in street order (lib/reports/quick-filters.ts
   * orderQuick). Two or more are one group (`groupQuickRows`), checked together as Hand2Note checks
   * several Quick Filters (backend chain.row_group_code): each needs its opportunity, the ones on streets before the deepest must
   * have been taken, and the hand is a case when all were taken (the joint rate, also for two on one
   * street). The group's hit is its last row (the deepest street's).
   */
  rows: Of<'row'>[];
  pos?: Of<'pos'>;
  stakes?: Of<'stakes'>;
  mode?: Of<'mode'>;
  tsize?: Of<'tsize'>;
  stack?: Of<'stack'>;
  allin?: Of<'allin'>;
  /** General tab Room: one room (a step of several rooms stays in `other`). */
  room?: Of<'room'>;
  known?: Of<'known'>;
  /** Hand Strength tab: the preflop range (as in Hand2Note), a page filter. */
  cells?: Of<'cells'>;
  reached?: Of<'reached'>;
  lastact?: Of<'lastact'>;
  wonbb?: Of<'wonbb'>;
  date?: Of<'date'>;
  hour?: Of<'hour'>;
  dow?: Of<'dow'>;
  month?: Of<'month'>;
  /** The Actions tab's line step (carries `rows`). */
  actions?: LineStep;
  /** The line builder's step (Custom Filter): the first other line step. */
  custom?: LineStep;
  /** Everything the dialog does not edit (and duplicates of an edited kind), original order. */
  other: Step[];
}

export const POSITIONS: Pos[] = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'];
type OwnKind = 'row' | Exclude<keyof OwnSteps, 'rows' | 'actions' | 'custom' | 'other'>;
/**
 * The step kinds the filter dialog edits, grouped by what they filter, in chip order. The groups
 * are flattened into `OWN_ORDER`: membership decides which kinds get a slot in `OwnSteps`, the
 * order is the order of the page's chips. The two line steps are not listed: they always follow
 * the quick-filter rows (spot steps stay together at the front).
 */
const OWN_CHIP_GROUPS: readonly (readonly OwnKind[])[] = [
  ['row'], // quick actions
  ['pos'], // position
  ['allin', 'room', 'stakes', 'wonbb', 'tsize', 'mode'], // game: all-in, room, big blind, won or lost, table
  ['known', 'cells'], // hand strength: known cards, then preflop range
  ['hour', 'dow', 'month'], // session time: time of day, day of week, month
  ['reached', 'lastact'], // streets: saw, then last action
  ['date'],
  ['stack'], // stack size comes last
];
const OWN_ORDER: readonly OwnKind[] = OWN_CHIP_GROUPS.flat();

export function tsizeName(n: number | null): string {
  if (n == null) return t('unknown table size');
  return n === 2 ? t('Heads-up') : `${n}-max`;
}

/**
 * Chip text of a range filter: "40 ≤ Stack Size ≤ 80". Equal ends read as one value
 * ("Stack Size = 50"); a zero lower end and a missing upper end are left out. Numbers are written
 * as JavaScript spells them and nothing is checked (inverted or non-finite ends show as given).
 */
export function rangeLabel(name: string, lo: number, hi: number | null): string {
  const hasHi = hi !== null && hi !== undefined;
  if (hasHi && hi === lo) return `${name} = ${String(lo)}`;
  const pieces: string[] = [];
  if (lo !== 0) pieces.push(String(lo));
  pieces.push(name);
  if (hasHi) pieces.push(String(hi));
  return pieces.join(' ≤ ');
}

export const STACK_RANGE_NAME = t('Stack Size');

/**
 * Chip text of a stack step. The filter dialog's step (`incl`, both ends included as in Hand2Note) reads as Hand2Note's Stack Size chip: "40 ≤ Stack Size ≤ 80"; a Stack Sizes row's
 * half-open step (its label comes from the backend) falls back to "40-80 bb".
 */
export function stackLabel(lo: number, hi: number | null, incl = false): string {
  if (incl) return rangeLabel(STACK_RANGE_NAME, lo, hi);
  if (hi == null) return `${lo}+ bb`;
  if (lo <= 0) return `< ${hi} bb`;
  return `${lo}-${hi} bb`;
}

const STREET_CAPTION: Record<Street, string> = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };

/** Hand2Note's chip text of an all-in filter: "All-in Flop". */
export function allinLabel(street: Street): string {
  return t('All-in {street}', { street: STREET_CAPTION[street] });
}

/** Hand2Note's chip text of a went-to-street filter: "Saw Flop". */
export function reachedLabel(street: Street): string {
  return t('Saw {street}', { street: STREET_CAPTION[street] });
}

/**
 * Chip text of a preflop range filter: "AA, KK, AKs, AQs +3", as the page's Preflop Range
 * selection chips read (Hand2Note writes range notation there, "QQ+, AKs": not built).
 */
export function cellsLabel(cells: readonly string[], max = 4): string {
  return cells.length <= max ? cells.join(', ') : `${cells.slice(0, max).join(', ')} +${cells.length - max}`;
}

/** Hand2Note's chip text of a last-action-street filter: "Last Action Flop". */
export function lastactLabel(street: Street): string {
  return t('Last Action {street}', { street: STREET_CAPTION[street] });
}

export const WON_RANGE_NAME = t('Amount Won or Lost (bbs)');

/**
 * Hand2Note's chip text of a range filter: "2 ≤ Amount Won or
 * Lost (bbs) ≤ 10", an end left out when it is the default (0, no upper end), "… = 5" for a point.
 */
export function wonbbLabel(lo: number, hi: number | null): string {
  return rangeLabel(WON_RANGE_NAME, lo, hi);
}

/** Hand2Note's table type name of a mode step (Zoom, Regular); our hands store "Fast Fold". */
export function modeLabel(mode: 'fast' | 'regular'): string {
  return mode === 'fast' ? t('Zoom') : t('Regular');
}

/** Hand2Note's Room chip text: "Room: GGPoker" (names by sites.id; an unknown id shows as the number). */
export function roomLabel(ids: readonly number[], names?: ReadonlyMap<number, string>): string {
  return t('Room: {names}', { names: ids.map((id) => names?.get(id) ?? String(id)).join(', ') });
}

/** "2026-10-17" -> "17-10-2026"; a time part is kept as " 20:10". */
export function chipDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  const time = iso.length > 10 ? ` ${iso.slice(11, 16)}` : '';
  return `${d}-${m}-${y}${time}`;
}

// ── Session tab: time of a day, day of a week, month ───────────────────────────────────────

/** The cyclic run [from, to] (inclusive) over `base`..`base + n - 1` that `v` is; null when empty, all, or with gaps. */
function cyclicRun(v: readonly number[], n: number, base: number): { from: number; to: number } | null {
  const set = new Set(v.filter((x) => Number.isInteger(x) && x >= base && x < base + n));
  if (set.size === 0 || set.size === n) return null;
  const idx = (x: number) => ((x - base) % n + n) % n + base;
  const starts = [...set].filter((x) => !set.has(idx(x - 1)));
  if (starts.length !== 1) return null;
  return { from: starts[0], to: idx(starts[0] + set.size - 1) };
}

/** Values from..to inclusive over a cycle of `n` starting at `base` (from > to wraps). */
function cyclicSet(from: number, to: number, n: number, base: number): number[] {
  const out: number[] = [];
  for (let x = from; ; x = ((x - base + 1) % n) + base) {
    out.push(x);
    if (x === to || out.length >= n) break;
  }
  return out;
}

const hhmm = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Hours of a Time of a Day range: start hour `from` (0-23) up to end hour `to` (1-24), wrapping
 * past midnight when the end is earlier (as Hand2Note matches it: between the two hours when
 * the start is not after the end, else on either side of midnight). [] = the whole day (no
 * filter). Hand2Note's range also takes the exact end minute (hh:00:00.000); ours stops at the
 * hour.
 */
export function timeOfDayHours(from: number, to: number): number[] {
  const end = to % 24;
  if (from === end) return [];
  return cyclicSet(from, (end + 23) % 24, 24, 0);
}

/** { from, to } of an hour step that is one Time of a Day range (to = end hour 1-24); null otherwise. */
export function timeOfDayRange(v: readonly number[]): { from: number; to: number } | null {
  const run = cyclicRun(v, 24, 0);
  return run ? { from: run.from, to: run.to + 1 } : null;
}

/** Hand2Note's chip text of a time of day: "From 09:00 to 17:00"; other hour sets: "Hours 9, 11". */
export function timeOfDayLabel(v: readonly number[]): string {
  const r = timeOfDayRange(v);
  return r ? t('From {from} to {to}', { from: hhmm(r.from), to: hhmm(r.to) }) : t('Hours {hours}', { hours: [...v].sort((a, b) => a - b).join(', ') });
}

/** ISO day names, index 1 = Monday ... 7 = Sunday. */
export const DAY_NAMES = ['', t('Monday'), t('Tuesday'), t('Wednesday'), t('Thursday'), t('Friday'), t('Saturday'), t('Sunday')] as const;

/**
 * ISO days of a Day of a Week range, `from` to `to` inclusive, wrapping past Sunday (Saturday to
 * Sunday = the weekend). Hand2Note leaves the `to` day out unless it is
 * Sunday (Tuesday to Thursday reads Tuesday and Wednesday), against its own chip text; we take
 * both ends.
 */
export function daysOfWeek(from: number, to: number): number[] {
  return cyclicSet(from, to, 7, 1);
}

/** { from, to } of a day step that is one cyclic run of days; null otherwise. */
export function daysRange(v: readonly number[]): { from: number; to: number } | null {
  return cyclicRun(v, 7, 1);
}

/** Hand2Note's chip text: "Weekdays", "Weekends", "Tuesday", "Tuesday to Thursday". */
export function daysLabel(v: readonly number[]): string {
  const r = daysRange(v);
  if (!r) return [...new Set(v)].sort((a, b) => a - b).map((d) => DAY_NAMES[d] ?? String(d)).join(', ');
  if (r.from === 1 && r.to === 5) return t('Weekdays');
  if (r.from === 6 && r.to === 7) return t('Weekends');
  return r.from === r.to ? DAY_NAMES[r.from] : t('{from} to {to}', { from: DAY_NAMES[r.from], to: DAY_NAMES[r.to] });
}

export const MONTH_NAMES = ['', t('January'), t('February'), t('March'), t('April'), t('May'), t('June'), t('July'), t('August'), t('September'), t('October'), t('November'), t('December')] as const;

/** Months of a Month range, `from` to `to` inclusive (as in Hand2Note: no wrap; reversed ends are swapped). */
export function monthsOf(from: number, to: number): number[] {
  const [a, b] = from <= to ? [from, to] : [to, from];
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** { from, to } of a month step that is one run (no wrap); null otherwise. */
export function monthsRange(v: readonly number[]): { from: number; to: number } | null {
  const set = [...new Set(v)].sort((a, b) => a - b);
  if (!set.length || set.length === 12) return null;
  return set[set.length - 1] - set[0] === set.length - 1 ? { from: set[0], to: set[set.length - 1] } : null;
}

/**
 * Hand2Note's chip text: "March to June". One month reads "March" (where we differ: Hand2Note
 * writes "March to March").
 */
export function monthsLabel(v: readonly number[], year?: number): string {
  // a Month split row's step: those months of one year, "2025 March" (Hand2Note's Month caption)
  if (year !== undefined) return `${year} ${monthsLabel(v)}`;
  const r = monthsRange(v);
  if (!r) return [...new Set(v)].sort((a, b) => a - b).map((m) => MONTH_NAMES[m] ?? String(m)).join(', ');
  return r.from === r.to ? MONTH_NAMES[r.from] : t('{from} to {to}', { from: MONTH_NAMES[r.from], to: MONTH_NAMES[r.to] });
}

/** Chip text of a year step (a Year split row): "2025", "2024, 2025". */
export function yearsLabel(v: readonly number[]): string {
  return [...new Set(v)].sort((a, b) => a - b).join(', ');
}

/** Hand2Note's Hand Strength chip text of the known-cards filter. */
export const KNOWN_CARDS_LABEL = t('Cards are known');

// ── Spot tree, clean views, tournament formats: our own steps, not checked against Hand2Note ───

const POT_NAMES: Record<PotType, string> = {
  no_flop: t('No flop'), limped: t('Limped pot'), single_raised: t('Single raised pot'), three_bet: t('3-bet pot'), four_bet_plus: t('4-bet+ pot'),
};
const POT_ROLES: Record<PotRole, string> = { raiser: t('as raiser'), caller: t('as caller') };
const POT_PLACES: Record<PotPlace, string> = { ip: t('in position'), oop: t('out of position'), middle: t('in the middle') };
const POT_PLAYERS: Record<PotPlayers, string> = { heads_up: t('heads-up'), multiway: t('multiway') };

/** Chip text of a raiser step: "Raiser: BTN, CO". */
export function raiserLabel(v: readonly Pos[]): string {
  return t('Raiser: {pos}', { pos: v.join(', ') });
}

/** Chip text of a covering step. */
export function coveringLabel(v: CoveringSide): string {
  return v === 'covers' ? t('Covers the raiser') : t('Covered by the raiser');
}

/** Chip text of a pot step: "3-bet pot, as caller, out of position, vs BTN". */
/** A seat as the pot step shows it: the blinds heads-up (`SBHU`, `BBHU`) as SB, BB. */
function shortSeat(pos: string): string {
  return pos === 'SBHU' ? 'SB' : pos === 'BBHU' ? 'BB' : pos;
}

/** Chip text of a pot step, always written here (a backend label stays English). */
export function potLabel(step: Extract<Step, { k: 'pot' }>): string {
  const parts = [step.v.map((p) => POT_NAMES[p] ?? p).join(', ')];
  if (step.role) parts.push(POT_ROLES[step.role]);
  if (step.place) parts.push(POT_PLACES[step.place]);
  if (step.players) parts.push(POT_PLAYERS[step.players]);
  if (step.opp?.length) parts.push(t('vs {pos}', { pos: step.opp.map(shortSeat).join(', ') }));
  return parts.join(', ');
}

export const NO_ALLIN_LABEL = t('Never all-in');
export const NO_HEADS_UP_LABEL = t('No heads-up hands');

/** Chip text of a bounty step. */
export function bountyLabel(v: BountyKind): string {
  return v === 'bounty' ? t('Bounty tournaments') : t('No bounty');
}

/**
 * Chip text of a vs step. Its Fish and Reg are the Field's classes (a mark set by hand, your Fish /
 * Reg rules, then the reg rule; FIELD.md §3.2, §10), so the chip names the class.
 */
export function vsLabel(v: VsKind): string {
  return v === 'fish' ? t('Table with a Fish') : t('Only regs at the table');
}

/** Whether a chain has an all-in step: the backend then builds no Next Actions rows, whatever
 *  the page's other steps (app/reports/split.py, as in Hand2Note). */
export function hasAllinStep(chain: readonly Step[]): boolean {
  return chain.some((s) => s.k === 'allin');
}

/** Hand2Note's date chip text: "From 01-10-2026 to 17-10-2026", "Since …", "Until …". */
export function dateLabel(from?: string, to?: string): string {
  if (from && to) return t('From {from} to {to}', { from: chipDate(from), to: chipDate(to) });
  if (from) return t('Since {date}', { date: chipDate(from) });
  if (to) return t('Until {date}', { date: chipDate(to) });
  return t('All Time');
}

/** Hand2Note's position chip reads "Position: BTN, CO". */
export const POSITION_CHIP_PREFIX = t('Position: ');

/** Step kinds whose `label` is the backend's English words (FIELD.md §2.6 "Pill labels"), drawn through st(). */
const BACKEND_LABEL_KINDS: ReadonlySet<Step['k']> = new Set<Step['k']>(['row', 'betsize', 'line', 'hv', 'faced']);

// Only these group captions are English words. Keep saved range names and card notation literal.
const PREFLOP_LABELS = new Set(['Suited broadways', 'Offsuit broadways', 'Other suited', 'Other offsuit']);

/**
 * A street's line as a pill: the street and your actions on it ("Flop: check-call", "Turn: bet
 * after a check"; lib/spots/lines.ts `heroWords`), then their answer when the line ends on it ("Flop:
 * bet after a check, they call"; `answerOf`); several values (the merged "Other lines") as
 * their count. Written here, never from the backend's label, so it reads in the interface language.
 */
export function slineLabel(step: Of<'sline'>): string {
  const street = STREET_CAPTION[step.street];
  if (step.v.length === 1) {
    // Their answer at the end tells apart lines your actions alone don't ("bet, they call")
    const answer = answerOf(step.v[0]);
    const line = answer === null ? heroWords(step.v[0]) : t('{actions}, {answer}', { actions: heroWords(step.v[0]), answer });
    return t('{street}: {line}', { street, line });
  }
  return t('{street}: other lines ({n})', { street, n: step.v.length });
}

/**
 * Chip text for a step; the step's own `label` wins, else a readable fallback. A line's and a pot
 * step's are always written here (`slineLabel`, `potLabel`), and a position label from the backend
 * ("Button") is translated, so the spot map's crumbs read in the interface language.
 */
export function stepLabel(step: Step): string {
  if (step.k === 'sline') return slineLabel(step);
  if (step.k === 'pot') return potLabel(step);
  if (step.k === 'pos' && step.label && step.label !== step.v.join(', ')) return st(step.label);
  // Position chips always carry the prefix, also on chains stored with the bare label ("BTN")
  if (step.k === 'pos' && (!step.label || step.label === step.v.join(', '))) return `${POSITION_CHIP_PREFIX}${step.v.join(', ')}`;
  // A session is captioned here, in the interface language: the label the backend stores on the
  // step is English ("November 7, Saturday 22:19"), and a deep link may carry none
  if (step.k === 'session') {
    const caption = sessionCaption(step.start, { numeric: false, currentYear: new Date().getFullYear() });
    if (caption) return caption;
  }
  if (step.k === 'hv' && needsStrengthSelection(step)) {
    return t('{street}: reselect hand strength', { street: STREET_CAPTION[step.street] });
  }
  if (step.k === 'cells' && step.label && PREFLOP_LABELS.has(step.label)) return st(step.label);
  // Row, Bet Sizing, line, hand-value and Faced labels come from the backend in English: drawn
  // through st(), so a Bet Sizing bucket, a line or a hand-value category reads in the interface
  // language (stat names stay English: st() keeps what has no entry)
  if (step.label) return BACKEND_LABEL_KINDS.has(step.k) ? st(step.label) : step.label;
  switch (step.k) {
    case 'pos': return step.v.join(', ');
    case 'stakes': return step.v.join(', ');
    case 'mode': return modeLabel(step.v);
    case 'tsize': return step.v.map(tsizeName).join(', ');
    case 'date': return step.last_session ? t('Last Session') : dateLabel(step.from, step.to);
    case 'hour': return timeOfDayLabel(step.v);
    case 'dow': return daysLabel(step.v);
    case 'month': return monthsLabel(step.v, step.year);
    case 'year': return yearsLabel(step.v);
    case 'room': return roomLabel(step.v);
    case 'known': return KNOWN_CARDS_LABEL;
    case 'reached': return reachedLabel(step.street);
    case 'lastact': return lastactLabel(step.street);
    case 'wonbb': return wonbbLabel(step.lo, step.hi);
    case 'result': return resultLabel(step.v);
    case 'stack': return stackLabel(step.lo, step.hi, step.incl === true);
    case 'game': return `${step.stakes || (step.bb !== undefined ? `NL $${Math.round(step.bb * 10000) / 100}` : '')} ${step.mode === 'fast' ? t('Zoom') : step.mode} ${tsizeName(step.tsize)}`;
    case 'cells': return cellsLabel(step.v);
    case 'hv': return t('{street}: {cats}', {
      street: STREET_CAPTION[step.street],
      cats: step.cats.map((key) => isHvKey(key) ? st(HV_CATEGORY_LABELS[key]) : key).join(', '),
    });
    case 'allin': return allinLabel(step.street);
    case 'row': return step.key;
    case 'next': return `${step.street}: ${step.a}`;
    case 'faced': return `${step.street}: ${step.a}`;
    case 'betsize': return step.bucket;
    case 'session': return t('Session {start}', { start: step.start.slice(0, 16).replace('T', ' ') });
    case 'table': return step.v.join(', ');
    case 'tourn': return t('Tournament {ids}', { ids: step.v.join(', ') });
    case 'with': return step.player_ids && step.player_ids.length > 1 ? t('With {n} players', { n: step.player_ids.length }) : t('With player {id}', { id: step.player_id });
    case 'raiser': return raiserLabel(step.v);
    case 'covering': return coveringLabel(step.v);
    case 'noallin': return NO_ALLIN_LABEL;
    case 'nohu': return NO_HEADS_UP_LABEL;
    case 'bounty': return bountyLabel(step.v);
    case 'vs': return vsLabel(step.v);
    case 'line': return t('Custom line');
  }
}

export function splitOwnSteps(steps: Step[]): OwnSteps {
  const out: OwnSteps = { rows: [], other: [] };
  for (const s of steps) {
    const kind = s.k as OwnKind;
    if (s.k === 'row') {
      if (out.rows.some((r) => r.key === s.key)) out.other.push(s);
      else out.rows.push(s);
    } else if (s.k === 'line') {
      const slot = isActionsLineStep(s) ? 'actions' : 'custom';
      if (out[slot] === undefined) out[slot] = s;
      else out.other.push(s);
    } else if (s.k === 'month' && s.year !== undefined) {
      // a Month split row (one year's month): the Session tab edits months of every year only
      out.other.push(s);
    } else if (s.k === 'room' && s.v.length !== 1) {
      // the General tab's Room select holds one room (Hand2Note's Room is one value)
      out.other.push(s);
    } else if (OWN_ORDER.includes(kind) && (out as unknown as Record<string, Step | undefined>)[kind] === undefined) {
      (out as unknown as Record<string, Step>)[kind] = s;
    } else {
      out.other.push(s);
    }
  }
  return out;
}

function isEmpty(s: Step): boolean {
  switch (s.k) {
    case 'pos': case 'stakes': case 'tsize': case 'hour': case 'dow': case 'month': case 'cells': case 'room': return s.v.length === 0;
    case 'date': return !s.from && !s.to && !s.last_session;
    case 'stack': case 'wonbb': return s.lo <= 0 && s.hi == null;
    default: return false;
  }
}

/**
 * Drop empty steps, fill labels, order the own steps as `OWN_ORDER` (quick-filter rows as given,
 * then the Actions-tab line and the Custom Filter line, then Hand2Note's chip order); others follow
 * unchanged. Spot steps come first: the last one is the page's hit point.
 */
export function normaliseOwnSteps(steps: Step[]): Step[] {
  const parts = splitOwnSteps(steps);
  const own: Step[] = [];
  for (const kind of OWN_ORDER) {
    if (kind === 'row') {
      for (const r of parts.rows) own.push({ ...r, label: stepLabel(r) });
    } else {
      const s = parts[kind];
      if (s && !isEmpty(s)) own.push({ ...s, label: stepLabel(s) } as Step);
    }
    if (kind === 'row') {
      for (const line of [parts.actions, parts.custom]) {
        if (line && line.dsl) own.push({ ...line, label: stepLabel(line) } as Step);
      }
    }
  }
  return [...own, ...parts.other];
}

// ── Chips: Hand2Note's Actions tab gives every part its own chip ─────────────────────────────

/** The part of a step a chip stands for: an Actions-tab line step has one chip per part, other steps one (null). */
export type ChipPart = RowsPart;

export interface StepChip {
  label: string;
  part: ChipPart | null;
}

/**
 * The chips of one step. An Actions-tab line step (one `line` step carrying `rows`) shows
 * Hand2Note's separate chips: Faced, "Preflop: …", "Flop: …", "Turn: …", "River: …";
 * any other step one chip with `label(step)`. A street's line (`sline`) is one chip: its values
 * are one row of the map, never parts to remove one at a time.
 */
export function stepChips(step: Step, label: (s: Step) => string = stepLabel): StepChip[] {
  if (isActionsLineStep(step)) {
    const parts = describeRowParts(step.rows);
    if (parts.length) return parts.map((p) => ({ label: p.text, part: p.part }));
  }
  return [{ label: label(step), part: null }];
}

/**
 * The step without one chip's part: the Actions-tab line rebuilt from the other parts (one line
 * step still, so the remaining streets keep their meaning); null when nothing is left (or the
 * step has no parts), i.e. the step goes. An `sline` has none: it goes whole, and the later
 * streets' lines with it (lib/modern/filter.ts `settleLines`).
 */
export function withoutChipPart(step: Step, part: ChipPart | null): Step | null {
  if (part === null || !isActionsLineStep(step)) return null;
  return actionsLineStep(rowsWithoutPart(step.rows, part));
}

export interface DatePresetDef {
  id: string;
  label: string;
  /** "YYYY-MM-DD" (a whole day) or "YYYY-MM-DDTHH:MM:SS" (an exact time, hour-based presets). */
  from?: string;
  to?: string;
  /** Hand2Note's preset rows: 1 = All Time / Today / This …, 2 = Last … */
  row?: 1 | 2;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Months added to a UTC instant (ms): month moved, day clamped to its length, time kept. */
function addMonthsUtc(ms: number, months: number): number {
  const d = new Date(ms);
  const time = ms - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth();
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), days)) + time;
}

/** Local "YYYY-MM-DDTHH:MM:00" (the clock of hands.played_at). */
function formatLocalMinute(d: Date): string {
  return `${formatLocalDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
}

let appDayStartHour = 0;

/** The app-wide "Day starts at (hour)" setting; presets default to it (kept in sync by `useDayStartHour`). */
export function setAppDayStartHour(hour: number): void {
  appDayStartHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 0;
}

export function getAppDayStartHour(): number {
  return appDayStartHour;
}

/** A bound on the local clock as milliseconds for comparison. Treat the wall reading as
 * UTC so a DST transition cannot move it. Whole days start at the configured hour. */
export function boundMs(bound: string): number {
  return bound.length === 10
    ? Date.parse(`${bound}T00:00:00Z`) + appDayStartHour * HOUR_MS
    : Date.parse(`${bound.slice(0, 19)}Z`);
}

/** "Day starts at (hour)": before that hour it is still the previous calendar day. */
export function shiftForDayStart(now: Date, dayStartHour: number): Date {
  // Compare wall hours directly. A DST change can make a local day 23 or 25 hours long.
  return now.getHours() < dayStartHour ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1) : now;
}

// ── "Last N units" ──────────────────────────────────────────────────────────────────────────

export type LastUnit = 'hours' | 'days' | 'months' | 'years';
export const LAST_UNITS: readonly LastUnit[] = ['hours', 'days', 'months', 'years'];
/** The "Last Session" preset: resolved by the backend (`last_session` on the date step), no dates here. */
export const LAST_SESSION_ID = 'lastsession';

/** Hand2Note's value select per unit: 0-23 hours, 0-30 days, 0-11 months, 0-4 years. */
export const LAST_MAX: Record<LastUnit, number> = { hours: 23, days: 30, months: 11, years: 4 };

/**
 * The "Last N" field after the user typed / picked `text` with `unit`. 0, empty or junk = no Last
 * filter (Hand2Note: a count of 0 is no Last filter): n is 0 and the period goes back to All
 * Time. A unit that holds fewer values clamps the number (30 days -> months gives 11). Hand2Note
 * keeps the count when only the unit changes; we clamp because the select lists
 * no such value, and a stored out-of-range value would otherwise be impossible to show.
 */
export function lastFieldChange(text: string, unit: LastUnit): { n: number } {
  const v = Math.trunc(Number(text));
  return { n: Math.min(Number.isFinite(v) && v > 0 ? v : 0, LAST_MAX[unit]) };
}

/** Values of the Last N select: 0..max of the unit; a stored value above it (48 hours) stays listed. */
export function lastCountOptions(unit: LastUnit, current: number): string[] {
  return Array.from({ length: Math.max(LAST_MAX[unit], current > 0 ? current : 0) + 1 }, (_, i) => String(i));
}

/** Preset id of a custom "Last N units" period: "last:3:days". */
export function lastPresetId(n: number, unit: LastUnit): string {
  return `last:${n}:${unit}`;
}

/** { n, unit } of a "last:N:unit" id; null for anything else. */
export function parseLastId(id: string): { n: number; unit: LastUnit } | null {
  const m = /^last:(\d{1,4}):(hours|days|months|years)$/.exec(id);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 ? { n, unit: m[2] as LastUnit } : null;
}

/** What the "or Last [N] [unit]" selects show. */
export type LastField = { n: number; unit: LastUnit };
/** The Last field state of the date panel: what it shows and the period (`periodKey`) it last followed. */
export type LastFieldState = { seen: string; field: LastField };

/** Identity of a period for the Last field (the panel compares periods by it). */
export function periodKey(period: DatePeriod): string {
  return JSON.stringify(period);
}

/**
 * The Last field for a period: a Last-N preset shows its own count and unit (a stored count above
 * the select's max, 48 hours, is shown as is); every other period (All Time, a preset, a range)
 * shows "0 hours". In Hand2Note's dialog the Last field reads 0 hours after any other date
 * change; only a change of the Last field itself sets it to something else.
 */
export function lastFieldOfPeriod(period: DatePeriod): LastField {
  const last = period.kind === 'preset' ? parseLastId(period.id) : null;
  return last ? { n: last.n, unit: last.unit } : { n: 0, unit: 'hours' };
}

/** The Last field state the panel starts with. */
export function initLastField(period: DatePeriod): LastFieldState {
  return { seen: periodKey(period), field: lastFieldOfPeriod(period) };
}

/**
 * The Last field after the period may have changed. A period the field has already followed keeps
 * the field (an unchanged period keeps the picked unit; picking 0 keeps its unit); a period set
 * from anywhere else (preset, range, Reset, an outside change) resets it with lastFieldOfPeriod.
 * Returns `state` itself when nothing changes.
 */
export function syncLastField(state: LastFieldState, period: DatePeriod): LastFieldState {
  const key = periodKey(period);
  return key === state.seen ? state : { seen: key, field: lastFieldOfPeriod(period) };
}

/**
 * The user picked `text` in the Last N select or `unit` in the unit select while `period` is in
 * force. Returns the field to show and the period to send (null = nothing to send). As in
 * Hand2Note's dialog, the change applies when it differs from the current filter. n > 0 is
 * "Last n units"; n = 0 is All Time, so with the count at 0 a new unit clears a preset or a
 * date range back to All Time and keeps the picked unit. The count clamps to the unit
 * (lastFieldChange).
 *
 * Deliberate difference on All Time: a unit change at 0 sends nothing here. In Hand2Note the
 * period stays All Time, but the dialog then shows Reset and Apply sends the filter again.
 * Our period carries no unit, so there is nothing to send, and a later Reset to All Time keeps
 * the picked unit instead of going back to 0 hours.
 */
export function editLastField(period: DatePeriod, text: string, unit: LastUnit): { state: LastFieldState; next: DatePeriod | null } {
  const { n } = lastFieldChange(text, unit);
  const next: DatePeriod | null = n > 0 ? { kind: 'preset', id: lastPresetId(n, unit) } : period.kind !== 'all' ? { kind: 'all' } : null;
  return { state: { seen: periodKey(next ?? period), field: { n, unit } }, next };
}

const SINGLE_LAST: Record<LastUnit, () => string> = {
  hours: () => t('Last hour'), days: () => t('Last day'), months: () => t('Last month'), years: () => t('Last year'),
};

/** "Last 3 days", "Last hour" (the Hand2Note chip text: no number for 1). */
export function lastLabel(n: number, unit: LastUnit): string {
  return n === 1 ? SINGLE_LAST[unit]() : t('Last {n} {unit}', { n, unit: pluralWord(n, unit.slice(0, -1), unit) });
}

/**
 * The window of "Last N units": N hours / days / months / years back from now, until now, as
 * Hand2Note does it on the current UTC time (the day start hour
 * plays no part): days are 24 h each, months and years move the UTC date with the day of month
 * clamped (add months / years). Sent as the local time of that instant (hands.played_at's clock).
 */
function lastWindow(n: number, unit: LastUnit, realNow: Date): { from: string } {
  const now = realNow.getTime();
  switch (unit) {
    case 'hours': return { from: formatLocalMinute(new Date(now - n * HOUR_MS)) };
    case 'days': return { from: formatLocalMinute(new Date(now - n * DAY_MS)) };
    case 'months': return { from: formatLocalMinute(new Date(addMonthsUtc(now, -n))) };
    case 'years': return { from: formatLocalMinute(new Date(addMonthsUtc(now, -12 * n))) };
  }
}

/** Inclusive local dates. The backend applies the same day start as for a custom range. */
function calendarWindow(id: 'today' | 'week' | 'month' | 'year', realNow: Date, dayStartHour: number): { from: string; to: string } {
  const day = shiftForDayStart(realNow, dayStartHour);
  const y = day.getFullYear();
  const m = day.getMonth();
  let from = day;
  let to = day;
  if (id === 'week') {
    const monday = day.getDate() - ((day.getDay() + 6) % 7);
    from = new Date(y, m, monday);
    to = new Date(y, m, monday + 6);
  } else if (id === 'month') {
    from = new Date(y, m, 1);
    to = new Date(y, m + 1, 0);
  } else if (id === 'year') {
    from = new Date(y, 0, 1);
    to = new Date(y, 11, 31);
  }
  return { from: formatLocalDate(from), to: formatLocalDate(to) };
}

/** Ids that older versions stored, mapped to today's preset (others fall back to their stored dates). */
const LEGACY_PRESETS: Record<string, string> = { last3: 'last:3:months' };

/** Shared by Reports, Statistics, Sessions, hand lists and import. Calendar presets send
 * local dates. Rolling windows send an exact start. Last Session is resolved on the server. */
export function sessionPresets(realNow: Date = new Date(), dayStartHour: number = appDayStartHour): DatePresetDef[] {
  const last = (n: number, unit: LastUnit) => lastWindow(n, unit, realNow);
  const cal = (id: 'today' | 'week' | 'month' | 'year') => calendarWindow(id, realNow, dayStartHour);
  return [
    { id: 'all', label: t('All Time'), row: 1 },
    { id: 'today', label: t('Today'), ...cal('today'), row: 1 },
    { id: 'week', label: t('This Week'), ...cal('week'), row: 1 },
    { id: 'month', label: t('This Month'), ...cal('month'), row: 1 },
    { id: 'year', label: t('This Year'), ...cal('year'), row: 1 },
    { id: 'last24h', label: t('Last 24 Hours'), ...last(24, 'hours'), row: 2 },
    { id: 'lastweek', label: t('Last Week'), ...last(7, 'days'), row: 2 },
    { id: 'lastmonth', label: t('Last Month'), ...last(1, 'months'), row: 2 },
    { id: 'lastyear', label: t('Last Year'), ...last(1, 'years'), row: 2 },
    { id: LAST_SESSION_ID, label: t('Last Session'), row: 2 },
  ];
}

/**
 * A preset by id: a fixed preset, Last Session, a "last:N:unit" period, or a legacy id that maps
 * to one. undefined for an unknown id.
 */
export function findPreset(id: string, realNow: Date = new Date(), dayStartHour: number = appDayStartHour): DatePresetDef | undefined {
  const key = LEGACY_PRESETS[id] ?? id;
  const fixed = sessionPresets(realNow, dayStartHour).find((p) => p.id === key);
  if (fixed) return fixed;
  const lastN = parseLastId(key);
  if (!lastN) return undefined;
  return { id: key, label: lastLabel(lastN.n, lastN.unit), ...lastWindow(lastN.n, lastN.unit, realNow), row: 2 };
}

// ── Relative date presets stored on date steps ──────────────────────────────────────────────

/** A date step as the page state keeps it: the backend never sees `preset` (see `stripUiFields`). */
export type PresetDateStep = Of<'date'> & { preset?: string };

/** Preset id stored on a date step ('today', 'week', 'last:3:days', ...), if it is a relative preset. */
export function presetOf(step: Step): string | undefined {
  if (step.k !== 'date') return undefined;
  const id = (step as PresetDateStep).preset;
  return typeof id === 'string' ? id : undefined;
}

/**
 * A date step that follows a preset: from/to are re-derived from `now` by `resolvePresets`;
 * Last Session carries `last_session` instead. null for All Time.
 */
export function presetDateStep(preset: DatePresetDef, now: Date = new Date()): Step | null {
  if (preset.id === LAST_SESSION_ID) {
    return { k: 'date', last_session: true, label: preset.label, preset: preset.id } as PresetDateStep as Step;
  }
  const fresh = findPreset(preset.id, now) ?? preset;
  if (!fresh.from && !fresh.to) return null;
  return { k: 'date', from: fresh.from, to: fresh.to, label: fresh.label, preset: fresh.id } as PresetDateStep as Step;
}

/**
 * A page's own steps with its quick-filter rows (the ones `splitOwnSteps` keeps as rows) tagged
 * as one group `id` when there are two or more: the backend checks them together, as Hand2Note
 * checks a page's Quick Filters (types.ts `grp`), instead of one after another. `id` must be
 * unique in the chain (the composition passes the page's position in it).
 */
export function groupQuickRows(own: readonly Step[], id: number): Step[] {
  const rows = new Set(splitOwnSteps([...own]).rows);
  if (rows.size < 2) return own as Step[];
  return own.map((s) => (s.k === 'row' && rows.has(s) ? { ...s, grp: id } : s));
}

/** Re-derive from/to of every date step carrying a known preset id. Same array when nothing changes. */
export function resolvePresets(steps: readonly Step[], now: Date = new Date(), dayStart = appDayStartHour): Step[] {
  if (!steps.some((s) => presetOf(s))) return steps as Step[];
  return steps.map((s) => {
    const id = presetOf(s);
    const p = id ? findPreset(id, now, dayStart) : undefined;
    if (!p || !p.from) return s;
    return { ...(s as PresetDateStep), from: p.from, to: p.to, preset: p.id } as Step;
  });
}

// ── The period a date filter shows (shared by every date filter UI) ────────────────────────

/** What a date filter is set to: All Time, a preset (fixed, Last Session or "last:N:unit"), or a date range. */
export type DatePeriod =
  | { kind: 'all' }
  | { kind: 'preset'; id: string }
  | { kind: 'range'; from?: string; to?: string };

/** The period of a (stored) date step: its preset when it still names one, else its dates. */
export function periodOfStep(step: Step | undefined, now: Date = new Date()): DatePeriod {
  if (!step || step.k !== 'date') return { kind: 'all' };
  if (step.last_session) return { kind: 'preset', id: LAST_SESSION_ID };
  const id = presetOf(step);
  const preset = id ? findPreset(id, now) : undefined;
  if (preset && (preset.from || preset.to)) return { kind: 'preset', id: preset.id };
  if (step.from || step.to) return { kind: 'range', from: step.from, to: step.to };
  return { kind: 'all' };
}

/** The date step of a period (relative presets stay relative); null for All Time or an empty range. */
export function stepOfPeriod(period: DatePeriod, now: Date = new Date()): Step | null {
  if (period.kind === 'all') return null;
  if (period.kind === 'preset') {
    const preset = findPreset(period.id, now);
    return preset ? presetDateStep(preset, now) : null;
  }
  if (!period.from && !period.to) return null;
  return { k: 'date', from: period.from || undefined, to: period.to || undefined, label: dateLabel(period.from, period.to) };
}

/** Button / chip text of a period: "All Time", the preset name, "From … to …". */
export function periodLabel(period: DatePeriod, now: Date = new Date(), dayStartHour: number = appDayStartHour): string {
  if (period.kind === 'all') return t('All Time');
  if (period.kind === 'preset') return findPreset(period.id, now, dayStartHour)?.label ?? t('All Time');
  return dateLabel(period.from, period.to);
}

/**
 * Drop the fields the backend does not take (`preset` on date steps, the editor models `rows` /
 * `line` / `name` on line steps); keeps `label` unless `keepLabel` is false.
 */
export function stripUiFields(steps: readonly Step[], keepLabel = true): Step[] {
  return steps.map((step) => {
    const rest = { ...step } as Record<string, unknown>;
    delete rest.preset;
    if (step.k === 'line') for (const f of LINE_UI_FIELDS) delete rest[f];
    if (!keepLabel) delete rest.label;
    return rest as unknown as Step;
  });
}
