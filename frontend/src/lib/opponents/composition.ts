/**
 * "Who sits with you", pure (spec docs/specs/FIELD.md §5.1-§5.2, contract ./types.ts
 * `CompositionResponse`, `FieldResponse`): the field's make-up now (from the frame's field
 * response) and per week or month (GET /api/opponents/composition), as numbers and words the block
 * draws. Nothing here counts a hand: per-hand figures are seats / hands, shares get their Wilson
 * interval from the counts. Tests: tests/field-composition.test.ts.
 *
 * Types are the classification as of now (§3.2): the block says so under its chart.
 */
import { fixed, formatMediumDate, grouped, handCount, pct, plural, signed } from '@/lib/format';
import { wilsonBand } from '@/lib/modern/compare';
import type { SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import type {
  Band, CohortKey, CompositionBucket, CompositionBy, CompositionResponse, FieldGroup, FieldResponse, TypeCohort, TypeCounts,
} from './types';
import { intlLocale, t, tc } from '@/lib/i18n';

// ── Constants ───────────────────────────────────────────────────────────────────────────────

/**
 * A bucket with fewer of the target's hands is drawn with the faint fill (§5.2, §16.1).
 * Not checked against Hand2Note: chosen.
 */
export const COMPOSITION_THIN_HANDS = 50;

/** localStorage key of the By month / By week choice (§5.2). */
export const COMPOSITION_BY_KEY = 'ohm.field.composition.by';

/** By month unless the user picked weeks. Not checked against Hand2Note: chosen. */
export const DEFAULT_COMPOSITION_BY: CompositionBy = 'month';

/** The toggle's choices, in its order. */
export const COMPOSITION_BYS: readonly CompositionBy[] = ['month', 'week'];

export const COMPOSITION_BY_WORDS: Readonly<Record<CompositionBy, string>> = {
  month: t('By month'),
  week: t('By week'),
};

/** The three types that add up to the field (§3.2), bottom of the stack first. */
export const TYPE_COHORTS: readonly TypeCohort[] = ['reg', 'fish', 'untyped'];

export const COMPOSITION_TYPE_WORDS: Readonly<Record<TypeCohort, string>> = {
  reg: t('Regs'),
  fish: tc('cohort', 'Fish'),
  untyped: t('No type'),
};

/** Under the chart (§5.2): the types are read as of today, not as of the hand. */
export const TYPES_TODAY_LINE = t('Types as your rule reads the players today.');

/** Tournaments (§3.3, §5.2): the classification reads cash hands, so there is no type split. */
export const TOURNAMENT_SPLIT_LINE = t('Tournaments: the field is not split by type.');

// ── The By month / By week choice ───────────────────────────────────────────────────────────

/** A stored or sent value as a `by`; anything else is the default. */
export function parseCompositionBy(raw: unknown): CompositionBy {
  return raw === 'week' || raw === 'month' ? raw : DEFAULT_COMPOSITION_BY;
}

type StoreRead = Pick<Storage, 'getItem'>;
type StoreWrite = Pick<Storage, 'setItem'>;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored choice; the default when nothing (or something unreadable) is stored. */
export function readCompositionBy(storage: StoreRead | null = browserStorage()): CompositionBy {
  if (!storage) return DEFAULT_COMPOSITION_BY;
  try {
    return parseCompositionBy(storage.getItem(COMPOSITION_BY_KEY));
  } catch {
    return DEFAULT_COMPOSITION_BY;
  }
}

/** Keeps the choice; a storage that refuses (private mode, quota) is ignored. */
export function writeCompositionBy(by: CompositionBy, storage: StoreWrite | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(COMPOSITION_BY_KEY, by);
  } catch {
    // the choice then lasts this visit only
  }
}

// ── Shares and per-hand numbers ─────────────────────────────────────────────────────────────

/** Seats per hand; null without hands. */
export function perHand(seats: number, hands: number): number | null {
  return hands > 0 ? seats / hands : null;
}

/** A share of hands with its 95% Wilson interval (percent), from the counts. */
export interface Share {
  hits: number;
  of: number;
  /** 0-100; null when `of` is 0. */
  pct: number | null;
  ci: Band | null;
}

export function share(hits: number, of: number): Share {
  if (!(of > 0)) return { hits, of, pct: null, ci: null };
  const value = (hits / of) * 100;
  return { hits, of, pct: value, ci: wilsonBand(value, of) };
}

// ── Over time ───────────────────────────────────────────────────────────────────────────────

