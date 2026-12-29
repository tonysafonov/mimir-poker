/**
 * Tests for the Review tab's hands as facts, the result brief and the sessions list scope note.
 * Run: cd frontend && npx tsx --test tests/modern-review-brief.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HandSummary } from '../src/lib/api';
import type { ReportQuery, Step } from '../src/lib/reports/types';
import type { SessionRow } from '../src/lib/sessions/types';

import {
  FACT_FETCH, FACT_GROUP_SIZE, FACT_MARKS_MAX, FACT_MIN_BB, callHands, callsParams, factGroups, factOrder, factParams, lookKey, luckWords,
  neighbourHand, resultBrief, scopeBrief,
} from '../src/lib/review/brief.ts';
import { ignoredScope } from '../src/lib/review/scope.ts';
import type { BiggestCall } from '../src/lib/review/types.ts';

const hand = (id: string, at: string, won = 0, ev = won, playerId?: number): HandSummary => ({
  id, player_id: playerId, played_at: at, won_bb: won, all_in_ev_bb: ev,
} as HandSummary);
const call = (h: HandSummary, bb: number, street: BiggestCall['street'] = 'river'): { hand: HandSummary; call: BiggestCall } =>
  ({ hand: h, call: { hand_id: h.id, player_id: h.player_id ?? 0, call_bb: bb, street } });
const NONE = { marks: [], wins: [], losses: [], calls: [], folds: [] };
const ids = (groups: ReturnType<typeof factGroups>) => groups.map((g) => [g.id, g.hands.map((x) => x.hand.id)]);

test('factParams: marks, wins, losses and folds over the filter chain and target; cash by money, tournaments by bb', () => {
  const chain: Step[] = [{ k: 'session', start: '2026-10-17T20:00:00', end: '2026-10-17T21:00:00' }];
  const q: ReportQuery = { workspace_id: 1, player_id: 9, chain };
  const p = factParams(q);
  assert.deepEqual([p.marks.marked, p.marks.per_page, p.marks.sort, p.marks.order], [true, FACT_MARKS_MAX, 'played_at', 'asc']);
  assert.deepEqual([p.wins.result, p.wins.sort, p.wins.order, p.wins.per_page], ['won', 'won_usd', 'desc', FACT_FETCH]);
  assert.deepEqual([p.losses.result, p.losses.sort, p.losses.order], ['lost', 'won_usd', 'asc']);
  // a fold: lost without a showdown
  assert.deepEqual([p.folds.result, p.folds.stat_flag, p.folds.sort, p.folds.order], ['lost', ['!went_to_showdown'], 'won_usd', 'asc']);
  for (const x of Object.values(p)) {
    assert.equal(x.chain, chain);
    assert.equal(x.player_id, 9);
  }
  const tq = factParams({ ...q, session_type: 'tournament' });
  assert.equal(tq.wins.sort, 'won_bb');
  assert.equal(tq.folds.session_type, 'tournament');
  assert.deepEqual(callsParams({ ...q, alias_id: 4 }), { limit: FACT_FETCH, chain, alias_id: 4 });
});

test('factGroups: each group in its order, a few hands each, small ones left out, the limits themselves in', () => {
  const wins = [hand('w1', '1', 80), hand('w2', '2', 40), hand('w3', '3', 12), hand('w4', '4', 10)];
  const losses = [hand('l1', '5', -100), hand('l2', '6', -FACT_MIN_BB), hand('l3', '7', -FACT_MIN_BB + 0.5)];
  const groups = factGroups({ ...NONE, wins, losses });
  assert.deepEqual(ids(groups), [['wins', ['w1', 'w2', 'w3']], ['losses', ['l1', 'l2']]]);
  assert.equal(groups[0].hands.length, FACT_GROUP_SIZE);
});

test('factGroups: a hand once, in its first group (marks, wins, losses, calls, folds)', () => {
  const big = hand('big', '1', -150);
  const fold = hand('fold', '2', -30);
  const marked = hand('m', '3', 20);
  const groups = factGroups({
    marks: [marked],
    wins: [marked, hand('w', '4', 15)],
    losses: [big, fold],
    calls: [call(big, 60), call(hand('c', '5', 25), 25, 'turn')],
    folds: [fold, hand('f2', '6', -12)],
  });
  assert.deepEqual(ids(groups), [['marks', ['m']], ['wins', ['w']], ['losses', ['big', 'fold']], ['calls', ['c']], ['folds', ['f2']]]);
  // a call carries its size and street
  assert.deepEqual(groups[3].hands[0].call, { call_bb: 25, street: 'turn' });
  assert.deepEqual(factOrder(groups).map((x) => x.hand.id), ['m', 'w', 'big', 'fold', 'c', 'f2']);
});

test('factGroups: a small call is left out; marks always count; nothing listed means no group', () => {
  const groups = factGroups({ ...NONE, marks: [hand('m', '1', 0)], calls: [call(hand('c', '2', 3), FACT_MIN_BB - 0.5)] });
  assert.deepEqual(ids(groups), [['marks', ['m']]]);
  assert.deepEqual(factGroups(NONE), []);
  assert.deepEqual(factGroups({ ...NONE, wins: [hand('w', '1', 2)], folds: [hand('f', '2', -1)] }), []);
});

test('factGroups: the same hand of two marked players is two rows', () => {
  const groups = factGroups({ ...NONE, marks: [hand('a', '1', 0, 0, 1), hand('a', '1', 0, 0, 2)] });
  assert.equal(groups[0].hands.length, 2);
});

test('callHands: the rows in the calls\' order; a call without its row is left out', () => {
  const a = hand('a', '1', -40, -40, 7);
  const b = hand('b', '2', 30, 30, 7);
  const calls: BiggestCall[] = [
    { hand_id: 'b', player_id: 7, call_bb: 30, street: 'river' },
    { hand_id: 'x', player_id: 7, call_bb: 20, street: 'turn' },
    { hand_id: 'a', player_id: 7, call_bb: 10, street: 'flop' },
  ];
  assert.deepEqual(callHands(calls, [a, b]).map((c) => c.hand.id), ['b', 'a']);
});

test('luckWords: below, above, or at equity when it rounds to zero', () => {
  assert.equal(luckWords(-5.05), 'below');
  assert.equal(luckWords(0.01), 'above');
  assert.equal(luckWords(0.004), 'even');
  assert.equal(luckWords(-0.004), 'even');
  assert.equal(luckWords(0.4, 0), 'even');
});

test('neighbourHand: moves in the list, stays at the ends and off the list', () => {
  const a = hand('a', '1');
  const b = hand('b', '2');
  const list = factOrder(factGroups({ ...NONE, marks: [a, b] }));
  assert.equal(lookKey(neighbourHand(list, a, 1)), lookKey(b));
  assert.equal(lookKey(neighbourHand(list, a, -1)), lookKey(a));
  assert.equal(lookKey(neighbourHand(list, b, 1)), lookKey(b));
  const gone = hand('z', '9');
  assert.equal(neighbourHand(list, gone, 1), gone);
  assert.equal(neighbourHand([], gone, -1), gone);
});

test('resultBrief: luck is the result minus all-in EV', () => {
  const b = resultBrief({ won: 12.4, won_ev: 20.1, won_bb: 62, won_ev_bb: 100.5 });
  assert.equal(b.result, 12.4);
  assert.equal(b.ev, 20.1);
  assert.ok(Math.abs(b.luck - -7.7) < 1e-9);
  assert.deepEqual([b.resultBb, b.evBb], [62, 100.5]);
});

test('scopeBrief: sums the rows; no rows is zero', () => {
  const r = (won: number, ev: number) => ({ won, won_ev: ev, won_bb: won * 10, won_ev_bb: ev * 10 } as SessionRow);
  const b = scopeBrief([r(5, 2), r(-1, 1)]);
  assert.deepEqual([b.result, b.ev, b.luck, b.resultBb, b.evBb], [4, 3, 1, 40, 30]);
  assert.deepEqual(scopeBrief([]), { currency: 'USD', result: 0, ev: 0, luck: 0, resultBb: 0, evBb: 0 });
});

test('ignoredScope: names the clean view, which the list ignores too', () => {
  const stakes: Step = { k: 'stakes', v: ['$1/$2'] };
  assert.deepEqual(ignoredScope([stakes]), ['stakes']);
  assert.deepEqual(ignoredScope([stakes], true), ['stakes', 'clean view']);
  assert.deepEqual(ignoredScope([], true), ['clean view']);
  assert.deepEqual(ignoredScope([]), []);
});
