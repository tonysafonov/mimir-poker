/**
 * One row of a Spots column (docs/specs/MODERN-UI.md "Spots" › "Columns"): words first, the line's
 * letters muted after them, Hands, % of the parent, EV bb (or bb/100 now · then with a comparison),
 * then `›` when it opens a column or `●` when the hand ended there. Your moves and answers carry a
 * rate line under the words ("68% · field 64%"). The cells' text and tones come from
 * lib/spots/column-row.ts; the row is an `option` of its column's listbox, laid on the column's
 * grid (subgrid) so the numbers line up across sections. Words wrap to two lines rather than cut.
 * A merged thin row ("4 rows under 20 hands") opens its rows in place (⌄) and the row after them
 * folds them again (⌃); neither is a spot to select.
 */
import { memo } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { Chip } from '@/components/ui/chip';
import { t } from '@/lib/i18n';
import type { CellTone, ColumnRowView } from '@/lib/spots/column-row';
import type { ColumnItem } from '@/lib/spots/columns';
import { lineEndWords, multiwayWords } from '@/lib/spots/lines';
import { cn } from '@/lib/utils';

/** Every class name a literal, so Tailwind sees it. */
export const CELL_TONE: Record<CellTone, string> = {
  pos: 'text-money-pos',
  neg: 'text-money-neg',
  zero: 'text-money-zero',
  muted: 'text-subtle-foreground',
};

export interface ColumnRowProps {
  item: ColumnItem;
  view: ColumnRowView;
  /** The option's DOM id (the listbox's `aria-activedescendant`). */
  domId: string;
  selected: boolean;
  /** Under the column's cursor (outlined while the column has keyboard focus). */
  active: boolean;
  /** The column draws a % cell / a money cell. */
  share: boolean;
  money: boolean;
  onSelect: (item: ColumnItem) => void;
  /** A preflop line that goes on: open its pot. */
  onPot?: (item: ColumnItem) => void;
}

function ColumnRowImpl({ item, view, domId, selected, active, share, money, onSelect, onPot }: ColumnRowProps) {
  const footer = item.kind === 'footer';
  const quiet = footer || item.kind === 'more' || item.kind === 'other';
  const rate = view.compare_rate ?? null;
  const own = view.rate;
  // an answer's rate is its share of the column: say only the field then
  const rateText = own ? (own.text === view.share ? null : own.text) : null;
  const second = rate
    ? { text: rate.text, tone: CELL_TONE[rate.tone], title: rate.title ?? undefined }
    : own && (rateText || own.field)
      ? { text: [rateText, own.field].filter(Boolean).join(' · '), tone: own.thin ? 'text-subtle-foreground' : 'text-muted-foreground', title: own.title }
      : null;
  // a column without money cells (the root) keeps the row's money in its tooltip
  const title = !money && view.money ? `${view.title}\n${t('EV {value} bb', { value: view.money.text })}` : view.title;
  const rowClass = cn(
    'col-span-full grid scroll-mt-14 cursor-default grid-cols-subgrid items-baseline border-l-2 border-transparent py-1 pr-2 pl-1.5 text-cell select-none',
    'hover:bg-overlay-hover group-focus-visible/list:data-[active=true]:bg-overlay-focus',
    'group-focus-visible/list:data-[active=true]:outline group-focus-visible/list:data-[active=true]:outline-1 group-focus-visible/list:data-[active=true]:-outline-offset-1 group-focus-visible/list:data-[active=true]:outline-primary',
  );
  if (item.toggle?.open) {
    return (
      <div id={domId} role="option" aria-selected={false} aria-expanded data-active={active || undefined} onClick={() => onSelect(item)} className={rowClass}>
        <span className="col-span-full flex items-center gap-1 text-2xs text-muted-foreground">
          <ChevronUp aria-hidden className="size-3.5" />
          {item.label}
        </span>
      </div>
    );
  }
  return (
    <div
      id={domId}
      role="option"
      aria-selected={selected}
      aria-expanded={item.toggle ? false : undefined}
      data-active={active || undefined}
      onClick={() => onSelect(item)}
      className={cn(rowClass, selected && 'border-primary bg-selection hover:bg-selection')}
    >
      <span className="flex min-w-0 items-baseline gap-1.5" title={title}>
        <span className={cn('line-clamp-2 break-words', quiet ? 'text-muted-foreground' : 'text-foreground')}>{item.label}</span>
        {item.letters && <span className="shrink-0 text-xs text-subtle-foreground">{item.letters}</span>}
        {item.multiway && (
          <Chip size="sm" tone="neutral" className="h-4 shrink-0 px-1" title={multiwayWords()}>3+</Chip>
        )}
      </span>
      <span className={cn('text-right', quiet ? 'text-muted-foreground' : 'text-foreground')}>{view.hands}</span>
      {share && <span className="text-right text-muted-foreground">{view.share ?? ''}</span>}
      {money && (
        <span className={cn('text-right whitespace-nowrap', view.money ? CELL_TONE[view.money.tone] : '')} title={view.money?.title ?? undefined}>
          {view.money?.text ?? ''}
        </span>
      )}
      <span className="flex w-3.5 items-center justify-end self-center text-subtle-foreground">
        {item.toggle ? (
          <ChevronDown aria-hidden className="size-3.5" />
        ) : item.opens ? (
          <ChevronRight aria-hidden className="size-3.5" />
        ) : item.end ? (
          <span title={lineEndWords(item.end)} aria-label={lineEndWords(item.end)} className="text-2xs">●</span>
        ) : item.pot && onPot ? (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            title={t('Open the matching pot')}
            onClick={(e) => {
              e.stopPropagation();
              onPot(item);
            }}
            className="rounded-cell text-muted-foreground hover:text-highlight"
          >
            <ArrowUpRight className="size-3.5" />
          </button>
        ) : null}
      </span>
      {second && (
        <span className={cn('col-span-full truncate text-2xs', second.tone)} title={second.title}>{second.text}</span>
      )}
    </div>
  );
}

export const ColumnRow = memo(ColumnRowImpl);
