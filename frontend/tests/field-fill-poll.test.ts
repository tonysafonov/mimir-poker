/**
 * The bet-facts blocks re-ask while the background fill runs (lib/opponents/params.ts
 * `pollWhileUnstored`; spec docs/specs/FIELD.md §2.7, §6.6). Not checked against Hand2Note: chosen.
 * Run: cd frontend && npx tsx --test tests/field-fill-poll.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILL_POLL_MS, pollWhileUnstored } from '../src/lib/opponents/params.ts';

const q = (data: unknown) => ({ state: { data } });

test('pollWhileUnstored: polls while hands are not counted yet, stops at 0', () => {
  assert.equal(pollWhileUnstored(q({ unstored: 1200 })), FILL_POLL_MS);
  assert.equal(pollWhileUnstored(q({ unstored: 0 })), false);
  assert.equal(pollWhileUnstored(q(undefined)), false); // no answer yet
  assert.equal(pollWhileUnstored(q({})), false); // an answer without the field (an older backend)
  assert.equal(pollWhileUnstored(q({ unstored: null })), false);
});
