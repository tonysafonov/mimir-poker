/**
 * The Hands tab's list scope: the global filter's target, the stored list chips and the Marked chip
 * (`?view=marked`, its tags from `?tag=` or kept per workspace in memory), as hand-list params, plus
 * the counts the chips show. Old links keep working: `/marked` redirects to `?view=marked`.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useListChips } from '@/hooks/useListChips';
import { useTagDefs } from '@/components/marked/useMarkHand';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getHands, type HandListParams } from '@/lib/api';
import { activeChips, listChipParams } from '@/lib/hands/list-chips';
import { getPageTagFilter, parseTagParam, pruneTagIds, setPageTagFilter, toggleId } from '@/lib/marked/logic';
import { hasTarget, targetOf } from '@/lib/players/target';
import { useModernFilter } from '../filter/FilterContext';

export function useHandsScope() {
  const { query, clear } = useModernFilter();
  const { activeWorkspaceId: ws } = useWorkspace();
  const defs = useTagDefs();
  const { chips, set: setChips } = useListChips();
  const [params, setParams] = useSearchParams();
  const marked = params.get('view') === 'marked';
  const opponent = hasTarget(query);
  const target = useMemo(() => targetOf(query), [query]);

  // Tag selection per workspace, kept in memory only; `?tag=` preselects it
  const urlTags = params.get('tag');
  const [byWs, setByWs] = useState<{ ws: number; ids: number[] }>(() => ({ ws, ids: urlTags ? parseTagParam(urlTags) : getPageTagFilter(ws) }));
  const [seenUrl, setSeenUrl] = useState(urlTags);
  let current = byWs;
  if (current.ws !== ws) {
    current = { ws, ids: getPageTagFilter(ws) };
    setByWs(current);
  }
  if (seenUrl !== urlTags) {
    setSeenUrl(urlTags);
    if (urlTags) {
      current = { ws, ids: parseTagParam(urlTags) };
      setByWs(current);
      setPageTagFilter(ws, current.ids);
    }
  }
  const tagIds = useMemo(() => (defs.length > 0 ? pruneTagIds(current.ids, defs) : current.ids), [current.ids, defs]);
  const setTagIds = (ids: number[]) => {
    setByWs({ ws, ids });
    setPageTagFilter(ws, ids);
    if (params.has('tag')) {
      setParams((prev) => { const next = new URLSearchParams(prev); next.delete('tag'); return next; }, { replace: true });
    }
  };
  const toggleTag = (id: number, on: boolean) => setTagIds(toggleId(tagIds, id, on));
  const setMarked = (on: boolean) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (on) next.set('view', 'marked');
      else {
        next.delete('view');
        next.delete('tag');
      }
      return next;
    }, { replace: true });
  };

  const listParams = useMemo<Partial<HandListParams>>(
    () => ({ ...target, ...listChipParams(chips, opponent, { on: marked, tagIds }) }),
    [target, chips, opponent, marked, tagIds],
  );
  const narrowed = marked || activeChips(chips, opponent).length > 0;

  // The Marked chip's count: marked hands of the filter (chips aside)
  const markedTotal = useQuery({
    queryKey: ['hands', 'marked-total', ws, target, query.chain],
    queryFn: ({ signal }) => getHands({ marked: true, per_page: 1, chain: query.chain, ...target }, signal),
    select: (r) => r.total,
  });
  // Marked hands outside the filter and tags: tells "nothing marked" from "the filter hides the marks"
  const filteredMarks = marked && (query.chain.length > 0 || tagIds.length > 0);
  const allMarked = useQuery({
    queryKey: ['hands', 'marked-total', ws, target],
    queryFn: ({ signal }) => getHands({ marked: true, per_page: 1, ...target }, signal),
    enabled: filteredMarks,
    select: (r) => r.total,
  });

  return {
    query, clear, defs, chips, setChips, opponent, target,
    marked, setMarked, tagIds, setTagIds, toggleTag,
    listParams, narrowed,
    markedTotal: markedTotal.data,
    hiddenMarks: filteredMarks ? allMarked.data ?? 0 : 0,
  };
}
