/**
 * Text of a Reports / Sessions value by its ValueFormat: Hand2Note's stat-unit formatting,
 * the same in the split grids, their summary rows and the Stats tab.
 * All rounding via lib/format.
 */
import { cashSymbol, duration, formatBb100, formatBlinds, formatChips, formatHands, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import type { ValueFormat } from './types';

export const NO_VALUE = '--';

/**
 * The Reports split sends an infinite Ag. (bets and raises with no calls) as the largest double,
 * JSON having no infinity (backend reports/split.py `WIRE_INF`); lib/format treats only
 * non-finite numbers as infinite, so the stand-in is read back here (for every format).
 */
const fromWire = (v: number): number =>
  v === Number.MAX_VALUE ? Infinity : v === -Number.MAX_VALUE ? -Infinity : v;

export function formatReportValue(wire: number | null | undefined, format: ValueFormat, sample: number | null = null, currency?: string | null): string {
  if (wire === null || wire === undefined || Number.isNaN(wire)) return NO_VALUE;
  const v = fromWire(wire);
  switch (format) {
    case 'count': return formatHands(v);
    case 'rate': return formatHands(v);
    case 'pct': return formatPercent(v, sample);
    case 'ratio': return formatNumber(v);
    case 'money': return currency === null ? NO_VALUE : formatMoney(v).replace('$', cashSymbol(currency));
    case 'chips': return formatChips(v);
    case 'bb': return formatBlinds(v);
    case 'bb100':
    case 'bbh': return formatBb100(v);
    case 'duration': return duration(v);
  }
}
