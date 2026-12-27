import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture, compare } from '../scripts/stats-drift';
import { GENERAL_CELL_IDS } from '../src/lib/h2n-layout';

function fixture() {
  const cells = Object.fromEntries(GENERAL_CELL_IDS.map(id => [id, { cases: 1, opps: 4, sample: 4, value: 25 }]));
  return capture({ hands: 10, bb100: null, player: 'placeholder', cells });
}

test('capture keeps only aggregates and ignores the old display flag', () => {
  const a = fixture(), b = fixture();
  assert.equal(Object.keys(a.cells).length, 102);
  assert.ok(!('player' in a));
  Object.assign(a.cells['summary.vpip.Total'].shown, { vsUser: false });
  assert.deepEqual(compare(a, b).changes, []);
  Object.assign(b.cells['summary.vpip.Total'].shown, { text: '25.0' });
  assert.deepEqual(compare(a, b).changes.map(c => c.causes), [['formatting-only']]);
});

test('zero hands and null expression values are valid', () => {
  const cells = Object.fromEntries(GENERAL_CELL_IDS.map(id => [id, { value: null, sample: 0 }]));
  const empty = capture({ hands: 0, bb100: null, cells });
  assert.deepEqual(compare(empty, empty).changes, []);
});

test('changed counts explain drift even when the displayed ratio stays the same', () => {
  const a = fixture(), b = fixture();
  Object.assign(b.cells['summary.vpip.Total'], { cases: 2, opps: 8, sample: 8 });
  assert.deepEqual(compare(a, b).changes[0].causes, ['numerator', 'denominator']);
  const id = 'postflop.wsd.Total';
  Object.assign(a.cells[id], { inputs: { won_at_showdown: 1, went_to_showdown: 4 } });
  Object.assign(b.cells[id], { inputs: { won_at_showdown: 1, went_to_showdown: 5 } });
  assert.deepEqual(compare(a, b).changes.find(c => c.id === id)?.causes, ['denominator']);
});

test('a hand count mismatch requires an explicit override, missing cells always fail', () => {
  const a = fixture(), b = fixture();
  b.hands++;
  assert.throws(() => compare(a, b), /Different hand counts/);
  assert.match(compare(a, b, true).warning!, /Different hand counts/);
  delete b.cells['summary.vpip.Total'];
  assert.throws(() => compare(a, b, true), /Missing or invalid General cell/);
});

test('showdown drift compares old flop actions with flops actually seen', () => {
  const a = fixture(), b = fixture();
  for (const [key, count] of [['wtsd', 'went_to_showdown'], ['wwsf', 'won_hands']]) {
    const id = 'postflop.' + key + '.Total';
    Object.assign(a.cells[id], { inputs: { [count]: 1, flop_action_hands: 4 } });
    Object.assign(b.cells[id], { inputs: { [count]: 2, saw_flop_hands: 8 } });
  }
  assert.deepEqual(compare(a, b).changes.map(c => c.causes),
    [['numerator', 'denominator'], ['numerator', 'denominator']]);
});
