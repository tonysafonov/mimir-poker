import { t } from '@/lib/i18n';
import { useMemo, useRef, useState } from 'react';
import { Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { getFilterOptions, getSites } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { getQuickFilters } from '@/lib/reports/api';
import { groupQuickFilters, toggleQuick } from '@/lib/reports/quick-filters';
import {
  DAY_NAMES,
  KNOWN_CARDS_LABEL,
  MONTH_NAMES,
  POSITIONS,
  allinLabel,
  cellsLabel,
  lastactLabel,
  modeLabel,
  reachedLabel,
  roomLabel,
  daysLabel,
  daysOfWeek,
  daysRange,
  monthsLabel,
  monthsOf,
  monthsRange,
  normaliseOwnSteps,
  periodOfStep,
  splitOwnSteps,
  stepOfPeriod,
  stackLabel,
  timeOfDayHours,
  timeOfDayLabel,
  timeOfDayRange,
  tsizeName,
  WON_RANGE_NAME,
  wonbbLabel,
  type DatePeriod,
  type FilterTab,
} from '@/lib/reports/steps';
import type { Pos, Step, Street } from '@/lib/reports/types';
import { EMPTY_ROWS, LINE_MAX_LENGTH, rowsIssues, rowsToDsl } from '@/lib/lines/dsl';
import { actionsLineStep, lineStepDescription, type LineStep } from '@/lib/lines/step';
import type { ActionRows } from '@/lib/lines/types';
import ActionsTab from './ActionsTab';
import LineBuilderDialog from './LineBuilderDialog';
import RangeCellsPicker from './RangeCellsPicker';
import { rangeFilter } from '@/lib/reports/range-grid';
import { FILTER_FILE_NAME, parseFilter, serializeFilter } from '@/lib/reports/filter-file';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import DatePeriodPanel from '@/components/date-filter/DatePeriodPanel';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Toggle } from '@/components/ui/toggle';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface FilterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The page's own steps; kinds this dialog does not edit pass through onApply unchanged. */
  value: Step[];
  onApply: (steps: Step[]) => void;
  initialTab?: FilterTab;
}

