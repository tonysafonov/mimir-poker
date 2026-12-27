import { t } from '@/lib/i18n';
/**
 * Hands tab of the modern layout (docs/specs/MODERN-UI.md "Hands"): a reader, like a mail client.
 * Every hand of the global filter in a narrow list on the left (narrowed by the chips above it:
 * VPIP, Saw flop, Known cards, Marked with its tags), the selected hand always open on the right
 * (text or table). Below ~1100 px windows the list folds into a picker above the hand. Keys: ↑ / ↓
 * move in the list, M marks, T switches text and table, ← / → step the table.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import AddPlayerNoteDialog from '@/components/hands/AddPlayerNoteDialog';
import { withStepPlayers } from '@/lib/hands/player-note';
import HandHistoryDialog from '@/components/hands/HandHistoryDialog';
import HandListChips from '@/components/hands/HandListChips';
import HandRowMenuItems from '@/components/hands/HandRowMenuItems';
import { downloadHandsExport } from '@/components/hands/handListActions';
import HandPicker from '@/components/hands/reader/HandPicker';
import HandReader, { type ReaderMode } from '@/components/hands/reader/HandReader';
import HandReaderList from '@/components/hands/reader/HandReaderList';
import MarkedEmpty from '@/components/marked/MarkedEmpty';
import MarkedTools, { type MarkedToolsHandle } from '@/components/marked/MarkedTools';
import TagFilterChips from '@/components/marked/TagFilterChips';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { HandListParams, HandSummary } from '@/lib/api';
import { neighbourId } from '@/lib/hands/gestures';
import { parseReaderSort, readerCommand, readerLayout, READER_PAGE_SIZE, READER_SORT_KEY, READER_SORTS, rowKey, sortParams, type ReaderSortId } from '@/lib/hands/reader';
import { readStorage, writeStorage } from '@/lib/local-storage';
import { handPagesQuery } from '@/lib/reports/queries';
import { useHandsScope } from './useHandsScope';

const NO_ROWS: HandSummary[] = [];

export default function HandsScreen() {
  const s = useHandsScope();
  const { activeWorkspace } = useWorkspace();
  const tools = useRef<MarkedToolsHandle>(null);
  const tournament = s.query.session_type === 'tournament';

  const [sort, setSortState] = useState<ReaderSortId>(() => parseReaderSort(readStorage(READER_SORT_KEY)));
  const setSort = (id: ReaderSortId) => { setSortState(id); writeStorage(READER_SORT_KEY, id); };

  const params = useMemo<Omit<HandListParams, 'page'>>(
    () => ({ per_page: READER_PAGE_SIZE, ...sortParams(sort), chain: s.query.chain, ...s.listParams }),
    [sort, s.query.chain, s.listParams],
  );
  const list = useInfiniteQuery({ ...handPagesQuery(params), placeholderData: keepPreviousData });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.hands) ?? NO_ROWS, [list.data]);
  const total = list.data?.pages[0]?.total;
  const keys = useMemo(() => rows.map(rowKey), [rows]);

  // The selected hand: the one picked, else the first row (a new scope opens its first hand)
  const [picked, setPicked] = useState<string | null>(null);
  const selectedKey = picked !== null && keys.includes(picked) ? picked : keys[0] ?? null;
  const selectedIndex = selectedKey ? keys.indexOf(selectedKey) : -1;
  const selected = selectedIndex >= 0 ? rows[selectedIndex] : undefined;
  const playerOf = useCallback((h: HandSummary) => h.player_id ?? s.query.player_id, [s.query.player_id]);

  const [mode, setMode] = useState<ReaderMode>('text');
  const [markOpen, setMarkOpen] = useState(false);

  // ↓ past the loaded rows: load the next ones, then step onto the first of them
  const [pendingNext, setPendingNext] = useState<string | null>(null);
  if (pendingNext !== null && selectedKey === pendingNext && selectedIndex < keys.length - 1) {
    setPendingNext(null);
    setPicked(keys[selectedIndex + 1]);
  }
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const step = useCallback((dir: 1 | -1) => {
    if (!selectedKey) return;
    if (dir === 1 && selectedIndex === keys.length - 1) {
      if (hasNextPage) {
        setPendingNext(selectedKey);
        if (!isFetchingNextPage) void fetchNextPage();
      }
      return;
    }
    setPicked(neighbourId(keys, selectedKey, dir));
  }, [selectedKey, selectedIndex, keys, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const more = useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cmd = readerCommand(e, e.target instanceof Element ? e.target as Element & { isContentEditable?: boolean } : null);
      if (!cmd) return;
      if (cmd === 'next' || cmd === 'prev') {
        e.preventDefault();
        step(cmd === 'next' ? 1 : -1);
      } else if (cmd === 'mark' && selected) {
        e.preventDefault();
        setMarkOpen(true);
      } else if (cmd === 'table') {
        e.preventDefault();
        setMode((m) => (m === 'table' ? 'text' : 'table'));
      } else if (cmd === 'text' && mode === 'table') {
        setMode('text');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step, selected, mode]);

  // The width decides the layout: the list beside the hand, or folded into a picker above it
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? null));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = readerLayout(width);

  // Row menu: Mark… selects the row and opens the reader's Mark button (one place to mark); the
  // menu must not hand focus back to the row then, or the panel / dialog it opened would close.
  const [historyFor, setHistoryFor] = useState<HandSummary | null>(null);
  const [noteFor, setNoteFor] = useState<HandSummary | null>(null);
  const menuOpened = useRef(false);
  const onMenuCloseAutoFocus = useCallback((e: Event) => {
    if (menuOpened.current) {
      menuOpened.current = false;
      e.preventDefault();
    }
  }, []);
  const exportList = useCallback((byDate = false) => void downloadHandsExport({ ...params, per_page: undefined }, total, byDate), [params, total]);
  const renderMenu = useCallback((h: HandSummary) => (
    <HandRowMenuItems
      handId={h.id}
      playerId={playerOf(h)}
      marked={h.marked}
      markShortcut
      onOpenReplayer={() => { setPicked(rowKey(h)); setMode('table'); }}
      onShowDetails={() => { setPicked(rowKey(h)); setMode('text'); }}
      onPickTags={() => { menuOpened.current = true; setPicked(rowKey(h)); setMarkOpen(true); }}
      onShowHistory={() => { menuOpened.current = true; setHistoryFor(h); }}
      onAddPlayerNote={() => { menuOpened.current = true; setNoteFor(h); }}
      onExport={() => exportList()}
      onExportByDate={() => exportList(true)}
    />
  ), [playerOf, exportList]);

  const select = useCallback((h: HandSummary) => setPicked(rowKey(h)), []);
  const listView = (onPicked?: () => void, className?: string) => (
    <HandReaderList
      className={className}
      rows={rows}
      selectedKey={selectedKey}
      onSelect={(h) => { select(h); onPicked?.(); }}
      tournament={tournament}
      loading={list.isPending || list.isPlaceholderData}
      hasMore={!!hasNextPage}
      loadingMore={isFetchingNextPage}
      onMore={more}
      renderMenu={renderMenu}
      onMenuCloseAutoFocus={onMenuCloseAutoFocus}
    />
  );

  const chipsRow = (
    <div className="flex flex-wrap items-center gap-2">
      <HandListChips
        className="min-w-0 flex-1"
        chips={s.chips}
        onChips={s.setChips}
        opponent={s.opponent}
        marked={s.marked}
        onMarked={s.setMarked}
        markedTotal={s.markedTotal}
        listed={total}
        narrowed={s.narrowed}
        markedExtra={
          <>
            <TagFilterChips defs={s.defs} chain={s.query.chain} target={s.target} selected={s.tagIds} onToggle={s.toggleTag} />
            <MarkedTools ref={tools} tagIds={s.tagIds} />
          </>
        }
      />
      <Select value={sort} onValueChange={(v) => setSort(parseReaderSort(v))}>
        <SelectTrigger size="sm" className="w-auto gap-1.5" aria-label={t('Order')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {READER_SORTS.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('Export hands')} disabled={!total} onClick={() => exportList()}>
            <Download />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('Export Hands… (the whole filtered list, .txt)')}</TooltipContent>
      </Tooltip>
    </div>
  );

  let body: React.ReactNode;
  if (list.isError && rows.length === 0) {
    body = (
      <div role="alert" className="flex flex-col items-center gap-3 py-gutter text-sm">
        <p className="text-money-neg">{t('Failed to load hands')}{list.error instanceof Error ? `: ${list.error.message}` : ''}</p>
        <Button variant="outline" size="sm" onClick={() => void list.refetch()}>{t('Retry')}</Button>
      </div>
    );
  } else if (total === 0 && !list.isPlaceholderData) {
    if (s.marked) {
      body = (
        <MarkedEmpty
          hidden={s.hiddenMarks}
          tagsPicked={s.tagIds.length > 0}
          filtered={s.query.chain.length > 0}
          onAllTags={() => s.setTagIds([])}
          onClearFilter={s.clear}
          onImport={() => tools.current?.importFiles()}
        />
      );
    } else if (s.narrowed) {
      body = (
        <div className="flex flex-col items-center gap-3 py-gutter text-center">
          <p className="text-lg text-muted-foreground">{t('No hands match the chips.')}</p>
          <Button variant="outline" size="sm" onClick={() => s.setChips({ vpip: false, flop: false, known: false })}>{t('Turn the chips off')}</Button>
        </div>
      );
    } else if (s.query.chain.length === 0 && (activeWorkspace?.hand_count ?? 0) === 0) {
      body = <EmptyState variant="no-data" />;
    } else {
      body = <EmptyState variant="no-match" message={t('No hands match the filter')} onClearFilters={s.query.chain.length > 0 ? s.clear : undefined} />;
    }
  } else if (layout === 'split') {
    body = (
      <div className="flex min-h-0 flex-1 gap-3">
        <section aria-label={t('Hands')} className="brand-panel flex min-h-0 w-90 shrink-0 flex-col overflow-hidden 2xl:w-100">
          {listView(undefined, 'flex-1')}
        </section>
        <section aria-label={t('Hand')} className="brand-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {selected ? (
            <HandReader
              hand={selected}
              playerId={playerOf(selected)}
              tournament={tournament}
              mode={mode}
              onMode={setMode}
              markOpen={markOpen}
              onMarkOpen={setMarkOpen}
              onShowHistory={() => setHistoryFor(selected)}
              onAddPlayerNote={() => setNoteFor(selected)}
            />
          ) : (
            <div className="p-4" aria-busy />
          )}
        </section>
      </div>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <HandPicker
          index={selectedIndex}
          total={total ?? 0}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          list={(close) => listView(close, 'flex-1')}
        />
        <section aria-label={t('Hand')} className="brand-panel flex min-h-0 flex-1 flex-col overflow-hidden">
          {selected ? (
            <HandReader
              hand={selected}
              playerId={playerOf(selected)}
              tournament={tournament}
              mode={mode}
              onMode={setMode}
              markOpen={markOpen}
              onMarkOpen={setMarkOpen}
              onShowHistory={() => setHistoryFor(selected)}
              onAddPlayerNote={() => setNoteFor(selected)}
            />
          ) : (
            <div className="p-4" aria-busy />
          )}
        </section>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-col gap-2"
    >
      {chipsRow}
      {list.isError && rows.length > 0 && (
        <p role="alert" className="text-xs text-money-neg">{t('Could not load more hands.')}</p>
      )}
      {body}
      {historyFor && <HandHistoryDialog handId={historyFor.id} playerId={playerOf(historyFor)} onClose={() => setHistoryFor(null)} />}
      {noteFor && <AddPlayerNoteDialog handId={noteFor.id} playerId={playerOf(noteFor)} preferIds={withStepPlayers(s.query.chain)} onClose={() => setNoteFor(null)} />}
    </div>
  );
}
