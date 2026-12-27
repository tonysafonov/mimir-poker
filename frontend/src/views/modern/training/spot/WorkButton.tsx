/**
 * Work on this: saves the filter's spot if needed and starts the work, staying on the page. Writes run
 * in the same mutation scope as the filter bar's saved spots menu, over the latest stored document.
 * One active spot is the default (lib/spots/saved.ts), so the tooltip names any spot this ends.
 */
import { t } from '@/lib/i18n';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/query-keys';
import { putSavedSpots, savedSpotsQuery } from '@/lib/spots/api';
import { otherActive, saveBlock } from '@/lib/spots/saved';
import { useModernFilter } from '../../filter/FilterContext';
import { savedSituation, workOnSpot } from './model';

/** Below every id the document gives out. */
const NO_SPOT = -1;

export default function WorkButton() {
  const { filter, sessionType, workspaceId } = useModernFilter();
  const queryClient = useQueryClient();
  const read = useQuery(savedSpotsQuery(workspaceId));
  const { mutate, isPending } = useMutation({
    scope: { id: `saved-spots-${workspaceId}` },
    mutationFn: async () => {
      const current = await queryClient.ensureQueryData(savedSpotsQuery(workspaceId));
      const next = workOnSpot(current, filter, sessionType, new Date());
      return next === current ? current : putSavedSpots(workspaceId, next);
    },
    onSuccess: (doc) => queryClient.setQueryData(queryKeys.savedSpots(workspaceId), doc),
    onError: (e) => toast.error(t('Could not save'), { description: e instanceof Error ? e.message : undefined }),
  });

  const doc = read.data;
  const saved = doc && savedSituation(doc, filter, sessionType);
  const active = saved?.work?.status === 'active';
  const blocked = doc && !saved ? saveBlock(filter, doc) : null;
  const ending = doc && !active ? otherActive(doc, saved?.id ?? NO_SPOT) : [];
  const hint = blocked ?? (ending.length > 0 ? t('Ends {names}', { names: ending.map((s) => s.name).join(', ') }) : null);

  const button = (
    <Button size="sm" variant={active ? 'outline' : 'default'} disabled={!doc || isPending || blocked !== null} onClick={() => mutate()}>
      {active ? t('Working on this') : t('Work on this')}
    </Button>
  );
  if (!hint) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild><span className="inline-flex">{button}</span></TooltipTrigger>
      <TooltipContent className="max-w-xs">{hint}</TooltipContent>
    </Tooltip>
  );
}
