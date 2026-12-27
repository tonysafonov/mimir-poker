/** Compare selected cash stats with the ranges the player entered on this device. */
import { ReferenceEditor } from './ReferenceEditor';
import { Gauge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import type { ReferenceRanges, ReferenceSummary } from '@/lib/statistics/reference-values';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

interface ReferenceControlProps {
  on: boolean;
  ranges: ReferenceRanges;
  onChange: (on: boolean, ranges?: ReferenceRanges) => boolean;
  /** False for a tournament matrix. */
  available: boolean;
  summary: ReferenceSummary | null;
  onlyOutside: boolean;
  onOnlyOutside: (on: boolean) => void;
  /** Bring the next clear deviation into view. */
  onStep: () => void;
  /** Alt is held: the matrix shows the gaps. */
  peek?: boolean;
}

/** The peek key as this computer names it. */
const PEEK_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt';

export default function ReferenceControl({ on, ranges, onChange, available, summary, onlyOutside, onOnlyOutside, onStep, peek }: ReferenceControlProps) {
  const outside = summary ? summary.above + summary.below : 0;
  const configured = Object.keys(ranges).length > 0;
  return (
    <div className="flex min-w-0 items-center gap-2">
      {(!available || configured) && (
        <Toggle
          variant="outline"
          size="sm"
          pressed={on && available}
          onPressedChange={onChange}
          disabled={!available}
          aria-label={t('Reference values')}
          title={available ? t('Compare with your ranges') : t('Reference values are for cash games')}
        >
          <Gauge aria-hidden />
          {t('Reference values')}
        </Toggle>
      )}
      {(available || configured) && <ReferenceEditor ranges={ranges} onSave={(next) => onChange(true, next)} />}
      {on && available && summary?.judged === 0 && (
        <span className="truncate text-xs text-muted-foreground">{t('No values for your selected stats in these hands')}</span>
      )}
      {on && available && summary && summary.judged > 0 && (
        <>
          {outside === 0 ? (
            <span className="truncate text-xs text-muted-foreground">{t('No clear gaps outside your ranges')}</span>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-control-sm px-1.5 text-xs text-foreground"
              onClick={onStep}
              title={t('Show the next one')}
            >
              <span className="size-1.5 rounded-pill bg-highlight" aria-hidden />
              {t('Outside the range: {n}', { n: outside })}
              <span className="text-muted-foreground">
                {t('{above} above · {below} below', { above: summary.above, below: summary.below })}
              </span>
            </Button>
          )}
          {summary.unsure > 0 && (
            <span className="truncate text-xs text-subtle-foreground" title={t('Outside the range, but the sample is too small to tell')}>
              {t('Can\'t tell yet: {n}', { n: summary.unsure })}
            </span>
          )}
          {outside > 0 && (
            <Toggle variant="outline" size="sm" pressed={onlyOutside} onPressedChange={onOnlyOutside}>
              {t('Only these')}
            </Toggle>
          )}
          <span
            className={cn('flex shrink-0 items-center gap-1.5 text-xs', peek ? 'text-highlight' : 'text-subtle-foreground')}
            title={t('Hold to see how far each number is outside your range')}
          >
            <kbd className={cn('rounded-sm border px-1 font-sans text-2xs', peek ? 'border-highlight' : 'border-border')}>{PEEK_KEY}</kbd>
            {t('hold for gaps')}
          </span>
        </>
      )}
    </div>
  );
}
