import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markSummary, splitTags, switchedTag, tagLabel } from '../src/lib/marked/mark-state';
import type { TagDef } from '../src/lib/marked/types';

const def = (id: number, name: string): TagDef => ({ id, name, color: 'tag-1', position: id }) as TagDef;

test('mark panel: read tags first, found by name; the rest are the user\'s own', () => {
  const { read, own } = splitTags([def(1, 'bluff'), def(2, ' Tilt '), def(3, 'cooler')]);
  assert.deepEqual(read.map((r) => r.tag.name), ['knowledge', 'attention', 'tilt']);
  assert.equal(read[2].def?.id, 2);
  assert.equal(read[0].def, undefined);
  assert.deepEqual(own.map((d) => d.id), [1, 3]);
});

test('mark panel: the button says what the mark carries', () => {
  const words = { marked: 'Marked', tags: (n: number) => `${n} tags` };
  assert.equal(markSummary(false, [], words), null);
  assert.equal(markSummary(true, [], words), 'Marked');
  assert.equal(markSummary(true, [{ name: 'tilt' }], words), 'Marked · tilt');
  assert.equal(markSummary(true, [{ name: 'a' }, { name: 'b' }], words), 'Marked · 2 tags');
});

test('mark panel: switching a tag keeps the others', () => {
  assert.deepEqual(switchedTag([1, 2], 3, true), [1, 2, 3]);
  assert.deepEqual(switchedTag([1, 2], 2, true), [1, 2]);
  assert.deepEqual(switchedTag([1, 2], 1, false), [2]);
});

test('mark panel: a read tag is drawn by its label, any other as written', () => {
  assert.deepEqual(tagLabel('tilt'), { text: 'Tilt', read: true });
  assert.deepEqual(tagLabel(' Attention '), { text: 'Attention', read: true });
  assert.deepEqual(tagLabel('cooler'), { text: 'cooler', read: false });
});
