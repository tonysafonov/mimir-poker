/**
 * The Field tab (spec docs/specs/FIELD.md §2): two parts, switched by the URL's `view` (absent =
 * Field, `view=names` = Names; `player=<id>` opens a name's panel in Names, `note=add` its note
 * editor). The tab id stays `opponents`.
 *
 * The Field part reads the Stats tab's request for the same target (`matrixParams` over
 * `matrixChain`, never the situation steps), narrowed by the Field's own comparison when it picked a
 * pair (§12). The frame builds one `FieldBlockContext` per render (lib/opponents/blocks.ts) and
 * hands it to every block; blocks below the composition mount when they scroll near
 * (`LazyBlock`), so arriving sends three requests: the field, the composition and the target's own
 * General grid. The Names part reads the whole chain (the players split).
 *
 * Models: lib/opponents/ (cohort.ts, open.ts, compare-fields.ts, field.ts, tables.ts). Every rule
 * here is Mimir Poker's own (Hand2Note shows no field): not checked against Hand2Note: chosen.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import EmptyState from '@/components/EmptyState';
import AggressionBlock from '@/components/opponents/AggressionBlock';
import AuditCards from '@/components/opponents/AuditCards';
import CompositionBlock from '@/components/opponents/CompositionBlock';
import FieldComparePicker from '@/components/opponents/FieldComparePicker';
import { FieldGaps } from '@/components/opponents/FieldGaps';
import FieldHeader from '@/components/opponents/FieldHeader';
import { FieldTable } from '@/components/opponents/FieldTable';
import LazyBlock from '@/components/opponents/LazyBlock';
import NamesPart from '@/components/opponents/NamesPart';
import ResponseGrid from '@/components/opponents/ResponseGrid';
import ShoveBlock from '@/components/opponents/ShoveBlock';
import ShowdownMix from '@/components/opponents/ShowdownMix';
import { TablesBlock, type TablesBlockRow } from '@/components/opponents/TablesBlock';
import { useCompare, type CompareState } from '@/components/reports/compare-context';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { generalQueryKey, getGeneral, type GeneralCell } from '@/lib/api-general';
import { PLAYER_GONE_MESSAGE, isPlayerNotFound } from '@/lib/api-error';
import { spotTreeOptions } from '@/lib/focus/api';
import { FOCUS_MIN_DECISIONS, FOCUS_MIN_GAP_POINTS } from '@/lib/focus/rank';
import { grouped, handCount } from '@/lib/format';
import { compareQuery, scopeStep, SESSION_LINK, toQuery } from '@/lib/modern/filter';
import { matrixParams } from '@/lib/modern/matrix-params';
import { opponentFieldQuery } from '@/lib/opponents/api';
import type { FieldBlockContext, FieldTargetKind, OpenTarget } from '@/lib/opponents/blocks';
import {
  cohortName, cohortStorageKey, mixedScope, parseStoredCohort, resolveCohort, serializeCohort,
} from '@/lib/opponents/cohort';
import {
  barNote, defaultFieldCompare, emptyBLine, fieldCompareOptions, offPlan, pickerLabel, planFieldCompare,
  type FieldCompareBar, type FieldCompareChoice, type FieldCompareInput,
} from '@/lib/opponents/compare-fields';
import { fieldColumnHeads, fieldColumns, fieldGaps, fieldRows, notHeroLine, shownColumn } from '@/lib/opponents/field';
import { loadErrorWords } from '@/lib/opponents/model';
import { withCellSteps } from '@/lib/opponents/open';
import { TABLE_KINDS, tableClean, tableRow, tableTreeQuery, untypedHands, withoutCashClean, type TableClean } from '@/lib/opponents/tables';
import type { CohortKey, FieldParams, FieldResponse } from '@/lib/opponents/types';
import { fieldUrlPart, type FieldUrlPart } from '@/lib/opponents/url';
import { idsKey, idsOfKey, targetCaption, targetKey } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { referenceCompareCells } from '@/lib/reference-file';
import type { Step } from '@/lib/reports/types';
import { t } from '@/lib/i18n';
import { useFilterNavigate, useHandOff, useModernFilter } from '../filter/FilterContext';

type Part = FieldUrlPart;

/** A waiting block, for assistive tech. */
const LAZY_LABEL = t('This block loads when you scroll to it.');

