/** The spot in progress: its name, the user's target as typed, and was / now with hands. */
import { t } from '@/lib/i18n';
import { useMemo } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { StatNumber } from '@/components/reports/tabs/StatsTab';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { formatCheckpointDateTime, grouped, handCount } from '@/lib/format';
import { spotQuery } from '@/lib/reports/queries';
import type { SpotResponse, SpotStat } from '@/lib/reports/types';
import { workFigures, workPeriods, workSample, type WorkPeriods } from '@/lib/spots/saved';
import type { SavedSpot } from '@/lib/spots/types';
import { useModernFilter } from '../../filter/FilterContext';

function Hands({ query }: { query: UseQueryResult<SpotResponse> }) {
  if (query.isPending) return <Skeleton className="h-4 w-20" />;
  if (!query.data) return <span className="text-subtle-foreground">--</span>;
  const sample = workSample(query.data);
  return (
    <Tooltip>
      <TooltipTrigger className="flex items-baseline gap-2">
        {handCount(sample.hands, grouped)}
        <span className="text-label text-muted-foreground">{sample.label}</span>
      </TooltipTrigger>
      <TooltipContent>{sample.hint}</TooltipContent>
    </Tooltip>
  );
}

const Figure = ({ stat }: { stat: SpotStat | null }) => (stat ? <StatNumber stat={stat} /> : <span className="text-subtle-foreground">--</span>);

function Head({ label, hint }: { label: string; hint: string }) {
  return (
    <TableHead>
      <Tooltip>
        <TooltipTrigger>{label}</TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    </TableHead>
  );
}

function WasNow({ periods }: { periods: WorkPeriods }) {
  const was = useQuery(spotQuery(periods.before));
  const now = useQuery(spotQuery(periods.since));
  const at = formatCheckpointDateTime(periods.moment.at);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead />
          <Head label={t('Was')} hint={t('Before {at}', { at })} />
          <Head label={t('Now')} hint={t('Since {at}', { at })} />
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell className="text-muted-foreground">{t('Hands')}</TableCell>
          <TableCell><Hands query={was} /></TableCell>
          <TableCell><Hands query={now} /></TableCell>
        </TableRow>
        {workFigures(was.data, now.data).map((f) => (
          <TableRow key={f.id}>
            <TableCell className="text-muted-foreground">{f.caption}</TableCell>
            <TableCell><Figure stat={f.before} /></TableCell>
            <TableCell><Figure stat={f.since} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

interface WorkCardProps {
  spot: SavedSpot;
  /** The spots in progress: more than one gives a picker. */
  active: readonly SavedSpot[];
  onPick: (id: number) => void;
}

export default function WorkCard({ spot, active, onPick }: WorkCardProps) {
  const { filter, workspaceId } = useModernFilter();
  const { checkpoints } = useWorkspace();
  const periods = useMemo(() => workPeriods(filter, spot, workspaceId, new Date(), checkpoints), [filter, spot, workspaceId, checkpoints]);
  const target = [spot.work?.target, spot.work?.target_date].filter(Boolean).join(' · ');
  return (
    <section className="flex flex-col gap-2 brand-panel p-4">
      {active.length > 1 ? (
        <Select value={String(spot.id)} onValueChange={(v) => onPick(Number(v))}>
          <SelectTrigger size="sm" aria-label={t('Spot in progress')} className="max-w-full self-start">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {active.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : (
        <h2 className="text-base text-foreground">{spot.name}</h2>
      )}
      {target && <p className="text-sm text-muted-foreground">{target}</p>}
      {periods && <WasNow periods={periods} />}
    </section>
  );
}
