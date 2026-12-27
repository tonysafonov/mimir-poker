import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPopupTab } from '../src/lib/popup-default-tab';

const withFold = ['heat_fold', 'heat_raise', 'heat_call', 'bet_sizes', 'next_actions', 'hands'];
const noFold = ['heat_raise', 'heat_call', 'bet_sizes', 'next_actions', 'hands'];

test('preflop opens on the heat map of the stat action', () => {
  assert.equal(defaultPopupTab(true, 'raise', noFold), 'heat_raise');
  assert.equal(defaultPopupTab(true, 'call', noFold), 'heat_call');
  assert.equal(defaultPopupTab(true, 'fold', withFold), 'heat_fold');
});

test('a fold stat without fold hands falls back to Raise', () => {
  assert.equal(defaultPopupTab(true, 'fold', noFold), 'heat_raise');
});

test('a stat without an action type opens Bet Sizes; a check stat without check hands too', () => {
  assert.equal(defaultPopupTab(true, null, noFold), 'bet_sizes');
  assert.equal(defaultPopupTab(true, 'vpip', noFold), 'bet_sizes');
  assert.equal(defaultPopupTab(true, 'check', noFold), 'bet_sizes');
});

test('postflop opens the first tab', () => {
  assert.equal(defaultPopupTab(false, 'bet', ['range', 'boards']), 'range');
});
