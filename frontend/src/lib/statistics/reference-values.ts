/** Cash comparisons with the Mimir Poker preset or a player’s saved ranges. */
import { REFERENCE_POINTS } from './reference-points';
import { GENERAL_CELLS, GENERAL_CELL_IDS, type GeneralCellMeta } from '@/lib/h2n-layout';
import { cellNumber, fixed, type H2NCellInput } from '@/lib/format';
import { wilsonBand } from '@/lib/modern/compare';
import type { SessionType } from '@/lib/players/types';
import { t } from '@/lib/i18n';

export interface ReferenceValue {
  low: number;
  high: number;
}

export type ReferenceRanges = Readonly<Record<string, ReferenceValue>>;

// A range can be configured before the player has an opportunity in that seat.
// Repeated measurements take their range from the original.
export const REFERENCE_IDS = GENERAL_CELL_IDS.filter((id) => {
  const meta = GENERAL_CELLS[id];
  return meta.units === 'percent' && !meta.sameAs;
});

function validRange(id: string, low: number, high: number): boolean {
  return Number.isSafeInteger(low * 10) && Number.isSafeInteger(high * 10)
    && low >= 0 && low < high && (high <= 100 || GENERAL_CELLS[id].stat === 'af');
}

// The editor has one row per measurement, even if the grid shows it twice.
export const DEFAULT_RANGES = readReferenceRanges(REFERENCE_POINTS);

/** A custom interval has no research point. Restoring the bounds restores its marker. */
export function referencePoint(id: string, range: ReferenceValue) {
  const point = REFERENCE_POINTS[id];
  return point && point.low === range.low && point.high === range.high ? point : undefined;
}

/** Blank pairs remove a range. Reject the entire edit on the first incomplete or invalid pair. */
export function parseReferenceForm(fields: FormData): { ranges: ReferenceRanges } | { invalid: string } {
  const ranges: Record<string, ReferenceValue> = {};
  const decimal = (s: string) => /^\d+(?:[.,]\d)?$/.test(s) ? Number(s.replace(',', '.')) : NaN;
  for (const id of REFERENCE_IDS) {
    const a = String(fields.get(id + '.low') ?? '').trim();
    const b = String(fields.get(id + '.high') ?? '').trim();
    if (!a && !b) continue;
    const low = decimal(a);
    const high = decimal(b);
    if (!validRange(id, low, high)) return { invalid: id };
    ranges[id] = { low, high };
  }
  return { ranges };
}

/** Copy only known cells and numeric endpoints from local storage. */
export function readReferenceRanges(saved: unknown): ReferenceRanges {
  const ranges: Record<string, ReferenceValue> = {};
  if (!saved || typeof saved !== 'object') return ranges;
  for (const id of REFERENCE_IDS) {
    const row = (saved as Record<string, unknown>)[id];
    if (!row || typeof row !== 'object' || !('low' in row) || !('high' in row)) continue;
    const { low, high } = row;
    if (typeof low === 'number' && typeof high === 'number' && validRange(id, low, high)) {
      ranges[id] = { low, high };
    }
  }
  return ranges;
}

/**
 * A number with no interval of its own (Aggression, 4-Bet Range) counts as a clear deviation only
 * over this sample. Not checked against Hand2Note: chosen, as the comparison's thin sample.
 */
export const REFERENCE_MIN_SAMPLE = 100;

export function referenceAvailable(session: SessionType | undefined): boolean {
  return session !== 'tournament';
}

export type ReferencePlace = 'inside' | 'above' | 'below';

export interface ReferenceVerdict {
  id: string;
  ref: ReferenceValue;
  /** The shown number, in the cell's units (0-100 for frequencies). */
  value: number;
  place: ReferencePlace;
  /** Outside even allowing for the sample. Inside is never clear. */
  clear: boolean;
  /** The number's 95% interval, for frequencies with a sample; null otherwise. */
  interval: [number, number] | null;
  /** What the number stands on (opportunities or hands); null = not said. */
  sample: number | null;
}

/** These expressions count successes within the reported sample (Stats spec §4.5–4.7). */
const SHARE_EXPRESSIONS = new Set(['afq', 'vs_missed_cbet', 'wtsd', 'wsd', 'wwsf']);

function isShare(meta: Pick<GeneralCellMeta, 'stat' | 'kind' | 'units'>): boolean {
  return meta.units === 'percent' && (meta.kind === 'action' || SHARE_EXPRESSIONS.has(meta.stat));
}

// Multiplying an unrounded fraction by 100 can land one floating-point
// step past an inclusive bound. Keep the original value and Wilson inputs.
function exceeds(a: number, b: number): boolean {
  return a - b > Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
}

