/**
 * The spot row's model (components/spots/SpotRow.tsx), shared by Focus and the Spots tree: what one
 * spot shows, first as data (`SpotRowData`, built from a `SpotNode`), then as text (`spotRowView`).
 * Pure; tests in tests/spot-row.test.ts.
 *
 * Mimir Poker's own analytics: nothing here has a Hand2Note number to match. Gates that belong to
 * the backend stay there: `gain_bb100` and `norm` arrive already gated (lib/focus/types.ts), so a
 * row shows them when they are set.
 */
import { t, tc } from '@/lib/i18n';
import {
  bb100,
  count,
  grouped,
  handCount,
  moneyTone,
  pct,
  signed,
  type MoneyTone,
} from '@/lib/format';
import type { VsFold } from '@/lib/focus/fold-cost';
import type { NormSource, SpotKeys, SpotLineDim, SpotNode, SpotNorm } from '@/lib/focus/types';
import type { Street } from '@/lib/reports/types';
import { STREET_OF_DIM, isLineDim, lineLetters, lineWords, moreWords } from '@/lib/spots/lines';

/** Two-sided interval `[low, high]` in the number's own unit. */
export type Interval = [number, number];

/**
 * Hands from which a spot's money reads as an early sign. Not checked against Hand2Note: chosen: a
 * few hundred samples are what a frequency needs to settle, and under that a spot's win rate says
 * nothing.
 */
export const SPOT_EARLY_HANDS = 500;

/**
 * Hands from which a spot's win rate can be read. Not checked against Hand2Note: chosen: a win rate
 * needs tens of thousands of hands, the same figure as the tournament screens' `winrate_min_hands`.
 */
export const SPOT_ENOUGH_HANDS = 40_000;

export type SpotSampleState = 'none' | 'thin' | 'early' | 'enough';

export function spotSampleState(hands: number): SpotSampleState {
  if (hands <= 0) return 'none';
  if (hands < SPOT_EARLY_HANDS) return 'thin';
  return hands < SPOT_ENOUGH_HANDS ? 'early' : 'enough';
}

/** The state in words: `label` on the row, `hint` as its explanation. */
export const SPOT_SAMPLE_WORDS: Record<SpotSampleState, { label: string; hint: string }> = {
  none: { label: t('No hands'), hint: t('No hands in this spot.') },
  thin: {
    label: t('Thin sample'),
    hint: t('Under {n} hands: the money here says nothing yet.', { n: grouped(SPOT_EARLY_HANDS) }),
  },
  early: {
    label: t('Early sign'),
    hint: t('Under {n} hands: read the interval, not the number.', { n: grouped(SPOT_ENOUGH_HANDS) }),
  },
  enough: {
    label: t('Enough hands'),
    hint: t('{n} hands or more: the win rate can be read, with its interval.', { n: grouped(SPOT_ENOUGH_HANDS) }),
  },
};

/** Which way a number moved from the own past; 'unclear' = the interval of the difference holds 0, or a side is thin. */
export type SpotChangeDirection = 'up' | 'down' | 'unclear';

export interface SpotRowChange {
  /** Now minus then, in EV bb/100. */
  value: number;
  ci: Interval | null;
  direction: SpotChangeDirection;
}

/** The second number of a row: always a band and always named, never a bare reference number. */
export interface SpotRowCompare {
  /** Shown on the row, next to the number: where the number comes from. */
  source: string;
  /** What the source is, in a sentence. */
  hint?: string;
  /** EV bb/100 of the same spot over the other hands; null = no such number. */
  value: number | null;
  ci: Interval | null;
  /** Hands behind `value`; null = not known. */
  hands: number | null;
  /** Set only for the own past: a norm or another player is not a change. */
  change: SpotRowChange | null;
}

/** What the total win rate would gain at the regulars' level: bb/100 of all hands. */
export interface SpotRowGain {
  value: number;
  ci: Interval | null;
}

