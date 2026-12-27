/**
 * The report player's colour marker and notes, for the rail (as in Hand2Note's report header): the
 * picked player's, else the active hero's. Read from the name card (GET /api/names/{id}/card,
 * `marker` resolved by the one marker rule, `notes.count` from the dated notes; docs/specs/FIELD.md
 * §14.4, §14.5), so it needs no list search. Aliases have no marker (we keep none for them). Note
 * and marker writes refresh it through `invalidateNameData` (lib/players/notes-api.ts).
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { getHeroes, getIdentity } from '@/lib/api';
import { addNotePlayerId, notesPlayerId, type NotesSubject } from '@/lib/players/notes';
import { nameCardQuery } from '@/lib/players/notes-api';
import type { PlayerTarget } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';

export type PlayerMarker = { id: number; name: string; color: string };

/**
 * The report player's name card (cash: the marker and the notes don't depend on the session type,
 * and the Names panel's cash card shares the key, so the rail costs no second request there).
 */
function usePlayerCard(workspaceId: number, target: PlayerTarget | null) {
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000 });
  const playerId = target === null ? heroes.data?.active?.player_id ?? null : target.kind === 'player' ? target.id : null;
  const card = useQuery({
    ...nameCardQuery({ workspace_id: workspaceId, player_id: playerId ?? 0 }),
    enabled: playerId !== null,
  });
  return { playerId, data: playerId !== null ? card.data ?? null : null };
}

export function usePlayerMarker(workspaceId: number, target: PlayerTarget | null): PlayerMarker | null {
  return usePlayerCard(workspaceId, target).data?.marker ?? null;
}

/** An alias's members (players in alias order, each once) and whether they are one person. */
function useAliasMembers(target: PlayerTarget | null) {
  const aliasId = target?.kind === 'alias' ? target.id : null;
  const identity = useQuery({
    queryKey: queryKeys.identities.detail(aliasId ?? 0),
    queryFn: () => getIdentity(aliasId as number),
    enabled: aliasId !== null,
    staleTime: 60_000,
  });
  // Distinct member players in alias order (an account can be a member in several workspaces)
  const memberIds = identity.data ? [...new Set(identity.data.aliases.map((a) => a.player_id))] : undefined;
  return { aliasId, single: identity.data?.is_single_person === true, memberIds };
}

/**
 * Hand2Note's header note item: present only when the report player has notes, or, for a
 * single-person alias, when any of its players has (rule in lib/players/notes.ts). `playerId` is
 * whose notes it opens (the Field tab's Names panel); null when there is nothing to show. An
 * unnamed multi-select never shows it.
 */
export function usePlayerNotes(workspaceId: number, target: PlayerTarget | null): { playerId: number } | null {
  const { playerId, data } = usePlayerCard(workspaceId, target);
  const { aliasId, single, memberIds } = useAliasMembers(target);
  const ids = single ? memberIds ?? [] : [];
  const members = useQueries({
    queries: ids.map((id) => nameCardQuery({ workspace_id: workspaceId, player_id: id })),
  });
  let subject: NotesSubject | null = null;
  if (target?.kind === 'players') subject = { kind: 'players' };
  else if (aliasId !== null) {
    subject = { kind: 'alias', isSinglePerson: single, members: ids.map((id, i) => ({ id, notes: members[i]?.data?.notes })) };
  } else if (playerId !== null && data) subject = { kind: 'player', player: { id: playerId, notes: data.notes } };
  const id = notesPlayerId(subject);
  return id !== null ? { playerId: id } : null;
}

/** Add Note: the player whose note editor opens (rule: addNotePlayerId in lib/players/notes.ts). */
export function useAddNotePlayer(workspaceId: number, target: PlayerTarget | null): number | null {
  const { playerId } = usePlayerCard(workspaceId, target);
  const { memberIds } = useAliasMembers(target);
  return addNotePlayerId(target, playerId, memberIds);
}
