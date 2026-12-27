/**
 * Review tab, a cash session's header (lib/review/figures.ts; docs/specs/MODERN-UI.md › Review):
 * four numbers and the facts line. Mimir Poker's own reading, no Hand2Note number to match.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpotStat } from '../src/lib/reports/types';
import { sessionHeader, tournamentFacts } from '../src/lib/review/figures.ts';

// The example session of the spec: Sat Nov 7 22:19, 1,022 hands, +$0.53 (+26.5 bb), EV +$1.63 (+81.6 bb)
const ROW = { won: 0.53, won_ev: 1.63164, won_bb: 26.5, won_ev_bb: 81.582, hands: 1022, duration_s: 5944 };
const stat = (id: string, value: number | null, extra: Partial<SpotStat> = {}): SpotStat => ({ id, caption: id, value, sample: null, format: 'count', ...extra });
const RECIPE: SpotStat[] = [
  stat('hands_h', 610.149), stat('avg_tables', null, { fast_fold: true }), stat('rake', 1.73, { format: 'money' }), stat('rake_bb100', 8.4638, { format: 'bb100' }),
];

test('sessionHeader: the four numbers in order, money then bb, win rates per 100 hands', () => {
  const { figures } = sessionHeader({ row: ROW, recipe: RECIPE, range: null, hideMoney: false });
  assert.deepEqual(figures.map((f) => [f.id, f.text, f.sub]), [
    ['result', '+$0.53', '+26.5 bb'],
    ['ev_result', '+$1.63', '+81.6 bb'],
    ['win_rate', '+2.59 bb/100', null],
    ['ev_win_rate', '+7.98 bb/100', null],
  ]);
  // the results are facts: money colours; the win rates have no clear range: plain
  assert.deepEqual(figures.map((f) => f.tone), ['pos', 'pos', 'plain', 'plain']);
});

test('sessionHeader: a win rate wears a money colour only when its whole range is on one side', () => {
  const below = sessionHeader({ row: { ...ROW, won_bb: -300, won: -6 }, recipe: null, range: [-55.1, -3.6], hideMoney: false });
  const rate = below.figures.find((f) => f.id === 'win_rate')!;
  assert.equal(rate.tone, 'neg');
  assert.equal(rate.sub, '95%: -55.1 to -3.6');
  const across = sessionHeader({ row: ROW, recipe: null, range: [-20, 25.2], hideMoney: false });
  assert.equal(across.figures.find((f) => f.id === 'win_rate')!.tone, 'plain');
  // the EV win rate never gets a range or a money colour
  assert.equal(below.figures.find((f) => f.id === 'ev_win_rate')!.tone, 'plain');
});

test('sessionHeader: a short session reads its win rates as subtle', () => {
  const { figures } = sessionHeader({ row: { ...ROW, hands: 55, duration_s: 600 }, recipe: null, range: [10, 40], hideMoney: false });
  assert.equal(figures.find((f) => f.id === 'win_rate')!.tone, 'subtle');
  assert.equal(figures.find((f) => f.id === 'ev_win_rate')!.tone, 'subtle');
  // no hands at all: nothing divided by zero
  const none = sessionHeader({ row: { ...ROW, hands: 0, won_bb: 0, won_ev_bb: 0 }, recipe: null, range: [1, 2], hideMoney: false });
  assert.equal(none.figures.find((f) => f.id === 'win_rate')!.text, '0.00 bb/100');
});

test('sessionHeader: facts in order; unknown tables left out; rake in money and bb/100', () => {
  const { facts } = sessionHeader({ row: ROW, recipe: RECIPE, range: null, hideMoney: false });
  assert.deepEqual(facts, ['1,022 hands', '610 hands/h', '1h 39m', 'rake $1.73 (8.5 bb/100)']);
  const tables = sessionHeader({ row: ROW, recipe: [...RECIPE.filter((s) => s.id !== 'avg_tables'), stat('avg_tables', 1.62)], range: null, hideMoney: false });
  assert.ok(tables.facts.includes('1.6 tables on average'));
});

test('sessionHeader: without the recipe (loading, or a filter narrows it) only the row facts', () => {
  assert.deepEqual(sessionHeader({ row: ROW, recipe: null, range: null, hideMoney: false }).facts, ['1,022 hands', '1h 39m']);
});

test('sessionHeader: money hidden: amounts in bb only, rake in bb/100 only', () => {
  const { figures, facts } = sessionHeader({ row: ROW, recipe: RECIPE, range: null, hideMoney: true });
  assert.deepEqual(figures.slice(0, 2).map((f) => [f.text, f.sub, f.tone]), [['+26.5 bb', null, 'pos'], ['+81.6 bb', null, 'pos']]);
  assert.equal(facts.at(-1), 'rake 8.5 bb/100');
  assert.ok(!facts.join(' ').includes('$'));
});

test('tournamentFacts: hands, hands per hour, length; no rake', () => {
  assert.deepEqual(tournamentFacts({ hands: 523, duration_s: 3 * 3600 + 120 }, RECIPE), ['523 hands', '610 hands/h', '3h 2m']);
});
