import { t } from '@/lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateNameData } from '@/lib/players/notes-api';
import { Plus, Redo2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { getHeroes, getPlayers, getSites, updatePlayerNotes, type PlayerFilterParams } from '@/lib/api';
import { PLAYER_CLASSES } from '@/lib/config/types';
import { classDot } from '@/lib/players/class-colors';
import { cn } from '@/lib/utils';
import { cashSymbol, count, formatMoney, formatNumber, grouped, plural } from '@/lib/format';
import { getAliasTargets, getPlayerIds } from '@/lib/players/api';
import {
  EMPTY_BASE_FILTER, baseFilterParams, foundSummary, historyOf, isBaseFilterSet, pushHistory, rangeSections, redoHistory, undoHistory,
  type BaseFilterDraft, type History, type RangeKey,
} from '@/lib/players/base-filter';
import { DEFAULT_SORT, pickerRows, serverSearch, serverSortBy, type PickerSort, type PickerPlayer, type PickerRow } from '@/lib/players/picker';
import { aliasTarget, playersTarget } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import SessionTypeSelect from '@/components/SessionTypeSelect';
import {
  applyIds, canReturnIgnored, footerButtons, ignorePlayer, NO_IGNORED, returnIgnored, type IgnoredIds,
} from '@/lib/players/multi-select';
import AliasDialog from '@/components/configuration/AliasDialog';
import { queryKeys } from '@/lib/query-keys';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Button } from '@/components/ui/button';
import { createDataGridColumns, DataGrid, statCell, type GridSorting } from '@/components/ui/data-grid';
import { ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { markerName } from '@/lib/config/marker-name';

/** What the dialog picks: a player or an alias (lib/players/types.ts). */
export type PickedPlayer = PlayerTarget;

interface PlayerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `session`: the dialog's session type when it shows the select (`sessionType` given). */
  onSelect: (target: PlayerTarget, session?: SessionType) => void;
  /**
   * The screen's session type: shows Hand2Note's Cash / Tournament select in the header; the lists
   * count that type's hands and a pick reports it back. Omitted = no select, cash hands.
   */
  sessionType?: SessionType;
  /**
   * Show the Multiple Players tab (on for Reports, off for
   * Sessions, as in Hand2Note). A pick there is an unnamed multi-select (lib/players/types.ts `players`).
   */
  allowMultiple?: boolean;
}

/**
 * The players endpoint's rows as picker players (hero accounts flagged, site filled in). `filter` /
 * `minHands`: the Multiple Players tab's player base filter.
 */
function usePickerPlayers(session: SessionType, q: string, sort: PickerSort, filter?: PlayerFilterParams, minHands?: number) {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  // The endpoint applies Hand2Note's search rule over every player (pickerRows checks it again)
  const params = {
    search: serverSearch(q), sort_by: serverSortBy(sort.id), sort_dir: sort.desc ? 'desc' : 'asc', per_page: 100,
    ...(session === 'tournament' ? { session_type: session } : {}),
    ...(filter && Object.keys(filter).length > 0 ? { filter } : {}),
    // Hand2Note lists every player with at least one hand (the endpoint's default of 20 hid the rest)
    min_hands: minHands ?? 1,
  };
  const players = useQuery({
    queryKey: queryKeys.players.list({ ...params, ws: activeWorkspaceId, picker: true }),
    queryFn: ({ signal }) => getPlayers(params, signal),
    placeholderData: (p) => p,
    ...HEAVY_QUERY,
  });
  const heroes = useQuery({ queryKey: queryKeys.heroes(activeWorkspaceId), queryFn: () => getHeroes(activeWorkspaceId), staleTime: 60_000 });
  const list = useMemo<PickerPlayer[]>(() => {
    const accounts = heroes.data?.accounts ?? [];
    const fallbackSite = heroes.data?.active?.site_name ?? activeWorkspace?.hero_site ?? '';
    return (players.data?.players ?? []).map((p) => {
      const acc = accounts.find((a) => a.username === p.username);
      return {
        id: p.id, username: p.username, site: p.site ?? acc?.site_name ?? fallbackSite, hands: p.hands,
        vpip: p.vpip, pfr: p.pfr, last_seen: p.last_seen, hero: !!acc, marker: p.marker ?? null,
        currency: p.currency, won_ev: p.won_ev ?? null, bb100_ev: p.bb100_ev ?? null, won_from_hero: p.won_from_hero ?? null,
        tournaments: p.tournaments ?? null, chip_ev_t: p.chip_ev_t ?? null,
      };
    });
  }, [players.data, heroes.data, activeWorkspace]);
  return { players, list };
}

