/**
 * A stored report target with its alias's current caption fields (lib/players/target.ts
 * `freshTarget`): reads the workspace's alias list only when the target is an alias. The list is
 * refetched after every alias edit (`invalidateAliasEdits`).
 */
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getAliasTargets } from '@/lib/players/api';
import { freshTarget } from '@/lib/players/target';
import type { PlayerTarget } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';

export function useFreshTarget(t: PlayerTarget | null): PlayerTarget | null {
  const { activeWorkspaceId } = useWorkspace();
  const aliases = useQuery({
    queryKey: queryKeys.identities.targets(activeWorkspaceId),
    queryFn: ({ signal }) => getAliasTargets(activeWorkspaceId, signal),
    enabled: t?.kind === 'alias',
    staleTime: 60_000,
  });
  return freshTarget(t, aliases.data);
}
