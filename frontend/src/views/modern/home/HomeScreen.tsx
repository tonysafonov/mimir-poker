/**
 * Home of the modern layout (docs/specs/MODERN-UI.md "Home"). One control row over the whole
 * screen (Cash / Tournaments, remembered; the money eye; Share), then one of two views:
 *
 * - the hero's career: a profile column (player card, the highlight: best session or tournament)
 *   beside a content column (the last session and the last 30 days, the career with its total
 *   first and its curve, the record hands, the badge shelf). Everything follows the picked session
 *   type but the card's level and medals and the shelf: those are the whole career's.
 * - a profile (`isProfile`: the rail reports on another player, an alias, a multi-select): the
 *   sample first, the stats, the results, the record hands; no card, level or badges.
 *
 * It reads only the bar's player: a career has no date or spot. Every stat comes from the endpoint
 * the other screens use, so Home and Stats can't disagree.
 */
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Share2 } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import HideMoneyButton from '@/components/HideMoneyButton';
import BadgeCabinet from '@/components/home/BadgeCabinet';
import CareerPanel from '@/components/home/CareerPanel';
import HighlightPanel from '@/components/home/HighlightPanel';
import '@/components/home/home.css';
import PlayerCard from '@/components/home/PlayerCard';
import { LastSessionPanel, RecentPanel } from '@/components/home/RecentPanels';
import RecordHands from '@/components/home/RecordHands';
import ShareCardDialog from '@/components/home/ShareCardDialog';
import { useShortScreen } from '@/components/home/useShortScreen';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useHideMoney } from '@/hooks/useHideMoney';
import { PLAYER_GONE_MESSAGE, isPlayerNotFound } from '@/lib/api-error';
import { careerOptions } from '@/lib/home/api';
import { badgeFacts, readBadges } from '@/lib/home/badges';
import { playerCard, statOf } from '@/lib/home/card';
import { lastSession, reviewChanges } from '@/lib/home/recent';
import { newBadges, readSeen, seenOf, writeSeen } from '@/lib/home/seen';
import { tournamentCurves } from '@/lib/home/tournament-curve';
import { errorDetail, isProfile, readHomeType, shownType, typesOf, writeHomeType } from '@/lib/home/view';
import { targetParams } from '@/lib/players/target';
import type { SessionType } from '@/lib/players/types';
import { spotQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { sessionsListQueryOf } from '@/lib/review/scope';
import { FOCUS_HIDDEN, FOCUS_PATH } from '@/lib/screens';
import type { SessionRow } from '@/lib/sessions/types';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { sessionsList, useFilterNavigate, useHandOff, useModernFilter } from '../filter/FilterContext';
import ProfileHome from './ProfileHome';
import { t } from '@/lib/i18n';

/** The curve's height; lower on a short window (`useShortScreen`). */
const CHART_HEIGHT = 300;
const CHART_HEIGHT_SHORT = 210;
const LOAD_ERROR = t('Could not load the career figures');

/** The row over the whole screen: what every block below follows. */
function Controls({ types, view, onPick, hideMoney, onToggleMoney, onShare }: {
  types: readonly SessionType[];
  view: SessionType;
  onPick: (type: SessionType) => void;
  hideMoney: boolean;
  onToggleMoney: () => void;
  /** Absent on a profile: the card is the player's own. */
  onShare?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
      {types.length > 1 ? (
        <ToggleGroup type="single" value={view} onValueChange={(v) => v && onPick(v as SessionType)} aria-label={t('Session type')}>
          <ToggleGroupItem value="cash">{t('Cash')}</ToggleGroupItem>
          <ToggleGroupItem value="tournament">{t('Tournaments')}</ToggleGroupItem>
        </ToggleGroup>
      ) : types.length === 1 && <span className="px-1 text-sm text-muted-foreground">{view === 'tournament' ? t('Tournaments') : t('Cash')}</span>}
      <div className="ml-auto flex items-center gap-2">
        <HideMoneyButton hidden={hideMoney} onToggle={onToggleMoney} />
        {onShare && <Button variant="outline" size="sm" onClick={onShare}><Share2 aria-hidden /> {t('Share card')}</Button>}
      </div>
    </div>
  );
}

function Message({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
      {children}
      {action}
    </div>
  );
}

export default function HomeScreen() {
  const { activeWorkspaceId: workspace } = useWorkspace();
  const { filter, sessionType: filterType, setSessionType, setScope, setPlayer } = useModernFilter();
  const navigate = useFilterNavigate();
  const player = filter.player;
  const profile = isProfile(player);
  const career = useQuery(careerOptions(workspace, player));
  const data = career.data;

  const [picked, setPicked] = useState<SessionType | null>(readHomeType);
  const pick = (type: SessionType) => { setPicked(type); writeHomeType(type); };
  const view: SessionType = data ? shownType(data, picked) : (picked ?? 'cash');
  const types = data ? typesOf(data) : [];
  const [hideMoney, toggleMoney] = useHideMoney();
  const [sharing, setSharing] = useState(false);
  const height = useShortScreen() ? CHART_HEIGHT_SHORT : CHART_HEIGHT;
  // The 30 days end where this visit started: the request key stays put while the screen is open
  const [now] = useState(() => {
    const demoNow = document.documentElement.dataset.demoNow;
    return demoNow ? new Date(demoNow) : new Date();
  });

  const baseQuery = useMemo<ReportQuery>(() => ({ workspace_id: workspace, chain: [], ...targetParams(player) }), [workspace, player]);
  const query = useMemo<ReportQuery>(() => (view === 'tournament' ? { ...baseQuery, session_type: 'tournament' } : baseQuery), [baseQuery, view]);
  const facts = view === 'tournament' ? data?.tournament : data?.cash;
  const hero = !profile && !!facts;

  const spot = useQuery({ ...spotQuery(query), enabled: hero });
  const tourFocus = useQuery({ ...tournamentFocusQuery(query), enabled: hero && view === 'tournament' });
  const sessions = useQuery({ ...sessionsList(sessionsListQueryOf(query).q), enabled: hero });
  const last = useMemo(() => lastSession(sessions.data?.sessions), [sessions.data]);

  const rows = view === 'tournament' ? tourFocus.data?.rows : undefined;
  const curves = useMemo(() => tournamentCurves(rows ?? []), [rows]);

  // The shelf and the level are the whole career's (time on the game doesn't split by format): the
  // cash EV and the tournament rows are read whichever type is shown (the shown type's requests
  // are the same ones, so they come from the cache)
  const hasCash = hero && !!data?.cash;
  const hasTour = hero && !!data?.tournament;
  const tourQuery = useMemo<ReportQuery>(() => ({ ...baseQuery, session_type: 'tournament' }), [baseQuery]);
  const cashSpot = useQuery({ ...spotQuery(baseQuery), enabled: hasCash });
  const careerFocus = useQuery({ ...tournamentFocusQuery(tourQuery), enabled: hasTour });
  const careerRows = careerFocus.data?.rows;
  const cashEv = statOf(cashSpot.data, 'ev_bb100');
  const badges = useMemo(() => (data && !profile ? readBadges(badgeFacts(data, careerRows ?? [], cashEv)) : []), [data, profile, careerRows, cashEv]);

  // A badge is announced on the visit that first shows it, once the figures behind it are in
  const ready = hero && (!hasCash || cashSpot.isSuccess) && (!hasTour || careerFocus.isSuccess);
  const [seen] = useState(() => readSeen(workspace));
  const fresh = useMemo<ReadonlySet<string>>(() => new Set(ready ? newBadges(seen, badges).map((b) => b.def.id) : []), [ready, seen, badges]);
  useEffect(() => {
    if (ready) writeSeen(workspace, seenOf(badges));
  }, [ready, badges, workspace]);

  // Open Review on the session: the bar takes its session type, then the session (Review keeps it)
  const review = (row: SessionRow) => {
    const change = reviewChanges(filterType, view, row);
    if (!change) return;
    if (change.sessionType) setSessionType(change.sessionType);
    setScope('session', change.step);
    navigate('/review');
  };
  // A profile's links read the same game on the next screen
  const handOff = useHandOff();
  const followType = (click: MouseEvent<HTMLAnchorElement>) => {
    if (filterType === view) return;
    // the link's own navigation takes the step (FilterContext useHandOff)
    handOff(click);
    setSessionType(view);
  };

  if (career.isError) {
    if (player && isPlayerNotFound(career.error)) {
      return <Message action={<Button variant="outline" size="sm" onClick={() => setPlayer(null)}>{t('Back to the hero')}</Button>}>{PLAYER_GONE_MESSAGE}</Message>;
    }
    const detail = errorDetail(career.error.message, LOAD_ERROR);
    return (
      <Message action={<Button variant="outline" size="sm" onClick={() => void career.refetch()}>{t('Try again')}</Button>}>
        <p className="text-foreground">{t("Couldn't load the career figures.")}</p>
        {detail && <p className="text-xs">{detail}</p>}
      </Message>
    );
  }

  if (data && !data.cash && !data.tournament) {
    return profile
      ? <Message action={<Button variant="outline" size="sm" onClick={() => setPlayer(null)}>{t('Back to the hero')}</Button>}>{t('This player has no hands in this database.')}</Message>
      : <EmptyState variant="no-data" />;
  }

  const controls = (
    <Controls
      types={types}
      view={view}
      onPick={pick}
      hideMoney={hideMoney}
      onToggleMoney={toggleMoney}
      onShare={profile ? undefined : () => setSharing(true)}
    />
  );

  if (profile) {
    return (
      <div className="home-stage mx-auto flex w-full max-w-[1600px] flex-col gap-block">
        {controls}
        {data ? <ProfileHome data={data} type={view} query={query} hideMoney={hideMoney} height={height} onOpen={followType} />
          : <><Skeleton className="h-48 w-full rounded-card" /><Skeleton className="w-full rounded-card" style={{ height }} /></>}
      </div>
    );
  }

  const card = data ? playerCard({
    career: data,
    type: view,
    spot: spot.data,
    cashWon: view === 'cash' ? statOf(spot.data, 'won') : null,
    curves,
    tournamentVerdict: tourFocus.data?.blocks.find((b) => b.currency === curves[0]?.currency)?.totals.roi_reading === 'enough',
    badges,
    tournaments: rows,
  }) : null;
  const records = (data?.records ?? []).filter((r) => r.session_type === view);

  return (
    <div className="home-stage mx-auto grid w-full max-w-[1920px] items-start gap-block lg:grid-cols-[300px_minmax(0,1fr)]">
      {controls}
      <aside aria-label={t('Profile')} className="grid gap-block md:grid-cols-[300px_minmax(0,1fr)] lg:grid-cols-1">
        <div className="mx-auto w-full max-w-[300px]">
          {card ? <PlayerCard card={card} /> : <Skeleton className="aspect-[5/7] w-full rounded-card" />}
        </div>
        {facts && <HighlightPanel view={view} facts={facts} rows={rows ?? []} currency={curves[0]?.currency ?? null} hideMoney={hideMoney} />}
      </aside>

      <div className="@container flex min-w-0 flex-col gap-block">
        {/* After a session: how it went, and the last 30 days beside the career */}
        <div className="grid items-stretch gap-block @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <LastSessionPanel row={last} loading={!sessions.data} type={view} query={query} hideMoney={hideMoney} onReview={review} />
          {facts ? <RecentPanel type={view} query={query} careerHands={facts.hands} now={now} /> : <Skeleton className="h-32 w-full rounded-card" />}
        </div>

        {facts ? <CareerPanel type={view} title={t('Career')} query={query} facts={facts} hideMoney={hideMoney} height={height} milestones />
          : <Panel aria-label={t('Career')}><Skeleton className="w-full" style={{ height }} /></Panel>}

        {/* Two record panels side by side once each gets ~375px; one above the other before */}
        <div className="grid items-stretch gap-block @3xl:grid-cols-2">
          <RecordHands records={records} hideMoney={hideMoney} />
        </div>

        {badges.length > 0 ? <BadgeCabinet badges={badges} fresh={fresh} /> : <Skeleton className="h-40 w-full rounded-card" />}
      </div>

      {!FOCUS_HIDDEN && (
        <Link to={FOCUS_PATH} className="flex items-center gap-1 justify-self-end text-sm lg:col-start-2 text-highlight outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {t('See what to work on')} <ArrowRight className="size-4" aria-hidden />
        </Link>
      )}

      {sharing && card && <ShareCardDialog card={card} hideMoney={hideMoney} onClose={() => setSharing(false)} />}
    </div>
  );
}
