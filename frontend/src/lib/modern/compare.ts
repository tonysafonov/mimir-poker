/**
 * The modern layout's comparison, pure (tests in tests/modern-compare.test.ts): which baselines the
 * bar offers and why one is closed, what each is called on screen, and the second number of a
 * report or a stat: always a band and a named source, with a direction of change for the own past.
 *
 * `compareQuery` (lib/modern/filter.ts) says which hands; this module says what to do with them.
 *
 * Mimir Poker's own analytics, next to Hand2Note numbers but not one of them. Not checked against
 * Hand2Note: chosen, all of it. A first column is never touched: the baseline is a second number
 * beside it.
 *
 * Money has no band here: `SplitRow` and the General cells carry no variance, so only a percent
 * with a sample gets a second number. The spot tree's money has its intervals (lib/spots/row.ts).
 */
import { t } from '@/lib/i18n';
import { bandText, type Interval, type SpotChangeDirection, type SpotRowChange } from '@/lib/spots/row';
import { cellNumber, fixed, formatPercent, grouped, handCount, bb100, pct, signed, type H2NCellInput } from '@/lib/format';
import { GENERAL_CELLS } from '@/lib/h2n-layout';
import { targetCaption } from '@/lib/players/target';
import type { SessionType } from '@/lib/players/types';
import { SUMMARY_KEY } from '@/lib/reports/split-grid';
import { dateLabel, resolvePresets } from '@/lib/reports/steps';
import type { ReportQuery, SplitColumn, SplitRow, Step } from '@/lib/reports/types';
import type { SpotTreeResponse } from '@/lib/focus/types';
import { compareQuery, isSpotStep, scopeStep, type CheckpointRef, type CompareTarget, type ModernFilter } from './filter';
import type { ReferenceFile } from '@/lib/reference-file';

/**
 * Not checked against Hand2Note: chosen: a two-sided 95% interval, the spot tree's `ci_z`. Its own
 * constant because `wilsonBand` also reads split rows and a loaded file, with no tree response at
 * hand; a tree's rows use the response's `rules.ci_z`.
 */
export const COMPARE_CI_Z = 1.96;

/**
 * Samples under which a frequency gets no direction, whatever its interval says. Not checked
 * against Hand2Note: chosen: a frequency needs hundreds of samples to settle, and under 100 a
 * change is mostly noise.
 */
export const COMPARE_THIN_SAMPLE = 100;

/** Digits of a frequency's band and change: a whole sample's worth of a percent, no more. */
const BAND_DIGITS = 1;

// ── Sources ───────────────────────────────────────────────────────────────────────────────

/** What a baseline is called on screen: no second number goes without it. */
export interface CompareSource {
  name: string;
  /** What the source is, in a sentence. */
  hint: string;
  /** The same player's earlier hands: the only baseline with a direction of change. */
  ownPast: boolean;
}

export const REGULARS_HINT = t('Regulars in your games, in the spot tree only. Weak on rooms that hide names.');

export function compareSource(
  c: CompareTarget,
  baseline: ReportQuery | null = null,
  checkpoints: readonly { id: number; name: string }[] = [],
): CompareSource {
  switch (c.kind) {
    case 'previous_period': {
      const date = baseline?.chain.find((s) => s.k === 'date');
      const hint = date?.k === 'date'
        ? t('{window}: the window of the same length right before this one.', { window: dateLabel(date.from, date.to) })
        : t('The window of the same length right before this one.');
      return { name: t('Previous period'), hint, ownPast: true };
    }
    case 'period':
      return { name: dateLabel(c.from, c.to), hint: t('The same situation in that period.'), ownPast: true };
    case 'checkpoint': {
      const point = checkpoints.find((p) => p.id === c.id);
      return {
        name: point ? t('Before {name}', { name: point.name }) : t('Before the checkpoint'),
        hint: baseline?.chain.some((s) => s.k === 'date' && s.from)
          ? t("The same situation before the checkpoint, from the filter's own start date.")
          : t('The same situation in every hand before the checkpoint.'),
        ownPast: true,
      };
    }
    case 'player':
      return { name: targetCaption(c.player).name, hint: t('Another player in the same situation.'), ownPast: false };
    case 'regulars':
      return { name: t('Regulars'), hint: REGULARS_HINT, ownPast: false };
  }
}

