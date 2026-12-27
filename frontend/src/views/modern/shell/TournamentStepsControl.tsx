/**
 * The tournament steps of the situation row: whether the player covers the raiser, and bounty or
 * no bounty. Both are ordinary steps, so they show as pills and reach every tab that takes them.
 * Tournament hands only: a cash hand has no bounty, and stacks don't decide a cash hand's play.
 */
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { bountyLabel, coveringLabel } from '@/lib/reports/steps';
import type { BountyKind, CoveringSide, Step } from '@/lib/reports/types';
import { useModernFilter } from '../filter/FilterContext';
import { t } from '@/lib/i18n';

const ANY = 'any';
const COVERING: readonly CoveringSide[] = ['covers', 'covered'];
const BOUNTY: readonly BountyKind[] = ['bounty', 'no_bounty'];

export default function TournamentStepsControl() {
  const { filter, sessionType, push, remove } = useModernFilter();
  if (sessionType !== 'tournament') return null;

  const stepOf = (k: 'covering' | 'bounty') => filter.steps.findIndex((s) => s.k === k);
  const valueOf = (k: 'covering' | 'bounty') => {
    const step = filter.steps[stepOf(k)];
    return step?.k === k ? step.v : ANY;
  };
  const set = (k: 'covering' | 'bounty', value: string) => {
    if (value !== ANY) push({ k, v: value } as Step);
    else if (stepOf(k) >= 0) remove(stepOf(k));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground">
          {t('Stacks and bounty')}
          <ChevronDown className="size-3.5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{t('Against the first raise')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={valueOf('covering')} onValueChange={(v) => set('covering', v)}>
          <DropdownMenuRadioItem value={ANY}>{t('Any stack')}</DropdownMenuRadioItem>
          {COVERING.map((v) => <DropdownMenuRadioItem key={v} value={v}>{coveringLabel(v)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('Tournament')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={valueOf('bounty')} onValueChange={(v) => set('bounty', v)}>
          <DropdownMenuRadioItem value={ANY}>{t('Any format')}</DropdownMenuRadioItem>
          {BOUNTY.map((v) => <DropdownMenuRadioItem key={v} value={v}>{bountyLabel(v)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
