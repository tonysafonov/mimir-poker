/**
 * The comparison on the Results graph: its win rate as a band, with the source named. Pure; tests in
 * tests/compare-band.test.ts.
 *
 * Mimir Poker's own analytics: nothing here has a Hand2Note number to match.
 */
import type { ChartBand } from '@/components/results/ResultsChart';
import type { VarianceStats } from '@/lib/api';
import { grouped } from '@/lib/format';
import { SPOT_EARLY_HANDS } from '@/lib/spots/row';
import { t } from '@/lib/i18n';

/**
 * Hands the comparison needs before it gets a band. Not checked against Hand2Note: chosen: the
 * point where a spot's money starts to read as an early sign (`SPOT_EARLY_HANDS`), because under it
 * the spread behind the interval is itself unreliable, so the band would look firmer than it is.
 */
export const COMPARE_BAND_MIN_HANDS = SPOT_EARLY_HANDS;

/** The comparison's 95% interval as a band; null without the hands for one. */
export function compareBand(source: string, variance: VarianceStats | null): ChartBand | null {
  if (!variance || variance.n < COMPARE_BAND_MIN_HANDS) return null;
  return { label: t('{source}, 95% band', { source }), lo_bb100: variance.ci_lower_bb100, hi_bb100: variance.ci_upper_bb100 };
}

/** Said in place of a band the comparison has too few hands for. */
export function thinBandNote(source: string): string {
  return t('{source}: under {hands} hands, no band', { source, hands: grouped(COMPARE_BAND_MIN_HANDS) });
}
