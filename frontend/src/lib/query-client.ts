import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { EVENT_DRIVEN_KEY_PREFIXES, HEAVY_GC_MS, HEAVY_KEY_PREFIXES } from './query-policy';
import { recordError } from './feedback/errors';

/** Keep query keys and exception text out of feedback. Cancelled requests are not errors. */
function logRequestError(error: unknown): void {
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'CancelledError')) return;
  recordError('request');
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: logRequestError }),
  mutationCache: new MutationCache({ onError: logRequestError }),
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000,   // 2 minutes
      gcTime: 10 * 60 * 1000,     // 10 minutes
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Heavy payloads stay cached for HEAVY_GC_MS after their screen is gone, and a failed seconds-long
// request is not repeated automatically. Policy and the meta flag for new heavy queries: ./query-policy.ts
// Hand-derived keys are never stale by age, only by invalidation (see EVENT_DRIVEN_KEY_PREFIXES).
// One call per key: a second `setQueryDefaults` for the same key replaces the first.
const prefixes = new Map<string, { prefix: readonly string[]; heavy: boolean; eventDriven: boolean }>();
for (const [list, flag] of [[HEAVY_KEY_PREFIXES, 'heavy'], [EVENT_DRIVEN_KEY_PREFIXES, 'eventDriven']] as const) {
  for (const prefix of list) {
    const entry = prefixes.get(prefix.join('/')) ?? { prefix, heavy: false, eventDriven: false };
    entry[flag] = true;
    prefixes.set(prefix.join('/'), entry);
  }
}
for (const { prefix, heavy, eventDriven } of prefixes.values()) {
  queryClient.setQueryDefaults([...prefix], {
    ...(heavy ? { gcTime: HEAVY_GC_MS, retry: 0 } : {}),
    ...(eventDriven ? { staleTime: Infinity } : {}),
  });
}
