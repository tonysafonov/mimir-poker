/**
 * What a shown hand was, in plain-word groups (docs/specs/FIELD.md §9.3), and the words around it:
 * group shares with their intervals, the shown share, the share of bluffs a call needs, and the
 * selection-bias note (§9.2). Pure; used by the Field's "What they show down" block
 * (components/opponents/ShowdownMix.tsx), the shared strength bar (StrengthBar.tsx) and the Names
 * panel's sizes (§14.6). Contract: ./types.ts `StrengthGroup`, `ShowdownCell`.
 *
 * Hand2Note has no such grouping: the groups, their colours and every threshold here are Mimir
 * Poker's own.
 */
import { t, tc } from '@/lib/i18n';
import { fixed, grouped, shareWithBand } from '@/lib/format';
import { HV_CATEGORY_LABELS, hvColor, isHvKey, type HvKey } from '@/lib/hv-color';
import { wilsonBand } from '@/lib/modern/compare';
import {
  STRENGTH_GROUPS,
  type Band,
  type CohortKey,
  type PostSizeBucket,
  type ShowdownCell,
  type ShowdownLine,
  type ShowdownPot,
  type StrengthGroup,
} from './types';

// ── Thresholds ──────────────────────────────────────────────────────────────────────────────

/**
 * Shown hands a strength bar needs; under it the bar is replaced by the counts (§9.4, §16.1).
 * Not checked against Hand2Note: chosen.
 */
export const SHOWDOWN_MIN_SHOWN = 20;

// ── §9.3 Groups ─────────────────────────────────────────────────────────────────────────────

/**
 * Hand-value category key (backend `hand_value.CATEGORY_ROWS`, the `hv` step's keys, any street) → group.
 * The same table as the backend's `STRENGTH_GROUP_OF` (app/field_bets.py). No key belongs to two
 * groups on different streets, so one flat table serves flop, turn and river. `draw` exists on the
 * flop and turn only: a missed river draw is `nothing`. Not checked against Hand2Note: chosen.
 */
export const STRENGTH_GROUP_OF: Readonly<Record<HvKey, StrengthGroup>> = {
  full_house_plus: 'two_pair_plus',
  flush: 'two_pair_plus',
  straight: 'two_pair_plus',
  three_kind: 'two_pair_plus',
  two_pair: 'two_pair_plus',
  overpair: 'top_pair',
  top_pair: 'top_pair',
  middle_pair: 'pair_below_top',
  lower_pair: 'pair_below_top',
  combo_draw: 'draw',
  flush_draw: 'draw',
  open_draw: 'draw',
  inside_draw: 'draw',
  nut_flush_blocker: 'nothing',
  busted_draw: 'nothing',
  unpaired_ace: 'nothing',
  high_card: 'nothing',
  board_plays: 'other',
  other: 'other',
};

/** The group of a category key; an unknown key is `other`. */
export function strengthGroupOf(key: string): StrengthGroup {
  return isHvKey(key) ? STRENGTH_GROUP_OF[key] : 'other';
}

/** The group words (§9.3, §18). "Nothing" is the same word on the audit card (§11). */
export const STRENGTH_GROUP_WORDS: Readonly<Record<StrengthGroup, string>> = {
  nothing: t('Nothing'),
  draw: t('A draw'),
  pair_below_top: t('Pair below top'),
  top_pair: t('Top pair or overpair'),
  two_pair_plus: t('Two pair or better'),
  other: t('Other'),
};

/**
 * The hand-value token each group is drawn in (§9.3): the existing `--hv-*` tokens, no new ones.
 * Not checked against Hand2Note: chosen.
 */
export const STRENGTH_GROUP_HV: Readonly<Record<StrengthGroup, HvKey>> = {
  nothing: 'high_card',
  draw: 'flush_draw',
  pair_below_top: 'middle_pair',
  top_pair: 'top_pair',
  two_pair_plus: 'two_pair',
  other: 'other',
};

/** CSS colour of a group (`var(--hv-…)` through `hvColor`). */
export function strengthColor(group: StrengthGroup): string {
  return hvColor(STRENGTH_GROUP_HV[group]);
}

