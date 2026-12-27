/**
 * The Data screen's models (docs/specs/MODERN-UI.md "Data"): the hands-by-month strip, the auto
 * import row per database, the hero names of the You row, the storage bar.
 * Run: cd frontend && npx tsx --test tests/data-screen.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_BAR_PX, barHeight, labelled, monthSeries } from '../src/lib/databases/months.ts';
import { autoImportHere, heroNames, storageSegments } from '../src/lib/databases/data-screen.ts';
import type { HeroAccount } from '../src/lib/api.ts';

test('the strip fills the months without hands between the first and the last', () => {
  const bars = monthSeries([
    { month: '2026-08', cash: 4304, tournament: 2 },
    { month: '2026-01', cash: 100, tournament: 0 },
    { month: '2026-03', cash: 8706, tournament: 0 },
  ]);
  assert.deepEqual(bars.map((b) => b.month), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08']);
  assert.deepEqual(bars.map((b) => b.total), [100, 0, 8706, 0, 0, 0, 0, 4306]);
  assert.deepEqual(bars[7], { month: '2026-08', cash: 4304, tournament: 2, total: 4306 });
});

test('the strip crosses a year and says nothing for an empty database', () => {
  assert.deepEqual(monthSeries([{ month: '2025-11', cash: 1, tournament: 0 }, { month: '2026-02', cash: 2, tournament: 1 }]).map((b) => b.month),
    ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthSeries([{ month: '2026-05', cash: 0, tournament: 7 }]).map((b) => b.total), [7]);
  assert.deepEqual(monthSeries([]), []);
});

test('auto import seen from each database: watching here, off here, or going elsewhere', () => {
  const ids = [1, 2, 3];
  const folders = ['/hh'];
  // on, stored target
  assert.deepEqual(autoImportHere({ enabled: true, workspace_id: 2, folders }, ids, 1, 2), { kind: 'watching', folders });
  assert.deepEqual(autoImportHere({ enabled: true, workspace_id: 2, folders }, ids, 1, 1), { kind: 'elsewhere', target: 2, on: true });
  // on, none stored: the lowest id (what the backend uses)
  assert.deepEqual(autoImportHere({ enabled: true, workspace_id: null, folders }, ids, 3, 1), { kind: 'watching', folders });
  assert.deepEqual(autoImportHere({ enabled: true, workspace_id: null, folders }, ids, 3, 3), { kind: 'elsewhere', target: 1, on: true });
  // off, none stored: turning it on stores the active one
  assert.deepEqual(autoImportHere({ enabled: false, workspace_id: null, folders: [] }, ids, 3, 3), { kind: 'off', folders: [] });
  assert.deepEqual(autoImportHere({ enabled: false, workspace_id: null, folders: [] }, ids, 3, 1), { kind: 'elsewhere', target: 3, on: false });
  // off, stored elsewhere
  assert.deepEqual(autoImportHere({ enabled: false, workspace_id: 2, folders }, ids, 1, 1), { kind: 'elsewhere', target: 2, on: false });
});

test('the You row: typed nicknames first, then detected by hands, a typed and detected one once', () => {
  const a = (username: string, source: 'manual' | 'auto', hand_count: number, site = 'GG'): HeroAccount =>
    ({ site, site_name: site === 'GG' ? 'GG Network' : 'PokerStars', username, source, hand_count });
  const names = heroNames([a('small', 'auto', 10), a('Hero', 'auto', 500), a('Mine', 'manual', 0), a('Mine', 'auto', 99), a('Star', 'auto', 50, 'PS')]);
  assert.deepEqual(names.map((n) => `${n.username}/${n.source}`), ['Mine/manual', 'Hero/auto', 'Star/auto', 'small/auto']);
  assert.deepEqual(heroNames([]), []);
});

test('the storage bar shows only when an old copy is there to compare with', () => {
  assert.equal(storageSegments(700, []), null);
  assert.equal(storageSegments(0, [{ size_bytes: 0 }]), null);
  const s = storageSegments(300, [{ size_bytes: 600 }, { size_bytes: 100 }]);
  assert.deepEqual(s?.map((x) => [x.kind, x.bytes, Math.round(x.share * 100)]), [['data', 300, 30], ['old-copy', 700, 70]]);
});

test('bar heights: square root of the share, a floor for small months, nothing for empty ones', () => {
  assert.equal(barHeight(115937, 115937, 32), 32);
  assert.equal(barHeight(28984, 115937, 32), 16);   // a quarter of the busiest month: half the height
  assert.equal(barHeight(10, 115937, 32), MIN_BAR_PX);
  assert.equal(barHeight(0, 115937, 32), 0);
  assert.equal(barHeight(5, 0, 32), 0);
});

test('month labels: every month up to a year, the quarters beyond', () => {
  const year = monthSeries([{ month: '2026-01', cash: 1, tournament: 0 }, { month: '2026-11', cash: 1, tournament: 0 }]);
  assert.equal(year.length, 11);
  assert.ok(year.every((_, i) => labelled(year, i)));
  const long = monthSeries([{ month: '2025-11', cash: 1, tournament: 0 }, { month: '2026-11', cash: 1, tournament: 0 }]);
  assert.deepEqual(long.filter((_, i) => labelled(long, i)).map((b) => b.month), ['2026-01', '2026-04', '2026-07', '2026-10']);
});
