/**
 * The report target's hands per session type and its most relevant type (GET /api/session-types,
 * lib/players/types.ts `SessionTypeCounts`): the session selectors' captions and the default type
 * when the user has not picked one. Refreshed with every data change (a non-heavy query,
 * lib/query-policy.ts).
 */
import { useQuery } from '@tanstack/react-query';
import { sessionTypesQuery } from '@/lib/players/api';
import type { PlayerTarget } from '@/lib/players/types';

export function useSessionTypes(workspaceId: number, target: PlayerTarget | null) {
  return useQuery(sessionTypesQuery(workspaceId, target));
}
