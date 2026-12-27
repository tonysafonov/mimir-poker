/**
 * The detail panel of the selected Spots row (docs/specs/MODERN-UI.md "Spots" › "Panel"), under the
 * columns (beside them from 1600 px: the screen's layout). One layout for every row:
 *
 * - **Head** (PanelHead): the path above, the row's title, hands with the rate against the field,
 *   the money; Save this spot (the saved list stays on the bar) and Use in other tabs (the row's
 *   steps as one removable pill on the bar). Read from the row's own numbers, so it costs no
 *   request; a path past the map reads POST /api/reports/spot.
 * - **Default block** by the row's kind (lib/spots/panel.ts `panelKind`): your postflop bet → Your
 *   bet (POST /api/reports/spot-lines); a preflop decision → the Action Profit of each choice (Next
 *   Actions over the decision, one request); an answer → their rate against the field; a level →
 *   the head only.
 * - **Tabs** Range (the preflop grid with the target, the hand strength per street, the hand groups
 *   beside), Stats, Graph (the results graph over the row's chain): closed until picked; a picked
 *   tab follows the rows. On a preflop decision the grid splits the whole decision by choice (the
 *   row's choice as the lens) and the hand groups read the hands where you made the row's choice
 *   (`decisionChoiceStep`), with its Action Profit per group, so their count is the row's.
 * - **Split by** (the lower table, `BREAKDOWN_GROUPS`): a row narrows the panel only, as a chip; the
 *   columns don't change. So does a stat, a hand group or a cell picked on the grid.
 * - **Hands**, closed: the reader list over the row's chain, and "Open in Hands" (the row as the
 *   bar's pill, then the Hands tab).
 *
 * Cheap browsing: the head follows the selection at once; everything else waits until it has held
 * still for 250 ms (`useSettled`) and shows the last row's answer greyed meanwhile; a superseded
 * request is cancelled through react-query's `signal` once nothing reads it. Postflop Action Profit
 * is not shown: the backend has no source for it yet.
 *
 * Not checked against Hand2Note: our own panel.
 */
import { t, tc } from '@/lib/i18n';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Share2, X } from 'lucide-react';
import HandGroupReport from '@/components/reports/HandGroupReport';
import SplitReport, { type SplitPresentation } from '@/components/reports/SplitReport';
import GraphTab from '@/components/reports/tabs/GraphTab';
import StatsTab from '@/components/reports/tabs/StatsTab';
import DecisionTable from '@/components/spots/DecisionTable';
import AnswerRate from '@/components/spots/panel/AnswerRate';
import BetSizes from '@/components/spots/panel/BetSizes';
import PanelHands from '@/components/spots/panel/PanelHands';
import PanelHead from '@/components/spots/panel/PanelHead';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useSettled } from '@/hooks/useSettled';
import { foldBaselines, vsFold } from '@/lib/focus/fold-cost';
import { nodeLines } from '@/lib/focus/lines';
import type { SpotTreeResponse } from '@/lib/focus/types';
import { grouped } from '@/lib/format';
import { SESSION_LINK, isSpotStep, pillLabel, withoutSpotPill } from '@/lib/modern/filter';
import { spotQuery, splitQuery } from '@/lib/reports/queries';
import type { SplitRow, SplitType, Step } from '@/lib/reports/types';
import { SHORT_COLUMN_HEADERS, errorWords, shortColumnIds } from '@/lib/spots/card';
import type { SpotColumns } from '@/lib/spots/columns';
import { decisionGroups, ownDecision, rowName, type Verb } from '@/lib/spots/decisions';
import {
  PANEL_TABS, betNode, decisionChoiceStep, decisionPath, endsOnLine, linesQuery, narrowWith, narrowWithout, panelHead, panelKind, panelTabs, parentItem, pathQuery,
  rateBlock, rowVerb, shownSplit, shownTab, splitGroups, unreadable, type PanelTab,
} from '@/lib/spots/panel';
import { situationSteps } from '@/lib/spots/saved';
import { isSpotSplit, rowStep, splitLabel } from '@/lib/spots/splits';
import { spotLinesQuery } from '@/lib/spots/tree';
import { cn } from '@/lib/utils';
import { useFilterNavigate, useModernFilter } from '../filter/FilterContext';
import { SaveSpotButton } from '../shell/SavedSpotsMenu';
import RangeTab from './RangeTab';

