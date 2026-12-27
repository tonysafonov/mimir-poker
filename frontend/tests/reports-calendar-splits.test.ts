/**
 * Poker Rooms, Day of Week, Month of Year, Sessions, Month, Year and Preflop Hand Category splits
 * and the steps their rows add.
 * Run: cd frontend && npx tsx --test tests/reports-calendar-splits.test.ts
 */
import { SPOT_SPLITS, facetKind, reportQueryFor } from '../src/lib/spots/splits.ts';
import { CASH_BREAKDOWNS } from '../src/lib/results/breakdown.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthsLabel, splitOwnSteps, stepLabel, yearsLabel } from '../src/lib/reports/steps.ts';
import type { Step } from '../src/lib/reports/types.ts';
import { isStep } from '../src/lib/reports/step-guard.ts';


test('row steps are valid stored steps; a malformed year or room is not', () => {
  assert.ok(isStep({ k: 'month', v: [3], year: 2025 }));
  assert.ok(isStep({ k: 'month', v: [3] }));
  assert.ok(isStep({ k: 'year', v: [2024, 2025] }));
  assert.ok(isStep({ k: 'room', v: [2] }));
  assert.ok(!isStep({ k: 'month', v: [3], year: '2025' }));
  assert.ok(!isStep({ k: 'year', v: ['2025'] }));
  assert.ok(!isStep({ k: 'room', v: [1.5] }));
  // a Sessions row: the Sessions list's session step, kept in a stored Reports chain
  assert.ok(isStep({ k: 'session', start: '2025-03-05T20:10:05', end: '2025-03-05T21:30:00', label: '2025 March 5, Wednesday 20:10, 1h 23m' }));
  assert.ok(!isStep({ k: 'session', start: '2025-03-05T20:10:05' }));
  assert.ok(!isStep({ k: 'session', start: 'yesterday', end: '2025-03-05T21:30:00' }));
});

test("a Month row's step stays out of the Session tab's month (it can't hold a year)", () => {
  const month: Step = { k: 'month', v: [3], year: 2025 };
  const own = splitOwnSteps([month, { k: 'month', v: [5] }]);
  assert.deepEqual(own.month, { k: 'month', v: [5] });
  assert.deepEqual(own.other, [month]);
});

test('Spots offers rooms, sessions and hand groups, Results the calendar; weekdays, years and sessions are facets, the two month splits are not', () => {
  for (const t of ['rooms', 'sessions', 'preflop_category'] as const) {
    assert.ok(SPOT_SPLITS.some((s) => s.type === t), t);
  }
  for (const t of ['hour_of_day', 'day_of_week', 'month_of_year', 'month', 'year'] as const) {
    assert.ok(CASH_BREAKDOWNS.some((o) => o.key === t), t);
    assert.ok(!SPOT_SPLITS.some((s) => s.type === t), t);
  }
  assert.equal(facetKind('rooms'), 'room');
  assert.equal(facetKind('day_of_week'), 'dow');
  assert.equal(facetKind('year'), 'year');
  assert.equal(facetKind('sessions'), 'session');
  assert.equal(facetKind('month'), null);
  assert.equal(facetKind('month_of_year'), null);
  // a Month row's step is kept when the Month of Year breakdown runs
  const q = { workspace_id: 1, chain: [{ k: 'month', v: [3], year: 2025 }] as Step[] };
  assert.equal(reportQueryFor('month_of_year', q), q);
});

test("a facet report drops the user's own step, never a clean view's: its pill stays on", () => {
  const cap: Step = { k: 'stack', lo: 0, hi: 60, incl: true, label: 'Stack up to 60 bb' };
  const own: Step = { k: 'stack', lo: 40, hi: 80 };
  const q = { workspace_id: 1, chain: [cap, own] };
  assert.deepEqual(reportQueryFor('stack_sizes', q, [cap]).chain, [cap]);
  assert.deepEqual(reportQueryFor('stack_sizes', q).chain, []);
  const capped = { workspace_id: 1, chain: [cap] };
  assert.equal(reportQueryFor('stack_sizes', capped, [cap]), capped);
});

test('fallback chip texts: "2025 March", years, rooms', () => {
  assert.equal(monthsLabel([3], 2025), '2025 March');
  assert.equal(monthsLabel([3]), 'March');
  assert.equal(yearsLabel([2025, 2024, 2025]), '2024, 2025');
  assert.equal(stepLabel({ k: 'month', v: [3], year: 2025 }), '2025 March');
  assert.equal(stepLabel({ k: 'year', v: [2025] }), '2025');
  // the backend labels its row steps; its label wins
  assert.equal(stepLabel({ k: 'room', v: [2], label: 'PokerStars' }), 'PokerStars');
});
