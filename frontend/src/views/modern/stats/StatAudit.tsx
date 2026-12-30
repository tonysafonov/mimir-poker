import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Play, Search } from 'lucide-react';
import { CardTile } from '@/components/general/GeneralHandRow';
import HandDrawer from '@/components/hands/HandDrawer';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getCellAudit, type AuditHand, type AuditSelection, type CellAudit, type GeneralFilterParams } from '@/lib/api-general';
import { cellNumber, formatDateTime, grouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { auditMeta, calculation, componentLabel, handContribution, inputValue, reasonLabel, selectionLabel } from '@/lib/statistics/audit';
import { cellSampleLevel, sampleWords } from '@/lib/statistics/cell-info';
import { cn } from '@/lib/utils';

const outcomes = {
  case: t('Numerator and denominator'),
  miss: t('Denominator only'),
  excluded: t('Excluded'),
  included: t('Included'),
};

function HandList({ rows, playerId }: { rows: AuditHand[]; playerId?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const rowKey = (row: AuditHand) => `${row.hand_id}:${row.player_id}`;
  const index = rows.findIndex(row => rowKey(row) === open);
  const hand = rows[index];
  return (
    <>
      {rows.map(row => (
        <button type="button" key={rowKey(row)} data-hand-id={row.hand_id}
          className="flex w-full items-center gap-3 border-b border-border-subtle px-3 py-2 text-left text-xs hover:bg-overlay-hover focus-visible:bg-overlay-focus focus-visible:outline-none focus-visible:inset-ring-1 focus-visible:inset-ring-primary"
          onClick={() => setOpen(rowKey(row))}>
          <span className="flex w-9 shrink-0 gap-0.5">
            {row.hole_cards.length ? row.hole_cards.map(c => <CardTile card={c} key={c} />) : '??'}
          </span>
          <span className="w-8 shrink-0 text-center text-muted-foreground">{row.position ?? '—'}</span>
          <span className="min-w-0 flex-1">
            <span className={cn('block font-medium', row.outcome === 'excluded' ? 'text-muted-foreground' : row.outcome === 'miss' ? 'text-foreground' : 'text-highlight')}>{outcomes[row.outcome]}</span>
            <span className="block text-cell">{handContribution(row)}</span>
          </span>
          <span className="max-w-[35%] text-right">
            <span className="block font-mono wrap-anywhere">{row.hand_id}</span>
            <span className="text-label text-muted-foreground">{row.played_at && formatDateTime(row.played_at)}</span>
          </span>
          <Play className="size-4 shrink-0 text-primary" aria-hidden /><span className="sr-only">{t('Replay')}</span>
        </button>
      ))}
      {hand && (
        <HandDrawer handId={hand.hand_id} playerId={hand.player_id ?? playerId} onClose={() => setOpen(null)}
          onPrev={() => index > 0 && setOpen(rowKey(rows[index - 1]))}
          onNext={() => { if (index + 1 < rows.length) setOpen(rowKey(rows[index + 1])); }} />
      )}
    </>
  );
}

function Breakdown({ audit, selection, select }: {
  audit: CellAudit;
  selection: AuditSelection;
  select: (s: AuditSelection) => void;
}) {
  const { cell, counts, inputs, reasons } = audit;
  const meta = auditMeta(audit.cell_id);
  const { equation, result, precise } = calculation(audit);
  const sample = cell.sample ?? cell.opps ?? null;
  const warning = sampleWords(cellSampleLevel(meta, cell), sample, meta.units);
  const groups: AuditSelection[] = counts.opps === null
    ? [{ group: 'included' }]
    : [{ group: 'cases' }, { group: 'opps' }, { group: 'misses' }];
  groups.push({ group: 'excluded' }, { group: 'all' });
  const component = selection.group === 'all' ? selection.component : undefined;
  return (
    <div className="space-y-2 border-b border-border-subtle px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong className="text-xl font-semibold text-highlight" title={t('Displayed value')}>{result}</strong>
        <span className="text-sm">{equation}{precise && <span className="text-muted-foreground"> ≈ {precise}</span>}</span>
        {sample != null && <span className="ml-auto text-xs text-muted-foreground">{t('Sample')} · {grouped(sample)}</span>}
      </div>
      {counts.opps != null && counts.opps > 0 && (
        <Progress aria-hidden className="h-1 bg-muted [&>div]:bg-highlight" value={cellNumber(cell)} />
      )}
      {warning && <p className="text-xs text-sample">{warning}</p>}
      <div className="flex flex-wrap gap-1">
        {groups.map(s => (
          <Button key={s.group} variant="outline" size="sm" className="h-auto whitespace-normal text-xs aria-pressed:bg-selection aria-pressed:inset-ring-1 aria-pressed:inset-ring-primary"
            aria-pressed={s.group === selection.group && !component && !('hand_id' in selection)} onClick={() => select(s)}>
            {selectionLabel(s)} <span className="font-semibold">{grouped(s.group === 'all' ? audit.hands : counts[s.group]!)}</span>
          </Button>
        ))}
      </div>
      {meta.kind === 'expression' && meta.stat !== 'hands' && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {Object.entries(inputs).map(([key, value]) => (
            <Button key={key} size="xs" variant="link" className="h-auto px-0 whitespace-normal aria-pressed:underline"
              aria-pressed={key === component} onClick={() => select({ group: 'all', component: key })}>
              {componentLabel(key)} · {inputValue(key, value)}
            </Button>
          ))}
        </div>
      )}
      {component === 'won_bb' && <p className="text-xs text-muted-foreground">{t('Only hands with a nonzero result in bb are shown.')}</p>}
      {selection.group === 'excluded' && counts.excluded > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={selection.reason ?? 'all'} onValueChange={reason => select(reason === 'all' ? { group: 'excluded' } : { group: 'excluded', reason })}>
            <SelectTrigger className="max-w-full text-xs" aria-label={t('Reason for exclusion')}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('All reasons')} · {grouped(counts.excluded)}</SelectItem>
              {Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([reason, total]) =>
                <SelectItem key={reason} value={reason}>{reasonLabel(reason)} · {grouped(total)}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{t('Each excluded hand shows one reason.')}</p>
        </div>
      )}
    </div>
  );
}

