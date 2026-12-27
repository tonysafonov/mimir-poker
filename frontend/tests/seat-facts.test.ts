/**
 * The replayer's seat facts, pure (lib/players/seat-facts.ts, lib/players/seat-facts-api.ts;
 * docs/specs/FIELD.md §15.1): which players a hand asks about (minus the hero accounts, at most 10,
 * none on a shared hand), the seat line "24 / 18 · 312" (cash only, faint under SEAT_THIN_HANDS, the
 * intervals in its tooltip), the tournament rule, the popover's numbers, the note tooltip with its
 * date, the label above the table, the Names link, the query key, and the strip under each seat
 * (it never covers a bet, a card, another seat, the pot or the board, 2 to 10 seats).
 * Run: cd frontend && npx tsx --test tests/seat-facts.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASH_AS_OF_NOW_WORDS, NO_CASH_HANDS_WORDS, SEAT_FACTS_MAX_IDS, SEAT_THIN_HANDS, betClearOfStrip, betRect, factsById, freqHintLine,
  isTournamentHand, markerDotClass, nameStatRows, seatFactIds, seatFactsLabel, seatFactsSpeech, seatHasNote, seatNamesLink, seatNoteHint,
  seatStatsLine, seatStripRect, seatStripShown, stageWithStrips,
} from '../src/lib/players/seat-facts.ts';
import { SEAT_FACTS_STALE_MS, seatFactsParams, seatFactsQuery } from '../src/lib/players/seat-facts-api.ts';
import { LEGACY_NOTE_WORDS } from '../src/lib/players/notes.ts';
import { STAGE, boardGeometry, seatGeometry, type Rect } from '../src/components/hands/replayer/seatLayout.ts';
import type { Frequency, NameStats, NoteSummary, SeatFacts, SeatFactsResponse } from '../src/lib/opponents/types.ts';

const freq = (hits: number, opps: number, ci: [number, number] | null = null): Frequency =>
  ({ hits, opps, pct: opps > 0 ? (hits / opps) * 100 : null, ci });

const stats = (hands: number, over: Partial<NameStats> = {}): NameStats => ({
  hands,
  vpip: freq(75, 312, [19.6, 29.1]),
  pfr: freq(56, 312, [14.1, 22.6]),
  three_bet: freq(6, 80, [3.5, 15.4]),
  limp: freq(0, 0),
  fold_to_steal: null,
  wtsd: freq(20, 70, [19.3, 39.9]),
  bb100: -3.21,
  ...over,
});

const noNotes: NoteSummary = { count: 0, latest: null };

const facts = (player_id: number, over: Partial<SeatFacts> = {}): SeatFacts => ({
  player_id,
  username: `p${player_id}`,
  reg: false,
  cohort: 'fish',
  marker: null,
  marker_source: null,
  color_tag: null,
  stats: stats(312),
  notes: noNotes,
  ...over,
});

// ── Which players a hand asks about ─────────────────────────────────────────────────────────

test('the hand\'s players minus the hero accounts, each once, sorted, at most 10', () => {
  const players = [
    { player_id: 9, username: 'nine', is_hero: false },
    { player_id: 2, username: 'Hero', is_hero: true },
    { player_id: 4, username: 'four', is_hero: false },
    { player_id: 9, username: 'nine', is_hero: false },
  ];
  assert.deepEqual(seatFactIds(players), [4, 9]);
  // Another hero account at the table (not the row's hero): left out by name
  assert.deepEqual(seatFactIds(players, ['four']), [9]);
  const many = Array.from({ length: 14 }, (_, i) => ({ player_id: 20 - i, username: `u${i}`, is_hero: false }));
  assert.equal(SEAT_FACTS_MAX_IDS, 10);
  assert.deepEqual(seatFactIds(many), [7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
});

test('no ids, nothing to ask: a shared hand from a link, an older backend, only the hero', () => {
  assert.deepEqual(seatFactIds([{ username: 'a', is_hero: false }, { username: 'Hero', is_hero: true }]), []);
  assert.deepEqual(seatFactIds([{ player_id: null, username: 'a', is_hero: false }]), []);
  assert.deepEqual(seatFactIds([{ player_id: 3, username: 'Hero', is_hero: true }]), []);
  assert.deepEqual(seatFactIds([{ player_id: 0, username: 'a', is_hero: false }, { player_id: 1.5, username: 'b', is_hero: false }]), []);
});

test('the request: ids unique and sorted in the key, a minute fresh, no retry', () => {
  assert.deepEqual(seatFactsParams(3, [9, 4, 9]), { workspace_id: 3, ids: [4, 9] });
  const q = seatFactsQuery(3, [9, 4]);
  assert.deepEqual(q.queryKey, ['players', 'seat-facts', { workspace_id: 3, ids: [4, 9] }]);
  assert.equal(q.staleTime, SEAT_FACTS_STALE_MS);
  assert.equal(SEAT_FACTS_STALE_MS, 60_000);
  assert.equal(q.retry, false);
});

test('facts by player id', () => {
  const res: SeatFactsResponse = { as_of: '2026-11-12T15:00:00', players: [facts(4), facts(9)] };
  const byId = factsById(res);
  assert.deepEqual([...byId.keys()], [4, 9]);
  assert.equal(byId.get(9)?.username, 'p9');
  assert.equal(factsById(undefined).size, 0);
});

test('a tournament hand: chip blinds without a currency', () => {
  assert.equal(isTournamentHand('125/250'), true);
  assert.equal(isTournamentHand('1500/3000'), true);
  assert.equal(isTournamentHand('$0.05/$0.10'), false);
  assert.equal(isTournamentHand('€0.05/€0.10'), false);
});

// ── The seat line ───────────────────────────────────────────────────────────────────────────

test('cash hand: "24 / 18 · 312" (VPIP / PFR · cash hands), intervals in the tooltip', () => {
  const line = seatStatsLine(stats(312), false)!;
  assert.equal(line.text, '24 / 18 · 312');
  assert.equal(line.thin, false);
  assert.equal(line.hint, [
    'VPIP 24.0% (95% interval 20–29%, 312 chances)',
    'PFR 17.9% (95% interval 14–23%, 312 chances)',
    '312 cash hands in this database, as of now',
  ].join('\n'));
});

test('faint under SEAT_THIN_HANDS cash hands, not at it', () => {
  assert.equal(SEAT_THIN_HANDS, 30);
  assert.equal(seatStatsLine(stats(29), false)!.thin, true);
  assert.equal(seatStatsLine(stats(30), false)!.thin, false);
  assert.equal(seatStatsLine(stats(1), false)!.text, '24 / 18 · 1');
});

test('a frequency without a sample reads "--", its tooltip line says so', () => {
  const line = seatStatsLine(stats(3, { vpip: freq(0, 0), pfr: null }), false)!;
  assert.equal(line.text, '-- / -- · 3');
  assert.match(line.hint, /^VPIP: no chances yet\nPFR: no chances yet\n/);
  // A frequency without an interval keeps its chances
  assert.equal(freqHintLine('VPIP', freq(1, 4)), 'VPIP 25.0% (4 chances)');
});

test('tournament hand: no numbers line (the numbers are cash); stats null: no line either', () => {
  assert.equal(seatStatsLine(stats(312), true), null);
  assert.equal(seatStatsLine(null, false), null);
  assert.equal(NO_CASH_HANDS_WORDS, 'No cash hands to read.');
});

test('the strip shows when there is a class, a line or a note; the class dot and the note stay on tournament hands', () => {
  const marker = { id: 1, name: 'Fish', color: 'tag-3' as const };
  assert.equal(seatStripShown(facts(1), false), true);
  assert.equal(seatStripShown(facts(1), true), false);
  assert.equal(seatStripShown(facts(1, { marker }), true), true);
  assert.equal(seatStripShown(facts(1, { stats: null, notes: { count: 1, latest: { text: 'x', updated_at: null } } }), true), true);
  assert.equal(seatStripShown(facts(1, { stats: null }), false), false);
  assert.equal(seatStripShown(null, false), false);
  // drawn by the class id: the old tag colour draws Fish's token too
  assert.equal(markerDotClass(marker), 'bg-chart-fish');
  assert.equal(markerDotClass({ id: 2, name: 'Reg', color: 'chart-reg' }), 'bg-chart-reg');
  assert.equal(markerDotClass(null), null);
});

test('the label above the table', () => {
  assert.equal(seatFactsLabel(false), 'Seat numbers as of now, not as of this hand.');
  assert.equal(seatFactsLabel(true), 'Fish / Reg and notes as of now.');
});

// ── Notes ───────────────────────────────────────────────────────────────────────────────────

test('the note icon\'s tooltip: the newest note\'s date, its text, how many in all', () => {
  assert.equal(seatHasNote(noNotes), false);
  assert.equal(seatNoteHint(noNotes), null);
  assert.equal(seatNoteHint(null), null);
  const one: NoteSummary = { count: 1, latest: { text: 'calls wide\nfolds rivers', updated_at: '2026-11-12T14:05:00.123456' } };
  assert.equal(seatHasNote(one), true);
  assert.equal(seatNoteHint(one), 'Nov 12, 2026, 14:05\ncalls wide\nfolds rivers');
  assert.equal(seatNoteHint({ ...one, count: 3 }), 'Nov 12, 2026, 14:05\ncalls wide\nfolds rivers\n3 notes in all');
});

test('the note carried over from the old undated text says so', () => {
  const legacy: NoteSummary = { count: 1, latest: { text: 'old read', updated_at: null } };
  assert.equal(seatNoteHint(legacy), `${LEGACY_NOTE_WORDS}\nold read`);
});

test('screen-reader words: class, numbers on cash hands, notes', () => {
  const f = facts(4, { marker: { id: 1, name: 'Fish', color: 'tag-3' }, notes: { count: 2, latest: { text: 'x', updated_at: null } } });
  assert.equal(seatFactsSpeech(f, false), 'class Fish, VPIP 24, PFR 18, 312 cash hands, 2 notes');
  assert.equal(seatFactsSpeech(f, true), 'class Fish, 2 notes');
  assert.equal(seatFactsSpeech(facts(4, { stats: null }), false), '');
});

// ── The popover ─────────────────────────────────────────────────────────────────────────────

test('the popover lists the full NameStats with intervals and chances', () => {
  const rows = nameStatRows(stats(312));
  assert.deepEqual(rows.map((r) => r.label), ['VPIP', 'PFR', '3-Bet', 'Limp', 'Fold to Steal BB', 'WTSD', 'bb/100']);
  assert.deepEqual(rows[0], { label: 'VPIP', value: '24.0%', band: '20–29%', sample: '312 chances', thin: false });
  assert.deepEqual(rows[3], { label: 'Limp', value: '--', band: null, sample: '', thin: true });
  assert.deepEqual(rows[4], { label: 'Fold to Steal BB', value: '--', band: null, sample: '', thin: true });
  assert.deepEqual(rows[6], { label: 'bb/100', value: '-3.2', band: null, sample: '312 hands', thin: false });
  assert.equal(CASH_AS_OF_NOW_WORDS, 'Cash numbers, as of now');
});

test('a popover row is faint under SEAT_THIN_HANDS chances; bb/100 under SEAT_THIN_HANDS hands; no bb/100 without a main blind', () => {
  const rows = nameStatRows(stats(20, { three_bet: freq(2, 29, [1, 22]), wtsd: freq(10, 30, [19, 51]), bb100: null }));
  assert.equal(rows[2].thin, true);
  assert.equal(rows[5].thin, false);
  assert.deepEqual(rows[6], { label: 'bb/100', value: '--', band: null, sample: '', thin: true });
  assert.equal(nameStatRows(stats(20, { bb100: 12.5 }))[6].thin, true);
  assert.equal(nameStatRows(stats(20, { bb100: 12.5 }))[6].value, '+12.5');
});

test('Open in Names: the Field tab\'s Names part with the player\'s panel open', () => {
  assert.equal(seatNamesLink(42), '/field?view=names&player=42');
});

// ── The strip on the stage ──────────────────────────────────────────────────────────────────

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect) => r.x >= 0 && r.y >= 0 && r.x + r.w <= STAGE.w && r.y + r.h <= STAGE.h;

for (const rows of [1, 2]) {
  for (const everySeat of [false, true]) {
    test(`stage with strips: nothing overlaps (2-10 seats, ${rows} board row(s), ${everySeat ? 'every seat' : 'all but the hero'})`, () => {
      const { board, pot } = boardGeometry(rows);
      for (let n = 2; n <= 10; n++) {
        const geo = seatGeometry(n);
        const stage = stageWithStrips(geo, (i) => everySeat || i > 0, [board, pot]);
        const seats = geo.map((g, i) => ({
          pieces: [g.box, g.cards, betRect(stage[i].bet), ...(stage[i].strip ? [stage[i].strip!] : [])],
          strip: stage[i].strip,
        }));
        seats.forEach((s, i) => {
          if (s.strip) assert.ok(inside(s.strip), `${n}-max seat ${i}: the strip leaves the stage`);
          assert.ok(inside(s.pieces[2]), `${n}-max seat ${i}: the bet leaves the stage`);
          for (const p of s.pieces) {
            assert.ok(!overlaps(p, board), `${n}-max seat ${i} covers the board`);
            assert.ok(!overlaps(p, pot), `${n}-max seat ${i} covers the pot`);
          }
          if (s.strip) {
            assert.ok(!overlaps(s.strip, s.pieces[1]), `${n}-max seat ${i}: the strip covers its cards`);
            assert.ok(!overlaps(s.strip, s.pieces[2]), `${n}-max seat ${i}: the strip covers its bet`);
          }
          seats.slice(i + 1).forEach((o, j) => {
            for (const a of s.pieces) {
              for (const b of o.pieces) assert.ok(!overlaps(a, b), `${n}-max seats ${i} and ${i + j + 1} overlap`);
            }
          });
        });
      }
    });
  }
}

test('without strips the bets stay where the layout puts them', () => {
  const geo = seatGeometry(6);
  const { board, pot } = boardGeometry(1);
  const stage = stageWithStrips(geo, () => false, [board, pot]);
  assert.deepEqual(stage.map((s) => s.bet), geo.map((g) => g.bet));
  assert.ok(stage.every((s) => s.strip === null));
});

test('the strip sits just under the plaque; a bet it would touch moves off it, one it does not touch stays', () => {
  const geo = seatGeometry(6);
  const top = geo[3]; // the top seat: its bet sits just below the plaque
  const strip = seatStripRect(top);
  assert.deepEqual(strip, { x: top.box.x, y: top.box.y + top.box.h + 1, w: top.box.w, h: 14 });
  const moved = betClearOfStrip(top, strip);
  assert.ok(!overlaps(betRect(moved), strip));
  assert.notDeepEqual(moved, top.bet);
  const side = geo[1];
  assert.deepEqual(betClearOfStrip(side, seatStripRect(side)), side.bet);
  assert.deepEqual(betClearOfStrip(top, null), top.bet);
});
