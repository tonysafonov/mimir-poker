/**
 * The Field tab's Names part, pure (spec docs/specs/FIELD.md §14.1, §14.3; contract ./types.ts and
 * `SplitRow.player` in lib/reports/types.ts; tests in tests/modern-opponents.test.ts): the list of
 * names in the filter's hands, how much a name's sample says, its class (Fish / Reg / No type),
 * the rooms whose names can't be trusted, the list's columns in our words, the panel's header
 * words, and what the screen says when something fails or doesn't apply. The field's own numbers
 * are in ./field.ts, "how you do against them" in ./tables.ts.
 *
 * One list: the `players` split, everyone dealt in to the filter's hands with their numbers in
 * those hands. Over `OPPONENT_SPLIT_MAX_HANDS` hands it is not read (it would send a row per name
 * of a very long list) and the screen offers a shorter date scope; the player dialog still finds
 * any player.
 */
import type { PlayerSummary } from '@/lib/api';
import { PLAYER_CLASSES } from '@/lib/config/types';
import { classDot } from '@/lib/players/class-colors';
import { grouped, signedGrouped, signedMoneyGrouped } from '@/lib/format';
import { matchesSearch, roomName } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import { findPreset, presetDateStep } from '@/lib/reports/steps';
import type { SplitColumn, SplitRow, Step } from '@/lib/reports/types';
import { RESPONSE_MIN_BETS, RESPONSE_THIN_BETS } from './responses';
import { pctWithBand } from './strength';
import type { Frequency, MarkerRef, MarkerSource, NameAnswerCell, NameCard, NameSizeCell, NameSizesResponse, NoteSummary, TypeCohort } from './types';
import { t } from '@/lib/i18n';
import { markerName } from '@/lib/config/marker-name';

/**
 * Most hands the names list is read for. Not checked against Hand2Note: chosen. A room with
 * short-lived names adds about three new names per hand, so this keeps the response to some
 * 15,000 rows.
 */
export const OPPONENT_SPLIT_MAX_HANDS = 5_000;

/** Below this a name's frequencies say little. Not checked against Hand2Note: chosen, from what players read opponents by. */
export const OPPONENT_SOME_HANDS = 200;

/** From here a name's frequencies can be read with confidence. Not checked against Hand2Note: chosen, as above. */
export const OPPONENT_PLENTY_HANDS = 1_000;

/** A picked name, with the session type its row was read under. */
export interface OpponentPick {
  row: OpponentRow;
  session: SessionType;
}

/** The picked name as the list on screen has it, so a panel never shows numbers of an older filter; null when it has left the list. */
export function currentPick(picked: OpponentPick | null, rows: readonly OpponentRow[], session: SessionType): OpponentRow | null {
  if (!picked || picked.session !== session) return null;
  return rows.find((r) => r.key === picked.row.key) ?? null;
}

/** Whether the names list is read for this many hands. */
export function listReadable(handsInFilter: number): boolean {
  return handsInFilter <= OPPONENT_SPLIT_MAX_HANDS;
}

export type OpponentSample = 'few' | 'some' | 'plenty';

/** Sample-size guide for the automatic six-max class, independent of the list filter. */
export function classConfidence(card: Pick<NameCard, 'six_max_hands' | 'marker_source'>): string | null {
  const n = card.six_max_hands;
  if (card.marker_source !== 'type' || n == null || n < 10) return null;
  if (n < 50) return t('Low confidence');
  return n < 100 ? t('Medium confidence') : t('High confidence');
}

export function opponentSample(hands: number): OpponentSample {
  if (hands < OPPONENT_SOME_HANDS) return 'few';
  return hands < OPPONENT_PLENTY_HANDS ? 'some' : 'plenty';
}

export const SAMPLE_WORDS: Readonly<Record<OpponentSample, string>> = { few: t('Few'), some: t('Some'), plenty: t('Plenty') };

