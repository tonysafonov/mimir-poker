import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { t } from '@/lib/i18n';
import { CLIENTS, request, stopAccess, type ClientId, type Status } from '@/lib/platform/connections';

export function useConnections(open = false) {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const key = ['platform-status', activeWorkspaceId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => request<Status>(`status?workspace_id=${activeWorkspaceId}`),
    // Check once after a reload, including browser previews with a live grant.
    refetchInterval: query => {
      if (open) return 1500;
      return getElectronAPI()?.studyCommand || query.state.data?.state === 'active' ? 5000 : false;
    },
    retry: false,
    gcTime: 0,
  });
  async function stop() {
    await stopAccess();
    await client.cancelQueries({ queryKey: key });
    await query.refetch();
    if (query.data?.state === 'active') toast.success(t('Assistant access stopped.'));
  }
  async function revoke(id: ClientId) {
    await request('revoke-client', { client: id });
    await client.invalidateQueries({ queryKey: ['platform-status'] });
    toast.success(t('Access revoked for {client}.', { client: CLIENTS[id] }));
  }
  return { ...query, stop, revoke };
}
