import { t, st } from '@/lib/i18n';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { handsListQuery } from '@/lib/reports/queries';
import { useNavigate } from 'react-router-dom';
import { chainParam } from '@/lib/reports/api';
import type { Step } from '@/lib/reports/types';
import type { HandListParams, HandSummary } from '@/lib/api';
import { useFilterOptions } from '@/hooks/useFilterOptions';
import { cn } from '@/lib/utils';
import { sessionPresets } from '@/lib/reports/steps';
import EmptyState from '@/components/EmptyState';
import HandFilters from '@/components/hands/HandFilters';
import type { FilterState } from '@/components/hands/HandFilters';
import { QUICK_FILTERS_MAP } from '@/components/hands/HandFilters';
import { CardBoxPair, CardBoxRow, CardBox } from '@/components/hands/CardDisplay';
import { RitBadge, CashoutBadge } from '@/components/hands/HandTypeBadge';
import ActionLine from '@/components/hands/ActionLine';
import { listTokens, tokenAmount, tokensText } from '@/lib/hands/action-words';
import TagChip from '@/components/marked/TagChip';
import TagPickerPopover from '@/components/marked/TagPickerPopover';
import { markedListParams } from '@/lib/marked/logic';
import Pagination from '@/components/hands/Pagination';
import HandDrawer, { type HandViewMode } from '@/components/hands/HandDrawer';
import HandPanel from '@/components/hands/HandPanel';
import HandHistoryDialog from '@/components/hands/HandHistoryDialog';
import HandRowMenuItems from '@/components/hands/HandRowMenuItems';
import AddPlayerNoteDialog from '@/components/hands/AddPlayerNoteDialog';
import QuickReplay from '@/components/hands/QuickReplay';
import { downloadHandsExport } from '@/components/hands/handListActions';
import { canDockPanel, isGridKeyTarget, neighbourId, pendingPickOutcome, stepInList } from '@/lib/hands/gestures';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ChevronsLeft, Download } from 'lucide-react';
import { DataGrid, createDataGridColumns, type DataGridHandle, type GridSorting } from '@/components/ui/data-grid';
import { formatDateTime, grouped, handCount, signedBb } from '@/lib/format';
import { evGapBb, handMoney, orderHoleCards, rowPots, stakesShort } from '@/lib/hands/list-format';
import { MAX_STREET_ACTIONS, streetVisible, type Street } from '@/lib/hands/street-cells';
import { HAND_ADDED_HIDDEN, HAND_DEFAULT_HIDDEN } from '@/lib/hands/hand-columns';

/** Hand list date bounds: the shared presets (weeks start on Monday, day start hour honoured) or the custom range. */
function getDateRange(preset: string, dateFrom: string, dateTo: string): { from?: string; to?: string } {
  if (preset === 'custom') return { from: dateFrom || undefined, to: dateTo || undefined };
  const p = preset ? sessionPresets().find((x) => x.id === preset) : undefined;
  return p?.from ? { from: p.from, to: p.to } : {};
}

/** Row key: a hand can be listed once per marked player (Marked Hands lists every player). */
const handId = (h: HandSummary) => (h.player_id ? `${h.id}:${h.player_id}` : h.id);
const NO_HANDS: HandSummary[] = [];
const col = createDataGridColumns<HandSummary>();

/**
 * A street's relevant actions in words (lib/hands/action-words.ts listTokens: no villain folds
 * preflop, nothing after the row player's fold), three at most; "+N" expands that street for every
 * row (as in Hand2Note).
 */
function StreetActions({ items, street, expanded, onExpand }: {
  items: HandSummary['preflop_actions'];
  street: Street;
  expanded: boolean;
  onExpand: () => void;
}) {
  const tokens = listTokens(items, street);
  const shown = expanded || tokens.length <= MAX_STREET_ACTIONS ? tokens : tokens.slice(0, MAX_STREET_ACTIONS);
  const hidden = tokens.length - shown.length;
  return (
    <div className="flex items-baseline gap-1 pb-1 text-cell" title={tokensText(tokens)}>
      {/* min-w-0 truncate: a long run is clipped, never the "+N" button after it */}
      <span className="min-w-0 truncate"><ActionLine tokens={shown} /></span>
      {hidden > 0 && (
        <button
          type="button"
          className="shrink-0 rounded-cell px-1 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(e) => { e.stopPropagation(); onExpand(); }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          +{hidden}
        </button>
      )}
    </div>
  );
}

