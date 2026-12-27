/**
 * Compare two fields, pure (spec docs/specs/FIELD.md §12; tests in tests/field-compare.test.ts).
 * The Field part's own "Compare with…" picker reads a second field (the B side) next to the A
 * side: another stake, room or table size, the previous period, or the bar's own period /
 * checkpoint comparison. The two sides never overlap: when the filter does not fix the compared
 * kind to one value, the picker picks a pair and narrows the A side to the A value for every block
 * of the Field part, while the global filter stays as it is. The bar's checkpoint narrows the A side
 * to the hands after the checkpoint; the bar's period is offered only when it lies outside the
 * filter's dates (`barASide`).
 *
 * Not checked against Hand2Note: chosen (Hand2Note shows no field), including the rule that marks
 * a difference (`fieldDifference`).
 */
import { intervalsApart } from '@/lib/focus/rank';
import { COMPARE_THIN_SAMPLE, baselineFor, wilsonBand, type Rate } from '@/lib/modern/compare';
import type { CompareTarget } from '@/lib/modern/filter';
import { dateLabel } from '@/lib/reports/steps';
import type { ReportQuery, Step } from '@/lib/reports/types';
import type { FieldCompareSide } from './blocks';
import { tableSizeName } from './cohort';
import { clipDate } from './open';
import type { FieldParams, FieldScope } from './types';
import { t } from '@/lib/i18n';

/**
 * Opportunities both sides need before a difference is marked. Not checked against Hand2Note:
 * chosen, the comparison's own thin-sample line (`COMPARE_THIN_SAMPLE`).
 */
export const FIELD_COMPARE_MIN = COMPARE_THIN_SAMPLE;

/** The kinds a pair can be picked in. */
export type FieldScopeKind = 'stakes' | 'room' | 'tsize';

export const FIELD_SCOPE_KINDS: readonly FieldScopeKind[] = ['stakes', 'room', 'tsize'];

/**
 * The picker's choice (screen state, not stored). A scope kind names the B value and, when the
 * filter doesn't fix the kind, the A value of the pair (absent = the value with most hands).
 */
export type FieldCompareChoice =
  | { kind: 'off' }
  | { kind: 'stakes'; b: string; a?: string }
  | { kind: 'room'; b: number; a?: number }
  | { kind: 'tsize'; b: number; a?: number }
  | { kind: 'previous_period' }
  | { kind: 'bar' };

export type FieldCompareKind = FieldCompareChoice['kind'];

/** One value of a scope kind as the picker lists it. */
export interface FieldValue {
  value: string | number;
  /** "$0.10/$0.25", "GG Network", "6-max". */
  name: string;
}

/** The bar's own comparison as the picker sees it (lib/modern/compare.ts, components/reports/compare-context.ts). */
export interface FieldCompareBar {
  target: CompareTarget;
  /** Its hands (`compareQuery`); null when no request gives them. */
  baseline: ReportQuery | null;
  /** `compareSource(...).name`. */
  name: string;
  /** Why it shows no numbers; null = it does. */
  block: string | null;
}

export interface FieldCompareInput {
  /** The A side as the filter gives it (the Stats tab's request). */
  params: FieldParams;
  /** The A side's `FieldResponse.scope` (unnarrowed): values with hands, and the picker's lists. */
  scope: FieldScope;
  /** Whether the filter has a date step (Previous period needs one). */
  hasDate: boolean;
  /** The previous period's hands (`compareQuery(filter, {kind: 'previous_period'})`); null when there is none. */
  previous: ReportQuery | null;
  /** The bar's comparison; null when none is set. */
  bar: FieldCompareBar | null;
}

export interface FieldCompareOption {
  kind: FieldCompareKind;
  label: string;
  /** Why it can't be picked; null = it can. */
  disabled: string | null;
  /** B values to pick from (scope kinds); [] otherwise. */
  values: FieldValue[];
  /** A values of a pair (the filter does not fix the kind); null when A is the filter as it is. */
  aValues: FieldValue[] | null;
}

