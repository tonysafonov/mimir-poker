/**
 * What the Ranges grid's colours say, beside it: in the decision view a choice between every
 * decision side by side and one decision's share, with each decision's colour; in the money view the
 * profit colours; always what a faded cell means. Props only.
 */
import { t } from '@/lib/i18n';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { grouped } from '@/lib/format';
import { RANGE_CELL_MIN_HANDS, verbColor, type RangeLens } from '@/lib/ranges/decisions';
import { verbName, type Verb } from '@/lib/spots/decisions';

export type GridMode = 'decisions' | 'profit' | 'count';

export default function GridLegend({ mode, verbs, lens, onLens }: {
  mode: GridMode;
  /** The spot's decisions, in drawing order; empty without a decision. */
  verbs: readonly Verb[];
  lens: RangeLens;
  onLens: (lens: RangeLens) => void;
}) {
  return (
    <section aria-labelledby="ranges-legend-title" className="flex min-w-0 flex-col gap-2">
      <h2 id="ranges-legend-title" className="px-1 text-label font-medium tracking-wide text-muted-foreground uppercase">{t('Show')}</h2>
      {verbs.length > 0 && (
        <ToggleGroup
          type="single"
          variant="outline"
          value={lens}
          onValueChange={(v) => v && onLens(v as RangeLens)}
          aria-label={t('Decision shown')}
          className="self-start"
        >
          <ToggleGroupItem value="all" className="h-control px-3 text-xs">{t('All')}</ToggleGroupItem>
          {verbs.map((v) => (
            <ToggleGroupItem key={v} value={v} className="h-control gap-1.5 px-3 text-xs">
              <span aria-hidden className="size-2 rounded-cell" style={{ background: verbColor(v) }} />
              {verbName(v)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <p className="px-1 text-xs text-muted-foreground">
        {mode === 'count'
          ? t('Shade: how often the hand was dealt here, against its share of all starting hands. The number is its hands.')
          : mode === 'profit'
            ? (lens === 'all'
              ? t('Profit per hand of all the decisions with it, in bb: green above zero, red below. Action Profit counts what a decision won against folding.')
              : lens === 'fold'
                ? t('A fold is the zero line: Action Profit counts what a decision won against folding.')
                : t('Profit per hand of this decision with it, in bb: green above zero, red below.'))
            : lens === 'all'
              ? t('Each decision is a band as wide as its share, the most aggressive at the left. An empty part had no decision of yours.')
              : t('The fill rises with the share of this decision; the number is that share.')}
      </p>
      {mode !== 'count' && (
        <p className="px-1 text-xs text-muted-foreground">{t('Faded: under {n} hands, too few to read.', { n: grouped(RANGE_CELL_MIN_HANDS) })}</p>
      )}
    </section>
  );
}