const col = createDataGridColumns<PickerRow>();
const nameColumn = col.accessor('name', {
  header: t('Nickname'),
  size: 190,
  meta: { hideable: false },
  cell: (i) => {
    const r = i.row.original;
    return (
      <span className="flex items-center gap-1.5">
        {r.marker && <span aria-hidden title={markerName(r.marker)} className={cn('size-2.5 shrink-0 rounded-pill', classDot(r.marker))} />}
        <span className="truncate">{i.getValue()}</span>
        {r.kind === 'alias' && (
          <span className="shrink-0 text-muted-foreground">
            {count(r.playerCount ?? 0)} {plural(r.playerCount ?? 0, 'player')}
          </span>
        )}
        {r.hero && <span className="rounded-control bg-overlay-selected px-1 text-primary">{t('You')}</span>}
      </span>
    );
  },
});
const roomColumn = col.accessor('room', { header: t('Room'), size: 100, meta: { className: 'text-muted-foreground' } });
const handsColumn = col.accessor('hands', { header: t('Hands'), size: 70, meta: { numeric: true }, cell: (i) => count(i.getValue()) });
const vpipColumn = col.accessor('vpip', { header: 'VPIP', size: 60, meta: { numeric: true }, cell: statCell<PickerRow>((r) => r.hands) });
const pfrColumn = col.accessor('pfr', { header: 'PFR', size: 60, meta: { numeric: true }, cell: statCell<PickerRow>((r) => r.hands) });
const money = (v: number | null, currency?: string | null) => (v == null ? '' : formatMoney(v).replace('$', cashSymbol(currency ?? undefined)));

/**
 * Hand2Note's player dialog columns (its cash and tournament stat sets, the
 * stats right-aligned after Nickname and Room). Tournament ROI is not built: it needs every
 * player's buy-ins and prizes, which only the hero's tournament summaries carry. Alias rows
 * have no money numbers (the alias list doesn't compute them): empty cells.
 */
