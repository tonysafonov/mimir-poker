/**
 * "Worth a look" (docs/specs/FIELD.md §11): four groups of the target's own hands, each with
 * numbers and never a verdict. The words of each card, its state, the card's figures, its rows, and
 * the context lines read from the response grid's data (§11.2). Pure; drawn by
 * components/opponents/AuditCards.tsx. Contract: ./types.ts `AuditCard`, `AuditRow`,
 * `ResponsesResponse`.
 *
 * Hand2Note has no such cards: what each card counts, its words and the thresholds are Mimir
 * Poker's own. Not checked against Hand2Note: chosen.
 */
import { t } from '@/lib/i18n';
import { grouped, plural, signed } from '@/lib/format';
import { wilsonBand } from '@/lib/modern/compare';
import type { Step } from '../reports/types';
import { bandPct, pctWithBand, POST_BUCKET_LABELS, postBucketInText } from './strength';
import {
  POST_SIZE_BUCKETS,
  type AuditCard,
  type AuditKey,
  type AuditRow,
  type Band,
  type PostSizeBucket,
  type ResponseRowKey,
  type ResponsesResponse,
} from './types';

// ── Thresholds ──────────────────────────────────────────────────────────────────────────────

/**
 * Hands a card needs before its numbers and rows show, and a row before its share does (§11.2,
 * §16.1): below it the card reads "Too few hands to look at yet (N)." and a row shows its count
 * only, faint. Not checked against Hand2Note: chosen.
 */
export const AUDIT_MIN_HANDS = 10;

/**
 * Bets a size needs to enter a context line (§11.2): the response grid's `RESPONSE_MIN_BETS`
 * (lib/opponents/responses.ts), the same 10. Not checked against Hand2Note: chosen.
 */
export const AUDIT_CONTEXT_MIN_BETS = 10;

// ── Words ───────────────────────────────────────────────────────────────────────────────────

/** The block's heading (§2.8): "Worth a look", or "Worth a look: <name>'s hands". */
export function auditsHeading(name: string | null): string {
  return name ? t("Worth a look: {name}'s hands", { name }) : t('Worth a look');
}

/** Card titles (§18). */
export const AUDIT_TITLES: Readonly<Record<AuditKey, string>> = {
  river_nothing_bets_vs_fish: t('River bets with nothing, answered by a fish'),
  river_checkback_top_pair: t('River checked behind with top pair or better'),
  river_calls_by_size: t('River calls by bet size'),
  folds_to_delayed: t('Folds to a delayed c-bet'),
};

/** One plain sentence of what a card counts (§11.2), with the target's name when not the hero. */
export function auditSentence(key: AuditKey, name: string | null): string {
  switch (key) {
    case 'river_nothing_bets_vs_fish':
      return name
        ? t("{name}'s river bets with nothing (a missed hand or ace high) where at least one opponent still to act was a fish, and how often the bet won the pot at once.", { name })
        : t('Your river bets with nothing (a missed hand or ace high) where at least one opponent still to act was a fish, and how often the bet won the pot at once.');
    case 'river_checkback_top_pair':
      return name
        ? t('River hands where an opponent checked and {name} checked behind last to act with top pair or better, and how often {name} won at showdown.', { name })
        : t('River hands where an opponent checked and you checked behind last to act with top pair or better, and how often you won at showdown.');
    case 'river_calls_by_size':
      return name
        ? t("{name}'s calls of a river bet by the bet's size, how often {name} won at showdown, and the share a call of that size needs.", { name })
        : t("Your calls of a river bet by the bet's size, how often you won at showdown, and the share a call of that size needs.");
    case 'folds_to_delayed':
      return name
        ? t('Turns where the flop went without a bet and the preflop raiser bet into {name}, and how often {name} folded.', { name })
        : t('Turns where the flop went without a bet and the preflop raiser bet into you, and how often you folded.');
  }
}

/** What a card's share counts (§11.1). */
export const AUDIT_SHARE_WORDS: Readonly<Record<AuditKey, string>> = {
  river_nothing_bets_vs_fish: t('Won the pot at once'),
  river_checkback_top_pair: t('Won at showdown'),
  river_calls_by_size: t('Won at showdown'),
  folds_to_delayed: t('Folded'),
};

