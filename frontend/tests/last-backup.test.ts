/**
 * Data › This computer: the last backup made on this computer (lib/databases/last-backup.ts).
 * Run: cd frontend && npx tsx --test tests/last-backup.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_BACKUP_KEY, backupAgeDays, parseLastBackup, readLastBackup, writeLastBackup } from '../src/lib/databases/last-backup.ts';

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  };
}

test('none stored, unreadable or without a date = never', () => {
  assert.equal(parseLastBackup(null), null);
  assert.equal(parseLastBackup(''), null);
  assert.equal(parseLastBackup('{'), null);
  assert.equal(parseLastBackup('{"bytes":5}'), null);
  assert.equal(parseLastBackup('{"at":"not a date"}'), null);
  assert.equal(readLastBackup(null), null);
});

test('a written backup reads back; missing size or name read as 0 and empty', () => {
  const s = memory();
  writeLastBackup(s, { at: '2026-11-12T10:00:00+01:00', bytes: 778_000_000, file: 'ohm-backup.duckdb' });
  assert.deepEqual(readLastBackup(s), { at: '2026-11-12T10:00:00+01:00', bytes: 778_000_000, file: 'ohm-backup.duckdb' });
  assert.ok(s.getItem(LAST_BACKUP_KEY));
  assert.deepEqual(parseLastBackup('{"at":"2026-11-12T10:00:00Z","bytes":-1}'), { at: '2026-11-12T10:00:00Z', bytes: 0, file: '' });
});

test('storage that throws is not an error', () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readLastBackup(broken), null);
  assert.doesNotThrow(() => writeLastBackup(broken, { at: '2026-11-12T10:00:00Z', bytes: 1, file: 'x' }));
});

test('only a confirmed download survives a reload as a successful save', () => {
  const s = memory();
  const previous = { at: '2026-11-12T10:00:00Z', bytes: 1024, file: 'backup.duckdb' };
  for (const confirmed of [undefined, false, 'true']) {
    s.setItem(LAST_BACKUP_KEY, JSON.stringify({ ...previous, confirmed }));
    assert.equal(readLastBackup(s)?.confirmed, undefined);
  }
  writeLastBackup(s, { ...previous, confirmed: true });
  assert.deepEqual(readLastBackup(s), { ...previous, confirmed: true });
});

test('age in local calendar days: today 0, yesterday 1, never negative', () => {
  const now = new Date(2026, 10, 12, 9, 0);
  assert.equal(backupAgeDays(new Date(2026, 10, 12, 0, 5).toISOString(), now), 0);
  assert.equal(backupAgeDays(new Date(2026, 10, 11, 23, 55).toISOString(), now), 1);
  assert.equal(backupAgeDays(new Date(2026, 9, 13, 12, 0).toISOString(), now), 30);
  assert.equal(backupAgeDays(new Date(2026, 10, 13, 12, 0).toISOString(), now), 0);
});
