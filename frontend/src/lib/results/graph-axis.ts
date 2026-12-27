/**
 * Axis steps of the winnings graph, as Hand2Note draws them: a "nice" whole-number step so that
 * about 4 to 10 steps cover the range, never below 1; the Y range always includes 0 and is
 * padded by one step past the lowest and highest line; the X labels are multiples of the step
 * up to the hand count, and the last multiple is left out when the end is less than a quarter
 * step away (the hand count itself is always the final label).
 */

/** Step for a span: the first of pow10/10, pow10/5, pow10/2 (whole numbers) inside [span/10, span/4], else pow10, at least 1. */
export function graphUnitSize(span: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const pow10 = Math.trunc(10 ** Math.trunc(Math.log10(span)));
  const lo = span / 10;
  const hi = span / 4;
  for (const c of [Math.trunc(pow10 / 10), Math.trunc(pow10 / 5), Math.trunc(pow10 / 2)]) {
    if (c !== 0 && c >= lo && c <= hi) return c;
  }
  return pow10 === 0 ? 1 : pow10;
}

export interface VerticalAxis {
  min: number;
  max: number;
  unit: number;
  /** Multiples of the step inside [min, max]. */
  ticks: number[];
}

/** Y axis over the lines' lowest and highest value (0 is always inside). */
export function graphVerticalAxis(low: number, high: number): VerticalAxis {
  const lo = Math.min(low, 0);
  const hi = Math.max(high, 0);
  const unit = graphUnitSize(hi - lo);
  const min = unit * (Math.trunc(lo / unit) - 1);
  const max = unit * (Math.trunc(hi / unit) + 1);
  const ticks: number[] = [];
  for (let v = min; v <= max + unit / 2; v += unit) ticks.push(Math.round(v));
  return { min, max, unit, ticks };
}

/** X labels for a graph of `hands` hands. */
export function graphXTicks(hands: number): number[] {
  if (hands <= 0) return [0];
  const unit = graphUnitSize(hands);
  const ticks: number[] = [];
  for (let i = 0; i <= Math.floor(hands / unit); i++) {
    const v = i * unit;
    if ((hands - v) / unit < 0.25) break;
    ticks.push(v);
  }
  ticks.push(hands);
  return ticks;
}

/** A point of interest: the hand number on the X axis (0 = the graph's origin) and the Won amount. */
export interface WonExtreme {
  hand: number;
  value: number;
}

/**
 * The Won line's highest and lowest point, as Hand2Note marks them: both start at the origin (no hand, 0) and
 * move to a point only when it goes strictly past the running high (above 0) or low (below 0), so
 * the earliest of equal extremes wins and a line that never goes above 0 keeps its high at the
 * origin (and one that never goes below 0 its low). Points in hand order.
 */
export function wonExtremes(points: readonly { hand: number; won: number }[]): { max: WonExtreme; min: WonExtreme } {
  let max: WonExtreme = { hand: 0, value: 0 };
  let min: WonExtreme = { hand: 0, value: 0 };
  for (const p of points) {
    if (p.won > max.value) max = { hand: p.hand, value: p.won };
    if (p.won < min.value) min = { hand: p.hand, value: p.won };
  }
  return { max, min };
}