export const SAMPLE_HINT = t('Few: under {some} hands, too little to read. Some: frequencies start to say something. Plenty: {plenty}+ hands.', { some: OPPONENT_SOME_HANDS, plenty: OPPONENT_PLENTY_HANDS });

// ── Types: the reg rule's verdict and the Field's type cohort ───────────────────────────────

/** The reg rule's verdict (`reg`: true / false). */
export type OpponentType = 'reg' | 'fish';

export const TYPE_WORDS: Readonly<Record<OpponentType, string>> = { reg: t('Reg'), fish: t('Fish') };

/** The classes as the list says them (§3.2, §14.5). */
export const COHORT_TYPE_WORDS: Readonly<Record<TypeCohort, string>> = { reg: t('Reg'), fish: t('Fish'), untyped: t('No type') };

export const TYPE_HINT = t("Reg or Fish: set by hand (pin), by a Fish or Reg rule of yours, or by your reg rule (Settings › Regular), over the name's cash hands in this database.");

/** The Type column's tooltip: the classes as the Field counts them, with the reg rule's minimum when known (§3.2). */
export function typeColumnHint(minHands: number | null): string {
  return minHands !== null
    ? t('Reg or Fish: set by hand (pin), by a Fish or Reg rule of yours, or by your reg rule (Settings › Regular) for names with at least {n} hands. Other names are No type, as on the Field.', { n: grouped(minHands) })
    : TYPE_HINT;
}

/** Playing style from VPIP and PFR over at least 20 hands. */
const STYLE_WORDS: Readonly<Record<string, string>> = {
  NIT: t('Nit'),
  TAG: t('Tight aggressive'),
  LAG: t('Loose aggressive'),
  REC: t('Recreational'),
  MAN: t('Maniac'),
};

/** The style in words; null for an unknown style, or a name with too few hands for one to mean anything. */
export function styleWord(code: string | null | undefined, hands: number): string | null {
  if (opponentSample(hands) === 'few') return null;
  return (code && STYLE_WORDS[code]) || null;
}

/** The workspace's regs (GET /api/players/ids), at most the endpoint's limit: `total` tells if some are missing. */
export interface RegList {
  ids: readonly number[];
  total: number;
}

export interface OpponentRow {
  key: string;
  id: number;
  name: string;
  /** His class as a type (the split row's `player.reg`, the same class as `cohort`); null = No type. From an older backend: the reg rule's verdict. */
  type: OpponentType | null;
  /** His class as the Field counts it (§3.2, §14.5); null from an older backend that does not send it. */
  cohort: TypeCohort | null;
  /** That class as drawn (Fish / Reg); null = No type (or an older backend). */
  marker: MarkerRef | null;
  markerSource: MarkerSource | null;
  /** His dated notes, the newest shortened (§14.4); null = none (or an older backend). */
  note: NoteSummary | null;
  hands: number;
  values: Record<string, number | null>;
}

/** The split rows carry their type (`player.reg`) since the backend sends it; an older one does not. */
export function splitRowsUntyped(rows: readonly SplitRow[]): boolean {
  return rows.some((r) => r.player !== undefined && r.player.reg === undefined);
}

/** The rows come from a backend without the Field's cohorts (`player.cohort`): the type filter falls back to Reg / Fish by `reg` (§14.1). */
export function splitRowsWithoutCohort(rows: readonly SplitRow[]): boolean {
  return rows.some((r) => r.player !== undefined && r.player.cohort === undefined);
}

/**
 * The split's rows with their type, class (cohort and its marker) and note. The type is the row's own `player.reg`:
 * the player's class as a flag (true Reg, false Fish, null No type; the same class as `cohort`, FIELD.md §3.2).
 * An older backend sent the reg rule's verdict there instead. From one without it, the regs list: a name
 * outside it is Fish only when the list is complete (it stops at 1,000 ids) and the hands are cash;
 * otherwise no type.
 */
