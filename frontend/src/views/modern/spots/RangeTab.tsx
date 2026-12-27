/**
 * Two tabs of a spot on the Spots page (docs/specs/MODERN-UI.md "Spots", "Preflop Range and Hand
 * Strength"; the Ranges tab of the rail until the spot got tabs): Preflop Range (`streets` =
 * preflop), what the player does with each starting hand at the spot in the filter, and Hand
 * Strength (flop, turn, river), what his hands were there. The spot's own head is the page's.
 *
 * - Above the grid (RangeHeader, bare): how the spot's decision splits and the selection's totals.
 * - Preflop: one 13x13 grid (DecisionGrid). At a decision spot each cell is that hand's split of
 *   fold / call / raise (lib/ranges/decisions.ts reads it from the preflop-range counts of the spot
 *   and of each decision); a money view shows the profit per hand. Without a decision the grid
 *   counts hands and says what to pick; at a filter ending on his own action it offers the step
 *   back. The target range is a dashed outline on the same grid, its lists beside it.
 * - Flop / Turn / River: the hand values of the street (HandValueTable).
 *
 * Picking cells or categories pushes a `cells` / `hv` step into the filter, as before; the grid and
 * the table read the filter without their own step. The Spots panel (SpotPanel) passes a `source`
 * instead: its path and its own chips, never the global filter. Data: the existing report endpoints
 * only.
 */
import { t } from '@/lib/i18n';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import DecisionGrid, { type GridCellLook } from '@/components/ranges/DecisionGrid';
import GridLegend, { type GridMode } from '@/components/ranges/GridLegend';
import HandValueTable from '@/components/ranges/HandValueTable';
import RangeHeader, { type RangeSelectionFigure } from '@/components/ranges/RangeHeader';
import RangeTargetPanel from '@/components/ranges/RangeTargetPanel';
import { useRangeDecisions } from '@/components/ranges/use-range-decisions';
import { useRangeTargets } from '@/components/ranges/use-range-targets';
import { Button } from '@/components/ui/button';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { count, grouped, handCount, moneyTone, signed, toneClass } from '@/lib/format';
import { rangeLevelShade } from '@/lib/chart-theme';
import { SESSION_LINK, isScopeStep, pillLabel, scopeStep } from '@/lib/modern/filter';
import {
  RANGE_CELL_MIN_HANDS, cellFill, cellProfitPerHand, cellShareText, cellText, countText, lastSpotStep,
  partsText, playedCells, profitFill, selectionCaption, sumCells, type DecisionCell, type RangeLens,
} from '@/lib/ranges/decisions';
import { activeTarget, compareTarget, drawTarget, listText } from '@/lib/ranges/target';
import { madeHandWords } from '@/lib/reports/hand-groups';
import { handStrengthQuery } from '@/lib/reports/queries';
import {
  ALL_CLASSES, gtoWizardText, invertClasses, rangeExportCells, rangeExportFileName, rangeFilter, rangeText, shownRange,
} from '@/lib/reports/range-grid';
import { setShowActionProfit, useShowActionProfit } from '@/lib/reports/range-prefs';
import { stepLabel } from '@/lib/reports/steps';
import type { RangeCell, ReportQuery, Step, Street } from '@/lib/reports/types';
import { errorWords, isLineCard } from '@/lib/spots/card';
import { pathLabel, streetName } from '@/lib/spots/decisions';
import { partCut, pathParts } from '@/lib/spots/path';
import { downloadJson } from '@/lib/statistics/export';
import { useFilterNavigate, useModernFilter } from '../filter/FilterContext';

/** The postflop street picked on Hand Strength (the old Ranges key: a stored pick carries over). */
const STORAGE_KEY = 'ohm.modern.ranges.street';
const STREET_LABELS: Record<Street, string> = { preflop: t('preflop'), flop: t('flop'), turn: t('turn'), river: t('river') };

function readStreet(streets: readonly Street[]): Street {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return streets.find((s) => s === v) ?? streets[0];
  } catch {
    return streets[0];
  }
}

/** As wide as the window's height left under the frame, the spot's head, the tabs, the split and the grid's heading allow, within 20-42rem. */
const GRID_MAX_WIDTH = 'min(42rem, max(20rem, calc(var(--app-h) - 32rem)))';
/** The same with a note above the grid. */
const GRID_MAX_WIDTH_NOTED = 'min(42rem, max(20rem, calc(var(--app-h) - 36rem)))';

