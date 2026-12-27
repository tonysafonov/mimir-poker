/**
 * The one date filter body (Statistics header, Reports filter dialog, Sessions list), laid out like
 * Hand2Note's: "Time Period" with two rows of presets (All Time / Today / This …, then Last …),
 * then either a date range or "Last N hours / days / months / years". Picking one kind clears the
 * others. Controlled: the container keeps the draft and decides when it applies.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useDayStartHour } from '@/hooks/useDayStart';
import {
  LAST_SESSION_ID, LAST_UNITS, editLastField, initLastField, lastCountOptions, sessionPresets, syncLastField, type DatePeriod, type LastUnit,
} from '@/lib/reports/steps';
import { t } from '@/lib/i18n';

const UNIT_LABEL: Record<LastUnit, string> = { hours: t('hours'), days: t('days'), months: t('months'), years: t('years') };

export default function DatePeriodPanel({ value, onChange, allowLastSession = false }: {
  value: DatePeriod;
  /** A preset click only selects (as in Hand2Note's date dialog); the container applies on its Apply button. */
  onChange: (next: DatePeriod) => void;
  /** Hand2Note leaves the Last Session toggle out where it means nothing (the Sessions list). */
  allowLastSession?: boolean;
}) {
  const dayHour = useDayStartHour();
  const presets = sessionPresets(new Date(), dayHour);
  // The "or Last" selects follow the period (lastFieldOfPeriod: "0 hours" unless a Last-N preset is
  // set); the panel's own Last changes mark their period as followed, so they keep the picked unit
  // (syncLastField). Adjusted at render time.
  const [lastState, setLastState] = useState(() => initLastField(value));
  const synced = syncLastField(lastState, value);
  if (synced !== lastState) setLastState(synced);
  const { n: count, unit } = synced.field;
  // Deliberate difference: Hand2Note keeps "All Time" checked while a date range or Last N is set.
  // Ours lights it only when no other period is set, so exactly one toggle shows the period that
  // applies.
  const presetOn = (id: string) =>
    id === 'all' ? value.kind === 'all' : value.kind === 'preset' && value.id === id;

  const setLast = (text: string, u: LastUnit) => {
    // Hand2Note's rule (our editLastField): 0 = All Time, so a unit change at 0 clears a preset or range
    const { state, next } = editLastField(value, text, u);
    setLastState(state);
    if (next) onChange(next);
  };
  // Hand2Note's value select: 0-23 hours, 0-30 days, 0-11 months, 0-4 years; a stored value outside it stays listed
  const countOptions = lastCountOptions(unit, count);
  const setRange = (from: string, to: string) =>
    onChange(from || to ? { kind: 'range', from: from || undefined, to: to || undefined } : { kind: 'all' });
  const range = value.kind === 'range' ? value : { from: undefined, to: undefined };

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t('Time Period')} className="flex flex-col gap-1.5">
        <span className="text-label text-muted-foreground">{t('Time Period')}</span>
        {([1, 2] as const).map((row) => (
          <div key={row} className="grid grid-cols-5 gap-1">
            {presets.filter((p) => p.row === row && (allowLastSession || p.id !== LAST_SESSION_ID)).map((p) => {
              const on = presetOn(p.id);
              return (
                <Button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  variant={on ? 'secondary' : 'outline'}
                  size="sm"
                  className="px-1.5 text-xs whitespace-nowrap"
                  onClick={() => onChange(p.id === 'all' ? { kind: 'all' } : { kind: 'preset', id: p.id })}
                >
                  {p.label}
                </Button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-label text-muted-foreground">{t('Date range')}</span>
        <div className="flex items-center gap-1.5">
          <DatePicker value={range.from ?? ''} placeholder={t('From')} onChange={(v) => setRange(v, range.to ?? '')} className="h-control flex-1 px-2" />
          <span className="text-muted-foreground" aria-hidden>–</span>
          <DatePicker value={range.to ?? ''} placeholder={t('To')} onChange={(v) => setRange(range.from ?? '', v)} className="h-control flex-1 px-2" />
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="text-sm text-muted-foreground">{t('or Last')}</span>
        <Select value={String(count)} onValueChange={(v) => setLast(v, unit)}>
          <SelectTrigger size="sm" aria-label={t('Last N')} className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {countOptions.map((v) => (
              <SelectItem key={v} value={v}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={unit} onValueChange={(u) => setLast(String(count), u as LastUnit)}>
          <SelectTrigger size="sm" aria-label={t('Last N unit')} className="w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LAST_UNITS.map((u) => (
              <SelectItem key={u} value={u}>{UNIT_LABEL[u]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
