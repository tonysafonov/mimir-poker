import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { t } from '@/lib/i18n';
import { request, stopAccess, type Status } from '@/lib/platform/connections';

export function useConnections(open = false) {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const key = ['platform-status', activeWorkspaceId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => request<Status>(`status?workspace_id=${activeWorkspaceId}`),
    enabled: query => open || !!getElectronAPI()?.studyCommand || query.state.data?.state === 'active',
    refetchInterval: open ? 1500 : 5000,
    retry: false,
    gcTime: 0,
  });
  async function stop() {
    await stopAccess();
    await client.cancelQueries({ queryKey: key });
    await query.refetch();
    if (query.data?.state === 'active') toast.success(t('Assistant access stopped.'));
  }
  async function revokeCodex() {
    await request('revoke-codex', {});
    await client.invalidateQueries({ queryKey: ['platform-status'] });
    toast.success(t('Codex access revoked.'));
  }
  return { ...query, stop, revokeCodex };
}
