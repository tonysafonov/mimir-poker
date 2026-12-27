/**
 * The Fish and Reg rules, pure (lib/config/marker-rule.ts; docs/specs/FIELD.md §14.5; the backend's
 * app/config_sections.py `MarkerRule` checks the same bounds): the stats and their bounds, a stored
 * rule's validation (min_hands 1..1,000,000, ranges 0..100, VPIP − PFR -100..100, bb/100
 * -1000..1000, lo <= hi, at least one range), the editor's draft and what it saves, the summary under
 * the class, setting / removing a class's rule, the order the rules are read in and the Settings
 * row's line.
 * Run: cd frontend && npx tsx --test tests/marker-rules.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_CLASS_RULES, RULE_DEFAULT_MIN_HANDS, RULE_MIN_HANDS, RULE_ORDER, RULE_STATS, classOrderText, draftOf, emptyRuleDraft, isValidErrors,
  parseRuleNumber, readDraft, ruleSummary, setRangeText, toggleRange, validateRule, withClassRule,
} from '../src/lib/config/marker-rule.ts';
import { classRulesSummary, regularRowSummary } from '../src/lib/config/settings-map.ts';
import { PLAYER_CLASSES, playerClass, type MarkerRule, type PlayerClassRules, type RegRule } from '../src/lib/config/types.ts';

const valid = (r: MarkerRule) => isValidErrors(validateRule(r));

// ── Stats and bounds ────────────────────────────────────────────────────────────────────────

test('the eight rule stats, in order, with the backend\'s bounds', () => {
  assert.deepEqual(RULE_STATS.map((s) => s.key), ['vpip', 'pfr', 'vpip_minus_pfr', 'three_bet', 'limp', 'fold_to_steal', 'wtsd', 'bb100']);
  const bounds = Object.fromEntries(RULE_STATS.map((s) => [s.key, [s.min, s.max]]));
  for (const k of ['vpip', 'pfr', 'three_bet', 'limp', 'fold_to_steal', 'wtsd']) assert.deepEqual(bounds[k], [0, 100]);
  assert.deepEqual(bounds.vpip_minus_pfr, [-100, 100]);
  assert.deepEqual(bounds.bb100, [-1000, 1000]);
  assert.deepEqual(RULE_MIN_HANDS, { min: 1, max: 1_000_000 });
});

// ── validateRule ────────────────────────────────────────────────────────────────────────────

test('a rule with min_hands in 1..1,000,000 and one range in bounds is valid', () => {
  assert.equal(valid({ min_hands: 50, vpip: [40, 100] }), true);
  assert.equal(valid({ min_hands: 1, pfr: [0, 0] }), true);
  assert.equal(valid({ min_hands: 1_000_000, wtsd: [0, 100] }), true);
  assert.equal(valid({ min_hands: 100, vpip_minus_pfr: [-100, 100] }), true);
  assert.equal(valid({ min_hands: 100, bb100: [-1000, 1000] }), true);
  assert.equal(valid({ min_hands: 100, vpip: [40, 100], pfr: [0, 15], three_bet: null }), true);
});

test('min_hands outside 1..1,000,000 or not whole', () => {
  for (const min_hands of [0, -5, 1_000_001, 1.5, Number.NaN]) {
    const e = validateRule({ min_hands, vpip: [0, 50] });
    assert.ok(e.minHands, `min_hands ${min_hands}`);
    assert.equal(e.minHands, 'Enter a whole number from 1 to 1,000,000');
  }
});

test('a range outside its stat\'s bounds', () => {
  assert.ok(validateRule({ min_hands: 50, vpip: [-1, 10] }).ranges.vpip);
  assert.ok(validateRule({ min_hands: 50, pfr: [0, 100.5] }).ranges.pfr);
  assert.ok(validateRule({ min_hands: 50, vpip_minus_pfr: [-101, 0] }).ranges.vpip_minus_pfr);
  assert.ok(validateRule({ min_hands: 50, bb100: [0, 1001] }).ranges.bb100);
  assert.equal(validateRule({ min_hands: 50, vpip: [-1, 10] }).ranges.vpip, 'Enter a number from 0 to 100');
  assert.equal(validateRule({ min_hands: 50, bb100: [0, 1001] }).ranges.bb100, 'Enter a number from -1,000 to 1,000');
});

test('lo above hi', () => {
  const e = validateRule({ min_hands: 50, vpip: [60, 40] });
  assert.equal(e.ranges.vpip, 'The first value must not be above the second');
  assert.equal(valid({ min_hands: 50, vpip: [40, 40] }), true);
});

test('at least one range: none, or every range null, is an error of the rule', () => {
  assert.equal(validateRule({ min_hands: 50 }).rule, 'Check at least one stat.');
  assert.equal(validateRule({ min_hands: 50, vpip: null, bb100: null }).rule, 'Check at least one stat.');
  assert.equal(validateRule({ min_hands: 50, vpip: [0, 1] }).rule, undefined);
});

// ── The editor's draft ──────────────────────────────────────────────────────────────────────

test('the empty rule: the default minimum hands, nothing checked, full bounds ready, not savable', () => {
  const d = emptyRuleDraft();
  assert.equal(RULE_DEFAULT_MIN_HANDS, 50);
  assert.equal(d.minHands, '50');
  assert.ok(RULE_STATS.every((s) => !d.ranges[s.key].on));
  assert.deepEqual(d.ranges.vpip, { on: false, lo: '0', hi: '100' });
  assert.deepEqual(d.ranges.vpip_minus_pfr, { on: false, lo: '-100', hi: '100' });
  assert.deepEqual(d.ranges.bb100, { on: false, lo: '-1000', hi: '1000' });
  const read = readDraft(d);
  assert.equal(read.rule, null);
  assert.equal(read.errors.rule, 'Check at least one stat.');
  assert.deepEqual(draftOf(null), d);
});

test('a stored rule\'s draft: its ranges checked with their numbers', () => {
  const d = draftOf({ min_hands: 200, vpip: [40, 100], bb100: [-20.5, -5] });
  assert.equal(d.minHands, '200');
  assert.deepEqual(d.ranges.vpip, { on: true, lo: '40', hi: '100' });
  assert.deepEqual(d.ranges.bb100, { on: true, lo: '-20.5', hi: '-5' });
  assert.deepEqual(d.ranges.pfr, { on: false, lo: '0', hi: '100' });
  assert.deepEqual(readDraft(d).rule, { min_hands: 200, vpip: [40, 100], bb100: [-20.5, -5] });
});

test('checking a stat and typing its bounds makes the rule; unchecked stats are not read', () => {
  let d = toggleRange(emptyRuleDraft(), 'vpip', true);
  d = setRangeText(d, 'vpip', 'lo', '40');
  d = toggleRange(d, 'pfr', true);
  d = setRangeText(d, 'pfr', 'hi', '15');
  // Garbage in an unchecked stat does not matter
  d = setRangeText(d, 'limp', 'lo', 'abc');
  const read = readDraft(d);
  assert.deepEqual(read.rule, { min_hands: 50, vpip: [40, 100], pfr: [0, 15] });
  assert.ok(isValidErrors(read.errors));
  // Unchecking keeps the texts for when it is checked again
  const off = toggleRange(d, 'pfr', false);
  assert.deepEqual(off.ranges.pfr, { on: false, lo: '0', hi: '15' });
  assert.deepEqual(readDraft(off).rule, { min_hands: 50, vpip: [40, 100] });
});

test('inline errors as typed: min hands, a bad number, out of bounds, lo above hi', () => {
  const base = toggleRange(emptyRuleDraft(), 'vpip', true);
  assert.equal(readDraft({ ...base, minHands: '0' }).errors.minHands, 'Enter a whole number from 1 to 1,000,000');
  assert.equal(readDraft({ ...base, minHands: '12.5' }).rule, null);
  assert.equal(readDraft({ ...base, minHands: '' }).rule, null);
  assert.equal(readDraft({ ...base, minHands: '1000001' }).rule, null);
  assert.equal(readDraft(setRangeText(base, 'vpip', 'lo', 'x')).errors.ranges.vpip, 'Enter a number from 0 to 100');
  assert.equal(readDraft(setRangeText(base, 'vpip', 'hi', '101')).errors.ranges.vpip, 'Enter a number from 0 to 100');
  assert.equal(readDraft(setRangeText(base, 'vpip', 'lo', '60')).rule !== null, true);
  const flipped = setRangeText(setRangeText(base, 'vpip', 'lo', '60'), 'vpip', 'hi', '40');
  assert.equal(readDraft(flipped).errors.ranges.vpip, 'The first value must not be above the second');
  assert.equal(readDraft(flipped).rule, null);
});

test('numbers as typed: a decimal comma, a typographic minus, spaces; nothing else', () => {
  assert.equal(parseRuleNumber('12,5'), 12.5);
  assert.equal(parseRuleNumber(' 40 '), 40);
  assert.equal(parseRuleNumber('−20'), -20);
  assert.equal(parseRuleNumber('-0.5'), -0.5);
  for (const bad of ['', '-', '1e3', '10%', '1.2.3', 'abc', '.5']) assert.equal(parseRuleNumber(bad), null, bad);
  let d = toggleRange(emptyRuleDraft(), 'bb100', true);
  d = setRangeText(setRangeText(d, 'bb100', 'lo', '−20'), 'bb100', 'hi', '-5,5');
  assert.deepEqual(readDraft(d).rule, { min_hands: 50, bb100: [-20, -5.5] });
});

// ── Summary ─────────────────────────────────────────────────────────────────────────────────

test('the summary under the marker: "VPIP 40–100 and PFR 0–15 with 50+ hands"', () => {
  assert.equal(ruleSummary({ min_hands: 50, vpip: [40, 100], pfr: [0, 15] }), 'VPIP 40–100 and PFR 0–15 with 50+ hands');
  // The editor's order, whatever the object's key order
  assert.equal(ruleSummary({ pfr: [0, 15], min_hands: 50, vpip: [40, 100] }), 'VPIP 40–100 and PFR 0–15 with 50+ hands');
  assert.equal(ruleSummary({ min_hands: 1000, wtsd: [30, 40] }), 'WTSD 30–40 with 1,000+ hands');
  assert.equal(ruleSummary({ min_hands: 100, three_bet: [2.5, 6.25] }), '3-Bet 2.5–6.25 with 100+ hands');
});

test('the summary of a negative range reads "-20 to -5"', () => {
  assert.equal(ruleSummary({ min_hands: 100, bb100: [-20, -5] }), 'bb/100 -20 to -5 with 100+ hands');
  assert.equal(ruleSummary({ min_hands: 100, vpip_minus_pfr: [-10, 30] }), 'VPIP − PFR -10 to 30 with 100+ hands');
  assert.equal(ruleSummary({ min_hands: 100, bb100: [0, 50] }), 'bb/100 0–50 with 100+ hands');
});

test('no rule, no summary', () => {
  assert.equal(ruleSummary(null), '');
  assert.equal(ruleSummary(undefined), '');
  assert.equal(ruleSummary({ min_hands: 50 }), '');
});

// ── Setting and removing ────────────────────────────────────────────────────────────────────

test('a class\'s rule set or removed; the other class\'s unchanged', () => {
  const rules: PlayerClassRules = { fish: null, reg: { min_hands: 500, pfr: [15, 30] } };
  const set = withClassRule(rules, 'fish', { min_hands: 50, vpip: [40, 100] });
  assert.deepEqual(set, { fish: { min_hands: 50, vpip: [40, 100] }, reg: rules.reg });
  assert.equal(set.reg, rules.reg);
  const removed = withClassRule(set, 'reg', null);
  assert.deepEqual(removed, { fish: set.fish, reg: null });
  // the input is not changed
  assert.deepEqual(rules, { fish: null, reg: { min_hands: 500, pfr: [15, 30] } });
  assert.deepEqual(NO_CLASS_RULES, { fish: null, reg: null });
});

// ── The classes and the order (§14.5) ───────────────────────────────────────────────────────

test('two fixed classes, Fish 1 and Reg 2; the Reg rule is read first', () => {
  assert.deepEqual(PLAYER_CLASSES.map((c) => [c.id, c.name, c.color]), [[1, 'Fish', 'chart-fish'], [2, 'Reg', 'chart-reg']]);
  assert.equal(playerClass('fish').id, 1);
  assert.equal(playerClass('reg').id, 2);
  assert.deepEqual(RULE_ORDER, ['reg', 'fish']);
  // the editor's words say the order, with the reg rule's minimum when known
  assert.match(classOrderText(10), /by hand; else your Reg rule, then your Fish rule \(a player both rules match is a Reg\)/);
  assert.match(classOrderText(10), /at least 10 hands; else No type/);
  assert.match(classOrderText(null), /its minimum hands/);
  assert.match(classOrderText(1500), /1,500 hands/);
});

test('the Settings row adds the rules of your own to the regular rule\'s line', () => {
  const rule: RegRule = { min_hands: 10, vpip: [0, 35], pfr: [0, 30], vpip_minus_pfr: [0, 10], limp: [0, 20], auto_reg_hands: 20000 };
  const base = regularRowSummary(rule, null);
  assert.equal(regularRowSummary(rule, NO_CLASS_RULES), base);
  assert.equal(classRulesSummary(undefined), '');
  const fish: MarkerRule = { min_hands: 5, vpip: [40, 100] };
  assert.equal(regularRowSummary(rule, { fish, reg: null }), `${base} · your Fish rule`);
  assert.equal(regularRowSummary(rule, { fish: null, reg: fish }), `${base} · your Reg rule`);
  assert.equal(regularRowSummary(rule, { fish, reg: fish }), `${base} · your Fish and Reg rules`);
});
