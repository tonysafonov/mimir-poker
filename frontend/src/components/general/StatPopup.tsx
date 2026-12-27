import { idsKey, idsOfKey, targetOf } from '@/lib/players/target';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { Info, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import PreflopRangeTab from '@/components/reports/tabs/PreflopRangeTab';
import { actionRangesQueryKey, cellDetailQueryKey, cellNoAllinQueryKey, getActionRanges, getCellDetail, getCellNoAllin } from '@/lib/api-general';
import type {
  CellDetail,
  HeatMapAction,
  GeneralFilterParams,
  HandsSelection,
  ProfitRate,
  Ratio,
  SplitRow,
  StrengthBucket,
} from '@/lib/api-general';
import type { GeneralCellMeta } from '@/lib/h2n-layout';
import { formatBb100, grouped, handCount, shouldShowSample, winningsTone } from '@/lib/format';
import { formatRatio, popupTitle } from '@/lib/general-notation';
import type { ReportQuery, Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { statMismatchUrl } from '@/lib/community';
import { statAction, statTitle } from '@/lib/general-titles';
import BetSizesTab from './BetSizesTab';
import BoardsTab from './BoardsTab';
import type { SplitSelection } from './BoardsTab';
import GeneralHandList from './GeneralHandList';
import NextActionsTab from './NextActionsTab';
import RangeTab from './RangeTab';
import { recallTab, rememberTab } from '@/lib/popup-tab-memory';
import { defaultPopupTab } from '@/lib/popup-default-tab';
import { frequencyWithSample } from '@/lib/statistics/cell-info';
import { heatMapCells, heatMapSelection, readableSummary } from '@/lib/statistics/detail';
import { weakHint } from '@/lib/ranges/hand-values';
import { noAllinNote } from './no-allin';
import { SampleMark, SampleMarkContext } from './SampleMark';
import StrengthBar from './StrengthBar';
import { t } from '@/lib/i18n';

type HeatTab = `heat_${HeatMapAction}`;
type PopupTab = 'range' | 'boards' | 'bet_sizes' | 'next_actions' | 'hands' | HeatTab;

const TAB_LABELS: Record<PopupTab, string> = {
  range: t('Range'),
  boards: t('Boards'),
  bet_sizes: t('Bet Sizes'),
  next_actions: t('Next Actions'),
  hands: t('Hands'),
  heat_fold: t('Fold'),
  heat_raise: t('Raise'),
  heat_call: t('Call'),
  heat_check: t('Check'),
};

const HEAT_ACTIONS: HeatMapAction[] = ['fold', 'raise', 'call', 'check'];
const heatTab = (a: HeatMapAction): HeatTab => `heat_${a}`;


/** The popup title is the stat's full descriptive name, arrows drawn. */
function titleFor(meta: GeneralCellMeta): string {
  return popupTitle(statTitle(meta));
}

function RatioValue({ r, large }: { r: Ratio | { cases: number; opps: number }; large?: boolean }) {
  const d = formatRatio(r);
  return (
    <span className="inline-flex items-end gap-1">
      <span className={cn(large ? 'text-base' : 'text-sm', d.opacity < 1 ? 'text-subtle-foreground' : 'text-foreground')}>
        {d.text}
      </span>
      <SampleMark text={d.sampleText} />
    </span>
  );
}

/** Hover name of a summary label: Hand2Note shows the full stat name on hover. */
const FULL_NAMES: Record<string, string> = {
  WTSD: 'Went to Show Down',
  'W%SD': 'Won at Show Down',
};

function SummaryItem({ r, label }: { r: Ratio; label: string }) {
  return (
    <div className="flex flex-col">
      <RatioValue r={r} />
      <span className="text-muted-foreground" title={FULL_NAMES[label]}>{label}</span>
    </div>
  );
}

/**
 * An Action Profit rate (bb/hand) of the header: coloured by sign (green above zero), the small
 * sample under the threshold, "--" without hands. The label is the stat's full name, wrapped
 * under the value (Hand2Note: "Action Profit, bb/hand").
 */
function ProfitItem({ p, label, hint }: { p: ProfitRate | undefined; label: string; hint?: string }) {
  const value = p?.value ?? null;
  const sample = p?.sample ?? 0;
  return (
    <div className="flex max-w-24 flex-col" title={hint}>
      <span className="inline-flex items-end gap-1">
        <span
          className={cn(
            'text-sm',
            value === null ? 'text-subtle-foreground' : winningsTone(value) === 'pos' ? 'text-money-pos' : 'text-money-neg',
          )}
        >
          {value === null ? '--' : formatBb100(value)}
        </span>
        <SampleMark text={value !== null && shouldShowSample(sample) ? String(sample) : null} />
      </span>
      <span className="leading-tight text-muted-foreground">{label}</span>
    </div>
  );
}

/**
 * The header's summary, the stats Hand2Note 4.1.261's popup header shows: Action Profit, Action Profit Weak (postflop), Won Hand, WTSD, W%SD. The
 * hero's next decision lives in the Next Actions tab.
 */
function SummaryRow({ detail }: { detail: CellDetail }) {
  const { won_hand, wtsd, wsd, ap, ap_weak } = detail.summary;
  return (
    <div className="flex items-start gap-4 text-sm leading-4.5">
      <ProfitItem p={ap} label="Action Profit, bb/hand" />
      {ap_weak && <ProfitItem p={ap_weak} label="Action Profit Weak, bb/hand" hint={detail.strength ? weakHint(detail.strength.buckets, 'profit') : undefined} />}
      <SummaryItem r={won_hand} label="Won Hand" />
      <SummaryItem r={wtsd} label="WTSD" />
      <SummaryItem r={wsd} label="W%SD" />
    </div>
  );
}

/**
 * The summary with units and a sentence each (the Stats screen's panel): same numbers as
 * `SummaryRow`, said as "+0.45 bb/hand" and "69%" over the stat's own hands.
 */
function ReadableSummary({ detail }: { detail: CellDetail }) {
  const items = readableSummary(detail.summary, detail.strength);
  return (
    <div className="space-y-1">
      <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        {items.map((it) => (
          <Tooltip key={it.id}>
            <TooltipTrigger asChild>
              <div tabIndex={0} className="flex cursor-help items-baseline gap-1.5 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <dt className="text-muted-foreground">{it.label}</dt>
                <dd className={cn(it.faint ? 'text-subtle-foreground' : it.tone === 'pos' ? 'text-money-pos' : it.tone === 'neg' ? 'text-money-neg' : 'text-foreground')}>
                  {it.text}
                </dd>
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-80 text-left text-pretty">{it.about}</TooltipContent>
          </Tooltip>
        ))}
      </dl>
      <p className="text-xs text-subtle-foreground">
        {detail.strength
          ? t('Total hands {cases} · Known hands {known} · Weak {weak}', {
              cases: grouped(detail.cases), known: grouped(detail.strength.total), weak: grouped(detail.strength.weak),
            })
          : t("Over this stat's {cases} hands.", { cases: grouped(detail.cases) })}
      </p>
    </div>
  );
}

/**
 * The stat's second number, next to the stat and never in its place. Its own request: when it
 * fails, or the stat has no such number, nothing is drawn and the popup stays as it was.
 */
function NoAllinValue({ cellId, params }: { cellId: string; params: GeneralFilterParams }) {
  const { data } = useQuery({
    queryKey: cellNoAllinQueryKey(cellId, params),
    queryFn: ({ signal }) => getCellNoAllin(cellId, params, signal),
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });
  if (!data) return <span />;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="ml-8 inline-flex cursor-help items-end gap-1.5 justify-self-start rounded-control outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="text-muted-foreground">{data.name}</span>
          <RatioValue r={data} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-90">{noAllinNote(data)}</TooltipContent>
    </Tooltip>
  );
}

interface StatPopupProps {
  cellId: string;
  meta: GeneralCellMeta;
  params: GeneralFilterParams;
  /** Current Range category / board / bet size / heat map selection (drives the hands page to the right). */
  selection: HandsSelection | null;
  /** A pick that opens hands; null = a heat map pick emptied (close the hands). */
  onSelect: (selection: HandsSelection | null) => void;
  /** The stat's own heat map (13x13): selected hand classes; a click hands the classes and the cell's chain over. */
  rangeCells?: string[];
  onSelectRange?: (cells: string[], chain: Step[]) => void;
  /** Absent = no close X (page 0 of a single-stat dashboard, or a page chain that has its own). */
  onClose?: () => void;
  /** Hide the title pill (the page chain header shows the title). */
  hideTitle?: boolean;
  /** Fill the parent (a page of a page chain) instead of the fixed-width pane. */
  embedded?: boolean;
  /** Show the "Without all-ins" second number of a preflop stat, on the free side of the Stat Value row. */
  noAllin?: boolean;
  /**
   * The Stats screen's panel (docs/specs/MODERN-UI.md "Stats"): the summary with units, no Vs Hero
   * row on the user's own stats, a 13x13 grid as wide as the panel, the hands list with column
   * headers. Absent: as Hand2Note's popup.
   */
  readable?: boolean;
}

/** The "(i)" button of the stat title: full name, matcher notation, cases of opportunities. */
export function StatInfo({ cellId, meta, params }: { cellId: string; meta: GeneralCellMeta; params: GeneralFilterParams }) {
  const { data } = useQuery({
    queryKey: cellDetailQueryKey(cellId, params),
    queryFn: ({ signal }) => getCellDetail(cellId, params, signal),
    staleTime: Infinity, // like the grid: the data only changes on import / rebuild (invalidated there)
    ...HEAVY_QUERY,
  });
  const title = titleFor(meta);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="shrink-0 cursor-help rounded-pill text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={t('About this stat')}
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-90">
        <div className="space-y-1">
          <div className="font-medium">{title}</div>
          {data && (
            <>
              <div className="font-mono text-label opacity-80">{data.notation}</div>
              <div className="opacity-80">
                {t('{cases} of {opps} opportunities', { cases: grouped(data.cases), opps: grouped(data.opps) })}
                {data.replay_failed > 0 ? ` · ${t('{count} could not be replayed', { count: handCount(data.replay_failed, String) })}` : ''}
              </div>
            </>
          )}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function ChainMissing() {
  return <p className="px-4 py-block text-sm text-muted-foreground">{t('This report needs a newer backend.')}</p>;
}

/**
 * The detail of one action stat (docs/specs/H2N-COMPATIBLE-STATS.md section 6), a page of a
 * Statistics dashboard. Header with the stat name, the stat value with its hand-value strength
 * bar, Action Profit, Won Hand / WTSD / W%SD, then the tabs. Postflop: Range (hand-value
 * categories), Boards; preflop: the Fold / Raise / Call / Check heat maps (13x13 grids of the
 * opportunity range split by the player's action; Fold and Check only when some hand took them).
 * Then Bet Sizes, Next Actions and Hands. Picking a category, board, bet size, heat map class or
 * Next Actions row opens its hands on the next page: the stat's own map uses the cell's Reports
 * chain (`CellDetail.chain`), the other maps and Next Actions rows the stat's hands list.
 */
export default function StatPopup({
  cellId, meta, params, selection, onSelect, rangeCells, onSelectRange, onClose, hideTitle, embedded, noAllin, readable,
}: StatPopupProps) {
  const isPreflop = meta.street === 'preflop';
  const action = statAction(meta);
  const memoryKey = `${isPreflop ? 'preflop' : 'postflop'}:${action ?? 'other'}`;
  const heat = useQuery({
    queryKey: actionRangesQueryKey(cellId, params),
    queryFn: ({ signal }) => getActionRanges(cellId, params, signal),
    enabled: isPreflop,
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });
  // Fold and Check heat maps only exist when some hand took that action (as in Hand2Note)
  const heatActions = HEAT_ACTIONS.filter(
    (a) => (a !== 'fold' && a !== 'check') || (heat.data?.[a].total ?? 0) > 0,
  );
  const tabs: PopupTab[] = isPreflop
    ? [...heatActions.map(heatTab), 'bet_sizes', 'next_actions', 'hands']
    : ['range', 'boards', 'bet_sizes', 'next_actions', 'hands'];
  const [picked, setPicked] = useState<PopupTab | null>(() => recallTab<PopupTab>(memoryKey, [...Object.keys(TAB_LABELS)] as PopupTab[]) ?? null);
  // A remembered Fold / Check tab that has no hands in this popup falls back to the default. While
  // the heat maps load, whether any hand folded / checked is unknown: no default yet (a fold stat would
  // open on Raise and jump to Fold).
  const heatPending = isPreflop && heat.isPending;
  const tab = picked && tabs.includes(picked) ? picked : heatPending ? null : defaultPopupTab(isPreflop, action, tabs);
  const changeTab = (v: string) => {
    const next = v as PopupTab;
    rememberTab(memoryKey, next);
    setPicked(next);
  };

  const { data, isPending, isError, error } = useQuery({
    queryKey: cellDetailQueryKey(cellId, params),
    queryFn: ({ signal }) => getCellDetail(cellId, params, signal),
    staleTime: Infinity, // like the grid: the data only changes on import / rebuild (invalidated there)
    ...HEAVY_QUERY,
  });

  const title = titleFor(meta);

  // The Reports-backed 13x13 map counts exactly the cell's cases via its chain
  const detailChain = data?.chain;
  const workspaceId = params.workspace_id ?? 1;
  const { player_id: playerId, alias_id: aliasId, session_type: sessionType } = params;
  const multiKey = idsKey(params.player_ids);
  const reportQuery = useMemo<ReportQuery | null>(() => {
    if (!detailChain) return null;
    return { workspace_id: workspaceId, ...targetOf({ player_id: playerId, alias_id: aliasId, player_ids: idsOfKey(multiKey), session_type: sessionType }), chain: detailChain };
  }, [detailChain, workspaceId, playerId, aliasId, multiKey, sessionType]);

  // Selection helpers: which part of the popup the current selection belongs to.
  const plainBucket = selection && !selection.board && !selection.size ? (selection.bucket ?? null) : null;
  const boardSel: SplitSelection | null = selection?.board
    ? { rowKey: selection.board, bucket: selection.bucket }
    : null;
  const sizeSel: SplitSelection | null = selection?.size ? { rowKey: selection.size, bucket: selection.bucket } : null;

  const selectBucket = (b: StrengthBucket) => onSelect({ label: b.label, bucket: b.key });
  const selectBoard = (row: SplitRow) => onSelect({ label: row.label, board: row.key });
  const selectBoardSegment = (row: SplitRow, b: StrengthBucket) =>
    onSelect({ label: `${row.label} · ${b.label}`, board: row.key, bucket: b.key });
  const selectSize = (row: SplitRow) => onSelect({ label: row.label, size: row.key });
  const selectSizeSegment = (row: SplitRow, b: StrengthBucket) =>
    onSelect({ label: `${row.label} · ${b.label}`, size: row.key, bucket: b.key });

  return (
    // The readable form marks a small sample as the Stats matrix does: a hollow dot, the number in the hover
    <SampleMarkContext.Provider value={readable ? 'dot' : 'number'}>
      <section
        aria-label={t('Stat detail: {title}', { title })}
        className={cn(
          'flex flex-col text-sm',
          embedded ? 'min-h-0 w-full flex-1' : 'h-full w-129 shrink-0 border-l border-border-subtle bg-surface-raised',
        )}
      >
        {/* Header: title, stat value + bars, summary */}
        <div className={cn('shrink-0 px-4 pt-3 pb-6', !embedded && 'bg-surface-sunken')}>
          {(!hideTitle || onClose) && (
            <div className="flex items-center justify-between gap-2">
              {!hideTitle ? (
                <span className="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-pill bg-muted px-2 text-xs text-foreground">
                  <span className="truncate">{title}</span>
                  <StatInfo cellId={cellId} meta={meta} params={params} />
                </span>
              ) : <span />}
              <a
                href={statMismatchUrl({
                  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : null,
                  where: `Stats tab › ${title}`,
                  ourValue: data ? `${formatRatio(data).text} (${data.cases}/${data.opps})` : null,
                })}
                target="_blank"
                rel="noopener noreferrer"
                title={t('Report on GitHub: the form opens with this stat and its value filled in')}
                className="ml-auto shrink-0 text-xs text-subtle-foreground hover:text-foreground hover:underline"
              >
                {t('Differs from Hand2Note?')}
              </a>
              {onClose && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={onClose}
                  aria-label={t('Close stat detail')}
                >
                  <X className="size-5" />
                </Button>
              )}
            </div>
          )}

          <div className={cn('grid items-center gap-x-3 gap-y-2.5', (!hideTitle || onClose) && 'mt-5')} style={{ gridTemplateColumns: 'max-content max-content minmax(0, 1fr)' }}>
            <span className="text-muted-foreground">{data?.vs_user ? t('Overall') : 'Stat Value'}</span>
            {data?.vs_user
              ? <span className="text-base tabular-nums">{frequencyWithSample(data)}</span>
              : <span>{data ? <RatioValue r={data} large /> : <span className="text-subtle-foreground">…</span>}</span>}
            {!isPreflop ? (
              <StrengthBar width={data?.vs_user ? '100%' : undefined} strength={data?.strength} selectedKey={plainBucket} onSelect={selectBucket} />
            ) : noAllin ? (
              <NoAllinValue cellId={cellId} params={params} />
            ) : (
              <span />
            )}
            {/* The stat over the hands against the user (opponents only; "--" on the hero's own stats)
                and, postflop, the hand values of those cases. Hand2Note's segments also select a
                category for the Hands tab (vs-user hands only): not built, the bar is display-only. */}
            {(!readable || data?.vs_user) && (
              <>
                <span className="text-muted-foreground">{t('Vs Hero')}</span>
                <span className="tabular-nums">{data?.vs_user ? frequencyWithSample(data.vs_user) : '--'}</span>
                {!isPreflop ? <StrengthBar width="100%" strength={data?.vs_user_strength} /> : <span />}
              </>
            )}
          </div>

          <div className={cn('min-h-[37px]', readable ? 'mt-3' : 'mt-5')}>
            {data && (readable ? <ReadableSummary detail={data} /> : <SummaryRow detail={data} />)}
          </div>
        </div>

        {/* Tabs */}
        <Tabs value={tab ?? ''} onValueChange={changeTab} className="min-h-0 flex-1 gap-0">
          <TabsList variant="line" className="h-11 shrink-0 gap-8 px-4 pt-2">
            {tabs.map((tb) => (
              <TabsTrigger
                key={tb}
                value={tb}
                className="flex-none rounded-none px-0 text-sm font-medium text-muted-foreground after:bg-primary hover:text-foreground data-[state=active]:text-foreground"
              >
                {TAB_LABELS[tb]}
              </TabsTrigger>
            ))}
          </TabsList>

          {isPending || tab === null ? (
            <p className="px-4 py-block text-sm text-muted-foreground">{t('Loading…')}</p>
          ) : isError || !data ? (
            <p className="px-4 py-block text-sm text-muted-foreground">{(error as Error)?.message ?? t('Could not load the stat.')}</p>
          ) : (
            <>
              {!isPreflop && (
                <TabsContent value="range" className="min-h-0 overflow-y-auto">
                  <RangeTab strength={data.strength} selectedKey={plainBucket} onSelect={selectBucket} />
                </TabsContent>
              )}
              {!isPreflop && (
                <TabsContent value="boards" className="min-h-0 overflow-y-auto">
                  <BoardsTab
                    rows={data.boards}
                    selection={boardSel}
                    onSelectRow={selectBoard}
                    onSelectSegment={selectBoardSegment}
                  />
                </TabsContent>
              )}
              {isPreflop && heatActions.map((a) => {
                // The stat's own action map is exactly the cell's cases: its classes open the cell's
                // Reports chain. Every other map opens the opportunities where the player took that
                // action (as Hand2Note does) in the hands list.
                const own = a === action && reportQuery && onSelectRange;
                return (
                  <TabsContent key={a} value={heatTab(a)} className="min-h-0 overflow-y-auto px-4 py-2">
                    {heat.isPending ? (
                      <p className="py-1 text-sm text-muted-foreground">{t('Loading…')}</p>
                    ) : heat.isError || !heat.data ? (
                      <p className="py-1 text-sm text-muted-foreground">
                        {(heat.error as Error | null)?.message ?? t('Could not load the range.')}
                      </p>
                    ) : reportQuery ? (
                      <PreflopRangeTab
                        query={reportQuery}
                        data={heat.data[a]}
                        heatMapAction={a}
                        wide={readable}
                        selected={own ? (rangeCells ?? []) : heatMapCells(selection, a)}
                        onSelect={(cells) => (own ? onSelectRange(cells, reportQuery.chain) : onSelect(heatMapSelection(a, cells)))}
                      />
                    ) : <ChainMissing />}
                  </TabsContent>
                );
              })}
              <TabsContent value="bet_sizes" className="min-h-0 overflow-y-auto">
                <BetSizesTab
                  rows={data.bet_sizes}
                  showRange={!isPreflop}
                  selection={sizeSel}
                  onSelectRow={selectSize}
                  onSelectSegment={selectSizeSegment}
                />
              </TabsContent>
              <TabsContent value="next_actions" className="min-h-0 overflow-y-auto">
                <NextActionsTab
                  cellId={cellId}
                  params={params}
                  selectedId={selection?.next ?? null}
                  onSelectRow={(row) => onSelect({ label: row.label, next: row.id })}
                />
              </TabsContent>
              <TabsContent value="hands" className="min-h-0">
                <GeneralHandList cellId={cellId} params={params} filter={{}} header={readable ? 'raised' : undefined} />
              </TabsContent>
            </>
          )}
        </Tabs>
      </section>
    </SampleMarkContext.Provider>
  );
}
