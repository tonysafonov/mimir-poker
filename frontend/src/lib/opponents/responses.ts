/**
 * Response to your bets, pure (spec docs/specs/FIELD.md §7.3; contract ./types.ts `ResponsesResponse`).
 * Rows grouped by street, the size columns per bucket kind, each cell's three lines (Needs, Against
 * everyone, Against you) under the chosen share (everyone folded / called / raised), the neutral
 * carets against the needed band, the flat-response badge, "Your sizes", the too-thin cohort, the
 * hidden empty rows and the click-through words. Nothing here judges a number: no colour, no verdict
 * word (§0.5); a difference reads "worth a look" with its numbers.
 *
 * Hand2Note shows no field: every threshold and rule below is Mimir Poker's own. The size buckets
 * of postflop bets and first raises are the Bet Sizing buckets the stat popup shows.
 * Tests: tests/field-responses.test.ts.
 */
import { fixed, grouped, pct, plural, shareWithBand } from '@/lib/format';
import { intervalsApart } from '@/lib/focus/rank';
import { COMPARE_THIN_SAMPLE, wilsonBand } from '@/lib/modern/compare';
import type { Step, Street } from '@/lib/reports/types';
import type { FieldBlockContext } from './blocks';
import { POST_BUCKET_LABELS } from './strength';
import {
  POST_SIZE_BUCKETS, PRE_SIZE_BUCKETS, RERAISE_SIZE_BUCKETS, RESPONSE_ROWS,
  type Band, type BetAnswers, type CohortKey, type Frequency, type ResponseCell, type ResponseRow,
  type ResponseRowKey, type ResponsesResponse, type SizeBucket,
} from './types';
import { t, tc } from '@/lib/i18n';

// ── Thresholds (FIELD.md §16.1) ─────────────────────────────────────────────────────────────

/** Under this many bets a side shows only its count ("7 bets"). Not checked against Hand2Note: chosen. */
export const RESPONSE_MIN_BETS = 10;
/** Under this many bets a side's share is faint (it keeps its interval). Not checked against Hand2Note: chosen. */
export const RESPONSE_THIN_BETS = 50;
/**
 * A cohort is too thin to read by size when more than this share of the cells that have field bets
 * under All keep fewer than `RESPONSE_MIN_BETS` field bets under the cohort. Not checked against
 * Hand2Note: chosen.
 */
export const COHORT_THIN_SHARE = 0.8;
/** Readable sizes (no_room left out) a row needs for the flat-response badge. Not checked against Hand2Note: chosen. */
export const FLAT_MIN_BUCKETS = 3;
/** Bets a size needs to be readable for the flat-response badge. Not checked against Hand2Note: chosen. */
export const FLAT_MIN_BETS = 50;
/** Fold shares within this many points of each other read as flat. Not checked against Hand2Note: chosen. */
export const FLAT_MAX_POINTS = 5;
/**
 * Bets each field side needs before two fields' shares are marked apart (§12): the same number as
 * `FIELD_COMPARE_MIN` in lib/opponents/compare-fields.ts (= `COMPARE_THIN_SAMPLE`). Not checked
 * against Hand2Note: chosen.
 */
export const RESPONSE_COMPARE_MIN = COMPARE_THIN_SAMPLE;

// ── Views, sides, words ─────────────────────────────────────────────────────────────────────

/** Which share the cells show (the toggle, §7.3): everyone folded (default), called, raised. */
export type ResponseView = 'fold' | 'call' | 'raise';
export const RESPONSE_VIEWS: readonly ResponseView[] = ['fold', 'call', 'raise'];
export const RESPONSE_VIEW_WORDS: Readonly<Record<ResponseView, string>> = {
  fold: t('Everyone folded'),
  call: t('Called'),
  raise: t('Raised'),
};

/** The two sides of a number (§1.2, §1.3). */
export type ResponseSide = 'field' | 'vs_me';

/** "Against everyone" (§1.2). */
export const AGAINST_EVERYONE = t('Against everyone');

