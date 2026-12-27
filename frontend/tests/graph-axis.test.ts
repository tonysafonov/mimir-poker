/** Winnings graph axis steps (as Hand2Note draws them). Run: npx tsx --test tests/graph-axis.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphUnitSize, graphVerticalAxis, graphXTicks, wonExtremes } from '../src/lib/results/graph-axis';

test('the step is a whole number that fits 4 to 10 times into the span', () => {
  assert.equal(graphUnitSize(300), 50);
  assert.equal(graphUnitSize(1000), 100);
  assert.equal(graphUnitSize(120), 20);
  assert.equal(graphUnitSize(40), 5);
  assert.equal(graphUnitSize(9), 1);
  assert.equal(graphUnitSize(0), 1);
  assert.equal(graphUnitSize(0.4), 1);
  assert.equal(graphUnitSize(75_849), 10_000);
});

test('Y range: 0 inside, one step of padding past the lowest and highest line', () => {
  const a = graphVerticalAxis(-30, 250);
  assert.equal(a.unit, 50);
  assert.equal(a.min, -50);
  assert.equal(a.max, 300);
  assert.deepEqual(a.ticks, [-50, 0, 50, 100, 150, 200, 250, 300]);
  const b = graphVerticalAxis(10, 90);
  assert.equal(b.min, -10);
  assert.ok(b.ticks.includes(0));
});

test('X labels: multiples of the step, the hand count last, a close last multiple dropped', () => {
  assert.deepEqual(graphXTicks(300), [0, 50, 100, 150, 200, 250, 300]);
  assert.deepEqual(graphXTicks(310), [0, 50, 100, 150, 200, 250, 310]);
  assert.deepEqual(graphXTicks(305), [0, 50, 100, 150, 200, 250, 305]);
  assert.deepEqual(graphXTicks(0), [0]);
});

// Hand2Note's winnings graph: the high and low points start at the origin (hand 0, won 0) and
// move only on a strictly greater / lower value.
test('points of interest: the earliest strict high and low of the Won line, the origin when it never crosses 0', () => {
  const pts = [
    { hand: 1, won: 2 }, { hand: 2, won: 5 }, { hand: 3, won: -4 }, { hand: 4, won: 5 }, { hand: 5, won: -4 },
  ];
  assert.deepEqual(wonExtremes(pts), { max: { hand: 2, value: 5 }, min: { hand: 3, value: -4 } });
  // never above 0: the high stays at the origin
  assert.deepEqual(wonExtremes([{ hand: 1, won: -1 }, { hand: 2, won: -3 }]).max, { hand: 0, value: 0 });
  // never below 0: the low stays at the origin
  assert.deepEqual(wonExtremes([{ hand: 1, won: 0 }, { hand: 2, won: 3 }]).min, { hand: 0, value: 0 });
  // no hands
  assert.deepEqual(wonExtremes([]), { max: { hand: 0, value: 0 }, min: { hand: 0, value: 0 } });
});
