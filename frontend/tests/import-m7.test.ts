import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  filterMode, importPresets, isValidFilter, resolveFilter,
} from '../src/lib/import/date-filter';
import { addFolder, isAbsolutePath, refreshDelay, removeFolder, replaceFolder, statusText, tournamentText } from '../src/lib/import/auto-import';
import { allDuplicates, importCompletedMessage, noDataKind, noHeroYet, progressLine, progressParts, summariesText, tournamentHandsNote } from '../src/lib/import-ui';

process.env.TZ = 'Europe/Moscow';

const NOW = new Date(2026, 9, 24, 15, 0, 0); // Saturday 24 Oct 2026
test('import presets: no All Time, no Last Session', () => {
  const ids = importPresets(NOW, 0).map((p) => p.id);
  assert.ok(ids.includes('today') && ids.includes('lastmonth'));
  assert.ok(!ids.includes('all'));
  assert.ok(!ids.some((i) => i.includes('session')));
});

test('relative presets are re-derived at Apply', () => {
  assert.deepEqual(resolveFilter({ preset: 'today' }, NOW, 0), { date_from: '2026-10-24', date_to: '2026-10-24' });
  const tomorrow = new Date(2026, 9, 25, 15, 0, 0);
  assert.deepEqual(resolveFilter({ preset: 'today' }, tomorrow, 0), { date_from: '2026-10-25', date_to: '2026-10-25' });
  assert.deepEqual(resolveFilter({ preset: 'today' }, new Date(2026, 9, 25, 4, 59), 5), { date_from: '2026-10-24', date_to: '2026-10-24' });
});

test('custom range and all time', () => {
  assert.deepEqual(resolveFilter({ from: '2026-01-01', to: '2026-02-01' }, NOW, 0), { date_from: '2026-01-01', date_to: '2026-02-01' });
  assert.deepEqual(resolveFilter({ from: '2026-01-01' }, NOW, 0), { date_from: '2026-01-01' });
  assert.deepEqual(resolveFilter({}, NOW, 0), {});
  assert.equal(filterMode({}), 'all');
  assert.equal(filterMode({ from: '2026-01-01' }), 'custom');
  assert.equal(filterMode({ preset: 'week' }), 'week');
  assert.ok(!isValidFilter({ from: '2026-03-01', to: '2026-02-01' }));
  assert.ok(isValidFilter({ from: '2026-02-01', to: '2026-02-01' }));
});

test('auto-import folder list', () => {
  assert.deepEqual(addFolder(['/a/b'], '/A/B/ ').added, false);
  assert.deepEqual(addFolder(['/a/b'], ' /c/d/ '), { folders: ['/a/b', '/c/d'], added: true });
  assert.deepEqual(addFolder([], '/'), { folders: ['/'], added: true });
  assert.deepEqual(addFolder([], 'C:\\'), { folders: ['C:\\'], added: true });
  assert.deepEqual(replaceFolder(['/a', '/b'], 0, '/c'), ['/c', '/b']);
  assert.deepEqual(replaceFolder(['/a', '/b'], 0, '/B'), ['/a', '/b']);
  assert.deepEqual(removeFolder(['/a', '/b'], 0), ['/b']);
  assert.ok(isAbsolutePath('/x') && isAbsolutePath('C:\\x') && isAbsolutePath('\\\\srv\\x'));
  assert.ok(!isAbsolutePath('x/y') && !isAbsolutePath('~/x'));
});

test('auto-import refresh throttle and status text', () => {
  assert.equal(refreshDelay(null, 5, 0, 10_000), null);
  assert.equal(refreshDelay(5, 5, 0, 10_000), null);
  assert.equal(refreshDelay(5, 9, 0, 10_000), 0);
  assert.equal(refreshDelay(5, 9, 8_000, 10_000), 3_000);
  assert.equal(statusText({ session_hands: 1234, hands_per_hour: 56.4 }, (n) => n.toLocaleString('en-US')), 'Auto import: 1,234 hands, 56/h');
  assert.equal(statusText({ session_hands: 1, hands_per_hour: 0 }, String), 'Auto import: 1 hand, 0/h');
});

test('import summary: cancelled and out of range', () => {
  const m = importCompletedMessage({ imported: 10, duplicates: 2, errors: 0, out_of_range: 1500, cancelled: true });
  assert.equal(m.title, 'Import cancelled');
  assert.equal(m.description, '10 hands imported · 2 duplicates · 0 errors · 1,500 outside the date range');
  assert.equal(importCompletedMessage({ imported: 0, duplicates: 0, errors: 0, cancelled: true }).title, 'Import cancelled');
  assert.equal(importCompletedMessage({ imported: 5, duplicates: 0, errors: 0, out_of_range: 0 }).description, '5 hands imported · 0 duplicates · 0 errors');
  assert.deepEqual(progressParts({ type: 'progress', processed: 1, total: 2, out_of_range: 3 }), ['1 / 2 hands', '3 outside the date range']);
  assert.equal(progressLine(null), '');
});