export interface CategoryCount {
  key: string;
  /** English backend label (draw with `st()`); the key itself when unknown. */
  label: string;
  count: number;
}

/**
 * A cell's `cats` sorted under their groups, most shown first within a group; zero counts left
 * out. Every group present (an empty list when none of its categories showed).
 */
export function categoriesByGroup(cats: Readonly<Record<string, number>> | null | undefined): Record<StrengthGroup, CategoryCount[]> {
  const out = Object.fromEntries(STRENGTH_GROUPS.map((g) => [g, [] as CategoryCount[]])) as Record<StrengthGroup, CategoryCount[]>;
  for (const [key, count] of Object.entries(cats ?? {})) {
    if (!(count > 0)) continue;
    out[strengthGroupOf(key)].push({ key, label: isHvKey(key) ? HV_CATEGORY_LABELS[key] : key, count });
  }
  for (const g of STRENGTH_GROUPS) out[g].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return out;
}

// ── Shares ──────────────────────────────────────────────────────────────────────────────────

export interface StrengthShare {
  group: StrengthGroup;
  count: number;
  /** count / shown × 100; null when nothing was shown. */
  share: number | null;
  /** Wilson 95% interval of the share, percent; null when nothing was shown. */
  ci: Band | null;
}

/**
 * Each group's share of the shown hands with its Wilson interval, in `STRENGTH_GROUPS` order,
 * every group present. A missing group counts 0. `shown` is the cell's `shown` (the groups add up
 * to it); when it is 0 every share is null.
 */
export function strengthShares(groups: Readonly<Partial<Record<StrengthGroup, number>>>, shown: number): StrengthShare[] {
  return STRENGTH_GROUPS.map((group) => {
    const count = groups[group] ?? 0;
    if (!(shown > 0)) return { group, count, share: null, ci: null };
    const share = (count / shown) * 100;
    return { group, count, share, ci: wilsonBand(share, shown) };
  });
}

/** The groups a shown hand can fall in on a street: no `draw` on the river (a missed river draw is `nothing`, §9.3). */
export function groupsOn(street: 'flop' | 'turn' | 'river' | null | undefined): readonly StrengthGroup[] {
  return street === 'river' ? STRENGTH_GROUPS.filter((g) => g !== 'draw') : STRENGTH_GROUPS;
}

/** Whether a strength bar can be drawn (at least `SHOWDOWN_MIN_SHOWN` shown hands). */
export function strengthReadable(shown: number): boolean {
  return shown >= SHOWDOWN_MIN_SHOWN;
}

/** The counts that replace a bar under `SHOWDOWN_MIN_SHOWN`: "Nothing 3 · Top pair or overpair 5" (groups with hands, in group order); "None shown" at 0. */
export function strengthCountsText(groups: Readonly<Partial<Record<StrengthGroup, number>>>): string {
  const parts = STRENGTH_GROUPS
    .filter((g) => (groups[g] ?? 0) > 0)
    .map((g) => `${STRENGTH_GROUP_WORDS[g]} ${grouped(groups[g] ?? 0)}`);
  return parts.length > 0 ? parts.join(' · ') : t('None shown');
}

// ── Number words ────────────────────────────────────────────────────────────────────────────

/** A percent band as "23–29%" ("25%" when both ends round to the same whole percent). */
export function bandPct(band: Band): string {
  const lo = fixed(band[0], 0);
  const hi = fixed(band[1], 0);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
}

/**
 * A share with its interval: "57% [53–61]"; the bare share when there is no interval. One decimal
 * under 1% or when the interval's ends round alike ("0.1% [0.0–0.4]"), as every Field block.
 */
export function pctWithBand(value: number, ci: Band | null): string {
  const shown = shareWithBand(value, ci);
  return shown.band ? `${shown.text} ${shown.band}` : shown.text;
}

export type ShownUnit = 'bets' | 'calls';

export interface ShownShare {
  /** shown / bets × 100; null without bets. */
  value: number | null;
  ci: Band | null;
  /** "shown 38% of 412 bets"; null without bets. */
  text: string | null;
  /** "Shown 38% [33–43] of 412 bets: only these show their cards." for the tooltip; null without bets. */
  hint: string | null;
}

