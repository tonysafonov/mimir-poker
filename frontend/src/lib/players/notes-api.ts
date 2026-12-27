/**
 * Typed client of a name's card and dated notes (contract lib/opponents/types.ts `NameCard`,
 * `PlayerNotesResponse`, `PlayerNote`, `NoteInput`; spec docs/specs/FIELD.md §14.3, §14.4; backend
 * app/api/names.py):
 *
 *   GET    /api/names/{id}/card?workspace_id&session_type   NameCard (404 for an unknown id)
 *   GET    /api/names/{id}/notes                            PlayerNotesResponse
 *   POST   /api/names/{id}/notes                            PlayerNote (body NoteInput)
 *   PUT    /api/names/notes/{note_id}                       PlayerNote (body NoteInput.text)
 *   DELETE /api/names/notes/{note_id}                       {ok: true}
 *
 * Notes belong to the player (room + name), not to a workspace. Keys: `queryKeys.players.card /
 * notes` (default policy: refreshed after imports). After every note or marker write the screens
 * call `invalidateNameData` (§14.4), which refreshes everything that shows a name's marker or notes.
 */
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { responseError } from '../api-error';
import { queryKeys } from '../query-keys';
import { readsPlayerClasses } from './class-readers';
import type { NameCard, NoteInput, PlayerNote, PlayerNotesResponse } from '../opponents/types';
import type { SessionType } from './types';
import { t } from '@/lib/i18n';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** GET /api/names/{id}/notes: newest first by `updated_at`, the undated note last. */
export async function getNotes(playerId: number, signal?: AbortSignal): Promise<PlayerNotesResponse> {
  const res = await fetch(`/api/names/${playerId}/notes`, { signal });
  if (!res.ok) throw await responseError(res, t('Notes failed'));
  return res.json();
}

/** POST /api/names/{id}/notes: a new dated note (created = updated = now). */
export async function addNote(playerId: number, input: NoteInput): Promise<PlayerNote> {
  const res = await fetch(`/api/names/${playerId}/notes`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) });
  if (!res.ok) throw await responseError(res, t('Saving the note failed'));
  return res.json();
}

/** PUT /api/names/notes/{note_id}: the note's new text (updated = now; its hand and workspace stay). */
export async function updateNote(noteId: number, text: string): Promise<PlayerNote> {
  const res = await fetch(`/api/names/notes/${noteId}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ text }) });
  if (!res.ok) throw await responseError(res, t('Saving the note failed'));
  return res.json();
}

/** DELETE /api/names/notes/{note_id}. */
export async function deleteNote(noteId: number): Promise<{ ok: true }> {
  const res = await fetch(`/api/names/notes/${noteId}`, { method: 'DELETE' });
  if (!res.ok) throw await responseError(res, t('Deleting the note failed'));
  return res.json();
}

export const notesQuery = (playerId: number) =>
  queryOptions({
    queryKey: queryKeys.players.notes(playerId),
    queryFn: ({ signal }) => getNotes(playerId, signal),
    staleTime: 60_000,
  });

/** The name card's request: `session_type` only for tournaments, so cash keys stay the same as without it. */
export interface NameCardParams {
  workspace_id: number;
  player_id: number;
  session_type?: SessionType;
}

/** The params as keyed and sent: cash drops `session_type`. */
export function nameCardParams(workspaceId: number, playerId: number, session: SessionType = 'cash'): NameCardParams {
  return session === 'tournament'
    ? { workspace_id: workspaceId, player_id: playerId, session_type: session }
    : { workspace_id: workspaceId, player_id: playerId };
}

/** GET /api/names/{id}/card: the panel's header, the rail's marker and notes. */
export async function getNameCard(params: NameCardParams, signal?: AbortSignal): Promise<NameCard> {
  const sp = new URLSearchParams({ workspace_id: String(params.workspace_id) });
  if (params.session_type === 'tournament') sp.set('session_type', params.session_type);
  const res = await fetch(`/api/names/${params.player_id}/card?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t('The player card failed'));
  return res.json();
}

export const nameCardQuery = (params: NameCardParams) => {
  const p = nameCardParams(params.workspace_id, params.player_id, params.session_type);
  return queryOptions({
    queryKey: queryKeys.players.card(p),
    queryFn: ({ signal }) => getNameCard(p, signal),
    staleTime: 60_000,
    // An unknown id is a 404 that stays one: no retries
    retry: (failures: number, e: Error) => !/\b404\b|not found/i.test(e.message) && failures < 2,
  });
};

/**
 * Everything that shows a name's marker or notes, refreshed after a note or marker write (§14.4):
 * his notes, the name cards (the panel, the rail), the player headers (the filter bar's marker
 * dot), the replayer's seat facts, the players split rows (the Names list's Marker / Note columns)
 * and the Field's cohort reads (a manual marker moves a player between marker cohorts).
 * `classChanged` (a Fish / Reg mark was written): also every query reading classes
 * (lib/players/class-readers.ts: a chain with a `vs` step, the spot tree), which are event-driven
 * and no data change refreshes.
 */
export function invalidateNameData(queryClient: QueryClient, playerId: number,
  { classChanged = false }: { classChanged?: boolean } = {}): Promise<void> {
  const keys: readonly (readonly unknown[])[] = [
    queryKeys.players.notes(playerId),
    ['players', 'card'],
    ['players', 'detail'],
    ['players', 'seat-facts'],
    ['reports', 'split'],
    ['general', 'opponents-field'],
    ['general', 'field'],
  ];
  const done = keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }));
  if (classChanged) done.push(queryClient.invalidateQueries({ predicate: (q) => readsPlayerClasses(q.queryKey) }));
  return Promise.all(done).then(() => undefined);
}
