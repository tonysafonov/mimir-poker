import { t } from '@/lib/i18n';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { configQueryKey, getConfig, putConfig, resetConfig, type ConfigSection } from '@/lib/config/api';
import { createSaveQueue } from '@/lib/config/saveQueue';
import type { ConfigEnvelope } from '@/lib/config/types';
import { invalidateKeyPrefixes } from '@/lib/query-policy';

/** Query key of the "is a rebuild required?" health probe (RebuildBanner). */
export const rebuildRequiredQueryKey = ['health', 'rebuild-required'] as const;

/**
 * A JSON config section: the stored envelope, optimistic save-on-change and reset. Edits show at once,
 * build on the latest cached value (never a stale render), go to the server one at a time (latest wins)
 * and roll back with a toast when the server refuses. Errors toast.
 *
 * `invalidate`: key prefixes of the queries whose numbers read this section without a data change
 * (e.g. `MONEY_CONFIG_KEY_PREFIXES` in lib/query-policy.ts); invalidated after every confirmed save and
 * reset, since those queries are event-driven (they never go stale by age).
 */
export function useConfigSection<T>(
  section: ConfigSection,
  opts: { invalidateAll?: boolean; invalidate?: readonly (readonly unknown[])[] } = {},
) {
  const qc = useQueryClient();
  const key = configQueryKey(section);
  const query = useQuery({ queryKey: key, queryFn: () => getConfig<T>(section) });
  const invalidateAll = opts.invalidateAll;
  const invalidate = opts.invalidate;

  const after = (env: ConfigEnvelope<T>) => {
    qc.setQueryData(key, env);
    void qc.invalidateQueries({ queryKey: rebuildRequiredQueryKey });
    if (invalidateAll) void qc.invalidateQueries();
    else if (invalidate) void invalidateKeyPrefixes(qc, invalidate);
  };

  // The last value the server confirmed (rollback target)
  const server = useRef<ConfigEnvelope<T> | undefined>(undefined);
  const afterRef = useRef(after);
  useLayoutEffect(() => {
    afterRef.current = after;
  });

  const queue = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- the handlers read the refs when a save settles, not during render
      createSaveQueue<T, ConfigEnvelope<T>>({
        send: (value) => putConfig<T>(section, value),
        onSaved: (env, more) => {
          server.current = env;
          if (more) return;
          afterRef.current(env);
        },
        onFailed: (e) => {
          toast.error(t('Saving failed'), { description: e.message });
          if (server.current) qc.setQueryData(key, server.current);
          void qc.invalidateQueries({ queryKey: key });
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [section, qc],
  );

  /** Apply `fn` to the latest value (cache, including unsaved edits), show it now and save it. */
  const update = (fn: (current: T) => T) => {
    const cur = qc.getQueryData<ConfigEnvelope<T>>(key);
    if (!cur) return;
    if (queue.idle()) server.current = cur;
    const next = fn(cur.value);
    qc.setQueryData<ConfigEnvelope<T>>(key, { ...cur, value: next });
    queue.push(next);
  };

  const reset = useMutation({ mutationFn: () => resetConfig<T>(section), onSuccess: after });

  return {
    env: query.data,
    isError: query.isError,
    error: query.error,
    update,
    save: (value: T) => update(() => value),
    reset: () => reset.mutateAsync(),
  };
}