/** One bucket as the chart and its tooltip read it. */
export interface CompositionPoint {
  key: string;
  /** The x axis' word: "Mar 2026" / "Mar 9". */
  label: string;
  /** The tooltip's heading: "March 2026" / "Week of Mar 9, 2026". */
  title: string;
  /** The first and last hand's start (local naive ISO). */
  from: string;
  to: string;
  /** The date step that opens the bucket's hands ([] on the total). */
  steps: Step[];
  hands: number;
  /** Under `COMPOSITION_THIN_HANDS`: drawn faint. */
  thin: boolean;
  /** Field seats per hand per type (0 without hands: a bucket always has hands). */
  perHand: TypeCounts;
  /** Every field seat per hand, the types together (the tournament series). */
  all: number;
  seats: TypeCounts;
  players: TypeCounts;
  /** Hands with at least one fish (enough hands, §3.2). */
  withFish: Share;
  /** Hands where every opponent is a reg. */
  regsOnly: Share;
  bb100: number | null;
  bb100Ci: Band | null;
  ev: number | null;
  evCi: Band | null;
  rake: number | null;
  rakeCi: Band | null;
}

const sumTypes = (c: TypeCounts): number => c.reg + c.fish + c.untyped;

export function compositionPoint(b: CompositionBucket, by: CompositionBy): CompositionPoint {
  const per = (n: number) => perHand(n, b.hands) ?? 0;
  return {
    key: b.key,
    label: bucketLabel(b.key, by),
    title: bucketTitle(b.key, by),
    from: b.from,
    to: b.to,
    steps: b.steps,
    hands: b.hands,
    thin: b.hands < COMPOSITION_THIN_HANDS,
    perHand: { reg: per(b.seats.reg), fish: per(b.seats.fish), untyped: per(b.seats.untyped) },
    all: per(sumTypes(b.seats)),
    seats: b.seats,
    players: b.players,
    withFish: share(b.hands_with_fish, b.hands),
    regsOnly: share(b.hands_regs_only, b.hands),
    bb100: b.bb100,
    bb100Ci: b.bb100_ci,
    ev: b.ev_bb100,
    // `?? null`: responses recorded before the field had it (the landing demo)
    evCi: b.ev_bb100_ci ?? null,
    rake: b.rake_bb100,
    rakeCi: b.rake_bb100_ci,
  };
}

/** The buckets, oldest first, as the response sends them. */
export function compositionPoints(r: CompositionResponse): CompositionPoint[] {
  return r.buckets.map((b) => compositionPoint(b, r.by));
}

/** One row of the Recharts data: bar heights per type (cash) or together (tournaments), the right axis' line. */
export interface CompositionChartRow {
  key: string;
  label: string;
  reg: number;
  fish: number;
  untyped: number;
  all: number;
  /** Cash: the target's bb/100 (right axis). */
  bb100: number | null;
  /** Tournaments: hands per bucket (right axis); null on a drawn-in empty slot, so the line breaks there. */
  hands: number | null;
  thin: boolean;
  /** A month (week) without hands, drawn in between buckets that have some. */
  gap: boolean;
}

/**
 * A bb/100 point whose 95% interval is wider than this either side is left off the line (and so
 * off the right axis' range): a month of 93 hands at -124 [-389 to +140] would flatten every
 * readable month to a line near 0. The tooltip still gives it. Not checked against Hand2Note: chosen.
 */
export const COMPOSITION_RATE_MAX_HALF_WIDTH = 100;

/** Whether a bucket's bb/100 is drawn on the line: it has one and its interval is not wider than the limit. */
export function rateDrawn(p: Pick<CompositionPoint, 'bb100' | 'bb100Ci'>): boolean {
  if (p.bb100 === null) return false;
  if (!p.bb100Ci) return true;
  return (p.bb100Ci[1] - p.bb100Ci[0]) / 2 <= COMPOSITION_RATE_MAX_HALF_WIDTH;
}