/** "Against you" for the hero, "Against <name>" for another target (§2.8). */
export function againstTargetWord(name: string | null): string {
  return name === null ? t('Against you') : t('Against {name}', { name });
}

export function sideWord(side: ResponseSide, name: string | null): string {
  return side === 'field' ? AGAINST_EVERYONE : againstTargetWord(name);
}

/** The block's heading (§2.8): "Response to your bets" / "Response to <name>'s bets". */
export function responsesHeading(name: string | null): string {
  return name === null ? t('Response to your bets') : t("Response to {name}'s bets", { name });
}

/** The measure, said once next to the heading (§7.3). */
export const RESPONSES_MEASURE = t('per bet: did everyone fold, did someone call, did someone raise');

/** The Needs line's name and tooltip (§7.3). */
export const NEEDS_WORD = t('Needs');
export const NEEDS_HINT = t('Middle 80% of the fold shares the bets in this cell need (yours and theirs): risk ÷ (pot + risk).');

/** The caption under the grid (§7.3, §6.2). */
export const RESPONSES_CAPTION = t(
  'Needs is the break-even fold rate, risk ÷ (pot + risk). Preflop re-raises are multiples of the previous raise. All-in / short includes raises leaving 1.5bb or less.',
);

/** The field side's tooltip (§1.2, §2.6): bets made once the target had folded; no step selects other players' bets. */
export function fieldLineHint(name: string | null): string {
  return name === null
    ? t("Other players' bets after you folded: no filter opens them.")
    : t("Other players' bets after {name} folded: no filter opens them.", { name });
}

/** Empty grid (§7.3). */
export const NO_BETS = t('No bets in these hands.');

/** The bet facts are still being filled in (§2.7, §6.6); null when every hand is counted. */
export function unstoredLine(unstored: number, name: string | null): string | null {
  if (!(unstored > 0)) return null;
  return name === null
    ? t('Bet numbers are being filled in: {n} of your hands are not counted yet.', { n: grouped(unstored) })
    : t("Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.", { n: grouped(unstored), name });
}

/** "7 bets" */
export function betsText(n: number): string {
  return `${grouped(n)} ${plural(n, 'bet')}`;
}

// ── Cohort words (§3.1, §7.3) ───────────────────────────────────────────────────────────────

/** The cohort as the answering players, a plural noun phrase ("fish", "regs"); null for All. */
export function cohortNoun(cohort: CohortKey): string | null {
  if (cohort === 'fish') return tc('answering players', 'fish');
  if (cohort === 'reg') return tc('answering players', 'regs');
  if (cohort === 'untyped') return tc('answering players', 'players without a type');
  return null;
}

/** The header's cohort line ("Answered by fish"); null for All. */
export function answeredByLine(cohort: CohortKey): string | null {
  const noun = cohortNoun(cohort);
  return noun === null ? null : t('Answered by {cohort}', { cohort: noun });
}

/**
 * The cohort as one opponent, after "was" ("a fish", "a reg"); null for All. Its own dictionary
 * context, since Russian puts it in another case than `cohortNoun`.
 */
export function cohortOne(cohort: CohortKey): string | null {
  if (cohort === 'fish') return tc('one opponent was', 'a fish');
  if (cohort === 'reg') return tc('one opponent was', 'a reg');
  if (cohort === 'untyped') return tc('one opponent was', 'a player without a type');
  return null;
}

/**
 * The cohort rule a block's cells follow (§3.1); null for All. `bet`: the response grid counts a
 * bet when every opponent still to act after it (§6.4: its responders and those who answer a
 * later raise of the street) is in the cohort (§7.3): "Bets where every opponent still to act
 * was a fish."; `answer`: How they fight back counts the answering player's own answers (§8).
 * Not checked against Hand2Note: chosen.
 */