/*
 * What the dialog covers of Hand2Note's and what it
 * leaves out, with the reason:
 *  - Quick Filters: independent toggles in Hand2Note's columns (preflop, postflop, hand facts),
 *    our own extras after them. Slots without a matcher row are listed in backend
 *    app/reports/views.py. Hand facts: All-in Preflop / All-in Flop are the `allin` step.
 *    Went to Showdown, No Showdown, Fold Before Showdown, Won Hand and Lost Hand are left out:
 *    in Hand2Note a hand-result condition makes the page report on the hand end: its Stats tab
 *    shows other stats and Next Actions is empty, and our report categories
 *    (app/reports/stat_sets.py) have no hand-end kind yet. The per-hand facts are stored
 *    (hand_players.went_to_showdown, is_winner; a fold from the action sequence), so only the
 *    hit moment of our model is missing. Villain is Fish / Reg / User need
 *    Hand2Note's per-hand villain (below). Bustout and First Hand in Tournament wait for
 *    tournament filters (the Tournaments tab).
 *  - Positions: the hero grid only. Villain Position and Relative Position (In Position / Out of
 *    Position / Any) need the hand's villain seat (Hand2Note's filter matches each hand's villain
 *    positions), which we don't store. The matcher's ipl / oopl / ipv / oopv
 *    flags are per action of a line (the Custom Filter offers them), not this per-hand villain
 *    comparison. UTG1-UTG4 and Straddle cells need
 *    finer stored positions than h2n_pos (every seat before MP is EP there, and straddles are
 *    not parsed as a position): new columns and a STAT_VERSION bump.
 *  - General per-street tabs: Went to {street} (the `reached` step, chip "Saw Flop"), Last Action
 *    Street (`lastact`, chip "Last Action Flop") and All-in on {street}, one street each (two
 *    checked streets match no hand in Hand2Note: each is its own condition). Both street
 *    filters keep the page's hit where it was: in Hand2Note the page then reports on the street
 *    start, whose Next Actions rows are not built (backend stat_sets.category).
 *    Initial Pot Size, Players Count and Initial Stack Size per street are left out: the pot,
 *    player count and stack at each street's start are not stored per hand (new columns and a
 *    STAT_VERSION bump). Game Type's table types (Anonymous, Bomb Pot, Multi Board, Auto All-in)
 *    are not parsed or stored.
 *  - General Result: Amount Won or Lost (bbs) (`wonbb`: |won| / bb in a range, a plain per-hand
 *    check in Hand2Note too). Final pot size (bbs) is left out: no final pot is stored per
 *    hand (our h2n_first_pot is the pot at the first decision): a hand_players column and a
 *    STAT_VERSION bump.
 *  - General: stakes list instead of a Big Blind range, a single table size instead of an int
 *    range; Room is one select ("Any" and every room by name, the `room` step, chip "Room:
 *    GGPoker"); the table type is Zoom / Regular (the names Hand2Note shows; our hands store
 *    "Fast Fold" for every fast-fold pool). Hero starting stack From / To is Hand2Note's Stack
 *    Size range: both ends included with a 1e-6 tolerance (a closed range), chip "40 ≤ Stack
 *    Size ≤ 80" (a Stack Sizes row's half-open step is kept as it is when the values are not
 *    edited). Left out: Straddle (straddles are not parsed), Currency (hands store no currency:
 *    the stakes string carries a symbol, tournament chips none, and no column keeps the code),
 *    Fish Count / Max Fish Vpip / Distance to Fish (per-hand fish counts and distances from
 *    player types at the hand's time, as Hand2Note counts them per hand).
 *  - Actions: Faced Preflop (the situations the matcher can express, lib/lines/dsl.ts FACED_PREFLOP)
 *    and the per-street action rows, one chip per part (Faced, Preflop, Flop, Turn, River; Faced
 *    names in the order Hand2Note's chip lists them). Faced postflop actions are left out:
 *    Hand2Note's dialog has no control for them either (only drill-downs set them).
 *  - Chips: in Hand2Note's order (lib/reports/steps.ts OWN_ORDER), except that the Actions tab and
 *    Custom Filter lines follow the quick filters (spot steps keep their chain order). Hand2Note
 *    hides "Cards are known" while a preflop range is set; ours keeps both chips.
 *  - Hand Strength: Cards are known and the preflop range (a `cells` step of the page, as in Hand2Note;
 *    the grid without frequencies). The Flop / Turn /
 *    River tabs are left out:
 *    - Hand Value toggles: Hand2Note matches a hand when any street's value is among the picked
 *      ones, needs the last picked street reached and counts the known
 *      hands without a match as Opp-s at that street. Our `hv` step is one street (the page's
 *      Flop / Turn / River Hand reports and the Hand Strength tab make it), and its Opp-s rule
 *      (backend split.hand_value_opps) reads one street: a multi-street step with that sample
 *      rule is not built.
 *    - Board toggles: board categories are not stored per hand (app/hand_value.py classifies
 *      boards in Python for the stat popup's Boards tab); a SQL filter needs a stored per-street
 *      board column and a STAT_VERSION bump.
 *  - Session: date period and Session Time (Time of Day, Day of Week, Month of Year: Hand2Note's
 *    captions). Session Length / Active Tables
 *    need each hand's session (length, tables open at the time), which Sessions computes on
 *    the fly (app/sessions_h2n.py) and no column keeps; the specific-sessions chip needs a
 *    Sessions split in Reports, which Reports doesn't have.
 *  - Footer: Cancel, Reset, Apply (Hand2Note's order), and Save / Load of the filter as a JSON file
 *    (lib/reports/filter-file.ts: Hand2Note saves a .h2nfilter file, which we can't read).
 *    Save downloads the dialog's working copy, unapplied edits included (as Hand2Note's Save
 *    does); Load replaces the whole working copy (steps the dialog does not show included) until Apply.
 *  - Quick Filters with several actions: one page's quick filters are one group (lib/reports/steps.ts
 *    groupQuickRows, backend reports/chain.py row_group_code), checked as Hand2Note checks
 *    several quick filters: every
 *    one needs its opportunity, a case when all were taken, else an opportunity when the ones on
 *    streets before the deepest were taken. The Actions tab and Custom Filter lines stay steps of
 *    their own after the group (Hand2Note checks its Actions tab rows together with them).
 */