const CASH_COLUMNS = col.columns([
  nameColumn, roomColumn, handsColumn, vpipColumn, pfrColumn,
  col.accessor('won_ev', { header: 'Won EV', size: 84, meta: { numeric: true, tone: 'winnings' }, cell: (i) => money(i.getValue(), i.row.original.currency) }),
  col.accessor('bb100_ev', { header: 'bb/100 EV', size: 80, meta: { numeric: true }, cell: statCell<PickerRow>((r) => r.hands, 'bb100') }),
  col.accessor('won_from_hero', {
    header: 'Won from Hero', size: 100, meta: { numeric: true, tone: 'winnings', title: t('What the player won from you') }, cell: (i) => money(i.getValue(), i.row.original.currency),
  }),
]);
const TOURNAMENT_COLUMNS = col.columns([
  nameColumn, roomColumn, vpipColumn, pfrColumn, handsColumn,
  col.accessor('tournaments', { header: t('Tournaments'), size: 90, meta: { numeric: true }, cell: (i) => (i.getValue() == null ? '' : count(i.getValue() as number)) }),
  col.accessor('chip_ev_t', {
    header: 'ChipEV/T', size: 84, meta: { numeric: true, tone: 'winnings', title: t('Chip EV per tournament') },
    cell: (i) => (i.getValue() == null ? '' : formatNumber(i.getValue() as number)),
  }),
]);
const columnsOf = (session: SessionType) => (session === 'tournament' ? TOURNAMENT_COLUMNS : CASH_COLUMNS);

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Hand2Note's Color Marker group of the row menu (sets the marker everywhere); shared by both tabs. */
function useMarkerGroup() {
  const queryClient = useQueryClient();
  const setMarker = useMutation({
    mutationFn: ({ id, marker }: { id: number; marker: string }) => updatePlayerNotes(id, { color_tag: marker }),
    // The Field's cohorts, the Names list and the seat facts read the marker too (FIELD.md §14.4)
    onSuccess: (_d, { id }) => Promise.all([queryClient.invalidateQueries({ queryKey: ['players'] }), invalidateNameData(queryClient, id, { classChanged: true })]),
    onError: () => toast.error(t('Could not set the colour marker')),
  });
  const markers = PLAYER_CLASSES;
  return (r: PickerRow) => r.target.kind === 'player' && markers.length > 0 && (
    <>
      <ContextMenuSeparator />
      <ContextMenuLabel>{t('Colour Marker')}</ContextMenuLabel>
      <ContextMenuRadioGroup
        value={r.marker ? String(r.marker.id) : ''}
        onValueChange={(v) => r.target.kind === 'player' && setMarker.mutate({ id: r.target.id, marker: v })}
      >
        <ContextMenuRadioItem value="">{t('None')}</ContextMenuRadioItem>
        {markers.map((m) => (
          <ContextMenuRadioItem key={m.id} value={String(m.id)}>
            <span aria-hidden className={cn('mr-1.5 size-2.5 shrink-0 rounded-pill', classDot(m))} />
            {markerName(m)}
          </ContextMenuRadioItem>
        ))}
      </ContextMenuRadioGroup>
    </>
  );
}

function SinglePicker({ onPick, onCancel, onCreateAlias, session = 'cash' }: {
  onPick: (t: PlayerTarget) => void;
  onCancel: () => void;
  onCreateAlias: () => void;
  session?: SessionType;
}) {
  const { activeWorkspaceId } = useWorkspace();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const q = useDebounced(search.trim(), 250);

  // Header sorting: the server sorts the 100 rows it returns (manualSorting), the alias rows merge in
  const [sorting, setSorting] = useState<GridSorting>([{ id: DEFAULT_SORT.id, desc: DEFAULT_SORT.desc }]);
  const sort = useMemo<PickerSort>(() => (sorting[0] ? { id: sorting[0].id as PickerSort['id'], desc: sorting[0].desc } : DEFAULT_SORT), [sorting]);
  const { players, list } = usePickerPlayers(session, q, sort);
  const aliases = useQuery({
    queryKey: queryKeys.identities.targets(activeWorkspaceId, session),
    queryFn: ({ signal }) => getAliasTargets(activeWorkspaceId, signal, session),
    staleTime: 60_000,
  });

  const rows = useMemo<PickerRow[]>(() => pickerRows(list, aliases.data ?? [], q, sort), [list, aliases.data, q, sort]);

  // Hand2Note's row menu: Copy Nickname, and the Color Marker group (sets the marker everywhere)
  const markerGroup = useMarkerGroup();
  const rowMenu = (r: PickerRow) => (
    <>
      <ContextMenuItem onSelect={() => void navigator.clipboard?.writeText(r.name)}>{t('Copy Nickname')}</ContextMenuItem>
      {/* Hand2Note's Color Marker group also takes aliases;
          we keep no alias markers (the marker belongs to a player), so alias rows have no group. */}
      {markerGroup(r)}
    </>
  );

  const current = rows.find((r) => r.key === selected[0]);
  const pick = (r: PickerRow | undefined) => {
    if (r) onPick(r.target);
  };

  return (
    <div className="flex flex-col gap-3">
      <Input
        autoFocus
        type="search"
        aria-label={t('Search players and aliases')}
        placeholder={t('Search player or alias')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            pick(current ?? rows[0]);
          }
        }}
      />
      <div className="flex items-center gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCreateAlias}>
          <Plus aria-hidden />
          {t('Create Alias')}
        </Button>
        {aliases.isError && (
          // The players stay usable; only the alias rows are missing
          <span role="alert" className="text-sm text-destructive">
            {t('Could not load aliases')}
            <Button type="button" variant="link" size="sm" onClick={() => void aliases.refetch()}>{t('Retry')}</Button>
          </span>
        )}
      </div>
      <DataGrid
        ariaLabel={t('Players and aliases')}
        columns={columnsOf(session)}
        data={rows}
        getRowId={(r) => r.key}
        density="compact"
        manualSorting
        sorting={sorting}
        onSortingChange={setSorting}
        rowLines
        selection="single"
        selectedRowIds={selected}
        onSelectionChange={setSelected}
        // Hand2Note: a single click picks the row and closes the dialog
        onRowClick={pick}
        onRowActivate={pick}
        renderRowMenu={rowMenu}
        loading={players.isPending}
        error={players.isError && aliases.isError ? t('Could not load players or aliases')
          : players.isError && rows.length === 0 ? t('Could not load players') : undefined}
        empty={<span className="text-sm text-muted-foreground">{t('No players found')}</span>}
        maxHeight={340}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
        <Button type="button" disabled={!current} onClick={() => pick(current)}>{t('Select')}</Button>
      </DialogFooter>
    </div>
  );
}

