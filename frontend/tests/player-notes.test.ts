/**
 * Dated player notes, pure (lib/players/notes.ts; docs/specs/FIELD.md §14.4): the rail's notes
 * rule over note summaries, its links into the Names part, the date and age words, the old-note
 * wording, the note carried over from the old undated text, and the list's Note column.
 * Run: cd frontend && npx tsx --test tests/player-notes.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_NOTE_WORDS, NOTE_MAX_CHARS, NOTE_OLD_DAYS, addNoteLink, addNotePlayerId, hasNotes, isOldNote, namesLink, noteAgeDays, noteAgeLine,
  noteAgeText, noteCell, noteDateText, noteDateTimeText, noteDayText, noteFirstLine, noteIsLong, noteSortValue, noteTextToSave, notesPlayerId,
  noteWrittenAt, parseLocalIso,
} from '../src/lib/players/notes.ts';
import type { NoteSummary } from '../src/lib/opponents/types.ts';

const summary = (count: number, updated_at: string | null = '2026-11-01T10:00:00', text = 'calls light'): NoteSummary =>
  ({ count, latest: count > 0 ? { text, updated_at } : null });
const NOW = new Date(2026, 10, 12, 15, 0, 0); // 12 Nov 2026, 15:00 local

// ── The rail's rule (Hand2Note: the notes item shows when the report player has notes) ─────

test('a player without notes (none, an empty summary, still loading): no Open Notes', () => {
  assert.equal(notesPlayerId({ kind: 'player', player: { id: 7, notes: null } }), null);
  assert.equal(notesPlayerId({ kind: 'player', player: { id: 7, notes: undefined } }), null);
  assert.equal(notesPlayerId({ kind: 'player', player: { id: 7, notes: summary(0) } }), null);
  assert.equal(hasNotes(summary(0)), false);
  assert.equal(hasNotes(null), false);
});

test('a player with dated notes: Open Notes opens that player', () => {
  assert.equal(notesPlayerId({ kind: 'player', player: { id: 7, notes: summary(2) } }), 7);
  assert.equal(hasNotes(summary(1)), true);
  // the carried-over undated note counts as a note
  assert.equal(hasNotes(summary(1, null)), true);
});

test('single-person alias: notes when any member has, opening the first such member', () => {
  const members = [
    { id: 1, notes: null },
    { id: 2, notes: summary(0) },
    { id: 3, notes: summary(1) },
    { id: 4, notes: summary(5) },
  ];
  assert.equal(notesPlayerId({ kind: 'alias', isSinglePerson: true, members }), 3);
  assert.equal(notesPlayerId({ kind: 'alias', isSinglePerson: true, members: [{ id: 9, notes: summary(1) }] }), 9);
});

test('single-person alias whose members have no notes (or none loaded yet): none', () => {
  assert.equal(notesPlayerId({ kind: 'alias', isSinglePerson: true, members: [{ id: 1, notes: summary(0) }, { id: 2, notes: undefined }] }), null);
  assert.equal(notesPlayerId({ kind: 'alias', isSinglePerson: true, members: [] }), null);
});

test('alias of several people, unnamed multi-select, no subject: never', () => {
  assert.equal(notesPlayerId({ kind: 'alias', isSinglePerson: false, members: [{ id: 3, notes: summary(4) }] }), null);
  assert.equal(notesPlayerId({ kind: 'players' }), null);
  assert.equal(notesPlayerId(null), null);
});

const ALIAS = { kind: 'alias', id: 9, name: 'Reg', player_count: 2, sites: ['GGPoker'] } as const;

test('Add Note: the hero, a player, an alias\'s first member, never a multi-select', () => {
  assert.equal(addNotePlayerId(null, 4, undefined), 4);
  assert.equal(addNotePlayerId(null, null, undefined), null);
  assert.equal(addNotePlayerId({ kind: 'player', id: 7, username: 'Villain', site: 'GGPoker' }, 7, undefined), 7);
  assert.equal(addNotePlayerId(ALIAS, null, [12, 5]), 12);
  assert.equal(addNotePlayerId(ALIAS, null, []), null);
  assert.equal(addNotePlayerId(ALIAS, null, undefined), null);
  assert.equal(addNotePlayerId({ kind: 'players', ids: [3, 8], sites: ['GGPoker'] }, null, undefined), null);
});

test('rail links open the Names part with the panel, and the add box', () => {
  assert.equal(namesLink(42), '/field?view=names&player=42');
  assert.equal(addNoteLink(42), '/field?view=names&player=42&note=add');
});

// ── Dates ───────────────────────────────────────────────────────────────────────────────────

test('backend datetimes are read as local naive times, fraction digits and a space allowed', () => {
  const d = parseLocalIso('2026-11-12T14:05:09.123456');
  assert.ok(d);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()], [2026, 10, 12, 14, 5, 9]);
  assert.equal(parseLocalIso('2026-11-12 14:05')?.getHours(), 14);
  assert.equal(parseLocalIso('2026-11-12')?.getHours(), 0);
  assert.equal(parseLocalIso(null), null);
  assert.equal(parseLocalIso(''), null);
  assert.equal(parseLocalIso('yesterday'), null);
});

test('a note\'s date: "Nov 12, 2026, 14:05", the day alone for the list', () => {
  assert.equal(noteDateTimeText('2026-11-12T14:05:00'), 'Nov 12, 2026, 14:05');
  assert.equal(noteDateTimeText('2026-01-03T09:07:00'), 'Jan 3, 2026, 09:07');
  assert.equal(noteDayText('2026-11-12T14:05:00'), 'Nov 12, 2026');
  assert.equal(noteDayText(null), '');
  assert.equal(noteDateTimeText(null), '');
});

test('the date follows the last write; the carried-over note says it has no date until edited', () => {
  assert.equal(noteWrittenAt({ created_at: '2026-01-01T10:00:00', updated_at: '2026-03-01T10:00:00' }), '2026-03-01T10:00:00');
  assert.equal(noteWrittenAt({ created_at: '2026-01-01T10:00:00', updated_at: null }), '2026-01-01T10:00:00');
  assert.equal(noteDateText({ created_at: null, updated_at: null }), LEGACY_NOTE_WORDS);
  assert.equal(LEGACY_NOTE_WORDS, 'Undated, from before notes had dates');
  // a legacy note edited through the Extras page gets an updated_at, and shows it
  assert.equal(noteDateText({ created_at: null, updated_at: '2026-11-12T14:05:00' }), 'Nov 12, 2026, 14:05');
});

// Dates keep a few hours from each boundary, so a daylight-saving change between them moves nothing
test('age in words: today, yesterday, days, months (30 days), years (365 days)', () => {
  assert.equal(noteAgeText('2026-11-12T09:00:00', NOW), 'today');
  assert.equal(noteAgeText('2026-11-11T14:00:00', NOW), 'yesterday');
  assert.equal(noteAgeText('2026-11-02T14:00:00', NOW), '10 days ago');
  assert.equal(noteAgeText('2026-10-13T20:00:00', NOW), '29 days ago');
  assert.equal(noteAgeText('2026-10-13T10:00:00', NOW), '1 month ago');
  assert.equal(noteAgeText('2026-08-12T15:00:00', NOW), '3 months ago');
  assert.equal(noteAgeText('2025-11-10T15:00:00', NOW), '1 year ago');
  assert.equal(noteAgeText('2023-11-01T15:00:00', NOW), '3 years ago');
  assert.equal(noteAgeText(null, NOW), '');
  // a clock that runs behind the note never says "-1 days"
  assert.equal(noteAgeDays('2026-11-13T10:00:00', NOW), 0);
});

test(`old: strictly older than ${NOTE_OLD_DAYS} days, drawn faint with "Written … ago" and no other label`, () => {
  const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:00:00`;
  assert.equal(isOldNote(iso(day(NOTE_OLD_DAYS)), NOW), false);
  assert.equal(isOldNote(iso(day(NOTE_OLD_DAYS + 1)), NOW), true);
  assert.equal(isOldNote(null, NOW), false);
  assert.equal(noteAgeLine({ created_at: null, updated_at: '2026-04-01T10:00:00' }, NOW), 'Written 7 months ago');
  assert.equal(noteAgeLine({ created_at: null, updated_at: '2026-08-12T15:00:00' }, NOW), '3 months ago');
  assert.equal(noteAgeLine({ created_at: null, updated_at: null }, NOW), '');
  assert.doesNotMatch(noteAgeLine({ created_at: null, updated_at: '2020-01-01T00:00:00' }, NOW), /old read/i);
});

// ── Text ────────────────────────────────────────────────────────────────────────────────────

test('first line, long notes, the text that is saved', () => {
  assert.equal(noteFirstLine('\n  \n  calls light  \nsecond'), 'calls light');
  assert.equal(noteFirstLine('   '), '');
  assert.equal(noteFirstLine(null), '');
  assert.equal(noteIsLong('short'), false);
  assert.equal(noteIsLong('a\nb\nc\nd\ne\nf\ng'), true);
  assert.equal(noteIsLong('x'.repeat(481)), true);
  assert.equal(noteTextToSave('  read  '), 'read');
  assert.equal(noteTextToSave('   '), null);
  assert.equal(noteTextToSave('x'.repeat(NOTE_MAX_CHARS)), 'x'.repeat(NOTE_MAX_CHARS));
  assert.equal(noteTextToSave('x'.repeat(NOTE_MAX_CHARS + 1)), null);
  assert.equal(NOTE_MAX_CHARS, 4000);
});

// ── The list's Note column ──────────────────────────────────────────────────────────────────

test('Note column: the newest note\'s day and first line; faint when old; none without notes', () => {
  const cell = noteCell(summary(3, '2026-11-01T10:00:00', 'calls light\nfolds rivers'), NOW);
  assert.ok(cell);
  assert.equal(cell.date, 'Nov 1, 2026');
  assert.equal(cell.line, 'calls light');
  assert.equal(cell.old, false);
  assert.match(cell.hint, /^Nov 1, 2026, 10:00 · 3 notes\ncalls light/);
  assert.equal(noteCell(summary(1, '2025-01-01T10:00:00'), NOW)?.old, true);
  assert.equal(noteCell(summary(0), NOW), null);
  assert.equal(noteCell(null, NOW), null);
  const legacy = noteCell(summary(1, null), NOW);
  assert.equal(legacy?.date, '');
  assert.match(legacy?.hint ?? '', /^Undated, from before notes had dates\n/);
});

test('Note column sorts by the newest note, undated below dated, no notes last', () => {
  const dated = noteSortValue(summary(1, '2026-11-01T10:00:00'));
  const older = noteSortValue(summary(1, '2026-01-01T10:00:00'));
  const undated = noteSortValue(summary(1, null));
  const none = noteSortValue(summary(0));
  assert.ok(dated > older && older > undated && undated > none);
});
