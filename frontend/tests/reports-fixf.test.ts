/** Run: cd frontend && npx tsx --test tests/reports-fixf.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presetDateStep, presetOf, resolvePresets, sessionPresets, stripUiFields } from '../src/lib/reports/steps.ts';
import { chainParam } from '../src/lib/reports/api.ts';
import type { Step } from '../src/lib/reports/types.ts';

process.env.TZ = 'Europe/Moscow';

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 15, 30);
const p = (now: Date, id: string) => {
  const x = sessionPresets(now).find((q) => q.id === id)!;
  return [x.from, x.to];
};

test('Last Week / Month / Year are exact windows up to now (as Hand2Note)', () => {
  // at() is 15:30 local
  assert.deepEqual(p(at(2026, 10, 1), 'lastweek'), ['2026-09-24T15:30:00', undefined]);
  // This Week covers Monday through Sunday.
  assert.deepEqual(p(at(2026, 10, 1), 'week'), ['2026-09-28', '2026-10-04']);
  assert.deepEqual(p(at(2027, 1, 1), 'lastweek'), ['2026-12-25T15:30:00', undefined]);
  assert.deepEqual(p(at(2026, 10, 28), 'lastweek'), ['2026-10-21T15:30:00', undefined]);
});

test('other presets at boundaries', () => {
  assert.deepEqual(p(at(2026, 1, 15), 'lastmonth'), ['2025-12-15T15:30:00', undefined]);
  assert.deepEqual(p(at(2026, 3, 31), 'lastmonth'), ['2026-02-28T15:30:00', undefined]);
  assert.deepEqual(p(at(2026, 10, 28), 'lastyear'), ['2025-10-28T15:30:00', undefined]);
  assert.deepEqual(p(at(2028, 2, 29), 'lastyear'), ['2027-02-28T15:30:00', undefined]);
  assert.deepEqual(p(at(2026, 12, 31), 'year'), ['2026-01-01', '2026-12-31']);
  assert.deepEqual(p(at(2026, 2, 5), 'month'), ['2026-02-01', '2026-02-28']);
  assert.deepEqual(p(at(2026, 2, 5), 'today'), ['2026-02-05', '2026-02-05']);
});

test('preset date steps re-derive; custom ones stay fixed', () => {
  const monday = sessionPresets(at(2026, 10, 19)).find((x) => x.id === 'week')!;
  const step = presetDateStep(monday, at(2026, 10, 19));
  assert.equal(presetOf(step), 'week');
  const custom: Step = { k: 'date', from: '2026-01-01', to: '2026-01-31', label: 'x' };
  const pos: Step = { k: 'pos', v: ['BTN'] };
  const out = resolvePresets([pos, step, custom], at(2026, 10, 22));
  assert.deepEqual(out[1], { ...step, from: '2026-10-19', to: '2026-10-25' });
  assert.equal(out[2], custom);
  const plain = [pos, custom];
  assert.equal(resolvePresets(plain), plain);
});

test('chainParam strips label and preset, [] stays []', () => {
  assert.equal(chainParam([]), '[]');
  const s = { k: 'date', from: 'a', to: 'b', label: 'Today', preset: 'today' } as unknown as Step;
  assert.equal(chainParam([s]), JSON.stringify([{ k: 'date', from: 'a', to: 'b' }]));
  assert.deepEqual(stripUiFields([s])[0], { k: 'date', from: 'a', to: 'b', label: 'Today' });
});

