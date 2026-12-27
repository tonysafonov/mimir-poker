/**
 * The Ranges decision grid (docs/specs/MODERN-UI.md "Ranges", lib/ranges/decisions.ts): which
 * requests a filter needs, and how the per-decision preflop-range answers merge into shares. The
 * totals below are the endpoints' on the 225k-hand workspace (Unopened · Button: 17,962 hands, Raise
 * 1st In 9,943, Limp 16, the Spots tree's fold 8,003; Open Raise · Big Blind: fold 12,635, call 5,824,
 * raise 1,782 of 20,241), so the tests check plumbing and arithmetic only.
 * Run: cd frontend && npx tsx --test tests/range-decisions.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SplitRow, Step } from '../src/lib/reports/types';
import {
  OPEN_RAISE_STEP,
  RANGE_CELL_MIN_HANDS,
  UNOPENED_ROWS,
  UNOPENED_STEP,
  cellFill,
  cellProfitPerHand,
  cellShareText,
  cellText,
  countText,
  hasProfit,
  lastSpotStep,
  mergeDecisions,
  needsNextActions,
  partsText,
  playedCells,
  profitFill,
  rangePlan,
  shareText,
  stepBack,
  sumCells,
  type RangeCounts,
} from '../src/lib/ranges/decisions';

const BTN: Step = { k: 'pos', v: ['BTN'], label: 'Button' };
const BB: Step = { k: 'pos', v: ['BB'], label: 'Big Blind' };
const DATE: Step = { k: 'date', from: '2026-01-01' };

function next(street: 'preflop' | 'flop', a: string, caption: string, hands: number, opps: number): SplitRow {
  return {
    key: `${street}:${a}`,
    caption,
    filter: { k: 'next', street, a, label: caption } as Step,
    values: { hands, opps, stat_value: (100 * hands) / opps },
  };
}

/** Open Raise · Big Blind: one group, the plain preflop keys. */
const BB_VS_OPEN: SplitRow[] = [
  next('preflop', 'fold', 'Fold, Preflop', 12635, 20241),
  next('preflop', 'call', 'Call, Preflop', 5824, 20241),
  next('preflop', 'raise', 'Raise, Preflop', 1782, 20241),
];

function counts(cells: Record<string, [number, number?]>): RangeCounts {
  const list = Object.entries(cells).map(([cls, [hands, ap = 0]]) => ({ cls, hands, ap_bb: ap }));
  return { total: list.reduce((s, c) => s + c.hands, 0), cells: list };
}

test('lastSpotStep: the step that sets the hit point; plain steps after it do not', () => {
  assert.equal(lastSpotStep([BTN, DATE]), null);
  assert.deepEqual(lastSpotStep([UNOPENED_STEP, BTN, DATE]), UNOPENED_STEP);
});

test('rangePlan: no spot step counts hands', () => {
  assert.deepEqual(rangePlan([], 'plain', undefined), { kind: 'none' });
  assert.deepEqual(rangePlan([BTN, DATE], undefined, undefined), { kind: 'none' });
});

test('rangePlan: Unopened reads Raise 1st In and Limp after it, the fold is what is left', () => {
  const plan = rangePlan([UNOPENED_STEP, BTN], undefined, undefined);
  assert.ok(plan && plan.kind === 'decision');
  assert.equal(plan.street, 'preflop');
  assert.deepEqual(plan.actions.map((a) => [a.verb, a.step && a.step.k === 'row' ? a.step.key : null]), [
    ['raise', UNOPENED_ROWS.raise],
    ['call', UNOPENED_ROWS.call],
    ['fold', null],
  ]);
  // no request of the spot or of Next Actions is needed for it
  assert.equal(needsNextActions([UNOPENED_STEP, BTN], 'plain'), false);
});

test('rangePlan: Posted Blind has no step that splits it', () => {
  assert.deepEqual(rangePlan([{ k: 'faced', street: 'preflop', a: 'posted_blind' }], 'plain', undefined), { kind: 'unsplit' });
});

test('rangePlan: after an opponent action, the first Next Actions group is the decision, most aggressive first', () => {
  const steps = [OPEN_RAISE_STEP, BB];
  assert.equal(needsNextActions(steps, 'villain'), true);
  assert.equal(rangePlan(steps, 'villain', undefined), null, 'waits for the rows');
  assert.equal(rangePlan(steps, undefined, undefined), null, 'waits for the spot');
  const plan = rangePlan(steps, 'villain', BB_VS_OPEN);
  assert.ok(plan && plan.kind === 'decision');
  assert.deepEqual(plan.actions.map((a) => a.verb), ['raise', 'call', 'fold']);
  assert.deepEqual(plan.actions.map((a) => a.step && a.step.k === 'next' && a.step.a), ['raise', 'call', 'fold']);
});