export function cohortRuleHint(cohort: CohortKey, of: 'bet' | 'answer' = 'bet'): string | null {
  const noun = cohortNoun(cohort);
  const one = cohortOne(cohort);
  if (noun === null || one === null) return null;
  return of === 'bet'
    ? t('Bets where every opponent still to act was {who}.', { who: one })
    : t('Only the answers of {cohort}.', { cohort: noun });
}

// ── Rows and buckets (§7.2, §18) ────────────────────────────────────────────────────────────

/** The size kind of a row's columns: first raises (bb), re-raises (× the raise), postflop (pot). */
export type BucketKind = 'pre' | 'reraise' | 'post';

export const ROW_KIND: Readonly<Record<ResponseRowKey, BucketKind>> = {
  open: 'pre', steal_co: 'pre', steal_btn: 'pre', steal_sb: 'pre', iso: 'pre',
  three_bet_ip: 'reraise', three_bet_oop: 'reraise', squeeze: 'reraise', four_bet: 'reraise',
  flop_cbet_srp_ip: 'post', flop_cbet_srp_oop: 'post', flop_cbet_3bp_ip: 'post', flop_cbet_3bp_oop: 'post',
  flop_cbet_multiway: 'post', flop_bet_vs_check: 'post',
  turn_barrel: 'post', turn_delayed: 'post', turn_probe: 'post',
  river_barrel: 'post', river_after_check: 'post', river_lead: 'post',
};

export const ROW_STREET: Readonly<Record<ResponseRowKey, Street>> = {
  open: 'preflop', steal_co: 'preflop', steal_btn: 'preflop', steal_sb: 'preflop', iso: 'preflop',
  three_bet_ip: 'preflop', three_bet_oop: 'preflop', squeeze: 'preflop', four_bet: 'preflop',
  flop_cbet_srp_ip: 'flop', flop_cbet_srp_oop: 'flop', flop_cbet_3bp_ip: 'flop', flop_cbet_3bp_oop: 'flop',
  flop_cbet_multiway: 'flop', flop_bet_vs_check: 'flop',
  turn_barrel: 'turn', turn_delayed: 'turn', turn_probe: 'turn',
  river_barrel: 'river', river_after_check: 'river', river_lead: 'river',
};

/** Row labels (§18). */
export const RESPONSE_ROW_LABELS: Readonly<Record<ResponseRowKey, string>> = {
  open: t('Open (EP / MP)'),
  steal_co: t('Steal from CO'),
  steal_btn: t('Steal from BTN'),
  steal_sb: t('Steal from SB'),
  iso: t('Isolation raise'),
  three_bet_ip: t('3-bet in position'),
  three_bet_oop: t('3-bet out of position'),
  squeeze: t('Squeeze'),
  four_bet: t('4-bet'),
  flop_cbet_srp_ip: t('Flop c-bet · single-raised · in position'),
  flop_cbet_srp_oop: t('Flop c-bet · single-raised · out of position'),
  flop_cbet_3bp_ip: t('Flop c-bet · 3-bet pot · in position'),
  flop_cbet_3bp_oop: t('Flop c-bet · 3-bet pot · out of position'),
  flop_cbet_multiway: t('Flop c-bet · multiway'),
  flop_bet_vs_check: t('Flop bet after the raiser checked'),
  turn_barrel: t('Turn barrel'),
  turn_delayed: t('Turn delayed c-bet'),
  turn_probe: t('Turn probe'),
  river_barrel: t('River barrel'),
  river_after_check: t('River bet after a checked turn'),
  river_lead: t('River lead'),
};

export const STREET_WORDS: Readonly<Record<Street, string>> = {
  preflop: t('Preflop'),
  flop: t('Flop'),
  turn: t('Turn'),
  river: t('River'),
};

/** The sub-table titles of the preflop bucket kinds (§7.3). */
export const BUCKET_KIND_WORDS: Readonly<Record<BucketKind, string>> = {
  pre: t('First raises, raise-to in bb'),
  reraise: t('Re-raises, × the raise they re-raise'),
  post: t('Bet size, share of the pot'),
};