/** The calendar keys from `first` to `last` inclusive (months "2026-03", weeks by their Monday "2026-03-09"); null when unreadable. */
function keysBetween(first: string, last: string, by: CompositionBy): string[] | null {
  const a = keyDate(first, by);
  const b = keyDate(last, by);
  if (!a || !b || a > b) return null;
  const out: string[] = [];
  const pad = (n: number) => String(n).padStart(2, '0');
  for (let d = new Date(a); d <= b && out.length <= COMPOSITION_MAX_ROWS; ) {
    out.push(by === 'month' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    d = by === 'month' ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
  }
  return out.length > COMPOSITION_MAX_ROWS ? null : out;
}

/** Past this many months or weeks between the first and the last bucket the empty ones are not drawn in. */
const COMPOSITION_MAX_ROWS = 400;

/**
 * The chart's rows. With `by`, the months (weeks) without hands between the first and the last
 * bucket are drawn in as empty slots (`gap`: no bar, a break in the line), so the time axis is
 * even and the line never joins two buckets months apart (§5.2). A bucket's bb/100 is on the line
 * only when `rateDrawn`.
 */
export function compositionChartRows(points: readonly CompositionPoint[], by?: CompositionBy): CompositionChartRow[] {
  const rows: CompositionChartRow[] = points.map((p) => ({
    key: p.key,
    label: p.label,
    reg: p.perHand.reg,
    fish: p.perHand.fish,
    untyped: p.perHand.untyped,
    all: p.all,
    bb100: rateDrawn(p) ? p.bb100 : null,
    hands: p.hands,
    thin: p.thin,
    gap: false,
  }));
  if (!by || rows.length < 2) return rows;
  const keys = keysBetween(rows[0].key, rows[rows.length - 1].key, by);
  if (!keys) return rows;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return keys.map((key) => byKey.get(key) ?? {
    key, label: bucketLabel(key, by), reg: 0, fish: 0, untyped: 0, all: 0, bb100: null, hands: null, thin: false, gap: true,
  });
}

/** A chart needs two buckets; one bucket is said as a line (§5.2). */
export function showsChart(points: readonly CompositionPoint[]): boolean {
  return points.length >= 2;
}

// ── Bucket words ────────────────────────────────────────────────────────────────────────────

const MONTH_SHORT = new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: 'numeric' });
const MONTH_LONG = new Intl.DateTimeFormat(intlLocale(), { month: 'long', year: 'numeric' });
const DAY_SHORT = new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric' });
const DAY_MEDIUM = new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', year: 'numeric' });

