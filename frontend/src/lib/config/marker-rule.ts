/**
 * The Fish and Reg rules, pure (spec docs/specs/FIELD.md §14.5; contract lib/config/types.ts
 * `MarkerRule`, `PlayerClassRules`; backend app/config_sections.py `MarkerRule` validates the same
 * bounds and answers 422 otherwise; tests in tests/marker-rules.test.ts): the stats a rule can use and
 * their bounds, the editor's draft (texts as typed) and its validation, the rule a draft saves, the
 * one-line summary shown under the class in Settings, and the order the rules are read in.
 *
 * A rule is the user's own: Mimir Poker ships none, and the stats, bounds and wording here are Mimir
 * Poker's own choices (Not checked against Hand2Note: chosen). The resolution lives in backend
 * app/player_markers.py: the class set by hand, then the Reg rule, then the Fish rule (a player both
 * match is a Reg), then the reg rule's verdict with at least its minimum hands, else No type.
 */
import { t } from '@/lib/i18n';
import { grouped, trimmed } from '@/lib/format';
import type { MarkerRule, PlayerClass, PlayerClassRules } from './types';

/** The stats a rule can bound, in the editor's and the summary's order. */
export type RuleStat = 'vpip' | 'pfr' | 'vpip_minus_pfr' | 'three_bet' | 'limp' | 'fold_to_steal' | 'wtsd' | 'bb100';

export interface RuleStatSpec {
  key: RuleStat;
  /** Stat names stay English (lib/i18n/README.md). */
  label: string;
  /** Inclusive bounds the backend accepts. */
  min: number;
  max: number;
  /** The unit after the numbers in the editor: '%' or 'bb/100'. */
  unit: '%' | 'bb/100';
}

/** Every rule stat with its bounds (app/config_sections.py `_Pct`, `_Diff`, `_BB100`). */
export const RULE_STATS: readonly RuleStatSpec[] = [
  { key: 'vpip', label: 'VPIP', min: 0, max: 100, unit: '%' },
  { key: 'pfr', label: 'PFR', min: 0, max: 100, unit: '%' },
  { key: 'vpip_minus_pfr', label: 'VPIP − PFR', min: -100, max: 100, unit: '%' },
  { key: 'three_bet', label: '3-Bet', min: 0, max: 100, unit: '%' },
  { key: 'limp', label: 'Limp', min: 0, max: 100, unit: '%' },
  { key: 'fold_to_steal', label: 'Fold to Steal BB', min: 0, max: 100, unit: '%' },
  { key: 'wtsd', label: 'WTSD', min: 0, max: 100, unit: '%' },
  { key: 'bb100', label: 'bb/100', min: -1000, max: 1000, unit: 'bb/100' },
];

/** Minimum hands: 1..1,000,000 (the backend's bounds). */
export const RULE_MIN_HANDS = { min: 1, max: 1_000_000 } as const;

/**
 * The minimum hands a new rule starts with. Not checked against Hand2Note: chosen (a rule over a
 * handful of hands would mark most short-lived names).
 */
export const RULE_DEFAULT_MIN_HANDS = 50;

// ── Validation of a stored rule ─────────────────────────────────────────────────────────────

export type RuleErrors = {
  minHands?: string;
  /** Per stat: out of bounds, or lo above hi. */
  ranges: Partial<Record<RuleStat, string>>;
  /** The rule as a whole: no range given. */
  rule?: string;
};

const minHandsError = () => t('Enter a whole number from {min} to {max}', { min: grouped(RULE_MIN_HANDS.min), max: grouped(RULE_MIN_HANDS.max) });
const rangeError = (s: RuleStatSpec) => t('Enter a number from {min} to {max}', { min: grouped(s.min), max: grouped(s.max) });
const orderError = () => t('The first value must not be above the second');
const noRangeError = () => t('Check at least one stat.');

const inBounds = (v: number, s: { min: number; max: number }) => Number.isFinite(v) && v >= s.min && v <= s.max;

/** Whether the rule has no error (`ruleErrors` is empty). */
export function isValidErrors(e: RuleErrors): boolean {
  return !e.minHands && !e.rule && Object.keys(e.ranges).length === 0;
}

/**
 * A rule as the backend checks it (§14.5): `min_hands` a whole number 1..1,000,000; every given
 * range inside its stat's bounds with lo <= hi; at least one range.
 */
export function validateRule(rule: MarkerRule): RuleErrors {
  const errors: RuleErrors = { ranges: {} };
  if (!Number.isInteger(rule.min_hands) || !inBounds(rule.min_hands, RULE_MIN_HANDS)) errors.minHands = minHandsError();
  let given = 0;
  for (const s of RULE_STATS) {
    const range = rule[s.key];
    if (range === null || range === undefined) continue;
    given += 1;
    const [lo, hi] = range;
    if (!inBounds(lo, s) || !inBounds(hi, s)) errors.ranges[s.key] = rangeError(s);
    else if (lo > hi) errors.ranges[s.key] = orderError();
  }
  if (given === 0) errors.rule = noRangeError();
  return errors;
}

// ── The editor's draft ──────────────────────────────────────────────────────────────────────

export interface RangeDraft {
  on: boolean;
  lo: string;
  hi: string;
}

/** The editor's state: texts as typed. */
export interface RuleDraft {
  minHands: string;
  ranges: Record<RuleStat, RangeDraft>;
}

