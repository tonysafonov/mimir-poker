/**
 * The Field tab's URL (docs/specs/FIELD.md §2.1), pure: `view=names` or a numeric `player=<id>` is
 * the Names part (with that player's panel), anything else the Field part. A `player` that is not a
 * whole number (a hand-edited or stale link) opens nothing and counts as absent. The screen
 * (views/modern/opponents/OpponentsScreen.tsx) and the header's scope strip
 * (lib/modern/scope-strip.ts) both read it here, so they agree on the part.
 */

export type FieldUrlPart = 'field' | 'names';

export function fieldUrlPart(params: URLSearchParams): { part: FieldUrlPart; playerId: number | null } {
  const raw = params.get('player');
  const playerId = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  return { part: params.get('view') === 'names' || playerId !== null ? 'names' : 'field', playerId };
}
