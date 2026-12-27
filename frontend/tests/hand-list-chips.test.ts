import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_LIST_CHIPS, activeChips, listChipParams, readListChips, serializeListChips } from '../src/lib/hands/list-chips';

test('list chips: a fresh install has every chip off and sends nothing', () => {
  assert.deepEqual(readListChips(null, null), NO_LIST_CHIPS);
  assert.deepEqual(listChipParams(NO_LIST_CHIPS, false, { on: false, tagIds: [] }), {});
});

test('list chips: the old gear options are read once, the new key wins after', () => {
  const legacy = JSON.stringify({ hideNonVpip: true, knownPocketsOnly: true, postflopOnly: false, markedOnly: true, withTags: false });
  assert.deepEqual(readListChips(null, legacy), { vpip: true, flop: false, known: true });
  // all off is stored too, so the old options don't come back
  assert.deepEqual(readListChips(serializeListChips(NO_LIST_CHIPS), legacy), NO_LIST_CHIPS);
  assert.deepEqual(readListChips('{nope', legacy), NO_LIST_CHIPS);
  assert.deepEqual(readListChips(serializeListChips({ vpip: false, flop: true, known: false }), null), { vpip: false, flop: true, known: false });
});

test('list chips: query flags; Known cards only for a picked player', () => {
  const c = { vpip: true, flop: true, known: true };
  assert.deepEqual(activeChips(c, false), ['vpip', 'flop']);
  assert.deepEqual(listChipParams(c, false, { on: false, tagIds: [] }), { hide_non_vpip: true, postflop_only: true });
  assert.deepEqual(listChipParams(c, true, { on: false, tagIds: [] }), { hide_non_vpip: true, postflop_only: true, known_pockets_only: true });
});

test('list chips: marked alone, marked with tags (any of them)', () => {
  assert.deepEqual(listChipParams(NO_LIST_CHIPS, false, { on: true, tagIds: [] }), { marked: true });
  assert.deepEqual(listChipParams(NO_LIST_CHIPS, false, { on: true, tagIds: [3, 5] }), { tag_ids: [3, 5] });
  assert.deepEqual(listChipParams(NO_LIST_CHIPS, false, { on: false, tagIds: [3] }), {});
});
