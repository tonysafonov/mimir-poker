/**
 * A row's bb/100 as a 95% range around zero (lib/results/breakdown.ts `barGeometry`): the zero line,
 * the range, the rate's dot; a range past the shared scale is cut at the edge and says so with a
 * chevron. A comparison draws its own range as a hollow band above, its rate as a tick. Colour follows the rate's
 * reading: money colours only where the whole range is on one side of zero.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AnswerTone } from '@/lib/results/answer';
import type { BarGeometry } from '@/lib/results/breakdown';
import { cn } from '@/lib/utils';

const BAR_TONE: Record<AnswerTone, string> = {
  pos: 'bg-money-pos/60',
  neg: 'bg-money-neg/60',
  zero: 'bg-muted-foreground/50',
  plain: 'bg-muted-foreground/50',
  subtle: 'bg-subtle-foreground/30',
};

const DOT_TONE: Record<AnswerTone, string> = {
  pos: 'bg-money-pos',
  neg: 'bg-money-neg',
  zero: 'bg-foreground',
  plain: 'bg-foreground',
  subtle: 'bg-subtle-foreground',
};

export default function IntervalBar({ geometry, tone, label, baseline, baselineLabel }: {
  geometry: BarGeometry;
  tone: AnswerTone;
  /** The bar's accessible text (`barLabel`). */
  label: string;
  /** The comparison's range (or its rate alone) on the same scale. */
  baseline?: BarGeometry | null;
  baselineLabel?: string;
}) {
  const { zero, from, to, dot, cutLeft, cutRight } = geometry;
  return (
    <div role="img" aria-label={baselineLabel ? `${label}. ${baselineLabel}` : label} className="relative h-4 w-full">
      {baseline && (
        <>
          {baseline.from !== null && baseline.to !== null && (
            <span
              className="absolute top-0 h-1 rounded-cell border border-chart-norm/80"
              style={{ left: `${baseline.from}%`, width: `${Math.max(baseline.to - baseline.from, 0.5)}%` }}
            />
          )}
          {baseline.dot !== null && (
            <span className="absolute top-0 h-1.5 w-0.5 -translate-x-1/2 bg-chart-norm" style={{ left: `${baseline.dot}%` }} />
          )}
        </>
      )}
      <span className="absolute inset-x-0 top-2 h-px bg-border-subtle" />
      <span className="absolute top-0.5 bottom-0 w-px bg-muted-foreground/60" style={{ left: `${zero}%` }} />
      {from !== null && to !== null && (
        <span
          className={cn('absolute top-1.5 h-1 rounded-cell', BAR_TONE[tone])}
          style={{ left: `${from}%`, width: `${Math.max(to - from, 0.5)}%` }}
        />
      )}
      {dot !== null && (
        <span className={cn('absolute top-1 size-2 -translate-x-1/2 rounded-full', DOT_TONE[tone])} style={{ left: `${dot}%` }} />
      )}
      {cutLeft && <ChevronLeft aria-hidden className="absolute top-0.5 -left-3 size-3 text-muted-foreground" />}
      {cutRight && <ChevronRight aria-hidden className="absolute top-0.5 -right-3 size-3 text-muted-foreground" />}
    </div>
  );
}