/** What a card's needed band is a share of; null where the card has none (§11.1). */
export function auditNeededText(key: AuditKey, band: Band | null): string | null {
  if (!band) return null;
  if (key === 'river_nothing_bets_vs_fish') return t('Needs {band} folds', { band: bandPct(band) });
  if (key === 'river_calls_by_size') return t('Needs to win {band}', { band: bandPct(band) });
  return null;
}

/** The card's tooltip (§11.1, §11.2): what its hands and "Open these hands" mean. */
export function auditTooltip(key: AuditKey, name: string | null): string {
  switch (key) {
    case 'river_nothing_bets_vs_fish':
      return t(
        'Nothing includes a nut flush blocker, a missed draw, ace high or high card on the river. Hands that play the board are excluded. A fish must meet the minimum sample in your reg rule. The bet wins at once when everyone left to act folds and nobody is already all-in behind it. Open these hands shows all such river bets, including those against other players. The required fold share is risk ÷ (pot + risk).',
      );
    case 'river_checkback_top_pair':
      return t('Includes top pair with any kicker, overpairs and all hands from two pair up on the river. Reading each hand can make this card slower to load.');
    case 'river_calls_by_size':
      return t(
        'Sizes use the pot before the bet. A call after another call counts at the original price. A call after a raise is excluded. For a bet of r times the pot, the break-even win rate is r ÷ (1 + 2 × r).',
      );
    case 'folds_to_delayed':
      return name
        ? t("Chances to face the bet, in position and out of position. A row opens every hand where {name} faced the bet, whatever {name} answered.", { name })
        : t('Chances to face the bet, in position and out of position. A row opens every hand where you faced the bet, whatever you answered.');
  }
}

/** The faced-bet classes of the river calls card (the Bet Sizing call classes, §11.1). */
export const CALL_CLASS_LABELS: Readonly<Record<string, string>> = {
  call_vs_le_35: postBucketInText('bet_le_35'),
  call_vs_35_50: postBucketInText('bet_35_50'),
  call_vs_50_70: postBucketInText('bet_50_70'),
  call_vs_70_100: postBucketInText('bet_70_100'),
  call_vs_100_150: postBucketInText('bet_100_150'),
  call_vs_gt_150: postBucketInText('bet_gt_150'),
};

/** A row's label on its card. */
export function auditRowLabel(card: AuditKey, key: string): string {
  if (card === 'river_nothing_bets_vs_fish' && key in POST_BUCKET_LABELS) {
    return postBucketInText(key as PostSizeBucket);
  }
  if (card === 'river_calls_by_size' && key in CALL_CLASS_LABELS) return CALL_CLASS_LABELS[key];
  if (key === 'ip') return t('In position');
  if (key === 'oop') return t('Out of position');
  if (key === 'all') return t('All');
  return key;
}

/** "12 hands" / "1 hand". */
export function handsWord(n: number): string {
  return `${grouped(n)} ${plural(n, 'hand')}`;
}

/** bb per hand as "+0.42 bb" (signed, two decimals). Neutral on screen: the cards judge nothing. */
export function bbPerHandText(v: number): string {
  return t('{bb} bb per hand', { bb: signed(v, 2) });
}

/** Its interval as "[-0.10 to +0.94]". */
export function bbBandText(ci: Band): string {
  return `[${t('{low} to {high}', { low: signed(ci[0], 2), high: signed(ci[1], 2) })}]`;
}

// ── Card view ───────────────────────────────────────────────────────────────────────────────

export interface AuditFigure {
  /** "57% [53–61]" / "+0.42 bb per hand". */
  text: string;
  /** The interval on its own ("[-0.10 to +0.94]"); null when there is none. */
  band: string | null;
}

export interface AuditRowView {
  key: string;
  label: string;
  hands: number;
  handsText: string;
  /** False under `AUDIT_MIN_HANDS`: drawn faint, the count only. */
  readable: boolean;
  share: AuditFigure | null;
  bb: AuditFigure | null;
  needed: string | null;
  steps: Step[] | null;
  /**
   * The row arrow's tooltip with the backend's open count (§11.2): "Open these 142 hands", the fish
   * card's "Open all 140 such river bets of this size: …"; null without `open_hands` (the card's).
   */
  openHint: string | null;
}

export type AuditCardState =
  /** `available` false (the fish card in tournaments). */
  | 'unavailable'
  /** No hands of the kind under the filter. */
  | 'none'
  /** Fewer than `AUDIT_MIN_HANDS`. */
  | 'too_few'
  | 'ok';

