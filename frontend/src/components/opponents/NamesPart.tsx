/**
 * The Field tab's Names part (docs/specs/FIELD.md §14): the names in the filter's hands (the
 * `players` split of the whole chain) with their class (Fish / Reg / No type), newest note and sample, and one
 * name's panel (OpponentPanel). Rendered by the frame when `view=names`, with `NamesPartProps`
 * (lib/opponents/blocks.ts); the panel follows the URL's `player`, and `note=add` opens its note
 * editor once.
 *
 * - The GG line once at the top of the part; on rooms whose names don't last the list starts
 *   folded (v1), the panel opens anyway.
 * - Over `OPPONENT_SPLIT_MAX_HANDS` hands the list is not read: v1's line, Today / This week (set
 *   the filter's date scope through `onDateScope`) and Find any player….
 * - The type filter: All, Reg, Fish, No type, on the client (`row.player.cohort`, the class as the
 *   Field counts it); an older backend without cohorts filters Reg / Fish by `reg` and says short
 *   names may show as Fish.
 * - Tournaments: "Fish and Reg from cash hands." once above the list.
 * - The panel sits beside the list from `xl`, in a Sheet below it.
 */
import { useDeferredValue, useLayoutEffect, useRef, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronDown, ChevronUp, Search } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import PlayerDialog from '@/components/reports/PlayerDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { getHeroes } from '@/lib/api';
import { grouped, plural } from '@/lib/format';
import type { NamesPartProps } from '@/lib/opponents/blocks';
import {
  TOURNAMENT_MARKERS_LINE, dateScopeStep, filterOpponents, isNameFilter, listReadable, loadErrorWords, nameFilterHint, nameFilterItems,
  namesFoldedByDefault, namesGgLine, notReadableLine, resolveNameFilter, rowsOfSplit, sampleCounts, splitRowsUntyped, splitRowsWithoutCohort,
  unstableRooms, type DateScope, type NameFilter, type OpponentRow,
} from '@/lib/opponents/model';
import { getPlayerIds } from '@/lib/players/api';
import type { PlayerTarget } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';
import { spotQuery, splitQuery } from '@/lib/reports/queries';
import type { SplitColumn } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { OpponentList } from './OpponentList';
import OpponentPanel, { PanelBody } from './OpponentPanel';

const NO_COLUMNS: SplitColumn[] = [];
const NO_ROWS: OpponentRow[] = [];

/** From here the panel sits beside the list (Tailwind's `xl`); below it opens as a Sheet. */
const WIDE_QUERY = '(min-width: 1280px)';