const TSIZES = [2, 6, 9];
const ANY = 'any';
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hhmm = (h: number) => `${String(h).padStart(2, '0')}:00`;
/** Hand2Note's third Quick Filters column: the hand facts we have (see the note above). */
const QUICK_ALLIN: { id: Street; label: string }[] = [
  { id: 'preflop', label: allinLabel('preflop') },
  { id: 'flop', label: allinLabel('flop') },
];
const ALLIN_STREETS: { id: Street; label: string }[] = [
  { id: 'preflop', label: t('Preflop') },
  { id: 'flop', label: t('Flop') },
  { id: 'turn', label: t('Turn') },
  { id: 'river', label: t('River') },
];

interface Draft {
  /** Toggled quick filters, in the order Hand2Note lists them (one row step each); labels by key. */
  quick: string[];
  quickLabels: Record<string, string>;
  pos: Pos[];
  stakes: string[];
  mode: 'fast' | 'regular' | '';
  tsize: number | null;
  /** General Room: one room (sites.id) and its chip text; null = any. */
  room: { id: number; label: string } | null;
  lo: string;
  hi: string;
  /** The page's stack step when the dialog opened: kept as it is (half-open or not) while From / To are unchanged. */
  stack: Extract<Step, { k: 'stack' }> | null;
  /**
   * All-in street (Hand2Note's All-in Preflop / Flop / Turn / River). Hand2Note has a checkbox per
   * street, but two checked streets match no hand (each is its own condition), so one choice here.
   */
  allin: Street | '';
  /** Went to {street} (Hand2Note: one checkbox per postflop street; one choice here). */
  reached: 'flop' | 'turn' | 'river' | '';
  /** Last Action Street (Hand2Note: a checkbox per street, two checked match no hand; one choice here). */
  lastact: Street | '';
  /** Result: Amount Won or Lost (bbs), From / To. */
  wonLo: string;
  wonHi: string;
  /** Hand Strength: Cards are known. */
  known: boolean;
  /** Hand Strength: the preflop range ([] = any; all 169 = any). */
  cells: string[];
  /** The Session tab's date filter. */
  period: DatePeriod;
  /** Session tab: start hours (Time of Day), ISO days (Day of Week), months (Month of Year); [] = any. */
  hours: number[];
  days: number[];
  months: number[];
  /** Actions tab rows (one `line` step carrying them). */
  rows: ActionRows;
  /** Custom Filter: the line builder's step. */
  custom: LineStep | null;
  /**
   * The steps this dialog does not edit (splitOwnSteps().other), passed through on Apply: the page's
   * when the dialog opens, the file's after a Load (Hand2Note's loaded filter replaces the whole
   * working copy), kept by Reset as before.
   */
  other: Step[];
}

const EMPTY: Draft = {
  quick: [], quickLabels: {}, pos: [], stakes: [], mode: '', tsize: null, room: null, lo: '', hi: '', stack: null, allin: '', reached: '', lastact: '',
  wonLo: '', wonHi: '', known: false, cells: [],
  period: { kind: 'all' }, hours: [], days: [], months: [], rows: EMPTY_ROWS, custom: null, other: [],
};

function toDraft(value: Step[]): Draft {
  const p = splitOwnSteps(value);
  const d: Draft = { ...EMPTY, other: p.other };
  d.quick = p.rows.map((r) => r.key);
  d.quickLabels = Object.fromEntries(p.rows.map((r) => [r.key, r.label ?? r.key]));
  if (p.actions?.rows) d.rows = p.actions.rows;
  if (p.custom) d.custom = p.custom;
  if (p.pos) d.pos = [...p.pos.v];
  if (p.stakes) d.stakes = [...p.stakes.v];
  if (p.mode) d.mode = p.mode.v;
  if (p.tsize) d.tsize = p.tsize.v[0] ?? null;
  if (p.room) d.room = { id: p.room.v[0], label: p.room.label ?? roomLabel(p.room.v) };
  if (p.stack) {
    d.stack = p.stack;
    d.lo = p.stack.lo > 0 ? String(p.stack.lo) : '';
    d.hi = p.stack.hi != null ? String(p.stack.hi) : '';
  }
  if (p.allin) d.allin = p.allin.street;
  if (p.reached) d.reached = p.reached.street;
  if (p.lastact) d.lastact = p.lastact.street;
  if (p.wonbb) {
    d.wonLo = p.wonbb.lo > 0 ? String(p.wonbb.lo) : '';
    d.wonHi = p.wonbb.hi != null ? String(p.wonbb.hi) : '';
  }
  d.known = p.known !== undefined;
  if (p.cells) d.cells = [...p.cells.v];
  d.period = periodOfStep(p.date);
  if (p.hour) d.hours = [...p.hour.v];
  if (p.dow) d.days = [...p.dow.v];
  if (p.month) d.months = [...p.month.v];
  return d;
}

