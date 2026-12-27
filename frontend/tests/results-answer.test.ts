/**
 * The answer on top of the Results tab: cash (lib/results/answer.ts) and tournaments
 * (lib/results/tournament.ts). Mimir Poker's own reading (docs/specs/MODERN-UI.md "Results").
 * Run: cd frontend && npx tsx --test tests/results-answer.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountText, cashAnswer, graphTotals, rateTone } from '../src/lib/results/answer.ts';
import { tournamentAnswer } from '../src/lib/results/tournament.ts';
import { SPOT_EARLY_HANDS, SPOT_ENOUGH_HANDS } from '../src/lib/spots/row.ts';
import type { GraphPoint, VarianceStats } from '../src/lib/api.ts';
import type { MoneyStats, TournamentFocusResponse } from '../src/lib/tournaments/types.ts';

const point = (hand: number, bb: number, evBb: number, usd: number, evUsd: number): GraphPoint => ({
  hand_number: hand, played_at: '2026-01-01T00:00:00',
  cumulative_bb: bb, cumulative_ev_bb: evBb, cumulative_rake_bb: 0, cumulative_jackpot_bb: 0,
  cumulative_showdown_bb: 0, cumulative_nonshowdown_bb: 0,
  cumulative_usd: usd, cumulative_ev_usd: evUsd, cumulative_rake_usd: 0, cumulative_jackpot_usd: 0,
  cumulative_showdown_usd: 0, cumulative_nonshowdown_usd: 0,
});
const variance = (lo: number, hi: number, n: number): VarianceStats => ({ sd_bb: 9, sd_bb100: 90, winrate_bb100: (lo + hi) / 2, ci_lower_bb100: lo, ci_upper_bb100: hi, n });

// A large database: 224,620 hands, -$441.66, -3,636.8 bb, EV -$517.56
const big = graphTotals([point(1, 0, 0, 0, 0), point(224_620, -3636.8, -4560.2, -441.66, -517.56)], 224_620)!;

test('money mode: the result in money with its bb, the rate with its range, the cards apart', () => {
  const a = cashAnswer(big, variance(-3.5, 0.3, 224_620), 'usd');
  assert.equal(a.result.text, '-$441.66');
  assert.equal(a.result.sub, '-3,636.8 bb');
  assert.equal(a.result.tone, 'neg');
  assert.equal(a.rate.text, '-1.62 bb/100');
  assert.equal(a.rate.sub, '95%: -3.5 to +0.3');
  // the range holds zero: no verdict colour
  assert.equal(a.rate.tone, 'plain');
  assert.ok(a.cards);
  assert.equal(a.cards.text, '+$75.90');
  assert.equal(a.cards.sub, 'All-ins ran $75.90 above their equity');
  assert.equal(a.cards.tone, 'plain');
  assert.match(a.cards.hint, /-\$517\.56/);
  assert.equal(a.sample.text, '224,620 hands');
  assert.equal(a.sample.word, 'Enough hands');
});

test('bb mode speaks bb everywhere, no second line under the result', () => {
  const a = cashAnswer(big, variance(-3.5, 0.3, 224_620), 'bb');
  assert.equal(a.result.text, '-3,636.8 bb');
  assert.equal(a.result.sub, null);
  assert.equal(a.cards?.text, '+923.4 bb');
  assert.equal(a.cards?.sub, 'All-ins ran 923.4 bb above their equity');
});

test('a thin sample keeps its number and loses the colour; a range off zero gets it', () => {
  assert.equal(rateTone(642.5, [100, 1200], 'thin'), 'subtle');
  assert.equal(rateTone(-4.9, [-8, -1.8], 'early'), 'neg');
  assert.equal(rateTone(2.1, [0.2, 4], 'enough'), 'pos');
  assert.equal(rateTone(2.1, [-0.2, 4], 'enough'), 'plain');
  assert.equal(rateTone(2.1, null, 'early'), 'plain');
  const small = graphTotals([point(165, 1060.2, 1060.2, 10.6, 10.6)], 165)!;
  const a = cashAnswer(small, variance(100, 1200, 165), 'usd');
  assert.equal(a.rate.tone, 'subtle');
  assert.equal(a.sample.word, 'Thin sample');
  assert.match(a.sample.hint, new RegExp(String(SPOT_EARLY_HANDS)));
  // no all-in with an EV of its own: nothing to tell apart
  assert.equal(a.cards, null);
});

test('sample words follow the named thresholds', () => {
  const at = (n: number) => cashAnswer(graphTotals([point(n, 1, 0, 1, 0)], n)!, null, 'usd').sample.word;
  assert.equal(at(SPOT_EARLY_HANDS - 1), 'Thin sample');
  assert.equal(at(SPOT_EARLY_HANDS), 'Early sign');
  assert.equal(at(SPOT_ENOUGH_HANDS), 'Enough hands');
});

test('cards at their equity read as such, quiet', () => {
  const even = graphTotals([point(1, 0, 1, 0, 0.004), point(2000, 10, 10, 1, 1.004)], 2000)!;
  const a = cashAnswer(even, null, 'usd');
  assert.equal(a.cards?.words, 'even');
  assert.equal(a.cards?.sub, 'All-ins ran at their equity');
  assert.equal(a.cards?.tone, 'subtle');
  assert.equal(a.rate.sub, null);
});

test('no hands, no answer; amounts keep one form', () => {
  assert.equal(graphTotals([], 0), null);
  assert.equal(amountText(-1267.284, 'usd'), '-$1,267.28');
  assert.equal(amountText(0, 'bb'), '0.0 bb');
});

// ── tournaments ──

const stats = (over: Partial<MoneyStats> = {}): MoneyStats => ({
  tournaments: 17, freerolls: 0, price_unknown: 0, cost_sample: 17, paid: 17, result_known: 17, no_result: 0, hands: 999,
  bb_won: -89.7, ev_bb_won: 171.9, bb100: -8.98, ev_bb100: 17.21, chips_won: -168276, ev_chips_won: 1000,
  received: 30, bounty_won: null, bounty_not_stated: 0, invested: 46.6, net_won: -16.6, buyins_won: -6,
  roi: -35.6, roi_invested: -35.6, abi: 2.74, abi_sample: 17, reentries: 0, rebuys: 0,
  itm: { hits: 3, sample: 17, not_stated: 0 }, turbo: 0, hyper: 0, speed_not_stated: 17, ...over,
});
const focus = (over: Partial<TournamentFocusResponse> = {}): TournamentFocusResponse => ({
  scope: 'tournaments',
  depth: { hands: 999, bb100: -8.98, ev_bb100: 17.21, enough_hands: false, stack_not_stated: 0, without_forced_antes: null, buckets: [], cells: [], stages: [] },
  blocks: [{ currency: 'USD', totals: { known: stats({ tournaments: 16, cost_sample: 16, abi_sample: 16, paid: 16, result_known: 16 }), all: stats({ no_result: 1, result_known: 16 }), roi_reading: 'too_few' }, groups: [] }],
  rows: [
    { site_id: 1, account: null, tournament_id: 1, name: 'A', currency: 'USD', first_hand_at: null, last_hand_at: null, entry_cost: 2, format: 'default', speed: null, is_knockout: false, table_size: 8, total_players: 100, result: 'summary', place: 50, received: 0, bounty_won: null, itm: false, reentries: 0, rebuys: 0, invested: 2, net_won: -2, hands: 50, forced_ante_hands: 0, chips_won: -500, ev_chips_won: 0, bb_won: -5, ev_bb_won: 0, filter: null },
    { site_id: 1, account: null, tournament_id: 2, name: 'B', currency: 'USD', first_hand_at: null, last_hand_at: null, entry_cost: 2, format: 'default', speed: null, is_knockout: false, table_size: 8, total_players: 100, result: 'none', place: null, received: null, bounty_won: null, itm: null, reentries: 0, rebuys: 0, invested: 2, net_won: null, hands: 50, forced_ante_hands: 0, chips_won: -500, ev_chips_won: 0, bb_won: -5, ev_bb_won: 0, filter: null },
  ],
  thresholds: { roi_min_tournaments: 500, roi_enough_tournaments: 5000, roi_max_no_result_share: 0.2, winrate_min_hands: 40000 },
  ...over,
});

test('tournaments: net won, ROI and ITM of the main currency, with the reading and the sample', () => {
  const a = tournamentAnswer(focus());
  assert.deepEqual(a.figures.map((f) => f.key), ['net', 'roi', 'itm']);
  assert.equal(a.figures[0].text, '-$16.60');
  // too few tournaments: no verdict colour
  assert.equal(a.figures[0].tone, 'plain');
  assert.equal(a.sample?.text, '17 tournaments');
  assert.equal(a.sample?.word, 'Too few');
  // the curve leaves the tournament without a result out, and says so
  assert.equal(a.curve?.points.length, 1);
  assert.equal(a.curveNote, '1 with no result left out');
  assert.equal(a.handsOnly, null);
});

test('tournaments: partial cost totals are disclosed even with all results known', () => {
  const response = focus();
  response.blocks[0].totals.known = response.blocks[0].totals.all = stats({ cost_sample: 16, paid: 16 });
  response.rows[1] = { ...response.rows[1], result: 'summary', invested: null };
  const a = tournamentAnswer(response);
  assert.match(a.results ?? '', /exclude 1 tournament with missing rebuy or add-on costs/);
  assert.equal(a.curveNote, null);
});

test('tournaments: a chain that cuts by hand has no money answer, and says why', () => {
  const a = tournamentAnswer(focus({ scope: 'hand_winnings', blocks: [], rows: [] }));
  assert.equal(a.figures.length, 0);
  assert.ok(a.handsOnly);
});

test('tournaments: no block, nothing to say; missing results are said before the money', () => {
  assert.equal(tournamentAnswer(focus({ blocks: [], rows: [] })).block, null);
  const missing = stats({ no_result: 4, result_known: 13 });
  const a = tournamentAnswer(focus({ blocks: [{ currency: 'USD', totals: { known: stats(), all: missing, roi_reading: 'too_few' }, groups: [] }] }));
  assert.match(a.results ?? '', /4 of 17 tournaments have no result/);
});
