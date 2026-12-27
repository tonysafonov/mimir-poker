/**
 * Behaviour of the Reports chip texts and orders: range filter chips, the order of a page's own
 * filter chips, the row names in an Actions tab street chip, and the Next / Faced key lists.
 * Run: cd frontend && npx tsx --test tests/report-labels-behaviour.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describeRowParts, describeRows } from '../src/lib/lines/dsl.ts';
import type { ActionRows, StreetRow } from '../src/lib/lines/types.ts';
import { normaliseOwnSteps, rangeLabel, splitOwnSteps, stackLabel, wonbbLabel } from '../src/lib/reports/steps.ts';
import type { Step, Street } from '../src/lib/reports/types.ts';

// ── Range filter chips ───────────────────────────────────────────────────────────────────────

test('a range with no lower end and no upper end is the bare name', () => {
  assert.equal(rangeLabel('Stack Size', 0, null), 'Stack Size');
});

test('a lower end alone is written in front of the name', () => {
  assert.equal(rangeLabel('Stack Size', 40, null), '40 ≤ Stack Size');
});

test('an upper end alone is written after the name', () => {
  assert.equal(rangeLabel('Stack Size', 0, 80), 'Stack Size ≤ 80');
});

test('both ends frame the name', () => {
  assert.equal(rangeLabel('Stack Size', 40, 80), '40 ≤ Stack Size ≤ 80');
});

test('equal ends read as a single value, also when both are zero', () => {
  assert.equal(rangeLabel('Stack Size', 50, 50), 'Stack Size = 50');
  assert.equal(rangeLabel('Stack Size', 0, 0), 'Stack Size = 0');
  assert.equal(rangeLabel('X', -0, 0), 'X = 0');
});

test('negative zero counts as zero for the lower end', () => {
  assert.equal(rangeLabel('X', -0, null), 'X');
  assert.equal(rangeLabel('X', -0, 2.5), 'X ≤ 2.5');
});

test('an upper end of zero or below is still written', () => {
  assert.equal(rangeLabel('X', 1, 0), '1 ≤ X ≤ 0');
  assert.equal(rangeLabel('X', -0.5, -1), '-0.5 ≤ X ≤ -1');
});

test('negative and inverted ends are written as given', () => {
  assert.equal(rangeLabel('X', -3, 2.5), '-3 ≤ X ≤ 2.5');
  assert.equal(rangeLabel('X', 40, 10), '40 ≤ X ≤ 10');
});

test('numbers use the default JavaScript spelling (no rounding, no separators)', () => {
  assert.equal(rangeLabel('X', 0.30000000000000004, null), '0.30000000000000004 ≤ X');
  assert.equal(rangeLabel('X', 123456789.125, 123456789.125), 'X = 123456789.125');
  assert.equal(rangeLabel('X', 1e21, 1e21), 'X = 1e+21');
  assert.equal(rangeLabel('X', 5, 1e-7), '5 ≤ X ≤ 1e-7');
});

test('non-finite values are written, and NaN never reads as a single value', () => {
  assert.equal(rangeLabel('X', NaN, NaN), 'NaN ≤ X ≤ NaN');
  assert.equal(rangeLabel('X', Infinity, Infinity), 'X = Infinity');
  assert.equal(rangeLabel('X', 0, -Infinity), 'X ≤ -Infinity');
  assert.equal(rangeLabel('X', -Infinity, null), '-Infinity ≤ X');
});

test('a missing upper end given as undefined reads like no upper end', () => {
  assert.equal(rangeLabel('Stack Size', 3, undefined as unknown as null), '3 ≤ Stack Size');
});

test('the name is inserted verbatim, even when empty', () => {
  assert.equal(rangeLabel('', 5, 80), '5 ≤  ≤ 80');
});

test('stack size and amount won chips use the range text', () => {
  assert.equal(stackLabel(12.5, 100.25, true), '12.5 ≤ Stack Size ≤ 100.25');
  assert.equal(wonbbLabel(0, null), 'Amount Won or Lost (bbs)');
  assert.equal(wonbbLabel(-5, 5), '-5 ≤ Amount Won or Lost (bbs) ≤ 5');
  assert.equal(wonbbLabel(2, 2), 'Amount Won or Lost (bbs) = 2');
});

// ── Order of a page's own filter chips ───────────────────────────────────────────────────────

const ACTIONS_LINE = { k: 'line', dsl: 'flop: H:B[first]', rows: { streets: { flop: ['bet'] }, last: {} }, label: 'Flop: Bet' } as Step;
const CUSTOM_LINE: Step = { k: 'line', dsl: 'pre: H:R', label: 'Custom Filter' };

const OWN_IN_CHIP_ORDER: Step[] = [
  { k: 'row', key: 'P01' },
  ACTIONS_LINE,
  CUSTOM_LINE,
  { k: 'pos', v: ['BTN', 'CO'] },
  { k: 'allin', street: 'flop' },
  { k: 'room', v: [3] },
  { k: 'stakes', v: ['$0.05/$0.10'] },
  { k: 'wonbb', lo: 2, hi: 10 },
  { k: 'tsize', v: [6] },
  { k: 'mode', v: 'fast' },
  { k: 'known' },
  { k: 'cells', v: ['AA', 'KK'] },
  { k: 'hour', v: [9, 10, 11] },
  { k: 'dow', v: [1, 2, 3, 4, 5] },
  { k: 'month', v: [3, 4] },
  { k: 'reached', street: 'turn' },
  { k: 'lastact', street: 'river' },
  { k: 'date', from: '2026-01-01', to: '2026-02-01' },
  { k: 'stack', lo: 40, hi: 80, incl: true },
];

test('every own chip kind comes out in the fixed chip order, whatever the input order', () => {
  const out = normaliseOwnSteps([...OWN_IN_CHIP_ORDER].reverse());
  assert.deepEqual(out.map((s) => s.label), [
    'P01', 'Flop: Bet', 'Custom Filter', 'Position: BTN, CO', 'All-in Flop', 'Room: 3', '$0.05/$0.10',
    '2 ≤ Amount Won or Lost (bbs) ≤ 10', '6-max', 'Zoom', 'Cards are known', 'AA, KK', 'From 09:00 to 12:00',
    'Weekdays', 'March to April', 'Saw Turn', 'Last Action River', 'From 01-01-2026 to 01-02-2026', '40 ≤ Stack Size ≤ 80',
  ]);
});

test('position comes before the all-in toggle, which comes before table size', () => {
  const out = normaliseOwnSteps([{ k: 'tsize', v: [6] }, { k: 'allin', street: 'turn' }, { k: 'pos', v: ['BTN'] }]);
  assert.deepEqual(out.map((s) => s.k), ['pos', 'allin', 'tsize']);
});

test('quick-filter rows come first in their given order, then the Actions line, then the custom line', () => {
  const out = normaliseOwnSteps([
    { k: 'pos', v: ['BB'] }, CUSTOM_LINE, { k: 'row', key: 'P07' }, ACTIONS_LINE, { k: 'row', key: 'C01' },
  ]);
  assert.deepEqual(out.map((s) => (s.k === 'row' ? s.key : s.k === 'line' ? s.label : s.k)), ['P07', 'C01', 'Flop: Bet', 'Custom Filter', 'pos']);
});

test('the date chip comes before the stack size chip, which is last', () => {
  const out = normaliseOwnSteps([{ k: 'stack', lo: 40, hi: null, incl: true }, { k: 'date', from: '2026-01-01' }, { k: 'known' }]);
  assert.deepEqual(out.map((s) => s.k), ['known', 'date', 'stack']);
});

test('Saw comes before Last Action, and both after the session-time chips', () => {
  const out = normaliseOwnSteps([{ k: 'lastact', street: 'flop' }, { k: 'reached', street: 'flop' }, { k: 'month', v: [1] }, { k: 'hour', v: [9] }, { k: 'dow', v: [6, 7] }]);
  assert.deepEqual(out.map((s) => s.k), ['hour', 'dow', 'month', 'reached', 'lastact']);
});

test('steps the dialog does not edit follow the own steps unchanged, in input order', () => {
  const next: Step = { k: 'next', street: 'flop', a: 'fold_vs_bet' };
  const faced: Step = { k: 'faced', street: 'turn', a: 'villain_bet' };
  const year: Step = { k: 'year', v: [2025] };
  const out = normaliseOwnSteps([next, year, faced, { k: 'pos', v: ['BTN'] }]);
  assert.deepEqual(out.map((s) => s.k), ['pos', 'next', 'year', 'faced']);
  assert.deepEqual(out.slice(1), [next, year, faced]);
});

test('a room filter of several rooms, or none, is not an own step', () => {
  const two: Step = { k: 'room', v: [1, 2] };
  const none: Step = { k: 'room', v: [] };
  const split = splitOwnSteps([two, none]);
  assert.equal(split.room, undefined);
  assert.deepEqual(split.other, [two, none]);
  assert.deepEqual(normaliseOwnSteps([none, { k: 'stakes', v: ['NL10'] }]).map((s) => s.k), ['stakes', 'room']);
});

test('a month of one given year is not an own step', () => {
  const m: Step = { k: 'month', v: [5], year: 2025 };
  const out = normaliseOwnSteps([m, { k: 'month', v: [3, 4] }]);
  assert.deepEqual(out.map((s) => s.label), ['March to April', undefined]);
  assert.equal(out[1], m);
});

test('a second step of an own kind is kept unchanged after the own steps', () => {
  const split = splitOwnSteps([{ k: 'hour', v: [1] }, { k: 'hour', v: [2] }, { k: 'row', key: 'a' }, { k: 'row', key: 'a' }]);
  assert.deepEqual(split.hour, { k: 'hour', v: [1] });
  assert.deepEqual(split.rows, [{ k: 'row', key: 'a' }]);
  assert.deepEqual(split.other, [{ k: 'hour', v: [2] }, { k: 'row', key: 'a' }]);
});

test('empty own steps are dropped, but an empty duplicate is kept', () => {
  assert.deepEqual(normaliseOwnSteps([
    { k: 'pos', v: [] }, { k: 'stakes', v: [] }, { k: 'tsize', v: [] }, { k: 'hour', v: [] }, { k: 'dow', v: [] },
    { k: 'month', v: [] }, { k: 'cells', v: [] }, { k: 'date' }, { k: 'wonbb', lo: 0, hi: null },
  ]), []);
  assert.deepEqual(normaliseOwnSteps([{ k: 'stack', lo: 0, hi: null }, { k: 'stack', lo: -5, hi: null }]), [{ k: 'stack', lo: -5, hi: null }]);
});

test('small-looking steps with a real bound or the last-session flag are kept', () => {
  const out = normaliseOwnSteps([{ k: 'wonbb', lo: 5, hi: null }, { k: 'date', last_session: true }, { k: 'stack', lo: 0, hi: 20, incl: true }]);
  assert.deepEqual(out.map((s) => s.label), ['5 ≤ Amount Won or Lost (bbs)', 'Last Session', 'Stack Size ≤ 20']);
});

test('a line step without notation is left out; a second one of its kind still shows', () => {
  const empty = { ...ACTIONS_LINE, dsl: '' } as Step;
  assert.deepEqual(normaliseOwnSteps([empty, { k: 'pos', v: ['SB'] }]).map((s) => s.k), ['pos']);
  assert.deepEqual(normaliseOwnSteps([empty, ACTIONS_LINE]), [ACTIONS_LINE]);
});

test('an own step keeps the label it already has', () => {
  const out = normaliseOwnSteps([{ k: 'pos', v: ['SB'], label: 'Small Blind' }, { k: 'row', key: 'P03', label: 'Open Raise' }]);
  assert.deepEqual(out.map((s) => s.label), ['Open Raise', 'Small Blind']);
});

// ── Row names in an Actions tab street chip ──────────────────────────────────────────────────

const ALL_ROWS: StreetRow[] = [
  'raise', 'raise_fold', 'raise_call', 'raise_raise', 'fold', 'call', 'call_fold', 'call_call', 'call_raise',
  'bet', 'bet_fold', 'bet_call', 'bet_raise', 'check', 'check_fold', 'check_call', 'check_raise',
];

function chip(street: Street, picked: string[], last = false): string[] {
  const rows = { streets: { [street]: picked }, last: last ? { [street]: true } : {} } as ActionRows;
  return describeRowParts(rows).map((p) => p.text);
}

test('preflop row names follow the preflop chip order, not the pick order', () => {
  assert.deepEqual(chip('preflop', ['raise', 'call']), ['Preflop: Call, Raise']);
  assert.deepEqual(chip('preflop', ['call_fold', 'raise']), ['Preflop: Raise, Call Fold']);
  assert.deepEqual(chip('preflop', ['raise_fold', 'check']), ['Preflop: Check, Raise Fold']);
});

test('every preflop row in chip order', () => {
  assert.deepEqual(chip('preflop', [...ALL_ROWS].reverse()), [
    'Preflop: Fold, Call, Raise, Check, Raise Fold, Raise Call, Raise Raise, Call Fold, Call Call, Call Raise',
  ]);
});

test('rows that preflop does not allow give no chip', () => {
  assert.deepEqual(chip('preflop', ['bet', 'bet_call', 'check_fold']), []);
});

test('postflop row names follow the postflop chip order on every street', () => {
  assert.deepEqual(chip('flop', ['check_raise', 'bet', 'fold']), ['Flop: Fold, Bet, Check Raise']);
  assert.deepEqual(chip('flop', ['raise_fold', 'bet_raise']), ['Flop: Bet Raise, Raise Fold']);
  assert.deepEqual(chip('turn', ['call_raise', 'check_fold']), ['Turn: Check Fold, Call Raise']);
  assert.deepEqual(chip('river', ['check', 'raise']), ['River: Raise, Check']);
});

test('every postflop row in chip order', () => {
  const text = 'Fold, Call, Raise, Check, Bet, Bet Fold, Bet Call, Bet Raise, Check Fold, Check Call, Check Raise, Call Fold, Call Call, Call Raise, Raise Fold, Raise Call, Raise Raise';
  for (const [street, title] of [['flop', 'Flop'], ['turn', 'Turn'], ['river', 'River']] as const) {
    assert.deepEqual(chip(street, ALL_ROWS), [`${title}: ${text}`]);
  }
});

test('a row picked twice shows once and unknown rows are ignored', () => {
  assert.deepEqual(chip('flop', ['call', 'raise', 'call', 'raise']), ['Flop: Call, Raise']);
  assert.deepEqual(chip('flop', ['xyz', 'call', 'Raise']), ['Flop: Call']);
});

test('the last-action mark follows the ordered row names', () => {
  assert.deepEqual(chip('turn', ['bet', 'fold'], true), ['Turn: Fold, Bet (last)']);
});

test('chips of several streets each use their own order', () => {
  const rows = {
    streets: { river: ['check_raise', 'bet'], preflop: ['call_fold', 'raise'], flop: ['bet_call', 'check'], turn: ['fold', 'call'] },
    last: { turn: true },
  } as ActionRows;
  assert.equal(describeRows(rows), 'Preflop: Raise, Call Fold · Flop: Check, Bet Call · Turn: Fold, Call (last) · River: Bet, Check Raise');
});

// ── Next / Faced key lists ───────────────────────────────────────────────────────────────────

/** The string-literal members of an exported type of the Reports contract, in declaration order. */
function typeKeys(name: string): string[] {
  const file = fileURLToPath(new URL('../src/lib/reports/types.ts', import.meta.url));
  const program = ts.createProgram([file], { strict: true, noEmit: true, skipLibCheck: true });
  const checker = program.getTypeChecker();
  const mod = checker.getSymbolAtLocation(program.getSourceFile(file)!)!;
  const sym = checker.getExportsOfModule(mod).find((s) => s.name === name);
  assert.ok(sym, `${name} is exported`);
  const type = checker.getDeclaredTypeOfSymbol(sym);
  return (type.isUnion() ? type.types : [type]).map((t) => (t.isStringLiteral() ? t.value : `<${checker.typeToString(t)}>`));
}

