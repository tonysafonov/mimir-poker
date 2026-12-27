/** Run: cd frontend && npx tsx --test tests/players-multi-select.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIds, canReturnIgnored, footerButtons, ignorePlayer, NO_IGNORED, returnIgnored,
} from '../src/lib/players/multi-select.ts';

test('ignore and return ignored players', () => {
  assert.equal(canReturnIgnored(NO_IGNORED), false);
  const a = ignorePlayer(NO_IGNORED, 5);
  assert.deepEqual([...a], [5]);
  assert.equal(canReturnIgnored(a), true);
  assert.equal(ignorePlayer(a, 5), a);
  assert.deepEqual([...ignorePlayer(a, 7)], [5, 7]);
  assert.equal(canReturnIgnored(returnIgnored()), false);
  assert.deepEqual([...a], [5]); // never mutated
});

test('ignoring touches only the ignored set (in Hand2Note, ignoring a player keeps a ticked player ticked)', () => {
  // Apply with nothing selected = all filtered players minus the ignored ones;
  // the ignored set is not consulted when players are selected
  const a = ignorePlayer(NO_IGNORED, 1);
  assert.deepEqual([...a], [1]);
  assert.deepEqual(applyIds([1, 2], a), [2]);
});

test('apply with nothing ticked drops the ignored players', () => {
  assert.deepEqual(applyIds([1, 2, 3], NO_IGNORED), [1, 2, 3]);
  assert.deepEqual(applyIds([1, 2, 3], new Set([2, 9])), [1, 3]);
  assert.deepEqual(applyIds([1], new Set([1])), []);
});

test('footer: Reset while the filter is set, Apply only while some player matches', () => {
  // Hand2Note: Apply is visible when the filtered player count is not 0, whatever is ticked
  assert.deepEqual(footerButtons(false, 0), { reset: false, apply: false });
  assert.deepEqual(footerButtons(true, 0), { reset: true, apply: false });
  assert.deepEqual(footerButtons(false, 3), { reset: false, apply: true });
});