export function bucketsOf(kind: BucketKind): readonly SizeBucket[] {
  return kind === 'pre' ? PRE_SIZE_BUCKETS : kind === 'reraise' ? RERAISE_SIZE_BUCKETS : POST_SIZE_BUCKETS;
}

/** Column labels shared with the showdown and audit cards (§7.3). */
export const BUCKET_LABELS: Readonly<Record<SizeBucket, string>> = {
  ...POST_BUCKET_LABELS,
  pre_open_2bb: '2bb',
  pre_open_2_25bb: '>2–2.5bb',
  pre_open_25_3bb: '>2.5–3bb',
  pre_open_gt_3bb: '>3bb',
  rr_le_3x: '≤3x',
  rr_3_35x: '>3–3.5x',
  rr_35_4x: '>3.5–4x',
  rr_gt_4x: '>4x',
};

export function bucketLabel(bucket: SizeBucket): string {
  return BUCKET_LABELS[bucket] ?? bucket;
}

/** Bets of a row, both sides together. */
export function rowBets(row: ResponseRow): number {
  return (row.total.field?.bets ?? 0) + (row.total.vs_me?.bets ?? 0);
}

/** One sub-table: a bucket kind's columns and its rows. */
export interface ResponseTable {
  kind: BucketKind;
  buckets: readonly SizeBucket[];
  rows: ResponseRow[];
}

/** One street of the grid. */
export interface ResponseGroup {
  street: Street;
  title: string;
  tables: ResponseTable[];
}

/**
 * The grid's rows grouped by street in `RESPONSE_ROWS` order, preflop split into first raises and
 * re-raises (§7.3). Rows with no bet on either side are left out and counted in `hidden`; a street
 * or a sub-table without rows is left out.
 */
export function responseGroups(rows: readonly ResponseRow[]): { groups: ResponseGroup[]; hidden: number } {
  const order = new Map(RESPONSE_ROWS.map((k, i) => [k, i]));
  const sorted = [...rows].sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
  const shown = sorted.filter((r) => rowBets(r) > 0);
  const hidden = sorted.length - shown.length;
  const groups: ResponseGroup[] = [];
  for (const street of ['preflop', 'flop', 'turn', 'river'] as const) {
    const ofStreet = shown.filter((r) => (ROW_STREET[r.key] ?? r.street) === street);
    const kinds: BucketKind[] = street === 'preflop' ? ['pre', 'reraise'] : ['post'];
    const tables = kinds
      .map((kind) => ({ kind, buckets: bucketsOf(kind), rows: ofStreet.filter((r) => (ROW_KIND[r.key] ?? 'post') === kind) }))
      .filter((tb) => tb.rows.length > 0);
    if (tables.length > 0) groups.push({ street, title: STREET_WORDS[street], tables });
  }
  return { groups, hidden };
}

/** The line under the grid about the rows left out (§7.3); null when none is. */
export function hiddenRowsLine(hidden: number): string | null {
  if (hidden <= 0) return null;
  return hidden === 1
    ? t('1 spot without bets in these hands is hidden.')
    : t('{n} spots without bets in these hands are hidden.', { n: grouped(hidden) });
}

/** The cell of `bucket` in a row; undefined when the row lacks it. */
export function cellOf(row: ResponseRow | undefined, bucket: SizeBucket): ResponseCell | undefined {
  return row?.cells.find((c) => c.bucket === bucket);
}

export function rowOf(response: ResponsesResponse | undefined, key: ResponseRowKey): ResponseRow | undefined {
  return response?.rows.find((r) => r.key === key);
}

// ── One side's share ────────────────────────────────────────────────────────────────────────

const intText = (v: number) => fixed(v, 0);

/** "[53–61]" */
export function intervalText(ci: Band | null): string | null {
  return ci === null ? null : `[${intText(ci[0])}–${intText(ci[1])}]`;
}

