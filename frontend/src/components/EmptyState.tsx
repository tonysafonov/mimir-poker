import { FolderUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { count } from '@/lib/format';
import { noDataKind } from '@/lib/import-ui';
import mascotUrl from '@/assets/brand/mimir-mascot.webp';
import { t } from '@/lib/i18n';

interface EmptyStateProps {
  variant: 'no-data' | 'no-match';
  onClearFilters?: () => void;
  message?: string;
  /** The screen reads cash hands and has no session type to switch (the Extras). */
  cashOnly?: boolean;
}

export default function EmptyState({ variant, onClearFilters, message, cashOnly = false }: EmptyStateProps) {
  const { openImport } = useImport();
  const { activeWorkspace } = useWorkspace();

  if (variant === 'no-data' && noDataKind(activeWorkspace) === 'tournaments-only') {
    // Only tournament hands: the screen reads cash hands right now. No import button: importing
    // the same files again would change nothing.
    const n = activeWorkspace?.tournament_hand_count ?? 0;
    return (
      <div className="text-center py-gutter">
        <img src={mascotUrl} alt="" aria-hidden width={96} height={72} className="mx-auto mb-3 h-auto w-24" draggable={false} />
        <p className="text-text-muted text-lg">{t('No cash game hands in this database')}</p>
        <p className="text-text-muted text-sm mt-1">
          {n === 1 ? t('{n} tournament hand is stored.', { n: count(n) }) : t('{n} tournament hands are stored.', { n: count(n) })} {cashOnly ? t('This screen reads cash hands only.') : t('Switch to tournaments to see them.')}
        </p>
      </div>
    );
  }

  if (variant === 'no-data') {
    return (
      <div className="text-center py-gutter">
        <img src={mascotUrl} alt="" aria-hidden width={96} height={72} className="mx-auto mb-3 h-auto w-24" draggable={false} />
        <p className="text-text-muted text-lg">{message ?? t('No hands imported yet')}</p>
        <p className="text-text-muted text-sm mt-1">{t('Import hand history files or drag & drop anywhere.')}</p>
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => openImport()}
        >
          <FolderUp className="mr-2 h-4 w-4" />
          {t('Import Hands')}
        </Button>
      </div>
    );
  }

  return (
    <div className="text-center py-gutter">
      <p className="text-text-muted text-lg">{message ?? t('No hands match the selected filters.')}</p>
      <p className="text-text-muted text-sm mt-1">{t('Try adjusting your filters or import more hand histories.')}</p>
      {onClearFilters && (
        <Button variant="link" onClick={onClearFilters} className="mt-2 text-sm">
          {t('Clear filters')}
        </Button>
      )}
    </div>
  );
}