/**
 * The share of a cell's bets (bettors) or calls (callers) whose cards were shown (§9.2), with its
 * Wilson interval. `unit` names what `bets` counts: calls on the callers' side.
 */
export function shownShare(cell: Pick<ShowdownCell, 'bets' | 'shown'>, unit: ShownUnit = 'bets'): ShownShare {
  if (!(cell.bets > 0)) return { value: null, ci: null, text: null, hint: null };
  const value = (cell.shown / cell.bets) * 100;
  const ci = wilsonBand(value, cell.bets);
  const share = `${fixed(value, 0)}%`;
  const n = grouped(cell.bets);
  const withBand = pctWithBand(value, ci);
  if (unit === 'calls') {
    return {
      value,
      ci,
      text: cell.bets === 1 ? t('shown {share} of 1 call', { share }) : t('shown {share} of {n} calls', { share, n }),
      hint: t('Shown {share} of {n} calls (95% interval in brackets).', { share: withBand, n }),
    };
  }
  return {
    value,
    ci,
    text: cell.bets === 1 ? t('shown {share} of 1 bet', { share }) : t('shown {share} of {n} bets', { share, n }),
    hint: t('Shown {share} of {n} bets (95% interval in brackets).', { share: withBand, n }),
  };
}

/**
 * "A call needs ≥ 23–29% bluffs" from a bettors' cell's `call_needed` (the share of bluffs at which
 * a call of the bet's size breaks even: ratio / (1 + 2 × ratio)); null when the cell has none
 * (callers, All-in / short, raises, no bets).
 */
export function callNeededText(cell: Pick<ShowdownCell, 'call_needed'>): string | null {
  if (!cell.call_needed) return null;
  return t('A call needs ≥ {band} bluffs', { band: bandPct(cell.call_needed) });
}

// ── §9.2 The selection-bias note ────────────────────────────────────────────────────────────

/**
 * Rooms whose hand histories show every hand that reaches showdown, losing hands included.
 * Elsewhere a losing hand can be mucked unseen. Not checked against Hand2Note: chosen.
 */
export const SHOWS_EVERY_SHOWDOWN_ROOMS: readonly string[] = ['GG Network'];

/**
 * The note that sits under every showdown mix, always (§9.2). The muck sentence is added when
 * `rooms` (the target's rooms under the filter) holds any room outside
 * `SHOWS_EVERY_SHOWDOWN_ROOMS`.
 */
export function selectionBiasNote(rooms: readonly string[]): string {
  const base = t(
    'Only called bets show their cards: bets that won at once never do, and a turn bet or call shows only when the player reached showdown. This is what was shown, not what they bet or called with.',
  );
  const muck = rooms.some((r) => !SHOWS_EVERY_SHOWDOWN_ROOMS.includes(r));
  return muck ? `${base} ${t('Rooms other than GG Network may hide a losing hand.')}` : base;
}

// ── Block words (§9.4) ──────────────────────────────────────────────────────────────────────

/** Postflop size bucket labels (§7.3, the Bet Sizing buckets + All-in / short). */
export const POST_BUCKET_LABELS: Readonly<Record<PostSizeBucket, string>> = {
  bet_le_35: '≤35%',
  bet_35_50: '>35–50%',
  bet_50_70: '>50–70%',
  bet_70_100: '>70–100%',
  bet_100_150: '>100–150%',
  bet_gt_150: '>150%',
  no_room: t('All-in / short'),
};

/** The same bucket inside a sentence: ">50–70% pot", ">150% pot", "All-in / short". */
export function postBucketInText(bucket: PostSizeBucket): string {
  if (bucket === 'no_room') return POST_BUCKET_LABELS[bucket];
  return t('{size} pot', { size: POST_BUCKET_LABELS[bucket] });
}

/** The Line select's choices (§9.4), in order. */
export const SHOWDOWN_LINES: readonly ShowdownLine[] = ['all', 'barrel', 'after_check', 'lead', 'raise'];

export const SHOWDOWN_LINE_WORDS: Readonly<Record<ShowdownLine, string>> = {
  all: t('All bets'),
  barrel: t('Barrels'),
  after_check: t('After a check'),
  lead: t('Leads'),
  raise: tc('showdown line', 'Raises'),
};