export interface AuditCardView {
  key: AuditKey;
  title: string;
  sentence: string;
  tooltip: string;
  state: AuditCardState;
  /** The state's line ('unavailable', 'none', 'too_few'); null when 'ok'. */
  stateText: string | null;
  hands: number;
  handsText: string;
  shareWord: string;
  /** Pooled over the card's rows; null when 'ok' is not the state or no row has a share. */
  share: AuditFigure | null;
  /**
   * bb per hand with its interval, from the card totals (`AuditCard.bb_per_hand`,
   * `bb_per_hand_ci`, pooled per hand over every row, §11.1 "Card totals"), a card of several rows
   * too. A response recorded before the totals (the landing demo) falls back to a one-row card's
   * row and shows none on a card of several rows: never a bare figure without its interval.
   */
  bb: AuditFigure | null;
  /** The card's needed band; only when the card is one row (the rows carry their own). */
  needed: string | null;
  /** Rows with hands, in the response's order; empty unless 'ok'. */
  rows: AuditRowView[];
  steps: Step[] | null;
  /**
   * The open button's words with the backend's open count (§11.2): "Open these 142 hands", the
   * fish card's "Open all 893 such river bets"; null = "Open these hands" (no `open_hands`).
   */
  openLabel: string | null;
  /**
   * Both numbers, where what the card counts and what its steps open differ by design (§2.6
   * "Open counts", §11.1): the fish card's "175 bets answered by a fish · opens all 893 such
   * river bets", the calls card's "592 calls · opens 590 hands". Null when they are the same (the
   * delayed and check-back cards) or the response has no `open_hands`.
   */
  openCount: string | null;
  /** The row arrows' tooltip when a row has no count of its own; null = "Open these hands". */
  rowOpenHint: string | null;
}

function shareFigure(hits: number, opps: number): AuditFigure | null {
  if (!(opps > 0)) return null;
  const value = (hits / opps) * 100;
  return { text: pctWithBand(value, wilsonBand(value, opps)), band: null };
}

function rowShare(row: AuditRow): AuditFigure | null {
  const s = row.share;
  if (!s || s.pct === null || !(s.opps > 0)) return null;
  return { text: pctWithBand(s.pct, s.ci), band: null };
}

function rowBb(row: AuditRow): AuditFigure | null {
  if (row.bb_per_hand === null) return null;
  return { text: bbPerHandText(row.bb_per_hand), band: row.bb_per_hand_ci ? bbBandText(row.bb_per_hand_ci) : null };
}

function rowView(card: AuditKey, row: AuditRow): AuditRowView {
  const readable = row.hands >= AUDIT_MIN_HANDS;
  return {
    key: row.key,
    label: auditRowLabel(card, row.key),
    hands: row.hands,
    handsText: handsWord(row.hands),
    readable,
    share: readable ? rowShare(row) : null,
    bb: readable ? rowBb(row) : null,
    needed: readable ? auditNeededText(card, row.required) : null,
    steps: row.steps,
    openHint: rowOpenHint(card, row.open_hands),
  };
}

/** `open_hands` when the response has it: missing from responses recorded before it (the landing demo). */
function known(n: number | null | undefined): n is number {
  return typeof n === 'number';
}

/** "Open these 142 hands" / "Open this hand" (§11.2). */
export function openTheseText(n: number): string {
  return n === 1 ? t('Open this hand') : t('Open these {n} hands', { n: grouped(n) });
}

function rowOpenHint(card: AuditKey, open: number | null | undefined): string | null {
  if (!known(open)) return null;
  return card === 'river_nothing_bets_vs_fish'
    ? t('Open all {n} such river bets of this size: not only those answered by a fish.', { n: grouped(open) })
    : openTheseText(open);
}

/** The card's count beside its open count where the two differ by design (§11.1 "Open counts"); null otherwise. */
export function auditOpenCount(key: AuditKey, hands: number, open: number | null | undefined): string | null {
  if (!known(open)) return null;
  const n = grouped(open);
  const count = grouped(hands);
  // the fish card always says both: its count and its opened bets are different things, even when equal
  if (key === 'river_nothing_bets_vs_fish') {
    return hands === 1
      ? t('1 bet answered by a fish · opens all {n} such river bets', { n })
      : t('{count} bets answered by a fish · opens all {n} such river bets', { count, n });
  }
  if (open === hands) return null;
  if (key === 'river_calls_by_size') {
    return hands === 1
      ? t('1 call · opens {n} hands', { n })
      : t('{count} calls · opens {n} hands', { count, n });
  }
  // the delayed and check-back cards open exactly what they count (§11.1); said if ever not
  return t('{count} counted · opens {n} hands', { count, n });
}