export interface SpotRowData {
  /** `SpotNode.id`: stable between requests, so it works as a React key. */
  id: string;
  name: string;
  /** The spot in plain words (`plainSpotLabel`); '' shows nothing. */
  plain: string;
  hands: number;
  /**
   * 0-1; null = not known. Of all the hands (Focus, a map's top row), or in the spot map of the row
   * above (lib/spots/tree.ts `shareOfParent`).
   */
  share: number | null;
  ev_bb100: number | null;
  ev_ci: Interval | null;
  contribution_bb100: number | null;
  contribution_ci: Interval | null;
  compare?: SpotRowCompare | null;
  gain?: SpotRowGain | null;
  /** EV against folding the spot (lib/focus/fold-cost.ts); null = not known. */
  vs_fold?: VsFold | null;
  /**
   * Why `vs_fold` is empty on this row (a flop, turn or river row: it would compare with folding
   * preflop): the cell shows `--` with this as its hint. Absent or null: an empty cell.
   */
  vs_fold_note?: string | null;
  /**
   * A line row (`<street>_line`): its hands are picked by how the hand ended (`XbF` always loses),
   * so its EV and contribution are drawn muted with `LINE_MONEY_NOTE`, and `--` under
   * `SPOT_EARLY_HANDS` hands. The money of a decision is read on the group rows. Not checked
   * against Hand2Note: our own.
   */
  line_money?: boolean;
}

const OTHER = 'other';

/** `spot` keys (hand-start rows), as what stood in front of the player's first action. */
const SPOT_WORDS: Record<string, string> = {
  unopened: t('nobody had entered the pot'),
  posted_blind: t('a posted blind checked in front'),
  one_limp: t('one limp in front'),
  two_plus_limps: t('two or more limps in front'),
  open_complete: t('a blind completed in front'),
  open_raise: t('one raise in front'),
  open_raise_allin: t('one all-in raise in front'),
  open_raise_3bet: t('a raise and a 3-bet in front'),
  raise_and_call: t('a raise and a call in front'),
  raise_and_calls: t('a raise and two or three calls in front'),
  limp_and_raise: t('a limp and a raise in front'),
};

const POT_WORDS: Record<string, string> = {
  no_flop: t('the hand ended before the flop'),
  limped: t('limped pot'),
  single_raised: t('single-raised pot'),
  three_bet: t('3-bet pot'),
  four_bet_plus: t('4-bet or bigger pot'),
};

const ROLE_WORDS: Record<string, string> = {
  raiser: t('you made the last raise'),
  caller: t('you called'),
};

const PLACE_WORDS: Record<string, string> = {
  ip: t('acting last on the flop'),
  oop: t('acting first on the flop'),
  middle: t('acting between the others on the flop'),
};

const VS_WORDS: Record<string, string> = {
  fish: t('with a fish at the table'),
  regs: t('regulars only at the table'),
};

const POS_WORDS: Record<string, string> = {
  EP: t('early position'),
  MP: t('middle position'),
  CO: t('the cutoff'),
  BTN: t('the button'),
  SB: t('the small blind'),
  BB: t('the big blind'),
  SBHU: t('the small blind'),
  BBHU: t('the big blind'),
};

/** The same seats as "in ..." / "on ...". */
const SEAT_WORDS: Record<string, string> = {
  EP: t('in early position'),
  MP: t('in middle position'),
  CO: t('in the cutoff'),
  BTN: t('on the button'),
  SB: t('in the small blind'),
  BB: t('in the big blind'),
  SBHU: t('in the small blind'),
  BBHU: t('in the big blind'),
};

/** The same seats after "from". */
const POS_FROM: Record<string, string> = {
  EP: tc('from', 'early position'),
  MP: tc('from', 'middle position'),
  CO: tc('from', 'the cutoff'),
  BTN: tc('from', 'the button'),
  SB: tc('from', 'the small blind'),
  BB: tc('from', 'the big blind'),
  SBHU: tc('from', 'the small blind'),
  BBHU: tc('from', 'the big blind'),
};

