/**
 * The spot's money: what folding everything costs, what he made, what the field made in the same
 * spot, and the difference to folding. Each figure shows only if it can be worked out. A stat from the Focus checklist shows its row's numbers instead.
 */
import { t } from '@/lib/i18n';
import { toneClass } from '@/lib/format';
import type { SpotFigure } from '@/lib/spots/row';
import { cn } from '@/lib/utils';
import Hint from './Hint';
import type { ReviewFigures, RowFigures } from './model';

function figureClass({ tone }: SpotFigure): string {
  if (tone === 'plain') return 'text-foreground';
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

function Figure({ label, hint, figure }: { label: string; hint: string; figure: SpotFigure }) {
  return (
    <div className="flex min-w-0 flex-col brand-panel p-gutter">
      <dt className="text-label text-muted-foreground"><Hint hint={hint}>{label}</Hint></dt>
      <dd className={cn('text-xl font-semibold', figureClass(figure))}>{figure.text}</dd>
      {figure.band !== null && <dd className="text-xs text-muted-foreground">{figure.band}</dd>}
    </div>
  );
}

export default function Figures({ figures }: { figures: ReviewFigures }) {
  return (
    <dl className={cn('grid gap-3', figures.fold && figures.norm ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
      {figures.fold && <Figure label={t('Fold all')} hint={t('bb/100 if you folded every hand here. Small blind counted as 0.5 bb.')} figure={figures.fold} />}
      <Figure label={t('Your EV')} hint={t('All-in adjusted bb/100 here, with its 95% interval.')} figure={figures.ev} />
      {figures.norm && <Figure {...figures.norm} />}
      {figures.vs_fold && <Figure label={t('vs fold')} hint={t('Your EV minus Fold all, bb/100.')} figure={figures.vs_fold} />}
    </dl>
  );
}

export function RowFigureStrip({ figures }: { figures: RowFigures }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-4">
      <Figure label={t('Chances')} hint={t('Times you could take this action.')} figure={figures.chances} />
      <Figure label={t('You')} hint={t('How often you took it, with its 95% interval.')} figure={figures.you} />
      <Figure label={t('Field')} hint={t('Other players in the same spot and games, with its 95% interval.')} figure={figures.field} />
      <Figure label={t('Your EV')} hint={t('All-in adjusted bb/100 over every chance, with its 95% interval.')} figure={figures.ev} />
    </dl>
  );
}