/** The open words of a card (§11.1, §2.6): the button, the both-numbers line, the row arrows' fallback. */
function openWords(key: AuditKey, hands: number, open: number | null | undefined): Pick<AuditCardView, 'openLabel' | 'openCount' | 'rowOpenHint'> {
  const fish = key === 'river_nothing_bets_vs_fish';
  let openLabel: string | null = null;
  if (fish) openLabel = known(open) ? t('Open all {n} such river bets', { n: grouped(open) }) : t('Open all such river bets');
  else if (known(open)) openLabel = openTheseText(open);
  return {
    openLabel,
    openCount: auditOpenCount(key, hands, open),
    rowOpenHint: fish ? t('Open all such river bets of this size: not only those answered by a fish, so more hands than this row counts.') : null,
  };
}

/** A card total's bb per hand with its interval; null without both (never a bare figure, §11.2). */
function cardBb(card: AuditCard): AuditFigure | null {
  if (!known(card.bb_per_hand) || !card.bb_per_hand_ci) return null;
  return { text: bbPerHandText(card.bb_per_hand), band: bbBandText(card.bb_per_hand_ci) };
}

/** A card total's share with its interval; null when the response has none. */
function cardShare(card: AuditCard): AuditFigure | null {
  const s = card.share;
  if (!s || s.pct === null || !(s.opps > 0)) return null;
  return { text: pctWithBand(s.pct, s.ci), band: null };
}

/**
 * Everything a card draws. The card figures are the card totals (`AuditCard.share`,
 * `bb_per_hand`, `bb_per_hand_ci`, §11.1 "Card totals"); a response recorded before them (the
 * landing demo) pools the share from its rows and takes bb per hand from a one-row card only. The
 * needed band shows at card level only on a one-row card (the rows carry their own).
 */
export function auditCardView(card: AuditCard, name: string | null): AuditCardView {
  const base = {
    key: card.key,
    title: AUDIT_TITLES[card.key],
    sentence: auditSentence(card.key, name),
    tooltip: auditTooltip(card.key, name),
    hands: card.hands,
    handsText: handsWord(card.hands),
    shareWord: AUDIT_SHARE_WORDS[card.key],
    steps: card.steps,
    ...openWords(card.key, card.hands, card.open_hands),
  };
  const empty = { share: null, bb: null, needed: null, rows: [] as AuditRowView[] };
  if (!card.available) {
    return { ...base, ...empty, state: 'unavailable', stateText: t("Needs your reg rule's types: cash only.") };
  }
  if (card.hands <= 0) {
    return { ...base, ...empty, state: 'none', stateText: t('None in these hands.') };
  }
  if (card.hands < AUDIT_MIN_HANDS) {
    return { ...base, ...empty, state: 'too_few', stateText: t('Too few hands to look at yet ({n}).', { n: grouped(card.hands) }) };
  }
  const rows = card.rows.filter((r) => r.hands > 0);
  let hits = 0;
  let opps = 0;
  for (const r of rows) {
    if (r.share) {
      hits += r.share.hits;
      opps += r.share.opps;
    }
  }
  const single = card.rows.length === 1 ? card.rows[0] : null;
  // Never a bare bb per hand: without an interval -4.71 over 175 hands reads as firm as the rest
  const totals = known(card.bb_per_hand) || card.share !== undefined;
  const bb: AuditFigure | null = totals ? cardBb(card) : single ? rowBb(single) : null;
  return {
    ...base,
    state: 'ok',
    stateText: null,
    share: (totals ? cardShare(card) : null) ?? shareFigure(hits, opps),
    bb,
    needed: single ? auditNeededText(card.key, single.required) : null,
    // a one-row card says it all in its figures
    rows: single ? [] : rows.map((r) => rowView(card.key, r)),
  };
}

/**
 * The cards in `AUDIT_KEYS` order (§11.2) from the SQL response and the check-back response; a
 * card the responses lack is null (still loading, failed, or not sent).
 */
