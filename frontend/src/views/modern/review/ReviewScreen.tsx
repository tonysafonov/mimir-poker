/**
 * Review tab of the modern layout (docs/specs/MODERN-UI.md › Review). Left, the sessions of the
 * scope (player + date, never the session step itself), grouped by day. Arriving with no session
 * picked opens the newest one (`arrivalSession`): an ordinary pick, so it scopes Review only, and its
 * links to Spots and Hands take it along (`sessionOnArrival`). Right, the open session (header,
 * graph with its hands marked, the hands as facts, the differences from the usual game; two columns
 * when wide, lib/review/layout.ts) or, with "All sessions", the whole scope. A hand being read takes
 * the figures' column when wide, else docks beside the session.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import EmptyState from '@/components/EmptyState';
import SessionRibbon from '@/components/review/SessionRibbon';
import { useSessionHands } from '@/components/review/useSessionHands';
import type { HandSummary } from '@/lib/api';
import { useHideMoney } from '@/hooks/useHideMoney';
import { useSessionsLive } from '@/hooks/useSessionsLive';
import { PLAYER_GONE_MESSAGE, isPlayerNotFound } from '@/lib/api-error';
import { matrixChain, pillLabel, scopeStep, setScope as setFilterScope } from '@/lib/modern/filter';
import { matrixParams } from '@/lib/modern/matrix-params';
import { stepLabel } from '@/lib/reports/steps';
import type { Step } from '@/lib/reports/types';
import type { SessionRow } from '@/lib/sessions/types';
import { lookKey, neighbourHand } from '@/lib/review/brief';
import {
  arrivalKey, arrivalSession, ignoredScope, listedRows, neighbour, rowOfStep, sessionNarrowing, sessionStepOf, sessionsListQueryOf,
} from '@/lib/review/scope';
import { sessionsList, useModernFilter } from '../filter/FilterContext';
import ReadPanel from '../hands/ReadPanel';
import { ScopePanel, SessionPanel, type UsualParams } from './ReviewPanels';
import { reviewTwoColumns } from '@/lib/review/layout';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export default function ReviewScreen() {
  const {
    filter, query, cleanPills, setScope, setPlayer, push, refreshSessions: refresh, matrixChain: sessionMatrix, matrixIgnored, sessionType, workspaceId,
  } = useModernFilter();
  // The numeric date format setting is retired: session captions follow the language
  const numericDate = false;

  const { q, lastOnly } = useMemo(() => sessionsListQueryOf(query), [query]);
  const list = useQuery(sessionsList(q));
  // The live flip refreshes this list (staleTime: Infinity): watch the scope it lists
  useSessionsLive(q, true);

  const rows = useMemo(() => listedRows(list.data?.sessions, lastOnly), [list.data, lastOnly]);
  const step = scopeStep(filter, 'session');
  const row = useMemo(() => rowOfStep(rows, step), [rows, step]);

  const pick = useCallback((r: SessionRow) => {
    const s = sessionStepOf(r);
    if (s) setScope('session', s);
  }, [setScope]);

  // Arrival: with no session picked, open the newest once the list is in. Armed on mount and again
  // when the player or the session type changes; "All sessions" (or × on the session) stays put.
  const key = arrivalKey(query);
  const [armedFor, setArmedFor] = useState<string | null>(key);
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setArmedFor(key);
  }
  const armed = armedFor === key;
  const newest = armed && list.isSuccess ? arrivalSession(rows, step) : null;
  // Disarmed once the list is in and there is nothing (left) to open: none listed, the list
  // failed, or a session is picked (the arrival's own pick included)
  if (armed && !list.isPending && newest === null) setArmedFor(null);
  useEffect(() => {
    if (newest) pick(newest);
  }, [newest, pick]);
  const opening = armed && !step && !list.isError && (list.isPending || arrivalSession(rows, step) !== null);

  const hands = useSessionHands(query, step !== undefined);
  const [hideMoney, toggleMoney] = useHideMoney();
  // The hand open beside the panel; another session closes it
  const [reading, setReading] = useState<HandSummary | null>(null);
  const sessionStart = step?.start ?? null;
  const [seenSession, setSeenSession] = useState(sessionStart);
  if (seenSession !== sessionStart) {
    setSeenSession(sessionStart);
    setReading(null);
  }

  const showAll = useCallback(() => {
    setArmedFor(null);
    setScope('session', null);
  }, [setScope]);
  const narrow = useCallback((s: Step) => push(s), [push]);
  const showAllDates = useCallback(() => setScope('date', null), [setScope]);
  // Against the usual game: the session's General grid and the Stats tab's own (the filter without the session)
  const stats = useMemo<UsualParams>(() => ({
    session: matrixParams(workspaceId, query, sessionMatrix),
    usual: matrixParams(workspaceId, query, matrixChain(setFilterScope(filter, 'session', null), new Date(), sessionType)),
    ignored: matrixIgnored.map(pillLabel),
  }), [workspaceId, query, sessionMatrix, filter, sessionType, matrixIgnored]);
  // Two columns from REVIEW_TWO_COLUMNS_MIN_PX of content width (the screen right of the list)
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [contentWidth, setContentWidth] = useState(0);
  useEffect(() => {
    if (!content) return;
    const ro = new ResizeObserver(([entry]) => setContentWidth(entry.contentRect.width));
    ro.observe(content);
    return () => ro.disconnect();
  }, [content]);
  const wide = step !== undefined && reviewTwoColumns(contentWidth);
  const clean = cleanPills.length > 0;
  const narrowing = useMemo(() => sessionNarrowing(query.chain, clean), [query.chain, clean]);

  // A reported player that is gone from this database
  const playerGone = filter.player !== null && isPlayerNotFound(list.error);
  // No hero and no hands: nothing to review yet
  if (list.data && list.data.player === null && !filter.player) return <EmptyState variant="no-data" />;

  // Every number of the tab needs that player: one message, no per-block errors
  if (playerGone) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        {PLAYER_GONE_MESSAGE}
        <Button variant="outline" size="sm" onClick={() => setPlayer(null)}>{t('Back to the hero')}</Button>
      </div>
    );
  }

  const date = scopeStep(filter, 'date');
  const listError = list.isError ? (
    <span className="text-sm text-muted-foreground">{t("Couldn't load sessions. {error}", { error: list.error.message })}</span>
  ) : null;
  const listEmpty = date ? (
    <span className="flex flex-col items-start gap-2">
      {t('No sessions in {period}.', { period: stepLabel(date) })}
      <Button variant="link" size="sm" className="px-0" onClick={showAllDates}>{t('Show all dates')}</Button>
    </span>
  ) : t('No sessions yet');

  const title = date ? t('Sessions · {period}', { period: stepLabel(date) }) : t('All sessions');
  const tournament = query.session_type === 'tournament';

  const readPanel = reading ? (
    <ReadPanel
      hand={reading}
      onClose={() => setReading(null)}
      onPrev={() => setReading(neighbourHand(hands.order, reading, -1))}
      onNext={() => setReading(neighbourHand(hands.order, reading, 1))}
      inColumn={wide}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0 gap-4">
      {/* A hand being read takes the list's room on narrower windows: the session and the hand side by side */}
      <SessionRibbon
        rows={rows}
        loading={list.isPending || (list.isFetching && rows.length === 0)}
        refreshing={list.isFetching && !list.isPending}
        error={listError}
        empty={listEmpty}
        selectedId={row?.id ?? null}
        allOpen={!step && !opening}
        onSelect={pick}
        onAll={showAll}
        onRefresh={refresh}
        numericDate={numericDate}
        ignored={ignoredScope(query.chain, clean)}
        dateLimited={!!date}
        tournament={tournament}
        hideMoney={hideMoney}
        className={reading && !wide ? 'hidden 2xl:flex' : 'flex'}
      />
      <div ref={setContent} className={cn('min-h-0 min-w-0 flex-1', wide ? 'overflow-hidden' : 'overflow-y-auto pr-1 pb-2')}>
        {step ? (
          <SessionPanel
            step={step}
            row={row}
            notListed={list.isSuccess && !list.isFetching && row === null}
            dateLabel={date ? stepLabel(date) : null}
            onAllDates={showAllDates}
            onAll={showAll}
            query={query}
            stats={stats}
            narrowing={narrowing}
            numericDate={numericDate}
            newer={neighbour(rows, row, 'newer')}
            older={neighbour(rows, row, 'older')}
            onPick={pick}
            tournament={tournament}
            hands={hands}
            readingKey={reading ? lookKey(reading) : null}
            onRead={setReading}
            hideMoney={hideMoney}
            onToggleMoney={toggleMoney}
            wide={wide}
            reader={wide ? readPanel : null}
          />
        ) : opening ? (
          <div className="flex flex-col gap-block" aria-busy aria-label={t('Opening the latest session')}>
            <Skeleton className="h-control w-80" />
            <Skeleton className="h-24 rounded-card" />
            <Skeleton className="h-60 rounded-card" />
          </div>
        ) : (
          <ScopePanel title={title} rows={rows} list={list.status} query={query} onNarrow={narrow} tournament={tournament} narrowing={narrowing} hideMoney={hideMoney} />
        )}
      </div>
      {!wide && readPanel}
    </div>
  );
}
