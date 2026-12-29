/** Display of Reports stat values by the contract's `ValueFormat`. */
import { winningsTone } from '@/lib/format';
import type { MoneyTone } from '@/lib/format';
import { formatReportValue } from './format-value';
import type { ValueFormat } from './types';

/** Text for a stat value (the split grids' rule). null / NaN -> "--". */
export function formatSpotValue(value: number | null | undefined, format: ValueFormat, sample: number | null = null, currency?: string | null): string {
  return formatReportValue(value, format, sample, currency);
}

/**
 * Colour of a winnings value (Hand2Note: > 0 positive, anything else, "--" included, negative);
 * null for the rest.
 */
export function spotTone(value: number | null | undefined, winnings: boolean | undefined): MoneyTone | null {
  return winnings ? winningsTone(value) : null;
}

/**
 * Formats whose values show their small sample in the Stats tab. Hand2Note shows it for values
 * that carry a sample (percents, money, bb, rates); Ag. has none, and counts are not sampled values.
 */
export function showsSample(format: ValueFormat): boolean {
  return format !== 'count' && format !== 'ratio' && format !== 'duration' && format !== 'rate';
}
