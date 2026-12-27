/**
 * The Results tab in tournaments (docs/specs/MODERN-UI.md "Results"): the answer in money (net
 * won in the main currency, ROI with its reading, ITM, the tournament sample) and the profit curve
 * per tournament, from the tournament numbers Home and Focus read (`POST /api/tournaments/focus`,
 * contract lib/tournaments/types.ts section 2, whose money rules apply here unchanged: no reading
 * on a small group, a missing result is no loss, one currency per figure). Pure; tests in
 * tests/results-answer.test.ts.
 *
 * Mimir Poker's own reading: nothing here has a Hand2Note number to match.
 */
import { grouped, plural } from '@/lib/format';
import { tournamentCurves, type TournamentCurve } from '@/lib/home/tournament-curve';
import { DEFAULT_READING, HAND_WINNINGS_NOTE, moneyFigures, resultsLine, roiReadingWords, type FocusFigure } from '@/lib/tournaments/focus';
import type { CurrencyBlock, TournamentFocusResponse } from '@/lib/tournaments/types';
import { t } from '@/lib/i18n';

export interface TournamentAnswer {
  /** The main currency's block (most tournaments); null when there is none. */
  block: CurrencyBlock | null;
  currency: string | null;
  /** Net won, ROI, ITM of the main currency, known results (the default reading). */
  figures: FocusFigure[];
  /** "17 tournaments" and the ROI reading's word. */
  sample: { text: string; word: string; hint: string } | null;
  /** Said before any money number: tournaments without a result, unknown prices. */
  results: string | null;
  /** The main currency's curve; null when no tournament of it has a result. */
  curve: TournamentCurve | null;
  /** "1 other currency not shown", "3 with no result left out". */
  curveNote: string | null;
  /** The chain cuts tournaments by hand (position, action, hand value): money can't follow. */
  handsOnly: string | null;
}

const ANSWER_FIGURES = ['net', 'roi', 'itm'] as const;

export function tournamentAnswer(resp: TournamentFocusResponse): TournamentAnswer {
  if (resp.scope === 'hand_winnings') {
    return { block: null, currency: null, figures: [], sample: null, results: null, curve: null, curveNote: null, handsOnly: HAND_WINNINGS_NOTE };
  }
  const block = resp.blocks[0] ?? null;
  if (!block) return { block: null, currency: null, figures: [], sample: null, results: null, curve: null, curveNote: null, handsOnly: null };
  const all = moneyFigures(block.totals, DEFAULT_READING, block.currency, resp.thresholds);
  const figures = ANSWER_FIGURES.flatMap((k) => all.filter((f) => f.key === k));
  const reading = roiReadingWords(block.totals, resp.thresholds);
  const n = block.totals.all.tournaments;
  const curves = tournamentCurves(resp.rows);
  const curve = curves.find((c) => c.currency === block.currency) ?? null;
  const others = resp.blocks.length - 1;
  const missing = block.totals.all.no_result;
  const notes = [
    missing > 0 ? t('{count} with no result left out', { count: missing }) : null,
    others > 0 ? (others === 1 ? t('{count} other currency not shown', { count: others }) : t('{count} other currencies not shown', { count: others })) : null,
  ].filter((x): x is string => x !== null);
  const line = resultsLine(block.totals, DEFAULT_READING);
  return {
    block,
    currency: block.currency,
    figures,
    sample: { text: `${grouped(n)} ${plural(n, 'tournament')}`, word: reading.word, hint: reading.hint },
    results: line.missing || block.totals.known.cost_sample < block.totals.known.tournaments ? line.text : null,
    curve: curve && curve.points.length > 0 ? curve : null,
    curveNote: notes.length ? notes.join(' · ') : null,
    handsOnly: null,
  };
}
