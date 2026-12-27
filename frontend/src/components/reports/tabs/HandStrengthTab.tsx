import { st, t } from '@/lib/i18n';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { handStrengthQuery } from '@/lib/reports/queries';
import { toggleStrength } from '@/lib/reports/strength-filter';
import { weakHint } from '@/lib/ranges/hand-values';
import type { HandStrengthRow, HandStrengthStreet, ReportQuery, Street } from '@/lib/reports/types';
import { hvColor } from '@/lib/hv-color';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  barWidthPct, formatApPerHand, formatFrequency, formatRangeCount, formatWeakShare, handCount, shortenAlways, winningsTone,
} from '@/lib/format';
import { cn } from '@/lib/utils';

type PostflopStreet = Exclude<Street, 'preflop'>;

export interface HandStrengthSelection {
  street: PostflopStreet;
  cats: string[];
}

interface HandStrengthTabProps {
  query: ReportQuery;
  selected: HandStrengthSelection | null;
  /** Called with the new selection; `cats` is empty when the last category is deselected. */
  onSelect: (sel: HandStrengthSelection) => void;
  /** Controlled street (the container has its own street switch): hides the tab's street select. */
  street?: PostflopStreet;
}

const STREET_LABEL: Record<PostflopStreet, string> = { flop: t('Flop'), turn: t('Turn'), river: t('River') };
const AP_TITLE = 'Action Profit, bb/hand';
/** The bar + count cell keeps at least 200px, like the stat popup Range tab (same histogram). */
const RANGE_ROW_PX = 200;
const columns = (ap: boolean) => `minmax(8rem, 12rem) 3rem${ap ? ' 4rem' : ''} minmax(${RANGE_ROW_PX}px, 1fr)`;

/**
 * Hand Strength upper tab: the page's case hands by hand-value category on one
 * street, the same histogram as the stat popup Range tab (name | % | Action Profit, bb/hand when
 * any category has one | bar + count), multi-select (the categories filter the lower reports
 * and later pages), a close button while a selection exists, and a right column with the street
 * select (a dot on the street holding the selection, each street's known hands), Known Hands and
 * Weak. A page without known hands on the street keeps the category list with "--".
 */
