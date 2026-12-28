import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { bb, grouped, pct, signed } from '@/lib/format';
import { t } from '@/lib/i18n';
import { decisionsQuery, EVIDENCE_PAGE_SIZE, staleMessage } from '@/lib/training/api';
import { decisionKey, TEMPLATES } from '@/lib/training/exercise';
import type { Assignment, Cell, Decision, Metric, Report, Selection } from '@/lib/training/study';
import { reveal } from './focus';
import DecisionCard from './DecisionCard';

const metrics: [Metric, string][] = [
  ['bb_vs_steal.fold', t('Fold')], ['bb_vs_steal.call', t('Call')], ['bb_vs_steal.reraise', '3-Bet'],
];

function Reading({ cell }: { cell: Cell }) {
  return (
    <div className="space-y-1 tabular-nums">
      <span className="font-medium">{grouped(cell.hits)}/{grouped(cell.opps)} · {cell.pct === null ? '—' : pct(cell.pct)}</span>
      {cell.ci && <p className="text-xs text-muted-foreground">95% · {pct(cell.ci[0])} – {pct(cell.ci[1])}</p>}
      <p className="text-xs text-muted-foreground">{t('Opportunity share')} · {cell.share_pct === null ? '—' : pct(cell.share_pct)}</p>
    </div>
  );
}

function Evidence({ selected, total, presentation }: { selected: Selection; total: number; presentation: boolean }) {
  const [index, setIndex] = useState(0);
  const [pin, setPin] = useState<Decision | null>(null);
  const query = useQuery(decisionsQuery(selected, total, index));
  if (query.error) return <p role="alert">{query.error.message}</p>;
  // Reserve room for the arriving card so focusing the heading can scroll beyond the table.
  if (!query.data) return <p role="status" className="min-h-[65vh]">{t('Loading…')}</p>;
  const decisions = query.data;
  if (!decisions.length) return <p role="status">{t('No matching decisions.')}</p>;
  const jump = (by: number) => setIndex(i => (i + by + total) % total);
  const current = decisions[index % EVIDENCE_PAGE_SIZE];
  const pair = pin && decisionKey(pin) !== decisionKey(current) ? [pin, current] : [current];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => jump(-1)}>{t('Previous')}</Button>
        <span role="status">{grouped(index + 1)} / {grouped(total)}</span>
        <Button size="sm" variant="outline" onClick={() => jump(1)}>{t('Next')}</Button>
        {total > 1 && <Button size="sm" variant="secondary" onClick={() => {
          setPin(pin === null ? current : null);
          if (pin === null) jump(1);
        }}>{pin === null ? t('Pin and compare') : t('Unpin')}</Button>}
      </div>
      {pair.length > 1 && (
        <p className="text-xs text-muted-foreground">{t('Several factors can change together. Compare positions, cards, stacks and open sizes.')}
          {' '}{t('Effective stack')} {bb(pair[0].effective_stack_bb)} → {bb(pair[1].effective_stack_bb)} bb</p>
      )}
      <div className="grid items-start gap-2 xl:grid-cols-2">
        {pair.map(d => <DecisionCard key={decisionKey(d)} decision={d} position="BB" playerId={selected.scope.player_id}
          presentation={presentation} question={t('What would change your choice?')} />)}
      </div>
    </div>
  );
}

interface Props {
  report: Report; initial?: Selection; presentation: boolean;
  onMetric: (m: Metric) => void; onPractice: (a: Assignment, selection: Selection) => void; restoreFocus?: boolean;
}
export default function Compare({ report, initial, presentation, onMetric, onPractice, restoreFocus }: Props) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<Selection | undefined>(initial);
  const [returning, setReturning] = useState(restoreFocus);
  const { scope, revision, metric, rows } = report;
  const row = rows.find(r => r.key === selected?.key);
  const stale = !!selected && (selected.revision !== revision || !row || selected.metric !== metric);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-base font-semibold">{t('BB facing a steal')}</h2>
        {metrics.map(([m, label]) => <Button key={m} size="sm" variant={m === metric ? 'secondary' : 'ghost'} aria-pressed={m === metric}
          onClick={() => { setSelected(undefined); onMetric(m); }}>{label}</Button>)}
        {!presentation && scope.site_id === 2 && (
          <Button size="sm" variant="outline" className="ml-auto"
            onClick={() => navigate('/configuration#connections', { state: { study: { scope, revision, metric } } })}>
            {t('Allow assistant access')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('Direct replies to BTN or SB. A cold call or re-raise ends the spot. A covering shove still counts.')}</p>
      <div className="brand-panel">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t('Opener')}</TableHead>
            <TableHead>A · {t('Earlier')}</TableHead><TableHead>B · {t('Recent')}</TableHead>
            <TableHead>{t('Change')}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map(r => (
              <TableRow key={r.key} data-state={r.key === selected?.key ? 'selected' : undefined}>
                <TableCell className="font-semibold">{r.key === 'all' ? t('All') : r.key}</TableCell>
                {(['A', 'B'] as const).map(period => (
                  <TableCell key={period}>
                    <Reading cell={r[period]} />
                    <Button ref={returning && initial?.key === r.key && initial?.period === period ? reveal : undefined} className="mt-1 scroll-mt-10" size="xs" variant="outline" disabled={!r[period].opps}
                      aria-label={t('Review decisions — {row}, {period}', { row: r.key === 'all' ? t('All') : r.key, period })}
                      onClick={() => { setReturning(false); setSelected({ scope, revision, metric, key: r.key, period, sample: 'opps' }); }}>{t('Review decisions')}</Button>
                  </TableCell>
                ))}
                <TableCell className="font-medium tabular-nums">{r.delta_pp === null ? '—' : t('{delta} pp', { delta: signed(r.delta_pp) })}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p role="status">{report.mix_explains_gap && report.predicted_hits !== null
        ? t('The opener mix explains the gap. Earlier rates predict {n} cases in B.', { n: grouped(report.predicted_hits) })
        : t('A frequency gap alone cannot tell you whether a decision was good.')}</p>
      {rows.some(r => !r.A.opps || !r.B.opps) && <p>{t('A dash means no opportunities. Missing groups prevent a mix comparison.')}</p>}
      <p className="text-xs text-muted-foreground">{t('Wilson intervals describe individual rates. Small samples can vary widely.')}</p>
      {stale && <p role="alert">{staleMessage()}</p>}
      {selected && row && !stale && (
        <section className="space-y-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 key={row.key + selected.period} ref={returning ? undefined : reveal} tabIndex={-1} className="scroll-mt-4 font-semibold">{row.key === 'all' ? t('All') : row.key} · {selected.period}</h3>
            {(['opps', 'hits'] as const).map(sample => (
              <Button key={sample} size="sm" aria-pressed={selected.sample === sample}
                variant={selected.sample === sample ? 'secondary' : 'ghost'} onClick={() => setSelected({ ...selected, sample })}>
                {sample === 'opps' ? t('All opportunities') : t('Cases only')} · {grouped(row[selected.period][sample])}
              </Button>
            ))}
            {row.key !== 'all' && !!row[selected.period].opps && (
              <Button size="sm" onClick={() => onPractice(TEMPLATES[row.key === 'BTN' ? 0 : 1], selected)}>{t('Practise all opportunities')}</Button>
            )}
          </div>
          <Evidence key={JSON.stringify(selected)} selected={selected} total={row[selected.period][selected.sample]} presentation={presentation} />
        </section>
      )}
    </div>
  );
}
