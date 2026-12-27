/**
 * Data › hands of a room no longer read (lib/databases/unsupported-hands.ts).
 * Run: cd frontend && npx tsx --test tests/unsupported-hands.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { UNSUPPORTED_EXPORT_FILE, unsupportedExportUrl, unsupportedRooms } from '../src/lib/databases/unsupported-hands';

test('the rooms the kept hands come from, most hands first; none when nothing is kept', () => {
  assert.equal(unsupportedRooms({ rooms: [] }), '');
  assert.equal(unsupportedRooms({ rooms: [{ site_id: 6, room: 'iPoker', count: 57 }] }), 'iPoker');
  assert.equal(unsupportedRooms({ rooms: [
    { site_id: 6, room: 'iPoker', count: 3 },
    { site_id: 9, room: 'Other', count: 0 },
  ] }), 'iPoker');
});

test('the export link names the workspace and the file the backend sends', () => {
  assert.equal(unsupportedExportUrl(3), '/api/unsupported-hands/export?workspace_id=3');
  assert.equal(UNSUPPORTED_EXPORT_FILE, 'hands-no-longer-read.txt');
});