export function auditCardByKey(cards: readonly AuditCard[] | undefined, key: AuditKey): AuditCard | null {
  return cards?.find((c) => c.key === key) ?? null;
}

// ── Context lines (§11.2), from the response grid's data ──────────────────────────────────────

/** The river rows whose `vs_me` calls the check-back card's line sums. */
export const RIVER_CONTEXT_ROWS: readonly ResponseRowKey[] = ['river_barrel', 'river_after_check', 'river_lead'];

export interface CallContextItem {
  bucket: PostSizeBucket;
  /** The target's river bets of the size over the three rows. */
  bets: number;
  /** Of them, called (and nobody raised). */
  calls: number;
  /** calls / bets × 100. */
  share: number;
  ci: Band | null;
}

/**
 * The target's river bets per size summed over river_barrel / river_after_check / river_lead, and
 * how often the field called them (`vs_me.call`); sizes under `AUDIT_CONTEXT_MIN_BETS` bets left
 * out. `POST_SIZE_BUCKETS` order.
 */
export function riverCallItems(resp: ResponsesResponse | undefined | null): CallContextItem[] {
  if (!resp) return [];
  const sums = new Map<PostSizeBucket, { bets: number; calls: number }>();
  for (const row of resp.rows) {
    if (!RIVER_CONTEXT_ROWS.includes(row.key)) continue;
    for (const cell of row.cells) {
      const side = cell.vs_me;
      if (!side || !(side.bets > 0)) continue;
      const bucket = cell.bucket as PostSizeBucket;
      const s = sums.get(bucket) ?? { bets: 0, calls: 0 };
      s.bets += side.bets;
      s.calls += side.call?.hits ?? 0;
      sums.set(bucket, s);
    }
  }
  const out: CallContextItem[] = [];
  for (const bucket of POST_SIZE_BUCKETS) {
    const s = sums.get(bucket);
    if (!s || s.bets < AUDIT_CONTEXT_MIN_BETS) continue;
    const share = (s.calls / s.bets) * 100;
    out.push({ bucket, bets: s.bets, calls: s.calls, share, ci: wilsonBand(share, s.bets) });
  }
  return out;
}

/** "When you bet the river, they called: >50–70% pot 41% [37–45] · …"; null without a readable size. */
export function riverCallContext(resp: ResponsesResponse | undefined | null, name: string | null): string | null {
  const items = riverCallItems(resp);
  if (items.length === 0) return null;
  const list = items.map((i) => `${postBucketInText(i.bucket)} ${pctWithBand(i.share, i.ci)}`).join(' · ');
  return name
    ? t('When {name} bet the river, they called: {list}', { name, list })
    : t('When you bet the river, they called: {list}', { list });
}

export interface NeedContextItem {
  bucket: PostSizeBucket;
  required: Band;
  bets: number;
}

/**
 * The `turn_delayed` row's needed fold band per size, where the size has at least
 * `AUDIT_CONTEXT_MIN_BETS` bets (both sides). All-in / short has no band.
 */
export function delayedNeedItems(resp: ResponsesResponse | undefined | null): NeedContextItem[] {
  const row = resp?.rows.find((r) => r.key === 'turn_delayed');
  if (!row) return [];
  const out: NeedContextItem[] = [];
  for (const cell of row.cells) {
    if (!cell.required || cell.bets < AUDIT_CONTEXT_MIN_BETS) continue;
    out.push({ bucket: cell.bucket as PostSizeBucket, required: cell.required, bets: cell.bets });
  }
  return out;
}

/** "A delayed c-bet needs, in folds: >50–70% pot 33–41% · …"; null without a readable size. */
export function delayedNeedContext(resp: ResponsesResponse | undefined | null): string | null {
  const items = delayedNeedItems(resp);
  if (items.length === 0) return null;
  const list = items.map((i) => `${postBucketInText(i.bucket)} ${bandPct(i.required)}`).join(' · ');
  return t('A delayed c-bet needs, in folds: {list}', { list });
}

/** The line a bet-facts response adds while the background fill runs (§2.7). */
export function unstoredLine(unstored: number, name: string | null): string | null {
  if (!(unstored > 0)) return null;
  const n = grouped(unstored);
  return name
    ? t("Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.", { n, name })
    : t('Bet numbers are being filled in: {n} of your hands are not counted yet.', { n });
}
