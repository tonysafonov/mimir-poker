import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { getElectronAPI, type BackendState } from '@/lib/electron';
import { grouped } from '@/lib/format';
import { t } from '@/lib/i18n';

/** A normal start is under a second: only a slower one gets the notice. */
const SHOW_AFTER_MS = 1500;
/** From here on the notice explains why a start can take long. */
const EXPLAIN_AFTER_MS = 15000;

/**
 * Packaged app: the UI is up before the local backend listens (its API calls wait in Electron's
 * proxy). A slow start shows this bar with the elapsed time; a failed one shows the error (the main
 * process also offers Restart / Quit in a dialog). Renders nothing in the browser and in dev.
 */
export default function BackendStartNotice() {
  const [state, setState] = useState<BackendState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const api = getElectronAPI();
    if (!api?.getBackendState) return;
    const unsubscribe = api.onBackendState?.(setState);
    api.getBackendState().then((s) => setState((prev) => prev ?? s)).catch(() => {});
    return unsubscribe;
  }, []);

  const starting = state?.phase === 'starting';
  useEffect(() => {
    if (!starting) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [starting]);

  if (state?.phase === 'failed') {
    return (
      <div role="alert" className="flex items-start gap-3 border-b border-border bg-card px-4 py-2 text-xs">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1 text-muted-foreground">
          <span className="font-medium text-foreground">{t('The local database server could not start.')}</span>{' '}
          {state.error}
        </div>
      </div>
    );
  }

  if (!state || !starting) return null;
  const elapsed = now - state.startedAt;
  if (elapsed < SHOW_AFTER_MS) return null;

  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-card px-4 py-2 text-xs">
      <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
      <div className="min-w-0 flex-1 text-muted-foreground">
        <span className="font-medium text-foreground">{t('Starting the local database…')}</span>{' '}
        {t('{n} s', { n: grouped(Math.floor(elapsed / 1000)) })}
        {elapsed >= EXPLAIN_AFTER_MS && ` · ${t('A large database, or the first start after an update, can take a few minutes.')}`}
      </div>
    </div>
  );
}
