/** Review tab layout (lib/review/layout.ts; docs/specs/MODERN-UI.md › Review): two columns from 960 px of content. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_TWO_COLUMNS_MIN_PX, reviewTwoColumns } from '../src/lib/review/layout.ts';

test('reviewTwoColumns: two columns from the threshold itself, one below it', () => {
  assert.equal(REVIEW_TWO_COLUMNS_MIN_PX, 960);
  assert.equal(reviewTwoColumns(960), true);
  assert.equal(reviewTwoColumns(959.5), false);
  // 1600 x 1000: about 1,050 px right of the list; 1280 x 800: about 740
  assert.equal(reviewTwoColumns(1050), true);
  assert.equal(reviewTwoColumns(740), false);
  assert.equal(reviewTwoColumns(0), false);
});
