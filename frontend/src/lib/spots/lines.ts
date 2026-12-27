/**
 * The spot map's line levels in words (docs/specs/MODERN-UI.md "Spots" › "Lines"): a display key
 * (`XbC`, `mxBf`, `A`, `none`, `more`) read as tokens, letters, words, crumbs, an outcome and the
 * rate's sentence. Pure; tests in tests/spot-lines.test.ts.
 *
 * Display keys come from the backend (`app/h2n/lines.py` `display_line`); words never come from a
 * backend label, they are written here. Uppercase letters are your actions (X check, B bet, C call,
 * R raise, F fold), lowercase the opponents' group collapsed to its strongest action; `m` in front
 * marks a flop, turn or river that started with 3+ players. The letters stay Latin in every language.
 *
 * Not checked against Hand2Note: our own (the notation, the collapse, the trailing rule and the
 * multiway mark are Mimir Poker's).
 */
import { t, tc } from '@/lib/i18n';
import { pct } from '@/lib/format';
import type { LineRate, SpotLineDim } from '@/lib/focus/types';
import type { Street } from '@/lib/reports/types';

/** One action kind, the letter's lowercase. */
export type LineAct = 'x' | 'b' | 'c' | 'r' | 'f';

/** One token of a line: yours (uppercase in the key) or the opponents' group (lowercase). */
export interface LineToken {
  you: boolean;
  act: LineAct;
}

/**
 * Keys that are no line of letters: `A` in the hand on a postflop street with no decision (you or
 * everyone else all in), `none` no preflop decision (a walk), `more` the merged thin lines,
 * `other` the hands in no row.
 */
export type LineSpecial = 'A' | 'none' | 'more' | 'other';

export interface ParsedLine {
  /** `m` in front: the street started with 3+ players. */
  multiway: boolean;
  /** Empty on a special key. */
  tokens: LineToken[];
  /** `key*` (a group's step): every line starting with the key. */
  prefix: boolean;
  special: LineSpecial | null;
}

const SPECIALS: readonly LineSpecial[] = ['A', 'none', 'more', 'other'];

/** The `sline` step's value pattern (backend `StreetLineStep`), plus the map's `more` and `other`. */
const KEY_RE = /^(m?)([XBCRFxbcrf]{1,48})(\*?)$/;

/** A display key read as tokens; null for a key no line can have. */
export function parseLine(key: string): ParsedLine | null {
  if ((SPECIALS as readonly string[]).includes(key)) {
    return { multiway: false, tokens: [], prefix: false, special: key as LineSpecial };
  }
  const m = KEY_RE.exec(key);
  if (!m) return null;
  const tokens = [...m[2]].map((ch) => ({ you: ch !== ch.toLowerCase(), act: ch.toLowerCase() as LineAct }));
  return { multiway: m[1] === 'm', tokens, prefix: m[3] === '*', special: null };
}

/** A token as its letter: yours uppercase, theirs lowercase. */
export function tokenLetter(token: LineToken): string {
  return token.you ? token.act.toUpperCase() : token.act;
}

/**
 * The key's letters joined by `·` ("X·b·C"; a prefix key ends in "…"). Without the `m`, which the
 * screen draws as a "3+" chip; `multiway: true` writes it as "3+ " in front (tooltips). `A` stays
 * `A`; `none`, `more`, `other` and a bad key have no letters ('').
 */
export function lineLetters(key: string, opts: { multiway?: boolean } = {}): string {
  const line = parseLine(key);
  if (!line) return '';
  if (line.special) return line.special === 'A' ? 'A' : '';
  const letters = line.tokens.map(tokenLetter).join('·') + (line.prefix ? '…' : '');
  return opts.multiway && line.multiway ? `3+ ${letters}` : letters;
}

// ── words ─────────────────────────────────────────────────────────────────────────────────────

/** Your first action with nobody before it (always first, so capitalised). */
function soloWords(act: LineAct): string {
  switch (act) {
    case 'x': return tc('line', 'Check');
    case 'b': return tc('line', 'Bet');
    case 'c': return tc('line', 'Call');
    case 'r': return tc('line', 'Raise');
    case 'f': return tc('line', 'Fold');
  }
}