export function rowsOfSplit(rows: readonly SplitRow[], regs: RegList | undefined, session: SessionType): OpponentRow[] {
  const regIds = new Set(regs?.ids);
  const complete = session === 'cash' && regs !== undefined && regs.total <= regs.ids.length;
  return rows.flatMap((r) => {
    if (!r.player) return [];
    const { id, username, reg } = r.player;
    const type: OpponentType | null = reg !== undefined
      ? (reg === null ? null : reg ? 'reg' : 'fish')
      : regIds.has(id) ? 'reg' : complete ? 'fish' : null;
    return [{
      key: String(id),
      id,
      name: username,
      type,
      cohort: r.player.cohort ?? null,
      marker: r.player.marker ?? null,
      markerSource: r.player.marker_source ?? null,
      note: r.player.note ?? null,
      hands: r.values.hands ?? 0,
      values: r.values,
    }];
  });
}

/** The row's type cohort: the backend's, else (an older backend) the reg rule's verdict, no verdict = No type. */
export function rowCohort(row: Pick<OpponentRow, 'cohort' | 'type'>): TypeCohort {
  return row.cohort ?? row.type ?? 'untyped';
}

// ── The list's type filter (§14.1) ──────────────────────────────────────────────────────────

/** All, or one class (No type included). */
export type NameFilter = 'all' | TypeCohort;
/** The v1 name, kept for callers. */
export type TypeFilter = NameFilter;

export function isNameFilter(v: string): v is NameFilter {
  return v === 'all' || v === 'reg' || v === 'fish' || v === 'untyped';
}

/** Whether a row passes the type filter. */
export function matchesNameFilter(row: Pick<OpponentRow, 'cohort' | 'type'>, f: NameFilter): boolean {
  return f === 'all' || rowCohort(row) === f;
}

/** The search box and the type filter. */
export function filterOpponents(rows: readonly OpponentRow[], search: string, filter: NameFilter): OpponentRow[] {
  return rows.filter((r) => matchesSearch(r.name, search) && matchesNameFilter(r, filter));
}

export interface NameFilterItem {
  value: NameFilter;
  label: string;
  /** The class's swatch fill class (lib/players/class-colors.ts); null for All and No type. */
  dot: string | null;
}

/** The type filter's choices: All, Reg, Fish, No type (§14.1); Reg and Fish with their colours. */
export function nameFilterItems(): NameFilterItem[] {
  const [fish, reg] = PLAYER_CLASSES;
  return [
    { value: 'all', label: t('All types'), dot: null },
    { value: 'reg', label: COHORT_TYPE_WORDS.reg, dot: classDot(reg) },
    { value: 'fish', label: COHORT_TYPE_WORDS.fish, dot: classDot(fish) },
    { value: 'untyped', label: COHORT_TYPE_WORDS.untyped, dot: null },
  ];
}

/** A stored / picked filter that no choice offers any more (a retired marker filter) falls back to All. */
export function resolveNameFilter(f: string, items: readonly NameFilterItem[]): NameFilter {
  return items.find((i) => i.value === f)?.value ?? 'all';
}

/** The filter's tooltip; from an older backend without cohorts it warns that short names show as Fish (§14.1). */
export function nameFilterHint(withoutCohort: boolean, minHands: number | null): string {
  if (withoutCohort) {
    return minHands !== null
      ? t('Names under {n} hands may show as Fish here.', { n: grouped(minHands) })
      : t('Names with few hands may show as Fish here.');
  }
  return t('By class as the Field counts it: set by hand, by a rule of yours, or by your reg rule.');
}

// ── Classes set by hand (§14.1, §14.3, §14.5) ───────────────────────────────────────────────

/** The ToggleGroup value of "no class set by hand". */
export const NO_MARKER_VALUE = 'none';