function num(s: string): number | null {
  const n = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** Draft -> normalised own steps, with the steps the dialog does not edit (`d.other`) passed through. */
function toSteps(d: Draft): Step[] {
  const steps: Step[] = [];
  for (const key of d.quick) steps.push({ k: 'row', key, label: d.quickLabels[key] ?? key });
  const actions = actionsLineStep(d.rows);
  if (actions) steps.push(actions);
  if (d.custom) steps.push(d.custom);
  if (d.pos.length) {
    const v = POSITIONS.filter((p) => d.pos.includes(p));
    steps.push({ k: 'pos', v, label: v.join(', ') });
  }
  if (d.stakes.length) steps.push({ k: 'stakes', v: d.stakes, label: d.stakes.join(', ') });
  if (d.mode) steps.push({ k: 'mode', v: d.mode, label: modeLabel(d.mode) });
  if (d.tsize != null) steps.push({ k: 'tsize', v: [d.tsize], label: tsizeName(d.tsize) });
  if (d.room) steps.push({ k: 'room', v: [d.room.id], label: d.room.label });
  let lo = num(d.lo);
  let hi = num(d.hi);
  if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo];
  if (d.stack && (lo ?? 0) === d.stack.lo && hi === d.stack.hi) steps.push(d.stack);
  // Hand2Note's Stack Size range: both ends included, so From 50 To 50 is 50 bb
  else if (lo != null || hi != null) steps.push({ k: 'stack', lo: lo ?? 0, hi, incl: true, label: stackLabel(lo ?? 0, hi, true) });
  if (d.allin) steps.push({ k: 'allin', street: d.allin, label: allinLabel(d.allin) });
  if (d.reached) steps.push({ k: 'reached', street: d.reached, label: reachedLabel(d.reached) });
  if (d.lastact) steps.push({ k: 'lastact', street: d.lastact, label: lastactLabel(d.lastact) });
  let wlo = num(d.wonLo);
  let whi = num(d.wonHi);
  if (wlo != null && whi != null && wlo > whi) [wlo, whi] = [whi, wlo];
  if (wlo != null || whi != null) steps.push({ k: 'wonbb', lo: wlo ?? 0, hi: whi, label: wonbbLabel(wlo ?? 0, whi) });
  if (d.known) steps.push({ k: 'known', label: KNOWN_CARDS_LABEL });
  const cells = rangeFilter(d.cells);
  if (cells.length) steps.push({ k: 'cells', v: cells, label: cellsLabel(cells) });
  if (d.hours.length) steps.push({ k: 'hour', v: [...d.hours].sort((a, b) => a - b), label: timeOfDayLabel(d.hours) });
  if (d.days.length) steps.push({ k: 'dow', v: [...d.days].sort((a, b) => a - b), label: daysLabel(d.days) });
  if (d.months.length) steps.push({ k: 'month', v: [...d.months].sort((a, b) => a - b), label: monthsLabel(d.months) });
  // Presets stay relative (re-derived from the preset id); Last Session is resolved by the backend
  const date = stepOfPeriod(d.period);
  if (date) steps.push(date);
  return normaliseOwnSteps([...steps, ...d.other]);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </div>
  );
}

function QuickItem({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <Toggle size="sm" pressed={on} onPressedChange={onToggle} className="h-row-dense justify-start px-2 font-normal">
      {label}
    </Toggle>
  );
}