/** Their group, then your action: one whole phrase per pair, so a language can decline it. */
function pairWords(their: LineAct, you: LineAct): string {
  switch (`${their}${you}`) {
    case 'xx': return t('they check, you check');
    case 'xb': return t('they check, you bet');
    case 'xc': return t('they check, you call');
    case 'xr': return t('they check, you raise');
    case 'xf': return t('they check, you fold');
    case 'bx': return t('they bet, you check');
    case 'bb': return t('they bet, you bet');
    case 'bc': return t('they bet, you call');
    case 'br': return t('they bet, you raise');
    case 'bf': return t('they bet, you fold');
    case 'cx': return t('they call, you check');
    case 'cb': return t('they call, you bet');
    case 'cc': return t('they call, you call');
    case 'cr': return t('they call, you raise');
    case 'cf': return t('they call, you fold');
    case 'rx': return t('they raise, you check');
    case 'rb': return t('they raise, you bet');
    case 'rc': return t('they raise, you call');
    case 'rr': return t('they raise, you raise');
    case 'rf': return t('they raise, you fold');
    case 'fx': return t('they fold, you check');
    case 'fb': return t('they fold, you bet');
    case 'fc': return t('they fold, you call');
    case 'fr': return t('they fold, you raise');
    default: return t('they fold, you fold');
  }
}

