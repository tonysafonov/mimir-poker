/**
 * Tests for Focus's money against the field: the gap, the cost, the tables and their names.
 * Run: cd frontend && npx tsx --test tests/focus-field-money.test.ts
 *
 * The rules are Mimir Poker's own: nothing here is a Hand2Note number.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FIELD_MONEY_AHEAD_SPOTS,
  FIELD_MONEY_BEHIND_SPOTS,
  fieldMoney,
  fieldMoneyLine,
  moneyGap,
  normName,
  type FieldMoneyRow,
} from '../src/lib/focus/field-money';
import type { NormSource, SpotKeys, SpotNode, SpotNorm, SpotTreeResponse, SpotTreeRules } from '../src/lib/focus/types';
import { SPOT_EARLY_HANDS, normHint } from '../src/lib/spots/row';

const RULES = { ci_z: 1.96 } as SpotTreeRules;

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

function norm(over: Partial<SpotNorm> = {}): SpotNorm {
  return { ev_bb100: 2, se: 1, ci: [0.04, 3.96], hands: 1200, coverage: 0.8, source: 'pool', ...over };
}

const TABLE_KEYS: SpotKeys = { spot: 'open_raise', pos: 'BTN', raiser: 'CO' };

function node(id: string, over: Partial<SpotNode> = {}): SpotNode {
  return {
    id,
    parent: null,
    dim: 'raiser',
    key: id,
    keys: TABLE_KEYS,
    group: null,
    label: id,
    title: `Spot ${id}`,
    steps: [{ k: 'faced', street: 'preflop', a: 'open_raise' }],
    hands: 2000,
    share: 0.1,
    bb100: -4,
    bb100_se: 1,
    bb100_ci: [-6, -2],
    ev_bb100: -4,
    ev_se: 1,
    ev_ci: [-6, -2],
    contribution_bb100: -0.4,
    contribution_se: 0.1,
    contribution_ci: [-0.6, -0.2],
    actions: [],
    norm: norm(),
    gain_bb100: null,
    gain_se: null,
    gain_ci: null,
    ...over,
  };
}

const tree = (nodes: SpotNode[], session_type: SpotTreeResponse['session_type'] = 'cash') => ({ session_type, nodes, rules: RULES });

/** A spot `gap` bb/100 from a norm of 0, on `share` of the hands. */
const spot = (id: string, gap: number, share = 0.1) => node(id, { ev_bb100: gap, share, norm: norm({ ev_bb100: 0 }) });

const rowIds = (rows: readonly FieldMoneyRow[]) => rows.map((r) => r.id);

// ── the gap ────────────────────────────────────────────────────────────────────────────────

test('the gap is EV minus the norm, and the two errors add as squares', () => {
  const gap = moneyGap(5, 3, norm({ ev_bb100: 1, se: 4 }), RULES);
  assert.equal(gap.value, 4);
  near(gap.ci?.[0] ?? NaN, 4 - 1.96 * 5);
  near(gap.ci?.[1] ?? NaN, 4 + 1.96 * 5);
});

test('a gap speaks only when its interval leaves zero, on either side', () => {
  assert.equal(moneyGap(5, 3, norm({ ev_bb100: 1, se: 4 }), RULES).clear, false);
  assert.equal(moneyGap(5, 0.3, norm({ ev_bb100: 1, se: 0.4 }), RULES).clear, true);
  assert.equal(moneyGap(-3, 0.3, norm({ ev_bb100: 1, se: 0.4 }), RULES).clear, true);
});

test('an interval that ends at zero still holds it', () => {
  const gap = moneyGap(5, 3, norm({ ev_bb100: 1, se: 4 }), { ci_z: 0.8 });
  assert.deepEqual(gap.ci, [0, 8]);
  assert.equal(gap.clear, false);
});

test('without a standard error on either side the interval is unknown, and an unknown one does not speak', () => {
  assert.deepEqual(moneyGap(5, null, norm({ ev_bb100: 1 }), RULES), { value: 4, ci: null, clear: false });
  assert.deepEqual(moneyGap(5, 1, norm({ ev_bb100: 1, se: null }), RULES), { value: 4, ci: null, clear: false });
});

// ── all the hands ──────────────────────────────────────────────────────────────────────────

const whole = (over: Partial<SpotTreeResponse> = {}) => ({
  session_type: 'cash' as const,
  ev_bb100: 2.5,
  ev_se: 1,
  ev_ci: [0.54, 4.46] as [number, number],
  norm: norm({ ev_bb100: 1, ci: [-0.96, 2.96] }),
  rules: RULES,
  ...over,
});