/** A loaded file as a baseline: says it came from outside this database. */
export function referenceSource(file: Pick<ReferenceFile, 'label' | 'created_on' | 'hands'>): CompareSource {
  const parts = [
    t('Numbers loaded from a file, not from this database'),
    ...(file.created_on ? [t('saved {date}', { date: file.created_on })] : []),
    ...(file.hands === null ? [] : [handCount(file.hands, grouped)]),
  ];
  return { name: t('File: {label}', { label: file.label }), hint: `${parts.join(', ')}.`, ownPast: false };
}

// ── What applies, and why not ─────────────────────────────────────────────────────────────

/** Regulars have no report target: the norm is read per node of the spot tree. */
export const REGULARS_WHERE = t('Regulars are read in the spot tree. This report has no regulars numbers.');

/**
 * The bar's Field option compares nothing on its own: the Field tab reads its own second field
 * (docs/specs/FIELD.md §12), and a spot's lines show the field's frequencies next to yours.
 */
export const FIELD_WHERE = t("The Field reads its own second field: Compare with… on the Field tab. A spot's lines show the field's frequencies next to yours.");

export const REFERENCE_NO_ROWS = t("A reference file holds stats and spots. This report's rows are not in it.");

export const NO_BAND_COLUMN = t('Nothing to compare in this report: only a percent with a sample has a band, and money here has none.');

const NO_CHECKPOINTS = t('No checkpoints in this database yet. Add one in Data.');

function previousPeriodBlock(f: ModernFilter): string {
  if (scopeStep(f, 'session')) return t('A picked session has no window of the same length before it.');
  const date = scopeStep(f, 'date');
  if (date?.last_session) return t('Last Session has no dates to step back from.');
  return date?.from ? t('This date range has no length to step back by.') : t('Set a start date first: All Time has nothing before it.');
}

const CHECKPOINT_BLOCK: Record<CheckpointsState, string> = {
  loaded: t('That checkpoint no longer exists.'),
  loading: t('Loading checkpoints…'),
  failed: t('The checkpoints could not be read, so this comparison has no hands.'),
};

/** The checkpoint list as a comparison reads it: until it is `loaded`, a missing one is not gone. */
export type CheckpointsState = 'loading' | 'loaded' | 'failed';

/** Why a comparison shows no numbers on reports; null = it does. `baseline` is `compareQuery`'s answer. */
export function compareBlock(
  f: ModernFilter,
  c: CompareTarget,
  baseline: ReportQuery | null,
  { checkpoints = 'loaded', session = 'cash' }: { checkpoints?: CheckpointsState; session?: SessionType } = {},
): string | null {
  if (baseline) return null;
  switch (c.kind) {
    case 'regulars': return session === 'tournament' ? REGULARS_TOURNAMENT.reason : REGULARS_WHERE;
    case 'previous_period': return previousPeriodBlock(f);
    case 'checkpoint': return CHECKPOINT_BLOCK[checkpoints];
    default: return t('This comparison does not apply to the filter.');
  }
}

/** A stored comparison on a checkpoint that was deleted: the bar clears it. */
export function isDeadCheckpoint(c: CompareTarget | undefined, checkpoints: readonly { id: number }[]): boolean {
  return c?.kind === 'checkpoint' && !checkpoints.some((p) => p.id === c.id);
}

/** Whether regulars can be read for this target, with the rule in words. */
export interface RegularsGate {
  open: boolean;
  /** The rule and what was found when open; why not when closed. */
  reason: string;
}

export const REGULARS_TOURNAMENT: RegularsGate = { open: false, reason: t('Tournaments have no regulars norm.') };

/** The spot tree's answer to a request with a norm, reduced to the gate. The rule comes from the response. */
export function regularsGate(tree: Pick<SpotTreeResponse, 'session_type' | 'norm_source' | 'cohort' | 'rules'>): RegularsGate {
  if (tree.session_type === 'tournament') return REGULARS_TOURNAMENT;
  const { min_players: players, min_player_hands: hands, min_node_hands: nodeHands, min_coverage: coverage } = tree.rules;
  const rule = t('Needs {players} regulars with {hands}+ hands in your games, {nodeHands}+ of their hands in a spot, covering {coverage} of your hands there.', {
    players: grouped(players), hands: grouped(hands), nodeHands: grouped(nodeHands), coverage: pct(coverage * 100, 0),
  });
  const { cohort } = tree;
  if (!cohort || !cohort.used || tree.norm_source !== 'regs') {
    return { open: false, reason: t('{rule} Found {found}.', { rule, found: grouped(cohort?.players ?? 0) }) };
  }
  return { open: true, reason: t('{players} regulars, {hands}. {rule}', { players: grouped(cohort.players), hands: handCount(cohort.hands, grouped), rule }) };
}