/** The picker's value: the class set by hand ('1' Fish, '2' Reg), else None (a retired marker id or an old colour name sets none). */
export function manualMarkerValue(colorTag: string | null | undefined): string {
  const tag = colorTag?.trim() ?? '';
  return PLAYER_CLASSES.some((m) => String(m.id) === tag) ? tag : NO_MARKER_VALUE;
}

export const MARKER_SOURCE_WORDS: Readonly<Record<MarkerSource, string>> = {
  manual: t('Set by hand'),
  rule: t('By your rule'),
  type: t('By the reg rule'),
};

/** A class's tooltip by where it came from (§14.1). */
export function markerSourceHint(marker: Pick<MarkerRef, 'id' | 'name'>, source: MarkerSource | null): string {
  const name = markerName(marker);
  if (source === 'manual') return t('{marker}: set by hand.', { marker: name });
  if (source === 'rule') return t('{marker}: your {marker} rule matches him.', { marker: name });
  if (source === 'type') return t('{marker}: your reg rule, over his cash hands (nothing set by hand, no rule of yours matched).', { marker: name });
  return name;
}

/** Sort key of a class: by its name, No type last. */
export function markerSortValue(marker: MarkerRef | null): string {
  return marker ? markerName(marker).toLowerCase() : '￿';
}

// ── Rooms whose names don't last ────────────────────────────────────────────────────────────

/**
 * Rooms whose hand histories hide opponents behind names that don't last (names as `roomName` shows
 * them). Not checked against Hand2Note: chosen from a 20,000-hand GGPoker sample, where no opponent
 * was seen on more than two days and none reached 100 hands. Other rooms are not listed because
 * nothing says their names change, not because they were tested.
 */
export const UNSTABLE_NAME_ROOMS: readonly string[] = ['GG Network'];

/** The rooms among `sites` whose names can't be trusted, as shown on screen. */
export function unstableRooms(sites: readonly (string | null | undefined)[]): string[] {
  const rooms = sites.flatMap((s) => (s ? [roomName(s)] : []));
  return [...new Set(rooms)].filter((r) => UNSTABLE_NAME_ROOMS.includes(r));
}

/** The names list starts folded when every room of the player has names that don't last (the Field part reads seats there). */
export function namesFoldedByDefault(sites: readonly (string | null | undefined)[]): boolean {
  const rooms = [...new Set(sites.flatMap((s) => (s ? [roomName(s)] : [])))];
  return rooms.length > 0 && rooms.every((r) => UNSTABLE_NAME_ROOMS.includes(r));
}

/** The Names part's one statement on GG names (§14.1); null when no room of these hands hides names. */
export function namesGgLine(rooms: readonly string[]): string | null {
  if (rooms.length === 0) return null;
  return rooms.length === 1 && rooms[0] === 'GG Network'
    ? t("GG Network changes names every session or two: a name's numbers describe that name only, and most have few hands.")
    : t("{rooms} change names every session or two: a name's numbers describe that name only, and most have few hands.", { rooms: rooms.join(t(' and ')) });
}

/** The panel's tooltip on a room whose names don't last (§14.3). */
export const UNSTABLE_NAME_HINT = t('This name may be someone else next session, and the same person may come back under another name.');

/** Said once above the list in tournaments (§3.3, §14.1). */
export const TOURNAMENT_MARKERS_LINE = t('Fish and Reg from cash hands.');

// ── The not-readable state (§14.1) ──────────────────────────────────────────────────────────

/** v1's line when the filter holds more hands than the list reads. */
export function notReadableLine(hands: number): string {
  return t('Names are listed for up to {max} hands at a time, and this filter holds {hands}. Pick the last session or a shorter date range, or find a player by name.', { max: grouped(OPPONENT_SPLIT_MAX_HANDS), hands: grouped(hands) });
}

/** The date scope buttons of the not-readable state: Last session (the preset's id), Today, This week. */
export type DateScope = 'lastsession' | 'today' | 'week';

