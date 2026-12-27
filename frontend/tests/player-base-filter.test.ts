/** Run: cd frontend && npx tsx --test tests/player-base-filter.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_BASE_FILTER, baseFilterParams, foundSummary, historyOf, isBaseFilterSet, pushHistory, rangeSections, redoHistory, undoHistory,
} from '../src/lib/players/base-filter.ts';
import { setPlayerFilterParams } from '../src/lib/api.ts';

test("Hand2Note's sections: Base Stats, then the session type's Winnings", () => {
  assert.deepEqual(rangeSections('cash').map((s) => s.fields.map((f) => f.label)), [
    ['Hands', 'VPIP', 'PFR', 'VPIP-PFR'], ['Won EV', 'bb/100 EV', 'Won from Hero']]);
  assert.deepEqual(rangeSections('tournament')[1].fields.map((f) => f.label), ['Chip EV', 'Tournaments']);
});

test('the draft as query parameters: open ends left out, From > To swapped, Hands From = min_hands', () => {
  const d = {
    ...EMPTY_BASE_FILTER,
    ranges: { hands: { from: '50', to: '' }, vpip: { from: '30', to: '20' }, gap: { from: '', to: '5,5' }, chip_ev_t: { from: '1', to: '' } },
    site: 'GGPoker', marker: '2', reg: 'fish' as const, excludeAlias: '7',
  };
  assert.deepEqual(baseFilterParams(d, 'cash'), {
    minHands: 50,
    filter: { vpip_min: 20, vpip_max: 30, gap_max: 5.5, site: 'GGPoker', marker: 2, reg: false, exclude_alias_id: 7 },
  });
  // the tournament winnings only for tournaments
  assert.equal(baseFilterParams(d, 'tournament').filter.chip_ev_t_min, 1);
  assert.equal(isBaseFilterSet(EMPTY_BASE_FILTER), false);
  assert.equal(isBaseFilterSet(d), true);
});

test('the filter as a query string: Fish is sent as reg=false, Reg as reg=true', () => {
  const qs = (f: Parameters<typeof setPlayerFilterParams>[1]) => {
    const sp = new URLSearchParams();
    setPlayerFilterParams(sp, f);
    return sp.toString();
  };
  assert.equal(qs({ reg: false }), 'reg=false');
  assert.equal(qs({ reg: true }), 'reg=true');
  // the draft's Fish pick reaches the request
  const fish = baseFilterParams({ ...EMPTY_BASE_FILTER, reg: 'fish' }, 'cash').filter;
  assert.equal(new URLSearchParams(qs(fish)).get('reg'), 'false');
  // exclude_heroes: false is the backend default and left out; unset values too
  assert.equal(qs({ exclude_heroes: false, site: undefined, vpip_min: 0 }), 'vpip_min=0');
  assert.equal(qs({ exclude_heroes: true }), 'exclude_heroes=true');
  assert.equal(qs(undefined), '');
});

test('summary: shortened counts (Numbers.Shorten)', () => {
  assert.equal(foundSummary(1, 1), '1 player, 1 hand found');
  assert.equal(foundSummary(1250, 44_500), '1.2k players, 44k hands found');
  assert.equal(foundSummary(999, 2_500_000), '999 players, 2.5m hands found');
});

test('selection undo / redo', () => {
  let h = historyOf<number[]>([]);
  h = pushHistory(h, [1]);
  h = pushHistory(h, [1, 2]);
  h = undoHistory(h);
  assert.deepEqual(h.present, [1]);
  h = redoHistory(h);
  assert.deepEqual(h.present, [1, 2]);
  h = undoHistory(undoHistory(h));
  assert.deepEqual(h.present, []);
  assert.equal(undoHistory(h), h);
  h = pushHistory(h, [3]);
  assert.deepEqual(h.future, []);
});