/** Their answer to your last action (the trailing group), named by that action. */
function answerWords(you: LineAct, their: LineAct): string {
  if (you === 'x') return their === 'x' ? t('they check behind') : t('they answer');
  switch (their) {
    case 'f': return t('they fold');
    case 'c': return t('they call');
    case 'r': return you === 'r' ? t('they re-raise') : t('they raise');
    default: return t('they answer');
  }
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The `m` chip's words. */
export function multiwayWords(): string {
  return t('against 2+ players; the strongest answer');
}

/** The merged thin lines' row, with how many lines it holds. */
export function moreWords(lines: number): string {
  return t('Other lines ({n})', { n: lines });
}

/**
 * A line or first-decision group in words ("Check, they bet, you call"; "They check, you bet,
 * they fold"): your first action alone, or with the group before it as one phrase; then each of
 * your actions with the group before it; then their answer when the key keeps one. Preflop words
 * start at your first decision, as preflop keys do. Special keys:
 * `A` "All in: no decisions left", `none` "No decision (walk)", `more` "Other lines", `other`
 * "Other". A bad key gives the key itself.
 */
export function lineWords(key: string, street: Street): string {
  const line = parseLine(key);
  if (!line) return key;
  switch (line.special) {
    case 'A': return t('All in: no decisions left');
    case 'none': return t('No decision (walk)');
    case 'more': return t('Other lines');
    case 'other': return t('Other');
    default: break;
  }
  const phrases: string[] = [];
  let their: LineAct | null = null;
  let lastYou: LineAct | null = null;
  for (const token of line.tokens) {
    // Preflop lines start at your first decision: no key has a group before it there.
    if (!token.you && street === 'preflop' && lastYou === null) continue;
    if (!token.you) {
      their = token.act;
      continue;
    }
    phrases.push(their === null ? soloWords(token.act) : pairWords(their, token.act));
    their = null;
    lastYou = token.act;
  }
  if (their !== null) {
    // A lone group: no decision of yours in the key (a prefix of their actions only).
    phrases.push(lastYou === null ? theirWords(their) : answerWords(lastYou, their));
  }
  return capitalised(phrases.join(', '));
}

/** Their group alone (a prefix key with no action of yours). */
function theirWords(their: LineAct): string {
  switch (their) {
    case 'x': return t('they check');
    case 'b': return t('they bet');
    case 'c': return t('they call');
    case 'r': return t('they raise');
    default: return t('they fold');
  }
}

/** One of your actions as a crumb's word. */
function verb(act: LineAct): string {
  switch (act) {
    case 'x': return tc('line', 'check');
    case 'b': return tc('line', 'bet');
    case 'c': return tc('line', 'call');
    case 'r': return tc('line', 'raise');
    case 'f': return tc('line', 'fold');
  }
}

/**
 * Your actions on the street, joined by `-` ("check-call", "bet-fold"), for crumbs, the card's
 * title and the `sline` step's label. A qualifier where the letters differ but your actions don't:
 * `xX` "check behind" (`Xx` is "check"), after their check "bet after a check" (`xB`, against `B`
 * acting first); `m` adds "vs 2+". Special keys: `A` "all in", `none` "walk", `more` "other lines",
 * `other` "other". A bad key gives the key itself; a trailing `*` is read as the key without it.
 */
export function heroWords(key: string): string {
  const line = parseLine(key);
  if (!line) return key;
  switch (line.special) {
    case 'A': return tc('line', 'all in');
    case 'none': return tc('line', 'walk');
    case 'more': return tc('line', 'other lines');
    case 'other': return tc('line', 'other');
    default: break;
  }
  const mine = line.tokens.filter((x) => x.you).map((x) => x.act);
  const lead = line.tokens[0]?.you === false ? line.tokens[0].act : null;
  let words: string;
  if (mine.length === 0) words = lead === null ? '' : theirWords(lead);
  else if (lead === 'x' && mine.length === 1 && mine[0] === 'x') words = t('check behind');
  else {
    words = mine.map(verb).join('-');
    if (lead === 'x') words = t('{actions} after a check', { actions: words });
  }
  return line.multiway ? t('{actions} vs 2+', { actions: words }) : words;
}

/**
 * Their answer that ends a line ("they call" in `xBc`, "they check behind" in `Xx`), for names that
 * otherwise give your actions only (`heroWords`): null when the key doesn't end on their answer (a
 * prefix key, a special key, your action last).
 */
export function answerOf(key: string): string | null {
  const line = parseLine(key);
  if (!line || line.special || line.prefix || line.tokens.length < 2) return null;
  const last = line.tokens[line.tokens.length - 1];
  const before = line.tokens[line.tokens.length - 2];
  if (last.you || !before.you) return null;
  return answerWords(before.act, last.act);
}

// ── outcome ───────────────────────────────────────────────────────────────────────────────────

/** How a line ended, for its badge. */
export type LineEnd = 'folded' | 'won' | 'allin' | 'showdown';

/**
 * A line's outcome from its key (`<street>_line` keys; a group's key says nothing about the
 * end): last letter `F` folded, `f` won (everyone folded) heads-up, `A` all in, any other river
 * line showdown; else null (the hand goes on, or `none` / `more` / `other`). A multiway `m…f` says
 * nothing: a player already all in may still be in the hand. "All in" for a node whose only child
 * is `A` is the tree's (lib/spots/tree.ts), not the key's. Not checked against Hand2Note: our own.
 */
export function lineEnd(street: Street, key: string): LineEnd | null {
  const line = parseLine(key);
  if (!line || line.prefix) return null;
  if (line.special) return line.special === 'A' ? 'allin' : null;
  const last = line.tokens[line.tokens.length - 1];
  // multiway too: everyone else folded (a player already all in may still be in, with no decision left)
  if (last.act === 'f') return last.you ? 'folded' : 'won';
  return street === 'river' ? 'showdown' : null;
}

/** The outcome badge's word. */
export function lineEndWords(end: LineEnd): string {
  switch (end) {
    case 'folded': return tc('outcome', 'folded');
    case 'won': return tc('outcome', 'won');
    case 'allin': return tc('outcome', 'all in');
    case 'showdown': return tc('outcome', 'showdown');
  }
}

// ── rates ─────────────────────────────────────────────────────────────────────────────────────

export interface RateWords {
  /** The rated side's part: "you: 52% after X·b", "they folded 40% to B". */
  own: string;
  /** "field 41%"; null without a field. */
  field: string | null;
  /** Both, ' · ' between. */
  text: string;
}

/** A rate without decimals; a rare action never rounds to 0% or 100% ("<1%", ">99%"). */
function ratePct(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--';
  if (value > 0 && value < 0.5) return `<${pct(1, 0)}`;
  if (value < 100 && value >= 99.5) return `>${pct(99, 0)}`;
  return pct(value, 0);
}

/** Your rate over a prefix with no action of yours: the opponents' group, or nothing. */
function groupRateWords(of: LineAct | null, value: string): string {
  switch (of) {
    case null: return t('you: {pct} of all hands here', { pct: value });
    case 'x': return t('you: {pct} after their check', { pct: value });
    case 'b': return t('you: {pct} after their bet', { pct: value });
    case 'c': return t('you: {pct} after their call', { pct: value });
    case 'r': return t('you: {pct} after their raise', { pct: value });
    case 'f': return t('you: {pct} after their fold', { pct: value });
  }
}

/** Their answer's rate, named by the answer, `to` your last action's letter. */
/** Your last action as the thing they answered, plural ("your bets"). */
function yourActs(to: string): string {
  switch (to) {
    case 'B': return tc('your acts', 'bets');
    case 'R': return tc('your acts', 'raises');
    case 'X': return tc('your acts', 'checks');
    case 'C': return tc('your acts', 'calls');
    default: return tc('your acts', 'actions');
  }
}

function answerRateWords(answer: LineAct | null, to: string, value: string): string {
  const acts = yourActs(to);
  switch (answer) {
    case 'f': return t('they folded to {pct} of your {acts}', { pct: value, acts });
    case 'c': return t('they called {pct} of your {acts}', { pct: value, acts });
    case 'r': return t('they raised {pct} of your {acts}', { pct: value, acts });
    case 'x': return t('they checked behind {pct} of your {acts}', { pct: value, acts });
    default: return t('they answered {pct} of your {acts}', { pct: value, acts });
  }
}

/**
 * A node's rate in words (`SpotNode.rate` / `first`, `LineRate`), naming whose action it rates.
 * `key` is the node's own key: the rated action is its last token (the answer named in "they
 * folded"). The prefix `of` reads as words when it holds no action of yours ('' "of all hands
 * here", `x` "after their check"), else as letters ("after X·b"); their answer is rated over your
 * last action, in words ("they called 45% of your bets"). Percent without decimals ("<1%" / ">99%" for a rare action or a rare
 * other one), `--` for none.
 *
 * The thin marker (`opps` under `FOCUS_MIN_DECISIONS`, lib/focus/rank.ts) is the caller's: this
 * module stays free of rank.ts, which imports lib/reports/steps.ts, which reads `heroWords`.
 */
export function rateWords(rate: LineRate, key: string): RateWords {
  const value = ratePct(rate.pct);
  const prefix = rate.of === '' ? null : parseLine(rate.of);
  const prefixTokens = prefix && !prefix.special ? prefix.tokens : [];
  let own: string;
  if (rate.who === 'they') {
    const last = parseLine(key);
    const answer = last && !last.special ? last.tokens[last.tokens.length - 1] : undefined;
    const yours = [...prefixTokens].reverse().find((x) => x.you);
    own = answerRateWords(answer && !answer.you ? answer.act : null, yours ? tokenLetter(yours) : '', value);
  } else if (prefixTokens.every((x) => !x.you)) {
    own = groupRateWords(prefixTokens.length ? prefixTokens[prefixTokens.length - 1].act : null, value);
  } else {
    own = t('you: {pct} after {line}', { pct: value, line: lineLetters(rate.of) });
  }
  const field = rate.field ? t('field {pct}', { pct: ratePct(rate.field.pct) }) : null;
  return { own, field, text: field ? `${own} · ${field}` : own };
}

// ── dims ──────────────────────────────────────────────────────────────────────────────────────

/** The street each line level reads. */
export const STREET_OF_DIM: Record<SpotLineDim, Street> = {
  preflop_first: 'preflop',
  preflop_line: 'preflop',
  flop_first: 'flop',
  flop_line: 'flop',
  turn_first: 'turn',
  turn_line: 'turn',
  river_first: 'river',
  river_line: 'river',
};

export function isLineDim(dim: string): dim is SpotLineDim {
  return Object.prototype.hasOwnProperty.call(STREET_OF_DIM, dim);
}

/** A first-decision group's level (`<street>_first`), not a line's. */
export function isGroupDim(dim: string): boolean {
  return isLineDim(dim) && dim.endsWith('_first');
}

/** The street after `street`; null after the river. */
export function nextStreet(street: Street): Street | null {
  switch (street) {
    case 'preflop': return 'flop';
    case 'flop': return 'turn';
    case 'turn': return 'river';
    case 'river': return null;
  }
}

/**
 * The next street can open under this line (a `<street>_line` key): not on the river, not after a
 * fold (`F` yours, `f` everyone else's: the hand is over), not under `A`, `none`, `more`, `other`, a
 * prefix key or a bad key. A multiway `m…f` ends here too: the backend would open the next street
 * (`_line_ends`: a player already all in may still be in the hand), but nobody has a decision left
 * there, so the screen shows the end instead of a column with one row. Not checked against
 * Hand2Note: our own. Where the next street is the start view's postflop, the tree says no (lines
 * there stop at preflop); that rule is lib/spots/tree.ts's.
 */
export function lineContinues(street: Street, key: string): boolean {
  if (street === 'river') return false;
  const line = parseLine(key);
  if (!line || line.special || line.prefix) return false;
  const last = line.tokens[line.tokens.length - 1];
  return last.act !== 'f';
}
