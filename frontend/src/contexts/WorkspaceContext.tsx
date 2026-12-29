import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getWorkspaces, getCheckpoints } from '@/lib/api';
import { totalHands as sumHands } from '@/lib/import-ui';
import { stopAccess, type Status } from '@/lib/platform/connections';
import { WS_STORAGE_KEY, getStoredWorkspaceId } from '@/lib/workspace-storage';

export interface Workspace {
  id: number;
  name: string;
  hero_username: string;
  hero_site: string;
  description: string | null;
  color: string | null;
  hand_count: number;
  tournament_hand_count: number;
  date_range: { min: string | null; max: string | null };
  created_at: string;
}

export interface Checkpoint {
  id: number;
  workspace_id: number;
  name: string;
  checkpoint_at: string;
  note: string | null;
  created_at: string;
}

interface WorkspaceContextValue {
  workspaces: Workspace[];
  activeWorkspaceId: number;
  activeWorkspace: Workspace | null;
  checkpoints: Checkpoint[];
  /** Hands across every workspace (whole-database actions) */
  totalHands: number;
  setActiveWorkspaceId: (id: number) => void;
  refetchWorkspaces: () => Promise<void>;
  refetchCheckpoints: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}

function WorkspaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [activeWorkspaceId, setActiveId] = useState(getStoredWorkspaceId);

  // Clean up stale view localStorage key
  try { localStorage.removeItem('ohm_active_view_id'); } catch { /* noop */ }

  const workspacesQuery = useQuery({
    queryKey: ['workspaces'],
    queryFn: getWorkspaces,
  });

  const checkpointsQuery = useQuery({
    queryKey: ['checkpoints', activeWorkspaceId],
    queryFn: () => getCheckpoints(activeWorkspaceId),
  });

  const workspaces = workspacesQuery.data ?? [];
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? null;
  const checkpoints = checkpointsQuery.data ?? [];

  const setActiveWorkspaceId = useCallback((id: number) => {
    const state = queryClient.getQueryData<Status>(['platform-status', activeWorkspaceId]);
    if (id !== activeWorkspaceId && state && state.state !== 'closed' && !(state.state === 'active' && state.remembered)) {
      void stopAccess().catch(() => queryClient.invalidateQueries({ queryKey: ['platform-status'] }));
    }
    try {
      localStorage.setItem(WS_STORAGE_KEY, String(id));
    } catch {
      // localStorage unavailable
    }
    setActiveId(id);
    queryClient.invalidateQueries();
  }, [activeWorkspaceId, queryClient]);

  const refetchWorkspaces = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  }, [queryClient]);

  const refetchCheckpoints = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['checkpoints', activeWorkspaceId] });
  }, [queryClient, activeWorkspaceId]);

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        activeWorkspaceId,
        activeWorkspace,
        checkpoints,
        totalHands: sumHands(workspaces),
        setActiveWorkspaceId,
        refetchWorkspaces,
        refetchCheckpoints,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export { useWorkspace, WorkspaceProvider };