// ── Values ──────────────────────────────────────────────────────────────────────────────────

function roomName(scope: FieldScope, id: number): string {
  return (scope.all_rooms.find((r) => r.id === id) ?? scope.rooms.find((r) => r.id === id))?.name ?? t('Room {id}', { id });
}

/** A side's name: the stake, the room's name, "6-max" (§12). */
export function sideName(kind: FieldScopeKind, value: string | number, scope: FieldScope): string {
  if (kind === 'stakes') return String(value);
  if (kind === 'room') return roomName(scope, Number(value));
  return tableSizeName(Number(value));
}

/** Values of a kind: in the target's hands of the filter (`all` false) or of the whole session type (`all` true). */
export function kindValues(kind: FieldScopeKind, scope: FieldScope, all: boolean): FieldValue[] {
  const raw: (string | number)[] = kind === 'stakes'
    ? (all ? scope.all_stakes : scope.stakes)
    : kind === 'room'
      ? (all ? scope.all_rooms : scope.rooms).map((r) => r.id)
      : (all ? scope.all_table_sizes : scope.table_sizes);
  return raw.map((value) => ({ value, name: sideName(kind, value, scope) }));
}

const STEP_KIND: Readonly<Record<FieldScopeKind, 'stakes' | 'room' | 'tsize'>> = { stakes: 'stakes', room: 'room', tsize: 'tsize' };

/** The chain's one value of a kind (a step of that kind with exactly one value); null otherwise. */
function chainValue(kind: FieldScopeKind, chain: readonly Step[] | undefined): string | number | null {
  const step = chain?.find((s) => s.k === STEP_KIND[kind]);
  if (!step || !('v' in step) || !Array.isArray(step.v) || step.v.length !== 1) return null;
  return step.v[0] as string | number;
}

/**
 * The A side's one value of a kind, when the filter fixes it: a step with one value, or hands of
 * one value only. Null when the hands mix values (then the picker picks a pair).
 */
export function fixedValue(kind: FieldScopeKind, chain: readonly Step[] | undefined, scope: FieldScope): string | number | null {
  const own = chainValue(kind, chain);
  if (own !== null) return own;
  const values = kindValues(kind, scope, false);
  return values.length === 1 ? values[0].value : null;
}

const ONLY_ONE: Readonly<Record<FieldScopeKind, string>> = {
  stakes: t('Only one stake in these hands.'),
  room: t('Only one room in these hands.'),
  tsize: t('Only one table size in these hands.'),
};

const KIND_WORDS: Readonly<Record<FieldCompareKind, string>> = {
  stakes: t('Stakes'),
  room: t('Room'),
  tsize: t('Table size'),
  previous_period: t('Previous period'),
  bar: t('From the bar'),
  off: t('Off'),
};

/** Comparisons from the bar the Field reads: the target's own past. A player or the regulars are not read here. */
const BAR_KINDS: ReadonlySet<CompareTarget['kind']> = new Set(['period', 'previous_period', 'checkpoint']);

/** Whether the bar's comparison is one the Field reads ("From the bar"). */
export function barReadable(bar: FieldCompareBar | null): boolean {
  return bar !== null && BAR_KINDS.has(bar.target.kind);
}

type DateStep = Extract<Step, { k: 'date' }>;

/** One second, the precision of an exact date bound (both exact bounds are inclusive on the backend). */
const BOUND_STEP_MS = 1000;

const DAY_MS = 86_400_000;

/** The first bound after an end bound: the next day after a day, else the exact second after it. */
function boundAfter(bound: string): string {
  if (bound.length === 10) return new Date(Date.parse(`${bound}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${bound.slice(0, 19)}Z`) + BOUND_STEP_MS).toISOString().slice(0, 19);
}

