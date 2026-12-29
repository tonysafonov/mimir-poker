import { OpenStatsLink } from '@/components/stats/OpenStatsLink';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { spotQuery } from '@/lib/reports/queries';
import type { ReportQuery, SpotStat, Step } from '@/lib/reports/types';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { formatSpotValue, showsSample, spotTone } from '@/lib/reports/format';
import { groupStats, isSelectedStat } from '@/lib/reports/stat-groups';
import { statHover } from '@/lib/reports/no-tables';
import { timeStatHint } from '@/lib/sessions/time-hints';
import { StatValue } from '@/components/ui/stat-value';
import { Skeleton } from '@/components/ui/skeleton';
import { handCount } from '@/lib/format';
import { st, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface StatsTabProps {
  query: ReportQuery;
  onOpenStat: (step: Step, title: string) => void;
  /**
   * The step of the stat that opened the next page (`statKey`), drawn selected as
   * Hand2Note marks the clicked stat; null / absent = none.
   */
  selectedKey?: string | null;
}

/** Hand2Note underlines the caption of a stat that opens a page. */
const LINK_CAPTION = 'underline underline-offset-2';

/**
 * One stat value (Spots, Review, saved spots): the value by its stat unit, winnings coloured > 0
 * positive, anything else negative. A small sample reads as on the Stats matrix (docs/specs/
 * MODERN-UI.md "Stats", "Small samples"): a hollow dot below 15 where Hand2Note prints the number
 * (the number in its hover), the value in the subtle level below 10.
 */
export function StatNumber({ stat }: { stat: SpotStat }) {
  useStatAppearanceVersion();
  const tone = spotTone(stat.value, stat.winnings);
  return (
    <StatValue
      value={stat.value}
      title={stat.value === null ? undefined : timeStatHint(stat.id)}
      sample={showsSample(stat.format) ? stat.sample : null}
      text={formatSpotValue(stat.value, stat.format, stat.sample, stat.currency)}
      tone={tone ?? 'default'}
      sampleDot
    />
  );
}

const ROW_CLASS = 'flex h-row-dense w-full items-center justify-between gap-3 rounded-control px-2 text-cell';
const CLICKABLE = 'cursor-pointer text-left outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-primary';
const SELECTED = 'bg-selection ring-1 ring-primary ring-inset hover:bg-selection';

/** A stat that opens the next page when it has a filter; the hover shows its full name. */
function Clickable({ stat, onOpenStat, selected, className, children }: {
  stat: SpotStat;
  onOpenStat: (step: Step, title: string) => void;
  selected: boolean;
  className: string;
  children: ReactNode;
}) {
  const title = statHover(stat);
  // Street is part of a report request. The rule itself is shared across streets.
  const [kind, , action] = stat.id.split(':');
  const id = action && (kind === 'next' || kind === 'faced') ? kind + '.' + action : 'reports.' + stat.id;
  const content = !stat.filter ? <div className={className} title={title}>{children}</div> : (
    <button
      type="button"
      title={t('Open {title}', { title })}
      aria-pressed={selected}
      onClick={() => onOpenStat(stat.filter as Step, stat.caption)}
      className={cn(className, CLICKABLE, selected && SELECTED)}
    >
      {children}
    </button>
  );
  return <div className="flex min-w-0 items-center gap-1">
    {content}
    <OpenStatsLink id={id} caption={stat.caption} />
  </div>;
}

/** One headline group: the main stat, then its sub-stats (the large numbers above the grid). */
function HeadlineGroup({ stats, onOpenStat, selectedKey }: {
  stats: SpotStat[];
  onOpenStat: (step: Step, title: string) => void;
  selectedKey?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-1">
      {stats.map((stat, i) => (
        <Clickable key={stat.id} stat={stat} onOpenStat={onOpenStat} selected={isSelectedStat(stat, selectedKey)} className="flex min-w-0 flex-col rounded-control px-2 py-1">
          <span className={cn('truncate text-foreground', i === 0 ? 'text-xl font-semibold' : 'text-sm')}>
            <StatNumber stat={stat} />
          </span>
          <span className={cn('truncate text-label text-muted-foreground', stat.filter && LINK_CAPTION)}>{stat.caption}</span>
        </Clickable>
      ))}
    </div>
  );
}

/**
 * Stats upper tab: the recipe's headline groups, a dashed separator, then the grid as a dense
 * two-column list; stats with a filter (underlined captions) open the next page, the one that
 * opened it is drawn selected.
 */
export default function StatsTab({ query, onOpenStat, selectedKey }: StatsTabProps) {
  const { data, isPending, isError, error } = useQuery(spotQuery(query));

  if (isPending) {
    return (
      <div className="grid grid-cols-1 gap-x-6 gap-y-1 p-3 md:grid-cols-2" aria-busy>
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="h-row-dense w-full" />
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <p role="alert" className="p-4 text-sm text-money-neg">
        {t('Failed to load stats')}{error instanceof Error ? `: ${error.message}` : ''}
      </p>
    );
  }
  // no empty branch for a page without hands: Hand2Note still draws the recipe (Hands 0, the rest '--')
  if (data.stats.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{t('No hands match this page.')}</p>;
  }

  const { headlines, grid } = groupStats(data.stats);
  return (
    <div className="flex flex-col">
      {/* Named spots only: an unnamed page's count is already the Hands row (and page 0's header) */}
      {data.hit_label && (
        <div className="flex items-baseline gap-2 border-b border-border px-3 py-2 text-sm">
          <span className="font-medium text-foreground">{st(data.hit_label)}</span>
          <span className="text-muted-foreground">{handCount(data.hands)}</span>
        </div>
      )}
      {headlines.length > 0 && (
        <div className="flex flex-wrap items-start gap-x-8 gap-y-2 px-2 pt-2">
          {headlines.map((g) => <HeadlineGroup key={g[0].id} stats={g} onOpenStat={onOpenStat} selectedKey={selectedKey} />)}
        </div>
      )}
      {headlines.length > 0 && grid.length > 0 && (
        <div role="separator" className="mx-3 mt-2 border-t border-dashed border-border" />
      )}
      <ul className="grid grid-cols-1 gap-x-6 px-2 py-2 md:grid-cols-2">
        {grid.map((stat) => (
          <li key={stat.id}>
            <Clickable stat={stat} onOpenStat={onOpenStat} selected={isSelectedStat(stat, selectedKey)} className={ROW_CLASS}>
              <span className={cn('truncate text-muted-foreground', stat.filter && LINK_CAPTION)}>{stat.caption}</span>
              <span className="shrink-0 text-foreground">
                <StatNumber stat={stat} />
              </span>
            </Clickable>
          </li>
        ))}
      </ul>
    </div>
  );
}