test('the line: both win rates, the gap and each figure\'s range', () => {
  const line = fieldMoneyLine(whole());
  assert.equal(line?.name, 'Field');
  assert.equal(line?.you, '2.50');
  assert.equal(line?.norm, '1.00');
  assert.equal(line?.gap_text, '+1.50');
  assert.equal(line?.gap.clear, false);
  assert.deepEqual(line?.details, [
    'You 2.50: +0.5 to +4.5',
    'Field 1.00: -1.0 to +3.0',
    'Gap +1.50: -1.3 to +4.3',
    normHint(norm({ ev_bb100: 1, ci: [-0.96, 2.96] })),
  ]);
});

test('the line: a figure with no interval is listed without a range', () => {
  const line = fieldMoneyLine(whole({ ev_se: null, ev_ci: null, norm: norm({ ev_bb100: 1, se: null, ci: null, source: 'regs' }) }));
  assert.deepEqual(line?.details.slice(0, 3), ['You 2.50', 'Regs 1.00', 'Gap +1.50']);
});

test('the line: none in a tournament, without a norm, or without an EV', () => {
  assert.equal(fieldMoneyLine(whole({ session_type: 'tournament' })), null);
  assert.equal(fieldMoneyLine(whole({ norm: null })), null);
  assert.equal(fieldMoneyLine(whole({ ev_bb100: null })), null);
});

// ── a row ──────────────────────────────────────────────────────────────────────────────────

test('a row: the gap, and a cost of share times the gap', () => {
  const money = fieldMoney(tree([node('a')]));
  const [row] = money?.behind ?? [];
  assert.equal(row.title, 'Spot a');
  assert.equal(row.hands, 2000);
  assert.deepEqual(row.steps, [{ k: 'faced', street: 'preflop', a: 'open_raise' }]);
  assert.equal(row.you, '-4.0');
  assert.equal(row.norm, '2.0');
  assert.equal(row.gap.value, -6);
  assert.equal(row.gap_text, '-6.0');
  near(row.cost, -0.6);
  assert.equal(row.cost_text, '-0.60');
});

test('the costs of spots that split the hands add up to the whole gap', () => {
  const parts = [
    { share: 0.5, ev: -2, norm: 1 },
    { share: 0.3, ev: 6, norm: 4 },
    { share: 0.2, ev: -10, norm: -3 },
  ];
  const nodes = parts.map((p, i) => node(`s${i}`, { share: p.share, ev_bb100: p.ev, norm: norm({ ev_bb100: p.norm }) }));
  const money = fieldMoney(tree(nodes));
  const costs = [...(money?.behind ?? []), ...(money?.ahead ?? [])].reduce((sum, r) => sum + r.cost, 0);
  const ev = parts.reduce((sum, p) => sum + p.share * p.ev, 0);
  const field = parts.reduce((sum, p) => sum + p.share * p.norm, 0);
  near(costs, ev - field);
});

test('a row whose interval holds zero stays listed, with nothing to say for it', () => {
  const [row] = fieldMoney(tree([node('a', { ev_se: 5 })]))?.behind ?? [];
  assert.equal(row.gap.clear, false);
  assert.equal(row.gap_text, '-6.0');
  assert.equal(row.details[0], 'Gap -6.0: -16.0 to +4.0');
});

test('a row whose interval leaves zero speaks', () => {
  const [row] = fieldMoney(tree([node('a')]))?.behind ?? [];
  assert.equal(row.gap.clear, true);
});

test('a row with no standard error is muted and lists no range', () => {
  const [row] = fieldMoney(tree([node('a', { ev_se: null })]))?.behind ?? [];
  assert.equal(row.gap.clear, false);
  assert.equal(row.details[0], 'Gap -6.0');
});

test('a row\'s tooltip names the norm\'s sample, and how far a parent\'s norm reaches', () => {
  const [pool] = fieldMoney(tree([node('a')]))?.behind ?? [];
  assert.deepEqual(pool.details.slice(1), ['Field: 1,200 hands']);
  const [regs] = fieldMoney(tree([node('a', { norm: norm({ source: 'regs' }) })]))?.behind ?? [];
  assert.deepEqual(regs.details.slice(1), ['Regs: 1,200 hands']);
  const parent = norm({ source: 'regs_parent' });
  const [above] = fieldMoney(tree([node('a', { norm: parent })]))?.behind ?? [];
  assert.deepEqual(above.details.slice(1), ['Regs: 1,200 hands', normHint(parent)]);
});

// ── groups ─────────────────────────────────────────────────────────────────────────────────

test('behind holds the costs, costliest first; ahead the gains, biggest first', () => {
  const money = fieldMoney(tree([spot('small', -1), spot('gain', 3), spot('big', -9), spot('top', 8), spot('mid', -4)]));
  assert.deepEqual(rowIds(money?.behind ?? []), ['big', 'mid', 'small']);
  assert.deepEqual(rowIds(money?.ahead ?? []), ['top', 'gain']);
});

