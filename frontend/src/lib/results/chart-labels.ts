/**
 * Where the results graph draws its amount labels, pure: the call-out boxes on the Won line's
 * highest and lowest point, and the end-of-line amount, which moves below the line or is left out
 * when it would sit on a call-out (the lowest point is often a few hands before the end).
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlotArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CALLOUT_H = 28;
export const CALLOUT_POINTER = 4;
/** Width of one character of the call-out text (13 px, semibold), with padding added per box. */
const CALLOUT_CHAR_W = 7.5;
const CALLOUT_PAD = 16;

/** End label: 12 px bold text, right edge 4 px left of the line's end. */
const END_CHAR_W = 7.2;
const END_ASCENT = 11;
const END_DESCENT = 3;
const END_GAP_X = 4;
/** Baseline offsets from the end point: above the line, or below it. */
const END_ABOVE = -8;
const END_BELOW = 18;
/** Space between the end label and a call-out it steps around. */
const END_GAP_Y = 3;

export interface Callout {
  box: Rect;
  /** The box sits above its point (the pointer faces down). */
  up: boolean;
}

/**
 * A call-out box: above the point (the highest one) or below it (the lowest), flipped to the other
 * side at the plot edge and slid sideways to stay inside the plot.
 */
export function calloutBox(cx: number, cy: number, text: string, above: boolean, plot: PlotArea): Callout {
  const w = text.length * CALLOUT_CHAR_W + CALLOUT_PAD;
  const room = CALLOUT_H + CALLOUT_POINTER + 4;
  const up = above ? cy - room >= plot.y : cy + room > plot.y + plot.height;
  const x = Math.min(Math.max(cx - w / 2, plot.x), Math.max(plot.x, plot.x + plot.width - w));
  const y = up ? cy - 2 - CALLOUT_POINTER - CALLOUT_H : cy + 2 + CALLOUT_POINTER;
  return { box: { x, y, w, h: CALLOUT_H }, up };
}

/** The end label's box for a baseline at `y`. */
export function endLabelBox(cx: number, y: number, text: string): Rect {
  const w = text.length * END_CHAR_W;
  return { x: cx - END_GAP_X - w, y: y - END_ASCENT, w, h: END_ASCENT + END_DESCENT };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * The end label's baseline: above the line's end, else below it, else just above or below the
 * call-out in the way (the place nearest the end), else null (left out) when every place covers a
 * call-out or leaves the plot. The Won figure under the graph still states the amount.
 */
export function endLabelY(cx: number, cy: number, text: string, avoid: readonly Rect[], plot: PlotArea): number | null {
  const beside = avoid
    .flatMap((r) => [r.y - END_GAP_Y - END_DESCENT, r.y + r.h + END_GAP_Y + END_ASCENT])
    .sort((a, b) => Math.abs(a - cy) - Math.abs(b - cy));
  for (const y of [cy + END_ABOVE, cy + END_BELOW, ...beside]) {
    const box = endLabelBox(cx, y, text);
    if (box.y < plot.y || box.y + box.h > plot.y + plot.height) continue;
    if (avoid.some((r) => overlaps(box, r))) continue;
    return y;
  }
  return null;
}
