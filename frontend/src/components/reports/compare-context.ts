/**
 * The comparison as a shared block: the modern layout provides it, every report and the matrix read
 * it. Default null, so blocks outside it (Review, the landing) see no comparison, send no second
 * request and render as they always did.
 *
 * Two requests, joined on the client by row key or cell id: the shown report, and the same report
 * over the baseline's hands. Only what is on screen fetches. Models: lib/modern/compare.ts,
 * lib/reference-file.ts.
 */
import { t } from '@/lib/i18n';
import { createContext, useContext, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GeneralFilterParams, GeneralResponse } from '@/lib/api-general';
import { generalQueryKey, getGeneral } from '@/lib/api-general';
import type { H2NCellInput } from '@/lib/format';
import {
  NO_BAND_COLUMN, REFERENCE_NO_ROWS, baselineFor, compareColumn, compareNote, matrixCompareCells, splitCompareCells,
  type CompareCell, type CompareSource, type ShownQuery,
} from '@/lib/modern/compare';
import type { CompareTarget } from '@/lib/modern/filter';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { referenceCompareCells, type ReferenceFile } from '@/lib/reference-file';
import { emptyBaselineNote, inlineCompareNote } from '@/lib/statistics/cell-info';
import { splitQuery } from '@/lib/reports/queries';
import type { ReportQuery, SplitColumn, SplitResponse, SplitType } from '@/lib/reports/types';

export interface CompareState {
  source: CompareSource;
  /** The comparison picked in the bar; null when a file is the baseline. */
  target: CompareTarget | null;
  /** Its hands (`compareQuery`); null when no request says them. */
  baseline: ReportQuery | null;
  /** The loaded file, when it is the baseline. */
  reference: ReferenceFile | null;
  /** Why this comparison shows no numbers; null = it does. A screen says so. */
  block: string | null;
}

export const CompareContext = createContext<CompareState | null>(null);

export function useCompare(): CompareState | null {
  return useContext(CompareContext);
}

/** The request `shown` over the baseline's hands; null when no request gives them. */
function shownOverBaseline<Q extends ShownQuery>(compare: CompareState | null, shown: Q): Q | null {
  return compare?.target && compare.baseline ? baselineFor(shown, compare.baseline, compare.target) : null;
}

/**
 * A screen's own request over the comparison's hands (Results' breakdown bars), with the state a
 * screen must say: `block` (why the comparison shows nothing), `reference` (a file has no rows).
 * Null without a comparison.
 */
export function useBaselineFor<Q extends ShownQuery>(shown: Q): { source: CompareSource; over: Q | null; stopped: string | null } | null {
  const compare = useCompare();
  return useMemo(() => {
    if (!compare) return null;
    const stopped = compare.block ?? (compare.reference ? REFERENCE_NO_ROWS : null);
    return { source: compare.source, over: stopped ? null : shownOverBaseline(compare, shown), stopped };
  }, [compare, shown]);
}

export interface SplitCompare {
  source: CompareSource;
  /** The stat compared; null = this report shows no compare column, and `note` says why. */
  column: SplitColumn | null;
  cells: Record<string, CompareCell>;
  loading: boolean;
  note: string;
}

/**
 * One compare column per report: 12-column grids already scroll sideways, so a report gets one
 * second number, not one per column. `data`: the report's own settled response.
 */
export function useSplitCompare(type: SplitType, query: ReportQuery, data: SplitResponse | undefined): SplitCompare | null {
  const compare = useCompare();
  const over = shownOverBaseline(compare, query);
  const column = useMemo(() => (data ? compareColumn(data.columns) : null), [data]);
  const past = useQuery({ ...splitQuery(type, over ?? query), enabled: over !== null && column !== null });
  const pastData = over !== null && past.data?.type === type ? past.data : undefined;
  const ownPast = compare?.source.ownPast ?? false;
  const cells = useMemo(
    () => (data && pastData && column ? splitCompareCells(data, pastData, column, ownPast) : {}),
    [data, pastData, column, ownPast],
  );
  const hasData = data !== undefined;
  const loading = past.isPending;
  const failed = past.isError ? past.error.message : null;
  // One object per change: the grid's columns are built from it
  return useMemo(() => {
    if (!compare) return null;
    const { source, block, reference } = compare;
    const stopped = block ?? (reference ? REFERENCE_NO_ROWS : null);
    if (stopped) return { source, column: null, cells, loading: false, note: t('{name}: {reason}', { name: source.name, reason: stopped }) };
    if (!hasData) return { source, column: null, cells, loading: true, note: '' };
    if (!column) return { source, column: null, cells, loading: false, note: NO_BAND_COLUMN };
    const note = failed === null ? compareNote(source, column.caption) : t("Couldn't load {name}. {error}", { name: source.name, error: failed });
    return { source, column, cells, loading, note };
  }, [compare, hasData, column, cells, loading, failed]);
}

/** Props of `GeneralGrid`: spread them; with no comparison there are none and the grid is as it was. */
export interface MatrixCompareProps {
  compareCells?: Record<string, CompareCell>;
  compareSource?: CompareSource;
  compareNote?: string;
}

const NO_PROPS: MatrixCompareProps = {};

/**
 * `params`: the matrix's own request; `cells`: its cells. `inline`: the grid draws the comparison
 * beside each number (the Stats screen's readable grid), and the note says so. A baseline with no
 * hands says that instead of describing marks that never appear.
 */
export function useMatrixCompare(
  params: GeneralFilterParams,
  cells: Readonly<Record<string, H2NCellInput>>,
  { inline = false }: { inline?: boolean } = {},
): MatrixCompareProps {
  const compare = useCompare();
  const over = shownOverBaseline(compare, params);
  const past = useQuery<GeneralResponse>({
    queryKey: generalQueryKey(over ?? params),
    queryFn: ({ signal }) => getGeneral(over ?? params, signal),
    enabled: over !== null,
    staleTime: Infinity,
    refetchOnMount: (q) => q.state.isInvalidated,
    refetchOnWindowFocus: false,
    ...HEAVY_QUERY,
  });
  const pastCells = over !== null ? past.data?.cells : undefined;
  const ownPast = compare?.source.ownPast ?? false;
  const reference = compare?.reference ?? null;
  const compareCells = useMemo(() => {
    if (reference) return referenceCompareCells(reference);
    return pastCells ? matrixCompareCells(cells, pastCells, ownPast) : {};
  }, [reference, cells, pastCells, ownPast]);
  if (!compare) return NO_PROPS;
  const { source, block } = compare;
  if (block) return { compareSource: source, compareNote: t('{name}: {reason}', { name: source.name, reason: block }) };
  const empty = over !== null && past.data?.hands === 0;
  const note = past.isError
    ? t("Couldn't load {name}. {error}", { name: source.name, error: past.error.message })
    : empty
      ? emptyBaselineNote(source)
      : over !== null && past.isPending
        ? t('Loading {name}…', { name: source.name })
        : inline ? inlineCompareNote(source, reference !== null) : compareNote(source, null);
  return { compareCells, compareSource: source, compareNote: note };
}
