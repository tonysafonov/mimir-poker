/**
 * Home for someone other than the active hero (docs/specs/MODERN-UI.md "Home", profile): another
 * player, an alias, a multi-select from the rail. A profile, not a career: no card, level or
 * badges (those are earned on one's own account), and the sample comes first, so a win rate over
 * 533 hands is never read like one over 200,000. Then the six stats, the results curve, the record
 * hands, and the links to the screens that read further. Same endpoints and numbers as the hero's
 * Home (`playerCard` reads the stats; `CareerPanel` the results).
 */
import type { MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import CareerPanel from '@/components/home/CareerPanel';
import RecordHands from '@/components/home/RecordHands';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { playerCard } from '@/lib/home/card';
import { TOO_FEW_HINT, WIN_RATE_MIN_HANDS, sampleLine, winRateReading } from '@/lib/home/sample';
import { tournamentCurves } from '@/lib/home/tournament-curve';
import type { CareerResponse } from '@/lib/home/types';
import type { SessionType } from '@/lib/players/types';
import { spotQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { roiReadingWords } from '@/lib/tournaments/focus';
import { grouped } from '@/lib/format';
import { st, t } from '@/lib/i18n';

const LINKS: readonly { to: string; label: string }[] = [
  { to: '/explore/stats', label: t('Open in Stats') },
  { to: '/explore/hands', label: t('Hands') },
  { to: '/explore/results', label: t('Results') },
];

export default function ProfileHome({ data, type, query, hideMoney, height, onOpen }: {
  data: CareerResponse;
  type: SessionType;
  /** The career query of the type. */
  query: ReportQuery;
  hideMoney: boolean;
  height: number;
  /** Before a link opens its screen: the bar takes Home's session type. */
  /** A link's click (FilterContext useHandOff reads it). */
  onOpen: (click: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const facts = type === 'tournament' ? data.tournament : data.cash;
  const spot = useQuery(spotQuery(query));
  const focus = useQuery({ ...tournamentFocusQuery(query), enabled: type === 'tournament' });
  const rows = focus.data?.rows ?? [];
  const curves = tournamentCurves(rows);
  const block = focus.data?.blocks.find((b) => b.currency === curves[0]?.currency);
  const card = playerCard({ career: data, type, spot: spot.data, cashWon: null, curves, tournamentVerdict: false, badges: [], tournaments: rows });
  if (!facts) return null;

  const reading = type === 'tournament'
    ? (block && focus.data ? roiReadingWords(block.totals, focus.data.thresholds).hint : null)
    : winRateReading(facts.hands) === 'enough'
      ? t('{count} hands or more: enough to read a win rate.', { count: grouped(WIN_RATE_MIN_HANDS) })
      : TOO_FEW_HINT;

  return (
    <div className="@container flex min-w-0 flex-col gap-block">
      <Panel aria-label={t('Profile')} className="gap-3">
        <PanelHeader icon={<UserRound />} title={card.name} meta={card.room ?? undefined} />
        <div className="flex flex-col gap-1">
          <p className="text-xl font-semibold text-foreground">
            {sampleLine({ hands: facts.hands, days: facts.days, tournaments: type === 'tournament' ? (focus.data ? rows.length : null) : null, stake: card.stake })}
          </p>
          <div className="text-sm text-muted-foreground">{reading ?? <Skeleton className="h-4 w-64" />}</div>
          <p className="text-sm text-muted-foreground">{card.style ? t('Style: {style}', { style: st(card.style) }) : t('Style: too early to tell')}</p>
        </div>
        <dl className="grid grid-cols-3 gap-x-6 gap-y-2 border-t border-border-subtle pt-3 @xl:grid-cols-6">
          {card.attributes.map((a) => (
            <div key={a.label} className="flex flex-col">
              <dt className="text-label text-muted-foreground">{st(a.label)}</dt>
              <dd className="text-xl leading-tight font-semibold text-foreground">{spot.data ? a.value : <Skeleton className="h-6 w-10" />}</dd>
            </div>
          ))}
        </dl>
        <nav aria-label={t('Read further')} className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border-subtle pt-3">
          {LINKS.map((l) => (
            <Link key={l.to} to={l.to} onClick={onOpen} className="flex items-center gap-1 text-sm text-highlight outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {l.label} <ArrowRight className="size-4" aria-hidden />
            </Link>
          ))}
        </nav>
      </Panel>

      <CareerPanel type={type} title={t('Results')} query={query} facts={facts} hideMoney={hideMoney} height={height} milestones={false} />

      <div className="grid items-stretch gap-block @3xl:grid-cols-2">
        <RecordHands records={data.records.filter((r) => r.session_type === type)} hideMoney={hideMoney} />
      </div>
    </div>
  );
}