/**
 * An expanded Actions header keeps its "Actions" label and gains a small collapse icon button
 * ("Collapse Action" tooltip), as in Hand2Note. Where we differ: Hand2Note does this
 * only for the Flop, Turn and River columns (its preflop column keeps the plain header); we add it to
 * preflop too, otherwise an expanded preflop column could never be collapsed again.
 */
function actionsHeader(street: Street, expanded: ReadonlySet<Street>, toggle: (s: Street) => void) {
  return function ActionsHeader() {
    return (
      <span className="inline-flex items-center gap-1">
        {t('Actions')}
        {expanded.has(street) && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Collapse Action')} onClick={() => toggle(street)}>
                  <ChevronsLeft />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('Collapse Action')}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </span>
    );
  };
}

/** Actions column width: Hand2Note's cell is fit-content, so an expanded street gets a wider column here. */
const actionsWidth = (base: number, street: Street, expanded: ReadonlySet<Street>) => (expanded.has(street) ? Math.max(base, 380) : base);

/**
 * Hand list columns in Hand2Note's default order: Tags, Hand Value, the
 * street columns, Quick Replay ("Play"), Stakes, Won, EV Diff., Date. Sortable ones use the API's sort
 * keys as ids (tags, hand_value, preflop = pocket cards, flop / turn / river cards, stakes, won_usd,
 * won_bb, ev_diff, played_at); like Hand2Note, a newly clicked column starts descending. Not
 * sortable, unlike Hand2Note: the street pots and Actions columns (backend/app/api/hands.py explains
 * why), and the replay button. Numbers and actions in Mimir Poker's one form (lib/format,
 * lib/hands/action-words.ts): "-$0.15", zero plain and neutral, EV Diff. only where an all-in moved
 * the result, "NL2", "call · raise 4.5".
 */
