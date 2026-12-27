/**
 * A Spots column's row as text (lib/spots/column-row.ts, docs/specs/MODERN-UI.md "Spots" ›
 * "Columns"): the edges of every threshold (49 / 50 hands, an interval at 0, 199 / 200 decisions),
 * no field, no money on answers, the comparison's cells. Our own rules, not checked against Hand2Note.
 * Run: cd frontend && npx tsx --test tests/spots-column-row.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LineRate, SpotNode } from '../src/lib/focus/types';
import type { ColumnItem } from '../src/lib/spots/columns';
import {
  FIELD_HINT, MONEY_MIN_HANDS, MOVE_MONEY_NOTE, NO_NUMBER, RATE_MIN_DECISIONS, columnRowView, compareMoneyCell, compareRateCell, holdsZero,
  intervalsPart, itemCompare, moneyCell, rateView, ratePct, shownSum,
} from '../src/lib/spots/column-row';

const rate = (hits: number, opps: number, field: number | null = 64, ci: [number, number] | null = null): LineRate => ({
  hits, opps, pct: (hits / opps) * 100, ci, of: 'x', who: 'you',
  field: field === null ? null : { hits: 0, opps: 0, pct: field, ci: null, coverage: 1 },
});

function row(over: Partial<ColumnItem> = {}): ColumnItem {
  return {
    id: 'n', kind: 'level', key: 'BTN_vs_BB', label: 'BTN vs BB', letters: null, multiway: false, yours: false, words: 'The button against the big blind',
    hands: 2141, share: 0.1125, ev_bb100: 6.26, ev_se: 2, ev_ci: [2, 10.5], bb100: 5, contribution_bb100: 0.06, contribution_ci: null, norm: null,
    rate: null, summed: false, money: true, node: null, line: null, members: ['n'], path: { branch: 'pot', steps: [] }, opens: true, end: null, pot: null, toggle: null,
    ...over,
  };
}

test('level row: full hands, % of the parent, EV bb in big blinds', () => {
  const v = columnRowView(row());
  assert.equal(v.hands, '2,141');
  assert.equal(v.share, '11%');
  // 2,141 hands x 6.26 bb/100 = +134 bb
  assert.deepEqual([v.money?.text, v.money?.tone], ['+134', 'pos']);
  assert.match(v.money?.title ?? '', /EV \+6\.3 bb\/100, likely \+2\.0 to \+10\.5/);
  assert.match(v.money?.title ?? '', /actual \+107 bb/);
  assert.match(v.money?.title ?? '', /contribution \+0\.06 bb\/100 of all hands/);
  assert.equal(v.rate, null);
});

test('money: "—" under 50 hands, shown from 50', () => {
  assert.equal(MONEY_MIN_HANDS, 50);
  assert.equal(moneyCell(row({ hands: 49 })).text, NO_NUMBER);
  assert.equal(moneyCell(row({ hands: 49 })).tone, 'muted');
  assert.equal(moneyCell(row({ hands: 50 })).text, '+3');
});

test('money: muted while its interval holds 0, an endpoint at 0 included', () => {
  assert.equal(moneyCell(row({ ev_ci: [0, 12] })).tone, 'muted');
  assert.equal(moneyCell(row({ ev_ci: [-3, 12] })).tone, 'muted');
  assert.equal(moneyCell(row({ ev_ci: [0.01, 12] })).tone, 'pos');
  assert.equal(moneyCell(row({ ev_bb100: -6, ev_ci: [-12, -0.01] })).tone, 'neg');
  assert.equal(moneyCell(row({ ev_ci: null })).tone, 'muted');
  assert.equal(holdsZero([0, 0]), true);
});

test('your move: money always muted, with why; the rate is the row number', () => {
  const v = columnRowView(row({ kind: 'move', key: 'xB', ev_ci: [5, 50], rate: rate(1368, 2005) }));
  assert.equal(v.money?.tone, 'muted');
  assert.match(v.money?.title ?? '', new RegExp(MOVE_MONEY_NOTE));
  assert.deepEqual([v.rate?.text, v.rate?.field, v.rate?.thin], ['68%', 'field 64%', false]);
  assert.match(v.rate?.title ?? '', /1,368 of 2,005/);
  assert.ok(v.rate?.title.includes(FIELD_HINT));
});

test('rate: thin under 200 decisions, read from 200', () => {
  assert.equal(RATE_MIN_DECISIONS, 200);
  assert.equal(rateView({ rate: rate(100, 199), summed: false, key: 'xB' })?.thin, true);
  assert.equal(rateView({ rate: rate(100, 200), summed: false, key: 'xB' })?.thin, false);
  assert.match(rateView({ rate: rate(100, 199), summed: false, key: 'xB' })?.title ?? '', /Under 200 decisions/);
});

test('rate: no field read, no field shown; a summed row never shows one', () => {
  assert.equal(rateView({ rate: rate(10, 300, null), summed: false, key: 'xB' })?.field, null);
  assert.equal(rateView({ rate: rate(165, 1368), summed: true, key: 'xBr' })?.field, null);
  assert.equal(ratePct(0.2), '<1%');
  assert.equal(ratePct(99.7), '>99%');
  assert.equal(ratePct(null), NO_NUMBER);
});

test('answers carry no money', () => {
  const v = columnRowView(row({ kind: 'answer', key: 'xBc', money: false, rate: { ...rate(622, 1368, 41), who: 'they', of: 'xB' } }));
  assert.equal(v.money, null);
  assert.deepEqual([v.rate?.text, v.rate?.field], ['45%', 'field 41%']);
  assert.match(v.rate?.title ?? '', /they called 45% of your bets/);
});

test('multiway rows name the strongest-answer rule in the tooltip', () => {
  assert.match(columnRowView(row({ multiway: true })).title, /strongest answer/);
});

test('comparison: money as bb/100 now · then, the arrow only when the intervals part', () => {
  const now = row({ ev_bb100: 28, ev_ci: [20, 36] });
  assert.equal(compareMoneyCell(now, { hands: 900, ev_bb100: 11.2, ev_ci: [5, 17], rate: null }).text, '+28.0 · +11.2 ▲');
  assert.equal(compareMoneyCell(now, { hands: 900, ev_bb100: 11.2, ev_ci: [5, 21], rate: null }).text, '+28.0 · +11.2');
  assert.equal(compareMoneyCell(now, { hands: 900, ev_bb100: 40, ev_ci: [37, 43], rate: null }).text, '+28.0 · +40.0 ▼');
  assert.equal(compareMoneyCell(now, { hands: 49, ev_bb100: 11.2, ev_ci: [5, 17], rate: null }).text, `+28.0 · ${NO_NUMBER}`);
  assert.equal(compareMoneyCell(now, null).text, '+28.0 · no hands then');
  assert.equal(intervalsPart([1, 2], null), false);
});

test('comparison: the rate as "now · then", the field moves to the tooltip', () => {
  const now = rate(1368, 2005, 64, [66, 70]);
  assert.equal(compareRateCell(now, rate(610, 1000, null, [58, 64]))?.text, '68% · then 61% ▲');
  assert.equal(compareRateCell(now, rate(670, 1000, null, [64, 70]))?.text, '68% · then 67%');
  assert.equal(compareRateCell(now, rate(60, 199, null, [20, 40]))?.tone, 'muted');
  assert.equal(compareRateCell(null, null), null);
  const v = columnRowView(row({ kind: 'move', key: 'xB', rate: now }), { then: { hands: 1000, ev_bb100: 1, ev_ci: [0, 2], rate: rate(610, 1000, null, [58, 64]) } });
  assert.equal(v.rate?.field, null);
  assert.equal(v.compare_rate?.text, '68% · then 61% ▲');
  assert.match(v.money?.text ?? '', /·/);
});

test('itemCompare: one node as it is, a summed row summed again over the column then', () => {
  const n = (id: string, hands: number, ev: number): SpotNode => ({
    id, parent: null, dim: 'flop_line', key: id, keys: {}, group: null, label: id, title: id, steps: [], hands, share: 0,
    bb100: ev, bb100_se: 1, bb100_ci: null, ev_bb100: ev, ev_se: 1, ev_ci: [ev - 2, ev + 2], contribution_bb100: 0, contribution_se: null, contribution_ci: null,
    actions: [], norm: null, gain_bb100: null, gain_se: null, gain_ci: null, rate: rate(hands, 1000), first: null,
  });
  const byId = new Map([['a', n('a', 60, 10)], ['b', n('b', 40, 20)]]);
  assert.deepEqual(itemCompare({ members: ['a'], summed: false, rate: null }, byId)?.hands, 60);
  const summed = itemCompare({ members: ['a', 'b', 'gone'], summed: true, rate: rate(165, 1368) }, byId, 500);
  assert.equal(summed?.hands, 100);
  assert.equal(summed?.ev_bb100, 14);
  assert.equal(summed?.rate?.pct, 20);
  assert.equal(summed?.rate?.field, null);
  assert.equal(itemCompare({ members: ['x'], summed: false, rate: null }, byId), null);
});

test('comparison: your decisions\' money stays muted, the arrow kept', () => {
  const now = row({ kind: 'move', hands: 1000, ev_bb100: 30, ev_ci: [25, 35] });
  const cell = compareMoneyCell(now, { hands: 1000, ev_bb100: 5, ev_ci: [0, 10], rate: null });
  assert.equal(cell.text, '+30.0 · +5.0 ▲');
  assert.equal(cell.tone, 'muted');
  // a level row with the same numbers is coloured
  assert.equal(compareMoneyCell(row({ hands: 1000, ev_bb100: 30, ev_ci: [25, 35] }), { hands: 1000, ev_bb100: 5, ev_ci: [0, 10], rate: null }).tone, 'pos');
});

test('a share that isn\'t 0 never reads "0%"', () => {
  assert.equal(columnRowView(row({ share: 0.001 })).share, '<1%');
  assert.equal(columnRowView(row({ share: 0 })).share, '0%');
});

test('shownSum: the rows\' money as drawn, so a head adds up to the numbers under it', () => {
  // +3,905.4 + 2,402.6 + 2,736.6 − 68.6 = 8,976.0 exact, but drawn +3,905 +2,403 +2,737 −69 = 8,976
  const rows = [3905.4, 2402.6, 2736.6, -68.6].map((bb) => ({ hands: 1000, ev_bb100: bb / 10 }));
  assert.equal(shownSum(rows), 3905 + 2403 + 2737 - 69);
  assert.equal(shownSum([{ hands: 10, ev_bb100: null }]), null);
});

test('money tooltip: says when the columns read no field money', () => {
  assert.match(moneyCell(row()).title ?? '', /No field bb\/100 here/);
});
