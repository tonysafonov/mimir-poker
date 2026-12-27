/**
 * Density tokens that JS needs as numbers (DataGrid's virtualiser positions rows by height).
 * The values live once, in `src/index.css` `:root` (--row-dense …); components read them with
 * readDensityPx(). The fallbacks below are only for a run without a DOM (tests, SSR) and
 * tests/density.test.ts keeps them equal to the CSS.
 */

export const DENSITY_FALLBACK_PX = {
  '--row-dense': 26,
  '--row-report': 32,
  '--row-hand': 32,
  '--row-header': 28,
} as const;

export type DensityToken = keyof typeof DENSITY_FALLBACK_PX;

/** "32px" / " 32px " / "32" -> 32; anything else (empty, rem, NaN, <= 0) -> fallback. */
export function parsePx(value: string | null | undefined, fallback: number): number {
  const m = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(value ?? '');
  if (!m) return fallback;
  const n = Number(m[1]);
  return n > 0 ? n : fallback;
}

/** Current px value of a density token on the document root (the fallback without a DOM). */
export function readDensityPx(token: DensityToken): number {
  const fallback = DENSITY_FALLBACK_PX[token];
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  return parsePx(getComputedStyle(document.documentElement).getPropertyValue(token), fallback);
}
