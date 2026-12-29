import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { t } from '@/lib/i18n';
import { bb, grouped, pct } from '@/lib/format';
import { ALL_CLASSES } from '@/lib/reports/range-grid';
import { SEATS, type Assignment, type Chart, type Seat } from '@/lib/training/study';
import { fits, invalidCell, isAssignment, isChart, seatLabel, TEMPLATES } from '@/lib/training/exercise';
import { Mix } from './DecisionCard';

function download(value: Chart | Assignment) {
  const link = document.createElement('a');
  link.download = value.kind + '.json';
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function ReadFile({ label, read, chart = false }: { label: string; read: (v: unknown) => boolean; chart?: boolean }) {
  const [error, setError] = useState('');
  const pending = useRef(0);
  useEffect(() => () => { pending.current++; }, []);
  const load = async (file: File) => {
    const attempt = ++pending.current;
    const message = chart ? t('Invalid file. Check format, version, positions and weights. Maximum 128 KB.')
      : t('Invalid assignment. Check the format, positions, question and count. Maximum 128 KB.');
    try {
      const value: unknown = file.size > 128 * 1024 ? null : JSON.parse(await file.text());
      if (attempt !== pending.current) return;
      const cell = chart && invalidCell(value);
      setError(read(value) ? '' : cell && ALL_CLASSES.includes(cell)
        ? t('Invalid weights for {cell}. Fold, call and raise must add up to 1.', { cell }) : message);
    } catch {
      if (attempt === pending.current) setError(message);
    }
  };
  return (
    <label className="flex flex-col gap-1 text-xs">
      {label}
      <Input type="file" accept=".json,application/json" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void load(file);
      }} />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
function SeatSelect({ value, seats, label, onChange }: { value: Seat; seats: Seat[]; label: string; onChange: (v: Seat) => void }) {
  return (
    <label className="flex flex-col gap-1 text-xs">{label}
      <Select value={value} onValueChange={s => onChange(s as Seat)}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{seats.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
      </Select>
    </label>
  );
}

function Matrix({ chart }: { chart: Chart }) {
  const [active, setActive] = useState(Object.keys(chart.cells)[0]);
  return (
    <div className="space-y-2">
      <p>{t('Your chart')} · {chart.revision} · {seatLabel(chart)} · {chart.open_bb !== null && <>{bb(chart.open_bb)} bb · </>}
        {chart.opener ? t('Effective stack') : t('Stack')} {bb(chart.min_stack_bb)} – {bb(chart.max_stack_bb)} bb</p>
      <p className="text-xs text-muted-foreground">{t('Raise weights. A dash means no strategy for this hand.')}</p>
      <div className="overflow-auto">
        <div className="grid min-w-xl max-w-2xl grid-cols-13 gap-0.5">
          {ALL_CLASSES.map(cls => {
            const w = chart.cells[cls];
            return <button key={cls} type="button" disabled={!w} aria-pressed={active === cls}
              className="rounded-control bg-muted py-1 text-xs tabular-nums hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              onClick={() => setActive(cls)}>{cls}<br />{w ? pct(w.raise * 100, 0) : '—'}</button>;
          })}
        </div>
      </div>
      <p role="status"><strong>{active}</strong> · <Mix weights={chart.cells[active]} /></p>
    </div>
  );
}

export default function Recipe({ assignment: a, change, chart, setChart }: {
  assignment: Assignment; change: (a: Assignment) => void; chart: Chart | null; setChart: (c: Chart | null) => void;
}) {
  const [preview, setPreview] = useState(false);
  const [imported, setImported] = useState<Assignment | null>(null);
  const first = a.spot === 'rfi';
  const example: Chart = {
    kind: 'mimir-chart', version: 1, revision: 'example-1', format: 'cash_6max',
    spot: a.spot, position: a.position, opener: a.opener, min_stack_bb: 80, max_stack_bb: 120,
    open_bb: first ? null : 2.5, cells: { '88': { fold: 0, call: 0.9, raise: 0.1 }, '72o': { fold: 1, call: 0, raise: 0 } },
  };
  const update = (v: Assignment) => { change(v); setPreview(false); setImported(null); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        {TEMPLATES.map(template => <Button key={seatLabel(template)} size="sm" variant="outline" onClick={() => update(template)}>{seatLabel(template)}</Button>)}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs">{t('Situation')}
          <Select value={a.spot} onValueChange={v => update(v === 'rfi'
            ? { ...a, spot: 'rfi', position: a.position === 'BB' ? 'BTN' : a.position, opener: null }
            : { ...a, spot: 'vs_open', position: 'BB', opener: 'BTN' })}>
            <SelectTrigger aria-label={t('Situation')}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="vs_open">{t('Facing one open')}</SelectItem><SelectItem value="rfi">RFI</SelectItem></SelectContent>
          </Select>
        </label>
        <SeatSelect value={a.position} label={t('Position')} seats={first ? SEATS.slice(0, -1) : SEATS.slice(1)} onChange={position => {
          const earlier = SEATS.slice(0, SEATS.indexOf(position));
          update({ ...a, position, opener: first ? null : a.opener && earlier.includes(a.opener) ? a.opener : earlier[earlier.length - 1] });
        }} />
        {a.opener && <SeatSelect value={a.opener} label={t('Opener')} seats={SEATS.slice(0, SEATS.indexOf(a.position))}
          onChange={opener => update({ ...a, opener })} />}
        <label className="flex flex-col gap-1 text-xs">{t('Decisions')}
          <Input className="w-20" min={1} max={30} type="number" value={a.count || ''} onChange={e => update({ ...a, count: Number(e.target.value) })} />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs">{t('Question')}
        <Textarea rows={2} maxLength={500} value={a.question} onChange={e => update({ ...a, question: e.target.value })} />
      </label>
      {!isAssignment(a) && <p role="alert">{t('Enter a question and choose 1 to 30 decisions.')}</p>}
      <details className="space-y-3">
        <summary className="cursor-pointer font-medium">{t('Coach assignment')} · {t('Import or export')}</summary>
        <p>{t('Only the question, number of decisions and matching rule travel. Remove identifying details from the question.')}</p>
        <ReadFile label={t('Preview assignment file')} read={v => {
          setPreview(false);
          setImported(isAssignment(v) ? v : null);
          return isAssignment(v);
        }} />
        <Button size="sm" variant="outline" disabled={!isAssignment(a)} onClick={() => { setImported(null); setPreview(true); }}>{t('Preview export')}</Button>
        {(preview || imported) && (
          <div className="space-y-2">
            <pre className="whitespace-pre-wrap wrap-anywhere rounded-control bg-muted p-2 text-xs">{JSON.stringify(imported ?? a, null, 2)}</pre>
            {imported ? <Button onClick={() => update(imported)}>{t('Use this assignment')}</Button>
              : <Button onClick={() => download(a)}>{t('Save file')}</Button>}
          </div>
        )}
      </details>
      <details className="space-y-3" open={!!chart || undefined}>
        <summary className="cursor-pointer font-medium">{t('Strategy chart')} · {chart ? chart.revision : t('Optional')}</summary>
        <p>{t('Use cash 6-max weights from 0 to 1. Fold, call and raise must add up to 1. Without a chart you can still review decisions.')}</p>
        <ReadFile chart label={t('Import your chart')} read={v => {
          if (!isChart(v)) return false;
          setChart(v);
          return true;
        }} />
        <p className="text-xs text-muted-foreground">{t('Example weights are for demonstration only.')}</p>
        <Button size="sm" variant="outline" onClick={() => download(example)}>{t('Download example format')}</Button>
        {chart && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setChart(null)}>{t('Remove chart')}</Button>
            {!fits(a, chart) && <p role="alert">{t('This chart is for another situation.')}</p>}
            <Matrix key={JSON.stringify(chart)} chart={chart} />
          </>
        )}
      </details>
      <p className="text-xs text-muted-foreground">{seatLabel(a)} · {grouped(a.count)} · {first ? t('First to enter, with no limp or raise in front.')
        : t('Direct reply to one open, without an intervening call or raise.')}</p>
    </div>
  );
}