/** Keyed by the cell and matrix filters in OpenStats. Within the same scope
 * keep the calculation in place on a list change, never the old hand rows. */
export default function StatAudit({ auditId, params, ignored }: { auditId: string; params: GeneralFilterParams; ignored: string[] }) {
  const [selection, setSelection] = useState<AuditSelection>({ group: 'all' });
  const [lookup, setLookup] = useState('');
  const [offset, setOffset] = useState(0);
  const select = (s: AuditSelection) => {
    setSelection(s);
    setOffset(0);
    setLookup('hand_id' in s ? s.hand_id ?? '' : '');
  };
  const query = useQuery({
    queryKey: ['general', 'audit', auditId, params, selection, offset],
    queryFn: ({ signal }) => getCellAudit(auditId, params, selection, offset, signal),
    placeholderData: keepPreviousData,
    ...HEAVY_QUERY,
  });
  const page = query.isPlaceholderData ? undefined : query.data;
  const lookupId = selection.group === 'all' && selection.hand_id;
  return (
    <div className="flex min-h-0 flex-col overflow-auto">
      {!!ignored.length && (
        <p className="px-3 pt-2 text-xs text-muted-foreground">{t('The matrix ignores {filters}.', { filters: ignored.join(' · ') })}</p>
      )}
      {query.data && <Breakdown audit={query.data} selection={selection} select={select} />}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <form className="flex gap-1" onSubmit={e => {
          e.preventDefault();
          const id = lookup.trim().replace(/^#/, '');
          select(id ? { group: 'all', hand_id: id } : { group: 'all' });
        }}>
          <Input className="w-40 text-xs" aria-label={t('Hand ID')} placeholder={t('Hand ID')} value={lookup}
            onChange={e => setLookup(e.target.value)} />
          <Button variant="outline" size="icon" type="submit" aria-label={t('Check this hand')} title={t('Check this hand')}><Search aria-hidden /></Button>
        </form>
        {page && (
          <div className="flex items-center gap-1 text-xs">
            <span role="status">{page.total ? t('{first}–{last} of {total}', {
              first: grouped(page.offset + 1), last: grouped(page.offset + page.rows.length), total: grouped(page.total),
            }) : grouped(0)}</span>
            <Button size="icon-sm" variant="ghost" aria-label={t('Previous page')} disabled={!page.offset} onClick={() => setOffset(Math.max(0, page.offset - page.limit))}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={t('Next page')} disabled={page.offset + page.limit >= page.total} onClick={() => setOffset(page.offset + page.limit)}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
        )}
      </div>
      {query.isError ? (
        <div role="alert" className="flex items-center gap-2 px-3 text-sm">
          {t('Could not load the calculation.')}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('Retry')}</Button>
          <Button variant="ghost" size="sm" onClick={() => select({ group: 'all' })}>{t('All hands')}</Button>
        </div>
      ) : !page ? (
        <p role="status" className="p-3 text-sm text-muted-foreground">{t('Loading statistics…')}</p>
      ) : page.rows.length === 0 ? (
        <p role="status" className="p-3 text-sm text-muted-foreground">{lookupId ? t('Hand {id} is outside this sample or was not imported.', { id: lookupId }) : t('No hands match this filter.')}</p>
      ) : (
        <div key={JSON.stringify([selection, offset])} className="scrollbar-visible min-h-32 flex-1 overflow-y-auto border-t border-border-subtle">
          <HandList rows={page.rows} playerId={params.player_id} />
        </div>
      )}
    </div>
  );
}