function subscribeWide(onChange: () => void) {
  const mql = window.matchMedia(WIDE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
}

/** The nearest ancestor that scrolls vertically (the shell's main area); null = the viewport. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === 'auto' || overflowY === 'scroll') return p;
  }
  return null;
}

/**
 * The list-and-panel row's height: what is left of the scrolling area below the row's top (the
 * tabs, the GG line, the heading), so the page itself never scrolls together with the list and
 * the panel. Recomputed when the area resizes or the lines above change (`dep`).
 */
function useFillHeight(on: boolean, dep: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const parent = scrollParent(el);
    const measure = () => {
      const area = parent ?? document.documentElement;
      const areaTop = parent ? parent.getBoundingClientRect().top : 0;
      const top = el.getBoundingClientRect().top - areaTop + area.scrollTop;
      const padBottom = parent ? parseFloat(getComputedStyle(parent).paddingBottom) || 0 : 0;
      setHeight(Math.max(320, Math.floor(area.clientHeight - top - padBottom - 8)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(parent ?? document.documentElement);
    return () => ro.disconnect();
  }, [on, dep]);
  return { ref, height };
}

function Section({ title, meta, actions, children }: { title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 pl-1">
        <h3 className="text-label font-medium text-muted-foreground uppercase">{title}</h3>
        {meta && <span className="text-xs text-subtle-foreground">{meta}</span>}
        {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export default function NamesPart({
  query, sessionType, fieldParams, field, playerId, onPlayer, noteAdd, onNoteAddDone, onFilter, onDateScope, onClearFilters, onReport, onHisNumbers,
}: NamesPartProps) {
  const workspaceId = query.workspace_id;
  const wide = useWide();
  const spot = useQuery({ ...spotQuery(query), placeholderData: keepPreviousData });
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000 });
  const minHands = field?.type_rule.min_hands ?? null;

  // The rooms of the target's hands (the field's scope), else the hero's rooms while it loads
  const sites = useMemo(
    () => (field ? field.scope.rooms.map((r) => r.name) : heroes.data?.accounts.map((a) => a.site_name) ?? []),
    [field, heroes.data],
  );
  const rooms = useMemo(() => unstableRooms(sites), [sites]);
  const ggLine = namesGgLine(rooms);

  const [searchText, setSearchText] = useState('');
  const search = useDeferredValue(searchText.trim());
  const [filterChoice, setFilter] = useState<NameFilter>('all');
  const [namesOpen, setNamesOpen] = useState<boolean | null>(null);
  const [finding, setFinding] = useState(false);
  const hands = spot.data?.hands;
  const readable = hands !== undefined && listReadable(hands);
  // Folded by default only where it can't help: a room that hides names AND a filter too big to
  // read. A filter narrow enough (a session from Review's See the names, a day) opens at once, as
  // the link promises. Until the rooms are known the list waits folded.
  const open = namesOpen ?? (readable || (!field && heroes.isPending ? false : !namesFoldedByDefault(sites)));

  const split = useQuery({ ...splitQuery('players', query), enabled: open && readable && (hands ?? 0) > 0, placeholderData: keepPreviousData });
  const data = split.data?.type === 'players' ? split.data : undefined;
  const untyped = data !== undefined && splitRowsUntyped(data.rows);
  const withoutCohort = data !== undefined && splitRowsWithoutCohort(data.rows);
  const session = sessionType === 'tournament' ? sessionType : undefined;
  const regs = useQuery({
    queryKey: queryKeys.players.lookup({ workspace_id: workspaceId, part: 'regs', session_type: session }),
    // Only for a server whose split rows don't say their type
    queryFn: ({ signal }) => getPlayerIds(workspaceId, { session, min_hands: 0, filter: { reg: true } }, signal),
    enabled: untyped,
    staleTime: 60_000,
  });
  const rows = useMemo(() => (data ? rowsOfSplit(data.rows, regs.data, sessionType) : NO_ROWS), [data, regs.data, sessionType]);
  const filterItems = useMemo(() => nameFilterItems(), []);
  const filter = resolveNameFilter(filterChoice, filterItems);
  const pickedFilter = filterItems.find((i) => i.value === filter) ?? null;
  const shown = useMemo(() => filterOpponents(rows, search, filter), [rows, search, filter]);
  const selected = useMemo(() => (playerId !== null ? [String(playerId)] : []), [playerId]);
  const pickedRow = playerId !== null ? rows.find((r) => r.id === playerId) ?? null : null;
  const { total: names, readable: readableNames } = sampleCounts(rows);

  const setScope = (scope: DateScope) => {
    const step = dateScopeStep(scope);
    if (step) onDateScope(step);
  };
  // A player found in the dialog opens in the panel; an alias or a selection becomes the reported
  // target (a panel is one name). Not checked against Hand2Note: chosen.
  const findPlayer = (p: PlayerTarget) => {
    setFinding(false);
    if (p.kind === 'player') onPlayer(p.id);
    else onReport(p);
  };

  const panelProps = playerId !== null ? {
    playerId,
    row: pickedRow,
    listLoaded: data !== undefined && open && readable,
    workspaceId,
    sessionType,
    fieldParams,
    minHands,
    addNote: noteAdd,
    // The URL's note=add is dropped once the panel's add box is open (it may mount a render later, in a Sheet)
    onAddOpened: onNoteAddDone,
    onClose: () => onPlayer(null),
    onFilter,
    onReport,
    onHisNumbers,
  } : null;

  let list: ReactNode;
  if (spot.isError && hands === undefined) {
    list = (
      <div className="flex flex-wrap items-center gap-2 pl-1 text-sm text-muted-foreground">
        <span>{loadErrorWords(spot.error)}</span>
        <Button variant="outline" size="sm" onClick={() => void spot.refetch()}>{t('Try again')}</Button>
      </div>
    );
  } else if (hands === undefined) {
    list = <Skeleton className="h-80 rounded-card" aria-busy />;
  } else if (hands === 0) {
    list = <EmptyState variant="no-match" onClearFilters={onClearFilters} message={t('No hands match the filter, so there are no opponents to read.')} />;
  } else if (!open) {
    list = (
      <div className="flex flex-wrap items-center gap-2 pl-1 text-sm text-muted-foreground">
        <span>{t('The list is folded: names here last a session or two.')}</span>
        <Button variant="outline" size="sm" onClick={() => setNamesOpen(true)}><ChevronDown aria-hidden />{t('Show names')}</Button>
      </div>
    );
  } else if (!readable) {
    list = (
      <div className="flex flex-col items-start gap-2 pl-1">
        <p className="text-sm text-muted-foreground">{notReadableLine(hands)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setScope('lastsession')}><CalendarDays aria-hidden />{t('Last session')}</Button>
          <Button variant="outline" size="sm" onClick={() => setScope('today')}><CalendarDays aria-hidden />{t('Today')}</Button>
          <Button variant="outline" size="sm" onClick={() => setScope('week')}><CalendarDays aria-hidden />{t('This week')}</Button>
        </div>
      </div>
    );
  } else {
    list = (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label={t('Search opponents')} placeholder={t('Search names')} className="h-control w-56" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
          <Select value={filter} onValueChange={(v) => { if (isNameFilter(v)) setFilter(v); }}>
            <SelectTrigger size="sm" className="w-40" aria-label={t('Player type')} title={nameFilterHint(withoutCohort, minHands)}>
              {/* The trigger shows the choice's swatch and name, not the item's hint */}
              <SelectValue>
                {pickedFilter && (
                  <span className="flex min-w-0 items-center gap-2">
                    {pickedFilter.dot && <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', pickedFilter.dot)} />}
                    <span className="truncate">{pickedFilter.label}</span>
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {filterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.dot && <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', item.dot)} />}
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {withoutCohort && <span className="text-xs text-subtle-foreground">{nameFilterHint(true, minHands)}</span>}
        </div>
        <OpponentList
          rows={shown}
          columns={data?.columns ?? NO_COLUMNS}
          sessionType={sessionType}
          minHands={minHands}
          loading={split.isFetching}
          error={split.isError ? `${t("Couldn't load the names.")} ${loadErrorWords(split.error)}` : null}
          empty={rows.length > 0 ? t('No name matches.') : t('No opponents in these hands.')}
          selected={selected}
          onPick={(row) => onPlayer(row.id)}
        />
      </div>
    );
  }

  const besideList = wide && panelProps !== null;
  const fills = (readable && open) || besideList;
  const { ref: fillRef, height: fillHeight } = useFillHeight(fills, `${ggLine ?? ''}|${sessionType}`);

  return (
    <div className="flex flex-col gap-block">
      {(ggLine || sessionType === 'tournament') && (
        <div className="flex flex-col gap-0.5 pl-1 text-xs text-muted-foreground">
          {ggLine && <p>{ggLine}</p>}
          {sessionType === 'tournament' && <p>{TOURNAMENT_MARKERS_LINE}</p>}
        </div>
      )}
      <Section
        title={t('Names')}
        meta={open && data ? t('{names} {word} in these hands, {readable} with a sample worth reading', { names: grouped(names), word: plural(names, 'name', 'names'), readable: grouped(readableNames) }) : undefined}
        actions={(
          <>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setFinding(true)}>
              <Search aria-hidden />{t('Find any player…')}
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" aria-expanded={open} onClick={() => setNamesOpen(!open)}>
              {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
              {open ? t('Hide names') : t('Show names')}
            </Button>
          </>
        )}
      >
        {(list !== null || besideList) && (
          <div
            ref={fillRef}
            className={cn('flex gap-4', fills ? 'min-h-80' : '')}
            style={fills && fillHeight !== null ? { height: fillHeight } : undefined}
          >
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">{list}</div>
            {besideList && panelProps && <OpponentPanel key={panelProps.playerId} {...panelProps} />}
          </div>
        )}
      </Section>
      {!wide && (
        <Sheet open={panelProps !== null} onOpenChange={(o) => { if (!o) onPlayer(null); }}>
          <SheetContent side="right" showCloseButton={false} className="w-full overflow-y-auto p-3 sm:max-w-lg">
            <SheetHeader className="sr-only">
              <SheetTitle>{pickedRow?.name ?? t('Opponent')}</SheetTitle>
              <SheetDescription>{t('One name: class, notes, numbers next to the field.')}</SheetDescription>
            </SheetHeader>
            {panelProps && <PanelBody key={panelProps.playerId} {...panelProps} />}
          </SheetContent>
        </Sheet>
      )}
      <PlayerDialog open={finding} onOpenChange={setFinding} onSelect={findPlayer} sessionType={sessionType} />
    </div>
  );
}