test('the Next Actions keys, unchanged and in display order', () => {
  assert.deepEqual(typeKeys('NextAction'), [
    'fold_vs_raise', 'call_vs_raise', 'raise_vs_raise', 'fold_vs_bet', 'call_vs_bet', 'raise_vs_bet',
    'fold_vs_call', 'call_vs_call', 'raise_vs_call', 'check_vs_call', 'bet_vs_call',
    'check', 'bet', 'fold', 'call', 'raise', 'limp_fold', 'limp_call', 'limp_raise',
    'fold_vs_limp', 'call_vs_limp', 'raise_vs_limp',
    'check_vs_bb_limp', 'raise_vs_bb_limp', 'check_vs_sb_complete', 'raise_vs_sb_complete',
  ]);
});

test('the Faced Next keys, unchanged and in display order (hand-start situations last)', () => {
  assert.deepEqual(typeKeys('FacedAction'), [
    'all_fold', 'villain_bet', 'villain_raise', 'villain_squeeze', 'villains_check',
    'one_call', 'two_calls', 'three_calls', 'four_plus_calls',
    'villain_3bet', 'villain_open_4bet', 'villain_limp_call', 'villain_limp_raise', 'villain_open_call',
    'unopened', 'one_limp', 'two_plus_limps', 'posted_blind', 'open_raise', 'open_raise_3bet',
    'raise_and_call', 'raise_and_calls', 'open_raise_allin', 'limp_and_raise', 'open_complete',
  ]);
});
