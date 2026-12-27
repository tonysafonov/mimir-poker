/** Run: cd frontend && npx tsx --test tests/reports-filter-file.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFilter, serializeFilter } from '../src/lib/reports/filter-file.ts';
import { toggleStrength } from '../src/lib/reports/strength-filter.ts';
import type { Step } from '../src/lib/reports/types.ts';

const BTN: Step = { k: 'pos', v: ['BTN'], label: 'BTN' };
const RFI: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };

test('a saved filter loads back', () => {
  assert.deepEqual(parseFilter(serializeFilter([BTN, RFI])), [BTN, RFI]);
  assert.deepEqual(parseFilter(serializeFilter([])), []);
});

test('bad JSON and non-filter files are ignored', () => {
  assert.equal(parseFilter('{not json'), null);
  assert.equal(parseFilter('null'), null);
  assert.equal(parseFilter('[1,2]'), null);
  assert.equal(parseFilter(JSON.stringify({ version: 1 })), null);
});

test('a wrong version is ignored', () => {
  assert.equal(parseFilter(JSON.stringify({ version: 99, steps: [BTN] })), null);
  assert.equal(parseFilter(JSON.stringify({ steps: [BTN] })), null);
});

test('unknown step kinds and malformed steps are dropped, the rest kept', () => {
  const text = JSON.stringify({ version: 1, steps: [BTN, { k: 'nope' }, { k: 'pos', v: ['XX'] }, 5, RFI] });
  assert.deepEqual(parseFilter(text), [BTN, RFI]);
});

test('a new selection replaces an unavailable filter and otherwise toggles one row', () => {
  assert.deepEqual(toggleStrength('river', ['tpwk', 'overpair'], 'top_pair'), ['top_pair']);
  assert.deepEqual(toggleStrength('river', ['overpair'], 'top_pair'), ['overpair', 'top_pair']);
  assert.deepEqual(toggleStrength('river', ['top_pair'], 'top_pair'), []);
});

test('strength filters restore whole rows or preserve the unavailable selection', () => {
  const steps: Step[] = [
    { k: 'hv', street: 'flop', cats: ['low_pair', 'low_pockets', 'draw', 'gutshot'] },
    { k: 'hv', street: 'turn', cats: ['ace_high', 'overcards_akj', 'gutshot', 'draw'] },
    { k: 'hv', street: 'river', cats: ['set', 'two_pairs_plus', 'low_pair'] },
    { k: 'hv', street: 'river', cats: ['tpwk', 'tptk', 'missed_draw'] },
  ];
  const draws = ['combo_draw', 'flush_draw', 'open_draw', 'inside_draw'];
  assert.deepEqual(parseFilter(serializeFilter(steps)), [
    { k: 'hv', street: 'flop', cats: ['lower_pair', ...draws] },
    { k: 'hv', street: 'turn', cats: [...draws, 'unpaired_ace'] },
    { k: 'hv', street: 'river', cats: ['full_house_plus', 'flush', 'straight', 'three_kind', 'two_pair', 'lower_pair'] },
    steps[3],
  ]);
});