/** The sample behind a product of two shares: its smaller side (4-Bet Range). */
function uncertaintySample(id: string, input: H2NCellInput, sample: number | null): number | null {
  const inputs = (input as { inputs?: Record<string, number | null> | null }).inputs;
  if (id === 'preflop.four_bet_range.Total' && inputs) {
    const sides = [inputs.open_raise_opps, inputs.four_bet_opps].filter((v): v is number => typeof v === 'number');
    if (sides.length > 0) return Math.min(...sides);
  }
  return sample;
}

/**
 * A cell's number against its reference. Null when the cell has none, the session type has none,
 * or there is no number (no opportunities, "--", infinite Aggression).
 */
export function referenceVerdict(
  id: string,
  input: H2NCellInput | null | undefined,
  options: { ranges: ReferenceRanges; session?: SessionType },
): ReferenceVerdict | null {
  const meta = GENERAL_CELLS[id];
  const ref = options.ranges[meta?.sameAs ?? id];
  if (!ref || !meta || !input || !referenceAvailable(options.session)) return null;
  const sample = typeof input.sample === 'number' ? input.sample : typeof input.opps === 'number' ? input.opps : null;
  if (sample === 0) return null;
  const value = cellNumber(input);
  if (!Number.isFinite(value)) return null;

  const place: ReferencePlace = exceeds(value, ref.high) ? 'above' : exceeds(ref.low, value) ? 'below' : 'inside';
  const share = isShare(meta);
  const interval = share && sample !== null ? wilsonBand(value, sample) : null;
  let clear = false;
  if (place !== 'inside') {
    if (interval) clear = place === 'above' ? exceeds(interval[0], ref.high) : exceeds(ref.low, interval[1]);
    else if (!share) {
      const n = uncertaintySample(id, input, sample);
      clear = n !== null && n >= REFERENCE_MIN_SAMPLE;
    }
  }
  return { id, ref, value, place, clear, interval, sample };
}

/** Every verdict of a grid, by cell id. */
export function referenceVerdicts(
  cells: Readonly<Record<string, H2NCellInput>>,
  options: { ranges: ReferenceRanges; session?: SessionType },
): Record<string, ReferenceVerdict> {
  const out: Record<string, ReferenceVerdict> = {};
  for (const id of GENERAL_CELL_IDS) {
    const v = referenceVerdict(id, cells[id], options);
    if (v) out[id] = v;
  }
  return out;
}

export interface ReferenceSummary {
  /** Clear deviations. */
  above: number;
  below: number;
  /** Outside, but the sample can't tell yet. */
  unsure: number;
  inside: number;
  /** Cells with a verdict. */
  judged: number;
}

/** Prefer the original cell whenever both versions have a verdict. */
function isRepeat(id: string, verdicts: Readonly<Record<string, ReferenceVerdict>>): boolean {
  const original = GENERAL_CELLS[id]?.sameAs;
  return !!original && !!verdicts[original];
}

/** The summary above the matrix. Cells that repeat another (`sameAs`) are counted once. */
export function referenceSummary(verdicts: Readonly<Record<string, ReferenceVerdict>>): ReferenceSummary {
  const s: ReferenceSummary = { above: 0, below: 0, unsure: 0, inside: 0, judged: 0 };
  for (const v of Object.values(verdicts)) {
    if (isRepeat(v.id, verdicts)) continue;
    s.judged += 1;
    if (v.place === 'inside') s.inside += 1;
    else if (!v.clear) s.unsure += 1;
    else if (v.place === 'above') s.above += 1;
    else s.below += 1;
  }
  return s;
}