/** The filter's date step for Last session / Today / This week: the date presets' own step (relative, it follows the clock). */
export function dateScopeStep(scope: DateScope, now: Date = new Date()): Step | null {
  const preset = findPreset(scope, now);
  return preset ? presetDateStep(preset, now) : null;
}

// ── Filtering and reporting on a name ───────────────────────────────────────────────────────

/** Names listed and how many of them have a sample worth reading. */
export function sampleCounts(rows: readonly Pick<OpponentRow, 'hands'>[]): { total: number; readable: number } {
  return { total: rows.length, readable: rows.filter((r) => opponentSample(r.hands) !== 'few').length };
}

/** The filter on a name: the reported player's hands with that name dealt in. */
export function withOpponentStep(o: Pick<OpponentRow, 'id' | 'name'>): Step {
  return { k: 'with', player_id: o.id, label: `With ${o.name}` };
}

/** That name as the reported player. */
export function opponentTarget(o: Pick<OpponentRow, 'id' | 'name'>, site: string): PlayerTarget {
  return { kind: 'player', id: o.id, username: o.name, site };
}

/** The panel's shortcut to the opponent's Stats tab (§14.8). */
export const HIS_NUMBERS_HINT = t('Open this player’s overall stats with the current filter. Hover or click an action to see how often they took it against you.');

// ── The panel's header (§14.3) ──────────────────────────────────────────────────────────────

/**
 * The panel's type line (§14.3): the class with where it came from when that is not the reg rule
 * ("Fish · set by hand", "Reg · by your rule"); No type with why when the reg rule called him a fish
 * on too few hands ("No type (under 50 hands)").
 */
export function cardTypeText(card: Pick<NameCard, 'reg' | 'cohort' | 'marker_source'>, minHands: number | null): string {
  const word = COHORT_TYPE_WORDS[card.cohort];
  if (card.cohort === 'untyped') {
    if (card.reg === null) return word;
    return minHands !== null
      ? t('No type (under {n} hands)', { n: grouped(minHands) })
      : t('No type (too few hands)');
  }
  if (card.marker_source === 'manual') return t('{type} · set by hand', { type: word });
  if (card.marker_source === 'rule') return t('{type} · by your rule', { type: word });
  return word;
}

export interface WonFromYou {
  /** "Won from you", or "Won from you, chips" in tournaments (the list column's caption). */
  label: string;
  /** The line's tooltip: what is counted, in the unit. */
  hint: string;
  /** "+$12.40" / "+11,297" (chips), or "--" without a number. */
  text: string;
  /** "[-$3.10 to +$27.90]"; null without an interval. */
  band: string | null;
  /** "over 214 shared hands"; or why there is no number. */
  note: string;
}

const WON_WORDS = {
  money: {
    label: t('Won from you'),
    hint: t('What he won from your accounts in every hand you shared, in this database. Minus: you won from him. 95% interval in brackets.'),
  },
  chips: {
    label: t('Won from you, chips'),
    hint: t('Chips he won from your accounts in every tournament hand you shared, in this database. Minus: you won them from him. 95% interval in brackets.'),
  },
} as const;

/** Chips, signed and whole: "+11,297", "-350", "0". */
function signedChips(value: number): string {
  return signedGrouped(value, 0);
}

/**
 * "Won from you" (§14.3): what he won from the hero accounts in the session type's unit
 * (`won_from_you_unit`: money in cash, chips in tournaments) with its interval and sample; null
 * for a hero account (the panel hides the line). No money colour: it is his, not the user's. A
 * card from before the unit (the landing demo) is money, and a tournament card then has no number.
 */
