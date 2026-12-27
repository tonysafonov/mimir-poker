/** Run: cd frontend && npx tsx --test tests/reports-quick-filters.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupQuickFilters, orderQuick, toggleQuick } from '../src/lib/reports/quick-filters.ts';
import type { QuickFilter } from '../src/lib/reports/types.ts';

const q = (key: string, group: QuickFilter['group'], h2n: boolean): QuickFilter => ({ key, label: key, group, h2n });

test('Hand2Note columns keep API order, extras come last in their own section', () => {
  const list = [
    q('V01', 'preflop', true), q('P01', 'preflop', true),
    q('C01', 'flop', true), q('C02', 'turn', true), q('C03', 'river', true), q('M01', 'flop', true),
    q('P06', 'preflop', false), q('C04', 'flop', false), q('C05', 'turn', false),
  ];
  const s = groupQuickFilters(list);
  assert.deepEqual(s.map((x) => x.id), ['preflop', 'postflop', 'extras']);
  assert.deepEqual(s[0].items.map((i) => i.key), ['V01', 'P01']);
  assert.deepEqual(s[1].items.map((i) => i.key), ['C01', 'C02', 'C03', 'M01']);
  assert.deepEqual(s[2].items.map((i) => i.key), ['P06', 'C04', 'C05']);
});

test('empty sections are dropped', () => {
  assert.deepEqual(groupQuickFilters([q('V01', 'preflop', true)]).map((x) => x.id), ['preflop']);
});

test('quick filters are independent toggles, kept in street order then list order (unknown keys last)', () => {
  const list = [q('V01', 'preflop', true), q('P07', 'preflop', true), q('C01', 'flop', true), q('P06', 'preflop', false)];
  let sel = toggleQuick([], 'C01', list);
  sel = toggleQuick(sel, 'P07', list);
  assert.deepEqual(sel, ['P07', 'C01']);
  assert.deepEqual(toggleQuick(sel, 'P07', list), ['C01']);
  assert.deepEqual(orderQuick(['X9', 'C01', 'V01'], list), ['V01', 'C01', 'X9']);
});

test('quick filters sort by street, so the hit is the deepest street (as Hand2Note picks it)', () => {
  // the API list puts Hand2Note's quick filters first and our extras after them, streets mixed
  const list = [
    q('P01', 'preflop', true), q('C01', 'flop', true), q('C02', 'turn', true), q('C03', 'river', true),
    q('M01', 'flop', true), q('C07', 'flop', true), q('C08', 'flop', true), q('P06', 'preflop', false), q('P20', 'preflop', false),
  ];
  assert.deepEqual(toggleQuick(['C07'], 'P06', list), ['P06', 'C07']);
  assert.deepEqual(toggleQuick(['C08'], 'C02', list), ['C08', 'C02']);
  assert.deepEqual(orderQuick(['C03', 'C02', 'M01', 'P20', 'P01'], list), ['P01', 'P20', 'M01', 'C02', 'C03']);
});

test("the filter's quick filters are one group in the chain (Hand2Note's quick filters)", async () => {
  const { groupQuickRows } = await import('../src/lib/reports/steps.ts');
  const { toQuery } = await import('../src/lib/modern/filter.ts');
  const row = (key: string) => ({ k: 'row' as const, key });
  // one row: no group, the chain is unchanged
  assert.deepEqual(groupQuickRows([row('P01')], 1), [row('P01')]);
  // a repeated key is not a quick filter (splitOwnSteps keeps it as another step)
  assert.deepEqual(groupQuickRows([row('P01'), row('P01')], 1), [row('P01'), row('P01')]);
  // the whole filter is one group
  const q = toQuery({ player: null, steps: [row('V01'), row('P01')] }, 1);
  assert.deepEqual(q.chain, [{ ...row('V01'), grp: 1 }, { ...row('P01'), grp: 1 }]);
});