test('rangePlan: a later street group is used when it is the first one; rows nobody took are left out', () => {
  const rows = [
    next('flop', 'fold_vs_raise', 'Fold vs. Raise, Flop', 30, 50),
    next('flop', 'call_vs_raise', 'Call vs. Raise, Flop', 20, 50),
    next('flop', 'raise_vs_raise', 'Raise vs. Raise, Flop', 0, 50),
  ];
  const plan = rangePlan([{ k: 'row', key: 'P01' }, { k: 'faced', street: 'flop', a: 'villain_raise' }], 'villain', rows);
  assert.ok(plan && plan.kind === 'decision');
  assert.equal(plan.street, 'flop');
  assert.deepEqual(plan.actions.map((a) => a.verb), ['call', 'fold']);
  assert.deepEqual(rangePlan([OPEN_RAISE_STEP], 'villain', []), { kind: 'unsplit' });
});

test('rangePlan: a filter ending on his action offers the step back', () => {
  const call: Step = { k: 'next', street: 'preflop', a: 'call', label: 'Call, Preflop' };
  const plan = rangePlan([OPEN_RAISE_STEP, BB, call, DATE], 'hero_call', undefined);
  assert.ok(plan && plan.kind === 'own_action');
  assert.deepEqual(plan.action, call);
  assert.deepEqual(plan.back, [OPEN_RAISE_STEP, BB, DATE]);
});

test('stepBack: a first-in quick filter alone goes back to Unopened, in its place', () => {
  assert.deepEqual(stepBack([BTN, { k: 'row', key: 'P01' }, DATE]), [BTN, UNOPENED_STEP, DATE]);
  assert.deepEqual(stepBack([UNOPENED_STEP, BTN, { k: 'row', key: 'P02' }]), [UNOPENED_STEP, BTN]);
  assert.deepEqual(stepBack([{ k: 'row', key: 'P07' }]), []);
  assert.deepEqual(stepBack([BTN]), [BTN]);
});

test('rangePlan: other spot kinds count hands', () => {
  assert.deepEqual(rangePlan([{ k: 'hv', street: 'flop', cats: ['three_kind'] }, { k: 'row', key: 'F01' }], 'hand_value', undefined), { kind: 'none' });
});

test('mergeDecisions: explicit decisions, shares of the hand, totals of the spot', () => {
  const base = counts({ AA: [100, 50], '72o': [40], KK: [0] });
  const grid = mergeDecisions(base, [
    { verb: 'fold', data: counts({ AA: [0], '72o': [38] }) },
    { verb: 'raise', data: counts({ AA: [97, 48], '72o': [1, -2] }) },
    { verb: 'call', data: counts({ AA: [3, 2], '72o': [0] }) },
  ]);
  const aa = grid.cells.get('AA');
  assert.ok(aa);
  assert.deepEqual(aa.parts.map((p) => [p.verb, p.hands, p.share]), [['raise', 97, 97], ['call', 3, 3], ['fold', 0, 0]]);
  assert.equal(aa.rest, 0);
  assert.equal(aa.ap_bb, 50);
  const junk = grid.cells.get('72o');
  assert.ok(junk);
  assert.equal(junk.rest, 1, 'one hand took no decision of the group');
  assert.equal(junk.thin, false);
  assert.equal(grid.cells.get('KK')?.parts[0].share, null);
  assert.equal(grid.cells.size, 169);
  assert.deepEqual(grid.totals.map((p) => [p.verb, p.hands]), [['raise', 98], ['call', 3], ['fold', 38]]);
  assert.equal(grid.totals[0].share, (100 * 98) / 140);
  assert.equal(grid.rest, 1);
});

test('mergeDecisions: the decision without a step takes what is left, with no money', () => {
  const base = counts({ AKo: [205], T5o: [12] });
  const grid = mergeDecisions(base, [
    { verb: 'raise', data: counts({ AKo: [200, 400], T5o: [1, -1] }) },
    { verb: 'call', data: counts({ AKo: [0] }) },
    { verb: 'fold', data: null },
  ]);
  const ako = grid.cells.get('AKo');
  assert.ok(ako);
  assert.deepEqual(ako.parts.map((p) => [p.verb, p.hands]), [['raise', 200], ['call', 0], ['fold', 5]]);
  assert.equal(ako.rest, 0);
  assert.equal(ako.parts[2].ap_bb, 0);
  assert.equal(grid.cells.get('T5o')?.thin, true, `under ${RANGE_CELL_MIN_HANDS} hands`);
  assert.equal(grid.totals[2].hands, 5 + 11 + 0);
});

