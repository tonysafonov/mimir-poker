/**
 * The Field's strength groups and showdown words (lib/opponents/strength.ts). Spec:
 * docs/specs/FIELD.md §9.2 (the selection-bias note), §9.3 (the group table, colours), §9.4 (the
 * block's words), §16.1 (`SHOWDOWN_MIN_SHOWN`). Mimir Poker's own grouping: the expected values are
 * the spec's table, not the implementation.
 *
 * Run: cd frontend && npx tsx --test tests/field-strength.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HV_KEYS, hvColor } from '../src/lib/hv-color';
import {
  bandPct,
  callNeededText,
  categoriesByGroup,
  cohortWord,
  pctWithBand,
  postBucketInText,
  selectionBiasNote,
  showdownCohortLine,
  showdownSideWords,
  shownShare,
  strengthColor,
  strengthCountsText,
  strengthGroupOf,
  strengthReadable,
  strengthShares,
  SHOWDOWN_MIN_SHOWN,
  SHOWS_EVERY_SHOWDOWN_ROOMS,
  STRENGTH_GROUP_OF,
  STRENGTH_GROUP_WORDS,
} from '../src/lib/opponents/strength';
import { STRENGTH_GROUPS, type StrengthGroup } from '../src/lib/opponents/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.join(here, '../../backend/app');

/** FIELD.md §9.3, written out from the spec's table. */
const SPEC_TABLE: Record<StrengthGroup, { flopTurn: string[]; river: string[] }> = {
  nothing: { flopTurn: ['unpaired_ace', 'high_card'], river: ['nut_flush_blocker', 'busted_draw', 'unpaired_ace', 'high_card'] },
  draw: { flopTurn: ['combo_draw', 'flush_draw', 'open_draw', 'inside_draw'], river: [] },
  pair_below_top: { flopTurn: ['lower_pair', 'middle_pair'], river: ['lower_pair', 'middle_pair'] },
  top_pair: { flopTurn: ['top_pair', 'overpair'], river: ['top_pair', 'overpair'] },
  two_pair_plus: { flopTurn: ['full_house_plus', 'flush', 'straight', 'three_kind', 'two_pair'], river: ['full_house_plus', 'flush', 'straight', 'three_kind', 'two_pair'] },
  other: { flopTurn: ['other'], river: ['board_plays', 'other'] },
};

const zeroGroups = (): Record<StrengthGroup, number> => ({ nothing: 0, draw: 0, pair_below_top: 0, top_pair: 0, two_pair_plus: 0, other: 0 });

test('STRENGTH_GROUP_OF is the spec table (§9.3), every key of every street', () => {
  const expected: Record<string, StrengthGroup> = {};
  for (const g of STRENGTH_GROUPS) {
    for (const k of [...SPEC_TABLE[g].flopTurn, ...SPEC_TABLE[g].river]) {
      assert.ok(expected[k] === undefined || expected[k] === g, `${k} in two groups`);
      expected[k] = g;
    }
  }
  assert.deepEqual({ ...STRENGTH_GROUP_OF }, expected);
});

test('a shared board belongs to Other, missed draws to Nothing', () => {
  assert.deepEqual(HV_KEYS.filter((key) => strengthGroupOf(key) === 'other'), ['board_plays', 'other']);
  assert.equal(strengthGroupOf('no_such_key'), 'other');
  assert.equal(strengthGroupOf('busted_draw'), 'nothing');
  assert.equal(strengthGroupOf('combo_draw'), 'draw');
  assert.equal(strengthGroupOf('lower_pair'), 'pair_below_top');
});

