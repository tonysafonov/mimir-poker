/** Hand list street cells: blank after hero's fold, 3 actions then +N. Run: npx tsx --test tests/street-cells.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitActions, relevantActions, streetsShown, streetVisible } from '../src/lib/hands/street-cells';
import type { ActionItem } from '../src/lib/api';

const a = (x: string, h = false): ActionItem => ({ a: x, h });
const hand = (p: ActionItem[], f: ActionItem[] = [], t: ActionItem[] = [], r: ActionItem[] = []) => ({
  preflop_actions: p, flop_actions: f, turn_actions: t, river_actions: r,
});

test('hero folds preflop: flop, turn and river are blank', () => {
  const h = hand([a('R'), a('F', true)]);
  assert.equal(streetsShown(h), 1);
  assert.equal(streetVisible(h, 'preflop'), true);
  assert.equal(streetVisible(h, 'flop'), false);
});

test('hero folds on the flop: the flop stays, later streets are blank', () => {
  const h = hand([a('C', true)], [a('B'), a('F', true)]);
  assert.equal(streetsShown(h), 2);
  assert.equal(streetVisible(h, 'flop'), true);
  assert.equal(streetVisible(h, 'turn'), false);
});

test('a villain fold or no hero fold keeps every street', () => {
  assert.equal(streetsShown(hand([a('F'), a('C', true)], [a('F')])), 4);
});

test('actions beyond three go behind +N until the street is expanded', () => {
  const items = [a('B'), a('R'), a('R'), a('C'), a('C')];
  assert.deepEqual(limitActions(items, false), { shown: items.slice(0, 3), hidden: 2 });
  assert.deepEqual(limitActions(items, true), { shown: items, hidden: 0 });
  assert.equal(limitActions(items.slice(0, 3), false).hidden, 0);
});

test('preflop lists non-fold actions and the row player fold, never villain folds', () => {
  // CO raises, BTN folds, SB calls, hero folds in the BB, CO's later action is after hero's fold
  const items = [a('F'), a('R'), a('F'), a('C'), a('F', true), a('C')];
  const shown = relevantActions(items, 'preflop');
  assert.deepEqual(shown, [a('R'), a('C'), a('F', true)]);
  assert.deepEqual(limitActions(shown, false), { shown, hidden: 0 });
  // 'CO R, BTN F, SB F, hero BB F' -> 'R F' (Hand2Note), not 'R F F +1'
  assert.deepEqual(relevantActions([a('R'), a('F'), a('F'), a('F', true)], 'preflop'), [a('R'), a('F', true)]);
});

test('postflop lists every action up to and including the row player fold', () => {
  assert.deepEqual(relevantActions([a('B'), a('F', true), a('C')], 'flop'), [a('B'), a('F', true)]);
  // a villain fold on the flop stays listed
  assert.deepEqual(relevantActions([a('B'), a('F'), a('C', true)], 'turn'), [a('B'), a('F'), a('C', true)]);
});