const SITUATION_LINE = t('Situation steps are not applied to the field: it reads whole hands. The Names part applies them.');

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span>{loadErrorWords(error)}</span>
      <Button variant="outline" size="sm" onClick={onRetry}>{t('Try again')}</Button>
    </div>
  );
}

function readCohort(workspaceId: number): CohortKey {
  try {
    return parseStoredCohort(localStorage.getItem(cohortStorageKey(workspaceId)));
  } catch {
    return 'all';
  }
}

function writeCohort(workspaceId: number, key: CohortKey) {
  try {
    if (key === 'all') localStorage.removeItem(cohortStorageKey(workspaceId));
    else localStorage.setItem(cohortStorageKey(workspaceId), serializeCohort(key));
  } catch {
    // localStorage unavailable: the choice lasts for this visit
  }
}

/**
 * The switch's choice per workspace (§3.1), kept in localStorage. A choice that is gone or disabled
 * is dropped by the frame (§3.4), which sets `all` here; the storage follows the state.
 */
function useStoredCohort(workspaceId: number) {
  const [state, setState] = useState(() => ({ ws: workspaceId, key: readCohort(workspaceId) }));
  if (state.ws !== workspaceId) setState({ ws: workspaceId, key: readCohort(workspaceId) });
  useEffect(() => {
    writeCohort(state.ws, state.key);
  }, [state]);
  const set = useCallback((key: CohortKey) => setState({ ws: workspaceId, key }), [workspaceId]);
  return [state.ws === workspaceId ? state.key : readCohort(workspaceId), set] as const;
}

/** The URL's part, panel player and note flag (§2.1); every change replaces the query string. */
function useFieldUrl() {
  const [params, setParams] = useSearchParams();
  const { part, playerId } = fieldUrlPart(params);
  const noteAdd = playerId !== null && params.get('note') === 'add';
  const setPart = useCallback((next: Part) => setParams((prev) => {
    const sp = new URLSearchParams(prev);
    if (next === 'names') sp.set('view', 'names');
    else {
      sp.delete('view');
      sp.delete('player');
      sp.delete('note');
    }
    return sp;
  }, { replace: true }), [setParams]);
  const setPlayerId = useCallback((id: number | null) => setParams((prev) => {
    const sp = new URLSearchParams(prev);
    sp.delete('note');
    if (id === null) sp.delete('player');
    else {
      sp.set('view', 'names');
      sp.set('player', String(id));
    }
    return sp;
  }, { replace: true }), [setParams]);
  const noteDone = useCallback(() => setParams((prev) => {
    const sp = new URLSearchParams(prev);
    sp.delete('note');
    return sp;
  }, { replace: true }), [setParams]);
  return { part, playerId, noteAdd, setPart, setPlayerId, noteDone };
}

/** The bar's comparison as the picker reads it; null when none (a loaded file is the reference column, not a field). */
function barOf(compare: CompareState | null): FieldCompareBar | null {
  if (!compare?.target) return null;
  return { target: compare.target, baseline: compare.baseline, name: compare.source.name, block: compare.block };
}

function targetKindOf(player: PlayerTarget | null): FieldTargetKind {
  return player ? player.kind : 'hero';
}