export function wonFromYou(
  card: Pick<NameCard, 'is_hero' | 'won_from_you' | 'won_from_you_ci' | 'hands_with_you'> & Partial<Pick<NameCard, 'won_from_you_unit' | 'won_from_you_currency'>>,
  session: SessionType,
): WonFromYou | null {
  if (card.is_hero) return null;
  const unit = card.won_from_you_unit ?? (session === 'tournament' ? null : 'money');
  if (unit === null) return { ...WON_WORDS.money, text: '--', band: null, note: t('Counted in cash hands only.') };
  const words = WON_WORDS[unit];
  if (unit === 'money' && card.hands_with_you > 0 && card.won_from_you_currency === null) {
    return { ...words, text: '--', band: null, note: t('Shared hands use different currencies.') };
  }
  if (card.hands_with_you <= 0 || card.won_from_you === null) return { ...words, text: '--', band: null, note: t('No hands with you.') };
  const fmt = unit === 'chips' ? signedChips : (v: number) => signedMoneyGrouped(v, card.won_from_you_currency ?? undefined);
  const n = card.hands_with_you;
  return {
    ...words,
    text: fmt(card.won_from_you),
    band: card.won_from_you_ci ? t('[{lo} to {hi}]', { lo: fmt(card.won_from_you_ci[0]), hi: fmt(card.won_from_you_ci[1]) }) : null,
    note: n === 1 ? t('over 1 shared hand') : t('over {n} shared hands', { n: grouped(n) }),
  };
}

/**
 * A Names list money column in chips (§14.1, tournaments: Won from you, All-in luck): the shortened
 * chips text of the Reports grids ("1.5k", "-18k") with a plus on a positive number, so the column
 * reads like its cash form ("+$0.05") and Won from you like the panel's "+1,496". Not checked
 * against Hand2Note: chosen.
 */
export function signedChipsCell(v: number, shortened: string): string {
  return v > 0 && /[1-9]/.test(shortened) && !shortened.startsWith('+') ? `+${shortened}` : shortened;
}

/** A name with no hands of the session type in the workspace (§14.3). */
export function noHandsLine(session: SessionType): string {
  return session === 'tournament'
    ? t('No tournament hands of this name in this database.')
    : t('No cash hands of this name in this database.');
}

/** Without a classification row (§14.3). */
export const NO_TYPE_STATS = t('No cash hands to type him from.');

// ── What he showed by size (§14.6) ──────────────────────────────────────────────────────────

/** A share in the sizes tables: "57% [53–61]", or only the count under `RESPONSE_MIN_BETS`. */
export interface SizeShare {
  text: string;
  /** Under `RESPONSE_THIN_BETS` (or only a count): drawn faint. */
  faint: boolean;
  /** The tooltip: hits of the sample, and why only a count shows. */
  hint: string | null;
}

/**
 * One share of the sizes tables over `n` bets or answers (§14.6, §16.1): under `RESPONSE_MIN_BETS`
 * only its count shows ("3"), under `RESPONSE_THIN_BETS` the share is faint with its interval;
 * "--" without a sample.
 */
export function sizeShare(f: Frequency | null, n: number): SizeShare {
  if (!f || !(n > 0) || f.opps <= 0) return { text: '--', faint: true, hint: null };
  const ofN = t('{hits} of {n}', { hits: grouped(f.hits), n: grouped(n) });
  if (n < RESPONSE_MIN_BETS || f.pct === null) {
    return { text: grouped(f.hits), faint: true, hint: t('{count}: too few to show a share (under {min}).', { count: ofN, min: RESPONSE_MIN_BETS }) };
  }
  return { text: pctWithBand(f.pct, f.ci), faint: n < RESPONSE_THIN_BETS, hint: t('{count}; 95% interval in brackets.', { count: ofN }) };
}

export type SizeStreet = NameSizesResponse['streets'][number]['street'];

/** One street of the response; null when the response does not carry it. */
export function sizeStreet(data: NameSizesResponse | undefined, street: SizeStreet): NameSizesResponse['streets'][number] | null {
  return data?.streets.find((s) => s.street === street) ?? null;
}

/** His bets' rows: the sizes he bet, in bucket order (the total apart). */
export function betRows(cells: readonly NameSizeCell[]): NameSizeCell[] {
  return cells.filter((c) => c.bucket !== 'all' && c.bets > 0);
}

