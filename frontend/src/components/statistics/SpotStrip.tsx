/**
 * The current spot above the Stats matrix, in the matrix's own type (docs/specs/MODERN-UI.md
 * "Stats"): when the filter has steps the General matrix can't apply, this block counts the whole
 * filter with the Reports stat set (the same request as the Spots tab's Stats), as label / value
 * pairs at the matrix's row height, with the stats' full names. Its first line names the steps the
 * grid leaves out and says how many of the grid's hands reach the spot, so its count and the
 * header's never disagree silently. A stat with a filter narrows the global filter to it.
 */
import { useQuery } from '@tanstack/react-query';
import { StatNumber } from '@/components/reports/tabs/StatsTab';
import { grouped } from '@/lib/format';
import { spotQuery } from '@/lib/reports/queries';
import { groupStats, isSelectedStat } from '@/lib/reports/stat-groups';
import { statHover } from '@/lib/reports/no-tables';
import type { ReportQuery, SpotStat, Step } from '@/lib/reports/types';
import { st, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface SpotStripProps {
  /** The whole filter's request (matrix steps and the ones it leaves out). */
  query: ReportQuery;
  /** Names of the steps the grid leaves out, in filter order. */
  ignored: string[];
  /** The grid's hand count (the header's count on this screen); null while it loads. */
  gridHands: number | null;
  onOpenStat: (step: Step) => void;
  selectedKey?: string | null;
}

/** Pairs per row: a 1280 window with the stat detail open still fits three. */
const PAIRS = 3;

const CELL = 'flex h-row-dense items-center whitespace-nowrap p-1';

function Pair({ stat, selected, onOpenStat }: { stat: SpotStat; selected: boolean; onOpenStat: (step: Step) => void }) {
  const name = statHover(stat);
  const value = <StatNumber stat={stat} />;
  if (!stat.filter) {
    return (
      <>
        <span className={cn(CELL, 'text-muted-foreground')}>{st(name)}</span>
        <span className={cn(CELL, 'text-foreground')}>{value}</span>
      </>
    );
  }
  const step = stat.filter;
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={t('Open {title}', { title: st(name) })}
      onClick={() => onOpenStat(step)}
      className={cn(
        'col-span-2 grid cursor-pointer grid-cols-subgrid rounded-cell text-left outline-none focus-visible:ring-2 focus-visible:ring-primary',
        selected ? 'bg-selection ring-1 ring-primary ring-inset' : 'hover:bg-overlay-hover',
      )}
    >
      <span className={cn(CELL, 'text-muted-foreground')}>{st(name)}</span>
      <span className={cn(CELL, 'text-foreground')}>{value}</span>
    </button>
  );
}

export default function SpotStrip({ query, ignored, gridHands, onOpenStat, selectedKey }: SpotStripProps) {
  const { data, isPending, isError, error } = useQuery(spotQuery(query));
  const filters = ignored.join(' › ');
  const count = data && gridHands !== null
    ? t('{filters}: counted here, not in the grid below. {shown} of the grid\'s {total} hands.', {
      filters, shown: grouped(data.hands), total: grouped(gridHands),
    })
    : t('{filters}: counted here, not in the grid below.', { filters });
  // Headline stats first, then the rest: one list of pairs, no large numbers
  const stats = data ? [...groupStats(data.stats).headlines.flat(), ...groupStats(data.stats).grid] : [];
  const tracks = Array.from({ length: PAIRS }, (_, i) => (i === 0 ? ['auto', 'auto'] : ['24px', 'auto', 'auto'])).flat();

  return (
    <section aria-label={t('Current spot')} className="border-b border-border-subtle px-4 pb-3 text-sm leading-4.5">
      <div className="flex flex-wrap items-baseline gap-x-3 px-1 pb-1">
        <h2 className="text-lg leading-6 text-foreground">{t('Current spot')}</h2>
        <p className="text-xs text-muted-foreground">{count}</p>
      </div>
      {isPending ? (
        <p className="px-1 text-muted-foreground">{t('Loading the current spot…')}</p>
      ) : isError ? (
        <p role="alert" className="px-1 text-muted-foreground">{t('Could not load the current spot.')}{error.message ? ` ${error.message}` : ''}</p>
      ) : stats.length === 0 ? (
        <p className="px-1 text-muted-foreground">{t('No hands match this page.')}</p>
      ) : (
        <div className="grid justify-start" style={{ gridTemplateColumns: tracks.join(' ') }}>
          {stats.map((stat, i) => (
            <div key={stat.id} className="contents">
              {i % PAIRS !== 0 && <span aria-hidden />}
              <Pair stat={stat} selected={isSelectedStat(stat, selectedKey)} onOpenStat={onOpenStat} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
