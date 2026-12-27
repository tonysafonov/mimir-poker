/**
 * Who sits with the target now (FIELD.md §5.1): opponents per hand, the seats of each player type
 * as one stacked bar (No type a segment of its own), then each type per hand with its share of
 * seats and its names. Cash only: a tournament field has no types (CompositionBlock says it in a
 * line). Colours are the neutral type tokens (`bg-chart-reg` …), never the brand blue, the highlight
 * or a tag colour. Props only; the words come from lib/opponents/composition.ts.
 */
import {
  COMPOSITION_TYPE_WORDS, barParts, nowCounts, nowSummary, partPerHand, partShare, type CompositionNow,
} from '@/lib/opponents/composition';
import type { TypeCohort } from '@/lib/opponents/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export const TYPE_SWATCH: Readonly<Record<TypeCohort, string>> = {
  reg: 'bg-chart-reg',
  fish: 'bg-chart-fish',
  untyped: 'bg-chart-untyped',
};

export function FieldMixBar({ now, className }: { now: CompositionNow; className?: string }) {
  const parts = barParts(now);
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-foreground tabular-nums">
        <span>{nowSummary(now)}</span>
        <span className="text-xs text-subtle-foreground">{nowCounts(now)}</span>
      </p>
      {parts.length > 0 ? (
        <>
          <div
            className="flex h-2 w-full overflow-hidden rounded-pill bg-surface-sunken"
            role="img"
            aria-label={parts.map((p) => `${COMPOSITION_TYPE_WORDS[p.type]}: ${partPerHand(p)}, ${partShare(p)}`).join('; ')}
          >
            {parts.map((p) => (
              <span key={p.type} className={cn('h-full', TYPE_SWATCH[p.type])} style={{ width: `${p.share * 100}%` }} />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            {now.parts.map((p) => (
              <li key={p.type} className="flex items-baseline gap-2 text-sm tabular-nums">
                <span aria-hidden className={cn('inline-block size-2 self-center rounded-pill', TYPE_SWATCH[p.type])} />
                <span className="text-foreground">{COMPOSITION_TYPE_WORDS[p.type]}</span>
                <span className="text-foreground">{partPerHand(p)}</span>
                <span className="text-xs text-muted-foreground">{partShare(p)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No opponent seats in these hands.')}</p>
      )}
    </div>
  );
}
