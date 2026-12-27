/**
 * The comparison's band on the Results graph.
 * Run: cd frontend && npx tsx --test tests/compare-band.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPARE_BAND_MIN_HANDS, compareBand, thinBandNote } from '../src/lib/results/compare-band.ts';


const variance = (n: number) => ({ sd_bb: 9, sd_bb100: 90, winrate_bb100: 4, ci_lower_bb100: 1.5, ci_upper_bb100: 6.5, n });

test('the band is the comparison interval, with the source in its label', () => {
  assert.deepEqual(compareBand('Previous period', variance(COMPARE_BAND_MIN_HANDS)), {
    label: 'Previous period, 95% band', lo_bb100: 1.5, hi_bb100: 6.5,
  });
});

test('no band under the minimum, or without variance', () => {
  assert.equal(compareBand('Previous period', variance(COMPARE_BAND_MIN_HANDS - 1)), null);
  assert.equal(compareBand('Previous period', null), null);
});

test('the note names the source and the minimum', () => {
  assert.equal(thinBandNote('Before New sizing'), 'Before New sizing: under 500 hands, no band');
});
