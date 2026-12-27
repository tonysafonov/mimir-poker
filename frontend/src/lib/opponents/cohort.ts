/**
 * The Field part's cohort switch and header strip, pure (spec docs/specs/FIELD.md §2.3, §3, §4.5;
 * tests in tests/field-cohort.test.ts): the four choices and their counts, which choices are
 * disabled and why, the stored choice per workspace and its fallbacks, the tooltips that say how a
 * cohort is counted, the GG line, and the mixed-scope line with its narrowing buttons.
 *
 * The cohorts are the players' classes, counted by the backend (`app/field_cohorts.py`, one
 * resolution in `app/player_markers.py`): Fish / Regs are the class set by hand, else the user's Reg
 * then Fish rule, else the reg rule's verdict for players with at least its `min_hands` hands; No
 * type everyone else. Not checked against Hand2Note: chosen (Hand2Note shows no field), as are every
 * word and threshold here.
 */
import { grouped, handCount, plural } from '@/lib/format';
import type { ModernFilter } from '@/lib/modern/filter';
import type { SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import type { CohortChoice, CohortKey, FieldGroup, FieldResponse, FieldScope, TypeCohort } from './types';
import { t, tc } from '@/lib/i18n';

// ── Keys ────────────────────────────────────────────────────────────────────────────────────

/** The switch's choices, in screen order (§3.1). */
export const COHORT_CHOICES: readonly CohortChoice[] = ['all', 'fish', 'reg', 'untyped'];

/** The three class cohorts that add up to all (§3.2). */
export const TYPE_COHORTS: readonly TypeCohort[] = ['reg', 'fish', 'untyped'];

/** Whether a value is a cohort key the backend takes (the retired `marker:<id>` keys are not). */
export function isCohortKey(v: unknown): v is CohortKey {
  return v === 'all' || v === 'reg' || v === 'fish' || v === 'untyped';
}

/** A group with no seats (a key the response does not carry). */
export function emptyGroup(key: CohortKey): FieldGroup {
  return { key, seats: 0, players: 0, hands: 0, top5_share: 0, cells: {}, vs_me: null };
}

/** The response's group of a cohort; an empty one when it has none (an older response). */
export function groupOf(field: FieldResponse, key: CohortKey): FieldGroup {
  return field.groups.find((g) => g.key === key) ?? emptyGroup(key);
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────

export const COHORT_WORDS: Readonly<Record<CohortChoice, string>> = {
  all: t('All opponents'),
  // The group, plural as "Regs" (Russian "Фиши", not the type word "Фиш")
  fish: tc('cohort', 'Fish'),
  reg: t('Regs'),
  untyped: t('No type'),
};

/** A cohort's name on screen. */
export function cohortName(key: CohortKey): string {
  return COHORT_WORDS[key];
}

/** "1,109,543 seats · 284,670 names · 224,620 hands": a group's counts under the switch. */
export function countsText(group: Pick<FieldGroup, 'seats' | 'players' | 'hands'>): string {
  return [
    `${grouped(group.seats)} ${plural(group.seats, 'seat')}`,
    `${grouped(group.players)} ${plural(group.players, 'name')}`,
    handCount(group.hands, grouped),
  ].join(' · ');
}

/** The Fish choice's tooltip (§3.2): who is a fish, with the reg rule's minimum in numbers. */
export function fishHint(minHands: number): string {
  return t('Fish: players you set as Fish, players your Fish rule matches, and players your reg rule calls fish with at least {n} hands. Other names with fewer hands are under No type.', { n: grouped(minHands) });
}

export function regsHint(): string {
  return t('Regs: players you set as Reg, players your Reg rule matches, and players your reg rule calls regs (Settings › Regular).');
}

export function untypedHint(minHands: number): string {
  return t('No type: names with fewer than {n} hands that no class set by hand or rule of yours covers, and players without a cash hand.', { n: grouped(minHands) });
}

export const ALL_HINT = t('Every opponent seat in these hands.');

/** Said on a cohort with no seats in these hands (§3.4). */
export const NO_SEATS = t('No seats of this type in these hands.');

/** "How these are counted" (§2.3), with the target's name when it is not the hero (§2.8). */
export function howCounted(targetName: string | null): string {
  return targetName
    ? t("Opponents' seats in {name}'s hands of this filter, all added up: a player with more hands counts more. Intervals are 95%, over seats, bets or answers; with few players they are narrower than the spread between players. No number here is a norm.", { name: targetName })
    : t("Opponents' seats in your hands of this filter, all added up: a player with more hands counts more. Intervals are 95%, over seats, bets or answers; with few players they are narrower than the spread between players. No number here is a norm.");
}

/** Tournaments: the switch's place (§3.3). */
export const TOURNAMENT_COHORT_LINE = t('Tournaments: the field is not split by type (your reg rule reads cash hands).');

/**
 * The GG line (§2.3), said once in the Field part, for the rooms of these hands that hide names
 * (`unstableRooms`); null without one.
 */
export function ggLine(rooms: readonly string[], minHands: number): string | null {
  if (rooms.length === 0) return null;
  const n = grouped(minHands);
  if (rooms.length === 1) {
    return t("{room} changes names every session or two. The field adds up by seats and stays readable; a name's numbers describe that name only. Your reg rule types a name from {n} hands, so most {room} names are under No type. A Fish or Reg rule of your own (Settings › Regular) can type them from fewer hands.", { room: rooms[0], n });
  }
  return t("{rooms} change names every session or two. The field adds up by seats and stays readable; a name's numbers describe that name only. Your reg rule types a name from {n} hands, so most of their names are under No type. A Fish or Reg rule of your own (Settings › Regular) can type them from fewer hands.", { rooms: joinWords(rooms), n });
}

/** "a", "a and b", "a, b and c". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')}${t(' and ')}${words[words.length - 1]}`;
}

// ── The switch ──────────────────────────────────────────────────────────────────────────────

export interface SwitchItem {
  choice: CohortChoice;
  label: string;
  group: FieldGroup;
  /** Why it can't be picked; null = it can. */
  disabled: string | null;
  /** The tooltip saying how it is counted. */
  hint: string;
}

/** Why a cohort can't be picked in these hands (§3.4); null = it can. */
export function cohortDisabled(field: FieldResponse, key: CohortKey): string | null {
  if (key === 'all') return null;
  return groupOf(field, key).seats > 0 ? null : NO_SEATS;
}

/** The tooltip of a cohort: how it is counted (§3.2). */
export function cohortHint(key: CohortKey, minHands: number): string {
  if (key === 'fish') return fishHint(minHands);
  if (key === 'reg') return regsHint();
  if (key === 'untyped') return untypedHint(minHands);
  return ALL_HINT;
}

/** The four choices with their groups, disabled states and tooltips (§3.1, §3.4). */
export function switchItems(field: FieldResponse): SwitchItem[] {
  const minHands = field.type_rule.min_hands;
  return COHORT_CHOICES.map((choice): SwitchItem => ({
    choice,
    label: COHORT_WORDS[choice],
    group: groupOf(field, choice),
    disabled: cohortDisabled(field, choice),
    hint: cohortHint(choice, minHands),
  }));
}

// ── Storage and fallbacks ───────────────────────────────────────────────────────────────────

/** localStorage key of the switch, per workspace (§3.1). */
export function cohortStorageKey(workspaceId: number): string {
  return `ohm.field.cohort.${workspaceId}`;
}

/** A stored cohort; anything malformed, absent or retired (a `marker:<id>` of the old switch) is `all`. */
export function parseStoredCohort(raw: string | null | undefined): CohortKey {
  if (!raw) return 'all';
  try {
    const v: unknown = JSON.parse(raw);
    return isCohortKey(v) ? v : 'all';
  } catch {
    return isCohortKey(raw) ? raw : 'all';
  }
}

export function serializeCohort(key: CohortKey): string {
  return JSON.stringify(key);
}

/**
 * The cohort the blocks request with (§3.3, §3.4): `all` in tournaments (the stored choice is
 * kept for cash); `all` when the choice is disabled in these hands, and then the stored value is
 * dropped. While the field loads the stored choice stands.
 */
export function resolveCohort(
  stored: CohortKey, field: FieldResponse | undefined, session: SessionType,
): { key: CohortKey; dropStored: boolean } {
  if (session === 'tournament') return { key: 'all', dropStored: false };
  if (stored === 'all' || !field) return { key: stored, dropStored: false };
  return cohortDisabled(field, stored) === null ? { key: stored, dropStored: false } : { key: 'all', dropStored: true };
}

// ── Mixed scope (§4.5) ──────────────────────────────────────────────────────────────────────

/** Narrowing buttons per kind in the mixed-scope line. Not checked against Hand2Note: chosen. */
export const SCOPE_BUTTONS_SHOWN = 4;

export type ScopeButtonKind = 'stakes' | 'tsize' | 'room';

export interface ScopeButton {
  kind: ScopeButtonKind;
  /** "$0.05/$0.10", "6-max", "GG Network". */
  label: string;
  /** The step the frame pushes into the filter. */
  step: Step;
}

export interface MixedScope {
  line: string;
  buttons: ScopeButton[];
}

/** "6-max" (a table size's name; Russian keeps it). */
export function tableSizeName(n: number): string {
  return t('{n}-max', { n });
}

/** Whether the filter fixes a kind to one value already. */
function fixedByFilter(filter: Pick<ModernFilter, 'steps'>, kind: ScopeButtonKind): boolean {
  return filter.steps.some((s) => (s.k === kind && 'v' in s && Array.isArray(s.v) && s.v.length === 1) || (kind === 'stakes' && s.k === 'game'));
}

/**
 * The line under the header strip when the target's hands mix stakes, table sizes or rooms, with a
 * button per value (at most `SCOPE_BUTTONS_SHOWN` per kind, most hands first) that narrows the
 * filter to it. Null when nothing is mixed, or the filter already fixes each mixed kind. In
 * tournaments a hand's "stakes" are its blind level, which every tournament climbs through: not a
 * field to split by, so the stakes kind is left out there (not checked against Hand2Note: chosen).
 */
export function mixedScope(scope: FieldScope, filter: Pick<ModernFilter, 'steps'>, session: SessionType = 'cash'): MixedScope | null {
  const parts: string[] = [];
  const buttons: ScopeButton[] = [];
  if (session === 'cash' && scope.stakes.length > 1 && !fixedByFilter(filter, 'stakes')) {
    parts.push(`${scope.stakes.length} ${plural(scope.stakes.length, 'stake')}`);
    for (const s of scope.stakes.slice(0, SCOPE_BUTTONS_SHOWN)) buttons.push({ kind: 'stakes', label: s, step: { k: 'stakes', v: [s] } });
  }
  if (scope.table_sizes.length > 1 && !fixedByFilter(filter, 'tsize')) {
    parts.push(`${scope.table_sizes.length} ${plural(scope.table_sizes.length, 'table size')}`);
    for (const n of scope.table_sizes.slice(0, SCOPE_BUTTONS_SHOWN)) buttons.push({ kind: 'tsize', label: tableSizeName(n), step: { k: 'tsize', v: [n] } });
  }
  if (scope.rooms.length > 1 && !fixedByFilter(filter, 'room')) {
    parts.push(`${scope.rooms.length} ${plural(scope.rooms.length, 'room')}`);
    for (const r of scope.rooms.slice(0, SCOPE_BUTTONS_SHOWN)) buttons.push({ kind: 'room', label: r.name, step: { k: 'room', v: [r.id] } });
  }
  if (parts.length === 0) return null;
  return { line: t('These hands mix {parts}; field numbers add them up.', { parts: joinWords(parts) }), buttons };
}