function QuickTab({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  const { data, isPending, isError, refetch } = useQuery({ queryKey: ['reports', 'quick-filters'], queryFn: getQuickFilters, staleTime: Infinity });
  if (isPending) return <p className="py-gutter text-center text-sm text-muted-foreground">{t('Loading quick filters...')}</p>;
  if (isError)
    return (
      <div className="flex flex-col items-center gap-2 py-gutter text-sm text-muted-foreground">
        <p>{t('Could not load quick filters.')}</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>{t('Retry')}</Button>
      </div>
    );
  const sections = groupQuickFilters(data);
  const columns = sections.filter((g) => g.id !== 'extras');
  const extras = sections.find((g) => g.id === 'extras');
  const toggle = (key: string, label: string) => set({
    quick: toggleQuick(draft.quick, key, data),
    quickLabels: { ...draft.quickLabels, [key]: label },
  });
  const item = (q: { key: string; label: string }) => (
    <QuickItem key={q.key} on={draft.quick.includes(q.key)} label={q.label} onToggle={() => toggle(q.key, q.label)} />
  );
  return (
    <div className="flex max-h-[calc(var(--app-h)*0.5)] flex-col gap-block overflow-y-auto pr-1">
      {/* Hand2Note's three columns: preflop actions, postflop actions, hand facts */}
      <div className="grid grid-cols-3 gap-6">
        {columns.map((g) => (
          <Section key={g.id} title={g.title}>
            <div className="flex flex-col gap-0.5" role="group" aria-label={g.title}>{g.items.map(item)}</div>
          </Section>
        ))}
        <Section title={t('Hand')}>
          <div className="flex flex-col gap-0.5" role="group" aria-label={t('Hand')}>
            {QUICK_ALLIN.map((a) => (
              // one all-in street at a time: Hand2Note's two checked streets match no hand
              <QuickItem key={a.id} on={draft.allin === a.id} label={a.label} onToggle={() => set({ allin: draft.allin === a.id ? '' : a.id })} />
            ))}
          </div>
        </Section>
      </div>
      {extras && (
        <Section title={extras.title}>
          <div className="grid grid-cols-3 gap-x-6 gap-y-0.5" role="group" aria-label={extras.title}>{extras.items.map(item)}</div>
        </Section>
      )}
    </div>
  );
}

function PositionsTab({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  return (
    <Section title={t('Hero position (none = any)')}>
      <ToggleGroup
        type="multiple"
        variant="outline"
        aria-label={t('Hero position')}
        value={draft.pos}
        onValueChange={(v) => set({ pos: v as Pos[] })}
      >
        {POSITIONS.map((p) => (
          <ToggleGroupItem key={p} value={p} aria-label={p}>{p}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Section>
  );
}

function GeneralTab({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  const { data } = useQuery({ queryKey: queryKeys.filterOptions, queryFn: getFilterOptions, staleTime: 60_000 });
  const stakes = useMemo(() => [...new Set([...(data?.stakes ?? []), ...draft.stakes])], [data, draft.stakes]);
  const toggleStake = (s: string, on: boolean) =>
    set({ stakes: on ? [...draft.stakes, s] : draft.stakes.filter((x) => x !== s) });
  // Hand2Note's Room select: "Any" and every room, sorted by name
  const sites = useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
  const rooms = useMemo(() => {
    const list = (sites.data ?? []).map((x) => ({ id: x.id, name: x.name }));
    if (draft.room && !list.some((r) => r.id === draft.room?.id)) list.push({ id: draft.room.id, name: draft.room.label });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [sites.data, draft.room]);
  const setRoom = (v: string) => {
    const r = rooms.find((x) => String(x.id) === v);
    set({ room: r ? { id: r.id, label: roomLabel([r.id], new Map([[r.id, r.name]])) } : null });
  };
  return (
    <div className="flex flex-col gap-block">
      <Section title={t('Stakes (none = any)')}>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {stakes.length === 0 && <span className="text-sm text-subtle-foreground">{t('No stakes yet')}</span>}
          {stakes.map((s) => (
            <label key={s} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <Checkbox checked={draft.stakes.includes(s)} onCheckedChange={(c) => toggleStake(s, c === true)} />
              {s}
            </label>
          ))}
        </div>
      </Section>
      <Section title={t('Table type')}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('Table type')}
          value={draft.mode || 'any'}
          onValueChange={(v) => v && set({ mode: v === 'any' ? '' : (v as 'fast' | 'regular') })}
        >
          <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
          <ToggleGroupItem value="fast">{modeLabel('fast')}</ToggleGroupItem>
          <ToggleGroupItem value="regular">{t('Regular')}</ToggleGroupItem>
        </ToggleGroup>
      </Section>
      <Section title={t('Room')}>
        <Select value={draft.room ? String(draft.room.id) : ANY} onValueChange={(v) => setRoom(v)}>
          <SelectTrigger size="sm" className="w-48" aria-label={t('Room')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('Any')}</SelectItem>
            {rooms.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Section>
      <Section title={t('Table size')}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('Table size')}
          value={draft.tsize == null ? 'any' : String(draft.tsize)}
          onValueChange={(v) => v && set({ tsize: v === 'any' ? null : Number(v) })}
        >
          <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
          {TSIZES.map((n) => (
            <ToggleGroupItem key={n} value={String(n)}>{tsizeName(n)}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Section>
      <Section title={t('Hero starting stack (bb)')}>
        <div className="flex items-center gap-2">
          <Input type="number" min={0} inputMode="decimal" aria-label={t('Stack from, bb')} placeholder={t('From')} className="w-24" value={draft.lo} onChange={(e) => set({ lo: e.target.value })} />
          <span className="text-muted-foreground" aria-hidden>-</span>
          <Input type="number" min={0} inputMode="decimal" aria-label={t('Stack to, bb')} placeholder={t('To')} className="w-24" value={draft.hi} onChange={(e) => set({ hi: e.target.value })} />
          <span className="text-sm text-muted-foreground">bb</span>
        </div>
      </Section>
      <Section title={t('Hero all-in (at most 1.5 bb behind after an action)')}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('Hero all-in street')}
          value={draft.allin || 'any'}
          onValueChange={(v) => v && set({ allin: v === 'any' ? '' : (v as Street) })}
        >
          <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
          {ALLIN_STREETS.map((s) => (
            <ToggleGroupItem key={s.id} value={s.id}>{s.label}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Section>
      <Section title={t('Went to')}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('Went to street')}
          value={draft.reached || 'any'}
          onValueChange={(v) => v && set({ reached: v === 'any' ? '' : (v as 'flop' | 'turn' | 'river') })}
        >
          <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
          {ALLIN_STREETS.filter((x) => x.id !== 'preflop').map((x) => (
            <ToggleGroupItem key={x.id} value={x.id}>{x.label}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Section>
      <Section title={t('Last action street')}>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label={t('Last action street')}
          value={draft.lastact || 'any'}
          onValueChange={(v) => v && set({ lastact: v === 'any' ? '' : (v as Street) })}
        >
          <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
          {ALLIN_STREETS.map((x) => (
            <ToggleGroupItem key={x.id} value={x.id}>{x.label}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Section>
      <Section title={t('Result: {name}', { name: WON_RANGE_NAME })}>
        <div className="flex items-center gap-2">
          <Input type="number" min={0} inputMode="decimal" aria-label={t('Amount won or lost from, bb')} placeholder={t('From')} className="w-24" value={draft.wonLo} onChange={(e) => set({ wonLo: e.target.value })} />
          <span className="text-muted-foreground" aria-hidden>-</span>
          <Input type="number" min={0} inputMode="decimal" aria-label={t('Amount won or lost to, bb')} placeholder={t('To')} className="w-24" value={draft.wonHi} onChange={(e) => set({ wonHi: e.target.value })} />
          <span className="text-sm text-muted-foreground">{t('bb, won or lost')}</span>
        </div>
      </Section>
    </div>
  );
}

function HandStrengthTab({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  return (
    <div className="flex flex-col gap-block">
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <Checkbox checked={draft.known} onCheckedChange={(c) => set({ known: c === true })} />
        {KNOWN_CARDS_LABEL}
      </label>
      <Section title={t('Preflop range (none = any)')}>
        <RangeCellsPicker selected={draft.cells} onChange={(cells) => set({ cells })} />
      </Section>
    </div>
  );
}

/** A From / To pair of selects; `custom` = the current value is not one range (shown as text). */
function RangeSelects({ label, from, to, fromOptions, toOptions, onChange, custom }: {
  label: string;
  from: number;
  to: number;
  fromOptions: { value: number; label: string }[];
  toOptions: { value: number; label: string }[];
  onChange: (from: number, to: number) => void;
  custom?: string;
}) {
  return (
    <Section title={label}>
      <div className="flex items-center gap-2">
        <Select value={String(from)} onValueChange={(v) => onChange(Number(v), to)}>
          <SelectTrigger size="sm" className="w-36" aria-label={t('{label} from', { label })}><SelectValue /></SelectTrigger>
          <SelectContent>{fromOptions.map((o) => <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">{t('to')}</span>
        <Select value={String(to)} onValueChange={(v) => onChange(from, Number(v))}>
          <SelectTrigger size="sm" className="w-36" aria-label={t('{label} to', { label })}><SelectValue /></SelectTrigger>
          <SelectContent>{toOptions.map((o) => <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
        {custom && <span className="text-xs text-subtle-foreground">{t('Now: {value}', { value: custom })}</span>}
      </div>
    </Section>
  );
}

const DAY_OPTIONS = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: d, label: DAY_NAMES[d] }));
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: MONTH_NAMES[i + 1] }));

function SessionTab({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  const tod = draft.hours.length ? timeOfDayRange(draft.hours) : { from: 0, to: 24 };
  const days = draft.days.length ? daysRange(draft.days) : { from: 1, to: 7 };
  const months = draft.months.length ? monthsRange(draft.months) : { from: 1, to: 12 };
  return (
    <div className="flex flex-col gap-block">
      <DatePeriodPanel value={draft.period} allowLastSession onChange={(period) => set({ period })} />
      <RangeSelects
        label={t('Time of Day')}
        from={tod?.from ?? 0}
        to={tod?.to ?? 24}
        fromOptions={HOURS.map((h) => ({ value: h, label: hhmm(h) }))}
        toOptions={HOURS.map((h) => ({ value: h + 1, label: hhmm(h + 1) }))}
        onChange={(from, to) => set({ hours: timeOfDayHours(from, to) })}
        custom={tod ? undefined : timeOfDayLabel(draft.hours)}
      />
      <RangeSelects
        label={t('Day of Week')}
        from={days?.from ?? 1}
        to={days?.to ?? 7}
        fromOptions={DAY_OPTIONS}
        toOptions={DAY_OPTIONS}
        onChange={(from, to) => { const v = daysOfWeek(from, to); set({ days: v.length === 7 ? [] : v }); }}
        custom={days ? undefined : daysLabel(draft.days)}
      />
      <RangeSelects
        label={t('Month of Year')}
        from={months?.from ?? 1}
        to={months?.to ?? 12}
        fromOptions={MONTH_OPTIONS}
        toOptions={MONTH_OPTIONS}
        onChange={(from, to) => { const v = monthsOf(from, to); set({ months: v.length === 12 ? [] : v }); }}
        custom={months ? undefined : monthsLabel(draft.months)}
      />
    </div>
  );
}

/** Footer left: "+ Custom Filter", or the set custom filter with edit / delete. */
function CustomFilterControl({ custom, onEdit, onDelete }: { custom: LineStep | null; onEdit: () => void; onDelete: () => void }) {
  if (!custom) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="inline-flex h-control items-center gap-1 rounded-pill border border-border pr-4 pl-3 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus className="size-3.5" aria-hidden />
        {t('Custom Filter')}
      </button>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onEdit}
            className="max-w-56 truncate rounded-control px-1 text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('Custom Filter')}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm">{lineStepDescription(custom)}</TooltipContent>
      </Tooltip>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Edit custom filter')} onClick={onEdit}>
        <Pencil aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Delete custom filter')} onClick={onDelete}>
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}

function FilterForm({ value, onApply, onCancel, initialTab }: Omit<FilterDialogProps, 'open' | 'onOpenChange'> & { onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(value));
  const [tab, setTab] = useState<FilterTab>(initialTab ?? 'quick');
  const [builderOpen, setBuilderOpen] = useState(false);
  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const fileRef = useRef<HTMLInputElement>(null);
  // Save: the dialog's working copy, unapplied edits included (as Hand2Note's Save does),
  // as a JSON download (Blob + <a download>)
  const save = () => {
    const url = URL.createObjectURL(new Blob([serializeFilter(toSteps(draft))], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = FILTER_FILE_NAME;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
  // Load: the file's filter replaces the whole draft, the steps the dialog does not edit included;
  // nothing applies until Apply; a file that is not a filter is ignored (as in Hand2Note)
  const load = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    const steps = parseFilter(await file.text());
    if (steps) setDraft(toDraft(steps));
  };
  const actionsDsl = rowsToDsl(draft.rows);
  const marks = {
    quick: draft.quick.length > 0 || draft.allin === 'preflop' || draft.allin === 'flop',
    positions: draft.pos.length > 0,
    general: draft.stakes.length > 0 || draft.mode !== '' || draft.tsize != null || draft.room != null || num(draft.lo) != null || num(draft.hi) != null
      || draft.allin !== '' || draft.reached !== '' || draft.lastact !== '' || (num(draft.wonLo) ?? 0) > 0 || num(draft.wonHi) != null,
    actions: actionsDsl !== '',
    strength: draft.known || rangeFilter(draft.cells).length > 0,
    session: draft.period.kind !== 'all' || draft.hours.length > 0 || draft.days.length > 0 || draft.months.length > 0,
  };
  return (
    <>
      <Tabs value={tab} onValueChange={(v) => setTab(v as FilterTab)}>
        <TabsList variant="line">
          <TabsTrigger value="quick" marker={marks.quick}>{t('Quick Filters')}</TabsTrigger>
          <TabsTrigger value="positions" marker={marks.positions}>{t('Positions')}</TabsTrigger>
          <TabsTrigger value="general" marker={marks.general}>{t('General')}</TabsTrigger>
          <TabsTrigger value="actions" marker={marks.actions}>{t('Actions')}</TabsTrigger>
          <TabsTrigger value="strength" marker={marks.strength}>{t('Hand Strength')}</TabsTrigger>
          <TabsTrigger value="session" marker={marks.session}>{t('Session')}</TabsTrigger>
        </TabsList>
        <div className="min-h-56 pt-3">
          <TabsContent value="quick"><QuickTab draft={draft} set={set} /></TabsContent>
          <TabsContent value="positions"><PositionsTab draft={draft} set={set} /></TabsContent>
          <TabsContent value="general"><GeneralTab draft={draft} set={set} /></TabsContent>
          <TabsContent value="actions"><ActionsTab rows={draft.rows} onChange={(rows) => set({ rows })} /></TabsContent>
          <TabsContent value="strength"><HandStrengthTab draft={draft} set={set} /></TabsContent>
          <TabsContent value="session"><SessionTab draft={draft} set={set} /></TabsContent>
        </div>
      </Tabs>
      <DialogFooter className="sm:justify-between">
        <div className="flex items-center gap-1">
          <CustomFilterControl custom={draft.custom} onEdit={() => setBuilderOpen(true)} onDelete={() => set({ custom: null })} />
          <Button type="button" variant="ghost" size="sm" onClick={save}>
            <Download aria-hidden />
            {t('Save')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
            <Upload aria-hidden />
            {t('Load')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            aria-label={t('Filter file')}
            onChange={(e) => void load(e.target.files?.[0])}
          />
        </div>
        <div className="flex gap-2">
          {/* Hand2Note's order: Cancel, Reset, Apply */}
          <Button type="button" variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
          <Button type="button" variant="ghost" onClick={() => setDraft((d) => ({ ...EMPTY, other: d.other }))}>{t('Reset')}</Button>
          <Button type="button" disabled={actionsDsl.length > LINE_MAX_LENGTH || rowsIssues(draft.rows).length > 0} onClick={() => onApply(toSteps(draft))}>{t('Apply')}</Button>
        </div>
      </DialogFooter>
      <LineBuilderDialog
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        initial={draft.custom}
        onOk={(custom) => set({ custom })}
      />
    </>
  );
}

export default function FilterDialog({ open, onOpenChange, value, onApply, initialTab }: FilterDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--app-h)-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('Filter')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Choose the filters for this report page.')}</DialogDescription>
        </DialogHeader>
        <FilterForm
          value={value}
          initialTab={initialTab}
          onCancel={() => onOpenChange(false)}
          onApply={(steps) => {
            onApply(steps);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