test('tournament hands: import summary, progress, auto-import tooltip, empty state', () => {
  const note = '14 tournament hands stored. Switch a screen to Tournaments to see them.';
  assert.equal(tournamentHandsNote(14), note);
  assert.equal(tournamentHandsNote(1).startsWith('1 tournament hand stored.'), true);
  const m = importCompletedMessage({ imported: 19, duplicates: 0, errors: 0, tournament_hands: 14 });
  assert.equal(m.title, 'Import completed');
  assert.equal(m.description, `19 hands imported · 0 duplicates · 0 errors. ${note}`);
  // 0 (or a backend without the field) adds nothing
  assert.equal(importCompletedMessage({ imported: 5, duplicates: 0, errors: 0, tournament_hands: 0 }).description, '5 hands imported · 0 duplicates · 0 errors');
  assert.deepEqual(progressParts({ type: 'progress', processed: 2, total: 2, tournament_hands: 1200 }), ['2 / 2 hands', '1,200 tournament']);
  assert.equal(tournamentText({ session_tournament_hands: 0 }, String), null);
  assert.equal(tournamentText({ session_tournament_hands: 2 }, String), '2 tournament hands stored (switch a screen to Tournaments to see them)');
  // Only tournament hands: the screens' no-data state says so instead of "No hands imported yet"
  assert.equal(noDataKind({ hand_count: 14, tournament_hand_count: 14 }), 'tournaments-only');
  assert.equal(noDataKind({ hand_count: 19, tournament_hand_count: 14 }), 'no-data');
  assert.equal(noDataKind({ hand_count: 0, tournament_hand_count: 0 }), 'no-data');
  assert.equal(noDataKind({ hand_count: 5 }), 'no-data');
  assert.equal(noDataKind(null), 'no-data');
});

test('tournament summaries: "<n> summaries" in the progress line and the result (lib/import/types.ts §1)', () => {
  assert.equal(summariesText(1), '1 summary');
  assert.equal(summariesText(1200), '1,200 summaries');
  assert.deepEqual(progressParts({ type: 'progress', processed: 2, total: 2, summaries: 3 }), ['2 / 2 hands', '3 summaries']);
  assert.deepEqual(progressParts({ type: 'progress', processed: 2, total: 2, summaries: 0 }), ['2 / 2 hands']);
  const m = importCompletedMessage({ imported: 2, duplicates: 0, errors: 0, summaries: 1 });
  assert.equal(m.description, '2 hands imported · 0 duplicates · 0 errors · 1 summary');
  // Only summaries: the import did store something
  const only = importCompletedMessage({ imported: 0, duplicates: 0, errors: 0, summaries: 2 });
  assert.equal(only.title, 'Import completed');
  assert.equal(importCompletedMessage({ imported: 0, duplicates: 0, errors: 0 }).title, 'No new hands');
});

test('summary duplicates count in "<n> duplicates" like hands, as Hand2Note counts them', () => {
  assert.equal(allDuplicates({ duplicates: 3, summary_duplicates: 2 }), 5);
  assert.equal(allDuplicates({ duplicates: 3 }), 3);
  assert.deepEqual(
    progressParts({ type: 'progress', processed: 0, total: 0, duplicates: 0, summary_duplicates: 4 }),
    ['4 duplicates'],
  );
  assert.deepEqual(
    progressParts({ type: 'progress', processed: 2, total: 2, duplicates: 1, summary_duplicates: 1 }),
    ['2 / 2 hands', '2 duplicates'],
  );
  // Re-importing a summary-only zip: nothing new, the duplicates are the summaries
  const again = importCompletedMessage({ imported: 0, duplicates: 0, errors: 0, summaries: 0, summary_duplicates: 3 });
  assert.equal(again.title, 'No new hands');
  assert.equal(again.description, '0 hands imported · 3 duplicates · 0 errors');
  const mixed = importCompletedMessage({ imported: 2, duplicates: 1, errors: 0, summaries: 1, summary_duplicates: 1 });
  assert.equal(mixed.description, '2 hands imported · 2 duplicates · 0 errors · 1 summary');
});

test('noHeroYet: hands the screens can read, and no player for them', () => {
  assert.equal(noHeroYet(null), false);
  assert.equal(noHeroYet({ hand_count: 0 }), false);
  assert.equal(noHeroYet({ hand_count: 40, tournament_hand_count: 0 }), true);
  // only tournament hands: another empty state says so
  assert.equal(noHeroYet({ hand_count: 40, tournament_hand_count: 40 }), false);
});
