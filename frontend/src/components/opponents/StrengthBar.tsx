/**
 * What shown hands were, as one stacked bar of the strength groups' shares (docs/specs/FIELD.md
 * §9.3, §9.4; also the Names panel's sizes, §14.6). Colours are the hand-value tokens
 * (`strengthColor` → `hvColor`), neutral about whether a play was right. The tooltip lists each
 * group with its count, share and 95% interval, and the categories under it when `cats` is given.
 * Under `SHOWDOWN_MIN_SHOWN` shown hands the bar is replaced by the counts. Props only.
 */
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { grouped } from '@/lib/format';
import { st, t } from '@/lib/i18n';
import {
  categoriesByGroup,
  groupsOn,
  pctWithBand,
  strengthColor,
  strengthCountsText,
  strengthReadable,
  strengthShares,
  STRENGTH_GROUP_WORDS,
} from '@/lib/opponents/strength';
import type { StrengthGroup } from '@/lib/opponents/types';
import { cn } from '@/lib/utils';

export interface StrengthBarProps {
  /** Shown hands per group (adds up to `shown`); a missing group counts 0. */
  groups: Partial<Record<StrengthGroup, number>>;
  /** Shown hands. */
  shown: number;
  /** Shown hands per hand-value category (`ShowdownCell.cats`), for the tooltip; optional. */
  cats?: Record<string, number>;
  /** A thinner bar and smaller count text, for dense tables. */
  compact?: boolean;
  /** The bet's street: the tooltip leaves out a group that can't occur there (no draw on the river). */
  street?: 'flop' | 'turn' | 'river';
  className?: string;
}

/**
 * The key of the bars' colours (§9.4): each group's swatch and name, in bar order, so the bars read
 * without hovering. `street` leaves out a group that can't occur there.
 */
export function StrengthLegend({ street, className }: { street?: 'flop' | 'turn' | 'river'; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground', className)} aria-label={t('Colours of the bars')}>
      {groupsOn(street).map((g) => (
        <li key={g} className="flex items-center gap-1">
          <span aria-hidden className="inline-block size-2 shrink-0 rounded-pill" style={{ background: strengthColor(g) }} />
          {STRENGTH_GROUP_WORDS[g]}
        </li>
      ))}
    </ul>
  );
}

export default function StrengthBar({ groups, shown, cats, compact = false, street, className }: StrengthBarProps) {
  if (!strengthReadable(shown)) {
    return (
      <span
        className={cn('block min-w-0 leading-tight text-subtle-foreground', compact ? 'text-2xs' : 'text-xs', className)}
        title={t('Too few shown hands to draw ({n}).', { n: grouped(shown) })}
      >
        {strengthCountsText(groups)}
      </span>
    );
  }
  const possible = groupsOn(street);
  // A group that can't occur on the street is left out of the list, unless (oddly) it has hands
  const shares = strengthShares(groups, shown).filter((s) => s.count > 0 || possible.includes(s.group));
  const byGroup = cats ? categoriesByGroup(cats) : null;
  const label = shares
    .filter((s) => s.count > 0 && s.share !== null)
    .map((s) => `${STRENGTH_GROUP_WORDS[s.group]} ${pctWithBand(s.share ?? 0, s.ci)}`)
    .join('; ');
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            role="img"
            tabIndex={0}
            aria-label={label}
            className={cn(
              'flex w-full min-w-0 overflow-hidden rounded-cell bg-surface-sunken outline-none focus-visible:ring-2 focus-visible:ring-ring',
              compact ? 'h-2' : 'h-3',
              className,
            )}
          >
            {shares.map((s) => (s.count > 0 ? (
              <span
                key={s.group}
                className="h-full min-w-px"
                style={{ width: `${(s.count / shown) * 100}%`, background: strengthColor(s.group) }}
              />
            ) : null))}
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm">
          <p className="pb-1 text-xs text-muted-foreground">{t('{n} shown hands; 95% interval in brackets', { n: grouped(shown) })}</p>
          <ul className="flex flex-col gap-1">
            {shares.map((s) => (
              <li key={s.group} className="flex flex-col text-xs tabular-nums">
                <span className="flex items-baseline gap-2">
                  <span aria-hidden className="inline-block size-2 shrink-0 self-center rounded-pill" style={{ background: strengthColor(s.group) }} />
                  <span className={cn('min-w-0 flex-1', s.count === 0 && 'text-subtle-foreground')}>{STRENGTH_GROUP_WORDS[s.group]}</span>
                  <span className={s.count === 0 ? 'text-subtle-foreground' : undefined}>{grouped(s.count)}</span>
                  <span className="w-28 text-right text-muted-foreground">{s.share === null ? '--' : pctWithBand(s.share, s.ci)}</span>
                </span>
                {byGroup && byGroup[s.group].length > 0 && (
                  <span className="pl-4 text-2xs text-muted-foreground">
                    {byGroup[s.group].map((c) => `${st(c.label)} ${grouped(c.count)}`).join(' · ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