test('the backend hand categories agree with the Field grouping', () => {
  const src = fs.readFileSync(path.join(backendDir, 'hand_value.py'), 'utf8');
  const rows = [...src.matchAll(/\bCategory\("(\w+)", "[^"]+", "#\w+", "(\w+)"/g)];
  const backend = Object.fromEntries(rows.map(([, key, group]) => [key, group]));
  assert.deepEqual({ ...backend, other: 'other' }, STRENGTH_GROUP_OF);
});

test('group colours are the hand-value tokens of §9.3', () => {
  assert.equal(strengthColor('nothing'), hvColor('high_card'));
  assert.equal(strengthColor('draw'), hvColor('flush_draw'));
  assert.equal(strengthColor('pair_below_top'), hvColor('middle_pair'));
  assert.equal(strengthColor('top_pair'), hvColor('top_pair'));
  assert.equal(strengthColor('two_pair_plus'), hvColor('two_pair'));
  assert.equal(strengthColor('other'), hvColor('other'));
});

test('group words (§9.3, §18)', () => {
  assert.deepEqual(STRENGTH_GROUP_WORDS, {
    nothing: 'Nothing',
    draw: 'A draw',
    pair_below_top: 'Pair below top',
    top_pair: 'Top pair or overpair',
    two_pair_plus: 'Two pair or better',
    other: 'Other',
  });
});

test('strengthShares: every group in order, shares add to 100, Wilson bands hold the share', () => {
  const groups = { ...zeroGroups(), nothing: 30, top_pair: 50, two_pair_plus: 20 };
  const shares = strengthShares(groups, 100);
  assert.deepEqual(shares.map((s) => s.group), [...STRENGTH_GROUPS]);
  assert.ok(Math.abs(shares.reduce((a, s) => a + (s.share ?? 0), 0) - 100) < 1e-9);
  const nothing = shares[0];
  assert.equal(nothing.count, 30);
  assert.ok(Math.abs((nothing.share ?? 0) - 30) < 1e-9);
  assert.ok(nothing.ci && nothing.ci[0] < 30 && nothing.ci[1] > 30);
  // a zero group still has an interval (Wilson is not zero-width at 0%)
  const draw = shares[1];
  assert.equal(draw.share, 0);
  assert.ok(draw.ci && draw.ci[0] < 1e-9 && draw.ci[1] > 0);
});

test('strengthShares: nothing shown gives null shares; a missing group counts 0', () => {
  const none = strengthShares(zeroGroups(), 0);
  assert.ok(none.every((s) => s.share === null && s.ci === null));
  const partial = strengthShares({ top_pair: 5 }, 5);
  assert.equal(partial.find((s) => s.group === 'top_pair')?.share, 100);
  assert.equal(partial.find((s) => s.group === 'nothing')?.count, 0);
});

test('SHOWDOWN_MIN_SHOWN = 20 (§16.1): under it the bar is replaced by counts', () => {
  assert.equal(SHOWDOWN_MIN_SHOWN, 20);
  assert.equal(strengthReadable(19), false);
  assert.equal(strengthReadable(20), true);
  assert.equal(strengthCountsText({ ...zeroGroups(), nothing: 3, top_pair: 5 }), 'Nothing 3 · Top pair or overpair 5');
  assert.equal(strengthCountsText(zeroGroups()), 'None shown');
});

test('categoriesByGroup: categories under their group, most shown first, zeros left out', () => {
  const by = categoriesByGroup({ high_card: 4, unpaired_ace: 9, top_pair: 3, other: 1, lower_pair: 0 });
  assert.deepEqual(by.nothing.map((c) => [c.key, c.count]), [['unpaired_ace', 9], ['high_card', 4]]);
  assert.equal(by.nothing[0].label, 'Ace high');
  assert.deepEqual(by.top_pair.map((c) => c.key), ['top_pair']);
  assert.deepEqual(by.pair_below_top, []);
  assert.deepEqual(by.other.map((c) => c.key), ['other']);
  assert.deepEqual(Object.keys(by), [...STRENGTH_GROUPS]);
});

test('shownShare: "shown N% of M", its interval, calls on the callers side, none without bets', () => {
  const s = shownShare({ bets: 412, shown: 157 });
  assert.equal(s.text, 'shown 38% of 412 bets');
  assert.ok(s.value !== null && Math.abs(s.value - 38.106) < 0.01);
  assert.ok(s.ci && s.ci[0] < 38.1 && s.ci[1] > 38.1);
  assert.match(s.hint ?? '', /^Shown 38% \[\d+–\d+\] of 412 bets/);
  assert.equal(shownShare({ bets: 1, shown: 1 }).text, 'shown 100% of 1 bet');
  assert.equal(shownShare({ bets: 50, shown: 10 }, 'calls').text, 'shown 20% of 50 calls');
  assert.deepEqual(shownShare({ bets: 0, shown: 0 }), { value: null, ci: null, text: null, hint: null });
});

test('callNeededText: the band, one number when both ends round the same, null without a band', () => {
  assert.equal(callNeededText({ call_needed: [23.2, 28.9] }), 'A call needs ≥ 23–29% bluffs');
  assert.equal(callNeededText({ call_needed: [25.1, 25.4] }), 'A call needs ≥ 25% bluffs');
  assert.equal(callNeededText({ call_needed: null }), null);
});

test('bandPct and pctWithBand', () => {
  assert.equal(bandPct([38.4, 44.4]), '38–44%');
  assert.equal(pctWithBand(57.2, [53.1, 61.2]), '57% [53–61]');
  assert.equal(pctWithBand(57.2, null), '57%');
});

test('the selection-bias note: always, the muck sentence only with a room other than GG Network (§9.2)', () => {
  const base = 'Only called bets show their cards: bets that won at once never do, and a turn bet or call shows only when the player reached showdown. This is what was shown, not what they bet or called with.';
  const muck = 'Rooms other than GG Network may hide a losing hand.';
  assert.deepEqual([...SHOWS_EVERY_SHOWDOWN_ROOMS], ['GG Network']);
  assert.equal(selectionBiasNote([]), base);
  assert.equal(selectionBiasNote(['GG Network']), base);
  assert.equal(selectionBiasNote(['GG Network', 'PokerStars']), `${base} ${muck}`);
  assert.equal(selectionBiasNote(['Winamax']), `${base} ${muck}`);
});

test('side words name the target when it is not the hero (§2.8, §9.4)', () => {
  assert.deepEqual(showdownSideWords('bettors', null), { field: 'Against everyone', vs_me: 'When you called' });
  assert.deepEqual(showdownSideWords('callers', null), { field: 'Against everyone', vs_me: 'What they called you with' });
  assert.equal(showdownSideWords('bettors', 'Villain').vs_me, 'When Villain called');
  assert.equal(showdownSideWords('callers', 'Villain').vs_me, 'What they called Villain with');
});

test('the cohort line names the bettor or the caller cohort; none in tournaments (§3.1, §3.3)', () => {
  assert.equal(showdownCohortLine('bettors', 'all', false), 'Bettors: All opponents');
  assert.equal(showdownCohortLine('callers', 'fish', false), 'Callers: Fish');
  assert.equal(showdownCohortLine('bettors', 'reg', true), null);
  assert.equal(cohortWord('untyped'), 'No type');
  assert.equal(cohortWord('reg'), 'Regs');
  assert.equal(cohortWord('all'), 'All opponents');
});

test('bucket words inside a sentence', () => {
  assert.equal(postBucketInText('bet_50_70'), '>50–70% pot');
  assert.equal(postBucketInText('bet_gt_150'), '>150% pot');
  assert.equal(postBucketInText('no_room'), 'All-in / short');
});