/** The needed band as the Needs line shows it: "38–44%", or "41%" when both ends round alike; null without a band. */
export function neededText(band: Band | null): string | null {
  if (band === null) return null;
  const lo = intText(band[0]);
  const hi = intText(band[1]);
  return lo === hi ? pct(band[0], 0) : `${lo}–${pct(band[1], 0)}`;
}

/** A frequency's interval: the server's, else Wilson from its share and sample. */
export function frequencyBand(f: Frequency | null): Band | null {
  if (!f || f.pct === null) return null;
  return f.ci ?? wilsonBand(f.pct, f.opps);
}

/** How one side's share is drawn (§7.3, §16.1). */
export interface ShareView {
  /** `none`: no bets on this side; `count`: under `RESPONSE_MIN_BETS`, only the count; `value`: the share. */
  state: 'none' | 'count' | 'value';
  bets: number;
  /** 0-100; null unless `value`. */
  value: number | null;
  ci: Band | null;
  /** "57%", "7 bets" or "--". */
  text: string;
  /** "[53–61]"; null unless `value`. */
  band: string | null;
  /** "674"; null unless `value`. */
  sample: string | null;
  /** Under `RESPONSE_THIN_BETS` (and every count): drawn in `text-subtle-foreground`. */
  faint: boolean;
}

const NO_SHARE: ShareView = { state: 'none', bets: 0, value: null, ci: null, text: '--', band: null, sample: null, faint: true };

export function shareView(answers: BetAnswers | null | undefined, view: ResponseView): ShareView {
  const bets = answers?.bets ?? 0;
  if (!answers || bets <= 0) return NO_SHARE;
  if (bets < RESPONSE_MIN_BETS) return { ...NO_SHARE, state: 'count', bets, text: betsText(bets) };
  const f = answers[view];
  if (!f || f.pct === null) return { ...NO_SHARE, bets, faint: bets < RESPONSE_THIN_BETS };
  const ci = frequencyBand(f);
  const shown = shareWithBand(f.pct, ci);
  return {
    state: 'value',
    bets,
    value: f.pct,
    ci,
    text: shown.text,
    band: shown.band,
    sample: grouped(bets),
    faint: bets < RESPONSE_THIN_BETS,
  };
}

/** The side's one line of text: "57% [53–61] · 674", "7 bets" or "--". */
export function shareLine(v: ShareView): string {
  if (v.state !== 'value') return v.text;
  return [v.text, v.band].filter(Boolean).join(' ') + (v.sample ? ` · ${v.sample}` : '');
}

/**
 * The line as a grid cell draws it (§7.3): "57% [53–61]"; the sample only while the share is faint
 * ("57% [41–72] · 38"), so the size columns fit the screen. The tooltip carries the sample always
 * (`sampleWords`).
 */
export function compactLine(v: ShareView): string {
  if (v.state !== 'value') return v.text;
  return [v.text, v.band].filter(Boolean).join(' ') + (v.faint && v.sample ? ` · ${v.sample}` : '');
}

/** The tooltip's sample: "674 bets"; null without bets. */
export function sampleWords(v: Pick<ShareView, 'bets'>): string | null {
  return v.bets > 0 ? `${betsText(v.bets)}.` : null;
}

/**
 * Where a share's interval lies against the needed band: 'above' / 'below' only when the whole
 * interval is outside it; null otherwise or without either. Not checked against Hand2Note: chosen.
 */
export function bandPosition(ci: Band | null, needed: Band | null): 'above' | 'below' | null {
  if (!ci || !needed) return null;
  if (ci[0] > needed[1]) return 'above';
  if (ci[1] < needed[0]) return 'below';
  return null;
}

/** A side of a cell: its share plus the caret against the needed band. */
export interface SideCellView extends ShareView {
  position: 'above' | 'below' | null;
  /** The caret's tooltip, in numbers (§7.3); null without a caret. */
  caret: string | null;
}

export interface CellView {
  /** The Needs line ("38–44%"): Everyone folded only, never on All-in / short; null otherwise. */
  needs: string | null;
  field: SideCellView;
  vs_me: SideCellView;
}