function handColumns(openTag: (id: number) => void, expanded: ReadonlySet<Street>, toggle: (s: Street) => void, fixedPlayerId?: number, tournament = false) {
  const unit = tournament ? t('chips') : t('Money');
  const moneyDigits = tournament ? 0 : 2;
  const potCell = (street: Street, has: (h: HandSummary) => boolean, pot: (h: HandSummary) => number) =>
    function PotCell({ row }: { row: { original: HandSummary } }) {
      return streetVisible(row.original, street) && has(row.original) ? tokenAmount(pot(row.original)) : '';
    };
  const potMeta = (street: string) => ({ title: t('{street} pot (bb)', { street }), className: 'px-1 text-sm text-muted-foreground' });
  return col.columns([
    col.accessor('tags', {
      header: t('Tags'),
      size: 72,
      meta: { title: t('Marked hand tags'), sortDescFirst: true },
      cell: (i) => (
        <div className="flex flex-col items-start gap-0.5 py-0.5">
          {i.getValue().map((tag) => (
            <TagChip key={tag.id} tag={tag} onClick={(e) => { e.stopPropagation(); openTag(tag.id); }} />
          ))}
        </div>
      ),
    }),
    // Hand2Note's Hand Value: the row player's hand-value category on the report's hand-value street
    // (the flop unless the filter's spot is on the turn or river; backend api/hands.py), its
    // description on hover, muted like Hand2Note's half-transparent text. Blank without a category.
    col.accessor((h) => h.hand_value?.label ?? '', {
      id: 'hand_value',
      header: t('Hand Value'),
      size: 92,
      meta: { title: t('Hand strength category'), sortDescFirst: true, className: 'text-sm text-muted-foreground' },
      cell: ({ row: { original: h } }) => (h.hand_value
        ? <span className="block truncate" title={st(h.hand_value.description)}>{st(h.hand_value.label)}</span>
        : null),
    }),
    col.accessor((h) => h.card1, {
      id: 'preflop',
      header: t('Preflop'),
      size: 100,
      meta: { title: t('Hole cards'), sortDescFirst: true },
      cell: ({ row: { original: h } }) => (
        <div className="flex flex-col gap-0.5">
          {h.card1 && h.card2 ? (() => { const [c1, c2] = orderHoleCards(h.card1, h.card2); return <CardBoxPair card1={c1} card2={c2} />; })() : null}
          {(h.rit_boards > 1 || h.is_cashout) && (
            <div className="flex items-center gap-0.5">
              {h.rit_boards > 1 && <RitBadge boards={h.rit_boards} />}
              {h.is_cashout && <CashoutBadge />}
            </div>
          )}
        </div>
      ),
    }),
    col.display({
      id: 'preflop_actions',
      header: actionsHeader('preflop', expanded, toggle),
      size: actionsWidth(190, 'preflop', expanded),
      meta: { title: t('Preflop actions') },
      cell: ({ row }) => <StreetActions items={row.original.preflop_actions} street="preflop" expanded={expanded.has('preflop')} onExpand={() => toggle('preflop')} />,
    }),
    col.accessor((h) => h.flop_cards.length, {
      id: 'flop',
      header: t('Flop'),
      size: 100,
      meta: { title: t('Flop cards'), className: 'pl-4', sortDescFirst: true },
      cell: ({ row }) => (streetVisible(row.original, 'flop') ? <CardBoxRow cards={row.original.flop_cards} /> : null),
    }),
    col.display({ id: 'flop_pot', header: t('Pot'), size: 52, meta: potMeta(t('Flop')), cell: potCell('flop', (h) => h.flop_cards.length > 0, (h) => h.flop_pot) }),
    col.display({
      id: 'flop_actions',
      header: actionsHeader('flop', expanded, toggle),
      size: actionsWidth(150, 'flop', expanded),
      meta: { title: t('Flop actions') },
      cell: ({ row }) => (streetVisible(row.original, 'flop') ? <StreetActions items={row.original.flop_actions} street="flop" expanded={expanded.has('flop')} onExpand={() => toggle('flop')} /> : null),
    }),
    col.accessor((h) => h.turn_card, {
      id: 'turn',
      header: t('Turn'),
      size: 44,
      meta: { title: t('Turn card'), className: 'pl-4', sortDescFirst: true },
      cell: ({ row }) => (row.original.turn_card && streetVisible(row.original, 'turn') ? <CardBox card={row.original.turn_card} /> : null),
    }),
    col.display({ id: 'turn_pot', header: t('Pot'), size: 52, meta: potMeta(t('Turn')), cell: potCell('turn', (h) => !!h.turn_card, (h) => h.turn_pot) }),
    col.display({
      id: 'turn_actions',
      header: actionsHeader('turn', expanded, toggle),
      size: actionsWidth(150, 'turn', expanded),
      meta: { title: t('Turn actions') },
      cell: ({ row }) => (streetVisible(row.original, 'turn') ? <StreetActions items={row.original.turn_actions} street="turn" expanded={expanded.has('turn')} onExpand={() => toggle('turn')} /> : null),
    }),
    col.accessor((h) => h.river_card, {
      id: 'river',
      header: t('River'),
      size: 44,
      meta: { title: t('River card'), className: 'pl-4', sortDescFirst: true },
      cell: ({ row }) => (row.original.river_card && streetVisible(row.original, 'river') ? <CardBox card={row.original.river_card} /> : null),
    }),
    col.display({ id: 'river_pot', header: t('Pot'), size: 52, meta: potMeta(t('River')), cell: potCell('river', (h) => !!h.river_card, (h) => h.river_pot) }),
    col.display({
      id: 'river_actions',
      header: actionsHeader('river', expanded, toggle),
      size: actionsWidth(150, 'river', expanded),
      meta: { title: t('River actions') },
      cell: ({ row }) => (streetVisible(row.original, 'river') ? <StreetActions items={row.original.river_actions} street="river" expanded={expanded.has('river')} onExpand={() => toggle('river')} /> : null),
    }),
    col.display({
      id: 'replay',
      header: t('Play'),
      size: 40,
      enableSorting: false,
      meta: { title: t('Quick replay'), align: 'center', className: 'px-1' },
      cell: ({ row: { original: h } }) => <QuickReplay handId={h.id} playerId={h.player_id ?? fixedPlayerId} />,
    }),
    col.accessor('stakes', {
      header: t('Stakes'),
      size: 80,
      meta: { sortDescFirst: true, className: 'pl-4 text-sm text-muted-foreground' },
      cell: (i) => stakesShort(i.getValue()),
    }),
    col.accessor((h) => h.won_bb * h.bb_amount, {
      id: 'won_usd',
      header: t('Won'),
      size: tournament ? 96 : 80,
      meta: { numeric: true, tone: 'money', moneyDigits, className: 'text-sm font-semibold' },
      cell: (i) => handMoney(i.getValue(), tournament, i.row.original.stakes),
    }),
    // Hand2Note's Won in blinds (shown instead of Won when the hand view's "amount won in blinds"
    // is on; we have no hand view settings, so it is a column of the picker, hidden by default).
    // Left-aligned like Hand2Note's (only Won and EV Diff. are right-aligned there).
    col.accessor('won_bb', {
      header: t('Won'),
      size: 72,
      meta: { title: tournament ? t('Won (big blinds)') : t('Won (bb)'), tone: 'money', moneyDigits: 1, sortDescFirst: true, className: 'text-sm font-semibold' },
      cell: (i) => (Math.abs(i.getValue()) < 0.05 ? '0' : signedBb(i.getValue(), 1)),
    }),
    // Only where an all-in moved the result; blank elsewhere (a hand without an all-in has no EV gap)
    col.accessor((h) => { const g = evGapBb(h); return g === null ? null : g * h.bb_amount; }, {
      id: 'ev_diff',
      header: t('EV Diff.'),
      size: 80,
      meta: { numeric: true, tone: 'money', moneyDigits, title: t('Won minus all-in EV ({unit}): a lucky all-in is positive', { unit }), className: 'text-sm' },
      cell: (i) => { const v = i.getValue(); return v === null ? '' : handMoney(v, tournament, i.row.original.stakes); },
    }),
    col.accessor('played_at', {
      header: t('Date'),
      size: 150,
      meta: { sortDescFirst: true, className: 'text-sm text-muted-foreground' },
      cell: (i) => formatDateTime(i.getValue()),
    }),
  ]);
}