/** His answers' rows: the sizes he faced, in bucket order (the total apart). */
export function answerRows(cells: readonly NameAnswerCell[]): NameAnswerCell[] {
  return cells.filter((c) => c.bucket !== 'all' && c.faced > 0);
}

/** "Bet numbers are being filled in: …" for a name (§2.7, §6.6); null when everything is counted. */
export function nameUnstoredLine(unstored: number): string | null {
  if (!(unstored > 0)) return null;
  return t('Bet numbers are being filled in: {n} of his hands are not counted yet.', { n: grouped(unstored) });
}

/** The note under the sizes (§14.6). */
export const ONLY_CALLED_SHOW = t('Only his called bets show his cards.');

// ── Columns, errors, the comparison ─────────────────────────────────────────────────────────

/** The split's columns hidden until the user picks them: the screen is about who, not every stat. */
export const SPLIT_HIDDEN_COLUMNS: readonly string[] = [
  'bb100', 'won_nsd_bb100', 'wtsd', 'wsd', 'wwsf', 'rakeback', 'rake', 'rake_bb100', 'dispersion', 'avg_pot', 'ev_h', 'hands_h',
];

/**
 * Our captions of the `players` split's columns, by column id (the numbers stay the split's).
 * `won_from_user` is what the name won from you: plus, he took money from you.
 */
const COLUMN_WORDS: Readonly<Record<string, { caption: string; hint?: string }>> = {
  hands: { caption: t('Hands') },
  won_from_user: { caption: t('Won from you'), hint: t('What this name won from you in these hands. Plus: he took money from you; minus: you took it from him.') },
  ev_diff: { caption: t('All-in luck'), hint: t("What this name's all-ins paid above (+) or below (−) their equity.") },
  ag: { caption: t('Aggression') },
  bb100: { caption: t('Win rate, bb/100') },
  won_nsd_bb100: { caption: t('Without showdown, bb/100') },
  threebet: { caption: '3-Bet' },
  wtsd: { caption: 'WTSD' },
  wsd: { caption: 'W$SD' },
  wwsf: { caption: 'WWSF' },
  rake: { caption: t('Rake') },
  rake_bb100: { caption: t('Rake, bb/100') },
  rakeback: { caption: t('Rakeback') },
  dispersion: { caption: t('Swing, bb'), hint: t("Standard deviation of a hand's result, in big blinds.") },
};

/** A column's caption and hint in our words; a column not listed keeps the split's own caption. */
export function columnWords(c: Pick<SplitColumn, 'id' | 'caption'>, session: SessionType = 'cash'): { caption: string; hint: string } {
  // In tournaments the list counts chips (the session type's hands), as the panel's Won from you does
  if (c.id === 'won_from_user' && session === 'tournament') {
    return {
      caption: t('Won from you, chips'),
      hint: t('Chips this name won from you in these tournament hands. Plus: he took chips from you; minus: you took them from him.'),
    };
  }
  const w = COLUMN_WORDS[c.id];
  return { caption: w?.caption ?? c.caption, hint: w?.hint ?? w?.caption ?? c.caption };
}

/** What a failed request says on screen: words, never the server's raw body. */
export function loadErrorWords(e: unknown): string {
  const message = e instanceof Error ? e.message : '';
  if (/\b404\b|not found/i.test(message)) return t('This version of the server does not answer that yet: restart Mimir Poker.');
  if (/failed to fetch|networkerror|load failed/i.test(message)) return t('The server did not answer. Is Mimir Poker still running?');
  if (/\b422\b|invalid/i.test(message)) return t('The server could not read this filter.');
  return t('The server failed while counting. Try again; if it keeps failing, the log says why.');
}

/** The style of a player from the player list, for a panel. */
export function summaryStyle(p: Pick<PlayerSummary, 'player_type' | 'hands'> | null): string | null {
  return p ? styleWord(p.player_type, p.hands) : null;
}