/** What a cell (or a row total: `bucket` null) holds. */
export interface CellInput {
  bucket: SizeBucket | null;
  field: BetAnswers | null;
  vs_me: BetAnswers | null;
  required: Band | null;
}

/** The caret's tooltip: "Folded 57% [53–61]; this size needs 38–44%. Worth a look." */
export function caretHint(v: ShareView, needed: Band): string {
  return t('Folded {value} {band}; this size needs {needed}. Worth a look.', {
    value: v.text, band: v.band ?? '', needed: neededText(needed) ?? '',
  });
}

/**
 * The three lines of a cell under `view` (§7.3). The needed band and the carets show only under
 * Everyone folded, never on the All-in / short column (it mixes raises of every size) nor on a row
 * total (`bucket` null: sizes mixed). A caret needs a readable share (`RESPONSE_MIN_BETS`).
 */
export function cellView(cell: CellInput, view: ResponseView): CellView {
  const banded = view === 'fold' && cell.bucket !== 'no_room';
  const needed = banded ? cell.required : null;
  const side = (answers: BetAnswers | null): SideCellView => {
    const v = shareView(answers, view);
    const position = cell.bucket !== null && v.state === 'value' ? bandPosition(v.ci, needed) : null;
    return { ...v, position, caret: position && needed ? caretHint(v, needed) : null };
  };
  return { needs: neededText(needed), field: side(cell.field), vs_me: side(cell.vs_me) };
}

/** A row's total as a cell input. */
export function totalInput(row: ResponseRow): CellInput {
  return { bucket: null, field: row.total.field, vs_me: row.total.vs_me, required: row.total.required };
}

// ── Flat response (§7.3) ────────────────────────────────────────────────────────────────────

export interface FlatResponse {
  side: ResponseSide;
  /** Readable sizes compared. */
  sizes: number;
  /** Highest minus lowest fold share of those sizes, points. */
  spread: number;
}

/**
 * Whether a side's fold share stays flat across its sizes: at least `FLAT_MIN_BUCKETS` sizes
 * (All-in / short left out) with `FLAT_MIN_BETS` bets each, their fold shares within
 * `FLAT_MAX_POINTS` points of each other, and the smallest and largest readable sizes' intervals
 * overlapping. Null otherwise. Not checked against Hand2Note: chosen.
 */
export function flatResponse(row: ResponseRow, side: ResponseSide): FlatResponse | null {
  const order = bucketsOf(ROW_KIND[row.key] ?? 'post');
  const readable = order
    .filter((b) => b !== 'no_room')
    .map((b) => cellOf(row, b)?.[side])
    .filter((a): a is BetAnswers => !!a && a.bets >= FLAT_MIN_BETS && a.fold !== null && a.fold.pct !== null);
  if (readable.length < FLAT_MIN_BUCKETS) return null;
  const shares = readable.map((a) => a.fold!.pct as number);
  const spread = Math.max(...shares) - Math.min(...shares);
  if (spread > FLAT_MAX_POINTS) return null;
  const first = frequencyBand(readable[0].fold);
  const last = frequencyBand(readable[readable.length - 1].fold);
  if (!first || !last || intervalsApart(first, last)) return null;
  return { side, sizes: readable.length, spread };
}

/** The badge: "Against everyone: Fold share within 5 points across 4 sizes — worth a look". */
export function flatBadgeText(flat: FlatResponse, name: string | null): string {
  return `${sideWord(flat.side, name)}: ${t('Fold share within {points} points across {n} sizes — worth a look', { points: FLAT_MAX_POINTS, n: flat.sizes })}`;
}

// ── Your sizes (§7.3) ───────────────────────────────────────────────────────────────────────

export interface YourSizePart {
  bucket: SizeBucket;
  label: string;
  bets: number;
  /** Of the target's bets of the row, 0-1. */
  share: number;
  /** "41%", "<1%" for a size with bets that rounds to 0. */
  shareText: string;
}