const DEFAULT_GRID_MAX_HEIGHT = 'max(18rem, calc(var(--app-h) - 17rem))';

export interface HandExplorerProps {
  /** Params always applied to API call, not user-editable */
  fixedParams?: Partial<HandListParams>;
  /** Pre-populate filter state */
  initialFilters?: Partial<FilterState>;
  /** Default items per page (50 when not set) */
  defaultPerPage?: number;
  /** Optional header above the filters */
  header?: React.ReactNode;
  /** CSS class for root container */
  className?: string;
  /** Message for the empty state when the list is empty and the user has set no filters */
  emptyMessage?: string;
  /** The page's own empty state for that case (replaces EmptyState and emptyMessage) */
  emptyState?: React.ReactNode;
  /** Height cap of the hands grid's scroll area (its header stays put while it scrolls) */
  gridMaxHeight?: number | string;
  /** Column ids hidden until the user stores their own column choice (stored prefs win) */
  defaultHiddenColumns?: readonly string[];
  /** Reports filter chain, applied on top of the user filters; a new chain returns to page 1 */
  chain?: Step[];
  /** Hide the built-in filter bar (the page provides its own filters). */
  hideFilters?: boolean;
  /** Page-owned filter row, shown where the built-in filter bar would be. */
  filterRow?: React.ReactNode;
  /** Render the hand count and list toolbar into this element (the right side of the page's tab
   *  strip) instead of a row of their own above the grid. */
  toolbarTarget?: HTMLElement | null;
  /** A layout's own block in the docked hand panel, for the hand on show. */
  handPanelTop?: (hand: { id: string; playerId?: number }) => React.ReactNode;
}

