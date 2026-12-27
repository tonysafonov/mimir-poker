/** Local calendar dates and rolling intervals west of UTC. */
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPreset, sessionPresets } from '../src/lib/reports/steps.ts';

const range = (now: Date, id: string, hour = 0) => {
  const p = sessionPresets(now, hour).find((x) => x.id === id)!;
  return [p.from, p.to];
};

test('a New York evening stays on the local date', () => {
  const evening = new Date(Date.UTC(2026, 1, 11, 3, 0)); // Feb 10 22:00 EST
  assert.deepEqual(range(evening, 'today'), ['2026-02-10', '2026-02-10']);
  assert.deepEqual(range(evening, 'week'), ['2026-02-09', '2026-02-15']);
});

test('the first morning belongs to the previous week, month or year until the cutoff', () => {
  const monday = new Date(2026, 5, 1, 4, 59);
  assert.deepEqual(range(monday, 'today', 5), ['2026-05-31', '2026-05-31']);
  assert.deepEqual(range(monday, 'week', 5), ['2026-05-25', '2026-05-31']);
  assert.deepEqual(range(monday, 'month', 5), ['2026-05-01', '2026-05-31']);
  assert.deepEqual(range(new Date(2026, 5, 1, 5), 'month', 5), ['2026-06-01', '2026-06-30']);
  assert.deepEqual(range(new Date(2026, 0, 1, 4, 59), 'year', 5), ['2025-01-01', '2025-12-31']);
  assert.deepEqual(range(new Date(2028, 2, 1, 4, 59), 'month', 5), ['2028-02-01', '2028-02-29']);
});

test('day start follows wall hours on both DST transitions', () => {
  assert.deepEqual(range(new Date(2026, 2, 8, 5), 'today', 5), ['2026-03-08', '2026-03-08']);
  assert.deepEqual(range(new Date(2026, 10, 1, 4, 59), 'today', 5), ['2026-10-31', '2026-10-31']);
});

test('Last N months / years move the UTC date', () => {
  const now = new Date(Date.UTC(2026, 2, 31, 2, 0)); // Mar 30 22:00 EDT, Mar 31 UTC
  // UTC Mar 31 -> Feb 28 02:00 UTC = Feb 27 21:00 EST (the local calendar would give Feb 28 22:00)
  assert.deepEqual([findPreset('lastmonth', now, 0)!.from], ['2026-02-27T21:00:00']);
  assert.deepEqual([findPreset('last:7:days', now, 0)!.from], ['2026-03-23T22:00:00']);
});