export interface YourSizes {
  total: number;
  parts: YourSizePart[];
  /** "≤35% 12% · >35–50% 41% · …" */
  text: string;
  /** "Of your 153 bets of this spot" (the sample). */
  hint: string;
}

/**
 * The target's bets of a cell whatever the cohort (`my_bets`, §7.3). A response recorded before the
 * field (the landing demo) falls back to `vs_me.bets`, which is the same number under cohort All.
 */
export function myBetsOf(cell: Pick<ResponseCell, 'my_bets' | 'vs_me'> | undefined | null): number {
  if (!cell) return 0;
  return typeof cell.my_bets === 'number' ? cell.my_bets : (cell.vs_me?.bets ?? 0);
}

/**
 * The share of the target's bets of the row in each size, from `my_bets`: the same under every
 * cohort (§7.3); null when he has none.
 */
export function yourSizes(row: ResponseRow, name: string | null = null): YourSizes | null {
  const order = bucketsOf(ROW_KIND[row.key] ?? 'post');
  const counts = order.map((bucket) => ({ bucket, bets: myBetsOf(cellOf(row, bucket)) }));
  const total = counts.reduce((s, c) => s + c.bets, 0);
  if (total <= 0) return null;
  const parts = counts.filter((c) => c.bets > 0).map((c) => {
    const share = c.bets / total;
    return { ...c, label: bucketLabel(c.bucket), share, shareText: share < 0.005 ? '<1%' : pct(share * 100, 0) };
  });
  const text = parts.map((p) => `${p.label} ${p.shareText}`).join(' · ');
  const hint = name === null
    ? t('Of your {n} bets of this spot, by size.', { n: grouped(total) })
    : t("Of {name}'s {n} bets of this spot, by size.", { n: grouped(total), name });
  return { total, parts, text, hint };
}

export const YOUR_SIZES_WORD = t('Your sizes');

export function yourSizesWord(name: string | null): string {
  return name === null ? YOUR_SIZES_WORD : t("{name}'s sizes", { name });
}

// ── Cohort too thin (§3.4, §7.3) ────────────────────────────────────────────────────────────

export interface CohortThin {
  thin: boolean;
  /** Bets of the cohort response, every row (what "(N bets)" says). */
  bets: number;
}

/**
 * Whether the cohort leaves too few field bets to read by size: of the cells with field bets under
 * All, more than `COHORT_THIN_SHARE` keep fewer than `RESPONSE_MIN_BETS` field bets under the
 * cohort. Never for All, nor before both responses are in. Not checked against Hand2Note: chosen.
 */
export function cohortTooThin(all: ResponsesResponse | undefined, cohort: ResponsesResponse | undefined): CohortThin {
  const bets = cohort ? cohort.rows.reduce((s, r) => s + (r.total.bets ?? 0), 0) : 0;
  if (!all || !cohort || cohort.cohort === 'all') return { thin: false, bets };
  let withBets = 0;
  let few = 0;
  for (const row of all.rows) {
    const other = rowOf(cohort, row.key);
    for (const cell of row.cells) {
      if ((cell.field?.bets ?? 0) <= 0) continue;
      withBets += 1;
      if ((cellOf(other, cell.bucket)?.field?.bets ?? 0) < RESPONSE_MIN_BETS) few += 1;
    }
  }
  return { thin: withBets > 0 && few / withBets > COHORT_THIN_SHARE, bets };
}

/** "Too few bets answered only by fish to read by size (37 bets)." */
export function tooThinLine(noun: string, bets: number): string {
  return t('Too few bets answered only by {cohort} to read by size ({n}).', { cohort: noun, n: betsText(bets) });
}

// ── Click-through (§2.6, §7.3) ──────────────────────────────────────────────────────────────

/**
 * Whether the Against-you line opens hands: the cell has steps, they meet the filter, and the
 * target has bets they open (a link to none would open an empty list).
 */
