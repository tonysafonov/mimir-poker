/**
 * The frame's header (redesign trial A): the screen's name, the scope as one phrase whose parts
 * open their controls, one hand count with one reset; under it the situation as a path from all
 * hands (a click goes back to that step, × removes it and the spot steps after it), what this
 * screen leaves out, saved spots and the comparison. Fixed height: two rows on a screen the filter
 * applies to, one row elsewhere.
 */
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, Plus, RotateCcw, X } from 'lucide-react';
import FilterDialog from '@/components/reports/FilterDialog';
import { HeaderRowOutlet } from '@/components/shell/HeaderRow';
import SessionTypeSelect from '@/components/SessionTypeSelect';
import DatePeriodPopoverBody from '@/components/date-filter/DatePeriodPopoverBody';
import { Button } from '@/components/ui/button';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useFilterOptions } from '@/hooks/useFilterOptions';
import { grouped, handCount } from '@/lib/format';
import { pillLabel, pills, scopeStep } from '@/lib/modern/filter';
import { appliedChain, narrowingParts, notAppliedPart, stripScreen, type StripScreen } from '@/lib/modern/scope-strip';
import { MODERN_HOME, screenTitle } from '@/lib/screens';
import { spotQuery } from '@/lib/reports/queries';
import { periodLabel, periodOfStep, stepOfPeriod, type DatePeriod } from '@/lib/reports/steps';
import { handsOf } from '@/lib/session-type';
import { barPills, spotPillView } from '@/lib/spots/path';
import { searchWithPath } from '@/lib/spots/spot-path-state';
import { cn } from '@/lib/utils';
import { useModernFilter } from '../filter/FilterContext';
import CleanViewControl from './CleanViewControl';
import CompareControl from './CompareControl';
import HistoryButtons from './HistoryButtons';
import SavedSpotsMenu from './SavedSpotsMenu';
import TournamentStepsControl from './TournamentStepsControl';
import { t } from '@/lib/i18n';

/** A part of the scope phrase: plain text that opens its control. */
const CONTROL = 'h-7 gap-1 px-1.5 text-sm font-normal';
const SELECT = 'h-7 border-transparent bg-transparent px-1.5 text-sm shadow-none hover:bg-overlay-hover dark:bg-transparent dark:hover:bg-overlay-hover [&>svg]:hidden';
const ALL = '__all__';

