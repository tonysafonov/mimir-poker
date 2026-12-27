import { t } from '@/lib/i18n';
/**
 * The reader's list: every hand of the scope in one virtual list that loads the next rows as it
 * scrolls (no pages to pick), with "Back to top" once scrolled. A click selects a hand (the reader
 * beside it shows it), right-click opens the row menu. The selected row stays in view.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Skeleton } from '@/components/ui/skeleton';
import type { HandSummary } from '@/lib/api';
import { isQuietRow, READER_PREFETCH_ROWS, rowKey } from '@/lib/hands/reader';
import { readDensityPx } from '@/lib/density';
import { cn } from '@/lib/utils';
import HandRow from './HandRow';

export default function HandReaderList({ rows, selectedKey, onSelect, tournament, wrapLines = false, loading, hasMore, loadingMore, onMore, renderMenu, onMenuCloseAutoFocus, className }: {
  rows: readonly HandSummary[];
  /** Each hand's line wraps instead of being cut (rows are measured once drawn). */
  wrapLines?: boolean;
  selectedKey: string | null;
  onSelect: (h: HandSummary) => void;
  tournament: boolean;
  /** The first rows are loading (or a new scope replaces the list). */
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  renderMenu: (h: HandSummary) => ReactNode;
  /** Radix focus-restore hook of the row menu: preventDefault() it when an item opened a panel or dialog. */
  onMenuCloseAutoFocus?: (e: Event) => void;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Estimates only: rows are measured once drawn (a quiet row is one line, a played hand two)
  const rowH = readDensityPx('--row-hand');
  // TanStack Virtual can't be memoized by the React Compiler; it skips this component (as DataGrid)
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i] && isQuietRow(rows[i]) ? rowH : Math.round(rowH * 1.6)),
    overscan: 12,
    getItemKey: (i) => (rows[i] ? rowKey(rows[i]) : i),
  });
  const items = virtualizer.getVirtualItems();

  // The next rows before the end is reached
  const lastIndex = items.length > 0 ? items[items.length - 1].index : -1;
  useEffect(() => {
    if (hasMore && !loadingMore && lastIndex >= rows.length - READER_PREFETCH_ROWS) onMore();
  }, [hasMore, loadingMore, lastIndex, rows.length, onMore]);

  // The selected row stays in view (keys, the picker, a new scope)
  const selectedIndex = selectedKey ? rows.findIndex((h) => rowKey(h) === selectedKey) : -1;
  useEffect(() => {
    if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, { align: 'auto' });
  }, [selectedIndex, virtualizer]);

  const [scrolled, setScrolled] = useState(false);

  if (loading && rows.length === 0) {
    return (
      <div className={cn('flex flex-col gap-1 p-2', className)} aria-busy aria-label={t('Loading hands')}>
        {Array.from({ length: 14 }, (_, i) => <Skeleton key={i} className="h-11" />)}
      </div>
    );
  }

  return (
    <div className={cn('relative min-h-0', className)}>
      <div
        ref={scrollRef}
        role="list"
        aria-label={t('Hands')}
        aria-busy={loading || undefined}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 400)}
        className={cn('h-full overflow-y-auto', loading && 'opacity-60')}
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {items.map((v) => {
            const h = rows[v.index];
            const key = rowKey(h);
            return (
              <div
                key={v.key}
                role="listitem"
                data-index={v.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full border-b border-border-subtle"
                style={{ transform: `translateY(${v.start}px)` }}
              >
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                    <div><HandRow hand={h} selected={key === selectedKey} tournament={tournament} wrapLine={wrapLines} onSelect={onSelect} /></div>
                  </ContextMenuTrigger>
                  <ContextMenuContent onCloseAutoFocus={onMenuCloseAutoFocus}>{renderMenu(h)}</ContextMenuContent>
                </ContextMenu>
              </div>
            );
          })}
        </div>
        {loadingMore && <div className="p-2"><Skeleton className="h-11" aria-label={t('Loading more hands')} /></div>}
      </div>
      {scrolled && (
        <Button
          variant="outline"
          size="sm"
          className="absolute right-3 bottom-3 shadow-sm"
          onClick={() => virtualizer.scrollToOffset(0)}
        >
          <ArrowUp aria-hidden />
          {t('Back to top')}
        </Button>
      )}
    </div>
  );
}
