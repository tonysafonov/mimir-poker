/**
 * A player class's swatch (lib/players/class-colors.ts): Fish and Reg are drawn with the Field's
 * type tokens (the composition chart's colours), never a tag colour, by class id, so a marker that
 * still says tag-3 / tag-7 (an older backend, a cached answer) draws the new colour.
 * Run: cd frontend && npx tsx --test tests/class-colors.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classColor, classDot } from '../src/lib/players/class-colors.ts';
import { PLAYER_CLASSES } from '../src/lib/config/types.ts';

test('Fish and Reg use the Field chart tokens', () => {
  assert.equal(classColor(1), 'chart-fish');
  assert.equal(classColor(2), 'chart-reg');
  assert.equal(classDot({ id: 1 }), 'bg-chart-fish');
  assert.equal(classDot({ id: 2 }), 'bg-chart-reg');
  assert.deepEqual(PLAYER_CLASSES.map((c) => classDot(c)), ['bg-chart-fish', 'bg-chart-reg']);
  assert.deepEqual(PLAYER_CLASSES.map((c) => c.color), PLAYER_CLASSES.map((c) => classColor(c.id)));
});

test('a marker with the old tag colour draws the class token', () => {
  assert.equal(classDot({ id: 1, name: 'Fish', color: 'tag-3' } as { id: number }), 'bg-chart-fish');
  assert.equal(classDot({ id: 2, name: 'Reg', color: 'tag-7' } as { id: number }), 'bg-chart-reg');
});

test('no class, no swatch', () => {
  assert.equal(classDot(null), null);
  assert.equal(classDot(undefined), null);
  assert.equal(classDot({ id: 9 }), null);
  assert.equal(classColor(0), null);
});