/** A From / To pair of inputs (Hand2Note's range option). */
function RangeInputs({ label, value, onChange }: { label: string; value: { from: string; to: string } | undefined; onChange: (v: { from: string; to: string }) => void }) {
  const v = value ?? { from: '', to: '' };
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm">{label}</span>
      <span className="flex items-center gap-1">
        <Input inputMode="decimal" aria-label={t('{label} from', { label })} placeholder={t('From')} className="h-control w-16" value={v.from} onChange={(e) => onChange({ ...v, from: e.target.value })} />
        <span className="text-muted-foreground" aria-hidden>-</span>
        <Input inputMode="decimal" aria-label={t('{label} to', { label })} placeholder={t('To')} className="h-control w-16" value={v.to} onChange={(e) => onChange({ ...v, to: e.target.value })} />
      </span>
    </div>
  );
}

const ANY = 'any';

/** A labelled Select of the Other group ('' = any). */
function OtherSelect({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm">{label}</span>
      <Select value={value || ANY} onValueChange={(v) => onChange(v === ANY ? '' : v)}>
        <SelectTrigger size="sm" className="w-36" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t('Any')}</SelectItem>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Hand2Note's player base filter: Base Stats, Winnings and Other side by
 * side. Alias / Excluding Alias show only when an alias exists (as in Hand2Note). Badge,
 * Tournament ROI and the "Additional Stats" expression are not built (lib/players/base-filter.ts).
 */
function BaseFilterPanel({ draft, onChange, session }: { draft: BaseFilterDraft; onChange: (d: BaseFilterDraft) => void; session: SessionType }) {
  const { activeWorkspaceId } = useWorkspace();
  const sites = useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
  const aliases = useQuery({
    queryKey: queryKeys.identities.targets(activeWorkspaceId, session),
    queryFn: ({ signal }) => getAliasTargets(activeWorkspaceId, signal, session),
    staleTime: 60_000,
  });
  const setRange = (key: RangeKey, v: { from: string; to: string }) => onChange({ ...draft, ranges: { ...draft.ranges, [key]: v } });
  const aliasOptions = (aliases.data ?? []).map((a) => ({ value: String(a.id), label: a.name }));
  return (
    <div className="grid grid-cols-3 gap-6">
      {rangeSections(session).map((sec) => (
        <section key={sec.title} aria-label={sec.title} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{sec.title}</h3>
          {sec.fields.map((f) => <RangeInputs key={f.key} label={f.label} value={draft.ranges[f.key]} onChange={(v) => setRange(f.key, v)} />)}
        </section>
      ))}
      <section aria-label={t('Other')} className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{t('Other')}</h3>
        <OtherSelect label={t('Poker Site')} value={draft.site} onChange={(site) => onChange({ ...draft, site })}
          options={(sites.data ?? []).map((x) => ({ value: x.name, label: x.name }))} />
        <OtherSelect label={t('Colour Marker')} value={draft.marker} onChange={(marker) => onChange({ ...draft, marker })}
          options={PLAYER_CLASSES.map((m) => ({ value: String(m.id), label: markerName(m) }))} />
        <OtherSelect label={t('Fish/Reg')} value={draft.reg} onChange={(reg) => onChange({ ...draft, reg: reg as BaseFilterDraft['reg'] })}
          options={[{ value: 'fish', label: t('Fish') }, { value: 'reg', label: t('Reg') }]} />
        {aliasOptions.length > 0 && (
          <>
            <OtherSelect label={t('Alias')} value={draft.alias} onChange={(alias) => onChange({ ...draft, alias })} options={aliasOptions} />
            <OtherSelect label={t('Excluding Alias')} value={draft.excludeAlias} onChange={(excludeAlias) => onChange({ ...draft, excludeAlias })} options={aliasOptions} />
          </>
        )}
      </section>
    </div>
  );
}

const MAX_PLAYERS = 1000;

interface Picked {
  name: string;
  site: string;
}

/**
 * Hand2Note's Multiple Players tab: the player base filter, the "x players, y hands found" summary
 * with the selected count, the filtered players (the user's own accounts left out, as Hand2Note does) to tick, undo / redo of the selection. Apply: one ticked player
 * reports on that player, several on them as one unnamed alias, none on every filtered player
 * (as Hand2Note does), up to the reports' 1,000 player ids. Hand2Note's ignored players
 * are dimmed and left out of Apply: the row menu's "Ignore Player" adds one, "Return Ignored
 * Players" (only while any is ignored) brings them back, Reset clears them too (rules in
 * lib/players/multi-select.ts). The selection survives a new search or filter. A plain row click
 * ticks / unticks the player (as in Hand2Note). Create Alias (row menu) opens the
 * alias editor with the ticked players, else every filtered one; saving adds the alias and returns
 * to this tab without picking it (as in Hand2Note). The search box is our
 * own addition (Hand2Note's tab has none): it narrows the list, its totals, Apply and Create Alias
 * with Hand2Note's search rule. Not built: Hand2Note keeps the tab's filter, ignored and ticked
 * players with the pick and reopens the tab with them; ours always opens empty (a report target
 * holds player ids only, not the filter they came from).
 */
function MultiPicker({ onPick, onCancel, onCreateAlias, session = 'cash' }: {
  onPick: (t: PlayerTarget) => void;
  onCancel: () => void;
  onCreateAlias: (players: { id: number; username: string }[]) => void;
  session?: SessionType;
}) {
  const { activeWorkspaceId } = useWorkspace();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const [draft, setDraft] = useState<BaseFilterDraft>(EMPTY_BASE_FILTER);
  const debounced = useDebounced(draft, 300);
  const { filter, minHands } = useMemo(() => {
    const p = baseFilterParams(debounced, session);
    return { filter: { ...p.filter, exclude_heroes: true }, minHands: p.minHands };
  }, [debounced, session]);
  // Header sorting: the server sorts the 100 rows it returns (manualSorting)
  const [sorting, setSorting] = useState<GridSorting>([{ id: DEFAULT_SORT.id, desc: DEFAULT_SORT.desc }]);
  const sort = useMemo<PickerSort>(() => (sorting[0] ? { id: sorting[0].id as PickerSort['id'], desc: sorting[0].desc } : DEFAULT_SORT), [sorting]);
  const { players, list } = usePickerPlayers(session, q, sort, filter, minHands);
  // id -> nickname and site of every ticked player, also the ones the current search hides; undo / redo
  const [history, setHistory] = useState<History<Map<number, Picked>>>(() => historyOf(new Map()));
  const picked = history.present;
  const rows = useMemo<PickerRow[]>(() => pickerRows(list, [], q, sort), [list, q, sort]);
  const visible = useMemo(() => new Set(rows.map((r) => r.key)), [rows]);
  const selectedKeys = rows.filter((r) => r.target.kind === 'player' && picked.has(r.target.id)).map((r) => r.key);
  const [applying, setApplying] = useState(false);
  const [ignored, setIgnored] = useState<IgnoredIds>(NO_IGNORED);
  const markerGroup = useMarkerGroup();

  const onSelectionChange = (keys: string[]) => {
    const next = new Map([...picked].filter(([id]) => !visible.has(`p:${id}`)));
    for (const r of rows) {
      if (keys.includes(r.key) && r.target.kind === 'player') next.set(r.target.id, { name: r.name, site: r.room });
    }
    setHistory((h) => pushHistory(h, next));
  };
  // As in Hand2Note: one player reports as that player, several as an unnamed alias
  const apply = async () => {
    if (picked.size === 1) {
      const [[id, p]] = [...picked];
      onPick({ kind: 'player', id, username: p.name, site: p.site });
      return;
    }
    if (picked.size > 1) {
      onPick(playersTarget([...picked.keys()], [...picked.values()].map((p) => p.site).filter(Boolean)));
      return;
    }
    // nothing ticked: every filtered player except the ignored ones (Hand2Note). The server
    // leaves the ignored players out before its 1,000 limit and its total, so the limit counts
    // the players the report would get (1,005 matches with 10 ignored apply 995).
    setApplying(true);
    try {
      const all = await getPlayerIds(activeWorkspaceId, { search: serverSearch(q), session, filter, min_hands: minHands ?? 1, exclude: [...ignored] });
      if (all.total === 0) {
        // Every filtered player is ignored (Apply is hidden when none match). Hand2Note applies an
        // empty unnamed alias here; a report target needs at least one player, so ours keeps the
        // dialog open and says why (not checked against Hand2Note: chosen).
        if (ignored.size > 0) toast.info(t('Every filtered player is ignored'), { description: t('Return Ignored Players or tick players to apply.') });
        return;
      }
      if (all.total > all.ids.length) {
        toast.error(t('{count} players match', { count: grouped(all.total) }), { description: t('Reports take at most {max} players: narrow the filter or tick players.', { max: grouped(MAX_PLAYERS) }) });
        return;
      }
      const ids = applyIds(all.ids, ignored);   // the server already left them out; kept as the rule
      // always an unnamed alias here, even of one player (as in Hand2Note)
      onPick(playersTarget(ids, all.sites));
    } catch {
      toast.error(t('Could not load the players'));
    } finally {
      setApplying(false);
    }
  };
  // Hand2Note's Multiple grid menu: Copy Nickname, Return Ignored Players (only while any is
  // ignored), Ignore Player, Create Alias (ticked players, else every filtered one, the ignored
  // ones included), Color Marker. Hand2Note adds every
  // filtered player; ours stops at 1,000 as Apply does (the alias editor lists its members and
  // adds them one request each; not checked against Hand2Note: chosen).
  const createAlias = async () => {
    const ticked = [...picked].map(([id, p]) => ({ id, username: p.name }));
    if (ticked.length > 0) return onCreateAlias(ticked);
    try {
      const all = await getPlayerIds(activeWorkspaceId, { search: serverSearch(q), session, filter, min_hands: minHands ?? 1 });
      if (all.total === 0) return;
      if (all.total > all.ids.length) {
        toast.error(t('{count} players match', { count: grouped(all.total) }), { description: t('An alias takes at most {max} players here: narrow the filter or tick players.', { max: grouped(MAX_PLAYERS) }) });
        return;
      }
      onCreateAlias(all.ids.map((id, i) => ({ id, username: all.usernames[i] ?? t('Player #{id}', { id }) })));
    } catch {
      toast.error(t('Could not load the players'));
    }
  };
  const rowMenu = (r: PickerRow) => {
    const playerId = r.target.kind === 'player' ? r.target.id : null;
    return (
      <>
        <ContextMenuItem onSelect={() => void navigator.clipboard?.writeText(r.name)}>{t('Copy Nickname')}</ContextMenuItem>
        {canReturnIgnored(ignored) && (
          <ContextMenuItem onSelect={() => setIgnored(returnIgnored())}>{t('Return Ignored Players')}</ContextMenuItem>
        )}
        {playerId !== null && (
          // Ignore Player in Hand2Note: only the ignored set changes, a ticked player stays ticked
          <ContextMenuItem onSelect={() => setIgnored((cur) => ignorePlayer(cur, playerId))}>{t('Ignore Player')}</ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void createAlias()}>{t('Create Alias')}</ContextMenuItem>
        {markerGroup(r)}
      </>
    );
  };
  const total = players.data?.total ?? 0;
  const totalHands = players.data?.total_hands ?? 0;

  const footer = footerButtons(isBaseFilterSet(draft), total);

  return (
    <div className="flex flex-col gap-3">
      <BaseFilterPanel draft={draft} onChange={setDraft} session={session} />
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label={t('Search players')}
          placeholder={t('Search player')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1"
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Undo selection')} disabled={history.past.length === 0} onClick={() => setHistory(undoHistory)}>
              <Undo2 aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Undo')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Redo selection')} disabled={history.future.length === 0} onClick={() => setHistory(redoHistory)}>
              <Redo2 aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Redo')}</TooltipContent>
        </Tooltip>
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {players.data ? foundSummary(total, totalHands) : t('Finding players...')}
        {picked.size > 0 && <span className="font-semibold text-primary">{t(', {count} {players} selected', { count: grouped(picked.size), players: plural(picked.size, 'player') })}</span>}
        {/* As in Hand2Note: ", N ignored players" while any is ignored */}
        {ignored.size > 0 && <span className="font-semibold text-primary">{t(', {count} ignored {players}', { count: grouped(ignored.size), players: plural(ignored.size, 'player') })}</span>}
      </p>
      <DataGrid
        ariaLabel={t('Players')}
        columns={columnsOf(session)}
        data={rows}
        getRowId={(r) => r.key}
        density="compact"
        manualSorting
        sorting={sorting}
        onSortingChange={setSorting}
        rowLines
        selection="multi"
        // As in Hand2Note, a plain row click ticks / unticks that player
        clickToggles
        selectedRowIds={selectedKeys}
        onSelectionChange={onSelectionChange}
        // Hand2Note: a double click reports on that one player
        onRowActivate={(r) => onPick(r.target)}
        renderRowMenu={rowMenu}
        rowClassName={(r) => (r.target.kind === 'player' && ignored.has(r.target.id) ? 'opacity-30' : undefined)}
        loading={players.isPending}
        error={players.isError && rows.length === 0 ? t('Could not load players') : undefined}
        empty={<span className="text-sm text-muted-foreground">{t('No players found')}</span>}
        maxHeight={300}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
        {/* Hand2Note footer: Reset only while the base filter is not the default (it clears the selection and the ignored players too); Apply only while a player matches */}
        {footer.reset && (
          <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY_BASE_FILTER); setHistory(historyOf(new Map())); setIgnored(NO_IGNORED); }}>{t('Reset')}</Button>
        )}
        {footer.apply && (
          <Button type="button" disabled={applying} onClick={() => void apply()}>{t('Apply')}</Button>
        )}
      </DialogFooter>
    </div>
  );
}

