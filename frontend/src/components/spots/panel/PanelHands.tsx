/**
 * The hands of a Spots panel's row (docs/specs/MODERN-UI.md "Spots" › "Panel"): the Hands tab's
 * reader list over the row's chain, newest first, loading more as it scrolls; a click opens the hand
 * in the drawer. Mounted only when the panel's Hands section is open, so nothing is asked before.
 * Reads the same request as the Hands tab's first rows (lib/reports/queries.ts `firstHandPagesQuery`).
 */
import { useCallback, useMemo, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import HandDrawer from '@/components/hands/HandDrawer';
import HandRowMenuItems from '@/components/hands/HandRowMenuItems';
import HandReaderList from '@/components/hands/reader/HandReaderList';
import type { HandSummary } from '@/lib/api';
import { t } from '@/lib/i18n';
import { rowKey } from '@/lib/hands/reader';
import { firstHandPagesQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';

const NO_ROWS: HandSummary[] = [];

export default function PanelHands({ query }: { query: ReportQuery }) {
  const list = useInfiniteQuery({ ...firstHandPagesQuery(query), placeholderData: keepPreviousData });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.hands) ?? NO_ROWS, [list.data]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex === null ? undefined : rows[openIndex];
  const step = (by: number) => setOpenIndex((i) => (i === null || rows.length === 0 ? i : (i + by + rows.length) % rows.length));
  const select = useCallback((h: HandSummary) => setOpenIndex(rows.findIndex((r) => rowKey(r) === rowKey(h))), [rows]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const more = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const renderMenu = useCallback((h: HandSummary) => (
    <HandRowMenuItems
      handId={h.id}
      playerId={h.player_id ?? query.player_id}
      marked={h.marked}
      onOpenReplayer={() => select(h)}
      onShowDetails={() => select(h)}
      onPickTags={() => select(h)}
      onShowHistory={() => select(h)}
    />
  ), [query.player_id, select]);

  if (list.isError) return <p role="alert" className="px-1 text-sm text-muted-foreground">{t("Couldn't load the hands.")}</p>;
  return (
    <>
      <HandReaderList
        className="h-96"
        rows={rows}
        selectedKey={open ? rowKey(open) : null}
        onSelect={select}
        tournament={query.session_type === 'tournament'}
        wrapLines
        loading={list.isPending || list.isPlaceholderData}
        hasMore={!!hasNextPage}
        loadingMore={isFetchingNextPage}
        onMore={more}
        renderMenu={renderMenu}
      />
      {list.data && rows.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('No hands here.')}</p>}
      {open && (
        <HandDrawer
          handId={open.id}
          playerId={open.player_id ?? query.player_id}
          onClose={() => setOpenIndex(null)}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          evBb={open.all_in_ev_bb}
        />
      )}
    </>
  );
}
