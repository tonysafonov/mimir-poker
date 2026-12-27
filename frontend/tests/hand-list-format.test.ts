import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wholeBb, streetPot, handWon, handStakes, orderHoleCards, actionAmount, allInMark } from '../src/lib/hands/list-format';
import { formatFullDateTime } from '../src/lib/format/date';
import { graphAmount, graphEndTick } from '../src/lib/results/graph-prefs';

test('bet sizes: whole bb, half to even', () => {
  assert.equal(wholeBb(1.5), '2');
  assert.equal(wholeBb(2.5), '2');
  assert.equal(wholeBb(19.5), '20');
  assert.equal(wholeBb(0.15 / 0.1), '1'); // 1.4999999999999998
  assert.equal(wholeBb(8.5), '8');
  assert.equal(actionAmount({ a: 'R', v: 2.5, h: false, w: 2 }), '2');
  assert.equal(actionAmount({ a: 'R', v: 19.5, h: false }), '20');
});

test('all-in mark', () => {
  assert.equal(allInMark({ ai: true }), "'");
  assert.equal(allInMark({ ai: false }), '');
  assert.equal(allInMark({}), '');
});

test('street pot: one decimal below 5, whole from 5 (half even)', () => {
  assert.equal(streetPot(4.5), '4.5');
  assert.equal(streetPot(3), '3');
  assert.equal(streetPot(6.5), '6');
  assert.equal(streetPot(12.5), '12');
  assert.equal(streetPot(22.5), '22');
  assert.equal(streetPot(96), '96');
  assert.equal(streetPot(36.7), '37');
  assert.equal(streetPot(29.4999), '29');
  assert.equal(streetPot(22.500000000000004), '22'); // R32: float noise snapped before the tie
  assert.equal(streetPot(23.500000000000004), '24');
});

test('hole cards: higher rank first', () => {
  assert.deepEqual(orderHoleCards('6h', 'Qs'), ['Qs', '6h']);
  assert.deepEqual(orderHoleCards('9c', '6d'), ['9c', '6d']);
  assert.deepEqual(orderHoleCards('Ad', 'Kc'), ['Ad', 'Kc']);
  assert.deepEqual(orderHoleCards('Kc', 'Kh'), ['Kh', 'Kc']);
});

test('won / EV Diff.: zero is 0$, no trailing zeros', () => {
  assert.equal(handWon(0), '0$');
  assert.equal(handWon(-0.001), '0$');
  assert.equal(handWon(-0.2), '-0.2$');
  assert.equal(handWon(4.65), '4.65$');
  assert.equal(handWon(-1.93), '-1.93$');
  assert.equal(handWon(-3), '-3$');
});

test('date: full local date-time, 12-hour with seconds', () => {
  assert.equal(formatFullDateTime(''), '');
  assert.equal(formatFullDateTime(new Date(2026, 9, 27, 23, 52, 40).toISOString()), '10/27/2026 11:52:40 PM');
  assert.equal(formatFullDateTime(new Date(2026, 0, 5, 0, 5, 9).toISOString()), '1/5/2026 12:05:09 AM');
  assert.equal(formatFullDateTime(new Date(2026, 0, 5, 12, 0, 0).toISOString()), '1/5/2026 12:00:00 PM');
});

test('stakes: game type and both blinds', () => {
  assert.equal(handStakes('$0.05/$0.10'), 'NL $0.05/$0.10');
  assert.equal(handStakes('125/250'), '125/250');
});

test('graph call-outs and end tick', () => {
  assert.equal(graphAmount(86.67, 'usd', true), '+$86.67');
  assert.equal(graphAmount(-354.51, 'usd', true), '$-354.5');
  assert.equal(graphAmount(-339.34, 'usd', true), '$-339.3');
  assert.equal(graphEndTick(102520), '103k');
});

import { evGapBb, handMoney, handMoneyTone, resultBb, stakesShort } from '../src/lib/hands/list-format';

test('hand money: the app form, sign before the symbol, zero plain and neutral', () => {
  assert.equal(handMoney(-0.15), '-$0.15');
  assert.equal(handMoney(0.07), '+$0.07');
  assert.equal(handMoney(0), '0');
  assert.equal(handMoney(-0.004), '0');
  assert.equal(handMoneyTone(0), 'zero');
  assert.equal(handMoneyTone(-0.15), 'neg');
  assert.equal(handMoney(-117000, true), '-117,000');
  assert.equal(handMoney(12500, true), '+12,500');
  assert.equal(handMoney(0.2, true), '0');
});

test('EV gap only where an all-in moved the result', () => {
  assert.equal(evGapBb({ won_bb: -7.5, all_in_ev_bb: -7.5 }), null);
  assert.equal(evGapBb({ won_bb: -100, all_in_ev_bb: -37.8 }), -62.2);
  assert.equal(evGapBb({ won_bb: 3, all_in_ev_bb: null }), null);
});

test('stakes: one form with the rest of the app', () => {
  assert.equal(stakesShort('$0.01/$0.02'), 'NL2');
  assert.equal(stakesShort('125/250'), '125/250');
});

test('result in bb: sign first, one decimal, no trailing zero', () => {
  assert.equal(resultBb(-7.5), '-7.5');
  assert.equal(resultBb(21), '+21');
  assert.equal(resultBb(0.04), '0');
  assert.equal(resultBb(-100), '-100');
});