/** A choice's word, as the line rows say it (`tc('line', …)`). */
const VERB_WORDS: Record<Verb, string> = { fold: 'Fold', check: 'Check', call: 'Call', bet: 'Bet', raise: 'Raise' };

/** How long the selection holds still before the panel asks for anything. */
const SETTLE_MS = 250;
const ALL_STREETS = ['preflop', 'flop', 'turn', 'river'] as const;
/** Room for a decision's name in the split's entry column. */
const ENTRY_WIDTH = 240;

function BlockSkeleton() {
  return (
    <div className="flex flex-col gap-1" aria-busy>
      {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-row w-full" />)}
    </div>
  );
}

/** A closed-by-default part of the panel: a heading button, actions at the right, the content once open. */
function Fold({ id, title, open, onOpenChange, actions, children }: {
  id: string;
  title: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 border-t border-border-subtle pt-2">
      <div className="flex min-h-row flex-wrap items-center gap-2">
        <Button
          id={`${id}-title`}
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => onOpenChange(!open)}
          className="text-label font-medium tracking-wide text-muted-foreground uppercase"
        >
          <Icon aria-hidden />
          {title}
        </Button>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {open && <div id={`${id}-body`} className="min-w-0">{children}</div>}
    </section>
  );
}

export interface SpotPanelProps {
  /** The columns of the Spots path (lib/spots/columns.ts `buildColumns`); the panel reads its selection. */
  model: SpotColumns;
  /** The `start` tree when read: a preflop level's vs fold. */
  start?: SpotTreeResponse;
  className?: string;
}

