import { BookOpen } from 'lucide-react';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import { SESSION_LINK } from '@/lib/modern/filter';

export function OpenStatsLink({ id, caption }: { id: string; caption?: string }) {
  const navigate = useNavigate();
  if (document.documentElement.matches('[data-demo]:not([data-live-demo])')) return null;
  const label = caption ? t('Open Stats') + ' · ' + caption : t('Open Stats');
  return (
    <button
      type="button"
      className={cn('inline-flex shrink-0 items-center justify-center gap-1 rounded-control px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring', caption && 'h-6 w-6')}
      aria-label={label} title={label}
      onClick={() => navigate({ pathname: '/explore/stats', search: '?' + new URLSearchParams({ openStat: id }) }, { state: SESSION_LINK })}
    >
      <BookOpen className="size-3.5" aria-hidden />
      {!caption && label}
    </button>
  );
}
