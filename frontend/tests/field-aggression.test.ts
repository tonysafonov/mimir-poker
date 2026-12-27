/**
 * Tests for How they fight back, pure (lib/opponents/aggression.ts). Spec: docs/specs/FIELD.md §8
 * (raises by size, answers to a first raise with the opener matrix, blinds against a steal, answers
 * to a re-raise), §8.5 (position order, the count under RAISE_MIN_ANSWERS, empty tables), §12 (the
 * B side), §16.1.
 * Run: cd frontend && npx tsx --test tests/field-aggression.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wilsonBand } from '../src/lib/modern/compare.ts';
import {
  POS_ORDER, RAISE_MIN_ANSWERS, RAISE_ROW_LABELS, STEAL_COLUMNS, aggressionEmpty, cellLegend, compareFreq, freqLine, freqView,
  hasAnswers, hasOpenerRows, raiseRows, raisesHeading, reraiseRows, stealCell, stealRowLabel, vsOpenLines, vsStealRows,
} from '../src/lib/opponents/aggression.ts';
import {
  POST_SIZE_BUCKETS, PRE_SIZE_BUCKETS, RAISE_ROWS,
  type AggressionResponse, type Frequency, type RaiseRow, type RaiseRowKey, type ReraiseAnswerRow, type SidePair,
  type VsOpenRow, type VsStealCell, type VsStealRow,
} from '../src/lib/opponents/types.ts';
import type { Pos } from '../src/lib/reports/types';

const freq = (hits: number, opps: number): Frequency => {
  const p = opps > 0 ? (hits / opps) * 100 : null;
  return { hits, opps, pct: p, ci: p === null ? null : wilsonBand(p, opps) };
};
const pair = (field: Frequency | null, vsMe: Frequency | null = null): SidePair => ({ field, vs_me: vsMe });
const NONE = pair(null, null);
const SOME = pair(freq(10, 40), freq(3, 12));

const raiseRow = (key: RaiseRowKey, answered: boolean): RaiseRow => ({
  key,
  street: key.includes('flop') ? 'flop' : key.includes('turn') ? 'turn' : 'river',
  cells: POST_SIZE_BUCKETS.map((bucket) => ({ bucket, ...(answered && bucket === 'bet_50_70' ? SOME : NONE) })),
  total: answered ? SOME : NONE,
});

const openRow = (pos: Pos, opener: Pos | 'any', answered = true): VsOpenRow => ({
  pos, opener, three_bet: answered ? SOME : NONE, squeeze: NONE, call: NONE, fold: answered ? SOME : NONE,
});

const stealCellOf = (bucket: VsStealCell['bucket'], answered: boolean): VsStealCell => ({
  bucket, fold: answered ? SOME : NONE, call: NONE, three_bet: NONE,
});
const stealRow = (defender: 'SB' | 'BB', stealer: 'CO' | 'BTN' | 'SB', answered = true): VsStealRow => ({
  defender, stealer,
  cells: PRE_SIZE_BUCKETS.map((b) => stealCellOf(b, answered && b === 'pre_open_2_25bb')),
  total: stealCellOf('all', answered),
});

const reraiseRow = (pos: Pos, answered = true): ReraiseAnswerRow => ({ pos, fold: answered ? SOME : NONE, call: NONE, raise: NONE });

const response = (over: Partial<AggressionResponse> = {}): AggressionResponse => ({
  session_type: 'cash', cohort: 'all', hands: 1000,
  raises: RAISE_ROWS.map((k) => raiseRow(k, false)),
  vs_open: [], vs_steal: [], vs_3bet: [], vs_4bet: [], unstored: 0,
  ...over,
});

test('RAISE_MIN_ANSWERS and the position order (§8.5, §16.1)', () => {
  assert.equal(RAISE_MIN_ANSWERS, 30);
  assert.deepEqual(POS_ORDER, ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB', 'SBHU', 'BBHU']);
  for (const k of RAISE_ROWS) assert.ok(RAISE_ROW_LABELS[k], k);
});

test('freqView: no answers, the count under 30, the share with interval and sample from 30', () => {
  assert.equal(freqView(null).state, 'none');
  assert.equal(freqView(freq(0, 0)).text, '--');
  const few = freqView(freq(5, 29));
  assert.equal(few.state, 'count');
  assert.equal(few.text, '29 answers');
  assert.equal(freqView(freq(1, 1)).text, '1 answer');
  const enough = freqView(freq(12, 30));
  assert.equal(enough.state, 'value');
  assert.equal(enough.text, '40%');
  assert.equal(enough.sample, '30');
  assert.match(freqLine(enough), /^40% \[\d+–\d+\] · 30$/);
  assert.equal(freqLine(freqView({ hits: 34, opps: 340, pct: 10, ci: [7.4, 13.4] })), '10% [7–13] · 340');
});

test('hasAnswers: either side counts', () => {
  assert.equal(hasAnswers([NONE, null, undefined]), false);
  assert.equal(hasAnswers([pair(null, freq(1, 2))]), true);
});

test('raiseRows: RAISE_ROWS order, rows without answers on both sides left out', () => {
  const rows = [raiseRow('vs_river_lead', true), raiseRow('vs_turn_probe', false), raiseRow('vs_flop_cbet_check_raise', true)];
  assert.deepEqual(raiseRows(rows).map((r) => r.key), ['vs_flop_cbet_check_raise', 'vs_river_lead']);
});

test('vsOpenLines: positions in order, opener rows only for the blinds and only By opener', () => {
  const rows = [
    openRow('BB', 'BTN'), openRow('BB', 'any'), openRow('BB', 'CO'),
    openRow('SBHU', 'any'), openRow('CO', 'any'), openRow('CO', 'MP'),
    openRow('SB', 'any'), openRow('SB', 'EP', false), openRow('EP', 'any', false),
  ];
  assert.deepEqual(vsOpenLines(rows, false).map((l) => l.key), ['CO-any', 'SB-any', 'BB-any', 'SBHU-any']);
  const matrix = vsOpenLines(rows, true);
  assert.deepEqual(matrix.map((l) => l.key), ['CO-any', 'SB-any', 'BB-any', 'BB-CO', 'BB-BTN', 'SBHU-any']);
  const nested = matrix.find((l) => l.key === 'BB-BTN');
  assert.equal(nested?.nested, true);
  assert.equal(nested?.label, 'vs BTN');
  assert.equal(matrix[0].label, 'CO');
  assert.equal(hasOpenerRows(rows), true);
  assert.equal(hasOpenerRows([openRow('CO', 'MP'), openRow('BB', 'BTN', false)]), false);
});

test('vsStealRows: SB then BB, stealer CO, BTN, SB; pairs without answers left out', () => {
  const rows = [stealRow('BB', 'SB'), stealRow('BB', 'CO'), stealRow('SB', 'BTN'), stealRow('SB', 'CO'), stealRow('BB', 'BTN', false)];
  assert.deepEqual(vsStealRows(rows).map(stealRowLabel), ['SB vs CO', 'SB vs BTN', 'BB vs CO', 'BB vs SB']);
  assert.deepEqual(STEAL_COLUMNS, [...PRE_SIZE_BUCKETS, 'all']);
  const r = stealRow('BB', 'BTN');
  assert.equal(stealCell(r, 'all'), r.total);
  assert.equal(stealCell(r, 'pre_open_2_25bb')?.bucket, 'pre_open_2_25bb');
  assert.equal(stealCell(undefined, 'all'), undefined);
});

test('reraiseRows: positions in order, heads-up blinds last, empty rows left out', () => {
  const rows = [reraiseRow('BBHU'), reraiseRow('BTN'), reraiseRow('EP'), reraiseRow('SB', false), reraiseRow('SBHU')];
  assert.deepEqual(reraiseRows(rows).map((r) => r.pos), ['EP', 'BTN', 'SBHU', 'BBHU']);
});

test('compareFreq: the B side marked only with enough answers on both sides and intervals apart', () => {
  const names = { a: '$0.05/$0.10', b: '$0.10/$0.25' };
  const far = compareFreq(freq(40, 400), freq(120, 400), names);
  assert.equal(far.apart, true);
  assert.equal(far.direction, 'above');
  assert.ok(far.text.startsWith('B 30% ['));
  assert.ok(far.hint.startsWith('$0.05/$0.10: 10%'));
  assert.equal(compareFreq(freq(40, 400), freq(40, 99), names).apart, false);
  assert.equal(compareFreq(freq(40, 400), freq(44, 400), names).apart, false);
  assert.equal(compareFreq(freq(40, 400), null, names).text, 'B --');
});

test('aggressionEmpty: every table without rows', () => {
  assert.equal(aggressionEmpty(response()), true);
  assert.equal(aggressionEmpty(response({ vs_4bet: [reraiseRow('CO')] })), false);
  assert.equal(aggressionEmpty(response({ vs_open: [openRow('BB', 'BTN')] })), true, "an opener row alone has no 'any' row to show");
  assert.equal(aggressionEmpty(response({ raises: [raiseRow('vs_turn_barrel', true)] })), false);
});

test('words take the target name (§2.8)', () => {
  assert.equal(raisesHeading(null), 'Raises by your bet size');
  assert.equal(raisesHeading('Ivan'), "Raises by Ivan's bet size");
  assert.equal(cellLegend(null), 'Each cell: Against everyone · Against you');
  assert.equal(cellLegend('Ivan'), 'Each cell: Against everyone · Against Ivan');
});
