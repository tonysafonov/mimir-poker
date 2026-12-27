/**
 * The Ranges tab on the flop, turn or river (docs/specs/MODERN-UI.md "Ranges"): what the spot's
 * hands with known cards held on the street, one row per hand-value category with column headers
 * (Hand, Share, Hands, Profit, bb per hand, a bar), our names with the short ones beside them, thin
 * rows faded, and Weak said with its groups. Picking rows narrows the filter (`hv` step) as before.
 * Data: POST /api/reports/hand-strength (lib/ranges/hand-values.ts for the text).
 */
import { t } from '@/lib/i18n';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toneClass, grouped } from '@/lib/format';
import { toggleStrength } from '@/lib/reports/strength-filter';
import { hvColor } from '@/lib/hv-color';
import { RANGE_CELL_MIN_HANDS } from '@/lib/ranges/decisions';
import { handValueStreet, weakHint, type HandValueRow } from '@/lib/ranges/hand-values';
import { handStrengthQuery } from '@/lib/reports/queries';
import type { ReportQuery, Street } from '@/lib/reports/types';
import { errorWords } from '@/lib/spots/card';
import { streetName } from '@/lib/spots/decisions';
import { cn } from '@/lib/utils';

type PostflopStreet = Exclude<Street, 'preflop'>;

const COLUMNS = 'minmax(17rem, 2fr) 4.5rem 5rem 7rem minmax(8rem, 1fr)';

function toneOf(row: HandValueRow): string {
  return row.tone === 'subtle' ? 'text-subtle-foreground' : toneClass(row.tone);
}

export default function HandValueTable({ street, query, selected, onSelect }: {
  street: PostflopStreet;
  /** The filter without this street's own hand-value step. */
  query: ReportQuery;
  selected: string[];
  onSelect: (cats: string[]) => void;
}) {
  const { data, isPending, error } = useQuery(handStrengthQuery(query));

  if (isPending) {
    return (
      <div className="flex flex-col gap-1" aria-busy>
        {Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-row-dense w-full max-w-3xl" />)}
      </div>
    );
  }
  if (error || !data) {
    const words = errorWords(error);
    return <p role="alert" className="px-1 text-sm text-muted-foreground" title={words.detail ?? undefined}>{words.text}</p>;
  }
  const report = data.streets?.find((s) => s.street === street);
  if (!report || report.known === 0) {
    return (
      <p className="px-1 text-sm text-muted-foreground">
        {t('No hands with known cards reached the {street} in this filter.', { street: streetName(street).toLowerCase() })}
      </p>
    );
  }
  const view = handValueStreet(report);
  const toggle = (key: string) => onSelect(toggleStrength(street, selected, key));

  return (
    <div className="flex max-w-4xl flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-1 text-sm">
        <span className="text-foreground">
          {t('{n} hands on the {street} with known cards', { n: grouped(view.known), street: streetName(street).toLowerCase() })}
          <span className={cn('ml-2 text-xs', view.sample.thin ? 'text-subtle-foreground' : 'text-muted-foreground')} title={view.sample.hint}>{view.sample.label}</span>
        </span>
        {view.weak !== null && (
          <span className="text-foreground">
            {t('Weak')} {view.weak}
          </span>
        )}
        {selected.length > 0 && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onSelect([])}>
            <X aria-hidden />
            {t('Clear the selection ({count})', { count: selected.length })}
          </Button>
        )}
      </div>
      <div role="listbox" aria-multiselectable aria-label={t('Hand values on the {street}', { street: streetName(street).toLowerCase() })} className="flex flex-col">
        <div aria-hidden className="grid h-row-dense items-center gap-4 border-b border-border-subtle px-2 text-label text-muted-foreground" style={{ gridTemplateColumns: COLUMNS }}>
          <span>{t('Hand value')}</span>
          <span className="text-right" title={t('Of the known hands on this street')}>{t('Share')}</span>
          <span className="text-right">{t('Hands')}</span>
          <span className="text-right" title={t('Action Profit: what the decision won against folding at that point, bb per hand')}>{view.showProfit ? t('Profit, bb per hand') : ''}</span>
          <span />
        </div>
        {view.rows.map((r) => {
          const on = selected.includes(r.key);
          const empty = r.hands === 0 && !on;
          return (
            <button
              key={r.key}
              type="button"
              role="option"
              aria-selected={on}
              disabled={empty}
              onClick={() => toggle(r.key)}
              className={cn(
                'grid h-row-dense w-full items-center gap-4 rounded-control px-2 text-left text-cell outline-none',
                empty ? 'cursor-default' : 'cursor-pointer focus-visible:ring-2 focus-visible:ring-primary',
                on ? 'bg-selection' : !empty && 'hover:bg-overlay-hover',
              )}
              style={{ gridTemplateColumns: COLUMNS }}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className={cn('flex min-w-0 items-baseline gap-2', r.thin ? 'text-subtle-foreground' : 'text-foreground')}>
                    <span className="truncate">{r.name}</span>
                    {r.short !== r.name && <span className="shrink-0 text-xs text-muted-foreground">{r.short}</span>}
                    {r.weak && <span className="shrink-0 text-2xs text-subtle-foreground">{t('weak')}</span>}
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">{r.description}</TooltipContent>
              </Tooltip>
              <span className={cn('text-right tabular-nums', r.thin ? 'text-subtle-foreground' : 'text-foreground')}>{r.share}</span>
              <span className={cn('text-right tabular-nums', r.thin ? 'text-subtle-foreground' : 'text-muted-foreground')}>{r.count}</span>
              <span className={cn('text-right tabular-nums', toneOf(r))}>{r.profit ?? ''}</span>
              <span aria-hidden className="flex items-center">
                {r.hands > 0 && <span className={cn('block h-1.5 rounded-cell', r.thin && 'opacity-40')} style={{ width: `${Math.max(r.bar, 1)}%`, background: hvColor(r.key) }} />}
              </span>
            </button>
          );
        })}
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        {weakHint(report.rows)}{' '}
        {t('Faded rows have under {n} hands.', { n: grouped(RANGE_CELL_MIN_HANDS) })}
      </p>
    </div>
  );
}