export type CompareOptionId = 'previous_period' | 'period' | 'checkpoint' | 'field' | 'regulars' | 'player';

/** The bar's sections. The order is the order of trust: the own past needs no norm and works on any room. */
export type CompareGroup = 'past' | 'field' | 'regulars' | 'other';

export interface CompareOption {
  id: CompareOptionId;
  group: CompareGroup;
  label: string;
  hint: string;
  /** Why it can't be picked; null = it can. */
  disabled: string | null;
}

export interface CompareOptionsInput {
  filter: ModernFilter;
  workspaceId: number;
  now?: Date;
  session?: SessionType;
  checkpoints: readonly CheckpointRef[];
  regulars: RegularsGate;
}

/** What the bar offers, in order: own past, then the field, then regulars, then anyone else. */
export function compareOptions({ filter, workspaceId, now = new Date(), session, checkpoints, regulars }: CompareOptionsInput): CompareOption[] {
  const previous = compareQuery(filter, { kind: 'previous_period' }, workspaceId, now, session, checkpoints);
  return [
    {
      id: 'previous_period', group: 'past', label: t('Previous period'), hint: t('The window of the same length right before this one.'),
      disabled: previous ? null : previousPeriodBlock(filter),
    },
    { id: 'period', group: 'past', label: t('A period…'), hint: t('The same situation in dates you pick.'), disabled: null },
    {
      id: 'checkpoint', group: 'past', label: t('Before a checkpoint'), hint: t('The same situation before a moment you marked.'),
      disabled: checkpoints.length > 0 ? null : NO_CHECKPOINTS,
    },
    { id: 'field', group: 'field', label: t('Field'), hint: FIELD_WHERE, disabled: FIELD_WHERE },
    { id: 'regulars', group: 'regulars', label: t('Regulars'), hint: regulars.reason, disabled: regulars.open ? null : regulars.reason },
    { id: 'player', group: 'other', label: t('Another player…'), hint: t('Someone else in the same situation.'), disabled: null },
  ];
}

export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A picked date step as a comparison: an open end counts up to today; null without a start or under Last Session. */
export function periodTarget(step: Step | null, now: Date = new Date()): Extract<CompareTarget, { kind: 'period' }> | null {
  const [date] = step ? resolvePresets([step], now) : [];
  if (date?.k !== 'date' || !date.from || date.last_session) return null;
  return { kind: 'period', from: date.from, to: date.to ?? localDay(now) };
}

/** A chain the spot tree takes: plain steps only (a spot step is a 422, lib/focus/types.ts). */
export function plainChain(chain: readonly Step[]): Step[] {
  return chain.filter((s) => !isSpotStep(s));
}

// ── The baseline of a report ──────────────────────────────────────────────────────────────

/** What a report or General request has in common. */
export interface ShownQuery {
  player_id?: number;
  alias_id?: number;
  player_ids?: number[];
  chain?: Step[];
}

/**
 * The request a screen sends, over the baseline's hands. `shown` can be narrower than the filter
 * (a screen's own step) or wider (the matrix's chain), so the baseline is carried over rather than
 * sent as it is: another player takes the target and keeps the chain, the own past takes the date
 * and drops the shown date and session, as `compareQuery` does.
 */
export function baselineFor<Q extends ShownQuery>(shown: Q, baseline: ReportQuery, c: CompareTarget): Q {
  if (c.kind === 'player') {
    const { player_id: playerId, alias_id: aliasId, player_ids: playerIds } = baseline;
    const next = { ...shown };
    delete next.player_id;
    delete next.alias_id;
    delete next.player_ids;
    return {
      ...next,
      ...(playerId === undefined ? {} : { player_id: playerId }),
      ...(aliasId === undefined ? {} : { alias_id: aliasId }),
      ...(playerIds === undefined ? {} : { player_ids: playerIds }),
    };
  }
  const date = baseline.chain.find((s) => s.k === 'date');
  const rest = (shown.chain ?? []).filter((s) => s.k !== 'date' && s.k !== 'session');
  return { ...shown, chain: date ? [date, ...rest] : rest };
}

