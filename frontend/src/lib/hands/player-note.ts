/**
 * "Add To Player Note" of a hand row (as in Hand2Note, which shows a player's notes as a list of
 * dated entries): a new dated note made of the user's text and the hand's history, posted to one
 * player of the hand (the row player by default; any player of the hand can be picked) with the
 * hand's id and the workspace it was written in (docs/specs/FIELD.md §14.4). The note's "From hand"
 * link opens the hand. Pure; the dialog is components/hands/AddPlayerNoteDialog.tsx.
 */
import type { HandPlayerDetail } from '@/lib/api';
import type { NoteInput } from '@/lib/opponents/types';
import { NOTE_MAX_CHARS } from '@/lib/players/notes';

/**
 * The player a new note goes to first. Notes are about opponents, so: a player the filter names
 * (its `with` step, `preferIds`) who sat in the hand; else the row player when he is not a hero;
 * else the row player, the hero, the first seat. Not checked against Hand2Note: chosen.
 */
export function defaultNotePlayer(players: readonly HandPlayerDetail[], rowPlayerId?: number, preferIds: readonly number[] = []): number | undefined {
  const withId = players.filter((p) => p.player_id !== undefined);
  const preferred = withId.find((p) => p.player_id !== undefined && preferIds.includes(p.player_id) && !p.is_hero);
  const row = withId.find((p) => p.player_id === rowPlayerId);
  return (preferred ?? (row && !row.is_hero ? row : undefined) ?? row ?? withId.find((p) => p.is_hero) ?? withId[0])?.player_id;
}

/** The players a filter's `with` steps name (Hands › Add To Player Note's first pick). */
export function withStepPlayers(chain: readonly { k: string; player_id?: number; player_ids?: number[] }[]): number[] {
  return chain.flatMap((s) => (s.k === 'with' ? (s.player_ids && s.player_ids.length > 0 ? s.player_ids : s.player_id !== undefined ? [s.player_id] : []) : []));
}

/** The line that ends a hand text cut to fit a note. */
export const CUT_MARK = '…';

export interface HandNote {
  /** What POST /api/names/{id}/notes gets. */
  input: NoteInput;
  /** The hand's text was cut so the note fits `NOTE_MAX_CHARS` (the note still links the hand). */
  cut: boolean;
}

/**
 * The note: the user's text, a blank line, then the hand's history, both trimmed. When the two
 * together are longer than `max` (the backend's limit, a 422 above it), the hand's text is cut at
 * a line end and closed with `CUT_MARK`: the note keeps the user's words whole and links the hand
 * by its id. Not checked against Hand2Note: chosen. A text alone over the limit is cut too (the
 * dialog's text box doesn't take more).
 */
export function handNote(text: string, handHistory: string, handId: string, workspaceId: number, max: number = NOTE_MAX_CHARS): HandNote {
  const own = text.trim().slice(0, max);
  const hand = handHistory.trim();
  const sep = own && hand ? '\n\n' : '';
  const room = max - own.length - sep.length;
  let body = hand;
  let cut = false;
  if (hand.length > room) {
    cut = true;
    const keep = Math.max(0, room - CUT_MARK.length - 1);
    const head = hand.slice(0, keep);
    const lineEnd = head.lastIndexOf('\n');
    body = keep > 0 ? `${(lineEnd > 0 ? head.slice(0, lineEnd) : head).trimEnd()}\n${CUT_MARK}` : '';
  }
  const full = [own, body].filter(Boolean).join('\n\n');
  return { input: { text: full, hand_id: handId, workspace_id: workspaceId }, cut };
}
