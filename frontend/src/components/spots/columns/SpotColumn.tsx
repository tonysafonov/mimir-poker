/**
 * One Spots column (docs/specs/MODERN-UI.md "Spots" › "Columns"): the header ("SRP · matchup", the
 * words and the notation legend in its tooltip, the column's controls shown on hover or focus), the
 * captions, then its rows as a `listbox` labelled by the header, sections as `group`s under their
 * heads. The keyboard is the strip's (SpotColumnStrip): the listbox holds the focus and points at
 * the row under the cursor with `aria-activedescendant`.
 *
 * States: loading = header + 5 skeleton rows; error = header + the reason + Try again;
 * refetch (`old`) = the old rows greyed, selection kept. A column past the map (`split`) draws the
 * strip's `body` instead of rows.
 *
 * Section heads stick under the column's caption row while their rows scroll, so a row ("BB vs SB")
 * is always read under its section; they wrap rather than cut. The selected row (or the section the
 * path names) comes back into view whenever the rows or the column's size change. Heads and the
 * total add up the rows' money as drawn (lib/spots/column-row.ts `shownSum`); under 50 hands a
 * head's money is "—", as a row's.
 */
import { memo, useEffect, useId, useMemo, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { grouped, signedGrouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import { errorWords } from '@/lib/spots/card';
import { COMPARE_MONEY_HEADER, MONEY_MIN_HANDS, NO_NUMBER, columnRowView, shownSum, type ItemCompare } from '@/lib/spots/column-row';
import { handsEvTitle } from '@/lib/spots/column-strip';
import { evBb, type ColumnItem, type SpotColumn as SpotColumnModel } from '@/lib/spots/columns';
import { cn } from '@/lib/utils';
import { ColumnRow } from './ColumnRow';

const SKELETON_ROWS = 5;

export interface SpotColumnProps {
  column: SpotColumnModel;
  /** Width in px (lib/spots/column-strip.ts `columnLayout`). */
  width: number;
  /** The row under the cursor; null: the selection, else the first row. */
  cursor: string | null;
  /** The comparison is on: each row's numbers then (null: no such row then). */
  compareOf?: ((item: ColumnItem) => ItemCompare | null) | null;
  /** The header's controls (the Levels gear), shown on hover or focus. */
  controls?: ReactNode;
  /** What a column past the map draws (a split report). */
  body?: ReactNode;
  listRef?: Ref<HTMLDivElement>;
  onSelect: (item: ColumnItem) => void;
  onPot?: (item: ColumnItem) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onFocus?: () => void;
  onRetry?: () => void;
}

/** Columns whose rows split the column's hands: their total is the rows' money as drawn. */
const PARTITIONS = new Set<SpotColumnModel['kind']>(['pots', 'situations', 'matchup', 'move']);

function totalLine(column: SpotColumnModel): string | null {
  if (!column.total) return null;
  const exact = evBb(column.total.hands, column.total.ev_bb100);
  const ev = exact !== null && PARTITIONS.has(column.kind) ? shownSum(column.sections.flatMap((s) => s.items)) : exact;
  return ev === null
    ? t('{hands} hands', { hands: grouped(column.total.hands) })
    : t('{hands} hands · {ev} EV bb', { hands: grouped(column.total.hands), ev: signedGrouped(ev, 0) });
}

function SpotColumnImpl({ column, width, cursor, compareOf, controls, body, listRef, onSelect, onPot, onKeyDown, onFocus, onRetry }: SpotColumnProps) {
  const uid = useId();
  const headId = `${uid}-head`;
  const items = useMemo(() => column.sections.flatMap((s) => s.items), [column.sections]);
  // the root is 180 px: its rows say words and hands; the money sits in the header and the tooltips
  const root = column.kind === 'root';
  const share = !root && items.some((i) => i.share !== null);
  const money = !root && column.money && items.some((i) => i.money);
  const compare = compareOf != null;
  const activeId = (cursor !== null && items.some((i) => i.id === cursor) ? cursor : column.selected) ?? items[0]?.id ?? null;
  const domOf = (id: string) => `${uid}-row-${items.findIndex((i) => i.id === id)}`;
  const template = ['minmax(0,1fr)', 'auto', ...(share ? ['auto'] : []), ...(money ? ['auto'] : []), 'auto'].join(' ');
  const total = totalLine(column);
  const scroller = useRef<HTMLDivElement>(null);

  // The cursor's row, else the selection, else the section the path names, stays in view: when it
  // changes, when the rows come in, and when the column's size changes (the strip's height settles,
  // the window narrows)
  const focusId = column.focus;
  const wanted = (cursor !== null && items.some((i) => i.id === cursor) ? cursor : column.selected) ?? null;
  const wantedDom = wanted !== null ? domOf(wanted) : null;
  useEffect(() => {
    const box = scroller.current;
    if (!box) return undefined;
    const reveal = () => {
      const el = wantedDom !== null ? box.querySelector(`[id="${wantedDom}"]`) : focusId ? box.querySelector(`[data-section="${CSS.escape(focusId)}"]`) : null;
      el?.scrollIntoView?.({ block: 'nearest' });
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(reveal);
    ro.observe(box);
    return () => ro.disconnect();
  }, [wantedDom, focusId, items.length, width]);

  let content: ReactNode;
  if (column.kind === 'split') {
    content = <div className="col-span-full px-2 py-1 text-cell">{body ?? <span className="text-subtle-foreground">{column.what}</span>}</div>;
  } else if (column.status === 'loading') {
    content = (
      <div role="listbox" aria-labelledby={headId} aria-busy className="col-span-full flex flex-col gap-1 px-2 py-1">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => <Skeleton key={i} className="h-row-dense w-full" />)}
      </div>
    );
  } else if (column.status === 'error') {
    const why = errorWords(column.error);
    content = (
      <div role="alert" className="col-span-full flex flex-col items-start gap-2 px-2 py-2 text-cell text-muted-foreground" title={why.detail ?? undefined}>
        <span>{why.text}</span>
        {onRetry && <Button variant="outline" size="xs" onClick={onRetry}>{t('Try again')}</Button>}
      </div>
    );
  } else if (items.length === 0) {
    content = <div className="col-span-full px-2 py-2 text-cell text-subtle-foreground">{t('No hands here.')}</div>;
  } else {
    content = (
      <div
        ref={listRef}
        role="listbox"
        tabIndex={0}
        aria-labelledby={headId}
        aria-activedescendant={activeId !== null ? domOf(activeId) : undefined}
        aria-busy={column.status === 'old' || undefined}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        className={cn('group/list col-span-full grid grid-cols-subgrid content-start outline-none', column.status === 'old' && 'opacity-60')}
      >
        {column.sections.map((section) => {
          const sectionHead = section.head ? `${uid}-${section.id}` : undefined;
          const ev = evBb(section.hands, section.ev_bb100) === null ? null : shownSum(section.items);
          const evText = ev === null || compare ? '' : section.hands < MONEY_MIN_HANDS ? NO_NUMBER : signedGrouped(ev, 0);
          const focused = column.focus === section.id;
          return (
            <div
              key={section.id}
              role="group"
              aria-labelledby={sectionHead}
              data-section={section.id}
              className={cn('col-span-full grid grid-cols-subgrid', section.id.endsWith(':footer') && 'border-t border-border-subtle')}
            >
              {section.head && (
                <div
                  id={sectionHead}
                  title={handsEvTitle(section)}
                  data-focus={focused || undefined}
                  className={cn(
                    // sticky under the caption row (h-5), above the rows; wraps instead of cutting
                    'sticky top-5 z-(--z-sticky) col-span-full grid grid-cols-subgrid items-baseline border-b border-l-2 border-b-border-subtle bg-card pt-2 pr-2 pb-0.5 pl-1.5 text-2xs tracking-wide uppercase',
                    focused ? 'border-primary bg-selection text-foreground' : 'border-transparent text-subtle-foreground',
                  )}
                >
                  <span className="break-words">{section.head}</span>
                  <span className="text-right">{grouped(section.hands)}</span>
                  {share && <span />}
                  {money && <span className="text-right">{evText}</span>}
                  <span />
                </div>
              )}
              {section.items.map((item) => (
                <ColumnRow
                  key={item.id}
                  item={item}
                  view={columnRowView(item, compare ? { then: compareOf(item) } : undefined)}
                  domId={domOf(item.id)}
                  selected={column.selected === item.id}
                  active={activeId === item.id}
                  share={share}
                  money={money}
                  onSelect={onSelect}
                  onPot={onPot}
                />
              ))}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      data-column={column.id}
      style={{ width }}
      className="group/col flex h-full min-h-0 shrink-0 flex-col border-r border-border-subtle bg-card last:border-r-0"
    >
      <div className="flex items-start gap-1 border-b border-border-subtle px-2 pt-1.5 pb-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Tooltip>
            <TooltipTrigger asChild>
              <h3 id={headId} className="truncate text-cell">
                <span className="font-medium text-foreground">{column.place}</span>
                {column.what && <span className="text-muted-foreground"> · {column.what}</span>}
              </h3>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="max-w-xs whitespace-pre-line">{column.hint}</TooltipContent>
          </Tooltip>
          <span className="truncate text-2xs text-subtle-foreground">{total ?? ' '}</span>
        </div>
        {controls && (
          <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/col:opacity-100 group-focus-within/col:opacity-100 has-[[data-state=open]]:opacity-100">
            {controls}
          </div>
        )}
      </div>
      <div
        ref={scroller}
        className="grid min-h-0 flex-1 content-start gap-x-2 overflow-y-auto"
        style={{ gridTemplateColumns: template }}
      >
        {column.kind !== 'split' && column.status !== 'error' && items.length > 0 && (
          <div aria-hidden className="sticky top-0 z-(--z-sticky) col-span-full grid h-5 grid-cols-subgrid items-center bg-card pr-2 pl-2 text-2xs text-subtle-foreground">
            <span />
            <span className="text-right">{t('Hands')}</span>
            {share && <span className="text-right">%</span>}
            {money && <span className="text-right whitespace-nowrap">{compare ? COMPARE_MONEY_HEADER : t('EV bb')}</span>}
            <span />
          </div>
        )}
        {content}
      </div>
    </div>
  );
}

export const SpotColumn = memo(SpotColumnImpl);