/**
 * The A side of the bar's comparison (§12), so the two sides don't overlap:
 * - `as_is`: A is the filter (previous period: the window before the filter's, disjoint already;
 *   a checkpoint the filter's dates start after; a period outside the filter's dates);
 * - `narrowed`: a checkpoint inside or before the filter's dates: A is the filter's hands after the
 *   checkpoint (B is the hands up to it, `compareQuery`), `step` its date range;
 * - `none`: no A side without overlap (the filter's dates end before the checkpoint, or the
 *   period meets them), `reason` says so and the option is disabled.
 * Under Last Session the session's dates are known only to the backend: A stays as it is. Not
 * checked against Hand2Note: chosen (Hand2Note shows no field).
 */
export type BarASide = { kind: 'as_is' } | { kind: 'narrowed'; step: DateStep } | { kind: 'none'; reason: string };

export function barASide(a: FieldParams, bar: FieldCompareBar): BarASide {
  const asIs: BarASide = { kind: 'as_is' };
  const own = a.chain?.find((s): s is DateStep => s.k === 'date');
  if (own?.last_session) return asIs;
  const c = bar.target;
  if (c.kind === 'period') {
    return clipDate(own, { k: 'date', from: c.from, to: c.to }) === null
      ? asIs
      : { kind: 'none', reason: t('This period overlaps your date range. Pick dates outside it, or another comparison.') };
  }
  if (c.kind !== 'checkpoint') return asIs;
  const bDate = bar.baseline?.chain.find((s): s is DateStep => s.k === 'date');
  if (!bDate?.to) return asIs;
  const step = clipDate(own, { k: 'date', from: boundAfter(bDate.to) });
  if (!step) return { kind: 'none', reason: t('Your date range ends before this checkpoint.') };
  if (own && step.from === own.from && step.to === own.to) return asIs;
  return { kind: 'narrowed', step };
}

/** A's request with its date step replaced by `step` (or put first when it has none). */
function withDate(a: FieldParams, step: DateStep): FieldParams {
  const rest = (a.chain ?? []).filter((s) => s.k !== 'date');
  return { ...a, chain: [step, ...rest] };
}

/** Said when the bar compares with a player or the regulars (§12); null otherwise. */
export function barNote(bar: Pick<FieldCompareBar, 'target' | 'name'> | null): string | null {
  if (!bar || BAR_KINDS.has(bar.target.kind)) return null;
  return t('{source}: not read on the Field. Use Compare with… for a second field.', { source: bar.name });
}

function scopeOption(kind: FieldScopeKind, input: FieldCompareInput): FieldCompareOption {
  const all = kindValues(kind, input.scope, true);
  const fixed = fixedValue(kind, input.params.chain, input.scope);
  if (fixed !== null) {
    const values = all.filter((v) => v.value !== fixed);
    return { kind, label: KIND_WORDS[kind], disabled: values.length > 0 ? null : ONLY_ONE[kind], values, aValues: null };
  }
  const aValues = kindValues(kind, input.scope, false);
  const usable = all.length > 1 && aValues.length > 0;
  return { kind, label: KIND_WORDS[kind], disabled: usable ? null : ONLY_ONE[kind], values: all, aValues };
}

/**
 * The A value of a pair in effect for B value `b` (§12): the asked A when it is listed and is not
 * `b`, else the first listed value that is not `b` (the one with most hands). Undefined when the
 * option has no pair or no other value. The plan and the picker's "Your side" both read it.
 */
export function effectiveA(option: Pick<FieldCompareOption, 'aValues'>, b: string | number, a?: string | number): FieldValue | undefined {
  return option.aValues?.find((v) => v.value === a && v.value !== b) ?? option.aValues?.find((v) => v.value !== b);
}

