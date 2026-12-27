import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import ConfirmDialog from '@/components/databases/ConfirmDialog';
import { rebuildRequiredQueryKey } from '@/components/configuration/useConfigSection';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getHealth } from '@/lib/api';
import { rebuildBannerText, showsRebuildBanner } from '@/lib/rebuild-banner';
import { grouped } from '@/lib/format';
import { openFeedback } from '@/lib/feedback/open';
import { t } from '@/lib/i18n';

/** The "Rebuilding stats is required / failed" bar on Reports, Statistics, Sessions and Configuration. */
export default function RebuildBanner() {
  const { pathname } = useLocation();
  const { phase, startRebuild } = useImport();
  const { totalHands } = useWorkspace();
  const [asking, setAsking] = useState(false);
  const { data } = useQuery({
    queryKey: rebuildRequiredQueryKey,
    queryFn: getHealth,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const required = data?.rebuild_required === true || Boolean(data?.rebuild_error);
  if (!showsRebuildBanner(pathname, required, phase === 'rebuilding' || data?.rebuilding === true)) return null;
  const text = rebuildBannerText(data?.rebuild_reason, data?.rebuild_error);

  return (
    <div role="status" className="flex items-center gap-3 border-b border-primary bg-primary/10 px-4 py-2 text-sm">
      <RefreshCw className="size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <span className="font-medium">{text.title}</span>
        <span className="text-muted-foreground"> · {text.detail}</span>
      </div>
      {data?.rebuild_error && (
        <Button size="sm" variant="ghost" onClick={() => openFeedback('rebuild')}>
          {t('Report')}
        </Button>
      )}
      <Button size="sm" disabled={phase !== 'idle'} onClick={() => setAsking(true)}>{text.action}</Button>
      <ConfirmDialog
        open={asking}
        title={t('Rebuild statistics?')}
        description={t('Recomputes every stat for all {n} stored hands. The app stays usable while it runs; progress shows in the status bar.', { n: grouped(totalHands) })}
        confirmLabel={t('Rebuild')}
        onConfirm={() => {
          setAsking(false);
          startRebuild();
        }}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