/** "2026-03" / "2026-03-09" as a local date (never through UTC: the key is a calendar date). */
function keyDate(key: string, by: CompositionBy): Date | null {
  const m = by === 'month' ? /^(\d{4})-(\d{2})$/.exec(key) : /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The x axis' word: "Mar 2026" for a month, the Monday "Mar 9" for a week; the key itself when unreadable. */
export function bucketLabel(key: string, by: CompositionBy): string {
  if (key === 'total') return t('All');
  const d = keyDate(key, by);
  if (!d) return key;
  return by === 'month' ? MONTH_SHORT.format(d) : DAY_SHORT.format(d);
}

/** The tooltip's heading: "March 2026", "Week of Mar 9, 2026". */
export function bucketTitle(key: string, by: CompositionBy): string {
  if (key === 'total') return t('Every hand of the filter');
  const d = keyDate(key, by);
  if (!d) return key;
  return by === 'month' ? MONTH_LONG.format(d) : t('Week of {date}', { date: DAY_MEDIUM.format(d) });
}

/** "Mar 9, 2026 – Mar 15, 2026": the bucket's first and last hand; one date when they share a day. */
export function bucketSpan(from: string, to: string): string {
  const a = formatMediumDate(from);
  const b = formatMediumDate(to);
  return a === b ? a : `${a} – ${b}`;
}

/** "Showing the newest 60 months." (§5.2 `capped`). */
export function cappedLine(by: CompositionBy, n: number): string {
  return t('Showing the newest {n} {unit}.', { n: grouped(n), unit: by === 'month' ? plural(n, 'month') : plural(n, 'week') });
}

// ── Number words ────────────────────────────────────────────────────────────────────────────

/** Opponents per hand, one decimal: "1.2"; "--" without hands. */
export function perHandText(v: number | null): string {
  return v === null ? '--' : fixed(v, 1);
}

/** "41.2% [39.1–43.3]"; "--" without hands. */
export function shareText(s: Share): string {
  if (s.pct === null) return '--';
  if (!s.ci) return pct(s.pct, 1);
  return t('{value} [{lo}–{hi}]', { value: pct(s.pct, 1), lo: fixed(s.ci[0], 1), hi: fixed(s.ci[1], 1) });
}

/** A cost in bb/100 (rake) with its 95% interval, unsigned: "7.18 [6.91 to 7.45]"; "--" when not counted. */
export function costText(value: number | null, ci: Band | null): string {
  if (value === null) return '--';
  if (!ci) return fixed(value, 2);
  return t('{value} [{lo} to {hi}]', { value: fixed(value, 2), lo: fixed(ci[0], 2), hi: fixed(ci[1], 2) });
}

/** A bb/100 with its 95% interval: "+4.12 [-1.30 to +9.50]"; "--" when not counted. */
export function rateText(value: number | null, ci: Band | null): string {
  if (value === null) return '--';
  if (!ci) return signed(value, 2);
  return t('{value} [{lo} to {hi}]', { value: signed(value, 2), lo: signed(ci[0], 2), hi: signed(ci[1], 2) });
}

/** "38 names" (players are names: on GG a name, not a person). */
export function namesText(n: number): string {
  return `${grouped(n)} ${plural(n, 'name')}`;
}

/** "Regs 1.2 · Fish 0.4 · No type 3.1" */
export function typesPerHandText(per: Readonly<Record<TypeCohort, number | null>>): string {
  return TYPE_COHORTS.map((type) => `${COMPOSITION_TYPE_WORDS[type]} ${perHandText(per[type])}`).join(' · ');
}

// ── Now (from the frame's FieldResponse, §5.1) ──────────────────────────────────────────────

export interface NowPart {
  type: TypeCohort;
  seats: number;
  players: number;
  /** Seats of the type per hand of the target; null without hands. */
  perHand: number | null;
  /** Share (0-1) of all field seats. */
  share: number;
}

export interface CompositionNow {
  /** The target's hands of the filter: the sample of every per-hand number. */
  hands: number;
  seats: number;
  players: number;
  perHand: number | null;
  /** Always the three types, in `TYPE_COHORTS` order (a type without seats has share 0). */
  parts: NowPart[];
}

const EMPTY_GROUP = (key: CohortKey): FieldGroup => ({ key, seats: 0, players: 0, hands: 0, top5_share: 0, cells: {}, vs_me: null });

function groupOf(field: FieldResponse, key: CohortKey): FieldGroup {
  return field.groups.find((g) => g.key === key) ?? EMPTY_GROUP(key);
}

export function compositionNow(field: FieldResponse): CompositionNow {
  const all = groupOf(field, 'all');
  const parts = TYPE_COHORTS.map((type): NowPart => {
    const g = groupOf(field, type);
    return { type, seats: g.seats, players: g.players, perHand: perHand(g.seats, field.hands), share: all.seats > 0 ? g.seats / all.seats : 0 };
  });
  return { hands: field.hands, seats: all.seats, players: all.players, perHand: perHand(all.seats, field.hands), parts };
}

/** The parts drawn as bar segments: those with seats. */
export function barParts(now: CompositionNow): NowPart[] {
  return now.parts.filter((p) => p.seats > 0);
}

/** "4.9 opponents per hand over 224,620 hands" */
export function nowSummary(now: CompositionNow): string {
  return t('{n} opponents per hand over {hands}', { n: perHandText(now.perHand), hands: handCount(now.hands, grouped) });
}

/** "1,109,543 seats · 284,670 names" */
export function nowCounts(now: CompositionNow): string {
  return t('{seats} seats · {names}', { seats: grouped(now.seats), names: namesText(now.players) });
}

/** A type's figure in the legend: "1.2 per hand". */
export function partPerHand(p: NowPart): string {
  return t('{n} per hand', { n: perHandText(p.perHand) });
}

/** A type's counts in the legend: "28% of seats · 38 names". */
export function partShare(p: NowPart): string {
  return t('{share} of seats · {names}', { share: pct(p.share * 100, 0), names: namesText(p.players) });
}

/** One line of the types per hand, for a comparison side: "Regs 1.1 · Fish 0.3 · No type 3.4 per hand over 9,120 hands". */
export function nowTypesLine(now: CompositionNow): string {
  const per = Object.fromEntries(now.parts.map((p) => [p.type, p.perHand])) as Record<TypeCohort, number | null>;
  return t('{types} per hand over {hands}', { types: typesPerHandText(per), hands: handCount(now.hands, grouped) });
}

/** Tournaments (§5.1): "1,204 opponent seats · 330 names · 7.1 per hand". */
export function tournamentNowLine(now: CompositionNow): string {
  return t('{seats} opponent seats · {names} · {n} per hand', { seats: grouped(now.seats), names: namesText(now.players), n: perHandText(now.perHand) });
}

/** The line for one side under `session` (cash: types per hand; tournaments: the seats line). */
export function nowLine(now: CompositionNow, session: SessionType): string {
  return session === 'tournament' ? tournamentNowLine(now) : nowTypesLine(now);
}

// ── Headings and lines ──────────────────────────────────────────────────────────────────────

/** §2.8: "Who sits with you" for the hero, "Who sits with <name>" otherwise. */
export function compositionHeading(name: string | null): string {
  return name ? t('Who sits with {name}', { name }) : t('Who sits with you');
}

/** One bucket only (§5.2): its numbers as a line instead of a chart. */
export function bucketLine(p: CompositionPoint, session: SessionType): string {
  const field = session === 'tournament'
    ? t('{n} opponents per hand', { n: perHandText(p.all) })
    : t('{types} per hand', { types: typesPerHandText(p.perHand) });
  const won = t('{value} bb/100', { value: rateText(p.bb100, p.bb100Ci) });
  return [p.title, handCount(p.hands, grouped), field, won].join(' · ');
}

/** Opens the bucket's hands: a bucket with steps that the filter can meet. */
export function bucketOpenable(p: Pick<CompositionPoint, 'steps'>, canOpen: (steps: Step[]) => boolean): boolean {
  return p.steps.length > 0 && canOpen(p.steps);
}