export default function SpotPanel({ model, start, className }: SpotPanelProps) {
  const { filter, spotsQuery: query, spotToOtherTabs } = useModernFilter();
  const navigate = useFilterNavigate();

  // ── the selection: at once for the head, settled for everything that asks ──
  const sel = model.selection;
  const selKey = `${JSON.stringify(sel.path)}|${sel.item?.id ?? ''}`;
  const settled = useSettled(model, selKey, SETTLE_MS);
  const now = settled.value.selection;
  const waiting = !settled.settled;
  const kind = panelKind(now);
  const shownKind = panelKind(sel);

  // ── the panel's own chips (a split row, a stat, a cell), per row ──
  const [chips, setChips] = useState<{ key: string; steps: Step[] }>({ key: settled.key, steps: [] });
  const narrow = useMemo(() => (chips.key === settled.key ? chips.steps : []), [chips, settled.key]);
  const changeNarrow = useCallback((change: (steps: Step[]) => Step[]) => {
    setChips((c) => ({ key: settled.key, steps: change(c.key === settled.key ? c.steps : []) }));
  }, [settled.key]);
  const addChip = useCallback((step: Step) => changeNarrow((s) => narrowWith(s, step)), [changeNarrow]);

  const rowQuery = useMemo(() => pathQuery(query, now.path, narrow), [query, now.path, narrow]);
  const readable = !unreadable(now);

  // ── the head ──
  const atRoot = sel.path.branch === null && sel.path.steps.length === 0;
  // a path past the map (a Stats link, a saved spot): no row holds its numbers
  const pastMap = !sel.item && !sel.node && sel.path.steps.length > model.base.length;
  const headSpot = useQuery({ ...spotQuery(pathQuery(query, now.path)), enabled: !waiting && pastMap && !now.item && !now.node });
  const rootTotal = model.columns[0]?.total ?? null;
  const baselines = useMemo(() => (start ? foldBaselines(start) : null), [start]);
  const headNode = sel.item?.node ?? (sel.item ? null : sel.node);
  const preflopLevel = sel.path.branch === 'start' && shownKind === 'level' && headNode !== null;
  const vs = preflopLevel && headNode && baselines ? vsFold(headNode, baselines.get(headNode.id) ?? null) : null;
  const head = panelHead(sel, { total: rootTotal, spot: pastMap && !waiting ? headSpot.data ?? null : null, vsFold: vs });

  const kept = useMemo(() => situationSteps(withoutSpotPill(filter)), [filter]);
  const ownSteps = useMemo(() => [...sel.path.steps, ...narrow], [sel.path.steps, narrow]);
  const openInHands = useCallback((steps: readonly Step[]) => {
    spotToOtherTabs(steps);
    navigate('/explore/hands', { state: SESSION_LINK });
  }, [spotToOtherTabs, navigate]);
  const usable = !atRoot && !unreadable(sel);
  // nothing to save or hand over at the root: no steps
  const actions = ownSteps.length === 0 ? null : (
    <>
      <SaveSpotButton steps={[...kept, ...ownSteps]} />
      <span title={usable ? t('Narrow every other tab to this spot: one pill on the bar, removable there') : t('Pick a spot first.')} className="inline-flex">
        <Button variant="ghost" size="sm" disabled={!usable} onClick={() => spotToOtherTabs(ownSteps)}>
          <Share2 aria-hidden />
          {t('Use in other tabs')}
        </Button>
      </span>
    </>
  );

  // ── the default block ──
  const bet = betNode(now);
  // the lines are read at the node: only the chips that don't move the hit (plain steps) apply
  const linesBase = useMemo(() => {
    const q = linesQuery(query, settled.value);
    return { ...q, chain: [...q.chain, ...narrow.filter((s) => !isSpotStep(s))] };
  }, [query, settled.value, narrow]);
  const lines = useQuery({
    ...spotLinesQuery(linesBase, now.path.branch ?? 'pot', bet?.keys ?? {}),
    enabled: !waiting && kind === 'bet' && bet !== null,
  });
  const decisionQuery = useMemo(() => pathQuery(query, decisionPath(now.path), narrow), [query, now.path, narrow]);
  const next = useQuery({ ...splitQuery('next_actions', decisionQuery), enabled: !waiting && kind === 'preflop' });
  const nextRows = next.data?.type === 'next_actions' ? next.data.rows : undefined;
  const parent = kind === 'preflop' ? parentItem(settled.value) : null;
  const decided = nextRows ? ownDecision(decisionGroups(nextRows), parent?.node ? nodeLines(parent.node, undefined) : null, false) : null;
  const verb = rowVerb(now.item);

  let block: ReactNode = null;
  if (!readable) {
    block = <p className="px-1 text-sm text-muted-foreground">{t('No filter says exactly these hands (they fit no row of the level), so nothing more can be read for them.')}</p>;
  } else if (kind === 'bet') {
    block = (
      <BetSizes
        lines={lines.data?.lines ?? []}
        loading={waiting || lines.isPending}
        error={lines.isError ? errorWords(lines.error).text : null}
        capped={!!lines.data?.sizes_capped}
      />
    );
  } else if (kind === 'preflop') {
    block = decided?.own ? (
      <div className="flex flex-col gap-1">
        <DecisionTable group={decided.own} priced={decided.priced} selected={verb} />
        <p className="px-1 text-xs text-muted-foreground">{t('Action Profit: what each choice won against folding at this point, bb per decision.')}</p>
      </div>
    ) : next.isError ? (
      <p role="alert" className="px-1 text-sm text-muted-foreground">{errorWords(next.error).text}</p>
    ) : !nextRows || waiting ? <BlockSkeleton /> : (
      <p className="px-1 text-sm text-muted-foreground">{t('No decision of yours to price here.')}</p>
    );
  } else if (kind === 'answer' && now.item) {
    const r = rateBlock(now.item);
    block = r ? <AnswerRate block={r} /> : null;
  }

  // ── tabs ──
  // a picked tab follows the rows; closing them holds for rows of the same kind (a preflop decision opens on Range again)
  const [picked, setPicked] = useState<{ tab: PanelTab | 'none'; kind: string } | null>(null);
  const pickedTab = picked === null || (picked.tab === 'none' && picked.kind !== kind) ? null : picked.tab;
  const tabs = panelTabs(kind, now);
  const tab = shownTab(pickedTab, kind, now);
  // a click on the open tab closes it, so the panel asks for nothing it doesn't show
  const setTab = (v: string) => setPicked({ tab: PANEL_TABS.find((x) => x.id === v)?.id ?? 'none', kind });
  const rangeQuery = kind === 'preflop' ? decisionQuery : rowQuery;
  const rangeBase = kind === 'preflop' ? decisionPath(now.path) : now.path;
  // a preflop decision's hand groups: the hands where you made the row's choice (its count is the row's)
  const choice = kind === 'preflop' ? decisionChoiceStep(rangeBase, verb) : null;
  const groupsQuery = useMemo(() => (choice ? { ...decisionQuery, chain: [...decisionQuery.chain, choice] } : rangeQuery), [choice, decisionQuery, rangeQuery]);
  const rangeSpot = useQuery({ ...spotQuery(groupsQuery), enabled: !waiting && tab === 'range' });
  const rangeSource = useMemo(() => {
    const base = rangeBase.steps;
    return {
      query: rangeQuery,
      steps: [...base, ...narrow],
      push: addChip,
      remove: (index: number) => changeNarrow((s) => narrowWithout(s, index - base.length)),
      compare: !!filter.compare,
      openHands: (cls: string) => openInHands([...base, ...narrowWith(narrow, { k: 'cells', v: [cls] })]),
    };
  }, [rangeQuery, rangeBase.steps, narrow, addChip, changeNarrow, filter.compare, openInHands]);

  let tabBody: ReactNode = null;
  if (tab === 'range') {
    tabBody = (
      <div className="flex flex-wrap items-start gap-gutter">
        <div className="min-w-0 flex-[2_1_36rem]">
          <RangeTab streets={kind === 'preflop' ? ['preflop'] : ALL_STREETS} source={rangeSource} lens={kind === 'preflop' && verb ? verb : 'all'} />
        </div>
        <section aria-label={t('Hand groups')} className="flex min-w-0 flex-[1_1_22rem] flex-col gap-1">
          {choice && verb && (
            <p className="px-1 text-xs text-muted-foreground">
              {verb === 'fold'
                ? t('The hands where you folded here.')
                : t('The hands where you chose “{choice}” here, with what that choice won against folding.', { choice: tc('line', VERB_WORDS[verb]) })}
            </p>
          )}
          <HandGroupReport
            query={groupsQuery}
            spotKind={rangeSpot.data?.kind}
            outcomePicked={!choice && endsOnLine(rangeBase)}
            spotHands={choice && now.item ? now.item.hands : undefined}
            onOpenGroup={addChip}
            onDecide={choice || kind === 'preflop' ? undefined : addChip}
          />
        </section>
      </div>
    );
  } else if (tab === 'stats') {
    tabBody = <div className="max-w-5xl"><StatsTab query={rowQuery} onOpenStat={addChip} selectedKey={null} /></div>;
  } else if (tab === 'graph') {
    tabBody = <GraphTab query={rowQuery} height={240} />;
  }

  // ── split by ──
  const [splitOpen, setSplitOpen] = useState(false);
  const [pickedSplit, setPickedSplit] = useState<SplitType | null>(null);
  const groups = useMemo(() => splitGroups(now.path), [now.path]);
  const splitType = shownSplit(pickedSplit, groups);
  const splitResponse = useQuery({ ...splitQuery(splitType ?? 'positions', rowQuery), enabled: false });
  const splitColumns = splitResponse.data?.type === splitType ? splitResponse.data.columns : undefined;
  const presentation = useMemo<SplitPresentation | undefined>(() => (splitType ? {
    rowCaption: rowName,
    entryHeader: splitLabel(splitType),
    entryWidth: ENTRY_WIDTH,
    columnIds: splitColumns ? shortColumnIds(splitColumns) : [],
    headers: SHORT_COLUMN_HEADERS,
    percentSign: true,
    persistKey: `spots.panel.${splitType}`,
  } : undefined), [splitType, splitColumns]);
  const openSplitRow = useCallback((row: SplitRow) => {
    if (!splitType) return;
    addChip(rowStep(splitType, row));
    if (row.open_tab && isSpotSplit(row.open_tab)) setPickedSplit(row.open_tab);
  }, [addChip, splitType, setPickedSplit]);

  // ── hands ──
  const [handsOpen, setHandsOpen] = useState(false);
  const handsCount = narrow.length === 0 && sel.item ? sel.item.hands : null;

  return (
    <div aria-label={t('Spot detail')} className={cn('flex min-w-0 flex-col gap-block', className)}>
      <PanelHead
        head={head}
        letterKey={sel.item?.letters ? sel.item.key : null}
        loading={pastMap && (waiting || headSpot.isPending)}
        error={pastMap && headSpot.isError ? errorWords(headSpot.error) : null}
        actions={actions}
      />

      {narrow.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-1" aria-label={t('The panel is narrowed to')}>
          <span className="text-xs text-muted-foreground">{t('Panel narrowed to')}</span>
          {narrow.map((step, i) => (
            <Chip key={`${i}:${step.k}`} size="sm" className="gap-1 pr-0.5">
              {pillLabel(step)}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('Remove “{name}”', { name: pillLabel(step) })}
                onClick={() => changeNarrow((s) => narrowWithout(s, i))}
              >
                <X aria-hidden />
              </Button>
            </Chip>
          ))}
          <span className="text-xs text-subtle-foreground">{t('The head and the columns keep the row’s own numbers.')}</span>
        </div>
      )}

      {block && <div className={cn('min-w-0', waiting && 'opacity-60')}>{block}</div>}

      {tabs.length > 0 && (
        <section aria-label={t('More about this spot')} className={cn('flex min-w-0 flex-col gap-2', waiting && 'opacity-60')}>
          <ToggleGroup type="single" variant="outline" value={tab ?? ''} onValueChange={setTab} aria-label={t('What to show of this spot')} className="self-start">
            {PANEL_TABS.filter((x) => tabs.includes(x.id)).map((x) => (
              <ToggleGroupItem key={x.id} value={x.id} title={x.hint} className="h-control px-3 text-xs">{x.label}</ToggleGroupItem>
            ))}
          </ToggleGroup>
          {tabBody && !waiting && tabBody}
          {tabBody && waiting && <BlockSkeleton />}
        </section>
      )}

      {readable && groups.length > 0 && (
        <Fold
          id="spot-panel-split"
          title={t('Split by')}
          open={splitOpen}
          onOpenChange={setSplitOpen}
          actions={splitOpen && splitType && (
            <Select value={splitType} onValueChange={(v) => isSpotSplit(v) && setPickedSplit(v)}>
              <SelectTrigger size="sm" aria-label={t('Split by')} className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                {groups.map((g) => (
                  <SelectGroup key={g.label}>
                    <SelectLabel>{g.label}</SelectLabel>
                    {g.types.map((type) => <SelectItem key={type} value={type}>{splitLabel(type)}</SelectItem>)}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
        >
          {splitType && !waiting ? (
            <div className="flex flex-col gap-1">
              <p className="px-1 text-xs text-muted-foreground">{t('A row narrows this panel; the columns stay as they are.')}</p>
              <SplitReport key={splitType} type={splitType} query={rowQuery} selectedKey={null} onOpenRow={openSplitRow} presentation={presentation} />
            </div>
          ) : <BlockSkeleton />}
        </Fold>
      )}

      {readable && !atRoot && (
        <Fold
          id="spot-panel-hands"
          title={handsCount !== null ? t('Hands ({count})', { count: grouped(handsCount) }) : t('Hands')}
          open={handsOpen}
          onOpenChange={setHandsOpen}
          actions={(
            <Button variant="ghost" size="sm" onClick={() => openInHands(ownSteps)} title={t('Put this spot on the bar as a pill, then open the Hands tab')}>
              {t('Open in Hands')}
              <ChevronRight aria-hidden />
            </Button>
          )}
        >
          {waiting ? <BlockSkeleton /> : <PanelHands query={rowQuery} />}
        </Fold>
      )}
    </div>
  );
}
