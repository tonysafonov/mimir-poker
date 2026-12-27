/**
 * Databases › Damaged hands: what the repair switch does and when the panel shows (lib/damaged-hands.ts).
 * Run: cd frontend && npx tsx --test tests/damaged-hands.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noDamage, repairSwitchEffect } from '../src/lib/damaged-hands';

test('switching on repairs the repairable hands; switching off puts the repaired ones back', () => {
  assert.equal(repairSwitchEffect({ repair_enabled: false, repairable_count: 49, repaired_count: 0 }), 49);
  assert.equal(repairSwitchEffect({ repair_enabled: true, repairable_count: 0, repaired_count: 74 }), 74);
});

test('the panel hides only when no hand is refused or repaired', () => {
  assert.equal(noDamage({ refused_count: 0, repaired_count: 0 }), true);
  assert.equal(noDamage({ refused_count: 3, repaired_count: 0 }), false);
  assert.equal(noDamage({ refused_count: 0, repaired_count: 2 }), false);
});
