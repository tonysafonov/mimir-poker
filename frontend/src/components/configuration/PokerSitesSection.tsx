import { t, tc } from '@/lib/i18n';
import { useQuery } from '@tanstack/react-query';
import { getHeroes, getSites } from '@/lib/api';
import type { RoomCode, RoomsConfig } from '@/lib/config/types';
import { clockShort, clockText, roomOrder, SHIFT_OPTIONS, shiftLabel, shiftOf, withShift } from '@/lib/config/rooms';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import SectionHeader from './SectionHeader';
import { ConfigError, ConfigLoading } from './ConfigState';
import { useConfigSection } from './useConfigSection';
import { queryKeys } from '@/lib/query-keys';

/**
 * Room clocks: the time zone shift per room (contract: RoomsConfig in lib/config/types.ts), every
 * room in one table, the hero's rooms first (most hands first). Hand2Note shows one room at a time
 * behind a picker; the values and the rebuild rule are the same.
 */
export default function PokerSitesSection() {
  const { env, isError, error, update, reset } = useConfigSection<RoomsConfig>('rooms');
  const { activeWorkspaceId } = useWorkspace();
  const sites = useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
  const heroes = useQuery({ queryKey: queryKeys.heroes(activeWorkspaceId), queryFn: () => getHeroes(activeWorkspaceId), staleTime: 60_000 });
  if (isError) return <ConfigError error={error} />;
  if (sites.isError) return <ConfigError error={sites.error} />;
  if (!env || !sites.data) return <ConfigLoading />;

  const heroRooms = [...(heroes.data?.accounts ?? [])].sort((a, b) => b.hand_count - a.hand_count).map((a) => a.site);
  const rows = roomOrder(sites.data, heroRooms);

  return (
    <div>
      <SectionHeader
        title={t('Room clocks')}
        caption={t("Hand times of every room are shown on your computer's clock. Shift a room by whole hours when its histories were written on another clock.")}
        onReset={reset}
        resetDescription={t("Every room's time zone shift goes back to 0. Rebuild statistics afterwards.")}
      />
      {rows.map((site) => {
        const code = site.code as RoomCode;
        const shift = shiftOf(env.value, code);
        return (
          <div key={site.code} className="flex min-h-row items-center gap-3 border-b border-border-subtle py-1">
            <span className="w-40 shrink-0 truncate text-sm">{site.name}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={clockText(site.name, site.clock)}>{clockShort(site.clock)}</span>
            {shift !== 0 && (
              <span className="inline-flex" title={t('Changed from default')}>
                <span aria-hidden className="size-1.5 rounded-pill bg-primary" />
                <span className="sr-only">{t('changed from default')}</span>
              </span>
            )}
            <Select value={String(shift)} onValueChange={(v) => update((cur) => withShift(cur, code, Number(v)))}>
              <SelectTrigger size="sm" aria-label={t('Time zone shift of {room}, hours', { room: site.name })} className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SHIFT_OPTIONS.map((h) => (
                  <SelectItem key={h} value={String(h)}>{shiftLabel(h)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">{tc('unit', 'h')}</span>
          </div>
        );
      })}
    </div>
  );
}