/** What the picker offers, in order (§12): Stakes, Room, Table size, Previous period, From the bar (when readable), Off. */
export function fieldCompareOptions(input: FieldCompareInput): FieldCompareOption[] {
  // Tournament "stakes" are blind levels, which every tournament climbs through: no stakes pair there
  const kinds = input.params.session_type === 'tournament' ? FIELD_SCOPE_KINDS.filter((k) => k !== 'stakes') : FIELD_SCOPE_KINDS;
  const out = kinds.map((k) => scopeOption(k, input));
  out.push({
    kind: 'previous_period',
    label: KIND_WORDS.previous_period,
    disabled: !input.hasDate ? t('Pick a date range first.') : input.previous ? null : t('This date range has no window of the same length before it.'),
    values: [],
    aValues: null,
  });
  if (input.bar && barReadable(input.bar)) {
    const side = barASide(input.params, input.bar);
    const disabled = input.bar.block
      ?? (input.bar.baseline ? null : t('This comparison has no hands.'))
      ?? (side.kind === 'none' ? side.reason : null);
    out.push({ kind: 'bar', label: t('From the bar: {name}', { name: input.bar.name }), disabled, values: [], aValues: null });
  }
  out.push({ kind: 'off', label: KIND_WORDS.off, disabled: null, values: [], aValues: null });
  return out;
}

/** The choice the picker starts on: the bar's comparison while it has a readable one (§12), else off. */
export function defaultFieldCompare(bar: FieldCompareBar | null): FieldCompareChoice {
  return barReadable(bar) && bar?.baseline && !bar.block ? { kind: 'bar' } : { kind: 'off' };
}

// ── Params ──────────────────────────────────────────────────────────────────────────────────

/** One side's hands: one value of a scope kind, or a period from the bar / the previous period. */
export type FieldSideSpec =
  | { kind: 'stakes'; value: string }
  | { kind: 'room'; value: number }
  | { kind: 'tsize'; value: number }
  | { kind: 'period'; target: CompareTarget; baseline: ReportQuery };

/** The step a scope value narrows to. */
export function scopeStepFor(kind: FieldScopeKind, value: string | number): Step {
  if (kind === 'stakes') return { k: 'stakes', v: [String(value)] };
  if (kind === 'room') return { k: 'room', v: [Number(value)] };
  return { k: 'tsize', v: [Number(value)] };
}

/**
 * A side's request (§12): stakes → the chain with its `stakes` and `game` steps replaced by the
 * one stake; room → `room` replaced; table size → `tsize` replaced; a period → `baselineFor`, which
 * swaps the date / session step. The target and every other step stay.
 */
export function compareFieldParams(a: FieldParams, side: FieldSideSpec): FieldParams {
  if (side.kind === 'period') return baselineFor(a, side.baseline, side.target);
  const drop = (s: Step) => s.k === side.kind || (side.kind === 'stakes' && s.k === 'game');
  const chain = [...(a.chain ?? []).filter((s) => !drop(s)), scopeStepFor(side.kind, side.value)];
  return { ...a, chain };
}

export interface FieldComparePlan {
  /** The choice in effect (an unusable choice falls back to off). */
  choice: FieldCompareChoice;
  /** The A side's request: the filter's, narrowed to the A value of a pair. */
  a: FieldParams;
  /** The B side; null when off. */
  compare: FieldCompareSide | null;
  /** Steps that narrow the filter to the A side (a pair's A value), for the click-through. */
  aSteps: Step[];
  /** The source line under the header strip; null when off. */
  line: string | null;
}

/** No comparison: A is the filter as it is. */
export function offPlan(a: FieldParams): FieldComparePlan {
  return { choice: { kind: 'off' }, a, compare: null, aSteps: [], line: null };
}

const OFF = offPlan;

function sourceLine(aName: string | null, bName: string): string {
  return aName
    ? t('Comparing {a} with {b} on the Field only; your filter is unchanged.', { a: aName, b: bName })
    : t('Comparing these hands with {b} on the Field only; your filter is unchanged.', { b: bName });
}

