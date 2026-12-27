/**
 * How much a cash win rate on Home can be read (docs/specs/MODERN-UI.md "Home", "Thresholds"). A
 * small sample keeps its number, says so in words and wears no money colour, as a thin tournament
 * ROI does on Focus (`roi_reading`). Pure.
 */
import { grouped, plural } from '@/lib/format';
import { t } from '@/lib/i18n';

/**
 * Cash hands before a win rate (bb/100, EV bb/100, the money won) reads as more than noise. Not
 * checked against Hand2Note: chosen, the same count a cash win rate needs to earn a badge
 * (`POSITIVE_EV_MIN_HANDS`). At 10,000 hands a bb/100 is still about ±20 bb/100 wide; under it the
 * sign says little.
 */
export const WIN_RATE_MIN_HANDS = 10_000;

export type WinRateReading = 'enough' | 'too_few';

export function winRateReading(hands: number): WinRateReading {
  return hands >= WIN_RATE_MIN_HANDS ? 'enough' : 'too_few';
}

/** The words a thin win rate wears beside its number. */
export const TOO_FEW_WORD = t('Too few');
export const TOO_FEW_HINT = t('Under {count} hands: too few to read a win rate as good or bad.', { count: grouped(WIN_RATE_MIN_HANDS) });

/** "533 hands", "1 day": a count with its noun, the number grouped in full. */
export const handsText = (n: number): string => `${grouped(n)} ${plural(n, 'hand')}`;
export const daysText = (n: number): string => `${grouped(n)} ${plural(n, 'day')}`;
export const tournamentsText = (n: number): string => `${grouped(n)} ${plural(n, 'tournament')}`;

/** The sample in one line: "533 hands · 1 day · NL5"; parts with nothing to say are left out. */
export function sampleLine(parts: { hands: number; days?: number | null; tournaments?: number | null; stake?: string | null }): string {
  return [
    parts.tournaments != null ? tournamentsText(parts.tournaments) : null,
    handsText(parts.hands),
    parts.days != null && parts.days > 0 ? daysText(parts.days) : null,
    parts.stake ?? null,
  ].filter(Boolean).join(' · ');
}
