import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calloutBox, endLabelBox, endLabelY, overlaps } from '../src/lib/results/chart-labels';

const plot = { x: 50, y: 4, width: 800, height: 300 };

test('call-out flips at the plot edge and stays inside sideways', () => {
  const low = calloutBox(400, 290, '-$201.4', false, plot);
  assert.equal(low.up, true, 'no room below: the box goes above the point');
  assert.ok(low.box.y + low.box.h <= 290);
  const right = calloutBox(849, 100, '+$43.8', true, plot);
  assert.ok(right.box.x + right.box.w <= plot.x + plot.width);
});

test('end label stays above the line when nothing is in the way', () => {
  assert.equal(endLabelY(850, 150, '-$169.5', [], plot), 142);
});

test('end label steps around a call-out near the end, and is left out when every place is taken', () => {
  // the lowest point a few hands before the end, at the plot's bottom: its box flips up over the
  // end of the line (the demo's career: end -$169.5, lowest -$201.4 just before it)
  const callout = calloutBox(835, 300, '-$201.4', false, plot).box;
  assert.ok(overlaps(endLabelBox(850, 282 - 8, '-$169.5'), callout), 'above the end it would sit on the box');
  const y = endLabelY(850, 282, '-$169.5', [callout], plot);
  assert.equal(y, callout.y - 3 - 3, 'just above the call-out');
  assert.ok(!overlaps(endLabelBox(850, y!, '-$169.5'), callout));
  // a call-out far above the end: the label simply goes below the line
  const high = { x: 780, y: 140, w: 70, h: 28 };
  assert.equal(endLabelY(850, 175, '-$169.5', [high], plot), 193);
  const wall = { x: 0, y: 0, w: 900, h: 400 };
  assert.equal(endLabelY(850, 262, '-$169.5', [wall], plot), null);
});

test('end label never leaves the plot', () => {
  assert.equal(endLabelY(850, 6, '+$5', [], plot), 24, 'at the top it goes below');
});