export function clickable(cell: Pick<ResponseCell, 'steps' | 'open_bets'>, ctx: Pick<FieldBlockContext, 'canOpen'>): cell is { steps: Step[]; open_bets: number } {
  return cell.steps !== null && cell.open_bets > 0 && ctx.canOpen(cell.steps);
}

/**
 * Why an Against-you line with bets opens nothing though its row has steps (§7.2): the All-in /
 * short column. The betsize step sizes none of its bets (§6.2), so no step opens only them; every
 * sized column opens what it counts, all-ins included. Null elsewhere.
 */
export function noOpenHint(cell: Pick<ResponseCell, 'bucket' | 'vs_me'> | null): string | null {
  if (!cell || cell.bucket !== 'no_room' || !cell.vs_me?.bets) return null;
  return t('No size filter selects only raises leaving 1.5bb or less.');
}

/** The All-in / short column heading's tooltip (§7.3, §6.2). */
export const NO_ROOM_HINT = t('Raises leaving 1.5bb or less go here. Postflop bets always count by size, even when all-in.');

export interface OpenWords {
  /** "Open your 12 bets" / "Open all 40 of Ivan's bets of this size". */
  label: string;
  /** Why the count differs from the line's under a cohort; null for All. */
  hint: string | null;
}

/** The action's words (§2.6, §2.8): the count is `open_bets`; a cohort is not carried into the opened hands. */
export function openWords(cell: Pick<ResponseCell, 'open_bets'>, ctx: Pick<FieldBlockContext, 'cohort' | 'targetName'>): OpenWords {
  const n = grouped(cell.open_bets);
  const bets = plural(cell.open_bets, 'bet');
  const name = ctx.targetName;
  const noun = cohortNoun(ctx.cohort);
  if (noun === null) {
    return {
      label: name === null ? t('Open your {n} {bets}', { n, bets }) : t("Open {name}'s {n} {bets}", { n, bets, name }),
      hint: null,
    };
  }
  return {
    label: name === null
      ? t('Open all {n} of your {bets} of this size', { n, bets })
      : t("Open all {n} of {name}'s {bets} of this size", { n, bets, name }),
    hint: t('Not only those answered by {cohort}.', { cohort: noun }),
  };
}

export const OPEN_HANDS = t('Open hands');
export const OPEN_IN_RESULTS = t('Open in Results');

// ── Compare (§12) ───────────────────────────────────────────────────────────────────────────

/** The B side's field share of a cell ("B 52% [47–57]") and whether it is marked apart from A. */
export interface CompareShare {
  view: ShareView;
  /** "B 52% [47–57]" (or "B 7 bets", "B --"). */
  text: string;
  /** Both sides have `RESPONSE_COMPARE_MIN` bets and their intervals are apart: a neutral caret. */
  apart: boolean;
  /** Where B lies against A when `apart` (the caret's direction); null otherwise. */
  direction: 'above' | 'below' | null;
  /** The tooltip: both numbers with their names. */
  hint: string;
}

/**
 * The B side's field value next to A's (§7.3): marked only when both sides have
 * `RESPONSE_COMPARE_MIN` bets and the intervals are apart. Not checked against Hand2Note: chosen.
 */
export function compareShare(
  a: BetAnswers | null | undefined,
  b: BetAnswers | null | undefined,
  view: ResponseView,
  names: { a: string | null; b: string },
): CompareShare {
  const av = shareView(a, view);
  const bv = shareView(b, view);
  const apart = av.state === 'value' && bv.state === 'value'
    && av.bets >= RESPONSE_COMPARE_MIN && bv.bets >= RESPONSE_COMPARE_MIN && intervalsApart(av.ci, bv.ci);
  const aName = names.a ?? t('This field');
  const hint = `${aName}: ${shareLine(av)}. ${names.b}: ${shareLine(bv)}.${apart ? ` ${t('Apart. Worth a look.')}` : ''}`;
  const direction = apart && bv.value !== null && av.value !== null ? (bv.value > av.value ? 'above' : 'below') : null;
  return { view: bv, text: `B ${compactLine(bv)}`, apart, direction, hint };
}
