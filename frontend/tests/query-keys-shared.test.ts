/**
 * Keys that other screens still spell inline: the shared ones must stay the same arrays, so the
 * screens share one cache entry and the `['heroes']` prefix still refreshes every database's list.
 * Run: cd frontend && npx tsx --test tests/query-keys-shared.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryKeys } from '../src/lib/query-keys';

test('sites and a database\'s heroes keep the keys the other screens use', () => {
  assert.deepEqual(queryKeys.sites, ['sites']);
  assert.deepEqual(queryKeys.heroes(3), ['heroes', 3]);
});
