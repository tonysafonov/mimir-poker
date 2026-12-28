import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { request, stopAccess, type Status } from '@/lib/platform/connections';

export function useConnections(open = false) {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const key = ['platform-status', activeWorkspaceId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => request<Status>(`status?workspace_id=${activeWorkspaceId}`),
    enabled: open || !!getElectronAPI()?.studyCommand,
    refetchInterval: open ? 1500 : 5000,
    retry: false,
    gcTime: 0,
  });
  async function stop() {
    await stopAccess();
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, { state: 'closed' });
  }
  return { ...query, stop };
}