/** The same seats after "against". */
const POS_AGAINST: Record<string, string> = {
  EP: tc('against', 'early position'),
  MP: tc('against', 'middle position'),
  CO: tc('against', 'the cutoff'),
  BTN: tc('against', 'the button'),
  SB: tc('against', 'the small blind'),
  BB: tc('against', 'the big blind'),
  SBHU: tc('against', 'the small blind'),
  BBHU: tc('against', 'the big blind'),
};

function seatWords(pos: string): string | undefined {
  const seat = SEAT_WORDS[pos];
  if (!seat) return undefined;
  return pos.endsWith('HU') ? t('{seat}, heads-up', { seat }) : seat;
}

function raiserWords(pos: string): string | undefined {
  return POS_FROM[pos] && t('first raise from {pos}', { pos: POS_FROM[pos] });
}

function pairWords(pair: string): string | undefined {
  if (pair === 'multiway') return t('three or more players on the flop');
  const [ownKey, oppKey] = pair.split('_vs_');
  const own = POS_WORDS[ownKey];
  const opp = POS_AGAINST[oppKey];
  return own && opp ? t('{own} against {opp}', { own, opp }) : undefined;
}

const LINE_STREETS_DOWN: readonly Street[] = ['river', 'turn', 'flop', 'preflop'];

/** The deepest line level of a node's keys: its street, level and key; null without line levels. */
function deepestLine(keys: SpotKeys): { street: Street; dim: SpotLineDim; key: string } | null {
  for (const street of LINE_STREETS_DOWN) {
    for (const dim of [`${street}_line`, `${street}_first`] as const) {
      const key = keys[dim];
      if (key !== undefined) return { street, dim, key };
    }
  }
  return null;
}

/**
 * A node's path as a phrase ("In the big blind, one raise in front, first raise from the button"),
 * for the row's second line. The node's `title` holds the screen's short labels; this says the same
 * in words a new player reads without the glossary. The order is fixed, whatever the dims' order.
 * A line node says its deepest line level in words (lib/spots/lines.ts `lineWords`: "Check, they
 * bet, you call"; `A` "All in: no decisions left", `none` "No decision (walk)", `more` "Other
 * lines"); its path is the crumbs' and the rows' above it.
 */