export default function HandStrengthTab({
  query, selected, onSelect, street: streetProp,
}: HandStrengthTabProps) {
  const [picked, pick] = useState<PostflopStreet | null>(null);
  const { data, isPending, isError, error } = useQuery(handStrengthQuery(query));
  // The picked street, else the selection's, else the query's relevant one ('flop' before it arrives)
  const street = streetProp ?? picked ?? selected?.street ?? data?.street ?? 'flop';

  if (isPending) {
    return (
      <div className="flex flex-col gap-1 p-3" aria-busy>
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-row-dense w-full max-w-xl" />
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <p role="alert" className="p-3 text-sm text-money-neg">
        {t('Failed to load hand strength')}{error instanceof Error ? `: ${error.message}` : ''}
      </p>
    );
  }

  // `streets` is missing only in an answer recorded before it existed (the landing demo)
  const report = data.streets?.find((s) => s.street === street) ?? data.streets?.[0];
  if (!report) return <p className="p-3 text-sm text-muted-foreground">{t('No hand strength data.')}</p>;
  const selectedCats = selected && selected.street === street ? selected.cats : [];
  const toggle = (key: string) => {
    onSelect({ street, cats: toggleStrength(street, selectedCats, key) });
  };

  return (
    <div className="flex flex-wrap items-start gap-x-10 gap-y-4 p-3">
      <div className="flex min-w-0 items-start gap-1">
        {report.known === 0 ? <EmptyHistogram report={report} /> : (
          <Histogram report={report} selectedCats={selectedCats} onToggle={toggle} />
        )}
        {selectedCats.length > 0 && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => onSelect({ street, cats: [] })}
            aria-label={t('Clear the hand strength filter ({count})', { count: selectedCats.length })}
            title={t('Clear')}
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-block">
        {!streetProp && (
          <Select value={street} onValueChange={(v) => pick(v as PostflopStreet)}>
            <SelectTrigger size="sm" aria-label={t('Street')} className="h-control min-w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.streets.map((s) => (
                <SelectItem key={s.street} value={s.street}>
                  <span className="flex w-full items-center justify-between gap-4">
                    <span className="flex items-center gap-1.5">
                      {selected?.street === s.street && selected.cats.length > 0 ? (
                        <>
                          <span aria-hidden className="size-1.5 rounded-pill bg-primary" />
                          <span className="sr-only">{t('(filtered)')} </span>
                        </>
                      ) : <span aria-hidden className="size-1.5" />}
                      {STREET_LABEL[s.street]}
                    </span>
                    <span className="text-xs text-muted-foreground">{handCount(s.known, shortenAlways)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="flex items-end gap-3">
          <div className="flex flex-col">
            <span className="text-lg text-foreground tabular-nums">{shortenAlways(report.known)}</span>
            <span className="text-xs text-muted-foreground">{t('Known Hands')}</span>
          </div>
          <div aria-hidden className="w-px self-stretch bg-border" />
          <div className="flex flex-col" title={weakHint(report.rows)}>
            <span className="text-sm text-foreground tabular-nums">{formatWeakShare(report.weak, report.known)}</span>
            <span className="text-xs text-muted-foreground">{t('Weak')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Histogram({ report, selectedCats, onToggle }: {
  report: HandStrengthStreet;
  selectedCats: string[];
  onToggle: (key: string) => void;
}) {
  const max = report.rows.reduce((m, r) => Math.max(m, r.hands), 0);
  const cols = columns(report.show_ap);
  return (
    <div role="listbox" aria-multiselectable aria-label={t('Hand strength categories')} className="max-h-150 min-w-0 overflow-y-auto">
      {report.rows.map((r) => {
        const on = selectedCats.includes(r.key);
        // A 0-hand row is dimmed and can't be picked; a selected one stays clickable to deselect it
        const empty = r.hands === 0 && !on;
        return (
          <button
            key={r.key}
            type="button"
            role="option"
            aria-selected={on}
            disabled={empty}
            onClick={() => onToggle(r.key)}
            onKeyDown={(e) => {
              if (e.key === ' ') {
                e.preventDefault();
                onToggle(r.key);
              }
            }}
            className={cn(
              'grid min-h-row-dense w-full items-center gap-4 rounded-control px-2 text-left text-cell outline-none',
              r.hands === 0 ? 'font-extralight opacity-30' : 'font-normal',
              empty ? 'cursor-default' : 'cursor-pointer focus-visible:ring-2 focus-visible:ring-primary',
              on ? 'bg-selection' : !empty && 'hover:bg-overlay-hover',
            )}
            style={{ gridTemplateColumns: cols }}
          >
            <span className="py-0.5 text-foreground" title={st(r.description)}>{st(r.label)}</span>
            <span className="tabular-nums text-foreground">{formatFrequency(r.hands, report.known)}</span>
            {report.show_ap && <ApCell row={r} />}
            <span className="flex items-center gap-2" style={{ minWidth: RANGE_ROW_PX }}>
              {r.hands > 0 && (
                <>
                  <span
                    aria-hidden
                    className="block h-1.5 rounded-cell"
                    style={{ width: `${barWidthPct(r.hands, max)}%`, background: hvColor(r.key) }}
                  />
                  <span className="shrink-0 text-muted-foreground tabular-nums">{formatRangeCount(r.hands)}</span>
                </>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Action Profit, bb/hand of a category: green above zero, red otherwise (Hand2Note's amount colours). */
function ApCell({ row }: { row: HandStrengthRow }) {
  if (!row.hands) return <span />;
  const tone = winningsTone(row.ap_bb / row.hands);
  return (
    <span title={AP_TITLE} className={cn('tabular-nums', tone === 'pos' ? 'text-money-pos' : 'text-money-neg')}>
      {formatApPerHand(row.ap_bb, row.hands)}
    </span>
  );
}

/** No known hands on the street: every category name with "--" and a flat empty bar. */
function EmptyHistogram({ report }: { report: HandStrengthStreet }) {
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t('No known hands')}>
      {report.rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2 text-cell text-muted-foreground" title={st(r.description)}>
          <span className="w-36">{st(r.label)}</span>
          <span className="w-6 text-subtle-foreground">--</span>
          <span aria-hidden className="h-1 w-40 rounded-cell bg-overlay-hover" />
        </div>
      ))}
    </div>
  );
}
