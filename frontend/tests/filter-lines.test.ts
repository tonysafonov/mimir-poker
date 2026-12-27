/**
 * The spot map's line steps in the global filter (docs/specs/MODERN-UI.md "Spots" › "Where the page
 * stands", "The `sline` invariant"): one street each, after the anchor (`pot`, or a hand-start
 * `faced`), in street order without a gap; their pill text, the stored-step check, and a saved spot,
 * a spot file and a link keeping them. Our own rules, not checked against Hand2Note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMPTY_FILTER, applySpot, filterLines, lineAnchor, parseFilter, pillLabel, pushStep, pushSteps, removeStep, removeStepPart, serializeFilter,
  settleLines, truncateTo, withSteps, type ModernFilter,
} from '../src/lib/modern/filter';
import { isStep } from '../src/lib/reports/step-guard';
import { stepChips, stepLabel, withoutChipPart } from '../src/lib/reports/steps';
import type { Step } from '../src/lib/reports/types';
import { readSpotText, sharePayload, spotFileText, situationSteps } from '../src/lib/spots/saved';
import type { SavedSpot } from '../src/lib/spots/types';

const date: Step = { k: 'date', from: '2026-10-01' };
const pot: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] };
const btn: Step = { k: 'pos', v: ['BTN'] };
const unopened: Step = { k: 'faced', street: 'preflop', a: 'unopened' };
const sline = (street: 'preflop' | 'flop' | 'turn' | 'river', ...v: string[]): Step => ({ k: 'sline', street, v });
const flopB = sline('flop', 'Bc');
const flopX = sline('flop', 'XbC');
const turnX = sline('turn', 'Xx');
const turnB = sline('turn', 'Bf');
const riverX = sline('river', 'XbF');
const f = (...steps: Step[]): ModernFilter => ({ player: null, steps });

// ── the invariant ─────────────────────────────────────────────────────────────────────────────

test('anchor: a pot step anchors flop, turn and river; a hand-start faced the preflop line only, and wins', () => {
  assert.deepEqual(lineAnchor([date, pot, btn]), { index: 1, streets: ['flop', 'turn', 'river'] });
  assert.deepEqual(lineAnchor([unopened, btn]), { index: 0, streets: ['preflop'] });
  assert.deepEqual(lineAnchor([pot, unopened]), { index: 1, streets: ['preflop'] });
  assert.equal(lineAnchor([date, btn]), null);
  // a faced step that isn't a hand start anchors nothing
  assert.equal(lineAnchor([{ k: 'faced', street: 'flop', a: 'all_fold' }]), null);
});

test('settle: lines in street order without a gap stay, the filter as it was', () => {
  const steps = [date, pot, btn, flopX, turnX, riverX];
  assert.equal(settleLines(steps), steps);
  const start = [unopened, btn, sline('preflop', 'C')];
  assert.equal(settleLines(start), start);
});

test('settle: no anchor, no line; a line before the anchor, of the other view, or after a gap goes', () => {
  assert.deepEqual(settleLines([date, flopX]), [date]);
  assert.deepEqual(settleLines([flopX, pot]), [pot]);
  assert.deepEqual(settleLines([pot, sline('preflop', 'R')]), [pot]);
  assert.deepEqual(settleLines([unopened, flopX]), [unopened]);
  // a gap: the turn is missing, so the river goes; no flop, so every later street goes
  assert.deepEqual(settleLines([pot, flopX, riverX]), [pot, flopX]);
  assert.deepEqual(settleLines([pot, turnX, riverX]), [pot]);
  // two lines of one street: the first holds
  assert.deepEqual(settleLines([pot, flopX, flopB]), [pot, flopX]);
});

test('push: a street\'s line replaces that street\'s in place and the later streets go', () => {
  const x = f(date, pot, btn, flopX, turnX, riverX);
  assert.deepEqual(pushStep(x, flopB).steps, [date, pot, btn, flopB]);
  assert.deepEqual(pushStep(x, turnB).steps, [date, pot, btn, flopX, turnB]);
  assert.deepEqual(pushStep(x, sline('river', 'XbC')).steps, [date, pot, btn, flopX, turnX, sline('river', 'XbC')]);
});

test('push: a new street goes after the street before it; one with no line before it goes', () => {
  const later: Step = { k: 'hv', street: 'flop', cats: ['three_kind'] };
  assert.deepEqual(pushStep(f(pot, flopX, later), turnX).steps, [pot, flopX, turnX, later]);
  assert.deepEqual(pushStep(f(pot), flopX).steps, [pot, flopX]);
  assert.deepEqual(pushStep(f(pot), turnX).steps, [pot]);
  assert.deepEqual(pushStep(f(btn), flopX).steps, [btn]);
  assert.deepEqual(pushStep(f(unopened, btn), sline('preflop', 'R')).steps, [unopened, btn, sline('preflop', 'R')]);
  assert.deepEqual(pushStep(f(unopened, btn), flopX).steps, [unopened, btn]);
});

test('push: a map row\'s steps (the leaf\'s, then one line per street) land as the row says', () => {
  const row = [pot, btn, flopX, turnB];
  assert.deepEqual(pushSteps(f(date), row).steps, [date, pot, btn, flopX, turnB]);
  // standing on another flop line: the row's flop replaces it, its turn follows
  assert.deepEqual(pushSteps(f(date, pot, btn, flopB, sline('turn', 'Xx')), row).steps, [date, pot, btn, flopX, turnB]);
});

test('push: a hand-start faced over a pot takes the postflop lines, which it doesn\'t show', () => {
  assert.deepEqual(pushStep(f(pot, flopX), unopened).steps, [pot, unopened]);
});

test('remove: a street\'s line takes the later streets\' with it; other steps stay', () => {
  const x = f(date, pot, btn, flopX, turnX, riverX);
  assert.deepEqual(removeStep(x, 3).steps, [date, pot, btn]);
  assert.deepEqual(removeStep(x, 4).steps, [date, pot, btn, flopX]);
  assert.deepEqual(removeStep(x, 5).steps, [date, pot, btn, flopX, turnX]);
  assert.deepEqual(removeStep(x, 2).steps, [date, pot, flopX, turnX, riverX]);
  // the × of its one pill does the same
  assert.deepEqual(removeStepPart(x, 4, null).steps, [date, pot, btn, flopX]);
});

test('remove: the anchor takes every line, so the map is never filtered by one it doesn\'t show', () => {
  assert.deepEqual(removeStep(f(date, pot, btn, flopX, turnX), 1).steps, [date, btn]);
  assert.deepEqual(removeStep(f(unopened, btn, sline('preflop', 'C')), 0).steps, [btn]);
});

test('truncate, the filter dialog, a spot and a link keep the invariant too', () => {
  assert.deepEqual(truncateTo(f(pot, flopX, turnX), 1).steps, [pot, flopX]);
  assert.deepEqual(truncateTo(f(flopX, pot), 0).steps, []);
  assert.deepEqual(withSteps(f(), [date, flopX]).steps, [date]);
  assert.deepEqual(applySpot(f(date), { steps: [pot, flopX, riverX] }).steps, [date, pot, flopX]);
  assert.deepEqual(parseFilter(JSON.stringify({ player: null, steps: [date, turnX] })).steps, [date]);
  const kept = f(date, pot, btn, flopX, turnX);
  assert.deepEqual(parseFilter(serializeFilter(kept)), kept);
});

test('lines in street order', () => {
  assert.deepEqual(filterLines([turnX, pot, riverX, flopX]), [flopX, turnX, riverX]);
  assert.deepEqual(filterLines([pot]), []);
});

// ── pills ─────────────────────────────────────────────────────────────────────────────────────

test('pill: the street and your actions in words, never the backend\'s label', () => {
  assert.equal(stepLabel(sline('flop', 'XbC')), 'Flop: check-call');
  assert.equal(stepLabel({ ...flopX, label: 'X·b·C' }), 'Flop: check-call');
  assert.equal(stepLabel(sline('turn', 'xX')), 'Turn: check behind');
  assert.equal(stepLabel(sline('flop', 'xB*')), 'Flop: bet after a check');
  // their answer at the end names lines your actions alone don't tell apart
  assert.equal(stepLabel(sline('flop', 'xBc')), 'Flop: bet after a check, they call');
  assert.equal(stepLabel(sline('flop', 'xBf')), 'Flop: bet after a check, they fold');
  assert.equal(stepLabel(sline('flop', 'Xx')), 'Flop: check, they check behind');
  assert.equal(stepLabel(sline('river', 'mXbC')), 'River: check-call vs 2+');
  assert.equal(stepLabel(sline('flop', 'A')), 'Flop: all in');
  assert.equal(stepLabel(sline('preflop', 'none')), 'Preflop: walk');
  assert.equal(stepLabel(sline('flop', 'XbF', 'XbRf', 'mXbC')), 'Flop: other lines (3)');
  assert.equal(pillLabel(flopX), 'Flop: check-call');
});

test('pill: a line is one chip, removed whole', () => {
  assert.deepEqual(stepChips(flopX), [{ label: 'Flop: check-call', part: null }]);
  assert.equal(withoutChipPart(flopX, null), null);
});

// ── stored steps ──────────────────────────────────────────────────────────────────────────────

test('stored step: a street and display keys, a prefix, A or none', () => {
  const good: unknown[] = [
    sline('flop', 'XbC'), sline('turn', 'xB*'), sline('river', 'mXbRc'), sline('flop', 'A'), sline('preflop', 'none'),
    sline('flop', 'XbF', 'XbRf'), { ...sline('flop', 'B'), label: 'Flop: bet' }, sline('flop', 'X'.repeat(48)),
  ];
  for (const step of good) assert.ok(isStep(step), JSON.stringify(step));
  const bad: unknown[] = [
    { k: 'sline', street: 'flop', v: [] }, { k: 'sline', street: 'flop' }, { k: 'sline', street: 'showdown', v: ['X'] },
    { k: 'sline', v: ['X'] }, sline('flop', 'XbQ'), sline('flop', 'more'), sline('flop', 'other'), sline('flop', ''),
    sline('flop', 'X·b·C'), sline('flop', 'Mxb'), sline('flop', '*'), sline('flop', 'X'.repeat(49)), sline('flop', 'X/b'),
    { k: 'sline', street: 'flop', v: [1] }, { ...sline('flop', 'B'), label: 3 },
    // what the backend's display_regex refuses with a 422
    sline('preflop', 'mR'), sline('preflop', 'A'), sline('flop', 'none'), sline('flop', 'XbFx'), sline('flop', 'Fx*'),
    sline('flop', 'Xbc'), sline('preflop', 'xR'), sline('flop', 'Xc'), sline('flop', 'x'), sline('flop', 'mXbCb'),
    sline('flop', 'XbC', 'none'),
  ];
  for (const step of bad) assert.ok(!isStep(step), JSON.stringify(step));
  // and what it reads
  for (const step of [sline('flop', 'Xx'), sline('flop', 'xBf'), sline('flop', 'x*'), sline('flop', 'XbF*'), sline('preflop', 'RrF')]) {
    assert.ok(isStep(step), JSON.stringify(step));
  }
});

test('a saved spot and a spot file keep the lines as they are', () => {
  const filter: ModernFilter = { ...EMPTY_FILTER, steps: [date, pot, btn, flopX, turnB] };
  const steps = situationSteps(filter);
  assert.deepEqual(steps, [pot, btn, flopX, turnB]);
  const saved: SavedSpot = {
    id: 1, name: 'SRP BTN flop check-call', steps, session_type: 'cash', note: null, created_at: '2026-11-01T10:00:00', work: null, hand_ids: [],
  };
  const read = readSpotText(spotFileText(sharePayload('', [saved])!));
  assert.ok(read.ok);
  assert.deepEqual(read.entries[0].steps, steps);
  assert.equal(read.left_out, 0);
  // opened again on the bar, it stands where it was saved
  assert.deepEqual(applySpot(f(date), read.entries[0]).steps, [date, pot, btn, flopX, turnB]);
});

test('a spot file with a line this version can\'t read is refused with the reason', () => {
  const steps = [pot, { k: 'sline', street: 'flop', v: ['X-b'] }];
  const read = readSpotText(JSON.stringify({ version: 1, kind: 'mimir-spot', name: 'X', session_type: 'cash', steps }));
  assert.ok(read.ok);
  assert.deepEqual(read.entries, []);
  assert.deepEqual(read.skipped, [{ name: 'X', reason: "It has a step this version can't read." }]);
});