/** Clear deviations in matrix order (the order of `ids`), for stepping through them. */
export function referenceDeviationIds(verdicts: Readonly<Record<string, ReferenceVerdict>>, ids: readonly string[]): string[] {
  return ids.filter((id) => verdicts[id]?.clear && !isRepeat(id, verdicts));
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────

/** Drawing scale of the stat detail panel (components/statistics/ReferenceGauge.tsx). */
export interface ReferenceScale {
  /** The corridor on a 0-1 track: always the middle third. */
  band: [number, number];
  /** The number on the track, clamped to it. */
  dot: number;
  /** The number lies beyond the track's end (drawn at the edge). */
  beyond: boolean;
  interval: [number, number] | null;
}

/**
 * Where to draw a verdict on a track: the corridor fills the middle third, a corridor's width of
 * room on each side, so every cell's track reads the same way. Anything further sits at the edge.
 * `fit` (the panel's larger scale) widens the track instead, so a far number and its interval sit
 * where they are, with a little room past them.
 */
export function referenceScale(v: Pick<ReferenceVerdict, 'ref' | 'value' | 'interval'>, options: { fit?: boolean } = {}): ReferenceScale {
  const { low, high } = v.ref;
  const width = Math.max(high - low, 0.5);
  let from = low - width;
  let to = high + width;
  if (options.fit) {
    const lo = Math.min(v.value, v.interval?.[0] ?? v.value);
    const hi = Math.max(v.value, v.interval?.[1] ?? v.value);
    const pad = width * 0.3;
    if (lo - pad < from) from = lo - pad;
    if (hi + pad > to) to = hi + pad;
  }
  const span = to - from;
  const at = (x: number) => (x - from) / span;
  const clamp = (x: number) => Math.min(Math.max(x, 0), 1);
  const raw = at(v.value);
  return {
    band: [at(low), at(high)],
    dot: clamp(raw),
    beyond: raw < 0 || raw > 1,
    interval: v.interval ? [clamp(at(v.interval[0])), clamp(at(v.interval[1]))] : null,
  };
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────

/** A user-entered bound, whole or to one decimal. */
export function referenceNumber(x: number): string {
  return Number.isInteger(x) ? fixed(x, 0) : fixed(x, 1);
}

/** How far outside the corridor a number is: from the edge it crossed, in the stat's units. 0 inside. */
export function referenceGap(v: Pick<ReferenceVerdict, 'ref' | 'value' | 'place'>, value: number = v.value): number {
  if (v.place === 'above') return value - v.ref.high;
  if (v.place === 'below') return v.ref.low - value;
  return 0;
}

/**
 * Use the shown value where possible. If rounding masks a gap, fall back to
 * the unrounded value with a minimum visible gap of a tenth.
 * Null inside.
 */
export function referenceGapNumber(v: Pick<ReferenceVerdict, 'ref' | 'value' | 'place'>, shown: number | null = null): string | null {
  if (v.place === 'inside') return null;
  const round = (x: number) => Math.round(x * 10) / 10;
  let gap = shown !== null && Number.isFinite(shown) ? round(referenceGap(v, shown)) : 0;
  if (gap < 0.1) gap = Math.max(round(referenceGap(v)), 0.1);
  // From 1 up, whole points: a tenth of a point past the edge says nothing more
  return gap >= 1 ? fixed(gap, 0) : fixed(gap, 1);
}

/** The gap with its direction, as the matrix shows it while peeking: "▲7" above, "▼4" below, null inside. */
export function referenceGapText(v: Pick<ReferenceVerdict, 'ref' | 'value' | 'place'>, shown: number | null = null): string | null {
  const gap = referenceGapNumber(v, shown);
  return gap === null ? null : `${v.place === 'above' ? '▲' : '▼'}${gap}`;
}

/** The number a cell shows, read back from its text ("54", "8.6"); null for "--" or "∞". */
export function shownNumber(text: string): number | null {
  const x = Number.parseFloat(text.replace(/[^\d.-]/g, ''));
  return Number.isFinite(x) ? x : null;
}

export interface ReferenceGlow {
  /** Above the range lights the cell's top edge, below its bottom edge. */
  side: 'top' | 'bottom';
  /** 0-1: how bright, by how far outside (in corridor widths) for a clear deviation. */
  strength: number;
  clear: boolean;
}

/**
 * How a cell glows for its verdict: nothing inside the range; a clear deviation from 0.4 (just
 * past the edge) to 1 (a corridor and a half past it or more); outside on a sample that can't tell
 * yet, a faint 0.3 without the edge line.
 */
export function referenceGlow(v: Pick<ReferenceVerdict, 'ref' | 'value' | 'place' | 'clear'>): ReferenceGlow | null {
  if (v.place === 'inside') return null;
  const side = v.place === 'above' ? 'top' : 'bottom';
  if (!v.clear) return { side, strength: 0.3, clear: false };
  const width = Math.max(v.ref.high - v.ref.low, 0.5);
  const far = Math.min(referenceGap(v) / width / 1.5, 1);
  return { side, strength: 0.4 + 0.6 * far, clear: true };
}

/** The verdict in a sentence for the stat's card. */
export function referenceSentence(v: ReferenceVerdict, shown: number | null = null): string {
  const gap = referenceGapNumber(v, shown);
  if (v.place === 'inside' || gap === null) return t('Inside your range');
  if (!v.clear) {
    return v.place === 'above'
      ? t('{gap} above the range, too few hands to be sure', { gap })
      : t('{gap} below the range, too few hands to be sure', { gap });
  }
  return v.place === 'above' ? t('{gap} above your range', { gap }) : t('{gap} below your range', { gap });
}

export function referenceCorridorText(ref: ReferenceValue): string {
  return t('{low} to {high}', { low: referenceNumber(ref.low), high: referenceNumber(ref.high) });
}

/** One line for the cell's tooltip. */
export function referenceLine(v: ReferenceVerdict): string {
  const where = v.place === 'inside'
    ? t('inside it')
    : v.place === 'above'
      ? (v.clear ? t('above it') : t('above it, within the sample\'s margin'))
      : (v.clear ? t('below it') : t('below it, within the sample\'s margin'));
  return t('Your range is {corridor}. This number is {where}.', {
    corridor: referenceCorridorText(v.ref),
    where,
  });
}