test('the order is by cost, not by gap: a small gap on many hands comes first', () => {
  const money = fieldMoney(tree([spot('rare', -20, 0.01), spot('common', -2, 0.3)]));
  assert.deepEqual(rowIds(money?.behind ?? []), ['common', 'rare']);
});

test('the tables stop at their size', () => {
  const nodes = Array.from({ length: 16 }, (_, i) => spot(`s${i}`, i < 8 ? -1 - i : i));
  const money = fieldMoney(tree(nodes));
  assert.equal(money?.behind.length, FIELD_MONEY_BEHIND_SPOTS);
  assert.equal(money?.ahead.length, FIELD_MONEY_AHEAD_SPOTS);
  assert.deepEqual(rowIds(money?.behind ?? []), ['s7', 's6', 's5', 's4', 's3']);
  assert.deepEqual(rowIds(money?.ahead ?? []), ['s15', 's14', 's13']);
});

test('a spot level with the norm is in neither table', () => {
  const money = fieldMoney(tree([spot('even', 0), spot('b', -1)]));
  assert.deepEqual(rowIds(money?.behind ?? []), ['b']);
  assert.deepEqual(money?.ahead, []);
  assert.equal(fieldMoney(tree([spot('even', 0)])), null);
});

test('one side alone still gives the block', () => {
  const money = fieldMoney(tree([spot('a', 2)]));
  assert.deepEqual(money?.behind, []);
  assert.deepEqual(rowIds(money?.ahead ?? []), ['a']);
});

// ── which spots ────────────────────────────────────────────────────────────────────────────

test('the rows are the seats by raiser and the unopened seats: a parent would count its hands twice', () => {
  const money = fieldMoney(tree([
    node('open_raise', { keys: { spot: 'open_raise' } }),
    node('open_raise/BTN', { keys: { spot: 'open_raise', pos: 'BTN' } }),
    node('single_raised', { keys: { pot: 'single_raised', pair: 'BTN_vs_BB' } }),
    node('unopened/BTN', { keys: { spot: 'unopened', pos: 'BTN' } }),
    node('open_raise/BTN/CO', { keys: TABLE_KEYS }),
  ]));
  assert.deepEqual(rowIds(money?.behind ?? []).sort(), ['open_raise/BTN/CO', 'unopened/BTN']);
});

test('a spot needs the hands, a norm, an EV and steps', () => {
  assert.equal(fieldMoney(tree([node('a', { hands: SPOT_EARLY_HANDS - 1 })])), null);
  assert.equal(fieldMoney(tree([node('a', { norm: null })])), null);
  assert.equal(fieldMoney(tree([node('a', { ev_bb100: null })])), null);
  assert.equal(fieldMoney(tree([node('a', { steps: null })])), null);
  assert.deepEqual(rowIds(fieldMoney(tree([node('a', { hands: SPOT_EARLY_HANDS })]))?.behind ?? []), ['a']);
});

test('no block in a tournament, or on an empty tree', () => {
  assert.equal(fieldMoney(tree([node('a')], 'tournament')), null);
  assert.equal(fieldMoney(tree([])), null);
});

// ── names ──────────────────────────────────────────────────────────────────────────────────

test('a norm is named by its source', () => {
  const names: [NormSource, string][] = [['pool', 'Field'], ['regs', 'Regs'], ['regs_parent', 'Regs']];
  for (const [source, name] of names) assert.equal(normName(source), name);
});

test('every other player is the Field', () => {
  const money = fieldMoney(tree([node('a')]));
  assert.equal(money?.column, 'Field');
  assert.equal(money?.title, 'Money vs the field');
  assert.equal(money?.behind_title, 'Behind the field');
  assert.equal(money?.ahead_title, 'Ahead of the field');
});

test('regulars are Regs, a parent\'s regulars too', () => {
  const money = fieldMoney(tree([node('a', { norm: norm({ source: 'regs' }) }), node('b', { norm: norm({ source: 'regs_parent' }) })]));
  assert.equal(money?.column, 'Regs');
  assert.equal(money?.title, 'Money vs regs');
  assert.equal(money?.behind_title, 'Behind regs');
  assert.equal(money?.ahead_title, 'Ahead of regs');
});

test('a tree that mixes them names both in the column, and the field in the headings', () => {
  const money = fieldMoney(tree([node('a', { norm: norm({ source: 'regs' }) }), node('b')]));
  assert.equal(money?.column, 'Field / Regs');
  assert.equal(money?.title, 'Money vs the field');
});

test('no wording calls a spot a leak', () => {
  const money = fieldMoney(tree([spot('a', -1), spot('b', 1)]));
  assert.doesNotMatch([money?.title, money?.behind_title, money?.ahead_title, money?.column].join(' '), /leak/i);
});
