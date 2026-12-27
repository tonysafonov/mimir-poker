/**
 * Query options of the Reports / Sessions requests, shared by the screens and by prefetching
 * (boot, idle, hover): the same key and function on both sides is what makes a prefetch a cache hit.
 */
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { getGraphData, getHands, type HandListParams } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { targetOf } from '@/lib/players/target';
import { READER_PAGE_SIZE, sortParams } from '@/lib/hands/reader';
import { getHandStrength, getPreflopRange, getSpot, getSplit, queryKeyOf } from './api';
import { reportKeys } from './query-keys';
import type { ReportQuery, SpotRecipe, SplitType } from './types';

/** Stats of a chain (Reports Stats tab and page 0's hand count). */
export const spotQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: reportKeys.spot(q),
    queryFn: ({ signal }) => getSpot(q, signal),
    ...HEAVY_QUERY,
  });

/** Stats of a Sessions page: the spot with its recipe. */
export const recipeSpotQuery = (q: ReportQuery, recipe: SpotRecipe) =>
  queryOptions({
    queryKey: ['reports', 'spot', recipe, queryKeyOf(q)] as const,
    queryFn: ({ signal }) => getSpot({ ...q, recipe }, signal),
    ...HEAVY_QUERY,
  });

export const splitQuery = (type: SplitType, q: ReportQuery) =>
  queryOptions({
    queryKey: reportKeys.split(type, q),
    queryFn: ({ signal }) => getSplit({ ...q, type }, signal),
    ...HEAVY_QUERY,
  });

export const preflopRangeQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: ['reports', 'preflop-range', queryKeyOf(q)] as const,
    queryFn: ({ signal }) => getPreflopRange(q, signal),
    ...HEAVY_QUERY,
  });

/** Hand Strength: every postflop street in one answer (the street switch needs no request). */
export const handStrengthQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: ['reports', 'hand-strength', queryKeyOf(q)] as const,
    queryFn: ({ signal }) => getHandStrength(q, signal),
    ...HEAVY_QUERY,
  });

export const reportGraphQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: ['reports', 'graph', queryKeyOf(q)] as const,
    queryFn: ({ signal }) => getGraphData({ chain: q.chain, ...targetOf(q) }, signal),
    ...HEAVY_QUERY,
  });

/** One page of the hand list; a list over a Reports chain (an empty one too) is report-sized. */
export const handsListQuery = (params: HandListParams) =>
  queryOptions({
    queryKey: queryKeys.hands.list(params),
    queryFn: ({ signal }) => getHands(params, signal),
    ...(params.chain !== undefined ? HEAVY_QUERY : {}),
  });

/**
 * The Hands tab reader's list: pages of `per_page` rows fetched as the list scrolls (no page
 * picker). Keyed under ['hands', 'list', params] like the one-page lists, so the refresh rules
 * (lib/query-policy.ts) and the mark patches (components/marked/useMarkHand.ts) reach it.
 */
export const handPagesQuery = (params: Omit<HandListParams, 'page'>) =>
  infiniteQueryOptions({
    queryKey: [...queryKeys.hands.list(params), 'pages'] as const,
    queryFn: ({ signal, pageParam }) => getHands({ ...params, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.total_pages ? last.page + 1 : undefined),
    ...(params.chain !== undefined ? HEAVY_QUERY : {}),
  });

/** The Hands tab reader's first rows over a chain (+ the target), as it asks for them with no chip on and the default order. */
export const firstHandPagesQuery = (q: ReportQuery) =>
  handPagesQuery({ per_page: READER_PAGE_SIZE, ...sortParams('newest'), chain: q.chain, ...targetOf(q) });
