import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CellAudit } from '../src/lib/api-general';
import { GENERAL_CELLS, GENERAL_CELL_IDS } from '../src/lib/h2n-layout';
import { resolveCellDisplay } from '../src/lib/format';
import { calculation, componentLabel, handContribution, reasonLabel, selectionLabel } from '../src/lib/statistics/audit';

const ungrouped = { cases: null, opps: null, misses: null, included: 10, excluded: 2 };

test('Action results use the same rounding as every matrix cell, including repeated cells and Reports actions', () => {
  const cell = { cases: 1, opps: 8 };
  const counts = { ...cell, misses: 7, included: 8, excluded: 4 };
  for (const cell_id of [...GENERAL_CELL_IDS.filter(id => GENERAL_CELLS[id].kind === 'action'), 'reports.cbet_flop']) {
    const result = calculation({ cell_id, cell, counts, inputs: cell });
    assert.equal(result.result, resolveCellDisplay(cell).text + '%', cell_id);
    assert.equal(result.equation, '1 ÷ 8 × 100', cell_id);
    assert.equal(result.precise, '12.5%', cell_id);
  }
});

test('No chances is distinct from zero hits, and an infinite aggression factor is not a percent', () => {
  const ratio = (opps: number) => calculation({
    cell_id: 'preflop.open_raise.BB', cell: { cases: 0, opps }, inputs: { cases: 0, opps },
    counts: { cases: 0, opps, misses: opps, included: opps, excluded: 0 },
  });
  assert.equal(ratio(0).result, '--');
  assert.match(ratio(5).result, /^0(\.0)?%$/);
  const af = calculation({
    cell_id: 'postflop.af.Flop', cell: { value: 'inf', sample: 3 }, counts: ungrouped,
    inputs: { bet_hands: 2, raise_hands: 1, call_hands: 0 },
  });
  assert.deepEqual(af, { equation: '(2 + 1) ÷ 0', result: '∞', precise: null });
});

test('Products, pooled chances and totals keep their own inputs and units', () => {
  const compute = (cell_id: string, inputs: CellAudit['inputs'], value: number, sample: number | null) =>
    calculation({ cell_id, cell: { value, sample }, inputs, counts: ungrouped });
  assert.equal(compute('preflop.four_bet_range.Total', {
    open_raise_cases: 5, open_raise_opps: 25, four_bet_cases: 1, four_bet_opps: 2,
  }, 10, 2).equation, '5 × 1 ÷ 25 ÷ 2 × 100');
  assert.equal(compute('postflop.vs_missed_cbet.Flop', {
    a_cases: 4, a_opps: 6, b_cases: 1, b_opps: 4,
  }, 50, 10).equation, '(1 + 4) ÷ (4 + 6) × 100');
  assert.equal(componentLabel('a_cases'), 'Turn bets OOP');
  assert.equal(componentLabel('b_cases'), 'Flop bets IP');
  const winrate = compute('summary.bb100.Total', { won_bb: -1.25, hands: 10 }, -12.5, 10);
  assert.equal(winrate.equation, '-1.25 ÷ 10 × 100');
  assert.match(winrate.result, / bb\/100$/);
  assert.equal(compute('summary.hands.Total', { hands: 10 }, 10, null).result, '10');
});

test('Each hand names the measured decision, every input it changed, or its exclusion', () => {
  assert.equal(handContribution({ outcome: 'miss', inputs: { opps: 1 }, decision: { action: 'check', street: 'flop' }, reason: null }), 'Flop · Check');
  assert.equal(handContribution({ outcome: 'included', inputs: { bet_hands: 1, raise_hands: 1, call_hands: 0 }, reason: null, decision: null }), 'Hands with a bet · Hands with a raise');
  assert.equal(handContribution({ outcome: 'included', inputs: { hands: 1, won_bb: 0 }, reason: null, decision: null }), '0 bb');
  assert.equal(handContribution({ outcome: 'excluded', inputs: {}, reason: 'no_showdown', decision: null }), 'No showdown');
  assert.equal(selectionLabel({ group: 'excluded', reason: 'no_flop' }), reasonLabel('no_flop'));
  assert.equal(selectionLabel({ group: 'all', component: 'a_cases' }), 'Turn bets OOP');
});