export function plainSpotLabel(keys: SpotKeys): string {
  const line = deepestLine(keys);
  if (line) return line.key === OTHER ? t('Hands that fit no other row') : lineWords(line.key, line.street);
  if (keys.spot === OTHER || keys.pot === OTHER) return t('Hands that fit no other row');
  const parts = [
    keys.pos && seatWords(keys.pos),
    keys.spot && SPOT_WORDS[keys.spot],
    keys.raiser && raiserWords(keys.raiser),
    keys.pot && POT_WORDS[keys.pot],
    keys.role && ROLE_WORDS[keys.role],
    keys.place && PLACE_WORDS[keys.place],
    keys.pair && pairWords(keys.pair),
    keys.stack && keys.stack !== OTHER ? t('{stack} bb stack', { stack: keys.stack }) : undefined,
    keys.vs && VS_WORDS[keys.vs],
  ].filter((part): part is string => !!part);
  if (Object.values(keys).includes(OTHER)) parts.push(t('the rest of these hands'));
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * One level of a node in words, for its row in the map ("Acting last on the flop", "The button
 * against the big blind"): the rows above it already say the rest, so the row repeats none of it.
 * '' for a key with no words. Not checked against Hand2Note: our own.
 */
export function levelWords(dim: string, key: string): string {
  if (key === OTHER) return t('Hands that fit no other row');
  const words: Record<string, (k: string) => string | undefined> = {
    spot: (k) => SPOT_WORDS[k],
    pot: (k) => POT_WORDS[k],
    pos: (k) => seatWords(k),
    raiser: (k) => raiserWords(k),
    role: (k) => ROLE_WORDS[k],
    place: (k) => PLACE_WORDS[k],
    pair: (k) => pairWords(k),
    stack: (k) => t('{stack} bb stack', { stack: k }),
    vs: (k) => VS_WORDS[k],
  };
  const text = words[dim]?.(key) ?? '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const NORM_SOURCES: Record<NormSource, { source: string; hint: string }> = {
  regs: { source: t('Regulars here'), hint: t('Regulars in this spot, in your games.') },
  regs_parent: {
    source: t('Regulars, wider spot'),
    hint: t('Regulars one level up: too few of their hands in this spot.'),
  },
  pool: { source: t('Average player'), hint: t('Every other player, after rake. Not a target to reach.') },
};

/** What a norm is and what it rests on, in a sentence or two. */
export function normHint(norm: SpotNorm): string {
  return t('{hint} {hands}, in games with {share} of your hands here.', { hint: NORM_SOURCES[norm.source].hint, hands: handCount(norm.hands, grouped), share: pct(norm.coverage * 100, 0) });
}

/** A norm as the row's second number, named by its source. */
export function normCompare(norm: SpotNorm): SpotRowCompare {
  return {
    source: NORM_SOURCES[norm.source].source,
    hint: normHint(norm),
    value: norm.ev_bb100,
    ci: norm.ci,
    hands: norm.hands,
    change: null,
  };
}

/** The same spot of another request (`SpotNode.id` joined), e.g. another player. Undefined = no such spot there. */
export function nodeCompare(
  other: Pick<SpotNode, 'hands' | 'ev_bb100' | 'ev_ci'> | undefined,
  source: string,
  hint?: string,
): SpotRowCompare {
  return {
    source,
    ...(hint === undefined ? {} : { hint }),
    value: other?.ev_bb100 ?? null,
    ci: other?.ev_ci ?? null,
    hands: other?.hands ?? 0,
    change: null,
  };
}

function changeDirection(ci: Interval | null): SpotChangeDirection {
  if (ci === null) return 'unclear';
  if (ci[0] > 0) return 'up';
  return ci[1] < 0 ? 'down' : 'unclear';
}

function thinSample(hands: number): boolean {
  const state = spotSampleState(hands);
  return state === 'none' || state === 'thin';
}

/**
 * The same spot in an earlier period, with the change from it. The interval of the difference is
 * sqrt(se² + se²) of the two nodes (lib/focus/types.ts), `ciZ` is `SpotTreeRules.ci_z`. A thin side
 * gets no direction, whatever its interval says.
 */
export function pastCompare(
  now: Pick<SpotNode, 'hands' | 'ev_bb100' | 'ev_se'>,
  past: Pick<SpotNode, 'hands' | 'ev_bb100' | 'ev_se' | 'ev_ci'> | undefined,
  source: string,
  ciZ: number,
  hint?: string,
): SpotRowCompare {
  const compare = nodeCompare(past, source, hint);
  if (past === undefined || past.ev_bb100 === null || now.ev_bb100 === null) return compare;
  const value = now.ev_bb100 - past.ev_bb100;
  const margin = now.ev_se === null || past.ev_se === null ? null : ciZ * Math.hypot(now.ev_se, past.ev_se);
  const ci: Interval | null = margin === null ? null : [value - margin, value + margin];
  const direction = thinSample(now.hands) || thinSample(past.hands) ? 'unclear' : changeDirection(ci);
  return { ...compare, change: { value, ci, direction } };
}

export interface SpotRowOptions {
  /**
   * `title` (default): the whole path, for a row on its own. `label`: the last level, for a tree,
   * its words the level's own (`levelWords`).
   */
  name?: 'title' | 'label';
  compare?: SpotRowCompare | null;
  vs_fold?: VsFold | null;
}

/**
 * A line level's name and words in a tree (never the backend's label): the letters ("X·b·C", `A`)
 * over the words; "Other lines (n)" with the count of lines merged in it (its `sline` step's
 * values); a walk and Other by their words.
 */
function lineRowText(node: Pick<SpotNode, 'dim' | 'key' | 'keys' | 'steps'>, street: Street): { name: string; plain: string } {
  switch (node.key) {
    case 'more': {
      const merged = node.steps?.filter((s) => s.k === 'sline').at(-1);
      return { name: merged && merged.k === 'sline' ? moreWords(merged.v.length) : lineWords('more', street), plain: '' };
    }
    case 'none': return { name: lineWords('none', street), plain: '' };
    case OTHER: return { name: t('Other'), plain: t('Hands that fit no other row') };
    default: return { name: lineLetters(node.key), plain: plainSpotLabel(node.keys) };
  }
}

export function spotRowFromNode(node: SpotNode, options: SpotRowOptions = {}): SpotRowData {
  const dim = node.dim;
  const text = options.name === 'label' && isLineDim(dim)
    ? lineRowText(node, STREET_OF_DIM[dim])
    : options.name === 'label'
      ? { name: node.label, plain: levelWords(dim, node.key) }
      : { name: node.title, plain: plainSpotLabel(node.keys) };
  return {
    id: node.id,
    name: text.name,
    plain: text.plain,
    hands: node.hands,
    share: node.share,
    ev_bb100: node.ev_bb100,
    ev_ci: node.ev_ci,
    contribution_bb100: node.contribution_bb100,
    contribution_ci: node.contribution_ci,
    compare: options.compare ?? null,
    gain: node.gain_bb100 === null ? null : { value: node.gain_bb100, ci: node.gain_ci },
    vs_fold: options.vs_fold ?? null,
  };
}

/** `plain`: no money colour. `subtle`: a thin sample or no value, drawn in the lowest text level. */
export type SpotFigureTone = MoneyTone | 'plain' | 'subtle';

export interface SpotFigure {
  text: string;
  /** The interval in words; null = none. */
  band: string | null;
  tone: SpotFigureTone;
}

export interface SpotChangeView extends SpotFigure {
  direction: SpotChangeDirection;
  /** The direction in words. */
  label: string;
}

export interface SpotCompareView extends SpotFigure {
  source: string;
  hint: string | null;
  change: SpotChangeView | null;
}

/** The caption of a line row's money (`SpotRowData.line_money`). */
export const LINE_MONEY_NOTE = t('A line’s money depends on how it ended; compare lines inside one decision.');

/**
 * Why a line row under `SPOT_EARLY_HANDS` hands shows `--` for its money, while a decision row of the
 * same size shows its money muted: the two rules side by side, so the cells don't look alike for no
 * reason. Not checked against Hand2Note: our own.
 */
export const LINE_MONEY_HIDDEN_NOTE = t('A line picked by how it ended shows its money from {n} hands; a decision’s money shows muted below that.', { n: grouped(SPOT_EARLY_HANDS) });

/** The hint of a flop, turn or river row's empty vs fold (`SpotRowData.vs_fold_note`). */
export const VS_FOLD_POSTFLOP_NOTE = t('No vs fold after preflop: it would set a line’s money against folding before the flop.');

export interface SpotRowView {
  /** Shortened: "1.2k". */
  hands: string;
  /** Exact, with its noun: "1,234 hands". */
  hands_exact: string;
  share: string;
  sample: SpotSampleState;
  sample_label: string;
  sample_hint: string;
  ev: SpotFigure;
  contribution: SpotFigure;
  compare: SpotCompareView | null;
  gain: SpotFigure | null;
  vs_fold: SpotFigure | null;
  /** Why vs fold is empty here; null: nothing to say (`SpotRowData.vs_fold_note`). */
  vs_fold_note: string | null;
  /** The caption of muted line money (`LINE_MONEY_NOTE`); null on other rows. */
  money_note: string | null;
}

const NO_VALUE: SpotFigure = { text: '--', band: null, tone: 'subtle' };

/** Digits of a win rate's interval: its width is many bb/100, so a second decimal is noise. */
const EV_BAND_DIGITS = 1;
/** Digits of a contribution, a gain and their intervals: in bb/100 of all hands they are small. */
const SHARE_DIGITS = 2;

/** A share of the filter's hands, one decimal: "<0.1%" for a real share that rounds to nothing ("0.0%" reads as none). */
export function shareText(share: number): string {
  return share > 0 && share * 100 < 0.05 ? '<0.1%' : pct(share * 100, 1);
}

/** "-9.1 to +0.7": "to", because a dash would read as a minus sign. */
export function bandText(ci: Interval | null, digits: number): string | null {
  return ci === null ? null : t('{low} to {high}', { low: signed(ci[0], digits), high: signed(ci[1], digits) });
}

const CHANGE_LABELS: Record<SpotChangeDirection, string> = {
  up: t('Up'),
  down: t('Down'),
  unclear: t('No clear change'),
};

function changeView(change: SpotRowChange): SpotChangeView {
  const tone = change.direction === 'up' ? 'pos' : change.direction === 'down' ? 'neg' : 'subtle';
  return {
    text: signed(change.value, SHARE_DIGITS),
    band: bandText(change.ci, EV_BAND_DIGITS),
    tone,
    direction: change.direction,
    label: CHANGE_LABELS[change.direction],
  };
}

/**
 * The compared number of a row. On a line row (`lineMoney`) it is muted like the row's own money,
 * and under an early sample (`moneyGone`) it is `--` with no change, as the row's own is.
 */
function compareView(compare: SpotRowCompare, lineMoney = false, moneyGone = false): SpotCompareView {
  const named = {
    source: compare.source,
    hint: compare.hint ?? null,
    change: compare.change && !moneyGone
      ? { ...changeView(compare.change), ...(lineMoney ? { tone: 'subtle' as const } : {}) }
      : null,
  };
  if (compare.value === null || moneyGone) return { ...NO_VALUE, ...named };
  const thin = compare.hands !== null && thinSample(compare.hands);
  return {
    text: bb100(compare.value),
    band: bandText(compare.ci, EV_BAND_DIGITS),
    tone: thin || lineMoney ? 'subtle' : 'plain',
    ...named,
  };
}

export function spotRowView(row: SpotRowData): SpotRowView {
  const sample = spotSampleState(row.hands);
  const thin = thinSample(row.hands);
  const words = SPOT_SAMPLE_WORDS[sample];
  // A line's money is picked by how the hand ended: muted, and none under an early sample
  const lineMoney = row.line_money === true;
  const moneyGone = lineMoney && row.hands < SPOT_EARLY_HANDS;
  const toneOf = (value: number, digits: number): SpotFigureTone => (thin || lineMoney ? 'subtle' : moneyTone(value, digits));
  return {
    hands: count(row.hands),
    hands_exact: handCount(row.hands, grouped),
    share: row.share === null ? '--' : shareText(row.share),
    sample,
    sample_label: words.label,
    sample_hint: moneyGone ? LINE_MONEY_HIDDEN_NOTE : words.hint,
    ev: row.ev_bb100 === null || moneyGone ? NO_VALUE : {
      text: bb100(row.ev_bb100),
      band: bandText(row.ev_ci, EV_BAND_DIGITS),
      tone: toneOf(row.ev_bb100, 2),
    },
    contribution: row.contribution_bb100 === null || moneyGone ? NO_VALUE : {
      text: signed(row.contribution_bb100, SHARE_DIGITS),
      band: bandText(row.contribution_ci, SHARE_DIGITS),
      tone: toneOf(row.contribution_bb100, SHARE_DIGITS),
    },
    compare: row.compare ? compareView(row.compare, lineMoney, moneyGone) : null,
    gain: row.gain ? {
      text: signed(row.gain.value, SHARE_DIGITS),
      band: bandText(row.gain.ci, SHARE_DIGITS),
      tone: 'plain',
    } : null,
    vs_fold: row.vs_fold ? (moneyGone ? NO_VALUE : {
      text: bb100(row.vs_fold.value),
      band: bandText(row.vs_fold.ci, EV_BAND_DIGITS),
      tone: toneOf(row.vs_fold.value, 2),
    }) : null,
    vs_fold_note: row.vs_fold ? null : row.vs_fold_note ?? null,
    money_note: moneyGone ? LINE_MONEY_HIDDEN_NOTE : lineMoney ? LINE_MONEY_NOTE : null,
  };
}

/** Optional columns of a list. Every row of a list and its header take the same value, or the cells stop lining up. */
export interface SpotRowColumns {
  compare: boolean;
  gain: boolean;
  vs_fold: boolean;
  action: boolean;
}

/** A list's columns: a column shows when any row has it, since a gain is set per node. */
export function spotRowColumns(rows: readonly SpotRowData[], action = false): SpotRowColumns {
  return {
    compare: rows.some((row) => !!row.compare),
    gain: rows.some((row) => !!row.gain),
    vs_fold: rows.some((row) => !!row.vs_fold),
    action,
  };
}

/** The CSS grid of a row and its header: only the name column stretches, so numbers line up. */
export function spotRowTemplate(columns: SpotRowColumns): string {
  return [
    'minmax(0, 1fr)',
    '5.5rem', // hands
    '3.5rem', // share
    '7.5rem', // EV bb/100
    ...(columns.vs_fold ? ['7.5rem'] : []),
    '7.5rem', // contribution
    ...(columns.compare ? ['12rem'] : []),
    ...(columns.gain ? ['7.5rem'] : []),
    ...(columns.action ? ['6rem'] : []),
  ].join(' ');
}

/** The Share column's hint in the spot map and the card's rows: a share of the row above. */
export const SHARE_OF_PARENT_HINT = t('Share of the row above: its hands over the hands of the row it sits under. The top rows: of all the hands in the filter.');

/**
 * The widest a list of rows grows (a Tailwind max-width): the name column takes what the numbers
 * leave, but on a wide window the numbers stay near the names instead of drifting to the far edge.
 * Wider with each optional column. Not checked against Hand2Note: chosen.
 */
export function spotListWidth(columns: SpotRowColumns): 'max-w-4xl' | 'max-w-5xl' | 'max-w-6xl' {
  const extra = Number(columns.compare) * 2 + Number(columns.gain) + Number(columns.vs_fold);
  return extra === 0 ? 'max-w-4xl' : extra <= 2 ? 'max-w-5xl' : 'max-w-6xl';
}

/** Column captions with what each counts, in plain words. */
export const SPOT_ROW_CAPTIONS = {
  spot: { label: t('Spot'), hint: t('A situation in the hand. Rows of one level add up to the level above.') },
  hands: { label: t('Hands'), hint: t('Hands in this spot, and how far they can be read.') },
  share: { label: t('Share'), hint: t('Share of all the hands in the filter.') },
  ev: {
    label: 'EV bb/100',
    hint: t('All-in adjusted win rate per 100 hands of this spot. Below it: the range the true number likely sits in.'),
  },
  vs_fold: {
    label: t('vs fold'),
    hint: t('EV bb/100 minus folding every hand here: BB -100, SB -50, other seats 0. Empty where the seat is not known.'),
  },
  contribution: {
    label: t('Contribution'),
    hint: t('What this spot adds to the total win rate: share x EV bb/100, in bb/100 of all hands.'),
  },
  compare: { label: t('Compared with'), hint: t('EV bb/100 of the same spot over other hands. Each row names them.') },
  gain: {
    label: t('Gain'),
    hint: t("What the total win rate would gain at the regulars' level here: share x (their EV - yours), in bb/100 of all hands."),
  },
} as const;
