/**
 * What the tournament Focus screen shows, as text and tones (contract: ./types.ts section 2).
 * Every rule a screen must keep lives here, so it is tested once:
 * - a colour is a verdict: a money number gets one only under `roi_reading: 'enough'`, a bb/100
 *   only with `enough_hands`; the number itself always stays;
 * - no result is no loss unless the All reading says so, an unknown price never a freeroll or a 0:
 *   both read as words or "--";
 * - groups stay in the order they came in;
 * - a block is one currency, and nothing here takes two.
 *
 * Mimir Poker's own screen: nothing here has a Hand2Note number to match. Sample thresholds come
 * from the response (`TournamentFocusThresholds`); this file adds none of its own. Pure (no React);
 * tests in tests/tournament-focus.test.ts.
 */
import { st, t } from '@/lib/i18n';
import { fixed, formatMediumDate, grouped, moneyTone, pct, plural, signed, toneClass, type MoneyTone } from '@/lib/format';
import type { Pos, Step } from '@/lib/reports/types';
import { spotSampleState } from '@/lib/spots/row';
import type {
  CurrencyBlock,
  DepthBlock,
  DepthValues,
  MoneyStats,
  MoneyViews,
  RoiReading,
  TournamentFocusThresholds,
  TournamentGroupBy,
  TournamentGroupRow,
  TournamentRow,
} from './types';

const NO_VALUE = '--';

/** A money tone, or no verdict: `plain` the number stands alone, `subtle` it stands on a thin sample. */
export type FocusTone = MoneyTone | 'plain' | 'subtle';