export default function OpponentsScreen() {
  const {
    filter, query, matrixChain, matrixIgnored, workspaceId, sessionType, push, setScope, setPlayer, setSteps, clearEverything,
  } = useModernFilter();
  const navigate = useFilterNavigate();
  // A filter step and a URL change in one click: the replaced entry takes the step (FilterContext useHandOff)
  const handOff = useHandOff();
  const url = useFieldUrl();
  const compare = useCompare();
  const cash = sessionType === 'cash';

  // The Stats tab's request for the same target (§2.4): its cache serves the You column
  const { player_id: playerId, alias_id: aliasId, session_type: sessionParam } = query;
  const multiKey = idsKey(query.player_ids);
  const fieldParams = useMemo<FieldParams>(
    () => matrixParams(workspaceId, { player_id: playerId, alias_id: aliasId, player_ids: idsOfKey(multiKey), session_type: sessionParam }, matrixChain),
    [workspaceId, playerId, aliasId, multiKey, sessionParam, matrixChain],
  );
  const base = useQuery({ ...opponentFieldQuery(fieldParams), placeholderData: keepPreviousData });

  // The Field's own comparison (§12): screen state, cleared when the workspace, target or type changes
  const bar = useMemo(() => barOf(compare), [compare]);
  const previous = useMemo(
    () => compareQuery(filter, { kind: 'previous_period' }, workspaceId, new Date(), sessionType),
    [filter, workspaceId, sessionType],
  );
  const pickScope = `${workspaceId}|${targetKey(filter.player)}|${sessionType}`;
  const [pickState, setPickState] = useState<{ scope: string; choice: FieldCompareChoice | null }>({ scope: pickScope, choice: null });
  const picked = pickState.scope === pickScope ? pickState.choice : null;
  const compareInput = useMemo<FieldCompareInput | null>(() => (base.data ? {
    params: fieldParams, scope: base.data.scope, hasDate: scopeStep(filter, 'date') !== undefined, previous, bar,
  } : null), [base.data, fieldParams, filter, previous, bar]);
  const plan = useMemo(() => {
    const choice = picked ?? defaultFieldCompare(bar);
    return compareInput ? planFieldCompare(choice, compareInput) : offPlan(fieldParams);
  }, [picked, bar, compareInput, fieldParams]);
  const options = useMemo(() => (compareInput ? fieldCompareOptions(compareInput) : []), [compareInput]);
  const narrowed = plan.a !== fieldParams;

  // No placeholder on the two sides: a side that is loading shows its skeleton, never the other side's numbers
  const aSide = useQuery({ ...opponentFieldQuery(plan.a), enabled: narrowed });
  const bSide = useQuery({ ...opponentFieldQuery(plan.compare?.params ?? plan.a), enabled: plan.compare !== null });
  const shown: FieldResponse | undefined = narrowed ? aSide.data : base.data;
  const you = useQuery({
    queryKey: generalQueryKey(plan.a),
    queryFn: ({ signal }) => getGeneral(plan.a, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnMount: (q) => q.state.isInvalidated,
    refetchOnWindowFocus: false,
    ...HEAVY_QUERY,
  });

  // The cohort (§3): stored per workspace, `all` in tournaments, dropped when disabled
  const [storedCohort, setStoredCohort] = useStoredCohort(workspaceId);
  const resolved = resolveCohort(storedCohort, shown, sessionType);
  // Render-time, as the filter's own fallbacks: the next render already requests with `all`
  if (resolved.dropStored) setStoredCohort('all');
  const cohort = resolved.key;

  // The click-through (§2.6): the filter's scope and matrix steps, the A side's narrowing, the cell's steps
  const aSteps = plan.aSteps;
  const openSteps = useCallback((steps: Step[], to: OpenTarget) => {
    const next = withCellSteps(filter, [...aSteps, ...steps]);
    if (!next) return false;
    setSteps(next.steps);
    navigate(to === 'hands' ? '/explore/hands' : '/explore/results', { state: SESSION_LINK });
    return true;
  }, [filter, aSteps, setSteps, navigate]);
  const canOpen = useCallback((steps: Step[]) => withCellSteps(filter, [...aSteps, ...steps]) !== null, [filter, aSteps]);

  const targetName = filter.player ? targetCaption(filter.player).name : null;
  const ctx = useMemo<FieldBlockContext>(() => ({
    params: plan.a,
    compare: plan.compare,
    cohort,
    sessionType,
    targetKind: targetKindOf(filter.player),
    targetName,
    rooms: (shown ?? base.data)?.scope.rooms.map((r) => r.name) ?? [],
    openSteps,
    canOpen,
  }), [plan.a, plan.compare, cohort, shown, base.data, sessionType, filter.player, targetName, openSteps, canOpen]);

  const tabs = (
    <Tabs value={url.part} onValueChange={(v) => url.setPart(v === 'names' ? 'names' : 'field')}>
      <TabsList variant="line">
        <TabsTrigger value="field">{t('Field')}</TabsTrigger>
        <TabsTrigger value="names">{t('Names')}</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  // The rail's player is gone from the database (§2.7): back to the hero
  if (filter.player && isPlayerNotFound(base.error)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        {PLAYER_GONE_MESSAGE}
        <Button variant="outline" size="sm" onClick={() => setPlayer(null)}>{t('Back to the hero')}</Button>
      </div>
    );
  }

  if (url.part === 'names') {
    return (
      <div className="flex flex-col gap-block">
        {tabs}
        <NamesPart
          query={query}
          sessionType={sessionType}
          fieldParams={fieldParams}
          field={base.data}
          playerId={url.playerId}
          onPlayer={url.setPlayerId}
          noteAdd={url.noteAdd}
          onNoteAddDone={url.noteDone}
          onFilter={push}
          onDateScope={(step) => setScope('date', step)}
          onClearFilters={clearEverything}
          onReport={(target) => {
            // The name becomes the target: his panel (Against you, Report on this player) no longer applies
            handOff();
            url.setPlayerId(null);
            setPlayer(target);
          }}
          onHisNumbers={(target) => {
            setPlayer(target);
            navigate('/explore/stats', { state: SESSION_LINK });
          }}
        />
      </div>
    );
  }

  let body: ReactNode;
  if (base.isError) {
    body = <div className="p-4"><Failed error={base.error} onRetry={() => void base.refetch()} /></div>;
  } else if (!base.data) {
    body = (
      <div className="flex flex-col gap-block" aria-busy>
        <Skeleton className="h-16 rounded-card" />
        <Skeleton className="h-64 rounded-card" />
        <Skeleton className="h-96 rounded-card" />
      </div>
    );
  } else if (base.data.hands === 0) {
    body = !fieldParams.chain?.length && !filter.player
      ? <EmptyState variant="no-data" />
      : <EmptyState variant="no-match" onClearFilters={clearEverything} message={t('No hands match the filter, so there are no opponents to read.')} />;
  } else {
    const lines = [
      ...(plan.line ? [plan.line] : []),
      ...(plan.compare ? [emptyBLine(plan.compare.name, bSide.data?.hands)].filter((x): x is string => x !== null) : []),
      ...(narrowed && aSide.isError ? [t('Your side of the comparison did not load: {reason}', { reason: loadErrorWords(aSide.error) })] : []),
      ...(plan.compare && bSide.isError ? [t('The second field did not load: {reason}', { reason: loadErrorWords(bSide.error) })] : []),
      ...(barNote(bar) ? [barNote(bar) as string] : []),
      ...(matrixIgnored.length > 0 ? [SITUATION_LINE] : []),
    ];
    const headerField = shown ?? base.data;
    body = (
      <div className="flex flex-col gap-block">
        <FieldHeader
          field={headerField}
          scopeField={base.data}
          sessionType={sessionType}
          cohort={cohort}
          onCohort={setStoredCohort}
          targetName={targetName}
          mixed={mixedScope(base.data.scope, filter, sessionType)}
          onNarrow={push}
          picker={(
            <FieldComparePicker
              options={options}
              choice={plan.choice}
              label={pickerLabel(plan)}
              onChoice={(choice) => setPickState({ scope: pickScope, choice })}
            />
          )}
          lines={lines}
          updating={(base.isFetching || aSide.isFetching) && !!shown}
        />
        <CompositionBlock ctx={ctx} field={shown} />
        {/* The placeholder (and the grid's own skeleton) is about the grid's height, so the blocks
            below it stay more than a screen away on arrival and wait for the scroll (§2.2) */}
        <LazyBlock skeletonClassName="h-[100rem]" label={LAZY_LABEL}>
          <ResponseGrid ctx={ctx} />
        </LazyBlock>
        {!cash && (
          <LazyBlock skeletonClassName="h-80" label={LAZY_LABEL}>
            <ShoveBlock ctx={ctx} />
          </LazyBlock>
        )}
        {/* Two columns of about the same height: the field's table and the gaps on the left, what
            they show down and how you do against them on the right (§2.2). The columns stretch to
            the taller one and each column's last panel grows, so the shorter side leaves no void */}
        <div className="grid gap-block xl:grid-cols-2">
          <LazyBlock skeletonClassName="h-150" label={LAZY_LABEL} className="flex flex-col">
            <FieldPlays
              field={shown}
              fieldError={narrowed && aSide.isError ? aSide.error : null}
              onRetry={() => void aSide.refetch()}
              you={you.data?.cells}
              youError={you.isError ? you.error : null}
              b={plan.compare ? bSide.data : null}
              bName={plan.compare?.name ?? null}
              aName={plan.compare?.aName ?? null}
              cohort={cohort}
              sessionType={sessionType}
              targetName={targetName}
              compare={compare}
              updating={(base.isFetching || aSide.isFetching || you.isFetching) && !!shown}
            />
          </LazyBlock>
          <div className="flex min-w-0 flex-col gap-block">
            <LazyBlock skeletonClassName="h-96" label={LAZY_LABEL}>
              <ShowdownMix ctx={ctx} />
            </LazyBlock>
            <LazyBlock skeletonClassName="h-64" label={LAZY_LABEL} className="flex flex-1 flex-col">
              <TablesSection targetName={targetName} minHands={base.data.type_rule.min_hands} />
            </LazyBlock>
          </div>
        </div>
        {/* Full width: its size and position tables need the room */}
        <LazyBlock skeletonClassName="h-150" label={LAZY_LABEL}>
          <AggressionBlock ctx={ctx} />
        </LazyBlock>
        <LazyBlock skeletonClassName="h-64" label={LAZY_LABEL}>
          <AuditCards ctx={ctx} />
        </LazyBlock>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-block">
      {tabs}
      {body}
    </div>
  );
}

// ── How the field plays + Where you differ (§4.2, §4.4) ─────────────────────────────────────

interface FieldPlaysProps {
  field: FieldResponse | undefined;
  fieldError: unknown;
  onRetry: () => void;
  you: Record<string, GeneralCell> | undefined;
  youError: unknown;
  /** The B side's field; undefined while it loads; null when the comparison is off. */
  b: FieldResponse | undefined | null;
  bName: string | null;
  aName: string | null;
  cohort: CohortKey;
  sessionType: SessionType;
  targetName: string | null;
  compare: CompareState | null;
  updating: boolean;
}

function FieldPlays({ field, fieldError, onRetry, you, youError, b, bName, aName, cohort, sessionType, targetName, compare, updating }: FieldPlaysProps) {
  const reference = compare?.reference && compare.block === null ? compare.reference : null;
  const referenceCells = useMemo(() => (reference ? referenceCompareCells(reference) : null), [reference]);
  const model = useMemo(() => {
    if (!field) return null;
    const columns = fieldColumns({ field, cohort, session: sessionType, compare: b !== null, reference: referenceCells !== null });
    const rows = fieldRows({ field, cohort, columns, you, b: b ?? undefined, reference: referenceCells });
    const heads = fieldColumnHeads({
      field, cohort, columns, targetName, bName,
      reference: reference && compare ? { name: compare.source.name, hint: compare.source.hint } : null,
    });
    const against = shownColumn(columns);
    return { columns, rows, heads, against, gaps: you ? fieldGaps(rows, against) : null };
  }, [field, cohort, sessionType, b, referenceCells, you, targetName, bName, reference, compare]);

  const fieldName = field && model ? (model.against === 'cohort' ? cohortName(cohort) : t('All opponents')) : '';
  const youCaption = targetName ?? t('You');
  const notHero = field ? notHeroLine(field, targetName) : null;
  const meta = updating ? <span role="status" className="text-subtle-foreground">{t('Updating…')}</span> : field ? handCount(field.hands, grouped) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-block">
      <Panel aria-label={t('How the field plays')} padded={false} className="py-1">
        <PanelHeader title={t('How the field plays')} meta={meta} className="px-gutter pt-2" />
        {aName && <p className="px-gutter text-xs text-muted-foreground">{t('Your side: {name}', { name: aName })}</p>}
        {notHero && <p className="px-gutter text-xs text-muted-foreground">{notHero}</p>}
        {fieldError ? <div className="p-gutter"><Failed error={fieldError} onRetry={onRetry} /></div>
          : model ? <FieldTable rows={model.rows} columns={model.columns} heads={model.heads} aName={aName ?? fieldName} />
          : <Skeleton className="m-gutter h-96" aria-busy />}
        {youError ? (
          <p className="px-cell-x pb-2 text-xs text-subtle-foreground">
            {targetName
              ? t("{name}'s own numbers did not load: {reason}", { name: targetName, reason: loadErrorWords(youError) })
              : t('Your own numbers did not load: {reason}', { reason: loadErrorWords(youError) })}
          </p>
        ) : null}
      </Panel>
      <Panel className="flex-1" aria-label={targetName ? t('Where {name} differs from the field — worth a look', { name: targetName }) : t('Where you differ from the field — worth a look')}>
        <PanelHeader
          title={targetName ? t('Where {name} differs from the field — worth a look', { name: targetName }) : t('Where you differ from the field — worth a look')}
          meta={t('{points}+ points apart, {chances}+ chances on each side', { points: FOCUS_MIN_GAP_POINTS, chances: grouped(FOCUS_MIN_DECISIONS) })}
        />
        {model?.gaps ? <FieldGaps gaps={model.gaps} youCaption={youCaption} fieldName={fieldName} />
          : fieldError || youError ? <p className="text-sm text-subtle-foreground">{t('Needs the field and your own numbers.')}</p>
          : <Skeleton className="h-24" aria-busy />}
      </Panel>
    </div>
  );
}

// ── How you do against them (§10) ───────────────────────────────────────────────────────────

/** Mounted by its LazyBlock: its four spot-tree requests go only when it is near. Cash only. */
function TablesSection({ targetName, minHands }: { targetName: string | null; minHands: number }) {
  const { filter, workspaceId, sessionType, setClean } = useModernFilter();
  const cash = sessionType === 'cash';
  const title = targetName ? t('How {name} does against them', { name: targetName }) : t('How you do against them');
  // Past the cash clean view, which the rows set
  const tablesBase = useMemo(() => toQuery(withoutCashClean(filter), workspaceId, new Date(), sessionType), [filter, workspaceId, sessionType]);
  const trees = useQueries({
    queries: [null, ...TABLE_KINDS].map((kind) => ({
      ...spotTreeOptions(`opponents-${kind ?? 'base'}`, tableTreeQuery(tablesBase, kind)),
      enabled: cash,
      placeholderData: keepPreviousData,
    })),
  });

  if (!cash) {
    return (
      <Panel aria-label={title} className="flex-1">
        <PanelHeader title={title} />
        <p className="text-sm text-muted-foreground">{t('Who was at the table is read from cash hands: tournaments have no fish or regs to split by.')}</p>
      </Panel>
    );
  }

  const baseTree = trees[0].data;
  const rows: TablesBlockRow[] = TABLE_KINDS.map((kind, i) => {
    const tree = trees[i + 1].data;
    return { kind, data: tree && baseTree ? tableRow(kind, tree, baseTree.total_hands) : null, clean: tableClean(kind, filter.clean?.cash ?? {}) };
  });
  const error = trees.find((q) => q.isError)?.error ?? null;
  const fishTree = trees[1].data;
  const regsTree = trees[2].data;
  const neither = baseTree && fishTree && regsTree ? untypedHands(baseTree.total_hands, fishTree.total_hands, regsTree.total_hands) : 0;
  const updating = trees.some((q) => q.isFetching && q.data !== undefined);
  const onClean = (c: TableClean) => {
    if (c.field === 'vs') setClean('vs', c.value);
    else setClean('no_hu', c.value);
  };

  return (
    <Panel aria-label={title} padded={false} className="flex-1 py-1">
      <PanelHeader
        title={title}
        meta={updating ? <span role="status" className="text-subtle-foreground">{t('Updating…')}</span> : t('EV bb/100 by who was at the table; a button sets the clean view')}
        className="px-gutter pt-2"
      />
      {error ? <div className="p-gutter"><Failed error={error} onRetry={() => trees.forEach((q) => void q.refetch())} /></div> : (
        <TablesBlock
          rows={rows}
          onClean={onClean}
          minHands={minHands}
          footnote={neither > 0 ? t('{hands} had neither: a No type opponent at the table, and no Fish.', { hands: handCount(neither, grouped) }) : null}
        />
      )}
    </Panel>
  );
}
