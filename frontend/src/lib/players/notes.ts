/**
 * Player notes, pure (spec docs/specs/FIELD.md §14.4; contract lib/opponents/types.ts `PlayerNote`,
 * `NoteSummary`; tests in tests/player-notes.test.ts): the dated notes' words (date, age, the
 * old-note wording, the note carried over from the old undated text), the rail's notes rule and its
 * links into the Field tab's Names part. The client is ./notes-api.ts, the list
 * components/players/PlayerNotes.tsx.
 *
 * The rail's "Open Notes" rule (Hand2Note's report header shows its notes icon when the report
 * player has notes):
 * - a player has notes when his `NoteSummary.count` is above 0;
 * - an alias whose players are one person (`is_single_person`) has notes when ANY of its players
 *   has; the item opens that player (the first such player in alias order);
 * - an alias of several people, and an unnamed multi-select (PlayerTarget `players`), never has
 *   notes (Hand2Note only looks through single-person aliases).
 */
import { t } from '@/lib/i18n';
import { formatMediumDay, grouped, plural } from '@/lib/format';
import type { NoteSummary, PlayerNote } from '@/lib/opponents/types';
import type { PlayerTarget } from './types';

// ── Limits ──────────────────────────────────────────────────────────────────────────────────

/**
 * A note older than this many days is drawn faint, with its age as "Written 7 months ago" (§14.4,
 * §16.1). Not checked against Hand2Note: chosen: a read from half a year ago may describe another
 * player behind the same name, or the same player before he changed his game.
 */
export const NOTE_OLD_DAYS = 180;

/** A note's length after trimming: the backend's `NOTE_MAX_CHARS` (app/player_notes.py), 422 above it. Not checked against Hand2Note: chosen. */
export const NOTE_MAX_CHARS = 4_000;

const DAY_MS = 86_400_000;

// ── Has notes (the rail's rule) ─────────────────────────────────────────────────────────────

export interface NotesMember {
  id: number;
  /** The player's note summary (`NameCard.notes`); undefined while it loads. */
  notes: NoteSummary | null | undefined;
}

/** What the rail reports on, with the notes the rule reads. */
export type NotesSubject =
  | { kind: 'player'; player: NotesMember }
  | { kind: 'alias'; isSinglePerson: boolean; members: NotesMember[] }
  | { kind: 'players' };

/** At least one dated note (the summary's count). */
export function hasNotes(notes: NoteSummary | null | undefined): boolean {
  return !!notes && notes.count > 0;
}

/** The player whose notes "Open Notes" opens, or null when the menu shows no such item. */
export function notesPlayerId(subject: NotesSubject | null): number | null {
  if (subject === null) return null;
  if (subject.kind === 'player') return hasNotes(subject.player.notes) ? subject.player.id : null;
  if (subject.kind === 'alias' && subject.isSinglePerson) {
    return subject.members.find((m) => hasNotes(m.notes))?.id ?? null;
  }
  return null;
}

/**
 * "Add Note": the player whose note editor opens, with or without notes yet; null = the item is
 * disabled.
 *
 * - no target (the active hero): `heroId`, null when the workspace has no active hero;
 * - a player: that player;
 * - an alias: its first member player in alias order (a guess: Mimir Poker keeps notes per player,
 *   not per alias); null while the members are unknown or when it has none;
 * - an unnamed multi-select: null (no single player to write a note on).
 */
export function addNotePlayerId(
  target: PlayerTarget | null,
  heroId: number | null,
  aliasMembers: readonly number[] | null | undefined,
): number | null {
  if (target === null) return heroId;
  if (target.kind === 'player') return target.id;
  if (target.kind === 'alias') return aliasMembers?.[0] ?? null;
  return null;
}

// ── Links into the Names part (§2.1, §14.4) ─────────────────────────────────────────────────

/** The Field tab's Names part with this player's panel open. */
export function namesLink(playerId: number): string {
  return `/field?view=names&player=${playerId}`;
}

/** The same with the panel's note editor open in add mode. */
export function addNoteLink(playerId: number): string {
  return `${namesLink(playerId)}&note=add`;
}

// ── Dates and age ───────────────────────────────────────────────────────────────────────────

/**
 * A local naive ISO datetime from the backend ("2026-11-12T14:05:00.123456", a space instead of the
 * T, or a bare date) as a local Date; null for null, empty or unreadable text. Read by hand so the
 * fraction digits and the missing zone never depend on the engine's parser.
 */
export function parseLocalIso(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The moment a note was last written: `updated_at`, else `created_at`. An edit rewrites the read,
 * so the date, the age and the old-note rule follow the last write, and the list's order (newest
 * first by `updated_at`) agrees with the dates it shows. Not checked against Hand2Note: chosen.
 */
export function noteWrittenAt(note: Pick<PlayerNote, 'updated_at' | 'created_at'>): string | null {
  return note.updated_at ?? note.created_at ?? null;
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * "Nov 12, 2026": the app's medium date (lib/format `formatMediumDay`, the one the panel's First /
 * Last seen use), in the interface language; '' for no date.
 */
export function noteDayText(iso: string | null | undefined): string {
  const d = parseLocalIso(iso);
  return d ? formatMediumDay(d) : '';
}