export function focusToneClass(tone: FocusTone): string {
  if (tone === 'plain') return 'text-foreground';
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

/** One captioned number. `sub` is on screen, `hint` is its explanation. */
export interface FocusFigure {
  key: string;
  caption: string;
  text: string;
  sub: string | null;
  tone: FocusTone;
  hint: string;
}

// ── Notes the screen always keeps ──────────────────────────────────────────────────────────

export const NO_REFERENCE_NOTE =
  t('Mimir Poker\'s own numbers, groups and sample rules.');

export const HAND_WINNINGS_NOTE =
  t('Money can\'t be cut by position, action or hand value: a prize belongs to the whole tournament. Remove those steps to see it.');

export const BRIDGE_NOTE =
  t('bb/100 weighs each hand by its own big blind, so early pots count for many bb and late pots for few. Chips end at minus your stack whatever place you bust in, because a prize is not a chip. Money is what your place paid.');

export const BOUNTY_ROOMS_NOTE =
  t('888 and partypoker hands don\'t say a tournament has bounties: there it reads Bounty only once a summary or a hand states bounty money.');

export const SPEED_NOT_STATED_HINT =
  t('Rooms read speed from a tournament\'s name, or not at all, so this mixes regular tournaments with ones that don\'t say.');

/** Steps that keep or drop whole tournaments: with only these, no tournament is cut in part. */
const WHOLE_TOURNAMENT_KINDS: readonly Step['k'][] = ['tourn', 'room', 'bounty'];

/** Said on a screen a comparison doesn't reach; null when none is set. */
export function tournamentCompareNote(compare: { source: { name: string }; block: string | null } | null): string | null {
  if (!compare) return null;
  return `${compare.source.name}: ${compare.block ?? t('not read on this screen. It shows on Spots, Results and Stats.')}`;
}

/** Said when the filter can keep part of a tournament: the money reads all of it, `depth` only the part. */
export function wholeTournamentNote(chain: readonly Step[]): string | null {
  if (chain.every((s) => WHOLE_TOURNAMENT_KINDS.includes(s.k))) return null;
  return t('Money reads whole tournaments: every tournament this filter touches counts in full, so its hands and bb can be more than the stack table above shows.');
}

// ── Money text ─────────────────────────────────────────────────────────────────────────────

const CURRENCY_SYMBOLS: ReadonlyMap<string, string> = new Map([['USD', '$'], ['EUR', '€'], ['GBP', '£'], ['CAD', 'C$'], ['T$', 'T$']]);

/**
 * An amount in one currency, two decimals: "$1,234.50", "-€3.20", "12.00 FPP". A code without a
 * symbol goes after the number; a currency not stated has neither, never a "$". An amount that
 * rounds to zero has no sign.
 */
export function moneyText(value: number, currency: string | null, withSign = false): string {
  const digits = fixed(Math.abs(value), 2);
  const [whole, cents] = digits.split('.');
  const sign = Number(digits) === 0 ? '' : value < 0 ? '-' : withSign ? '+' : '';
  const body = `${grouped(Number(whole))}.${cents}`;
  if (currency === null) return `${sign}${body}`;
  const symbol = CURRENCY_SYMBOLS.get(currency);
  return symbol === undefined ? `${sign}${body} ${currency}` : `${sign}${symbol}${body}`;
}

export function currencyTitle(currency: string | null): string {
  return currency ?? t('Currency not stated');
}

/** A whole signed amount with separators: "-70,000", "+1,250", "0". */
function signedCount(value: number): string {
  const whole = Number(fixed(Math.abs(value), 0));
  if (whole === 0) return '0';
  return `${value < 0 ? '-' : '+'}${grouped(whole)}`;
}

const tournamentCount = (n: number) => `${grouped(n)} ${plural(n, 'tournament')}`;

// ── Depth: bb/100 by stack and position, stage ─────────────────────────────────────────────

/** Positions in table order; a position with no hands in the chain gets no column. */
const DEPTH_POSITIONS: readonly Pos[] = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB', 'SBHU', 'BBHU'];

const HEADS_UP_CAPTIONS: Partial<Record<Pos, string>> = { SBHU: 'SB HU', BBHU: 'BB HU' };

export function positionCaption(position: Pos): string {
  return HEADS_UP_CAPTIONS[position] ?? position;
}

/** A win rate's colour: a verdict with enough hands, plain below that, subtle on a thin sample. */
function winRateTone(value: number | null, hands: number, enough: boolean): FocusTone {
  if (value === null) return 'subtle';
  if (enough) return moneyTone(value, 2);
  const sample = spotSampleState(hands);
  return sample === 'none' || sample === 'thin' ? 'subtle' : 'plain';
}

function winRateHint(hands: number, enough: boolean, th: TournamentFocusThresholds): string {
  if (hands === 0) return t('No hands.');
  const count = `${grouped(hands)} ${plural(hands, 'hand')}`;
  return enough ? `${count}.` : t('{count}: under {min}, so this bb/100 gets no verdict.', { count, min: grouped(th.winrate_min_hands) });
}

const winRateText = (value: number | null) => (value === null ? NO_VALUE : signed(value, 2));

/** The graph and tournament money always keep the full sample. */
export function forcedAnteComparison(depth: DepthBlock) {
  const other = depth.without_forced_antes;
  if (!other) return null;
  const row = (label: string, sample: DepthValues) => ({
    label, hands: grouped(sample.hands), bb100: winRateText(sample.bb100), ev: winRateText(sample.ev_bb100),
  });
  return {
    rows: [row(t('Without all-in antes'), other), row(t('All hands'), depth)],
    note: t('In {count} of {total} hands, everyone was all-in from the ante. Only the first row excludes them.', {
      count: grouped(depth.hands - other.hands), total: grouped(depth.hands),
    }),
  };
}

export interface DepthFigure {
  bb100: string;
  ev: string;
  hands: string;
  tone: FocusTone;
  hint: string;
  /** Steps that open it; null without hands. */
  filter: Step[] | null;
}

function depthFigure(v: DepthValues, filter: Step[], th: TournamentFocusThresholds): DepthFigure {
  return {
    bb100: winRateText(v.bb100),
    ev: winRateText(v.ev_bb100),
    hands: grouped(v.hands),
    tone: winRateTone(v.bb100, v.hands, v.enough_hands),
    hint: winRateHint(v.hands, v.enough_hands, th),
    filter: v.hands > 0 ? filter : null,
  };
}

export interface DepthGridRow {
  key: string;
  label: string;
  /** The whole bucket. */
  whole: DepthFigure;
  /** One per `DepthGrid.positions`; null: no hands there. */
  cells: (DepthFigure | null)[];
}

export interface DepthGrid {
  positions: Pos[];
  rows: DepthGridRow[];
}

/** Stack buckets in the order sent, every one of them, by the positions that have hands. */
export function depthGrid(depth: DepthBlock, th: TournamentFocusThresholds): DepthGrid {
  const positions = DEPTH_POSITIONS.filter((p) => depth.cells.some((c) => c.position === p));
  return {
    positions,
    rows: depth.buckets.map((b) => ({
      key: b.key,
      label: st(b.label),
      whole: depthFigure(b, b.filter, th),
      cells: positions.map((p) => {
        const cell = depth.cells.find((c) => c.bucket === b.key && c.position === p);
        return cell ? depthFigure(cell, cell.filter, th) : null;
      }),
    })),
  };
}

/** The win rate over every case hand, then what limits it. */
export function depthHeadline(depth: DepthBlock, th: TournamentFocusThresholds): { figures: FocusFigure[]; notes: string[] } {
  const tone = winRateTone(depth.bb100, depth.hands, depth.enough_hands);
  const hint = winRateHint(depth.hands, depth.enough_hands, th);
  const notStated = depth.stack_not_stated;
  return {
    figures: [
      { key: 'bb100', caption: 'bb/100', text: winRateText(depth.bb100), sub: null, tone, hint },
      {
        key: 'ev_bb100', caption: 'EV bb/100', text: winRateText(depth.ev_bb100), sub: null,
        tone: winRateTone(depth.ev_bb100, depth.hands, depth.enough_hands), hint: t('bb/100 with all-ins at their equity.'),
      },
      { key: 'hands', caption: t('Hands'), text: grouped(depth.hands), sub: null, tone: 'plain', hint },
    ],
    notes: [
      ...(depth.enough_hands ? [] : [t('Under {min} hands: no bb/100 here gets a verdict, and the numbers stay uncoloured.', { min: grouped(th.winrate_min_hands) })]),
      ...(notStated > 0 ? [notStated === 1 ? t('{count} hand without a stack is in no row.', { count: grouped(notStated) }) : t('{count} hands without a stack are in no row.', { count: grouped(notStated) })] : []),
    ],
  };
}

function stackRange(lo: number, hi: number | null): string {
  if (hi === null) return t('{lo} bb and up', { lo });
  return lo === 0 ? t('Under {hi} bb', { hi }) : t('{lo} to {hi} bb', { lo, hi });
}

export interface StageView extends DepthFigure {
  key: string;
  label: string;
  range: string;
}

/** The stage rows, every one of them; show STAGE_PROXY_NOTE next to them. */
export function stageViews(depth: DepthBlock, th: TournamentFocusThresholds): StageView[] {
  return depth.stages.map((s) => ({ ...depthFigure(s, s.filter, th), key: s.key, label: st(s.label), range: stackRange(s.lo, s.hi) }));
}

// ── Reading the money ──────────────────────────────────────────────────────────────────────

/** Which tournaments the money counts. `known` is the default; `all` takes a missing result as a loss. */
export type MoneyReading = 'known' | 'all';

export const DEFAULT_READING: MoneyReading = 'known';

export const MONEY_READINGS: { value: MoneyReading; label: string; hint: string }[] = [
  { value: 'known', label: t('Known results'), hint: t('Only tournaments with a stated result.') },
  { value: 'all', label: t('All'), hint: t('Every tournament; a missing result counts as a loss.') },
];

/**
 * The line before any money number. The counts come from `all` whatever the reading, because
 * `known` holds no tournament without a result.
 */
export function resultsLine(v: MoneyViews, reading: MoneyReading): { text: string; missing: boolean } {
  const { tournaments, no_result: missing, result_known: known } = v.all;
  const unpriced = v[reading].price_unknown;
  const parts = [
    missing === 0
      ? (tournaments === 1 ? t('The 1 tournament has a result.') : t('All {count} tournaments have a result.', { count: grouped(tournaments) }))
      : (missing === 1
        ? t('{missing} of {tournaments} has no result.', { missing: grouped(missing), tournaments: tournamentCount(tournaments) })
        : t('{missing} of {tournaments} have no result.', { missing: grouped(missing), tournaments: tournamentCount(tournaments) })),
  ];
  if (missing > 0 && reading === 'all') parts.push(t('The money below reads all {count}, each missing result as a loss.', { count: grouped(tournaments) }));
  if (missing > 0 && reading === 'known') {
    parts.push(known > 0 ? t('The money below reads the {count} with one.', { count: grouped(known) }) : t('No money to read: pick all tournaments, or import the summaries.'));
  }
  if (unpriced > 0) {
    parts.push(unpriced === 1
      ? t('{count} with no stated price is not a freeroll, and stays out of invested, net won and ROI.', { count: grouped(unpriced) })
      : t('{count} with no stated price are not a freeroll, and stay out of invested, net won and ROI.', { count: grouped(unpriced) }));
  }
  const excluded = v[reading].abi_sample - v[reading].cost_sample;
  if (excluded > 0) {
    parts.push(t('Invested, net won and ROI exclude {count} {tournaments} with missing rebuy or add-on costs. ABI includes their entry prices.', { count: grouped(excluded), tournaments: plural(excluded, 'tournament') }));
  }
  return { text: parts.join(' '), missing: missing > 0 };
}

/** Under All a group with no result at all still has a number: the buy-ins, counted as lost. */
const ALL_LOST_WORD = t('Counted as a loss');

const READING_WORDS: Record<RoiReading, string> = {
  no_sample: t('No sample'),
  too_few: t('Too few'),
  results_missing: t('Results missing'),
  early: t('Early sign'),
  enough: t('Readable'),
};

/** A group's ROI reading in a word, and why. `reading`: which tournaments the money next to it counts. */
export function roiReadingWords(v: MoneyViews, th: TournamentFocusThresholds, reading: MoneyReading = DEFAULT_READING): { word: string; hint: string } {
  if (reading === 'all' && v.roi_reading === 'no_sample' && v.all.paid > 0) {
    return { word: ALL_LOST_WORD, hint: v.all.paid === 1 ? t('The paid tournament has no result and counts as a loss.') : t('No paid tournament has a result. Each counts as a loss.') };
  }
  const missingPaid = v.all.paid - v.known.paid;
  const paid = t('{count} paid {tournaments} with a result', { count: grouped(v.known.paid), tournaments: plural(v.known.paid, 'tournament') });
  const hints: Record<RoiReading, string> = {
    no_sample: t('No paid tournament with a result here.'),
    too_few: t('{paid}: under {min}, too few to read this ROI as good or bad.', { paid, min: grouped(th.roi_min_tournaments) }),
    results_missing: t('Results are missing for {missing} of {total} paid tournaments, over {share}. Imported results may skew ROI.', { missing: grouped(missingPaid), total: grouped(v.all.paid), share: pct(th.roi_max_no_result_share * 100, 0) }),
    early: t('{paid}: an early sign only, under {min}.', { paid, min: grouped(th.roi_enough_tournaments) }),
    enough: t('{paid}: enough to read.', { paid }),
  };
  const missing = reading === 'all' && missingPaid > 0
    ? (missingPaid === 1
      ? t(' This reading also counts the {count} without a result as a loss.', { count: grouped(missingPaid) })
      : t(' This reading also counts the {count} without a result as losses.', { count: grouped(missingPaid) }))
    : '';
  return { word: READING_WORDS[v.roi_reading], hint: `${hints[v.roi_reading]}${missing}` };
}

/** A group's money colour: only a readable group is good or bad. */
function verdictTone(value: number | null, reading: RoiReading, digits: number): FocusTone {
  if (value === null || reading === 'no_sample') return 'subtle';
  return reading === 'enough' ? moneyTone(value, digits) : 'plain';
}

export const roiText = (roi: number | null) => (roi === null ? NO_VALUE : `${signed(roi, 1)}%`);

/** Show how many tournaments contribute to partial totals. */
const costSample = (s: MoneyStats) => s.cost_sample < s.tournaments
  ? t('Costs known for {count} of {total}', { count: grouped(s.cost_sample), total: grouped(s.tournaments) })
  : null;

const netText = (s: MoneyStats, currency: string | null) => (s.net_won === null ? NO_VALUE : moneyText(s.net_won, currency, true));

function itmText(s: MoneyStats): string {
  const { hits, sample } = s.itm;
  return sample > 0 ? pct((hits / sample) * 100) : NO_VALUE;
}

function itmSub(s: MoneyStats): string {
  const { hits, sample, not_stated: notStated } = s.itm;
  return `${t('{hits} of {sample}', { hits: grouped(hits), sample: grouped(sample) })}${notStated > 0 ? `, ${t('{count} not stated', { count: grouped(notStated) })}` : ''}`;
}

const ITM_HINT = t('Tournaments where a cash can be said. Not stated: no result, or a knockout whose source gives money without saying which part is bounties.');

/** The money of a block or a group in one reading. */
export function moneyFigures(v: MoneyViews, reading: MoneyReading, currency: string | null, th: TournamentFocusThresholds): FocusFigure[] {
  const s = v[reading];
  const words = roiReadingWords(v, th, reading);
  const bounties: FocusFigure[] = s.bounty_won !== null || s.bounty_not_stated > 0
    ? [{
      key: 'bounty', caption: t('Bounties stated'), tone: 'plain',
      text: s.bounty_won === null ? NO_VALUE : moneyText(s.bounty_won, currency),
      sub: s.bounty_not_stated > 0 ? t('{count} not stated', { count: grouped(s.bounty_not_stated) }) : null,
      hint: t('Only bounties a source states. A knockout that does not say is counted apart, not as 0; some rooms leave bounties out of Received too, so Received and Net won can be short.'),
    }]
    : [];
  return [
    {
      key: 'roi', caption: 'ROI', text: roiText(s.roi), sub: words.word, tone: verdictTone(s.roi, v.roi_reading, 1),
      hint: `${words.hint} ${t('ROI divides net winnings by investment for tournaments with known positive costs. Prizes won at zero cost count only toward overall winnings.')}`,
    },
    { key: 'net', caption: t('Net won'), text: netText(s, currency), sub: costSample(s), tone: verdictTone(s.net_won, v.roi_reading, 2), hint: t('Received less invested, over tournaments with complete costs.') },
    { key: 'invested', caption: t('Invested'), text: s.invested === null ? NO_VALUE : moneyText(s.invested, currency), sub: t('{count} paid', { count: grouped(s.paid) }), tone: 'plain', hint: t('Buy-ins, re-entries, rebuys and add-ons for tournaments with complete costs.') },
    { key: 'received', caption: t('Received'), text: s.tournaments > 0 ? moneyText(s.received, currency) : NO_VALUE, sub: null, tone: 'plain', hint: t('All money in: prizes and bounties are not told apart, because some rooms give one total.') },
    { key: 'buyins', caption: t('Buy-ins won'), text: s.buyins_won === null ? NO_VALUE : signed(s.buyins_won, 1), sub: null, tone: verdictTone(s.buyins_won, v.roi_reading, 1), hint: t('Net won counted in each tournament\'s own buy-in.') },
    { key: 'itm', caption: 'ITM', text: itmText(s), sub: itmSub(s), tone: 'plain', hint: ITM_HINT },
    ...bounties,
  ];
}

// ── Selection row ──────────────────────────────────────────────────────────────────────────

function groupRows(block: CurrencyBlock, by: TournamentGroupBy): TournamentGroupRow[] {
  return block.groups.find((g) => g.by === by)?.rows ?? [];
}

const shareOf = (n: number, total: number) => (total > 0 ? pct((n / total) * 100, 0) : NO_VALUE);

/** What was played, from `totals.all` and the `format` group. Not a result, so no colour. */
export function selectionFigures(block: CurrencyBlock): FocusFigure[] {
  const s = block.totals.all;
  const n = s.tournaments;
  const of = (count: number) => t('{count} of {total}', { count: grouped(count), total: grouped(n) });
  const formats = groupRows(block, 'format');
  return [
    { key: 'tournaments', caption: t('Tournaments'), text: grouped(n), sub: null, tone: 'plain', hint: t('Each account counts once per tournament in this currency, including entries with no result.') },
    { key: 'reentries', caption: t('Re-entries'), text: grouped(s.reentries), sub: s.rebuys ? t('Rebuys · {count}', { count: grouped(s.rebuys) }) : null, tone: 'plain', hint: t('Re-entries come from the summary or are estimated from play after a bust. Rebuys count separately.') },
    {
      key: 'abi', caption: 'ABI', text: s.abi === null ? NO_VALUE : moneyText(s.abi, block.currency),
      sub: s.abi_sample < n ? t('{of} with a price', { of: of(s.abi_sample) }) : null, tone: 'plain', hint: t('Mean known price.'),
    },
    { key: 'turbo', caption: t('Turbo'), text: shareOf(s.turbo, n), sub: of(s.turbo), tone: 'plain', hint: SPEED_NOT_STATED_HINT },
    { key: 'hyper', caption: t('Hyper'), text: shareOf(s.hyper, n), sub: of(s.hyper), tone: 'plain', hint: SPEED_NOT_STATED_HINT },
    { key: 'speed', caption: t('Regular / not stated'), text: shareOf(s.speed_not_stated, n), sub: of(s.speed_not_stated), tone: 'plain', hint: SPEED_NOT_STATED_HINT },
    {
      key: 'format', caption: t('Format'), tone: 'plain', sub: null,
      text: formats.map((r) => `${st(r.label)} ${shareOf(r.all.tournaments, n)}`).join(', ') || NO_VALUE,
      hint: formats.map((r) => `${st(r.label)}: ${grouped(r.all.tournaments)}`).join(', '),
    },
  ];
}

// ── Groups: ROI by format, buy-in, bounty ... ──────────────────────────────────────────────

/** The groups a screen offers, in order. `result` belongs to the bridge: ROI by cashed or not says nothing. */
export const ROI_GROUPS: { by: TournamentGroupBy; label: string }[] = [
  { by: 'format', label: t('Format') },
  { by: 'buy_in', label: t('Buy-in') },
  { by: 'bounty', label: t('Bounty') },
  { by: 'speed', label: t('Speed') },
  { by: 'table_size', label: t('Table size') },
];

export interface GroupRowView {
  key: string;
  label: string;
  tournaments: string;
  noResult: string;
  paid: string;
  abi: string;
  net: string;
  netTone: FocusTone;
  roi: string;
  roiTone: FocusTone;
  reading: string;
  readingHint: string;
  itm: string;
  filter: Step[] | null;
  hint: string;
}

/** Rows in the order sent. Never sort them: a list by ROI reads as a verdict on each row. */
export function groupRowViews(block: CurrencyBlock, by: TournamentGroupBy, reading: MoneyReading, th: TournamentFocusThresholds): GroupRowView[] {
  return groupRows(block, by).map((row) => {
    const s = row[reading];
    const words = roiReadingWords(row, th, reading);
    return {
      key: row.key,
      label: st(row.label),
      tournaments: grouped(row.all.tournaments),
      noResult: grouped(row.all.no_result),
      paid: grouped(s.paid),
      abi: s.abi === null ? NO_VALUE : moneyText(s.abi, block.currency),
      net: netText(s, block.currency),
      netTone: verdictTone(s.net_won, row.roi_reading, 2),
      roi: roiText(s.roi),
      roiTone: verdictTone(s.roi, row.roi_reading, 1),
      reading: words.word,
      readingHint: [words.hint, costSample(s)].filter(Boolean).join(' '),
      itm: s.itm.sample > 0 || s.itm.not_stated > 0 ? itmSub(s) : NO_VALUE,
      filter: row.filter,
      hint: row.filter ? t('Narrow the filter to {label}', { label: st(row.label) }) : t('One tournament filter cannot select these entries exactly.'),
    };
  });
}

// ── Bridge: bb/100 to chips to money ───────────────────────────────────────────────────────

/** Left to right: the win rate, the bb it comes from, the chips, the money. */
export function bridgeFigures(v: MoneyViews, reading: MoneyReading, currency: string | null, th: TournamentFocusThresholds): FocusFigure[] {
  const s = v[reading];
  const enough = s.hands >= th.winrate_min_hands;
  const none = s.tournaments === 0;
  return [
    { key: 'bb100', caption: 'bb/100', text: winRateText(s.bb100), sub: `EV ${winRateText(s.ev_bb100)}`, tone: winRateTone(s.bb100, s.hands, enough), hint: winRateHint(s.hands, enough, th) },
    { key: 'bb', caption: t('bb won'), text: none ? NO_VALUE : signed(s.bb_won, 1), sub: none ? null : `EV ${signed(s.ev_bb_won, 1)}`, tone: 'plain', hint: t('Over {count} {hands} of whole tournaments.', { count: grouped(s.hands), hands: plural(s.hands, 'hand') }) },
    { key: 'chips', caption: t('Chips'), text: none ? NO_VALUE : signedCount(s.chips_won), sub: none ? null : `EV ${signedCount(s.ev_chips_won)}`, tone: 'plain', hint: t('Chips won and lost at the table. A prize is not a chip.') },
    { key: 'net', caption: t('Net won'), text: netText(s, currency), sub: costSample(s), tone: verdictTone(s.net_won, v.roi_reading, 2), hint: t('Received less invested, over tournaments with complete costs.') },
  ];
}

/**
 * What the bridge reads. It follows whole tournaments of the reading, the stack table above every
 * hand of the filter, so their bb/100 can differ: said whenever the hands do. Null when the reading
 * holds no tournament: the figures below say that with their dashes.
 */
export function bridgeSample(s: MoneyStats, depthHands: number): string | null {
  if (s.tournaments === 0) return null;
  const sample = t('{count} {hands} of {tournaments}', { count: grouped(s.hands), hands: plural(s.hands, 'hand'), tournaments: tournamentCount(s.tournaments) });
  return s.hands === depthHands ? t('Over {sample}.', { sample }) : t('Over {sample}, not the {depth} of the stack table above: its bb/100 reads other hands.', { sample, depth: grouped(depthHands) });
}

/** Said when bb/100 and money point different ways; null when they agree or one is missing. */
export function bridgeDisagreement(s: MoneyStats): string | null {
  if (s.bb100 === null || s.net_won === null || s.cost_sample < s.tournaments) return null;
  const rate = moneyTone(s.bb100, 2);
  const money = moneyTone(s.net_won, 2);
  if (rate === 'pos' && money === 'neg') return t('bb/100 is positive and money is negative here.');
  if (rate === 'neg' && money === 'pos') return t('bb/100 is negative and money is positive here.');
  return null;
}

export interface ResultRowView {
  key: string;
  label: string;
  tournaments: string;
  hands: string;
  bb100: string;
  ev: string;
  tone: FocusTone;
  hint: string;
  filter: Step[] | null;
}

/** bb/100 by cashed, did not cash, not stated. From `all`: `known` has no "not stated" tournament. */
export function resultRowViews(block: CurrencyBlock, th: TournamentFocusThresholds): ResultRowView[] {
  return groupRows(block, 'result').map((row) => {
    const s = row.all;
    const enough = s.hands >= th.winrate_min_hands;
    return {
      key: row.key,
      label: st(row.label),
      tournaments: grouped(s.tournaments),
      hands: `${grouped(s.hands)} ${plural(s.hands, 'hand')}`,
      bb100: winRateText(s.bb100),
      ev: winRateText(s.ev_bb100),
      tone: winRateTone(s.bb100, s.hands, enough),
      hint: winRateHint(s.hands, enough, th),
      filter: row.filter,
    };
  });
}

export interface TournamentRowView {
  id: string;
  name: string;
  date: string;
  price: string;
  hands: string;
  bb: string;
  bbTone: FocusTone;
  evBb: string;
  chips: string;
  place: string;
  reentries: string;
  received: string;
  net: string;
  netTone: FocusTone;
  /** Where the result comes from. */
  source: string;
  filter: Step[] | null;
}

const RESULT_SOURCES: Record<TournamentRow['result'], string> = {
  summary: t('Result from the summary file'),
  hands: t('Result from the hands'),
  none: t('No source states a result'),
};

function placeText(r: TournamentRow): string {
  if (r.place === null) return NO_VALUE;
  return r.total_players === null ? grouped(r.place) : `${grouped(r.place)} / ${grouped(r.total_players)}`;
}

function rowNet(r: TournamentRow): { net: string; netTone: FocusTone } {
  if (r.result === 'none') return { net: t('No result'), netTone: 'subtle' };
  if (r.net_won === null) return { net: r.entry_cost === null ? t('Price not stated') : t('Incomplete costs'), netTone: 'subtle' };
  return { net: moneyText(r.net_won, r.currency, true), netTone: moneyTone(r.net_won, 2) };
}

export function tournamentRowId(r: TournamentRow): string {
  return `${r.site_id}:${r.tournament_id}${r.account ? `:${r.account}` : ''}`;
}

export function tournamentRowName(r: TournamentRow): string {
  const name = r.name || t('Tournament {id}', { id: r.tournament_id });
  const entry = r.account ? `${r.account} · ${name}` : name;
  return r.hands > 0 && r.forced_ante_hands === r.hands ? `${t('All-in antes only')} · ${entry}` : entry;
}

/**
 * One block's tournaments in the order sent (first hand first). A row is what happened in one
 * tournament, not a reading of a sample, so its numbers keep their colour. A tournament without a
 * result stays in the list, whatever the reading: it is often the deepest run.
 */
export function tournamentRowViews(rows: readonly TournamentRow[], currency: string | null): TournamentRowView[] {
  return rows.filter((r) => r.currency === currency).map((r) => ({
    id: tournamentRowId(r),
    name: tournamentRowName(r),
    date: r.first_hand_at ? formatMediumDate(r.first_hand_at) : NO_VALUE,
    price: r.entry_cost === null ? NO_VALUE : moneyText(r.entry_cost, r.currency),
    hands: grouped(r.hands),
    bb: signed(r.bb_won, 1),
    bbTone: moneyTone(r.bb_won, 1),
    evBb: signed(r.ev_bb_won, 1),
    chips: signedCount(r.chips_won),
    place: placeText(r),
    reentries: grouped(r.reentries),
    received: r.received === null ? NO_VALUE : moneyText(r.received, r.currency),
    ...rowNet(r),
    source: RESULT_SOURCES[r.result],
    filter: r.filter,
  }));
}
