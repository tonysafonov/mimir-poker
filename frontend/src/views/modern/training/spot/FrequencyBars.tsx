/** How often he takes each action here, as a bar, with the field's frequency as a tick on the same scale. */
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import Hint, { SectionTitle } from './Hint';
import type { FrequencyBar } from './model';

function Bar({ bar }: { bar: FrequencyBar }) {
  return (
    <Hint hint={bar.details.map((line) => <span key={line}>{line}</span>)} className="flex w-full items-center gap-2 py-1 text-left">
      <span className="w-16 shrink-0 truncate text-cell text-foreground">{bar.label}</span>
      <span className="relative h-2 min-w-0 flex-1 rounded-cell bg-surface-sunken">
        <span className="absolute inset-y-0 left-0 rounded-cell bg-primary" style={{ width: `${bar.own}%` }} />
        {bar.field !== null && <span className="absolute -inset-y-0.5 w-0.5 bg-foreground" style={{ left: `${bar.field}%` }} />}
      </span>
      <span className={cn('w-12 shrink-0 text-right text-cell', bar.thin ? 'text-subtle-foreground' : 'text-foreground')}>{bar.own_text}</span>
      <span className="w-12 shrink-0 text-right text-cell text-muted-foreground">{bar.field_text ?? '--'}</span>
    </Hint>
  );
}

export default function FrequencyBars({ bars }: { bars: readonly FrequencyBar[] }) {
  return (
    <section aria-label={t('Frequencies')} className="flex min-w-0 flex-1 flex-col gap-1 brand-panel p-gutter">
      <div className="flex items-center gap-2 text-label text-muted-foreground">
        <SectionTitle title={t('Frequencies')} hint={t('Bar: you. Tick: everyone else in this spot and game.')} className="flex-1 px-0" />
        <span className="flex w-12 shrink-0 items-center justify-end gap-1"><span aria-hidden className="size-2 rounded-cell bg-primary" />{t('You')}</span>
        <span className="flex w-12 shrink-0 items-center justify-end gap-1"><span aria-hidden className="h-3 w-0.5 bg-foreground" />{t('Field')}</span>
      </div>
      {bars.map((bar) => <Bar key={bar.key} bar={bar} />)}
    </section>
  );
}
