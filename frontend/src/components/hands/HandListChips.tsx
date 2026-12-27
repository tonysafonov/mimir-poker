import { t, tc } from '@/lib/i18n';
/**
 * The chips above the Hands tab's list (model: lib/hands/list-chips.ts): VPIP, Saw flop, Known
 * cards (a picked player only) and Marked with its count; with Marked on, the tag chips and the
 * marked hands' file actions follow. When a chip narrows the list, the row ends with how many
 * hands are listed, so the header's count (the filter's) and the list never disagree silently.
 */
import type { ReactNode } from 'react';
import { Star } from 'lucide-react';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { count, grouped, handCount } from '@/lib/format';
import { LIST_CHIPS, type ListChips } from '@/lib/hands/list-chips';
import { cn } from '@/lib/utils';

const CHIP = 'h-control-sm rounded-pill px-2.5 text-xs data-[state=on]:border-primary data-[state=on]:bg-selection data-[state=on]:text-foreground';

export default function HandListChips({ chips, onChips, opponent, marked, onMarked, markedTotal, listed, narrowed, markedExtra, className }: {
  chips: ListChips;
  onChips: (patch: Partial<ListChips>) => void;
  /** A player is picked: Known cards applies. */
  opponent: boolean;
  marked: boolean;
  onMarked: (on: boolean) => void;
  /** Marked hands of the filter (undefined while counting). */
  markedTotal: number | undefined;
  /** Hands the list holds (undefined while loading). */
  listed: number | undefined;
  /** A chip narrows the list: say how many it holds. */
  narrowed: boolean;
  /** Tag chips and file actions, shown while Marked is on. */
  markedExtra?: ReactNode;
  className?: string;
}) {
  return (
    <div role="toolbar" aria-label={t('List chips')} className={cn('flex flex-wrap items-center gap-1', className)}>
      {LIST_CHIPS.filter((c) => !c.opponent || opponent).map((c) => (
        <Tooltip key={c.id}>
          <TooltipTrigger asChild>
            <span>
              <Toggle size="sm" variant="outline" pressed={chips[c.id]} onPressedChange={(on) => onChips({ [c.id]: on })} className={CHIP}>
                {c.label}
              </Toggle>
            </span>
          </TooltipTrigger>
          <TooltipContent>{c.hint}</TooltipContent>
        </Tooltip>
      ))}
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      <Toggle size="sm" variant="outline" pressed={marked} onPressedChange={onMarked} className={cn(CHIP, 'gap-1.5')}>
        <Star aria-hidden className={cn('size-3.5', marked && 'fill-current text-highlight')} />
        {tc('list chip', 'Marked')}
        {markedTotal !== undefined && <span className="text-sample tabular-nums">{count(markedTotal)}</span>}
      </Toggle>
      {marked && markedExtra}
      {narrowed && listed !== undefined && (
        <span className="ml-auto pl-2 text-xs text-muted-foreground tabular-nums">{t('{hands} listed', { hands: handCount(listed, grouped) })}</span>
      )}
    </div>
  );
}
