/**
 * Tests for the Field tab's Names model (lib/opponents/model.ts; docs/specs/FIELD.md §14.1, §14.3,
 * §14.6): the list's rows, classes (Fish / Reg / No type) and notes, the type filter, the not-readable
 * state's date scope, the panel's header words and the sizes tables' shares.
 * Run: cd frontend && npx tsx --test tests/modern-opponents.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushStep, EMPTY_FILTER } from '../src/lib/modern/filter';
import { findPreset, presetDateStep, stepLabel } from '../src/lib/reports/steps';
import type { SplitRow } from '../src/lib/reports/types';
import type { NameAnswerCell, NameCard, NameSizeCell } from '../src/lib/opponents/types';
import { RESPONSE_MIN_BETS, RESPONSE_THIN_BETS } from '../src/lib/opponents/responses.ts';

import {
  MARKER_SOURCE_WORDS, NO_MARKER_VALUE, OPPONENT_PLENTY_HANDS, OPPONENT_SOME_HANDS, OPPONENT_SPLIT_MAX_HANDS, TOURNAMENT_MARKERS_LINE, answerRows,
  betRows, cardTypeText, classConfidence, columnWords, currentPick, dateScopeStep, filterOpponents, isNameFilter, listReadable,
  loadErrorWords, manualMarkerValue, markerSortValue, markerSourceHint, matchesNameFilter, nameFilterHint, nameFilterItems, nameUnstoredLine,
  namesFoldedByDefault, namesGgLine, noHandsLine, notReadableLine, opponentSample, opponentTarget, resolveNameFilter, rowCohort, rowsOfSplit,
  sampleCounts, sizeShare, splitRowsUntyped, splitRowsWithoutCohort, styleWord, unstableRooms, withOpponentStep, signedChipsCell, wonFromYou, type OpponentRow,
} from '../src/lib/opponents/model.ts';

const splitRow = (id: number, username: string, hands: number, reg?: boolean | null): SplitRow => ({
  key: String(id), caption: username, filter: { k: 'with', player_id: 1 }, values: { hands, vpip: 20 },
  player: reg === undefined ? { id, username } : { id, username, reg },
});
const row = (id: number, name: string, hands: number, type: OpponentRow['type'], extra: Partial<OpponentRow> = {}): OpponentRow => ({
  key: String(id), id, name, type, cohort: null, marker: null, markerSource: null, note: null, hands, values: {}, ...extra,
});
// The two classes as the backend sends them (app/config_sections.py DEFAULT_MARKERS)
const FISH_MARKER = { id: 1, name: 'Fish', color: 'tag-3' as const };
const REG_MARKER = { id: 2, name: 'Reg', color: 'tag-7' as const };

test('a picked name reads its row in the list on screen, and leaves with it', () => {
  const old = rowsOfSplit([splitRow(7, 'v', 120)], undefined, 'cash')[0];
  const now = rowsOfSplit([splitRow(7, 'v', 40)], undefined, 'cash');
  const pick = { row: old, session: 'cash' as const };
  assert.equal(currentPick(pick, now, 'cash')?.hands, 40);
  assert.equal(currentPick(pick, [], 'cash'), null);
  assert.equal(currentPick(pick, now, 'tournament'), null);
  assert.equal(currentPick(null, now, 'cash'), null);
});

test('the names list is read up to the limit, never above it', () => {
  assert.equal(listReadable(0), true);
  assert.equal(listReadable(OPPONENT_SPLIT_MAX_HANDS), true);
  assert.equal(listReadable(OPPONENT_SPLIT_MAX_HANDS + 1), false);
});

test('opponentSample: boundaries', () => {
  assert.equal(opponentSample(0), 'few');
  assert.equal(opponentSample(OPPONENT_SOME_HANDS - 1), 'few');
  assert.equal(opponentSample(OPPONENT_SOME_HANDS), 'some');
  assert.equal(opponentSample(OPPONENT_PLENTY_HANDS - 1), 'some');
  assert.equal(opponentSample(OPPONENT_PLENTY_HANDS), 'plenty');
});

test('rowsOfSplit: the row says its type, whatever the regs list', () => {
  const rows = rowsOfSplit([splitRow(5, 'a', 30, true), splitRow(6, 'b', 2, false), splitRow(7, 'c', 2, null)], { ids: [], total: 13_427 }, 'cash');
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.hands, r.type]), [[5, 'a', 30, 'reg'], [6, 'b', 2, 'fish'], [7, 'c', 2, null]]);
  // a reg beyond the first 1,000 ids of GET /api/players/ids is still a reg, a fish still a fish
  assert.equal(rowsOfSplit([splitRow(9, 'z', 3, false)], undefined, 'tournament')[0].type, 'fish');
});

test('splitRowsUntyped: only rows from a server that sends no type need the regs list', () => {
  assert.equal(splitRowsUntyped([splitRow(5, 'a', 30, true), splitRow(6, 'b', 2, null)]), false);
  assert.equal(splitRowsUntyped([splitRow(5, 'a', 30)]), true);
  assert.equal(splitRowsUntyped([]), false);
});

test('rowsOfSplit without a type: a cash name outside a complete reg list is Fish', () => {
  const rows = rowsOfSplit([splitRow(5, 'a', 30), splitRow(6, 'b', 2)], { ids: [5], total: 1 }, 'cash');
  assert.deepEqual(rows.map((r) => r.type), ['reg', 'fish']);
});

test('rowsOfSplit without a type: none while the regs are unknown or the list was cut', () => {
  assert.equal(rowsOfSplit([splitRow(6, 'b', 2)], undefined, 'cash')[0].type, null);
  const cut = rowsOfSplit([splitRow(5, 'a', 30), splitRow(6, 'b', 2)], { ids: [5], total: 1500 }, 'cash');
  assert.deepEqual(cut.map((r) => r.type), ['reg', null]);
  const tour = rowsOfSplit([splitRow(5, 'a', 30), splitRow(6, 'b', 2)], { ids: [5], total: 1 }, 'tournament');
  assert.deepEqual(tour.map((r) => r.type), ['reg', null]);
});

test('rowsOfSplit: rows without a player are left out', () => {
  assert.deepEqual(rowsOfSplit([{ ...splitRow(5, 'a', 30), player: undefined }], { ids: [], total: 0 }, 'cash'), []);
});

test('filterOpponents (an older backend without cohorts): name search and Reg / Fish by the rule\'s verdict', () => {
  const rows = [row(1, 'BigFish99', 10, 'fish'), row(2, 'BigReg', 10, 'reg'), row(3, 'other', 10, null)];
  assert.deepEqual(filterOpponents(rows, 'big', 'all').map((r) => r.id), [1, 2]);
  assert.deepEqual(filterOpponents(rows, 'big', 'reg').map((r) => r.id), [2]);
  assert.deepEqual(filterOpponents(rows, '', 'fish').map((r) => r.id), [1]);
  assert.deepEqual(filterOpponents(rows, '', 'all').length, 3);
});

test('sampleCounts: few samples are not readable', () => {
  assert.deepEqual(sampleCounts([{ hands: OPPONENT_SOME_HANDS }, { hands: 3 }]), { total: 2, readable: 1 });
  assert.deepEqual(sampleCounts([]), { total: 0, readable: 0 });
});

test('unstableRooms: GGPoker by either name, once; other rooms and blanks are not listed', () => {
  assert.deepEqual(unstableRooms(['GGPoker', 'GG Network', 'PokerStars', null, '']), ['GG Network']);
  assert.deepEqual(unstableRooms(['PokerStars']), []);
  assert.deepEqual(unstableRooms([]), []);
});

test('names start folded only when every room hides them', () => {
  assert.equal(namesFoldedByDefault(['GGPoker']), true);
  assert.equal(namesFoldedByDefault(['GGPoker', 'PokerStars']), false);
  assert.equal(namesFoldedByDefault(['PokerStars']), false);
  // nothing known yet (heroes loading): open, as a room with stable names
  assert.equal(namesFoldedByDefault([]), false);
});

test('styleWord: unknown style, or a name with few hands, has no word', () => {
  assert.equal(styleWord('TAG', OPPONENT_SOME_HANDS), 'Tight aggressive');
  assert.equal(styleWord('TAG', OPPONENT_SOME_HANDS - 1), null);
  assert.equal(styleWord('UNK', 5000), null);
  assert.equal(styleWord(undefined, 5000), null);
});

test('withOpponentStep: a named pill, and one such step in the filter', () => {
  const first = withOpponentStep({ id: 7, name: 'abc' });
  assert.equal(stepLabel(first), 'With abc');
  const f = pushStep(pushStep(EMPTY_FILTER, first), withOpponentStep({ id: 8, name: 'def' }));
  assert.deepEqual(f.steps.map((s) => stepLabel(s)), ['With def']);
});

test('opponentTarget: a player target', () => {
  assert.deepEqual(opponentTarget({ id: 7, name: 'abc' }, 'GGPoker'), { kind: 'player', id: 7, username: 'abc', site: 'GGPoker' });
});

test("columnWords: our captions for the split's columns, the split's own for the rest", () => {
  assert.equal(columnWords({ id: 'won_from_user', caption: 'Won From User' }).caption, 'Won from you');
  assert.match(columnWords({ id: 'won_from_user', caption: 'Won From User' }).hint, /Plus: he took money from you/);
  assert.equal(columnWords({ id: 'ag', caption: 'Aggression' }).caption, 'Aggression');
  assert.deepEqual(columnWords({ id: 'chipev_t', caption: 'ChipEV/T' }), { caption: 'ChipEV/T', hint: 'ChipEV/T' });
});

test('loadErrorWords: words, never the raw body', () => {
  const raw = new Error('Reports /split failed: {"detail":[{"type":"missing","loc":["body","chain"]}]}');
  assert.doesNotMatch(loadErrorWords(raw), /detail|\{/);
  assert.match(loadErrorWords(new Error("The field's numbers failed: 404 Not Found")), /restart/);
  assert.match(loadErrorWords(new TypeError('Failed to fetch')), /did not answer/);
  assert.match(loadErrorWords(new Error('x: 422 Unprocessable Entity')), /filter/);
  assert.match(loadErrorWords('weird'), /Try again/);
});

// ── v2: cohorts, markers, notes (§14.1) ─────────────────────────────────────────────────────

const splitRow2 = (id: number, player: Partial<NonNullable<SplitRow['player']>>): SplitRow => ({
  key: String(id), caption: `p${id}`, filter: { k: 'with', player_id: id }, values: { hands: 12 },
  player: { id, username: `p${id}`, ...player },
});

test('rowsOfSplit carries the cohort, the marker and its source, and the note summary', () => {
  const note = { count: 2, latest: { text: 'calls light', updated_at: '2026-11-01T10:00:00' } };
  // the reg rule calls him a fish, his Reg rule match makes him a Reg
  const [r] = rowsOfSplit([splitRow2(5, { reg: false, cohort: 'reg', marker: REG_MARKER, marker_source: 'rule', note })], undefined, 'cash');
  assert.equal(r.type, 'fish');
  assert.equal(r.cohort, 'reg');
  assert.deepEqual(r.marker, REG_MARKER);
  assert.equal(r.markerSource, 'rule');
  assert.deepEqual(r.note, note);
  // an older backend: none of them
  const [old] = rowsOfSplit([splitRow2(6, { reg: true })], undefined, 'cash');
  assert.deepEqual([old.cohort, old.marker, old.markerSource, old.note], [null, null, null, null]);
});

test('splitRowsWithoutCohort: the fallback is needed only for rows without a cohort', () => {
  assert.equal(splitRowsWithoutCohort([splitRow2(1, { reg: true, cohort: 'reg' })]), false);
  assert.equal(splitRowsWithoutCohort([splitRow2(1, { reg: true })]), true);
  assert.equal(splitRowsWithoutCohort([]), false);
});

test('rowCohort: the backend\'s cohort, else Reg / Fish by the verdict, no verdict = No type', () => {
  assert.equal(rowCohort({ cohort: 'untyped', type: 'fish' }), 'untyped');
  assert.equal(rowCohort({ cohort: null, type: 'fish' }), 'fish');
  assert.equal(rowCohort({ cohort: null, type: 'reg' }), 'reg');
  assert.equal(rowCohort({ cohort: null, type: null }), 'untyped');
});

test('type filter: Reg, Fish and No type on the rows\' class, whatever the reg rule\'s verdict', () => {
  const rows = [
    row(1, 'a', 500, 'fish', { cohort: 'fish', marker: FISH_MARKER, markerSource: 'type' }),
    row(2, 'b', 3, 'fish', { cohort: 'untyped' }),
    row(3, 'c', 900, 'reg', { cohort: 'reg', marker: REG_MARKER, markerSource: 'rule' }),
    row(4, 'd', 0, null, { cohort: 'untyped' }),
    // set by hand: a Fish whatever the reg rule says
    row(5, 'e', 40, 'reg', { cohort: 'fish', marker: FISH_MARKER, markerSource: 'manual' }),
  ];
  assert.deepEqual(filterOpponents(rows, '', 'fish').map((r) => r.id), [1, 5]);
  assert.deepEqual(filterOpponents(rows, '', 'untyped').map((r) => r.id), [2, 4]);
  assert.deepEqual(filterOpponents(rows, '', 'reg').map((r) => r.id), [3]);
  assert.deepEqual(filterOpponents(rows, '', 'all').map((r) => r.id), [1, 2, 3, 4, 5]);
  // reg + fish + no type = all
  const parts = (['reg', 'fish', 'untyped'] as const).flatMap((c) => filterOpponents(rows, '', c).map((r) => r.id)).sort();
  assert.deepEqual(parts, [1, 2, 3, 4, 5]);
  assert.equal(matchesNameFilter({ cohort: null, type: 'fish' }, 'fish'), true);
});

test('type filter values: All and the three classes; a retired marker filter falls back to All', () => {
  assert.equal(isNameFilter('all') && isNameFilter('untyped') && isNameFilter('reg') && isNameFilter('fish'), true);
  assert.equal(isNameFilter('marker:1') || isNameFilter('marker:x') || isNameFilter('unknown') || isNameFilter(''), false);
  const items = nameFilterItems();
  assert.deepEqual(items.map((i) => i.value), ['all', 'reg', 'fish', 'untyped']);
  assert.deepEqual(items.map((i) => i.label), ['All types', 'Reg', 'Fish', 'No type']);
  // Reg and Fish carry their classes' swatches: the Field's type tokens
  assert.deepEqual(items.map((i) => i.dot), [null, 'bg-chart-reg', 'bg-chart-fish', null]);
  assert.equal(resolveNameFilter('marker:9', items), 'all');
  assert.equal(resolveNameFilter('untyped', items), 'untyped');
  assert.match(nameFilterHint(false, 50), /set by hand, by a rule of yours, or by your reg rule/);
});

test('older backend without cohorts: the filter says short names may show as Fish', () => {
  assert.equal(nameFilterHint(true, 50), 'Names under 50 hands may show as Fish here.');
  assert.match(nameFilterHint(true, null), /may show as Fish/);
  assert.doesNotMatch(nameFilterHint(false, 50), /Fish here/);
});

test('classes set by hand: only Fish (1) and Reg (2); source words and tooltips', () => {
  assert.equal(manualMarkerValue('1'), '1');
  assert.equal(manualMarkerValue(' 2 '), '2');
  // a retired marker id or an old colour name sets none
  assert.equal(manualMarkerValue('4'), NO_MARKER_VALUE);
  assert.equal(manualMarkerValue('red'), NO_MARKER_VALUE);
  assert.equal(manualMarkerValue(''), NO_MARKER_VALUE);
  assert.equal(manualMarkerValue(null), NO_MARKER_VALUE);
  assert.deepEqual(MARKER_SOURCE_WORDS, { manual: 'Set by hand', rule: 'By your rule', type: 'By the reg rule' });
  assert.equal(markerSourceHint(REG_MARKER, 'rule'), 'Reg: your Reg rule matches him.');
  assert.match(markerSourceHint(FISH_MARKER, 'type'), /your reg rule/);
  assert.match(markerSourceHint(FISH_MARKER, 'manual'), /set by hand/);
  assert.equal(markerSourceHint(FISH_MARKER, null), 'Fish');
  assert.ok(markerSortValue(FISH_MARKER) < markerSortValue(REG_MARKER));
  assert.ok(markerSortValue(REG_MARKER) < markerSortValue(null));
});

test('the GG line once for the part; the tournament line', () => {
  assert.equal(namesGgLine([]), null);
  assert.equal(namesGgLine(['GG Network']), "GG Network changes names every session or two: a name's numbers describe that name only, and most have few hands.");
  assert.equal(TOURNAMENT_MARKERS_LINE, 'Fish and Reg from cash hands.');
});

test('not readable: v1\'s line with the counts, and Today / This week as the date presets\' own steps', () => {
  assert.match(notReadableLine(12_345), /up to 5,000 hands.*holds 12,345/);
  const now = new Date(2026, 10, 12, 15, 0);
  assert.deepEqual(dateScopeStep('today', now), presetDateStep(findPreset('today', now)!, now));
  assert.deepEqual(dateScopeStep('week', now), presetDateStep(findPreset('week', now)!, now));
  const today = dateScopeStep('today', now);
  assert.equal(today?.k, 'date');
  assert.equal((today as { preset?: string }).preset, 'today');
});

// ── The panel's header (§14.3) ──────────────────────────────────────────────────────────────

const card = (extra: Partial<NameCard> = {}): NameCard => ({
  id: 7, username: 'v', site_id: 1, site: 'GG Network', unstable_name: true, is_hero: false, hands: 40, first_seen: null, last_seen: null,
  reg: false, cohort: 'untyped', marker: null, marker_source: null, color_tag: null, stats: null, hands_with_you: 40, won_from_you: 12.4,
  won_from_you_ci: [-3.1, 27.9], won_from_you_unit: 'money', notes: { count: 0, latest: null }, ...extra,
});

test('type text: the class, where it came from unless the reg rule, and why No type', () => {
  // the reg rule calls a short name fish: No type, with the reason
  assert.equal(cardTypeText(card(), 50), 'No type (under 50 hands)');
  assert.match(cardTypeText(card(), null), /too few hands/);
  assert.equal(cardTypeText(card({ reg: null, cohort: 'untyped' }), 50), 'No type');
  // the reg rule's own verdict: the word alone
  assert.equal(cardTypeText(card({ cohort: 'fish', marker: FISH_MARKER, marker_source: 'type' }), 50), 'Fish');
  assert.equal(cardTypeText(card({ reg: true, cohort: 'reg', marker: REG_MARKER, marker_source: 'type' }), 50), 'Reg');
  // set by hand or by a rule of yours: said, whatever the reg rule's verdict
  assert.equal(cardTypeText(card({ cohort: 'reg', marker: REG_MARKER, marker_source: 'manual', color_tag: '2' }), 50), 'Reg · set by hand');
  assert.equal(cardTypeText(card({ cohort: 'fish', marker: FISH_MARKER, marker_source: 'rule' }), 50), 'Fish · by your rule');
});

test('won from you: money with its interval and the shared hands; none for a hero', () => {
  const cash = wonFromYou(card(), 'cash');
  assert.equal(cash?.label, 'Won from you');
  assert.deepEqual([cash?.text, cash?.band, cash?.note], ['+$12.40', '[-$3.10 to +$27.90]', 'over 40 shared hands']);
  assert.equal(wonFromYou(card({ hands_with_you: 1, won_from_you_ci: null }), 'cash')?.note, 'over 1 shared hand');
  assert.equal(wonFromYou(card({ hands_with_you: 1, won_from_you_ci: null }), 'cash')?.band, null);
  assert.equal(wonFromYou(card({ is_hero: true }), 'cash'), null);
  // a card from before won_from_you_unit (the landing demo) has no tournament number
  const old: Partial<NameCard> = card({ won_from_you: null });
  delete old.won_from_you_unit;
  assert.equal(wonFromYou(old as NameCard, 'tournament')?.note, 'Counted in cash hands only.');
  assert.equal(wonFromYou(card({ hands_with_you: 0, won_from_you: null, won_from_you_ci: null }), 'cash')?.note, 'No hands with you.');
});

test('won from you in tournaments (§14.3): chips, with the chips label, as the names list column', () => {
  const chips = wonFromYou(card({ won_from_you: 11297, won_from_you_ci: [-2400.4, 24994.6], won_from_you_unit: 'chips', hands_with_you: 812 }), 'tournament');
  assert.equal(chips?.label, 'Won from you, chips');
  assert.equal(chips?.text, '+11,297');
  assert.equal(chips?.band, '[-2,400 to +24,995]');
  assert.equal(chips?.note, 'over 812 shared hands');
  assert.match(chips?.hint ?? '', /tournament hand/);
  const none = wonFromYou(card({ won_from_you: null, won_from_you_ci: null, won_from_you_unit: 'chips', hands_with_you: 0 }), 'tournament');
  assert.equal(none?.note, 'No hands with you.');
  assert.equal(none?.label, 'Won from you, chips');
  // the list column's hint no longer sends the reader to a cash-only panel
  assert.doesNotMatch(columnWords({ id: 'won_from_user', caption: 'Won from you' }, 'tournament').hint, /cash/);
});

test('names list money columns in chips (§14.1): signed like the panel and the cash columns', () => {
  assert.equal(signedChipsCell(1496, '1.5k'), '+1.5k');
  assert.equal(signedChipsCell(110, '110'), '+110');
  assert.equal(signedChipsCell(-18000, '-18k'), '-18k');
  assert.equal(signedChipsCell(0, '0'), '0');
  assert.equal(signedChipsCell(0.3, '0'), '0');
});

test('no hands of the session type', () => {
  assert.equal(noHandsLine('cash'), 'No cash hands of this name in this database.');
  assert.equal(noHandsLine('tournament'), 'No tournament hands of this name in this database.');
});

// ── What he showed by size (§14.6) ──────────────────────────────────────────────────────────

test(`sizes: a share shows only as its count under ${RESPONSE_MIN_BETS}, faint under ${RESPONSE_THIN_BETS}, "--" without a sample`, () => {
  const under = sizeShare({ hits: 3, opps: RESPONSE_MIN_BETS - 1, pct: 33.3, ci: [12, 65] }, RESPONSE_MIN_BETS - 1);
  assert.equal(under.text, '3');
  assert.equal(under.faint, true);
  assert.match(under.hint ?? '', /3 of 9: too few/);
  const thin = sizeShare({ hits: 5, opps: RESPONSE_MIN_BETS, pct: 50, ci: [24, 76] }, RESPONSE_MIN_BETS);
  assert.equal(thin.text, '50% [24–76]');
  assert.equal(thin.faint, true);
  const full = sizeShare({ hits: 30, opps: RESPONSE_THIN_BETS, pct: 60, ci: [46, 72] }, RESPONSE_THIN_BETS);
  assert.equal(full.faint, false);
  assert.deepEqual(sizeShare(null, 0), { text: '--', faint: true, hint: null });
  assert.equal(sizeShare({ hits: 0, opps: 0, pct: null, ci: null }, 0).text, '--');
});

test('sizes: the rows are the sizes with bets / answers, the total apart', () => {
  const groups = { nothing: 0, draw: 0, pair_below_top: 0, top_pair: 0, two_pair_plus: 0, other: 0 };
  const bet = (bucket: NameSizeCell['bucket'], bets: number): NameSizeCell => ({ bucket, bets, all_fold: null, called: 0, shown: 0, groups });
  const ans = (bucket: NameAnswerCell['bucket'], faced: number): NameAnswerCell => ({ bucket, faced, fold: null, call: null, raise: null });
  assert.deepEqual(betRows([bet('bet_le_35', 0), bet('bet_50_70', 4), bet('all', 4)]).map((c) => c.bucket), ['bet_50_70']);
  assert.deepEqual(answerRows([ans('bet_35_50', 2), ans('no_room', 0), ans('all', 2)]).map((c) => c.bucket), ['bet_35_50']);
  assert.equal(nameUnstoredLine(0), null);
  assert.match(nameUnstoredLine(1200) ?? '', /1,200 of his hands are not counted yet/);
});

test('copy: no verdict words', () => {
  for (const w of [TOURNAMENT_MARKERS_LINE, notReadableLine(9000), markerSourceHint(FISH_MARKER, 'type'), namesGgLine(['GG Network']) ?? '']) {
    assert.doesNotMatch(w, /exploit|leak|mistake|\bshould\b|old read/i);
  }
});

// ── The classes' names (lib/config/marker-name.ts, §14.5) ─────────────────────────────────

test('the classes read in the interface language; another name shows as sent', async () => {
  const { markerName, hasSeededName, SEEDED_MARKER_NAMES } = await import('../src/lib/config/marker-name');
  const { installLocale } = await import('../src/lib/i18n');
  const { default: ru } = await import('../src/lib/i18n/ru');
  // the backend's DEFAULT_MARKERS (app/config_sections.py)
  assert.deepEqual(SEEDED_MARKER_NAMES, { 1: 'Fish', 2: 'Reg' });
  assert.equal(markerName({ id: 1, name: 'Fish' }), 'Fish');
  installLocale('ru', ru);
  try {
    assert.equal(markerName({ id: 1, name: 'Fish' }), 'Фиш');
    assert.equal(markerName({ id: 2, name: 'Reg' }), 'Рег');
    // renamed: as typed, also when typed in English
    assert.equal(markerName({ id: 1, name: 'Whale' }), 'Whale');
    assert.equal(markerName({ id: 2, name: 'Regs' }), 'Regs');
    // a marker of the user's own that happens to be called Fish: his words
    assert.equal(markerName({ id: 5, name: 'Fish' }), 'Fish');
    assert.equal(hasSeededName({ id: 5, name: 'Fish' }), false);
    assert.equal(markerName({ name: 'Fish' }), 'Fish');
    // the words built from a marker carry the shown name
    assert.match(markerSourceHint({ id: 2, name: 'Reg', color: 'tag-7' }, 'rule'), /Рег/);
    assert.match(markerSourceHint({ id: 2, name: 'Reg', color: 'tag-7' }, 'manual'), /Рег/);
    assert.match(markerSourceHint(FISH_MARKER, 'type'), /^Фиш: /);
  } finally {
    installLocale('en', {});
  }
});

test('class confidence uses only the automatic 6-max sample', () => {
  const value = (n: number) => classConfidence({ marker_source: 'type', six_max_hands: n });
  assert.equal(value(9), null);
  assert.equal(value(10), 'Low confidence');
  assert.equal(value(49), 'Low confidence');
  assert.equal(value(50), 'Medium confidence');
  assert.equal(value(99), 'Medium confidence');
  assert.equal(value(100), 'High confidence');
  assert.equal(classConfidence({ marker_source: 'type' }), null);
  assert.equal(classConfidence({ marker_source: 'type', six_max_hands: null }), null);
  for (const marker_source of ['manual', 'rule', null] as const) {
    assert.equal(classConfidence({ marker_source, six_max_hands: 200 }), null);
  }
});
