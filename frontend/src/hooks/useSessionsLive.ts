import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSessionsLive, sessionsLiveQueryKey } from '@/lib/sessions/api';
import { LIVE_POLL_MS, liveFlipped, liveSignature } from '@/lib/sessions/live';
import type { SessionsQuery } from '@/lib/sessions/types';

/**
 * Polls whether a sessions list has a live session (every 60 s). `scope` is the player and date
 * bounds of the list the user is looking at (the Review screen's list request, from the global
 * filter). With `refetchListOnFlip` the session lists are refetched when the live state changes,
 * so the list dot and the live pill follow.
 */
export function useSessionsLive(scope: SessionsQuery, refetchListOnFlip = false) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: sessionsLiveQueryKey(scope),
    queryFn: ({ signal }) => getSessionsLive(scope, signal),
    refetchInterval: LIVE_POLL_MS,
    refetchIntervalInBackground: false,
  });
  const signature = liveSignature(q.data);
  const prev = useRef<string | null>(null);
  useEffect(() => {
    if (refetchListOnFlip && liveFlipped(prev.current, signature)) {
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'sessions' && query.queryKey[1] !== 'live',
      });
    }
    prev.current = signature;
  }, [signature, refetchListOnFlip, queryClient]);
  return q.data;
}