/** A number as the editor writes it: up to two decimals, trailing zeros dropped ("15", "2.5", "-20"). */
export function ruleNumberText(v: number): string {
  return trimmed(v, 2);
}

/** The empty rule: the default minimum hands, no stat checked (not savable until one is). */
export function emptyRuleDraft(): RuleDraft {
  return draftOf(null);
}

/** The draft of a stored rule (or the empty one): unchecked stats keep their full bounds ready. */
export function draftOf(rule: MarkerRule | null | undefined): RuleDraft {
  const ranges = {} as Record<RuleStat, RangeDraft>;
  for (const s of RULE_STATS) {
    const r = rule?.[s.key];
    ranges[s.key] = r
      ? { on: true, lo: ruleNumberText(r[0]), hi: ruleNumberText(r[1]) }
      : { on: false, lo: ruleNumberText(s.min), hi: ruleNumberText(s.max) };
  }
  return { minHands: String(rule?.min_hands ?? RULE_DEFAULT_MIN_HANDS), ranges };
}

/** A typed number: an optional minus, digits, an optional decimal point or comma; null otherwise. */
export function parseRuleNumber(text: string): number | null {
  const s = text.trim().replace(',', '.').replace('−', '-');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/**
 * A draft checked as typed: the rule it saves, or what is wrong with it (inline, per field). An
 * unchecked stat is not read, whatever its texts.
 */
export function readDraft(draft: RuleDraft): { rule: MarkerRule; errors: RuleErrors } | { rule: null; errors: RuleErrors } {
  const errors: RuleErrors = { ranges: {} };
  const minText = draft.minHands.trim();
  const minHands = /^\d+$/.test(minText) ? Number(minText) : null;
  if (minHands === null || !inBounds(minHands, RULE_MIN_HANDS)) errors.minHands = minHandsError();
  const rule: MarkerRule = { min_hands: minHands ?? RULE_DEFAULT_MIN_HANDS };
  let given = 0;
  for (const s of RULE_STATS) {
    const d = draft.ranges[s.key];
    if (!d.on) continue;
    given += 1;
    const lo = parseRuleNumber(d.lo);
    const hi = parseRuleNumber(d.hi);
    if (lo === null || hi === null || !inBounds(lo, s) || !inBounds(hi, s)) errors.ranges[s.key] = rangeError(s);
    else if (lo > hi) errors.ranges[s.key] = orderError();
    else rule[s.key] = [lo, hi];
  }
  if (given === 0) errors.rule = noRangeError();
  return isValidErrors(errors) ? { rule, errors } : { rule: null, errors };
}

/** Check or uncheck a stat; its texts stay as they were. */
export function toggleRange(draft: RuleDraft, key: RuleStat, on: boolean): RuleDraft {
  return { ...draft, ranges: { ...draft.ranges, [key]: { ...draft.ranges[key], on } } };
}

/** Type into a stat's low or high bound. */
export function setRangeText(draft: RuleDraft, key: RuleStat, end: 'lo' | 'hi', text: string): RuleDraft {
  return { ...draft, ranges: { ...draft.ranges, [key]: { ...draft.ranges[key], [end]: text } } };
}

// ── Summary ─────────────────────────────────────────────────────────────────────────────────

/** "40–100"; "-20 to -5" when a bound is negative (a dash between two minus signs misreads). */
function rangeText(lo: number, hi: number): string {
  return lo < 0 || hi < 0 ? t('{lo} to {hi}', { lo: ruleNumberText(lo), hi: ruleNumberText(hi) }) : `${ruleNumberText(lo)}–${ruleNumberText(hi)}`;
}

/**
 * The line under a class in Settings (§14.5): "VPIP 40–100 and PFR 0–15 with 50+ hands", the
 * stats in the editor's order. '' for no rule.
 */
export function ruleSummary(rule: MarkerRule | null | undefined): string {
  if (!rule) return '';
  const parts = RULE_STATS.flatMap((s) => {
    const r = rule[s.key];
    return r ? [`${s.label} ${rangeText(r[0], r[1])}`] : [];
  });
  if (parts.length === 0) return '';
  return t('{ranges} with {hands}+ hands', { ranges: parts.join(` ${t('and')} `), hands: grouped(rule.min_hands) });
}

/** No rule for either class: the default (Mimir Poker ships none). */
export const NO_CLASS_RULES: PlayerClassRules = { fish: null, reg: null };

/** One class's rule set or removed (null), the other class's unchanged. */
export function withClassRule(rules: PlayerClassRules, cls: PlayerClass, rule: MarkerRule | null): PlayerClassRules {
  return { ...rules, [cls]: rule };
}

/** The classes in the order their rules are read (§14.5): Reg first, so a player both rules match is a Reg. */
export const RULE_ORDER: readonly PlayerClass[] = ['reg', 'fish'];

/** Said next to the rules in Settings: the order a player's class is read in. Not checked against Hand2Note: chosen. */
export function classOrderText(minHands: number | null): string {
  return minHands !== null
    ? t("A player's class: the one you set by hand; else your Reg rule, then your Fish rule (a player both rules match is a Reg); else the rule above, for players with at least {n} hands; else No type. Rules read his cash hands in this database, as of now, and need no rebuild.", { n: grouped(minHands) })
    : t("A player's class: the one you set by hand; else your Reg rule, then your Fish rule (a player both rules match is a Reg); else the rule above, for players with its minimum hands; else No type. Rules read his cash hands in this database, as of now, and need no rebuild.");
}
