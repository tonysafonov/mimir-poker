/** Run: cd frontend && npx tsx --test tests/reports-catalog.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOWER_TAB_CAPTION } from '../src/lib/reports/catalog.ts';

test('Flop / Turn / River Hand and the calendar splits have captions', () => {
  assert.equal(LOWER_TAB_CAPTION.flop_hand, 'Flop Hand');
  assert.equal(LOWER_TAB_CAPTION.river_hand, 'River Hand');
  assert.equal(LOWER_TAB_CAPTION.rooms, 'Poker Rooms');
  assert.equal(LOWER_TAB_CAPTION.preflop_category, 'Preflop Hand Category');
  assert.equal(LOWER_TAB_CAPTION.sessions, 'Sessions');
});
