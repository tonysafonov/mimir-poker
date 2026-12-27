/**
 * Reference ranges drawn (lib/statistics/reference-values.ts) outside the matrix: the scale
 * shared by a stat's hover card (compact) and the stat detail panel, and the panel's block. The
 * matrix itself only glows (components/general/H2NCell.tsx), so no number moves.
 *
 * The scale: the selected range as a band, the number as a dot
 * with its likely range as a line, the bounds below it. It widens to hold a far number.
 * The highlight colour indicates distance from the range. Small samples get a quieter mark.
 */
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import {
  referenceCorridorText, referenceNumber, referencePoint, referenceScale,
  referenceSentence, shownNumber,
  type ReferenceVerdict,
} from '@/lib/statistics/reference-values';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const pct = (x: number) => `${x * 100}%`;

/** The verdict's text and fill classes. */
export function referenceTone(v: ReferenceVerdict): { text: string; fill: string } {
  if (v.place === 'inside') return { text: 'text-foreground', fill: 'bg-foreground' };
  return v.clear ? { text: 'text-highlight', fill: 'bg-highlight' } : { text: 'text-muted-foreground', fill: 'bg-subtle-foreground' };
}

/** The scale. `shown`: the number as the cell writes it, labelled over the dot. */
export function ReferenceScaleBar({ verdict, shown, compact }: { verdict: ReferenceVerdict; shown: string; compact?: boolean }) {
  const s = referenceScale(verdict, { fit: true });
  const point = referencePoint(verdict.id, verdict.ref);
  const marker = point && s.band[0] + (s.band[1] - s.band[0]) * (point.mid - point.low) / (point.high - point.low);
  const tone = referenceTone(verdict);
  // The number's label leans away from the edge it is near, so it never leaves the track
  const labelAlign = s.dot > 0.85 ? '-translate-x-full' : s.dot < 0.15 ? '' : '-translate-x-1/2';
  return (
    <div aria-hidden className={cn('relative tabular-nums', compact ? 'h-7' : 'h-8')}>
      <span className={cn('absolute top-0 text-xs font-semibold', tone.text, labelAlign)} style={{ left: pct(s.dot) }}>{shown}</span>
      <span className="absolute inset-x-0 top-5.5 h-px bg-border" />
      <span className="absolute top-4.5 h-2 rounded-pill bg-muted-foreground/30" style={{ left: pct(s.band[0]), width: pct(s.band[1] - s.band[0]) }} />
      {marker !== undefined && (
        <span className="absolute top-4 h-3 w-px bg-muted-foreground" style={{ left: pct(marker) }} />
      )}
      {s.interval && (
        <span className={cn('absolute top-5 h-0.5 rounded-pill opacity-60', tone.fill)} style={{ left: pct(s.interval[0]), width: pct(Math.max(s.interval[1] - s.interval[0], 0.004)) }} />
      )}
      <span className={cn('absolute top-4 size-3 -translate-x-1/2 rounded-pill ring-2 ring-popover', tone.fill)} style={{ left: pct(s.dot) }} />
    </div>
  );
}

/** The verdict line: a triangle for the direction and the sentence. */
export function ReferenceVerdictLine({ verdict, shown }: { verdict: ReferenceVerdict; shown: string }) {
  const tone = referenceTone(verdict);
  const mark = verdict.place === 'above' ? '▲' : verdict.place === 'below' ? '▼' : '✓';
  return (
    <div className={cn('text-xs font-medium', tone.text)}>
      <span aria-hidden className="mr-1">{mark}</span>
      {referenceSentence(verdict, shownNumber(shown))}
    </div>
  );
}

/** Keep both bounds legible even when a narrow band appears as a single pixel. */
export function ReferenceSourceLine({ verdict }: { verdict: ReferenceVerdict }) {
  const point = referencePoint(verdict.id, verdict.ref);
  const corridor = referenceCorridorText(verdict.ref);
  if (point) {
    const basis = {
      reported: t('observed example'),
      derived: t('calculated example'),
      estimate: t('estimate'),
    }[point.basis];
    return (
      <div className="text-2xs text-subtle-foreground">
        {t('Estimated range {corridor} · {point} ({basis})', { corridor, point: referenceNumber(point.mid), basis })}
      </div>
    );
  }
  return (
    <div className="text-2xs text-subtle-foreground">
      {t('Your range is {corridor}.', { corridor })}
    </div>
  );
}

/** The stat detail panel's block: the verdict, the scale, and which filters apply. */
export function ReferenceBlock({ verdict, shown }: { verdict: ReferenceVerdict; shown: string }) {
  useStatAppearanceVersion();
  return (
    <section aria-label={t('Reference values')} className="shrink-0 space-y-2 px-4 pt-3">
      <ReferenceVerdictLine verdict={verdict} shown={shown} />
      <ReferenceScaleBar verdict={verdict} shown={shown} />
      <ReferenceSourceLine verdict={verdict} />
      <p className="text-2xs text-subtle-foreground">
        {t('Your ranges stay the same across stakes and player filters.')}
      </p>
    </section>
  );
}
