/** A row of captioned numbers (lib/tournaments/focus.ts `FocusFigure`): the sub line stays on screen, the hint explains. */
import { focusToneClass, type FocusFigure } from '@/lib/tournaments/focus';
import { cn } from '@/lib/utils';

export default function FigureStrip({ figures, label }: { figures: readonly FocusFigure[]; label: string }) {
  return (
    <dl aria-label={label} className="flex flex-wrap items-start gap-x-6 gap-y-2">
      {figures.map((f) => (
        <div key={f.key} className="flex min-w-0 flex-col" title={f.hint}>
          <dt className="text-label text-muted-foreground">{f.caption}</dt>
          <dd className={cn('text-sm font-medium', focusToneClass(f.tone))}>{f.text}</dd>
          {f.sub !== null && <dd className="text-2xs text-muted-foreground">{f.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
