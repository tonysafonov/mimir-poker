import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_UI_SCALE, UI_SCALES, parseUiScale, stepUiScale, uiScaleLabel } from '../src/lib/ui-scale';

test('parseUiScale keeps only offered scales', () => {
  assert.equal(parseUiScale('1.25'), 1.25);
  assert.equal(parseUiScale('0.8'), 0.8);
  assert.equal(parseUiScale(null), DEFAULT_UI_SCALE);
  assert.equal(parseUiScale(''), DEFAULT_UI_SCALE);
  assert.equal(parseUiScale('1.3'), DEFAULT_UI_SCALE);
  assert.equal(parseUiScale('abc'), DEFAULT_UI_SCALE);
});

test('stepUiScale moves one step and stops at the ends', () => {
  assert.equal(stepUiScale(1, 1), 1.1);
  assert.equal(stepUiScale(1, -1), 0.9);
  assert.equal(stepUiScale(UI_SCALES[0], -1), UI_SCALES[0]);
  assert.equal(stepUiScale(UI_SCALES[UI_SCALES.length - 1], 1), UI_SCALES[UI_SCALES.length - 1]);
  assert.equal(stepUiScale(1.3, 1), 1.1); // unknown: from the default
});

test('uiScaleLabel is a whole percent', () => {
  assert.equal(uiScaleLabel(1.25), '125%');
  assert.equal(uiScaleLabel(0.9), '90%');
});
