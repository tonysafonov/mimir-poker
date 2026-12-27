/**
 * Tests for closing a dialog the URL's hash opened (lib/hash-dialog.ts).
 * Run: cd frontend && npx tsx --test tests/hash-dialog.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashDialogClose, hashDialogState } from '../src/lib/hash-dialog';

test('a hash the app pushed over the same screen closes with Back: no copy of the screen stays in the history', () => {
  // Manage tags… on the Hands screen, New database… on Data
  const hands = { pathname: '/explore/hands', search: '?view=marked', state: null };
  assert.deepEqual(hashDialogClose({ ...hands, state: hashDialogState(hands) }), { back: true });
  const data = { pathname: '/databases', search: '', state: null };
  assert.deepEqual(hashDialogClose({ ...data, state: hashDialogState(data) }), { back: true });
});

test('a typed or deep-linked hash (no mark) closes in place, its state kept', () => {
  assert.deepEqual(hashDialogClose({ pathname: '/databases', search: '' }), { back: false, to: '/databases', state: null });
  assert.deepEqual(hashDialogClose({ pathname: '/explore/hands', search: '?view=marked', state: { carry: 1 } }), {
    back: false, to: '/explore/hands?view=marked', state: { carry: 1 },
  });
});

test('a hash pushed from another screen (New database… on Spots) closes in place on the new screen, the mark dropped', () => {
  const spots = { pathname: '/explore/spots', search: '', state: { carry: 1 } };
  const at = { pathname: '/databases', search: '', state: hashDialogState(spots) };
  assert.deepEqual(hashDialogClose(at), { back: false, to: '/databases', state: { carry: 1 } });
  assert.deepEqual(hashDialogClose({ ...at, state: hashDialogState({ pathname: '/explore/spots', search: '' }) }), {
    back: false, to: '/databases', state: null,
  });
});

test('the same path with another query is another screen: in place', () => {
  const from = { pathname: '/explore/hands', search: '?view=all' };
  assert.equal(hashDialogClose({ pathname: '/explore/hands', search: '?view=marked', state: hashDialogState(from) }).back, false);
});

test('the mark keeps the screen\'s other state fields', () => {
  const s = hashDialogState({ pathname: '/review', search: '', state: { carry: 1 } });
  assert.equal(s.carry, 1);
  assert.deepEqual(hashDialogState({ pathname: '/review', search: '', state: 'x' }), hashDialogState({ pathname: '/review', search: '' }));
});

test('Auto import settings… (status bar menu, import dialog link) on Data closes with Back; from another screen in place', () => {
  // The links pass hashDialogState(location, null): the screen the user is on, its state dropped
  const data = { pathname: '/databases', search: '', state: null };
  assert.deepEqual(hashDialogClose({ ...data, state: hashDialogState(data, null) }), { back: true });
  const reports = { pathname: '/reports', search: '?p=1', state: { carry: 1 } };
  assert.deepEqual(hashDialogClose({ ...data, state: hashDialogState(reports, null) }), { back: false, to: '/databases', state: null });
});