// ── The second number ─────────────────────────────────────────────────────────────────────

/** A frequency and its sample; `value` is 0-100, null without a sample. */
export interface Rate {
  value: number | null;
  sample: number | null;
}

/**
 * Wilson interval of a frequency, 0-100; null without a sample. Not the plain normal interval: at
 * 0% or 100% on a small sample that one has no width at all.
 */
export function wilsonBand(percent: number, sample: number, z: number = COMPARE_CI_Z): Interval | null {
  if (!(sample > 0) || !Number.isFinite(percent)) return null;
  const p = Math.min(Math.max(percent / 100, 0), 1);
  const z2 = z * z;
  const scale = 1 + z2 / sample;
  const centre = (p + z2 / (2 * sample)) / scale;
  const half = (z * Math.sqrt((p * (1 - p)) / sample + z2 / (4 * sample * sample))) / scale;
  return [Math.max(centre - half, 0) * 100, Math.min(centre + half, 1) * 100];
}

const bandOf = (r: Rate) => (r.value === null || r.sample === null ? null : wilsonBand(r.value, r.sample));

/**
 * Now minus then, with the interval of the difference (Newcombe's, built from the two Wilson
 * intervals). 'unclear' when it holds 0 or a side is under `COMPARE_THIN_SAMPLE`. Null without two
 * numbers. A direction says the number moved, not that it moved the right way.
 */
export function rateChange(now: Rate, past: Rate): SpotRowChange | null {
  if (now.value === null || past.value === null) return null;
  const value = now.value - past.value;
  const a = bandOf(now);
  const b = bandOf(past);
  if (!a || !b) return { value, ci: null, direction: 'unclear' };
  const ci: Interval = [
    value - Math.hypot(now.value - a[0], b[1] - past.value),
    value + Math.hypot(a[1] - now.value, past.value - b[0]),
  ];
  const thin = (now.sample ?? 0) < COMPARE_THIN_SAMPLE || (past.sample ?? 0) < COMPARE_THIN_SAMPLE;
  const direction: SpotChangeDirection = thin ? 'unclear' : ci[0] > 0 ? 'up' : ci[1] < 0 ? 'down' : 'unclear';
  return { value, ci, direction };
}

/** The second number of a cell. `value` null with a band: a corridor from a file, no point inside it. */
export interface CompareCell {
  units: 'percent' | 'bb100';
  value: number | null;
  band: Interval | null;
  sample: number | null;
  /** Own past only. */
  change: SpotRowChange | null;
}

/** A row the baseline doesn't have: no hands there. */
export const NO_COMPARE: CompareCell = { units: 'percent', value: null, band: null, sample: null, change: null };

export function rateCompare(now: Rate, past: Rate, ownPast: boolean): CompareCell {
  const band = bandOf(past);
  if (band === null) return NO_COMPARE;
  return { units: 'percent', value: past.value, band, sample: past.sample, change: ownPast ? rateChange(now, past) : null };
}

/** The column a report compares: its first percent with a sample, the only kind that has a band. */
export function compareColumn(columns: readonly SplitColumn[]): SplitColumn | null {
  return columns.find((c) => c.format === 'pct' && !!c.sample) ?? null;
}

type Values = Readonly<Record<string, number | null>>;

function rateOf(values: Values | null | undefined, column: SplitColumn): Rate {
  const sample = column.sample ? values?.[column.sample] ?? null : null;
  return { value: sample === 0 ? null : values?.[column.id] ?? null, sample };
}

/**
 * The compare column's cells, by row key, the summary under `SUMMARY_KEY`: the two responses are
 * joined on `SplitRow.key`, so a row the baseline lacks has no cell. A baseline of one row has no
 * summary of its own (`splitSummaryRow`), and that row is its summary.
 */
export function splitCompareCells(
  now: { rows: readonly SplitRow[]; summary: Values | null },
  past: { rows: readonly SplitRow[]; summary: Values | null },
  column: SplitColumn,
  ownPast: boolean,
): Record<string, CompareCell> {
  const byKey = new Map(past.rows.map((r) => [r.key, r.values]));
  const cells: Record<string, CompareCell> = {};
  for (const r of now.rows) {
    const values = byKey.get(r.key);
    if (values) cells[r.key] = rateCompare(rateOf(r.values, column), rateOf(values, column), ownPast);
  }
  const summary = past.summary ?? (past.rows.length === 1 ? past.rows[0].values : null);
  if (summary && now.summary) cells[SUMMARY_KEY] = rateCompare(rateOf(now.summary, column), rateOf(summary, column), ownPast);
  return cells;
}

