/**
 * Settings › Import › Auto import shows the workspace it writes to (lib/import/auto-import.ts).
 * Run: cd frontend && npx tsx --test tests/auto-import-target.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoImportTarget } from '../src/lib/import/auto-import.ts';

test('a stored workspace is shown whatever is active', () => {
  assert.equal(autoImportTarget({ enabled: true, workspace_id: 3 }, [1, 2, 3], 2), 3);
  assert.equal(autoImportTarget({ enabled: false, workspace_id: 3 }, [1, 2, 3], 2), 3);
});

test('none stored and on: the backend writes to the lowest workspace id', () => {
  assert.equal(autoImportTarget({ enabled: true, workspace_id: null }, [5, 2, 9], 9), 2);
  assert.equal(autoImportTarget({ enabled: true, workspace_id: null }, [], 9), null);
});

test('none stored and off: turning it on stores the active workspace, so that one is shown', () => {
  assert.equal(autoImportTarget({ enabled: false, workspace_id: null }, [1, 2, 3], 3), 3);
  assert.equal(autoImportTarget({ enabled: false, workspace_id: null }, [4, 2], null), 2);
});