/** A line above the grid saying what it reads, with what to do next. */
function GridNote({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-dashed border-border px-cell-x py-2">
      <p className="text-sm text-muted-foreground">{children}</p>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

function moneyLook(value: number, hands: number, label: string, empty = false): GridCellLook {
  const fill = profitFill(value, hands);
  return {
    fill,
    number: value !== 0 ? signed(value, 2) : null,
    // on a money fill the colour is the fill's; the number stays readable
    numberClass: fill ? 'text-foreground' : toneClass(moneyTone(value, 2)),
    faded: hands < RANGE_CELL_MIN_HANDS,
    empty,
    label: `${label} · ${t('{value} bb per hand', { value: signed(value, 2) })}`,
  };
}

/**
 * What the grid reads and where a pick goes, when it isn't the global filter (the Spots panel: the
 * Spots path and the panel's own chips). `steps` are the situation's steps with the grid's own
 * (`cells` / `hv`) among them, as the filter's would be; `query` is the full query over them.
 */
export interface RangeSource {
  query: ReportQuery;
  steps: readonly Step[];
  /** Add or replace the grid's own step. */
  push: (step: Step) => void;
  /** Remove the step at an index of `steps`. */
  remove: (index: number) => void;
  /** "Step back: every decision"; absent: no such button. */
  setSteps?: (steps: Step[]) => void;
  /** The comparison is on (a note says the grid ignores it). */
  compare: boolean;
  /** Open the Hands tab on one starting hand; absent: the grid's Hands link is left out. */
  openHands?: (cls: string) => void;
}

export default function RangeTab({ streets, source, lens: initialLens = 'all' }: {
  /** Preflop Range: ['preflop']; Hand Strength: the three postflop streets; the Spots panel: all four. */
  streets: readonly Street[];
  /** Read and write somewhere other than the global filter (the Spots panel). */
  source?: RangeSource;
  /** The decision drawn at first (the panel's selected action). */
  lens?: RangeLens;
}) {
  const ctx = useModernFilter();
  const { setScope } = ctx;
  const filterSteps = source ? source.steps : ctx.filter.steps;
  const query = source ? source.query : ctx.query;
  const push = source ? source.push : ctx.push;
  const remove = source ? source.remove : ctx.remove;
  const truncate = source ? null : ctx.truncate;
  const setSteps = source ? source.setSteps ?? null : ctx.setSteps;
  const comparing = source ? source.compare : !!ctx.filter.compare;
  const navigate = useFilterNavigate();
  const [streetPick, setStreetState] = useState<Street>(() => readStreet(streets));
  const street = streets.includes(streetPick) ? streetPick : streets[0];
  // every class selected (Select All / Invert of nothing): no filter step, still drawn selected
  const [rangeAll, setRangeAll] = useState(false);
  const [lensPick, setLens] = useState<RangeLens>(initialLens);
  // a new selected action draws its own decision (state adjusted while rendering, no effect)
  const [lensFrom, setLensFrom] = useState<RangeLens>(initialLens);
  if (lensFrom !== initialLens) {
    setLensFrom(initialLens);
    setLens(initialLens);
  }
  const [inspected, setInspected] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const showProfit = useShowActionProfit();
  const setStreet = (s: Street) => {
    setStreetState(s);
    try {
      localStorage.setItem(STORAGE_KEY, s);
    } catch {
      // localStorage unavailable
    }
  };

  const preflop = street === 'preflop';
  const isOwn = useCallback(
    (s: Step) => (street === 'preflop' ? s.k === 'cells' : s.k === 'hv' && s.street === street),
    [street],
  );
  // `remove` takes an index in the filter's steps; the query's chain also holds the clean view
  const ownIndex = filterSteps.findIndex(isOwn);
  const own = query.chain.find(isOwn) ?? null;
  const ownQuery = useMemo<ReportQuery>(() => ({ ...query, chain: query.chain.filter((s) => !isOwn(s)) }), [query, isOwn]);
  const situationSteps = useMemo(() => filterSteps.filter((s) => !isOwn(s)), [filterSteps, isOwn]);

  const d = useRangeDecisions(ownQuery, situationSteps, preflop);
  const { plan, grid, base } = d;
  const decision = plan?.kind === 'decision' ? plan : null;
  const verbs = decision?.actions.map((a) => a.verb) ?? [];
  const lens: RangeLens = lensPick !== 'all' && !verbs.includes(lensPick) ? 'all' : lensPick;

  const [stored, setStored] = useRangeTargets(query.workspace_id);
  const target = activeTarget(stored);
  const isDrawing = drawing && target !== null;

  // ── selection ──
  const onCells = (selected: string[]) => {
    const picked = rangeFilter(selected); // all 169 classes = no filter
    setRangeAll(selected.length > 0 && picked.length === 0);
    if (picked.length) push({ k: 'cells', v: picked });
    else if (ownIndex >= 0) remove(ownIndex);
  };
  const onHv = (cats: string[]) => {
    if (street === 'preflop') return;
    if (cats.length) push({ k: 'hv', street, cats });
    else if (ownIndex >= 0) remove(ownIndex);
  };
  const cells = shownRange(own && own.k === 'cells' ? own.v : [], rangeAll);
  const cats = own && own.k === 'hv' ? own.cats : [];
  const openHandsOf = (cls: string) => {
    if (source) {
      source.openHands?.(cls);
      return;
    }
    onCells([cls]);
    navigate('/explore/hands', { state: SESSION_LINK });
  };
  const canOpenHands = !source || source.openHands !== undefined;

  // ── what each cell shows ──
  const baseBy = useMemo(() => new Map((base?.cells ?? []).map((c): [string, RangeCell] => [c.cls, c])), [base]);
  const mode: GridMode = showProfit ? 'profit' : grid ? 'decisions' : 'count';
  const look = (cls: string): GridCellLook => {
    const cell: DecisionCell | undefined = grid?.cells.get(cls);
    if (cell) {
      if (!showProfit) {
        return { fill: cellFill(cell, lens), number: cellShareText(cell, lens), faded: cell.thin, empty: cell.hands === 0, label: cellText(cell) };
      }
      const pp = cellProfitPerHand(cell, lens);
      if (!pp) return { fill: null, number: null, faded: cell.hands > 0, empty: cell.hands === 0, label: cellText(cell) };
      return moneyLook(pp.value, pp.hands, cellText(cell));
    }
    const b = baseBy.get(cls);
    const hands = b?.hands ?? 0;
    if (showProfit && b && hands > 0) return moneyLook(b.ap_bb / hands, hands, countText(cls, hands));
    const shade = rangeLevelShade(b?.level ?? 0);
    return {
      fill: hands > 0 ? `linear-gradient(${shade}, ${shade})` : null,
      number: hands > 0 ? count(hands) : null,
      faded: false,
      empty: hands === 0,
      label: countText(cls, hands),
    };
  };

  // ── target ──
  const lastSpot = lastSpotStep(situationSteps);
  const comparison = useMemo(() => {
    if (!target?.classes.length || !lastSpot || !base?.total) return null;
    if (plan?.kind === 'decision' && !grid) return null;
    return compareTarget(target.classes, grid ? playedCells(grid) : base.cells);
  }, [target, lastSpot, base, grid, plan]);
  const gridTarget = target && (target.classes.length > 0 || isDrawing)
    ? { classes: target.classes, states: comparison ? new Map([...comparison.cells].map(([k, v]) => [k, v.state])) : null }
    : null;

  // ── the head ──
  // The path as the card reads it (lib/spots/path.ts): the card's head above holds the crumbs, so
  // this head names the last part only
  const situation = pathParts(filterSteps).filter((p) => !isOwn(p.step));
  const lastPart = situation[situation.length - 1];
  const name = lastPart ? lastPart.label : t('All hands');
  const plain = situation.length ? '' : t('Every hand of the filter');

  const strength = useQuery({ ...handStrengthQuery(ownQuery), enabled: !preflop && cats.length > 0 });
  let selection: RangeSelectionFigure | null = null;
  if (preflop && cells.length > 0 && base) {
    const picked = cells.flatMap((c) => {
      const cell = grid?.cells.get(c);
      return cell ? [cell] : [];
    });
    const sum = grid ? sumCells(picked) : null;
    selection = {
      caption: selectionCaption(cells.length),
      list: listText(cells),
      hands: sum ? sum.hands : cells.reduce((s, c) => s + (baseBy.get(c)?.hands ?? 0), 0),
      split: sum && sum.hands > 0 ? partsText(sum.parts) : null,
    };
  } else if (!preflop && cats.length > 0) {
    const report = strength.data?.streets?.find((s) => s.street === street);
    const rows = report?.rows.filter((r) => cats.includes(r.key)) ?? [];
    selection = {
      caption: t('Selected on the {street}', { street: streetName(street).toLowerCase() }),
      list: cats.map((c) => madeHandWords(c) ?? c).join(', '),
      hands: rows.reduce((s, r) => s + r.hands, 0),
      split: null,
    };
  }

  const removeLast = lastPart && truncate && (
    <Button variant="outline" size="sm" onClick={() => (lastPart.kind === 'step' ? remove(lastPart.first) : truncate(partCut(lastPart)))}>
      {t('Remove “{name}”', { name: lastPart.label })}
    </Button>
  );
  const widenDate = !source && scopeStep(ctx.filter, 'date') && (
    <Button variant="outline" size="sm" onClick={() => setScope('date', null)}>{t('All dates')}</Button>
  );
  const errorText = d.error ? errorWords(d.error) : null;
  const noHands = d.spot?.hands === 0 || base?.total === 0;

  // ── the grid's menus ──
  const copyText = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success(t('Range copied')),
      () => toast.error(t('Could not copy the range')),
    );
  };
  const exportRange = () => {
    if (!base) return;
    downloadJson(rangeExportCells(base.cells, base.total, 'report'), rangeExportFileName());
    toast.success(t('Export successful'), { description: t('Preflop range with {hands} has been exported', { hands: handCount(base.total) }) });
  };
  const menuItems = [
    { key: 'all', label: t('Select All'), run: () => onCells([...ALL_CLASSES]) },
    { key: 'none', label: t('Unselect All'), run: () => onCells([]), disabled: cells.length === 0 },
    { key: 'invert', label: t('Invert'), run: () => onCells(invertClasses(cells)) },
    null,
    { key: 'copy', label: t('Copy'), run: () => copyText(rangeText(cells)), disabled: cells.length === 0 },
    { key: 'gto', label: t('Copy As GTO Wizard Range'), run: () => base && copyText(gtoWizardText(base.cells)), disabled: !base?.total },
    { key: 'json', label: t('Export As Json…'), run: exportRange, disabled: !base?.total },
  ];
  const contextMenu = menuItems.map((m, i) => (m === null
    ? <ContextMenuSeparator key={i} />
    : <ContextMenuItem key={m.key} disabled={m.disabled} onSelect={m.run}>{m.label}</ContextMenuItem>));

  // ── what the grid reads, said above it ──
  let note: ReactNode = null;
  if (plan?.kind === 'none') {
    // a line of the map counts the hands that took it; a level points at the next column
    note = lastSpot === null ? (
      <GridNote>
        {isLineCard(situationSteps)
          ? t('This spot is a line of the map, picked by how the hand went, so the grid counts the hands that took it: for a line that ends on your action, the hands you played it with.')
          : t('No decision of yours in this spot, so the grid only counts the hands dealt. Pick your move in the next column to see what you do with each hand.')}
      </GridNote>
    ) : (
      <GridNote>{t('The filter ends on something that is not a decision of yours, so the grid counts its hands.')}</GridNote>
    );
  } else if (plan?.kind === 'unsplit') {
    note = <GridNote>{t('This spot’s decision can’t be split by starting hand here, so the grid counts its hands.')}</GridNote>;
  } else if (plan?.kind === 'own_action') {
    note = (
      <GridNote actions={setSteps && (
        <Button variant="outline" size="sm" onClick={() => setSteps(plan.back)}>
          <ArrowLeft aria-hidden />
          {t('Step back: every decision')}
        </Button>
      )}>
        {t('The filter ends on your “{action}”: every hand here took it, so the grid counts them. Step back to see how each hand splits between the decisions.', { action: pathLabel(plan.action, stepLabel) })}
      </GridNote>
    );
  }

  const inspectedHands = inspected ? (grid?.cells.get(inspected)?.hands ?? baseBy.get(inspected)?.hands ?? 0) : 0;
  const info = !inspected ? (
    <span>{t('Point at a hand to read it. Press to select, drag to paint, shift for a rectangle.')}</span>
  ) : (
    <>
      <span className="min-w-0 truncate text-foreground">{look(inspected).label}</span>
      {inspectedHands > 0 && canOpenHands && (
        <Button variant="ghost" size="xs" onClick={() => openHandsOf(inspected)}>
          {t('Hands')}
          <ChevronRight aria-hidden />
        </Button>
      )}
    </>
  );

  let preflopBody: ReactNode;
  if (errorText) {
    // the head says what went wrong; the grid stops there
    preflopBody = removeLast ? <div className="flex px-1">{removeLast}</div> : null;
  } else if (d.pending || !base) {
    preflopBody = <Skeleton className="aspect-square w-full max-w-2xl" aria-busy />;
  } else if (noHands) {
    preflopBody = (
      <GridNote actions={<>{removeLast}{widenDate}</>}>
        {t('No hands in this spot. Go back a step or widen the date and stakes.')}
      </GridNote>
    );
  } else {
    preflopBody = (
      <>
        {note}
        <DecisionGrid
          look={look}
          selected={cells}
          onSelect={onCells}
          target={gridTarget}
          drawing={isDrawing}
          onDraw={(classes) => target && setStored((s) => drawTarget(s, target.id, classes))}
          onInspect={(cls) => cls && setInspected(cls)}
          menu={contextMenu}
          label={t('Preflop range')}
        />
        <div className="flex min-h-control items-center gap-2 px-1 text-sm text-muted-foreground" aria-live="polite">{info}</div>
        {base.total < (d.spot?.hands ?? 0) && (
          <p className="px-1 text-xs text-muted-foreground">
            {t('{known} of the {hands} hands have known cards; the grid reads those.', { known: grouped(base.total), hands: grouped(d.spot?.hands ?? 0) })}
          </p>
        )}
      </>
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-block">
      <RangeHeader
        bare
        name={name}
        plain={plain}
        hands={d.spot?.hands ?? null}
        loading={!d.spot && !d.error}
        error={errorText}
        decision={preflop && decision && grid ? { title: decision.title, totals: grid.totals, rest: grid.rest } : null}
        splitting={preflop && d.splitting}
        selection={selection}
      >
        {comparing && (
          <p className="text-xs text-subtle-foreground">{t('The comparison is not drawn here: the grid and the table show the filter’s own hands.')}</p>
        )}
      </RangeHeader>

      {streets.length > 1 && (
        <ToggleGroup type="single" value={street} onValueChange={(v) => v && setStreet(v as Street)} aria-label={t('Street')} className="self-start">
          {streets.map((s) => (
            <ToggleGroupItem key={s} value={s} className="h-control px-3 text-xs capitalize">
              {STREET_LABELS[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {preflop ? (
        <div className="flex flex-wrap items-start gap-gutter">
          <section
            aria-labelledby="ranges-grid-title"
            className="flex min-w-72 flex-1 basis-lg flex-col gap-2"
            // the whole grid fits under the head without scrolling: no wider than the height left
            style={{ maxWidth: note ? GRID_MAX_WIDTH_NOTED : GRID_MAX_WIDTH }}
          >
            <div className="flex min-h-row flex-wrap items-center gap-x-3 gap-y-1 px-1">
              <h2 id="ranges-grid-title" className="text-label font-medium tracking-wide text-muted-foreground uppercase">
                {showProfit ? t('What it won') : grid ? t('What you do') : t('Hands per starting hand')}
              </h2>
              <span className="min-w-0 text-xs text-muted-foreground">
                {decision ? decision.title : d.splitting ? t('Reading each hand’s decisions…') : ''}
              </span>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={showProfit ? 'profit' : 'decisions'}
                  onValueChange={(v) => v && setShowActionProfit(v === 'profit')}
                  aria-label={t('What the cells show')}
                >
                  <ToggleGroupItem value="decisions" className="h-control px-3 text-xs">{decision ? t('Decisions') : t('Hands')}</ToggleGroupItem>
                  <ToggleGroupItem value="profit" className="h-control px-3 text-xs" title={t('Action Profit per hand, bb: what the decisions won against folding')}>{t('Profit')}</ToggleGroupItem>
                </ToggleGroup>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={t('More')}><MoreHorizontal aria-hidden /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {menuItems.map((m, i) => (m === null
                      ? <DropdownMenuSeparator key={i} />
                      : <DropdownMenuItem key={m.key} disabled={m.disabled} onSelect={m.run}>{m.label}</DropdownMenuItem>))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            {preflopBody}
          </section>
          <aside className="flex w-80 min-w-0 shrink-0 flex-col gap-gutter">
            <GridLegend mode={mode} verbs={verbs} lens={lens} onLens={setLens} />
            <RangeTargetPanel
              stored={stored}
              setStored={setStored}
              comparison={comparison}
              readable={lastSpot !== null}
              loading={d.pending || d.splitting}
              decision={grid !== null}
              situation={ownQuery.chain.filter((s) => !isScopeStep(s)).map(pillLabel).join(', ')}
              drawing={isDrawing}
              onDrawingChange={setDrawing}
              onShow={onCells}
            />
          </aside>
        </div>
      ) : (
        <HandValueTable street={street} query={ownQuery} selected={cats} onSelect={onHv} />
      )}
    </div>
  );
}
