import assert from 'node:assert/strict';
import { test } from 'node:test';
import { panelLight } from '../src/lib/modern/panel-light';

test('the bottom edge receives the strongest light and the next panel stays quiet', () => {
  const bottom = panelLight(80, 100, 300, 100)!;
  assert.equal(bottom.power, 1);
  assert.equal(bottom.poolX, 80);
  assert.ok(panelLight(80, -12, 300, 100)!.power < 0.13);
  assert.ok(panelLight(80, 150, 300, 100)!.power < 0.35);
});

test('the rim follows the pointer across a gap while the pool stays under its panel', () => {
  const left = panelLight(306, 80, 300, 100)!;
  const right = panelLight(-6, 80, 300, 100)!;
  assert.equal(left.power, right.power);
  assert.equal(left.x, 306);
  assert.equal(left.poolX, 300);
  assert.equal(right.poolX, 0);
  assert.equal(panelLight(-200, 0, 300, 100), null);
  assert.equal(panelLight(0, 0, 0, 0), null);
});
