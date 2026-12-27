/**
 * Field tab, the cohort switch (FIELD.md §2.3, §3.1, §3.4): All opponents / Fish / Regs / No type,
 * each with the tooltip that says how it is counted (the players' classes: set by hand, the user's
 * Fish / Reg rules, the reg rule); a disabled choice says why. Under it the chosen cohort's counts
 * and the "How these are counted" tooltip. Model: lib/opponents/cohort.ts. Props only (the frame
 * owns the stored choice).
 */
import { Info } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { countsText, groupOf, howCounted, isCohortKey, switchItems } from '@/lib/opponents/cohort';
import type { CohortKey, FieldResponse } from '@/lib/opponents/types';
import { t } from '@/lib/i18n';

export interface CohortSwitchProps {
  /** The A side's field: the counts and the disabled states. */
  field: FieldResponse;
  /** The cohort in effect (after the frame's fallbacks). */
  cohort: CohortKey;
  onCohort: (key: CohortKey) => void;
  /** The target's name when it is not the hero (§2.8). */
  targetName: string | null;
}

export default function CohortSwitch({ field, cohort, onCohort, targetName }: CohortSwitchProps) {
  const items = switchItems(field);
  const pick = (value: string) => {
    // a second click on the shown choice keeps it
    if (value && isCohortKey(value)) onCohort(value);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" variant="outline" size="sm" spacing={1} value={cohort} onValueChange={pick} aria-label={t('Which opponents')}>
          {items.map((item) => (
            <Tooltip key={item.choice}>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <ToggleGroupItem value={item.choice} disabled={item.disabled !== null} className="px-3">
                    {item.label}
                  </ToggleGroupItem>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{item.disabled ?? item.hint}</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        <Tooltip>
          <TooltipTrigger type="button" className="inline-flex items-center gap-1 rounded-control text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <Info aria-hidden className="size-3.5" />
            {t('How these are counted')}
          </TooltipTrigger>
          <TooltipContent className="max-w-sm">{howCounted(targetName)}</TooltipContent>
        </Tooltip>
      </div>
      <p className="pl-1 text-xs text-muted-foreground tabular-nums">{countsText(groupOf(field, cohort))}</p>
    </div>
  );
}
