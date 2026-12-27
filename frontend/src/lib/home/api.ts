import { queryOptions } from '@tanstack/react-query';
import { responseError } from '@/lib/api-error';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { queryKeys } from '@/lib/query-keys';
import { targetParams } from '@/lib/players/target';
import type { PlayerTarget } from '@/lib/players/types';
import type { CareerResponse } from './types';
import { t } from '@/lib/i18n';

export async function getCareer(workspaceId: number, player: PlayerTarget | null, signal?: AbortSignal): Promise<CareerResponse> {
  const sp = new URLSearchParams({ workspace_id: String(workspaceId) });
  const tp = targetParams(player);
  if (tp.player_id != null) sp.set('player_id', String(tp.player_id));
  if (tp.alias_id != null) sp.set('alias_id', String(tp.alias_id));
  if (tp.player_ids?.length) sp.set('player_ids', tp.player_ids.join(','));
  const res = await fetch(`/api/home/career?${sp}`, { signal });
  // The detail stays in the message, so a gone player reads as one (`isPlayerNotFound`)
  if (!res.ok) throw await responseError(res, t('Could not load the career figures'));
  return res.json();
}

export const careerOptions = (workspaceId: number, player: PlayerTarget | null) =>
  queryOptions({
    queryKey: queryKeys.home(workspaceId, targetParams(player)),
    queryFn: ({ signal }) => getCareer(workspaceId, player, signal),
    ...HEAVY_QUERY,
  });