export default function PlayerDialog({ open, onOpenChange, onSelect, sessionType, allowMultiple = false }: PlayerDialogProps) {
  const { activeWorkspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  // The dialog's own pick of the session type, from the screen's each time it opens
  const [session, setSession] = useState<SessionType>(sessionType ?? 'cash');
  const [wasOpen, setWasOpen] = useState(open);
  const [aliasOpen, setAliasOpen] = useState(false);
  const [aliasPlayers, setAliasPlayers] = useState<{ id: number; username: string }[] | undefined>(undefined);
  // Which tab opened the alias editor: Hand2Note picks a saved alias only from the Single tab
  const [aliasFrom, setAliasFrom] = useState<'single' | 'multiple'>('single');
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSession(sessionType ?? 'cash');
  }
  const listSession: SessionType = sessionType !== undefined ? session : 'cash';
  const pick = (target: PlayerTarget) => {
    if (sessionType !== undefined) onSelect(target, session);
    else onSelect(target);
    onOpenChange(false);
  };
  // Hand2Note's header total (a whole number with group separators): every player and alias of the list, whatever the
  // search; players with at least one hand
  const totalParams = { per_page: 1, min_hands: 1, ...(listSession === 'tournament' ? { session_type: listSession } : {}) };
  const totalPlayers = useQuery({
    queryKey: queryKeys.players.list({ ...totalParams, ws: activeWorkspaceId, picker: true }),
    queryFn: ({ signal }) => getPlayers(totalParams, signal),
    enabled: open,
    ...HEAVY_QUERY,
  });
  const aliases = useQuery({
    queryKey: queryKeys.identities.targets(activeWorkspaceId, listSession),
    queryFn: ({ signal }) => getAliasTargets(activeWorkspaceId, signal, listSession),
    enabled: open,
    staleTime: 60_000,
  });
  const total = totalPlayers.data ? totalPlayers.data.total + (aliases.data?.length ?? 0) : null;
  // Create Alias (as in Hand2Note): from the Single tab a saved alias is picked at
  // once; from the Multiple tab it is only added and the editor closes,
  // the dialog stays. The editor refreshes the alias lists itself.
  const onAliasSaved = async (saved: { id: number; name: string; playerCount: number }) => {
    if (aliasFrom === 'multiple') return;
    let list = aliases.data;
    try {
      list = await queryClient.fetchQuery({
        queryKey: queryKeys.identities.targets(activeWorkspaceId, listSession),
        queryFn: ({ signal }) => getAliasTargets(activeWorkspaceId, signal, listSession),
        staleTime: 0,
      });
    } catch {
      // the alias is saved; pick it with what the editor knows
    }
    const found = list?.find((a) => a.id === saved.id);
    pick(aliasTarget(found ?? { id: saved.id, name: saved.name, player_count: saved.playerCount, sites: [] }));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader className="flex-row items-center justify-between gap-3 space-y-0">
          <div className="flex items-baseline gap-3">
            <DialogTitle>{t('Player')}</DialogTitle>
            {total !== null && (
              <span className="text-sm tabular-nums" aria-live="polite">
                {grouped(total)} <span className="text-muted-foreground">{t('Players')}</span>
              </span>
            )}
          </div>
          <DialogDescription className="sr-only">{t('Choose the player or alias the reports are about.')}</DialogDescription>
          {sessionType !== undefined && (
            <SessionTypeSelect value={session} onChange={setSession} className="mr-8 h-button w-36" />
          )}
        </DialogHeader>
        <Tabs defaultValue="single">
          <TabsList variant="line">
            <TabsTrigger value="single">{t('Single Player or Alias')}</TabsTrigger>
            {allowMultiple && <TabsTrigger value="multiple">{t('Multiple Players')}</TabsTrigger>}
          </TabsList>
          <TabsContent value="single" className="pt-3">
            <SinglePicker
              onCancel={() => onOpenChange(false)}
              onCreateAlias={() => { setAliasPlayers(undefined); setAliasFrom('single'); setAliasOpen(true); }}
              session={listSession}
              onPick={pick}
            />
          </TabsContent>
          {allowMultiple && (
            <TabsContent value="multiple" className="pt-3">
              <MultiPicker
                key={listSession}
                onCancel={() => onOpenChange(false)}
                onCreateAlias={(players) => { setAliasPlayers(players); setAliasFrom('multiple'); setAliasOpen(true); }}
                session={listSession}
                onPick={pick}
              />
            </TabsContent>
          )}
        </Tabs>
        {aliasOpen && (
          <AliasDialog identity={null} initialPlayers={aliasPlayers} onClose={() => setAliasOpen(false)} onSaved={(saved) => void onAliasSaved(saved)} />
        )}
      </DialogContent>
    </Dialog>
  );
}
