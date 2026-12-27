/**
 * Tests for the read tags of the Hands tab and Review.
 * Run: cd frontend && npx tsx --test tests/modern-read-tags.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAG_COLORS, type TagDef } from '../src/lib/marked/types';

import { READ_TAGS, missingReadTags, pickedTagIds, readTagDef, toggledTagIds } from '../src/lib/marked/read-tags.ts';

const def = (id: number, name: string): TagDef => ({ id, name, color: 'tag-1', position: id });

test('READ_TAGS: knowledge, attention, tilt, each with a catalogue colour and a hint', () => {
  assert.deepEqual(READ_TAGS.map((t) => t.name), ['knowledge', 'attention', 'tilt']);
  for (const t of READ_TAGS) {
    assert.ok(TAG_COLORS.includes(t.color));
    assert.ok(t.hint.length > 0);
  }
});

test('readTagDef: found by name, whatever the case and outer spaces', () => {
  const defs = [def(1, 'mistake'), def(2, ' Tilt ')];
  assert.equal(readTagDef(defs, { name: 'tilt' })?.id, 2);
  assert.equal(readTagDef(defs, { name: 'knowledge' }), undefined);
});

test('missingReadTags: what the catalogue lacks; a renamed tag counts as missing', () => {
  assert.deepEqual(missingReadTags([def(1, 'KNOWLEDGE'), def(2, 'attention')]).map((t) => t.name), ['tilt']);
  assert.equal(missingReadTags([]).length, 3);
  assert.equal(missingReadTags(READ_TAGS.map((t, i) => def(i, t.name))).length, 0);
});

test('toggledTagIds: other tags stay; the last one can go, the mark stays', () => {
  assert.deepEqual(toggledTagIds([{ id: 1 }, { id: 2 }], 3), [1, 2, 3]);
  assert.deepEqual(toggledTagIds([{ id: 1 }, { id: 2 }], 1), [2]);
  assert.deepEqual(toggledTagIds([{ id: 1 }], 1), []);
});

test('pickedTagIds: only the picked tag, a second click clears it', () => {
  assert.deepEqual(pickedTagIds([], 1), [1]);
  assert.deepEqual(pickedTagIds([2, 3], 1), [1]);
  assert.deepEqual(pickedTagIds([1, 2], 1), [1]);
  assert.deepEqual(pickedTagIds([1], 1), []);
});