function DateControl() {
  const { filter, setScope } = useModernFilter();
  const [open, setOpen] = useState(false);
  const current = periodOfStep(scopeStep(filter, 'date'));
  const apply = (p: DatePeriod) => {
    setOpen(false);
    setScope('date', stepOfPeriod(p));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className={CONTROL} aria-label={t('Date: {period}', { period: periodLabel(current) })}>
          {periodLabel(current)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-md flex-col gap-4 p-4">
        {open && <DatePeriodPopoverBody initial={current} allowLastSession onApply={apply} />}
      </PopoverContent>
    </Popover>
  );
}

/** Cash / Tournament: a change keeps the player and the scope, drops the situation (withSessionType). */
function SessionTypeControl() {
  const { sessionType, setSessionType } = useModernFilter();
  return (
    <SessionTypeSelect
      value={sessionType}
      onChange={setSessionType}
      className={SELECT}
    />
  );
}

function StakesControl() {
  const { filter, setScope } = useModernFilter();
  const { data } = useFilterOptions();
  const step = scopeStep(filter, 'stakes');
  const value = step?.v.length === 1 ? step.v[0] : step ? step.v.join(', ') : ALL;
  const list = data?.stakes ?? [];
  const options = value !== ALL && !list.includes(value) ? [value, ...list] : list;
  return (
    <Select value={value} onValueChange={(v) => setScope('stakes', v === ALL ? null : { k: 'stakes', v: [v] })}>
      <SelectTrigger size="sm" aria-label={t('Stakes')} className={SELECT}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('All stakes')}</SelectItem>
        {options.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/**
 * Format: fast-fold tables (GG Rush & Cash, PokerStars Zoom) or regular ones, the `mode` step. Hidden
 * while the player's cash hands are of one format and no format is picked (nothing to choose).
 */
function ModeControl({ dot }: { dot: ReactNode }) {
  const { filter, setScope } = useModernFilter();
  const { data } = useFilterOptions();
  const value = scopeStep(filter, 'mode')?.v ?? ALL;
  if (value === ALL && (data?.game_modes.length ?? 0) < 2) return null;
  return (
    <>
    <Select value={value} onValueChange={(v) => setScope('mode', v === ALL ? null : { k: 'mode', v: v as 'fast' | 'regular' })}>
      <SelectTrigger size="sm" aria-label={t('Format')} className={SELECT}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('All formats')}</SelectItem>
        <SelectItem value="fast">{t('Fast fold')}</SelectItem>
        <SelectItem value="regular">{t('Regular')}</SelectItem>
      </SelectContent>
    </Select>
    {dot}
    </>
  );
}


const Dot = () => <span aria-hidden className="text-subtle-foreground select-none">·</span>;

/** The one hand count: what this screen shows, of the session type's hands. */
function HandCount({ screen }: { screen: StripScreen }) {
  const { filter, query: barQuery, spotsQuery, sessionType, sessionCounts, cleanPills, reset } = useModernFilter();
  // the Spots tab reads the filter without the spot pill: the path there is its own
  const query = screen === 'spots' ? spotsQuery : barQuery;
  // the spot pill narrows every tab but Spots
  const pillOn = screen !== 'spots' && filter.spot !== undefined;
  const narrowed = narrowingParts(filter, cleanPills.length).length > 0 || pillOn;
  const spot = useQuery({
    ...spotQuery({ ...query, chain: appliedChain(screen, query.chain) }),
    placeholderData: keepPreviousData,
  });
  const total = sessionCounts ? handsOf(sessionCounts, sessionType) : null;
  const shown = spot.data?.hands ?? null;
  const text = !narrowed && total !== null
    ? handCount(total, grouped)
    : total !== null
      ? t('{shown} of {total}', { shown: shown === null ? '…' : grouped(shown), total: handCount(total, grouped) })
      : shown === null ? '…' : handCount(shown, grouped);
  return (
    <div className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
      <span className="tabular-nums" title={narrowed ? [...narrowingParts(filter, cleanPills.length), ...(pillOn && filter.spot ? [spotPillView(filter.spot.steps).label] : [])].join(' · ') : undefined}>{text}</span>
      {narrowed && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label={t('Reset filters')} onClick={reset}>
              <RotateCcw aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Reset filters')}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

/** A part of a map node's name: a click goes to that level (the deepest one is the node itself). */
interface CrumbLevel {
  label: string;
  title: string;
  onGo: () => void;
}

/**
 * One step of the situation path: a click goes back to it, × removes it. A map node's pill shows its
 * levels' names, each a button that goes up to that level ("SRP · Raiser · IP · BTN vs BB": a click
 * on "Raiser" opens SRP › As raiser). The name is cut only when the row runs out of room.
 */
function Crumb({ label, title, last, levels, onGo, onRemove }: {
  label: string; title?: string; last: boolean; levels?: CrumbLevel[]; onGo: () => void; onRemove: () => void;
}) {
  const go = 'min-w-0 truncate rounded-control px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <span className={cn('group inline-flex h-6 min-w-0 items-center rounded-control', last ? 'text-foreground' : 'text-muted-foreground')}>
      {levels ? (
        <span className="inline-flex min-w-0 items-center" title={title ?? label}>
          {levels.map((l, i) => (
            <span key={i} className="inline-flex min-w-0 items-center">
              {i > 0 && <span aria-hidden className="select-none text-subtle-foreground">·</span>}
              <button type="button" onClick={l.onGo} title={l.title} className={cn(go, 'px-0.5')}>
                {l.label}
              </button>
            </span>
          ))}
        </span>
      ) : (
        <button type="button" onClick={onGo} title={title ?? label} className={go}>
          {label}
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('Remove {label}', { label })}
        className={cn(
          'size-5 shrink-0 items-center justify-center rounded-pill text-subtle-foreground outline-none hover:bg-overlay-selected hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          last ? 'inline-flex' : 'hidden group-hover:inline-flex group-focus-within:inline-flex',
        )}
      >
        <X className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/** Row 2: the situation as a path from all hands, then what this screen leaves out, then the comparison. */
function SituationRow({ screen }: { screen: StripScreen }) {
  const { filter, query, workspaceId, sessionType, cleanPills, remove, truncate, setSteps, clear, sessionKept, setSessionKept, removeSpotPill } = useModernFilter();
  const navigate = useNavigate();
  const [dialogOpen, setDialogOpen] = useState(false);
  const list = pills(filter);
  // a spot handed over from the Spots tab: one pill; a click opens it there, where it doesn't apply
  const spotPill = filter.spot ? spotPillView(filter.spot.steps) : null;
  const spotSteps = filter.spot?.steps;
  const openSpotPill = () => spotSteps && navigate({ pathname: '/explore/spots', search: searchWithPath('', { branch: null, steps: spotSteps }, workspaceId) });
  const notApplied = notAppliedPart(screen, filter, query, sessionType, cleanPills.length);
  // a spot-map node's steps are one pill, each street's line one (lib/spots/path.ts)
  const parts = barPills(filter.steps, pillLabel);

  return (
    <div className="flex h-8 min-w-0 items-center gap-1 border-t border-border-subtle px-3 text-sm" aria-label={t('Situation')}>
      <nav aria-label={t('Situation')} className="flex min-w-0 items-center gap-0.5 overflow-hidden">
        {/* "All hands" before a lone spot pill would read as if nothing were filtered */}
        {(parts.length > 0 || !spotPill) && (
          <button
            type="button"
            onClick={clear}
            disabled={list.length === 0 && !spotPill}
            className={cn('h-6 shrink-0 rounded-control px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring', list.length === 0 && !spotPill ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {t('All hands')}
          </button>
        )}
        {parts.map(({ key, label, title, go, cut, levels }, i) => (
          <span key={key} className="inline-flex min-w-0 items-center">
            <ChevronRight className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
            <Crumb
              label={label}
              title={title}
              last={i === parts.length - 1}
              levels={levels?.map((l) => ({ label: l.label, title: l.title, onGo: () => setSteps(l.steps) }))}
              onGo={() => truncate(go)}
              onRemove={() => ('truncate' in cut ? truncate(cut.truncate) : remove(cut.remove, cut.part))}
            />
          </span>
        ))}
        {spotPill && (
          <span className={cn('inline-flex min-w-0 items-center', screen === 'spots' && 'opacity-60')}>
            {parts.length > 0 && <ChevronRight className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />}
            <Crumb
              label={spotPill.label}
              title={screen === 'spots'
                ? `${spotPill.title}\n${t('Not applied on Spots: the columns have their own path.')}`
                : `${spotPill.title}\n${t('Handed over from Spots. A click opens it there.')}`}
              last
              onGo={openSpotPill}
              onRemove={removeSpotPill}
            />
          </span>
        )}
      </nav>
      <Button variant="ghost" size="sm" className="h-6 shrink-0 gap-1 px-1.5 text-xs text-muted-foreground" onClick={() => setDialogOpen(true)}>
        <Plus className="size-3.5" aria-hidden />
        {t('Filter')}
      </Button>
      <TournamentStepsControl />
      <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
        {notApplied && <span className="text-xs text-subtle-foreground">{notApplied}</span>}
        {screen === 'review' && scopeStep(filter, 'session') && (
          <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground" aria-pressed={sessionKept} onClick={() => setSessionKept(!sessionKept)}>
            {sessionKept ? t('Session kept') : t('Keep this session')}
          </Button>
        )}
        <SavedSpotsMenu />
        <CompareControl />
      </div>
      <FilterDialog open={dialogOpen} onOpenChange={setDialogOpen} value={filter.steps} onApply={setSteps} />
    </div>
  );
}

/** Row 1 on a screen the filter applies to: the scope as a phrase, every part opens its control. */
function ScopePhrase() {
  const { filter, setScope } = useModernFilter();
  const session = scopeStep(filter, 'session');
  return (
    <div className="flex min-w-0 items-center gap-0.5 overflow-hidden">
      <SessionTypeControl />
      <Dot />
      <DateControl />
      <Dot />
      <StakesControl />
      <Dot />
      <ModeControl dot={<Dot />} />
      <CleanViewControl />
      {session && (
        <>
          <Dot />
          <Crumb label={pillLabel(session)} last onGo={() => undefined} onRemove={() => setScope('session', null)} />
        </>
      )}
    </div>
  );
}

/**
 * The frame's header: always the screen's name. On a screen the filter applies to, row 1 adds the
 * scope as a phrase and the one hand count with the one reset, and row 2 the situation as a path.
 * Home reads only the player; Databases and Settings read nothing, so they get the name alone, and a
 * page may fill row 2 with its own content (Settings: its groups and search; components/shell/HeaderRow).
 */
export default function ContextHeader({ aside }: { aside?: ReactNode }) {
  const { pathname, search } = useLocation();
  const screen = stripScreen(pathname, search);
  const home = pathname === MODERN_HOME;
  const title = screenTitle(pathname);

  return (
    <header className="shrink-0 border-b border-border">
      <div className="flex h-11 min-w-0 items-center gap-3 px-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <SidebarTrigger className="-ml-1 shrink-0 text-muted-foreground" />
          </TooltipTrigger>
          <TooltipContent>{t('Menu (⌘B)')}</TooltipContent>
        </Tooltip>
        <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
        <HistoryButtons />
        {title && <h1 className="shrink-0 text-base font-semibold text-foreground">{title}</h1>}
        {screen && <ScopePhrase />}
        {home && (
          <span className="truncate text-xs text-subtle-foreground">{t('Whole career: filters apply on the other tabs')}</span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {aside}
          {screen && <HandCount screen={screen} />}
        </div>
      </div>
      {screen ? <SituationRow screen={screen} /> : <HeaderRowOutlet />}
    </header>
  );
}
