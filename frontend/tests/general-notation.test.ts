/**
 * Unit tests for src/lib/general-notation.ts (stat popup + hands list notation).
 * Vectors from docs/specs/H2N-COMPATIBLE-STATS.md sections 3.1, 6.1, 6.4, 6.7.
 *
 * Run: cd frontend && npx tsx --test tests/general-notation.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  barWidthPct,
  cardParts,
  denoise,
  formatBbAmount,
  formatFrequency,
  formatHandDate,
  formatRangeCount,
  formatRatio,
  formatSignedBb,
  formatApPerHand,
  formatWeak,
  formatWeakShare,
  popupTitle,
  roundByMagnitude,
  positionClass,
  tokenPositionClass,
  earlyDots,
  splitTokens,
  tokenText,
} from '../src/lib/general-notation';

test('bb amounts: one decimal below 5, whole numbers from 5, half to even', () => {
  assert.equal(formatBbAmount(2.6), '2.6');
  assert.equal(formatBbAmount(4), '4');
  assert.equal(formatBbAmount(3.0), '3');
  assert.equal(formatBbAmount(16), '16');
  assert.equal(formatBbAmount(4.5), '4.5');
  // GG examples: 5.5bb flop pot -> "6" (half to even), 2bb -> "2", 4.5 -> "4.5"
  assert.equal(formatBbAmount(5.5), '6');
  assert.equal(formatBbAmount(6.5), '6');
  assert.equal(formatBbAmount(2), '2');
  // float noise from the backend
  assert.equal(formatBbAmount(4.199999999999999), '4.2');
  assert.equal(formatBbAmount(6.000000000000001), '6');
  assert.equal(formatBbAmount(1.4999999999999998), '1.5');
  assert.equal(formatBbAmount(8.499999999999998), '8'); // 8.5 -> 8 (even)
  assert.equal(formatBbAmount(9.499999999999998), '10'); // 9.5 -> 10 (even), not 9
  assert.equal(formatBbAmount(4.96), '5');
  assert.equal(denoise(0.1 + 0.2), 0.3);
});

test('signed bb amounts for the won / EV columns', () => {
  assert.equal(formatSignedBb(3.2), '+3.2');
  assert.equal(formatSignedBb(-12.4), '-12');
  assert.equal(formatSignedBb(0), '0');
  assert.equal(formatSignedBb(-0.01), '0');
  assert.equal(formatSignedBb(null), '');
});

test('action tokens: whole big blinds, half to even on the raw amount (seen side by side with Hand2Note)', () => {
  assert.equal(tokenText({ t: 'R', amt_bb: 3 }), 'R3');
  assert.equal(tokenText({ t: 'C', amt_bb: 2.6 }), 'C3');
  assert.equal(tokenText({ t: 'R', amt_bb: 2.5 }), 'R2'); // Hand2Note "R2 C1", not "R2.5 C1.5"
  assert.equal(tokenText({ t: 'C', amt_bb: 1.5 }), 'C2');
  assert.equal(tokenText({ t: 'C', amt_bb: 0.5 }), 'C0');
  assert.equal(tokenText({ t: 'X', amt_bb: null }), 'X');
  assert.equal(tokenText({ t: 'F' }), 'F');
  assert.equal(tokenText({ t: 'B', amt_bb: 16.2 }), 'B16');
  assert.equal(tokenText({ t: 'R', amt_bb: 25, allin: true }), "R25'");
});

test('at most three tokens per street, the rest behind +N', () => {
  const four = ['X', 'B4', 'R12', 'C8'];
  assert.deepEqual(splitTokens(four, false), { shown: ['X', 'B4', 'R12'], hidden: 1 });
  assert.deepEqual(splitTokens(four, true), { shown: four, hidden: 0 });
  assert.deepEqual(splitTokens(['X', 'B4', 'R8', 'R20', 'C12'], false).hidden, 2);
  assert.deepEqual(splitTokens(['X', 'X'], false), { shown: ['X', 'X'], hidden: 0 });
});

test('position colours: the General column tokens', () => {
  assert.equal(positionClass('BTN'), 'text-pos-btn');
  assert.equal(positionClass('CO'), 'text-pos-co');
  assert.equal(positionClass('MP'), 'text-pos-mp');
  assert.equal(positionClass('EP'), 'text-pos-ep');
  assert.equal(positionClass('SB'), 'text-pos-sb');
  assert.equal(positionClass('bb'), 'text-pos-bb');
  assert.equal(positionClass(''), 'text-foreground');
  assert.equal(positionClass('XX'), 'text-foreground');
});

test('frequency and weak label: count x 100 / total, matching the percentages Hand2Note shows', () => {
  // 23 of 40 is exactly 57.5 -> half to even 58; (23 / 40) * 100 = 57.49999... would give 57
  assert.equal(formatFrequency(23, 40), '58%');
  assert.equal(formatWeak(23, 40), '58% weak');
  // 1 of 8 = 12.5 -> 12 (half to even), 3 of 8 = 37.5 -> 38
  assert.equal(formatFrequency(1, 8), '12%');
  assert.equal(formatFrequency(3, 8), '38%');
  assert.equal(formatWeak(0, 5), '0% weak');
});

test('Reports Hand Strength Weak figure rounding, as Hand2Note shows it', () => {
  // screenshot: 1,314 weak of 2,537 known -> 51.79... -> "52%"
  assert.equal(formatWeakShare(1314, 2537), '52%');
  // under 20: one decimal; under 5: two decimals; trailing zeros dropped
  assert.equal(formatWeakShare(1, 8), '12.5%');
  assert.equal(formatWeakShare(1, 30), '3.33%');
  assert.equal(formatWeakShare(1, 20), '5%');
  assert.equal(formatWeakShare(0, 7), '0%');
  // the empty view: "--"
  assert.equal(formatWeakShare(0, 0), '--');
  assert.equal(roundByMagnitude(19.96), 20);
  assert.equal(roundByMagnitude(0.125), 0.12);
});

test('Action Profit per hand: the bb/hand unit, nothing for an empty row', () => {
  assert.equal(formatApPerHand(1, 4), '0.25');
  assert.equal(formatApPerHand(-14, 2), '-7');
  assert.equal(formatApPerHand(-37.5, 3), '-12');
  assert.equal(formatApPerHand(0, 3), '0');
  assert.equal(formatApPerHand(5, 0), '');
});

test('Range tab frequency, weak label and counts (screenshot numbers)', () => {
  assert.equal(formatFrequency(142, 1299), '11%');
  assert.equal(formatFrequency(174, 1299), '13%');
  assert.equal(formatFrequency(22, 1299), '2%');
  assert.equal(formatFrequency(0, 1299), '0%');
  assert.equal(formatFrequency(0, 0), '0%');
  assert.equal(formatWeak(626, 1299), '48% weak');
  assert.equal(formatWeak(0, 0), '');
  assert.equal(formatRangeCount(142), '142');
  assert.equal(formatRangeCount(1000), '1k');
  assert.equal(formatRangeCount(1250), '1.2k');
  assert.equal(formatRangeCount(1299), '1.3k');
  assert.equal(formatRangeCount(9960), '10k');
  assert.equal(formatRangeCount(12000), '12k');
  assert.equal(barWidthPct(87, 174), 50);
  assert.equal(barWidthPct(0, 174), 0);
});

test('ratios use the stat-value rules', () => {
  assert.deepEqual(formatRatio({ cases: 0, opps: 0 }), { text: '--', sampleText: null, opacity: 0.5 });
  assert.equal(formatRatio({ cases: 3, opps: 3 }).text, '100');
  assert.equal(formatRatio({ cases: 3, opps: 3 }).sampleText, '3');
  assert.equal(formatRatio({ cases: 1156, opps: 1616 }).text, '72');
  assert.equal(formatRatio({ cases: 6, opps: 100 }).text, '6');
  assert.equal(formatRatio({ cases: 23, opps: 40 }).text, '58');
  assert.equal(formatRatio({ cases: 12, opps: 12 }).opacity, 1);
  assert.equal(formatRatio({ cases: 9, opps: 9 }).opacity, 0.5);
});

test('cards, dates, titles', () => {
  assert.deepEqual(cardParts('Ah'), { rank: 'A', suit: 'h' });
  assert.deepEqual(cardParts('10d'), { rank: 'T', suit: 'd' });
  assert.equal(cardParts('?'), null);
  assert.equal(formatHandDate('2026-01-23 14:02:31'), '2026-01-23 14:02');
  assert.equal(formatHandDate('2026-01-23T14:02:31Z'), '2026-01-23 14:02');
  assert.equal(popupTitle('Open Raise -> Continuation Bet'), 'Open Raise → Continuation Bet');
});

// Stat popup "Token colour": BTN / CO / MP / EP / SB / BB colours, straddle its own
// colour, full-ring seats earlier than EP (UTG1-UTG4) the early colour with 1-4 dots. Seats past
// UTG4 (UTG5 / UTG6, 11+ players) are in no colour group: the plain text colour, no dots.
test('token display positions: straddle colour, UTG1-4 early colour with dots, UTG5+ plain', () => {
  // every straddle (STD, STD2 ... STD8), whatever seat the matcher gave the straddler
  for (const d of ['STD', 'STD2', 'STD8', 'std']) assert.equal(tokenPositionClass('EP', d), 'text-pos-std', d);
  assert.equal(tokenPositionClass('BTN', 'STD'), 'text-pos-std');
  // UTG1-UTG4: early colour, not the EP colour
  for (const d of ['UTG1', 'UTG2', 'UTG3', 'UTG4', 'utg2']) assert.equal(tokenPositionClass('EP', d), 'text-pos-early', d);
  // UTG5 / UTG6: plain text colour
  assert.equal(tokenPositionClass('EP', 'UTG5'), 'text-foreground');
  assert.equal(tokenPositionClass('EP', 'UTG6'), 'text-foreground');
  // no detail: the matcher position's colour (the EP seat itself keeps the EP colour)
  assert.equal(tokenPositionClass('EP', ''), 'text-pos-ep');
  assert.equal(tokenPositionClass('MP', null), 'text-pos-mp');
  assert.equal(tokenPositionClass('CO', ''), 'text-pos-co');
  assert.equal(tokenPositionClass('BTN', undefined), 'text-pos-btn');
  assert.equal(tokenPositionClass('SB', ''), 'text-pos-sb');
  assert.equal(tokenPositionClass('BB', ''), 'text-pos-bb');
  // unknown position: plain text colour
  assert.equal(tokenPositionClass('', ''), 'text-foreground');
  assert.equal(tokenPositionClass(undefined), 'text-foreground');
  // dots: UTG1 1 ... UTG4 4, none for the rest (EP, straddles, UTG5+, empty)
  assert.deepEqual(
    ['UTG1', 'UTG2', 'UTG3', 'UTG4', 'utg3', 'UTG5', 'UTG6', 'EP', 'STD', '', null, undefined].map(earlyDots),
    [1, 2, 3, 4, 3, 0, 0, 0, 0, 0, 0, 0],
  );
});
