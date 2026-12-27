/**
 * The Levels gear of a Spots column (docs/specs/MODERN-UI.md "Spots" › "Columns"): the levels the
 * Matchup column splits by, per branch and session type (`dimChoices`, lib/spots/tree.ts). The last
 * level gives the rows, the levels above it the section heads; the path re-resolves through its
 * steps, so a change lands on the same seats while that node still exists. Shown on the column's
 * hover or focus (SpotColumn's controls).
 */
import { Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { SessionType } from '@/lib/players/types';
import type { SpotDim, SpotView } from '@/lib/focus/types';
import { t } from '@/lib/i18n';
import { DIM_HINTS, DIM_LABELS, dimChoices, pickDims } from '@/lib/spots/tree';

export interface LevelsGearProps {
  view: SpotView;
  session: SessionType;
  /** The levels in use, in order. */
  dims: readonly SpotDim[];
  /** The user picked them (else the defaults): offer "Default levels". */
  custom: boolean;
  onChange: (dims: SpotDim[]) => void;
  onReset: () => void;
}

export function LevelsGear({ view, session, dims, custom, onChange, onReset }: LevelsGearProps) {
  const offered = dimChoices(view, session);
  const inUse = dims.map((d) => DIM_LABELS[d]).join(' › ');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={t('Levels')}
          title={inUse ? `${t('Levels')}: ${inUse}` : t('Levels')}
        >
          <Settings2 aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-auto max-w-sm flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          {t('The last level gives the rows, the levels above it the section heads, in the order shown by their numbers.')}
        </p>
        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          value={[...dims]}
          onValueChange={(v) => onChange(pickDims(v, offered))}
          aria-label={t('Levels of the tree')}
          className="flex-wrap"
        >
          {offered.map((d) => {
            const at = dims.indexOf(d);
            return (
              <ToggleGroupItem key={d} value={d} title={DIM_HINTS[d]} className="gap-1 px-2.5">
                {at >= 0 && <span aria-hidden className="text-2xs text-muted-foreground">{at + 1}</span>}
                {DIM_LABELS[d]}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {custom && <Button variant="ghost" size="sm" className="self-start" onClick={onReset}>{t('Default levels')}</Button>}
      </PopoverContent>
    </Popover>
  );
}