export const sampleOfCell = (cell: H2NCellInput): number | null => cell.sample ?? cell.opps ?? null;

/** A General cell as a frequency; null when it is not one: an expression or money has no sample to band. */
export function cellRate(id: string, cell: H2NCellInput | undefined): Rate | null {
  const meta = GENERAL_CELLS[id];
  if (!cell || meta?.kind !== 'action' || meta.units !== 'percent') return null;
  const value = cellNumber(cell);
  return { value: Number.isFinite(value) ? value : null, sample: sampleOfCell(cell) };
}

/** The matrix's second line, by cell id: only frequencies, the rest has no band. */
export function matrixCompareCells(
  now: Readonly<Record<string, H2NCellInput>>,
  past: Readonly<Record<string, H2NCellInput>>,
  ownPast: boolean,
): Record<string, CompareCell> {
  const cells: Record<string, CompareCell> = {};
  for (const id of Object.keys(past)) {
    const then = cellRate(id, past[id]);
    if (!then) continue;
    const cell = rateCompare(cellRate(id, now[id]) ?? { value: null, sample: null }, then, ownPast);
    if (cell.band) cells[id] = cell;
  }
  return cells;
}

// ── Text ──────────────────────────────────────────────────────────────────────────────────

const CHANGE_WORDS: Record<SpotChangeDirection, { arrow: string; label: string }> = {
  up: { arrow: '↑', label: t('Up') },
  down: { arrow: '↓', label: t('Down') },
  unclear: { arrow: '→', label: t('No clear change') },
};

export interface CompareChangeView {
  arrow: string;
  text: string;
  /** The direction in words. */
  label: string;
  /** Moved beyond chance. Up is not better: a frequency has no good side. */
  clear: boolean;
}

export interface CompareCellView {
  text: string;
  band: string | null;
  change: CompareChangeView | null;
  /** Under `COMPARE_THIN_SAMPLE`: drawn in the lowest text level. */
  thin: boolean;
  /** Everything in one sentence, source first. */
  title: string;
}

function valueText(cell: CompareCell): string {
  if (cell.value === null) return cell.band ? '' : '--';
  return cell.units === 'bb100' ? bb100(cell.value) : formatPercent(cell.value, cell.sample);
}

function cellBand(cell: CompareCell): string | null {
  if (cell.band === null) return null;
  if (cell.units === 'bb100') return bandText(cell.band, BAND_DIGITS);
  return t('{lo} to {hi}', { lo: fixed(cell.band[0], BAND_DIGITS), hi: fixed(cell.band[1], BAND_DIGITS) });
}

export function compareCellView(cell: CompareCell, source: Pick<CompareSource, 'name'>): CompareCellView {
  const text = valueText(cell);
  const band = cellBand(cell);
  const change = cell.change && {
    ...CHANGE_WORDS[cell.change.direction],
    text: signed(cell.change.value, BAND_DIGITS),
    clear: cell.change.direction !== 'unclear',
  };
  const title = [
    t('{name}: {value}', { name: source.name, value: text || band || '--' }),
    ...(text && band ? [t('likely {band}', { band })] : []),
    ...(cell.sample === null ? [] : [t('sample {n}', { n: grouped(cell.sample) })]),
    ...(change ? [`${change.label} ${change.text}`] : []),
  ].join(', ');
  return { text, band, change, thin: cell.sample !== null && cell.sample < COMPARE_THIN_SAMPLE, title };
}

const BAND_WORDS = t('The band is where the true number likely sits (95%).');
const ARROW_WORDS = t('An arrow up or down: the change is larger than chance, not that it is better.');

/** The line under a report, or above the matrix: what the second number is, in words. */
export function compareNote(source: CompareSource, stat: string | null): string {
  const what = stat ? t('{stat} compared with {name}.', { stat, name: source.name }) : t('Second line: {name}.', { name: source.name });
  return [what, BAND_WORDS, ...(source.ownPast ? [ARROW_WORDS] : [])].join(' ');
}
