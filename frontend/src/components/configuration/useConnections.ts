import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { t } from '@/lib/i18n';
import { request, type Status } from '@/lib/platform/connections';

const key = ['platform-status'];

export function useConnections(open = false) {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: () => request<Status>('status'),
    refetchInterval: query => {
      if (open) return 1500;
      return getElectronAPI()?.studyCommand || query.state.data?.enabled ? 5000 : false;
    },
    retry: false,
    gcTime: 0,
  });
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const { mutate } = useMutation({
    mutationKey: key,
    mutationFn: (enabled: boolean) => request('switch', { enabled, workspace_id: activeWorkspaceId }),
    onSuccess: (_, enabled) => { if (!enabled) toast.success(t('MCP server turned off.')); },
    onError: () => toast.error(t('Could not save settings. Check file permissions and retry.')),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  return { ...query, busy, toggle: mutate };
}
