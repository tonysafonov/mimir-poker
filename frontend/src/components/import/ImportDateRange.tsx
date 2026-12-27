import { lazy, Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useDayStartHour } from '@/hooks/useDayStart';
import { filterMode, importPresets, isValidFilter, resolveFilter } from '@/lib/import/date-filter';
import type { ImportDateFilter } from '@/lib/import/types';
import { formatMediumDate } from '@/lib/format';
import { t } from '@/lib/i18n';

// The calendar stack (react-day-picker, date-fns) loads only when "Custom range" is picked
const DatePicker = lazy(() => import('@/components/ui/date-picker').then((m) => ({ default: m.DatePicker })));

export interface DateRangeValue {
  filter: ImportDateFilter;
  /** "Custom range" picked with no dates yet: stays selected */
  custom: boolean;
}

export const ALL_TIME: DateRangeValue = { filter: {}, custom: false };

/**
 * "Hands from": which played dates an import keeps (All Time, the presets, a custom range). The
 * dialog opens on All Time every time: a remembered narrower range would quietly skip hands.
 */
export default function ImportDateRange({ value, onChange, disabled }: {
  value: DateRangeValue;
  onChange: (v: DateRangeValue) => void;
  disabled?: boolean;
}) {
  const dayStart = useDayStartHour();
  const { filter, custom } = value;
  const presets = importPresets(new Date(), dayStart);
  const mode = custom ? 'custom' : filterMode(filter);
  const resolved = resolveFilter(filter, new Date(), dayStart);

  const pick = (v: string) => {
    if (v === 'all') onChange(ALL_TIME);
    else if (v === 'custom') onChange({ filter: { from: filter.from, to: filter.to }, custom: true });
    else onChange({ filter: { preset: v }, custom: false });
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Select value={mode} onValueChange={pick} disabled={disabled}>
        <SelectTrigger className="w-full" aria-label={t('Hands from')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All Time')}</SelectItem>
          {presets.map((p) => (
            <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
          ))}
          <SelectItem value="custom">{t('Custom range')}</SelectItem>
        </SelectContent>
      </Select>
      {mode === 'custom' && (
        <div className="flex items-center gap-2">
          <Suspense fallback={<><Skeleton className="h-control flex-1" /><Skeleton className="h-control flex-1" /></>}>
            <DatePicker value={filter.from} onChange={(v) => onChange({ filter: { ...filter, from: v || undefined }, custom: true })} placeholder={t('From')} className="flex-1" />
            <DatePicker value={filter.to} onChange={(v) => onChange({ filter: { ...filter, to: v || undefined }, custom: true })} placeholder={t('To')} className="flex-1" />
          </Suspense>
        </div>
      )}
      {!isValidFilter(filter) && <p role="alert" className="text-xs text-money-neg">{t('The start date is after the end date.')}</p>}
      {mode !== 'all' && mode !== 'custom' && resolved.date_from && (
        <p className="text-xs text-muted-foreground">
          {formatMediumDate(resolved.date_from)}
          {resolved.date_to && resolved.date_to !== resolved.date_from ? ` – ${formatMediumDate(resolved.date_to)}` : ''}
        </p>
      )}
    </div>
  );
}
