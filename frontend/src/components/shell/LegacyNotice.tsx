import { Archive } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { isLegacyRail, railPathFor } from '@/lib/routes';
import { t } from '@/lib/i18n';

/** One line on the Extras screens: they are legacy (own stats engine), the Stats tab is the reference. */
export default function LegacyNotice() {
  const { pathname } = useLocation();
  if (!isLegacyRail(railPathFor(pathname))) return null;
  return (
    <div role="note" className="flex items-center gap-2 border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
      <Archive className="size-3.5 shrink-0" aria-hidden />
      <span>
        <span className="font-medium text-foreground">{t('Legacy screen.')}</span>{' '}
        {t('An early Mimir Poker view with its own stats engine, kept for reference. Its numbers can differ from the Stats tab.')}
      </span>
    </div>
  );
}
