/** Run: cd frontend && npx tsx --test tests/m5-fixf-frontend.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAppDayStartHour, sessionPresets, setAppDayStartHour } from '../src/lib/reports/steps.ts';
import { grouped } from '../src/lib/format/number.ts';

process.env.TZ = 'Europe/Moscow';

const at3am = new Date(2026, 9, 24, 3, 0); // Saturday 03:00 Moscow = 00:00 UTC

test('presets: default hour is the app setting', () => {
  setAppDayStartHour(5);
  assert.equal(getAppDayStartHour(), 5);
  assert.equal(sessionPresets(at3am).find((p) => p.id === 'today')!.from, '2026-10-23');
  setAppDayStartHour(99);
  assert.equal(getAppDayStartHour(), 0);
});

test('grouped thousands', () => {
  assert.equal(grouped(1234567), '1,234,567');
  assert.equal(grouped(12), '12');
});

test('presets: day start shifts "today" back before that hour', () => {
  const today = (h?: number) => sessionPresets(at3am, h).find((p) => p.id === 'today')!;
  assert.equal(today(0).from, '2026-10-24');
  assert.equal(today(5).from, '2026-10-23');
});
