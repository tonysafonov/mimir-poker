/**
 * Chart styling as CSS-variable references (tokens live in src/index.css).
 * Recharts accepts `var(--x)` for stroke / fill, so charts follow the theme.
 */
import type { CSSProperties } from 'react';

export const chartColors = {
  main: 'var(--chart-main)',
  ev: 'var(--chart-ev)',
  showdown: 'var(--chart-sd)',
  nonshowdown: 'var(--chart-nsd)',
  /** Won with rakeback and bonuses (graph gear). */
  rakeback: 'var(--chart-rb)',
  rake: 'var(--chart-rake)',
  /** A compare band: near neutral, so a reference never reads as one more result line. */
  norm: 'var(--chart-norm)',
  /** Player types in the Field's composition: neutrals, never the brand blue, the highlight or a tag colour. */
  reg: 'var(--chart-reg)',
  fish: 'var(--chart-fish)',
  untyped: 'var(--chart-untyped)',
  /** Checkpoint lines: set apart from the session lines, which share their dash. */
  checkpoint: 'var(--highlight)',
  /** Points-of-interest call-outs: box fill, border and text by sign of the amount. */
  poiPosBg: 'color-mix(in oklch, var(--money-pos) 22%, var(--popover))',
  poiNegBg: 'color-mix(in oklch, var(--money-neg) 22%, var(--popover))',
  poiPos: 'var(--money-pos)',
  poiNeg: 'var(--money-neg)',
  poiDot: 'var(--foreground)',
  /** Hands marked on a graph (Review): a hand to read again, and an all-in the cards decided (quiet: luck). */
  markRead: 'var(--highlight)',
  markCards: 'var(--muted-foreground)',
  ci: 'var(--chart-main)',
  session: 'var(--muted-foreground)',
  axis: 'var(--chart-axis)',
  grid: 'var(--chart-grid)',
  /** Zero line: axis colour at half strength. */
  zeroLine: 'color-mix(in oklch, var(--chart-axis) 50%, transparent)',
  tooltipBg: 'var(--popover)',
  tooltipBorder: 'var(--border)',
  tooltipText: 'var(--foreground)',
  tooltipMuted: 'var(--muted-foreground)',
} as const;

/** Fill opacity of a chart mark drawn faint (a thin sample): a mark, never text, so opacity is fine here. */
export const THIN_FILL_OPACITY = 0.35;

export function axisTick(fontSize = 11) {
  return { fontSize, fill: chartColors.axis };
}

export const tooltipStyle: CSSProperties = {
  backgroundColor: chartColors.tooltipBg,
  border: `1px solid ${chartColors.tooltipBorder}`,
  borderRadius: '8px',
  color: chartColors.tooltipText,
  padding: '8px 12px',
  fontSize: '13px',
};

/** A colour token (`--money-pos`, `--act-raise`, …) at `alphaPct` percent opacity over transparent. */
export function tokenAlpha(cssVar: string, alphaPct: number): string {
  return `color-mix(in oklch, var(${cssVar}) ${alphaPct}%, transparent)`;
}

/** Frequency heatmap fill: the primary colour at `alphaPct` percent opacity. */
export function heat(alphaPct: number): string {
  return `color-mix(in oklch, var(--primary) ${alphaPct}%, transparent)`;
}

/** Win/loss heatmap fill: green for positive, red for negative, alpha 20-65%. */
export function moneyHeat(value: number, max: number): string {
  if (value === 0) return 'color-mix(in oklch, var(--foreground) 3%, transparent)';
  const clamp = max > 0 ? Math.min(Math.abs(value) / max, 1) : 0;
  const alphaPct = Math.round((clamp * 0.45 + 0.2) * 100);
  const base = value > 0 ? 'var(--money-pos)' : 'var(--money-neg)';
  return `color-mix(in oklch, ${base} ${alphaPct}%, transparent)`;
}

/** Fill alpha (percent of the primary colour) per range level: 0 = no hands, 1-4 = density levels. */
export const RANGE_LEVEL_ALPHA = [0, 8, 18, 36, 60] as const;

/** Preflop range grid fill for a level 0-4: the primary colour at 0 / 8 / 18 / 36 / 60 percent. */
export function rangeLevelShade(level: number): string {
  const i = Math.max(0, Math.min(RANGE_LEVEL_ALPHA.length - 1, Math.round(level)));
  return heat(RANGE_LEVEL_ALPHA[i]);
}

/**
 * Preflop range fill in Action Profit mode: the density level (0-4) keeps
 * the same alpha ramp, the colour turns to the money tone of the class's profit per hand.
 */
export function rangeProfitShade(level: number, tone: 'pos' | 'neg' | null): string {
  if (!tone) return rangeLevelShade(level);
  const i = Math.max(0, Math.min(RANGE_LEVEL_ALPHA.length - 1, Math.round(level)));
  return `color-mix(in oklch, var(${tone === 'pos' ? '--money-pos' : '--money-neg'}) ${RANGE_LEVEL_ALPHA[i]}%, transparent)`;
}
