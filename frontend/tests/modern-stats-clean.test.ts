/**
 * Tests for the Stats tab's clean view helpers, its Explore steps and the Without all-ins words.
 * Run: cd frontend && npx tsx --test tests/modern-stats-clean.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noAllinNote } from '../src/components/general/no-allin';
import type { NoAllinStat } from '../src/lib/api-general';
import { CLEAN_STACK_CHOICES, EMPTY_FILTER, cleanPills, matrixChain, matrixIgnored, matrixNarrowed, setCleanField, type ModernFilter } from '../src/lib/modern/filter';
import { presetOf } from '../src/lib/reports/steps';
import type { Step } from '../src/lib/reports/types';

// Dynamic: only the screen registry imports modern views statically (eslint.config.js)
import {
  CLEAN_WINDOW_DAYS, WINDOW_ALL, WINDOW_LAST_DAYS, WINDOW_OTHER, checkpointWindow, matrixFiltered, narrowingLabels, stackChoices, windowStep, windowValue,
  withoutMatrixSteps,
} from '../src/lib/modern/clean.ts';
import { exploreSteps } from '../src/lib/modern/explore.ts';

const f = (...steps: Step[]): ModernFilter => ({ ...EMPTY_FILTER, steps });
const NOW = new Date(2026, 10, 5, 12, 0, 0);
const before = { id: 1, name: 'Before new sizing', checkpoint_at: '2026-09-01T10:30:00.000' };
const after = { id: 2, name: 'New sizing', checkpoint_at: '2026-10-15T00:00:00' };
const points = [after, before];
const date: Step = { k: 'date', from: '2026-10-01', to: '2026-10-28' };
const btn: Step = { k: 'pos', v: ['BTN'], label: 'BTN' };
const rfi: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };

test('date windows: the last days stay a relative preset, a checkpoint is an open exact start', () => {
  const last = windowStep(WINDOW_LAST_DAYS, points, NOW);
  assert.ok(last && last.k === 'date');
  assert.equal(CLEAN_WINDOW_DAYS, 30);
  assert.equal(presetOf(last), `last:30:days`);
  assert.ok(last.from);
  assert.deepEqual(windowStep(checkpointWindow(before), points), { k: 'date', from: '2026-09-01T10:30:00', label: 'Since Before new sizing' });
  assert.equal(windowStep(WINDOW_ALL, points), null);
  assert.equal(windowStep('checkpoint:99', points), null);
});

test('windowValue: every state of the date step', () => {
  assert.equal(windowValue(undefined, points), WINDOW_ALL);
  const last = windowStep(WINDOW_LAST_DAYS, points, NOW);
  assert.ok(last?.k === 'date');
  assert.equal(windowValue(last, points), WINDOW_LAST_DAYS);
  assert.equal(windowValue({ k: 'date', from: '2026-10-15T00:00:00' }, points), checkpointWindow(after));
  assert.equal(windowValue({ k: 'date', from: '2026-10-15T00:00:00', to: '2026-10-20' }, points), WINDOW_OTHER);
  assert.equal(windowValue({ k: 'date', from: '2026-10-15T00:00:00' }, []), WINDOW_OTHER);
  assert.equal(windowValue({ k: 'date', last_session: true }, points), WINDOW_OTHER);
});

test('stackChoices: the offered caps, and a linked cap outside them stays listed in order', () => {
  assert.deepEqual(stackChoices(undefined), [...CLEAN_STACK_CHOICES]);
  assert.deepEqual(stackChoices(60), [...CLEAN_STACK_CHOICES]);
  assert.deepEqual(stackChoices(80), [50, 60, 80, 100]);
});

test('clean view fields reach the matrix and are never ignored, per format', () => {
  const cash = setCleanField(setCleanField(f(), 'vs', 'regs'), 'no_hu', true);
  assert.deepEqual(matrixChain(cash, NOW, 'cash').map((s) => s.k), ['vs', 'nohu']);
  assert.deepEqual(matrixIgnored(cash, 'cash'), []);
  assert.equal(matrixNarrowed(cash, 'cash'), true);
  // The other format's view is not applied at all: no step, no note
  assert.deepEqual(matrixChain(cash, NOW, 'tournament'), []);
  assert.equal(matrixNarrowed(cash, 'tournament'), false);
  const deep = setCleanField(f(), 'max_stack_bb', 60);
  assert.deepEqual(matrixChain(deep, NOW, 'tournament').map((s) => s.k), ['stack']);
  assert.deepEqual(narrowingLabels(matrixChain(deep, NOW, 'tournament')), ['Stack up to 60 bb']);
});

test('matrixFiltered: a filter that empties the matrix is not an empty database', () => {
  assert.equal(matrixFiltered(EMPTY_FILTER, []), false);
  assert.equal(matrixFiltered(f(rfi), []), false, 'a step the matrix ignores can not empty it');
  assert.equal(matrixFiltered(f(date), []), true);
  assert.equal(matrixFiltered(f({ k: 'stack', lo: 0, hi: 5 }), []), true);
  const deep = setCleanField(f(), 'max_stack_bb', 60);
  assert.equal(matrixFiltered(deep, cleanPills(deep, 'tournament')), true);
  assert.equal(matrixFiltered({ ...EMPTY_FILTER, player: { kind: 'player', id: 1, username: 'v', site: 'GG' } }, []), true);
});

test('clearing what emptied the matrix leaves no step it applies', () => {
  const stack: Step = { k: 'stack', lo: 0, hi: 5 };
  assert.deepEqual(withoutMatrixSteps([date, stack, btn, rfi]), [rfi]);
  assert.equal(matrixFiltered(f(...withoutMatrixSteps([date, stack, btn, rfi])), []), false);
});

test('narrowingLabels: a whole scope narrows nothing, the rest is named', () => {
  assert.deepEqual(narrowingLabels([date, { k: 'stakes', v: ['$1/$2'] }]), []);
  assert.deepEqual(narrowingLabels([date, btn]), ['Position: BTN']);
});

test('exploreSteps: scope and clean view stay where they are, the situation goes to the pills', () => {
  const clean = cleanPills(setCleanField(f(), 'max_stack_bb', 60), 'tournament').map((p) => p.step);
  // The chain comes back as sent: no labels on the filter's steps
  const chain: Step[] = [date, { k: 'stack', lo: 0, hi: 60, incl: true }, { k: 'pos', v: ['SB', 'SBHU'] }, rfi];
  assert.deepEqual(exploreSteps(chain, clean), [{ k: 'pos', v: ['SB', 'SBHU'] }, rfi]);
  assert.deepEqual(exploreSteps(chain), chain.slice(1));
  // Another stack step is the user's own: only the clean one is left out
  assert.deepEqual(exploreSteps([{ k: 'stack', lo: 20, hi: 30 }, rfi], clean), [{ k: 'stack', lo: 20, hi: 30 }, rfi]);
});

const stat = (over: Partial<NoAllinStat>): NoAllinStat => ({ name: 'Without all-ins', value: 50, cases: 1, opps: 2, faced_allin: 0, own_allin: 0, replay_failed: 0, ...over });

test('noAllinNote: says what left and always that the stat stands', () => {
  assert.match(noAllinNote(stat({})), /^No all-ins at this decision/);
  const note = noAllinNote(stat({ faced_allin: 9, own_allin: 1, replay_failed: 2 }));
  assert.match(note, /9 hands left out/);
  assert.match(note, /1 hand no longer counted/);
  assert.match(note, /2 hands could not be read/);
  assert.doesNotMatch(note, /No all-ins/);
  assert.match(note, /stat itself does not change/);
  assert.match(note, /Mimir Poker's own number/);
});