export default function HandExplorer({
  fixedParams,
  initialFilters,
  defaultPerPage = 50,
  header,
  className,
  emptyMessage,
  emptyState,
  gridMaxHeight = DEFAULT_GRID_MAX_HEIGHT,
  defaultHiddenColumns,
  chain,
  hideFilters = false,
  filterRow,
  toolbarTarget,
  handPanelTop,
}: HandExplorerProps) {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(defaultPerPage);
  const [sort, setSort] = useState<string>('played_at');
  const [order, setOrder] = useState<string>('desc');

  const [filters, setFilters] = useState<FilterState>({
    position: initialFilters?.position ?? [],
    stakes: initialFilters?.stakes ?? [],
    result: initialFilters?.result ?? '',
    marked: initialFilters?.marked ?? '',
    tagIds: initialFilters?.tagIds ?? [],
    date: initialFilters?.date ?? '',
    dateFrom: initialFilters?.dateFrom ?? '',
    dateTo: initialFilters?.dateTo ?? '',
    search: initialFilters?.search ?? '',
    statFlags: initialFilters?.statFlags ?? [],
    quickFilters: initialFilters?.quickFilters ?? [],
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<HandViewMode>('visual');
  const [panelOpen, setPanelOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<{ id: string; playerId?: number; rowKey: string } | null>(null);
  const [noteFor, setNoteFor] = useState<{ id: string; playerId?: number; rowKey: string } | null>(null);
  // The docked hand panel needs room: measure the explorer, fall back to the drawer when narrow
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? null));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const docked = canDockPanel(width);

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setDebouncedSearch(filters.search);
      setPage(1);
    }, 300);
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current); };
  }, [filters.search]);

  // Shared filter options (for distinct stakes)
  const { data: filterOptsData } = useFilterOptions();
  const distinctStakes = filterOptsData?.stakes ?? [];

  // Build query params — merge user filters + fixedParams
  const dateRange = getDateRange(filters.date, filters.dateFrom, filters.dateTo);

  // Expand quick filters into stat_flag values
  const allStatFlags = [...filters.statFlags];
  for (const qfKey of filters.quickFilters) {
    const def = QUICK_FILTERS_MAP[qfKey];
    if (def) {
      for (const flag of def.flags) {
        if (!allStatFlags.includes(flag)) allStatFlags.push(flag);
      }
    }
  }

  const userParams: HandListParams = {
    page,
    per_page: perPage,
    sort,
    order,
    position: filters.position.length > 0 ? filters.position.join(',') : undefined,
    stakes: filters.stakes.length > 0 ? filters.stakes.join(',') : undefined,
    result: filters.result || undefined,
    ...markedListParams({ mode: filters.marked, tagIds: filters.tagIds }),
    date_from: dateRange.from,
    date_to: dateRange.to,
    search: debouncedSearch || undefined,
    stat_flag: allStatFlags.length > 0 ? allStatFlags : undefined,
    // An explicit empty chain is sent as well (backend applies the hand validity rule); no chain = unchanged
    chain,
  };

  // Merge fixedParams — they override user params for the same key
  const handsQueryParams: HandListParams = { ...userParams, ...fixedParams };
  // For position, merge: if fixedParams has position AND user selected positions, use fixed
  // (fixedParams takes precedence since it's applied via spread after userParams)

  // Hands list query
  // Previous page stays on screen (with a progress line) while the next sort/page/filter loads
  const { data, isPending: loading, isPlaceholderData, isError, error } = useQuery({
    ...handsListQuery(handsQueryParams),
    placeholderData: keepPreviousData,
  });

  const sorting = useMemo<GridSorting>(() => [{ id: sort, desc: order === 'desc' }], [sort, order]);
  const handleSortingChange = useCallback((next: GridSorting) => {
    const head = next[0];
    if (!head) return;
    setSort(head.id);
    setOrder(head.desc ? 'desc' : 'asc');
    setPage(1);
  }, []);

  // A new chain is a new result set: back to page 1 (adjusting state during render, keyed on the chain)
  const chainKey = chain ? chainParam(chain) : '';
  const [seenChainKey, setSeenChainKey] = useState(chainKey);
  if (seenChainKey !== chainKey) {
    setSeenChainKey(chainKey);
    setPage(1);
  }

  const handleFilterChange = (f: FilterState) => { setFilters(f); setPage(1); };

  const navigate = useNavigate();
  const fixedPlayerId = fixedParams?.player_id;
  const tournament = fixedParams?.session_type === 'tournament';
  // Streets whose "+N" was clicked (every row of the list shows them in full)
  const [expandedStreets, setExpandedStreets] = useState<ReadonlySet<Street>>(() => new Set());
  const toggleStreet = useCallback((s: Street) => setExpandedStreets((prev) => {
    const next = new Set(prev);
    if (!next.delete(s)) next.add(s);
    return next;
  }), []);
  const hiddenByDefault = useMemo(() => [...HAND_DEFAULT_HIDDEN, ...(defaultHiddenColumns ?? [])], [defaultHiddenColumns]);
  const columns = useMemo(
    () => handColumns((id) => navigate(`/explore/hands?view=marked&tag=${id}`), expandedStreets, toggleStreet, fixedPlayerId, tournament),
    [navigate, expandedStreets, toggleStreet, fixedPlayerId, tournament],
  );
  // Right-click menu + tag picker (anchored where the menu was opened)
  const openDrawer = useCallback((id: string, mode: HandViewMode = 'visual') => {
    setSelectedId(id);
    setDrawerMode(mode);
    setDrawerOpen(true);
  }, []);
  // "Show Hand Details": the docked panel, or the drawer's Text view where there is no room
  const showDetails = useCallback((id: string) => {
    if (docked) {
      setSelectedId(id);
      setPanelOpen(true);
    } else openDrawer(id, 'text');
  }, [docked, openDrawer]);
  // Export Hands…: the whole filtered list (current filters, chain, sort), not just this page
  const exportParams = useRef<HandListParams>({});
  const exportTotal = useRef<number | undefined>(undefined);
  const [exporting, setExporting] = useState(false);
  const exportList = useCallback(async (byDate = false) => {
    setExporting(true);
    try {
      await downloadHandsExport(exportParams.current, exportTotal.current, byDate);
    } finally {
      setExporting(false);
    }
  }, []);
  const [picker, setPicker] = useState<{ handId: string; playerId?: number; x: number; y: number } | null>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  // The row menu's FocusScope would hand focus back to the row on close, and the (non-modal) picker dismisses
  // on focus-outside; while the picker is opening, keep focus where the picker puts it.
  const pickerOpening = useRef(false);
  const renderRowMenu = useCallback(
    (h: HandSummary) => {
      const playerId = h.player_id ?? fixedPlayerId;
      const key = handId(h);
      return (
        <HandRowMenuItems
          handId={h.id}
          playerId={playerId}
          marked={h.marked}
          onOpenReplayer={() => openDrawer(key)}
          onShowDetails={() => showDetails(key)}
          onPickTags={(id) => {
            pickerOpening.current = true;
            setPicker({ handId: id, playerId, ...lastPointer.current });
          }}
          onShowHistory={() => {
            pickerOpening.current = true;
            setHistoryFor({ id: h.id, playerId, rowKey: key });
          }}
          onAddPlayerNote={() => {
            pickerOpening.current = true;
            setNoteFor({ id: h.id, playerId, rowKey: key });
          }}
          onExport={() => void exportList()}
          onExportByDate={() => void exportList(true)}
        />
      );
    },
    [setPicker, fixedPlayerId, openDrawer, showDetails, exportList],
  );
  const handleRowMenuCloseAutoFocus = useCallback((e: Event) => {
    if (pickerOpening.current) {
      pickerOpening.current = false;
      e.preventDefault();
    }
  }, []);
  const selectedRowIds = useMemo(() => (selectedId ? [selectedId] : []), [selectedId]);
  const gridRef = useRef<DataGridHandle>(null);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  // Radix would restore focus to the row that opened the drawer; the user may have paged through other hands since,
  // so take over and focus (revealing it if off-screen) the last viewed hand's row instead
  const lastViewedId = useRef<string | null>(null);
  useEffect(() => { if (selectedId) lastViewedId.current = selectedId; }, [selectedId]);
  const handleCloseAutoFocus = useCallback((e: Event) => {
    e.preventDefault();
    const id = lastViewedId.current;
    if (id) gridRef.current?.focusRow(id);
  }, []);
  const handleSelectionChange = useCallback((ids: string[]) => setSelectedId(ids[0] ?? null), []);
  // Single click: the docked panel; where there is no room it only selects (a drawer opened by the first click of a
  // double click would be dismissed by the second one). Double click / Enter: the replayer drawer.
  const handleRowClick = useCallback((h: HandSummary) => {
    setSelectedId(handId(h));
    if (docked) setPanelOpen(true);
  }, [docked]);
  const handleRowActivate = useCallback((h: HandSummary) => openDrawer(handId(h)), [openDrawer]);

  // A sticky header lets you re-sort / re-filter while scrolled down: start the new result at the top
  const queryKeyJson = JSON.stringify(handsQueryParams);
  useEffect(() => { exportParams.current = handsQueryParams; exportTotal.current = data?.total; });
  useEffect(() => { gridRef.current?.scrollToTop(); }, [queryKeyJson]);

  const hands = data?.hands ?? NO_HANDS;
  const selectedIndex = selectedId ? hands.findIndex((h) => handId(h) === selectedId) : -1;
  const selectedHand = selectedIndex >= 0 ? hands[selectedIndex] : undefined;

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    if (!panelOpen || drawerOpen) return;
    const target = e.target as HTMLElement;
    if (!isGridKeyTarget(target)) return;
    if (e.key === 'Escape') {
      setPanelOpen(false);
      if (selectedId) gridRef.current?.focusRow(selectedId);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // the grid moves its active row; the panel follows the selection
      const onRow = target.tagName === 'TR' ? target.dataset.rowId ?? null : selectedId;
      const next = neighbourId(hands.map(handId), onRow ?? selectedId, e.key === 'ArrowDown' ? 1 : -1);
      if (next) setSelectedId(next);
    }
  };

  // The replayer's prev / next walk the whole sorted list (as Hand2Note's replayer steps through
  // every sorted hand): past the page's end the next page loads and its first (or last) hand is
  // selected once it arrives. Where we differ: Hand2Note's list holds at most 512 hands per sort, ours has no cap.
  // A pick that can no longer happen (the page failed, or another page arrived: a filter or sort
  // change took over) is dropped, so prev / next work again (pendingPickOutcome).
  const [pendingPick, setPendingPick] = useState<{ page: number; pick: 'first' | 'last' } | null>(null);
  if (pendingPick) {
    const outcome = pendingPickOutcome(pendingPick, { page: data?.page, settled: !!data && !isPlaceholderData, failed: isError });
    if (outcome !== 'wait') setPendingPick(null);
    if (outcome === 'pick' && data) {
      const h = pendingPick.pick === 'first' ? data.hands[0] : data.hands[data.hands.length - 1];
      if (h) setSelectedId(handId(h));
    }
  }
  const stepHand = (dir: 1 | -1) => {
    if (!data || pendingPick) return;
    const step = stepInList(selectedIndex, hands.length, data.page, data.total_pages, dir);
    if (!step) return;
    if ('index' in step) setSelectedId(handId(hands[step.index]));
    else {
      setPendingPick(step);
      setPage(step.page);
    }
  };
  const handlePrev = () => stepHand(-1);
  const handleNext = () => stepHand(1);

  const pickerRow = picker ? hands.find((h) => h.id === picker.handId && (picker.playerId === undefined || h.player_id === picker.playerId)) : undefined;

  const hasUserFilters = filters.position.length > 0 || filters.stakes.length > 0 ||
    filters.result !== '' || filters.marked !== '' || filters.tagIds.length > 0 || filters.date !== '' || debouncedSearch !== '' ||
    filters.statFlags.length > 0 || filters.quickFilters.length > 0;
  const hasFixedFilters = !!(fixedParams?.stat_key || fixedParams?.stat_flag?.length || fixedParams?.position || fixedParams?.stakes);
  const hasFilters = hasUserFilters || hasFixedFilters || !!emptyMessage;

  // Compute locked stat flags from fixedParams
  const lockedStatFlags: string[] = [];
  if (fixedParams?.stat_key) lockedStatFlags.push(fixedParams.stat_key);
  if (fixedParams?.stat_flag) {
    for (const f of fixedParams.stat_flag) {
      if (!lockedStatFlags.includes(f)) lockedStatFlags.push(f);
    }
  }

  // Count + export / legend / precision: one row with the header, or the right side of the page's tab strip
  const toolbar = (
      <div className="flex items-center gap-2">
          {data && (
            <span className="text-sm text-muted-foreground">
              {handCount(data.total, grouped)}
            </span>
          )}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('Export hands')}
                  disabled={exporting || !data || data.total === 0}
                  onClick={() => void exportList()}
                >
                  <Download />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('Export Hands… (the whole filtered list, .txt)')}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
      </div>
  );

  return (
    <div ref={rootRef} className={cn('flex w-full flex-col', className)}>
      {/* Header: the page's header on the left, the list toolbar on its right (or in the page's tab strip) */}
      {toolbarTarget ? (
        <>
          {header && <div className="mb-2 flex items-center gap-3">{header}</div>}
          {createPortal(toolbar, toolbarTarget)}
        </>
      ) : (
        <div className="mb-2 flex items-center gap-3">
          {header}
          <div className="ml-auto">{toolbar}</div>
        </div>
      )}

      {filterRow}

      {/* Filters (hidden where the page owns filtering, e.g. a Reports page's chips) */}
      {!hideFilters && <div className="mb-3">
        <HandFilters
          filters={filters}
          onChange={handleFilterChange}
          distinctStakes={distinctStakes}
          lockedStatFlags={lockedStatFlags.length > 0 ? lockedStatFlags : undefined}
        />
      </div>}

      {/* Table */}
      {isError ? (
        <p className="text-money-neg text-sm py-gutter text-center">
          {t('Failed to load hands')}{error instanceof Error ? `: ${error.message}` : ''}
        </p>
      ) : data && data.total === 0 && emptyState && !hasUserFilters ? (
        emptyState
      ) : data && data.total === 0 ? (
        <EmptyState
          variant={hasFilters ? 'no-match' : 'no-data'}
          message={!hasUserFilters ? emptyMessage : undefined}
          onClearFilters={hasUserFilters ? () => handleFilterChange({ position: [], stakes: [], result: '', marked: '', tagIds: [], date: '', dateFrom: '', dateTo: '', search: '', statFlags: [], quickFilters: [] }) : undefined}
        />
      ) : (
        <div className="flex min-h-0 flex-1 items-start" onKeyDown={handleGridKeyDown}>
          <div className="flex min-w-0 flex-1 flex-col">
          <div onContextMenuCapture={(e) => { lastPointer.current = { x: e.clientX, y: e.clientY }; }} className="contents">
          <DataGrid
            handleRef={gridRef}
            ariaLabel={t('Hands')}
            columns={columns}
            data={hands}
            getRowId={handId}
            density="compact"
            rowLines
            rowHeight="hand"
            virtualize
            sorting={sorting}
            onSortingChange={handleSortingChange}
            manualSorting
            selectedRowIds={selectedRowIds}
            onSelectionChange={handleSelectionChange}
            onRowClick={handleRowClick}
            onRowActivate={handleRowActivate}
            renderRowMenu={renderRowMenu}
            onRowMenuCloseAutoFocus={handleRowMenuCloseAutoFocus}
            defaultHiddenColumns={hiddenByDefault}
            addedHiddenColumns={HAND_ADDED_HIDDEN}
            loading={loading || isPlaceholderData}
            persistKey="hands"
            stickyFirstColumn
            maxHeight={gridMaxHeight}
            className="min-h-0 flex-1"
          />
          </div>

          {/* Where we differ: Hand2Note loads 50 rows, then 30 more per scroll step, and keeps at most
              512 hands per sort order on Reports (Sessions lifts the cap). We page through every hand of
              the list: the same rows in the same order, with no cap. */}
          {data && (
            <Pagination
              page={data.page}
              totalPages={data.total_pages}
              perPage={perPage}
              onPageChange={setPage}
              onPerPageChange={(pp) => { setPerPage(pp); setPage(1); }}
            />
          )}
          </div>
          {docked && panelOpen && selectedId && (
            <div className="sticky top-0 flex min-h-0 self-start" style={{ maxHeight: gridMaxHeight }}>
              <HandPanel
                key={selectedId}
                handId={selectedHand?.id ?? selectedId.split(':')[0]}
                playerId={selectedHand?.player_id ?? fixedPlayerId}
                evBb={selectedHand?.all_in_ev_bb}
                onClose={() => {
                  setPanelOpen(false);
                  gridRef.current?.focusRow(selectedId);
                }}
                onReplay={() => openDrawer(selectedId)}
                pots={selectedHand ? rowPots(selectedHand) : undefined}
                top={handPanelTop?.({ id: selectedHand?.id ?? selectedId.split(':')[0], playerId: selectedHand?.player_id ?? fixedPlayerId })}
              />
            </div>
          )}
        </div>
      )}

      {historyFor && (
        <HandHistoryDialog
          handId={historyFor.id}
          playerId={historyFor.playerId}
          onClose={() => setHistoryFor(null)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            gridRef.current?.focusRow(historyFor.rowKey);
          }}
        />
      )}

      {noteFor && (
        <AddPlayerNoteDialog
          handId={noteFor.id}
          playerId={noteFor.playerId}
          onClose={() => setNoteFor(null)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            gridRef.current?.focusRow(noteFor.rowKey);
          }}
        />
      )}

      {picker && (
        <TagPickerPopover
          key={picker.handId}
          handId={picker.handId}
          playerId={picker.playerId}
          initialTags={pickerRow?.tags ?? []}
          marked={pickerRow?.marked}
          point={picker}
          onClose={() => setPicker(null)}
        />
      )}

      {/* Drawer */}
      {selectedId && drawerOpen && (
        <HandDrawer
          handId={selectedHand?.id ?? selectedId.split(':')[0]}
          playerId={selectedHand?.player_id ?? fixedPlayerId}
          onClose={closeDrawer}
          onCloseAutoFocus={handleCloseAutoFocus}
          onPrev={handlePrev}
          onNext={handleNext}
          initialMode={drawerMode}
          evBb={selectedHand?.all_in_ev_bb}
        />
      )}
    </div>
  );
}