test('mergeDecisions: a decision count above the hand never makes a negative fold', () => {
  const grid = mergeDecisions(counts({ AA: [10] }), [
    { verb: 'raise', data: counts({ AA: [11] }) },
    { verb: 'fold', data: null },
  ]);
  assert.equal(grid.cells.get('AA')?.parts[1].hands, 0);
});

test('sumCells and playedCells: a selection, and what a target reads', () => {
  const grid = mergeDecisions(counts({ AA: [100], KK: [85] }), [
    { verb: 'raise', data: counts({ AA: [98], KK: [80] }) },
    { verb: 'call', data: counts({ AA: [2], KK: [0] }) },
    { verb: 'fold', data: null },
  ]);
  const sel = sumCells(['AA', 'KK'].map((c) => grid.cells.get(c)!));
  assert.equal(sel.hands, 185);
  assert.deepEqual(sel.parts.map((p) => [p.verb, p.hands]), [['raise', 178], ['call', 2], ['fold', 5]]);
  assert.equal(sel.parts[0].share, (100 * 178) / 185);
  assert.deepEqual(sumCells([]), { hands: 0, parts: [], rest: 0 });
  const played = new Map(playedCells(grid).map((c) => [c.cls, c.hands]));
  assert.equal(played.get('AA'), 100);
  assert.equal(played.get('KK'), 80);
  assert.equal(played.get('72o'), 0);
});

test('text: whole percents, "<1%", the line under the grid', () => {
  assert.equal(shareText(null), '--');
  assert.equal(shareText(0), '0%');
  assert.equal(shareText(0.3), '<1%');
  assert.equal(shareText(97.6), '98%');
  const grid = mergeDecisions(counts({ AKs: [41], '32o': [0] }), [
    { verb: 'raise', data: counts({ AKs: [40] }) },
    { verb: 'call', data: counts({ AKs: [1] }) },
    { verb: 'fold', data: null },
  ]);
  const aks = grid.cells.get('AKs')!;
  assert.equal(cellText(aks), 'AKs: raise 98% · call 2% · 41 hands');
  assert.equal(partsText(aks.parts, 1), 'raise 97.6% · call 2.4%');
  assert.equal(cellText(grid.cells.get('32o')!), '32o: no hands');
  assert.equal(countText('AKo', 1205), 'AKo: 1,205 hands');
  assert.equal(cellShareText(aks, 'raise'), '98%');
  assert.equal(cellShareText(aks, 'all'), null);
});

test('cellFill: bands side by side most aggressive first, the rest empty; one decision fills from the bottom', () => {
  const grid = mergeDecisions(counts({ AA: [100], '72o': [4] }), [
    { verb: 'raise', data: counts({ AA: [75], '72o': [1] }) },
    { verb: 'fold', data: counts({ AA: [20], '72o': [3] }) },
  ]);
  const aa = grid.cells.get('AA')!;
  const all = cellFill(aa, 'all');
  assert.ok(all);
  assert.match(all, /^linear-gradient\(to right, /);
  assert.ok(all.indexOf('--act-raise') < all.indexOf('--act-fold'));
  assert.match(all, /transparent 95%, transparent 100%\)$/);
  assert.match(cellFill(aa, 'raise') ?? '', /^linear-gradient\(to top, .*--act-raise\) 55%.* 75%, transparent 75%\)$/);
  assert.equal(cellFill(aa, 'call'), null);
  // a thin hand is drawn faded
  assert.match(cellFill(grid.cells.get('72o')!, 'all') ?? '', /22%/);
  assert.equal(cellFill(grid.cells.get('KK')!, 'all'), null);
});

test('money: per hand of all decisions or of one, never coloured on a thin sample', () => {
  const grid = mergeDecisions(counts({ AA: [100], '72o': [5] }), [
    { verb: 'raise', data: counts({ AA: [80, 160], '72o': [1, -3] }) },
    { verb: 'fold', data: null },
  ]);
  const aa = grid.cells.get('AA')!;
  assert.deepEqual(cellProfitPerHand(aa, 'all'), { value: 1.6, hands: 100 });
  assert.deepEqual(cellProfitPerHand(aa, 'raise'), { value: 2, hands: 80 });
  assert.deepEqual(cellProfitPerHand(aa, 'fold'), { value: 0, hands: 20 });
  assert.equal(cellProfitPerHand(grid.cells.get('KK')!, 'all'), null);
  assert.equal(hasProfit(grid.cells.values()), true);
  assert.equal(hasProfit([{ ap_bb: 0 }]), false);
  assert.match(profitFill(1.6, 100) ?? '', /--money-pos/);
  assert.match(profitFill(-0.2, 100) ?? '', /--money-neg/);
  assert.equal(profitFill(-3, 5), null);
  assert.equal(profitFill(0, 100), null);
  assert.equal(profitFill(0.004, 100), null, 'prints as 0.00');
  assert.equal(profitFill(null, 0), null);
});