/** The Pot select's choices (§9.4), in order. */
export const SHOWDOWN_POTS: readonly ShowdownPot[] = ['all', 'srp', '3bp', 'multiway'];

export const SHOWDOWN_POT_WORDS: Readonly<Record<ShowdownPot, string>> = {
  all: t('All pots'),
  srp: t('Single-raised'),
  '3bp': t('3-bet'),
  multiway: t('Multiway'),
};

/** Whose cards a mix shows (§9.4): the bettors' or the callers'. */
export type ShowdownWho = 'bettors' | 'callers';

/** Which side (§1.2, §1.3). */
export type ShowdownSideKey = 'field' | 'vs_me';

/**
 * The side toggle's words (§9.4, §2.8): "Against everyone", then "When you called" (bettors) or
 * "What they called you with" (callers), with the target's name when it is not the hero.
 */
export function showdownSideWords(who: ShowdownWho, name: string | null): Record<ShowdownSideKey, string> {
  const field = t('Against everyone');
  if (who === 'bettors') {
    return { field, vs_me: name ? t('When {name} called', { name }) : t('When you called') };
  }
  return { field, vs_me: name ? t('What they called {name} with', { name }) : t('What they called you with') };
}

/** The cohort's name for a block header: "All opponents", "Fish", "Regs", "No type". */
export function cohortWord(cohort: CohortKey): string {
  if (cohort === 'fish') return t('Fish');
  if (cohort === 'reg') return t('Regs');
  if (cohort === 'untyped') return t('No type');
  return t('All opponents');
}

/**
 * The block's cohort line (§9.4, §3.1): the cohort applies to the bettor in the bettors' mix and
 * to the caller in the callers' mix. Null in tournaments (no cohort, §3.3).
 */
export function showdownCohortLine(who: ShowdownWho, cohort: CohortKey, tournament: boolean): string | null {
  if (tournament) return null;
  const c = cohortWord(cohort);
  return who === 'bettors' ? t('Bettors: {cohort}', { cohort: c }) : t('Callers: {cohort}', { cohort: c });
}

/**
 * What "Open these hands" opens on a `vs_me` total (§9.1 steps): every size and every opponent,
 * whatever the cohort, and why the opened hands can differ from the count by a few (the count is
 * per bet or per call and reads the bettor's or the caller's showdown); the tooltip says so.
 */
export function showdownOpenHint(who: ShowdownWho, street: 'turn' | 'river', name: string | null): string {
  const tail = who === 'bettors'
    ? t("Counted per bet from the bettor's showdown, so in multiway pots the opened hands can differ from the count by a few.")
    : t("Counted per call from the caller's showdown: a bet two players called counts twice, so in multiway pots the opened hands can differ from the count by a few.");
  return `${showdownOpenWhat(who, street, name)} ${tail}`;
}

function showdownOpenWhat(who: ShowdownWho, street: 'turn' | 'river', name: string | null): string {
  const river = street === 'river';
  if (who === 'bettors') {
    if (name) {
      return river
        ? t('Hands where an opponent bet the river, {name} called and the hand reached showdown: every size, every opponent.', { name })
        : t('Hands where an opponent bet the turn, {name} called and the hand reached showdown: every size, every opponent.', { name });
    }
    return river
      ? t('Hands where an opponent bet the river, you called and the hand reached showdown: every size, every opponent.')
      : t('Hands where an opponent bet the turn, you called and the hand reached showdown: every size, every opponent.');
  }
  if (name) {
    return river
      ? t('Hands where {name} bet the river, an opponent called and the hand reached showdown: every size, every opponent.', { name })
      : t('Hands where {name} bet the turn, an opponent called and the hand reached showdown: every size, every opponent.', { name });
  }
  return river
    ? t('Hands where you bet the river, an opponent called and the hand reached showdown: every size, every opponent.')
    : t('Hands where you bet the turn, an opponent called and the hand reached showdown: every size, every opponent.');
}

/** Whether a mix has anything to draw: at least one bet (call) in the side. */
export function showdownHasBets(total: Pick<ShowdownCell, 'bets'>): boolean {
  return total.bets > 0;
}
