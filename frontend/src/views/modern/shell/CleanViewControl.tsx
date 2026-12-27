/**
 * The filter bar's clean view control: takes out the hands that distort a stat, by what each
 * format means by that. Tournaments: deep stacks, with the cap a choice (where the deep part ends
 * depends on the structure). Cash: who was at the table, and heads-up hands. Both: a date window,
 * which is the filter's date step and shows in the date control.
 *
 * Every field shows as a pill in the bar (`cleanPills`), so a number is never silently narrowed.
 * A picked session keeps applying under a date window, as it does under the date control. Not
 * checked against Hand2Note: chosen.
 */
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { pillLabel, scopeStep } from '@/lib/modern/filter';
import { cn } from '@/lib/utils';
import { NO_HEADS_UP_LABEL, vsLabel } from '@/lib/reports/steps';
import type { VsKind } from '@/lib/reports/types';
import { useModernFilter } from '../filter/FilterContext';
import { CLEAN_WINDOW_DAYS, WINDOW_ALL, WINDOW_LAST_DAYS, checkpointWindow, stackChoices, windowStep, windowValue } from '@/lib/modern/clean';
import { t } from '@/lib/i18n';

const NONE = 'none';
const VS_KINDS: readonly VsKind[] = ['regs', 'fish'];
const HEADING = 'text-label font-normal text-muted-foreground';

/** Keeps the menu open: a view is often several picks, and each shows in the bar as it lands. */
const stay = (e: Event) => e.preventDefault();

function TournamentFields() {
  const { filter, setClean } = useModernFilter();
  const cap = filter.clean?.tournament?.max_stack_bb;
  return (
    <>
      <DropdownMenuLabel className={HEADING}>{t('Starting stack')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={cap === undefined ? NONE : String(cap)} onValueChange={(v) => setClean('max_stack_bb', v === NONE ? null : Number(v))}>
        <DropdownMenuRadioItem value={NONE} onSelect={stay}>{t('Any stack')}</DropdownMenuRadioItem>
        {stackChoices(cap).map((bb) => (
          <DropdownMenuRadioItem key={bb} value={String(bb)} onSelect={stay}>{t('Up to {bb} bb', { bb })}</DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

function CashFields() {
  const { filter, setClean } = useModernFilter();
  const { vs, no_hu: noHeadsUp } = filter.clean?.cash ?? {};
  return (
    <>
      <DropdownMenuLabel className={HEADING}>{t('Opponents')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={vs ?? NONE} onValueChange={(v) => setClean('vs', v === NONE ? null : (v as VsKind))}>
        <DropdownMenuRadioItem value={NONE} onSelect={stay}>{t('Any table')}</DropdownMenuRadioItem>
        {VS_KINDS.map((kind) => (
          <DropdownMenuRadioItem key={kind} value={kind} onSelect={stay}>{vsLabel(kind)}</DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={noHeadsUp === true} onCheckedChange={(on) => setClean('no_hu', on ? true : null)} onSelect={stay}>
        {NO_HEADS_UP_LABEL}
      </DropdownMenuCheckboxItem>
    </>
  );
}

function DateWindow() {
  const { filter, setScope } = useModernFilter();
  const { checkpoints } = useWorkspace();
  const value = windowValue(scopeStep(filter, 'date'), checkpoints);
  const pick = (v: string) => setScope('date', windowStep(v, checkpoints));
  const point = checkpoints.find((p) => checkpointWindow(p) === value);
  return (
    <>
      <DropdownMenuLabel className={HEADING}>{t('Date window')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={pick}>
        <DropdownMenuRadioItem value={WINDOW_ALL} onSelect={stay}>{t('All Time')}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value={WINDOW_LAST_DAYS} onSelect={stay}>{t('Last {days} days', { days: CLEAN_WINDOW_DAYS })}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger inset disabled={checkpoints.length === 0}>
          <span className="truncate">{point ? t('Since {name}', { name: point.name }) : t('Since a checkpoint')}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-h-72 max-w-64 overflow-y-auto">
          <DropdownMenuRadioGroup value={value} onValueChange={pick}>
            {checkpoints.map((p) => (
              <DropdownMenuRadioItem key={p.id} value={checkpointWindow(p)} onSelect={stay}>
                <span className="truncate">{p.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

export default function CleanViewControl() {
  const { sessionType, cleanPills } = useModernFilter();
  const active = cleanPills.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn('h-7 min-w-0 max-w-72 gap-1 px-1.5 text-sm font-normal', active === 0 && 'text-subtle-foreground')}
          aria-label={active > 0 ? t('Clean view: {n} on', { n: active }) : t('Clean view: off')}
        >
          <span className="truncate">{active > 0 ? cleanPills.map((p) => pillLabel(p.step)).join(', ') : t('Clean view')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {sessionType === 'tournament' ? <TournamentFields /> : <CashFields />}
        <DropdownMenuSeparator />
        <DateWindow />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
