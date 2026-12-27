import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getHealth, type HealthResponse } from '@/lib/api';
import { bytes } from '@/lib/format';
import { t } from '@/lib/i18n';
import { tx } from '@/lib/i18n/react';

type Notice = Pick<HealthResponse, 'wal_recovery' | 'storage_upgrade_skipped'>;

/**
 * Startup notices about the database file:
 * - the backend had to move a corrupt write-ahead log aside (e.g. after a crash or power cut).
 *   The database opened, but changes made since the last checkpoint are gone, so the user
 *   should know to re-import;
 * - the one-time conversion to the new file format did not run (not enough free disk). The
 *   app works as before and tries again on the next start.
 */
export default function DbRecoveryBanner() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let stopped = false;
    // During the conversion /api/health answers before the database is open: ask again after it
    const ask = () => {
      getHealth()
        .then((h) => {
          if (stopped) return;
          if (h.upgrading_storage) setTimeout(ask, 1000);
          else setNotice({ wal_recovery: h.wal_recovery, storage_upgrade_skipped: h.storage_upgrade_skipped });
        })
        .catch(() => {});
    };
    ask();
    return () => { stopped = true; };
  }, []);

  const recovery = notice?.wal_recovery;
  const skipped = notice?.storage_upgrade_skipped;
  if ((!recovery && skipped?.reason !== 'disk') || dismissed) return null;

  return (
    <div className="flex items-start gap-3 border-b border-border bg-surface px-4 py-2 text-xs">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-muted-foreground">
        {recovery && (
          <p>
            <span className="font-medium text-foreground">{t('The database was recovered after an unclean shutdown.')}</span>{' '}
            {tx('Your most recent changes (for example, the last import) may be missing. Re-import those files to restore them. The unrecoverable log was kept at {path}.', {
              path: <span className="break-all font-mono">{recovery.quarantined_wal}</span>,
            })}
          </p>
        )}
        {skipped?.reason === 'disk' && (
          <p>
            <span className="font-medium text-foreground">{t('The database file could not be upgraded to the new format.')}</span>{' '}
            {t('It needs {needed} of free disk space and {free} is available. Everything works as before; free some space and the upgrade runs on the next start.', { needed: bytes(skipped.needed_bytes), free: bytes(skipped.free_bytes) })}
          </p>
        )}
      </div>
      <Button variant="ghost" size="icon" className="size-6 shrink-0" onClick={() => setDismissed(true)} aria-label={t('Dismiss')}>
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