/**
 * The two sides of a choice (§12). Off, or a choice that can't be used here (disabled, a value no
 * longer listed, the bar's comparison gone), gives no B side and A as the filter.
 */
export function planFieldCompare(choice: FieldCompareChoice, input: FieldCompareInput): FieldComparePlan {
  const a = input.params;
  switch (choice.kind) {
    case 'off':
      return OFF(a);
    case 'previous_period': {
      if (!input.previous) return OFF(a);
      const name = t('Previous period');
      const params = compareFieldParams(a, { kind: 'period', target: { kind: 'previous_period' }, baseline: input.previous });
      return { choice, a, compare: { params, name, aName: null }, aSteps: [], line: sourceLine(null, name) };
    }
    case 'bar': {
      const bar = input.bar;
      if (!bar || !barReadable(bar) || bar.block || !bar.baseline) return OFF(a);
      const side = barASide(a, bar);
      if (side.kind === 'none') return OFF(a);
      // B is built from the filter's request: `baselineFor` swaps in the bar's own date range
      const params = compareFieldParams(a, { kind: 'period', target: bar.target, baseline: bar.baseline });
      if (side.kind === 'as_is') {
        return { choice, a, compare: { params, name: bar.name, aName: null }, aSteps: [], line: sourceLine(null, bar.name) };
      }
      const aName = dateLabel(side.step.from, side.step.to);
      return {
        choice,
        a: withDate(a, side.step),
        compare: { params, name: bar.name, aName },
        aSteps: [side.step],
        line: t('Comparing the hands after the checkpoint with {b} on the Field only; your filter is unchanged.', { b: bar.name }),
      };
    }
    default: {
      const kind = choice.kind;
      const option = scopeOption(kind, input);
      if (option.disabled || !option.values.some((v) => v.value === choice.b)) return OFF(a);
      const bSpec = { kind, value: choice.b } as FieldSideSpec;
      const bName = sideName(kind, choice.b, input.scope);
      if (option.aValues === null) {
        return { choice, a, compare: { params: compareFieldParams(a, bSpec), name: bName, aName: null }, aSteps: [], line: sourceLine(null, bName) };
      }
      const pick = effectiveA(option, choice.b, choice.a);
      if (!pick) return OFF(a);
      const aParams = compareFieldParams(a, { kind, value: pick.value } as FieldSideSpec);
      return {
        choice,
        a: aParams,
        compare: { params: compareFieldParams(a, bSpec), name: bName, aName: pick.name },
        aSteps: [scopeStepFor(kind, pick.value)],
        line: sourceLine(pick.name, bName),
      };
    }
  }
}

// ── Differences ─────────────────────────────────────────────────────────────────────────────

/**
 * Whether two fields' frequencies differ enough to mark (§12): both sides with at least
 * `FIELD_COMPARE_MIN` opportunities and their Wilson intervals apart. 'up' = A above B. Null =
 * no mark (both numbers still show). Not checked against Hand2Note: chosen.
 */
export function fieldDifference(aRate: Rate, bRate: Rate): 'up' | 'down' | null {
  if (aRate.value === null || bRate.value === null || aRate.sample === null || bRate.sample === null) return null;
  if (aRate.sample < FIELD_COMPARE_MIN || bRate.sample < FIELD_COMPARE_MIN) return null;
  if (!intervalsApart(wilsonBand(aRate.value, aRate.sample), wilsonBand(bRate.value, bRate.sample))) return null;
  return aRate.value > bRate.value ? 'up' : 'down';
}

/** The trigger's text: "Compare with…", or the B side's name. */
export function pickerLabel(plan: Pick<FieldComparePlan, 'compare'>): string {
  return plan.compare ? t('Compared with {name}', { name: plan.compare.name }) : t('Compare with…');
}

/** The B side when it has no hands (§12); null otherwise. */
export function emptyBLine(name: string, hands: number | undefined): string | null {
  return hands === 0 ? t('No hands for {name}.', { name }) : null;
}
