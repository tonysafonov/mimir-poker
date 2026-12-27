import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { X } from 'lucide-react';
import HandDrawer, { type HandViewMode } from '@/components/hands/HandDrawer';
import HandHistoryDialog from '@/components/hands/HandHistoryDialog';
import HandRowMenuItems from '@/components/hands/HandRowMenuItems';
import TagPickerPopover from '@/components/marked/TagPickerPopover';
import { Button } from '@/components/ui/button';
import {
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu';
import { HANDS_PAGE_SIZE, cellHandsQueryKey, getCellHands } from '@/lib/api-general';
import type { GeneralFilterParams, HandsFilter, HandsOrder, HandsSort } from '@/lib/api-general';
import type { HandStreet } from '@/lib/general-notation';
import GeneralHandRow from './GeneralHandRow';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const SORTS: { value: string; label: string; sort: HandsSort; order: HandsOrder }[] = [
  { value: 'date-desc', label: t('Newest first'), sort: 'date', order: 'desc' },
  { value: 'date-asc', label: t('Oldest first'), sort: 'date', order: 'asc' },
  { value: 'won-desc', label: t('Won: most'), sort: 'won', order: 'desc' },
  { value: 'won-asc', label: t('Won: least'), sort: 'won', order: 'asc' },
  { value: 'ev-desc', label: t('EV diff: most'), sort: 'ev', order: 'desc' },
  { value: 'ev-asc', label: t('EV diff: least'), sort: 'ev', order: 'asc' },
];

interface GeneralHandListProps {
  cellId: string;
  params: GeneralFilterParams;
  filter: HandsFilter;
  /** Title pill of the hands pane; omitted inside the popup's Hands tab. */
  title?: string;
  onClose?: () => void;
  /**
   * Column headers, sticky over this surface (the Stats screen: the panel is `raised`, the hands in
   * the matrix's place `card`). Absent: no header line, as Hand2Note's list.
   */
  header?: 'card' | 'raised';
}

/** The header cells, one per row cell (GeneralHandRow): tags, value, cards, preflop, 3 per street, replay, stakes, won, EV, date. */
function HeaderRow({ surface }: { surface: 'card' | 'raised' }) {
  const th = cn(
    'sticky top-0 z-(--z-sticky) h-row-header px-[5px] py-0 text-left align-middle text-xs font-normal whitespace-nowrap text-muted-foreground',
    surface === 'raised' ? 'bg-surface-raised' : 'bg-card',
  );
  return (
    <thead>
      <tr className="border-b border-border">
        <th className={th}><span className="sr-only">{t('Tags')}</span></th>
        <th className={cn(th, 'pl-4')}>{t('Hand value')}</th>
        <th className={th}>{t('Cards')}</th>
        <th className={cn(th, 'pr-3')}>{t('Preflop')}</th>
        <th colSpan={3} className={cn(th, 'pl-3')}>{t('Flop')}</th>
        <th colSpan={3} className={cn(th, 'pl-3')}>{t('Turn')}</th>
        <th colSpan={3} className={cn(th, 'pl-3')}>{t('River')}</th>
        <th className={cn(th, 'pl-3')}><span className="sr-only">{t('Quick replay')}</span></th>
        <th className={cn(th, 'pl-3')}>{t('Stakes')}</th>
        <th className={cn(th, 'text-right')}>{t('Won')}</th>
        <th className={cn(th, 'text-right')}>{t('EV diff.')}</th>
        <th className={cn(th, 'pr-4')}>{t('Date')}</th>
      </tr>
    </thead>
  );
}

/**
 * The stat's hands (cases) for one popup selection, newest first, in H2N's
 * list notation. Loads 50 rows, then more as you scroll, through every case (Hand2Note's list
 * has no cap and no header line). Click a row to select it, double-click (or Enter on its
 * cards) to open the hand in the replayer drawer; right-click for the hand menu and the sort
 * order. The title / close line is drawn only when the list has a title or a close button.
 */
/** Row key: hand id + the row's player (an alias lists one row per account per hand, as the
 *  hand lists' own row ids do). */
const rowKey = (r: { hand_id: string; player_id?: number | null }) => `${r.hand_id}:${r.player_id ?? ''}`;

export default function GeneralHandList({ cellId, params, filter, title, onClose, header }: GeneralHandListProps) {
  const [sortValue, setSortValue] = useState('date-desc');
  const { sort, order } = SORTS.find((s) => s.value === sortValue) ?? SORTS[0];
  const [expanded, setExpanded] = useState<ReadonlySet<HandStreet>>(new Set());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const playerId = params.player_id ?? undefined;
  // A tournament target's hands are in chips (the backend's won / ev_diff columns)
  const tournament = params.session_type === 'tournament';
  const [drawerMode, setDrawerMode] = useState<HandViewMode>('visual');
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ key: string; handId: string; playerId?: number; x: number; y: number } | null>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  // Keep focus where the dialog / picker puts it instead of handing it back to the row when the menu closes
  const overlayOpening = useRef(false);
  const openHand = (key: string, mode: HandViewMode = 'visual') => {
    setDrawerMode(mode);
    setSelectedKey(key);
    setOpenKey(key);
  };

  const query = useInfiniteQuery({
    queryKey: cellHandsQueryKey(cellId, params, filter, sort, order),
    queryFn: ({ pageParam, signal }) =>
      getCellHands(cellId, params, {
        ...filter,
        sort,
        order,
        offset: pageParam,
        limit: HANDS_PAGE_SIZE,
      }, signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return last.rows.length > 0 && loaded < last.total ? loaded : undefined;
    },
    ...HEAVY_QUERY,
  });
  const { data, isPending, isError, error, hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  const rows = useMemo(() => data?.pages.flatMap((p) => p.rows) ?? [], [data]);

  // Load the next page when the sentinel under the table scrolls into view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { root: scrollRef.current, rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, rows.length]);

  const openIndex = openKey ? rows.findIndex((r) => rowKey(r) === openKey) : -1;
  const openRow = openIndex >= 0 ? rows[openIndex] : undefined;
  const historyRow = historyKey ? rows.find((r) => rowKey(r) === historyKey) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {(title || onClose) && (
        <div className="flex shrink-0 items-center gap-3 px-4 py-2">
          {title && (
            <span className="inline-flex h-6 items-center rounded-pill bg-muted px-2 text-xs whitespace-nowrap text-foreground">
              {title}
            </span>
          )}
          {onClose && (
            <Button variant="ghost" size="icon" className="ml-auto size-8 text-muted-foreground hover:text-foreground" onClick={onClose} aria-label={t('Close hands')}>
              <X />
            </Button>
          )}
        </div>
      )}

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto"
        onContextMenuCapture={(e) => { lastPointer.current = { x: e.clientX, y: e.clientY }; }}
      >
        {isPending ? (
          <p className="px-4 py-2 text-sm text-muted-foreground">{t('Loading hands…')}</p>
        ) : isError ? (
          <p className="px-4 py-2 text-sm text-muted-foreground">{(error as Error)?.message ?? t('Could not load hands.')}</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-2 text-sm text-muted-foreground">{t('No hands.')}</p>
        ) : (
          <>
            <table className="border-collapse text-sm leading-4.5">
              {header && <HeaderRow surface={header} />}
              <tbody>
                {rows.map((r) => (
                  <GeneralHandRow
                    key={rowKey(r)}
                    row={r}
                    expandedStreets={expanded}
                    onExpandStreet={(s) => setExpanded((prev) => new Set(prev).add(s))}
                    selected={rowKey(r) === (openKey ?? selectedKey)}
                    onSelect={() => setSelectedKey(rowKey(r))}
                    onOpen={() => openHand(rowKey(r))}
                    chips={tournament}
                    playerId={playerId}
                    onMenuCloseAutoFocus={(e) => {
                      if (overlayOpening.current) {
                        overlayOpening.current = false;
                        e.preventDefault();
                      }
                    }}
                    menu={
                      <>
                        <HandRowMenuItems
                          handId={r.hand_id}
                          playerId={r.player_id ?? playerId}
                          marked={r.marked ?? (r.tags?.length ?? 0) > 0}
                          onOpenReplayer={() => openHand(rowKey(r))}
                          onShowDetails={() => openHand(rowKey(r), 'text')}
                          onPickTags={(id) => {
                            overlayOpening.current = true;
                            setPicker({ key: rowKey(r), handId: id, playerId: r.player_id ?? playerId, ...lastPointer.current });
                          }}
                          onShowHistory={() => {
                            overlayOpening.current = true;
                            setHistoryKey(rowKey(r));
                          }}
                        />
                        <ContextMenuSeparator />
                        <ContextMenuSub>
                          <ContextMenuSubTrigger>{t('Sort Hands')}</ContextMenuSubTrigger>
                          <ContextMenuSubContent>
                            <ContextMenuRadioGroup value={sortValue} onValueChange={setSortValue}>
                              {SORTS.map((o) => (
                                <ContextMenuRadioItem key={o.value} value={o.value}>{o.label}</ContextMenuRadioItem>
                              ))}
                            </ContextMenuRadioGroup>
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                      </>
                    }
                  />
                ))}
              </tbody>
            </table>
            <div ref={sentinelRef} className="h-px" />
            {isFetchingNextPage && <p className="px-4 py-2 text-sm text-muted-foreground">{t('Loading more…')}</p>}
          </>
        )}
      </div>

      {openRow && (
        <HandDrawer
          handId={openRow.hand_id}
          playerId={openRow.player_id ?? playerId}
          initialMode={drawerMode}
          onClose={() => setOpenKey(null)}
          onPrev={() => openIndex > 0 && setOpenKey(rowKey(rows[openIndex - 1]))}
          onNext={() => openIndex >= 0 && openIndex < rows.length - 1 && setOpenKey(rowKey(rows[openIndex + 1]))}
        />
      )}
      {historyRow && (
        <HandHistoryDialog
          handId={historyRow.hand_id}
          playerId={historyRow.player_id ?? playerId}
          onClose={() => setHistoryKey(null)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            scrollRef.current?.querySelector<HTMLElement>(`tr[data-hand-id="${CSS.escape(historyRow.hand_id)}"] button`)?.focus();
          }}
        />
      )}
      {picker && (
        <TagPickerPopover
          key={picker.key}
          handId={picker.handId}
          playerId={picker.playerId}
          initialTags={rows.find((r) => rowKey(r) === picker.key)?.tags ?? []}
          point={picker}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