/** "Nov 12, 2026, 14:05"; '' for no date. */
export function noteDateTimeText(iso: string | null | undefined): string {
  const d = parseLocalIso(iso);
  return d ? `${noteDayText(iso)}, ${two(d.getHours())}:${two(d.getMinutes())}` : '';
}

/** The words for the note carried over from the old single, undated note text (§14.4). */
export const LEGACY_NOTE_WORDS = t('Undated, from before notes had dates');

/**
 * A note's date line: "Nov 12, 2026, 14:05", or the carried-over note's wording while it has no date
 * (after an edit it has one, and shows it).
 */
export function noteDateText(note: Pick<PlayerNote, 'updated_at' | 'created_at'>): string {
  const at = noteWrittenAt(note);
  return at ? noteDateTimeText(at) : LEGACY_NOTE_WORDS;
}

/** Whole days from `iso` to `now` (0 = less than a day; never negative); null for no date. */
export function noteAgeDays(iso: string | null | undefined, now: Date = new Date()): number | null {
  const d = parseLocalIso(iso);
  if (!d) return null;
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / DAY_MS));
}

/**
 * A note's age in words: "today", "yesterday", "5 days ago", "3 months ago", "2 years ago" (a
 * month = 30 days, a year = 365); '' for no date. Not checked against Hand2Note: chosen.
 */
export function noteAgeText(iso: string | null | undefined, now: Date = new Date()): string {
  const days = noteAgeDays(iso, now);
  if (days === null) return '';
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  if (days < 30) return t('{n} {unit} ago', { n: grouped(days), unit: plural(days, 'day') });
  if (days < 365) {
    const months = Math.max(1, Math.floor(days / 30));
    return t('{n} {unit} ago', { n: grouped(months), unit: plural(months, 'month') });
  }
  const years = Math.floor(days / 365);
  return t('{n} {unit} ago', { n: grouped(years), unit: plural(years, 'year') });
}

/** Older than `NOTE_OLD_DAYS` (drawn faint). An undated note is not old: nothing says its age. */
export function isOldNote(iso: string | null | undefined, now: Date = new Date()): boolean {
  const days = noteAgeDays(iso, now);
  return days !== null && days > NOTE_OLD_DAYS;
}

/**
 * The age shown next to a note's date: "3 months ago"; an old one "Written 7 months ago" (the only
 * mark an old note gets besides being faint, §14.4); '' without a date.
 */
export function noteAgeLine(note: Pick<PlayerNote, 'updated_at' | 'created_at'>, now: Date = new Date()): string {
  const at = noteWrittenAt(note);
  const age = noteAgeText(at, now);
  if (!age) return '';
  return isOldNote(at, now) ? t('Written {age}', { age }) : age;
}

// ── Text ────────────────────────────────────────────────────────────────────────────────────

/** A note's first non-blank line, trimmed ('' for a blank text). */
export function noteFirstLine(text: string | null | undefined): string {
  return (text ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
}

/** Lines over which a note in the list starts folded (with "Show all"). Not checked against Hand2Note: chosen. */
export const NOTE_FOLD_LINES = 6;
/** Characters over which a note starts folded. Not checked against Hand2Note: chosen. */
export const NOTE_FOLD_CHARS = 480;

/** Whether a note is long enough to start folded in the list (a hand's text appended to it always is). */
export function noteIsLong(text: string): boolean {
  return text.length > NOTE_FOLD_CHARS || text.split('\n').length > NOTE_FOLD_LINES;
}

/** The text a note is saved with: trimmed; null when it is blank or longer than `NOTE_MAX_CHARS` (the backend's 422). */
export function noteTextToSave(text: string): string | null {
  const trimmed = text.trim();
  return trimmed !== '' && trimmed.length <= NOTE_MAX_CHARS ? trimmed : null;
}

// ── The list's Note column (§14.1) ──────────────────────────────────────────────────────────

export interface NoteCell {
  /** "Nov 12, 2026" ('' for the undated carried-over note). */
  date: string;
  /** The newest note's first line. */
  line: string;
  /** Older than `NOTE_OLD_DAYS`: drawn faint. */
  old: boolean;
  /** The tooltip: the date, how many notes, and the shortened text. */
  hint: string;
}

/** The Note column of a name: the newest note's date and first line; null without notes. */
export function noteCell(summary: NoteSummary | null | undefined, now: Date = new Date()): NoteCell | null {
  if (!summary || summary.count <= 0 || !summary.latest) return null;
  const at = summary.latest.updated_at;
  const head = at ? noteDateTimeText(at) : LEGACY_NOTE_WORDS;
  const more = summary.count > 1 ? ` · ${t('{n} {notes}', { n: grouped(summary.count), notes: plural(summary.count, 'note') })}` : '';
  return {
    date: noteDayText(at),
    line: noteFirstLine(summary.latest.text),
    old: isOldNote(at, now),
    hint: `${head}${more}\n${summary.latest.text}`,
  };
}

/** Sort key of the Note column: the newest note's time (ms); an undated note below every dated one; no notes last. */
export function noteSortValue(summary: NoteSummary | null | undefined): number {
  if (!summary || summary.count <= 0) return -Infinity;
  return parseLocalIso(summary.latest?.updated_at)?.getTime() ?? Number.MIN_SAFE_INTEGER;
}
