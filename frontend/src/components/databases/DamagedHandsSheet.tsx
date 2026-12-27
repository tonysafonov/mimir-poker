import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { HardDrive } from 'lucide-react';
import { ScopeTag } from '@/components/ui/scope-tag';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import ConfirmDialog from './ConfirmDialog';
import { rebuildRequiredQueryKey } from '@/components/configuration/useConfigSection';
import { putConfig, configQueryKey } from '@/lib/config/api';
import type { HandRepairConfig } from '@/lib/config/types';
import { getDamagedHands, noDamage, repairSwitchEffect, type DamagedHands } from '@/lib/damaged-hands';
import { queryKeys } from '@/lib/query-keys';
import { BUSY_TITLE } from '@/lib/import-ui';
import { formatDateTime, formatMediumDate } from '@/lib/format/date';
import { grouped, plural } from '@/lib/format/number';
import { t } from '@/lib/i18n';

/** Rows shown before "Show all". */
const FIRST_ROWS = 8;

/** The active database's damaged GG hands (lib/damaged-hands.ts); null while loading or when it has none. */
export function useDamagedHands(workspaceId: number): DamagedHands | null {
  const { data } = useQuery({
    queryKey: queryKeys.damagedHands(workspaceId),
    queryFn: () => getDamagedHands(workspaceId),
  });
  return data && !noDamage(data) ? data : null;
}

/** "57 hands left out of every number. 3 read repaired." */
export function damagedSummary(data: DamagedHands): string {
  return [
    data.refused_count > 0 ? t('{n} {hands} left out of every number.', { n: grouped(data.refused_count), hands: plural(data.refused_count, 'hand', 'hands') }) : null,
    data.repaired_count > 0 ? t('{n} read repaired.', { n: grouped(data.repaired_count) }) : null,
  ].filter(Boolean).join(' ');
}

/**
 * Data › the active database's GG hands damaged by the download (lib/damaged-hands.ts), opened from
 * its tile: one line, the switch that reads them repaired (config section 'hand_repair', every
 * database, off by default; a change rebuilds the statistics), the days to download again (a clean
 * copy replaces the damaged one on import) and the hands with the rule that refuses each.
 */
export default function DamagedHandsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const { phase, startRebuild } = useImport();
  const busy = phase !== 'idle';
  const data = useDamagedHands(activeWorkspaceId);
  const [confirming, setConfirming] = useState(false);
  const [showAll, setShowAll] = useState(false);

  if (!data) return null;
  const on = data.repair_enabled;
  const effect = repairSwitchEffect(data);

  const apply = async () => {
    setConfirming(false);
    try {
      const value: HandRepairConfig = { enabled: !on };
      qc.setQueryData(configQueryKey('hand_repair'), await putConfig('hand_repair', value));
      void qc.invalidateQueries({ queryKey: rebuildRequiredQueryKey });
      startRebuild();
    } catch (e) {
      toast.error(t('Could not change the setting'), { description: e instanceof Error ? e.message : undefined });
    }
  };

  const rows = showAll ? data.refused : data.refused.slice(0, FIRST_ROWS);
  const repairedRows = showAll ? data.repaired : data.repaired.slice(0, FIRST_ROWS);
  const more = data.refused.length + data.repaired.length - rows.length - repairedRows.length;

  const total = data.refused.length + data.repaired.length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t('Damaged GG hands')}</SheetTitle>
          <SheetDescription>{t('In {name}', { name: activeWorkspace?.name ?? t('this database') })} · {damagedSummary(data)}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-gutter pb-gutter">
          <div className="flex items-start justify-between gap-4 border-y border-border-subtle py-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="hand-repair" className="text-sm font-medium">{t('Repair damaged GG hands')}</label>
                <ScopeTag
                  icon={<HardDrive aria-hidden />}
                  label={t('All databases')}
                  help={t('One switch for every database. A change rebuilds the statistics of all of them.')}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t('Reads a hand back when the wrong amount is written a second time elsewhere in the same hand and exactly one reading makes its money add up. Off, such hands stay left out. The downloaded text is kept.')}
              </p>
              {!on && data.repairable_count > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('{n} of these hands can be read back.', { n: grouped(data.repairable_count) })}
                </p>
              )}
            </div>
            <Switch
              id="hand-repair"
              checked={on}
              disabled={busy}
              title={busy ? BUSY_TITLE : undefined}
              onCheckedChange={() => setConfirming(true)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t('GGPoker damages about one hand in 750 when hand histories are downloaded: one amount on one line is wrong. Such a hand is left out of every number.')}
          </p>
          {data.days.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">
                {t('Download these days again from PokerCraft and import them: another download is usually clean, and its copy replaces the damaged hand.')}
              </p>
              <ul className="flex flex-wrap gap-1.5" aria-label={t('Days to download again')}>
                {data.days.map((d) => (
                  <li key={d.date} className="rounded-control border border-border-subtle px-1.5 py-0.5 text-xs tabular-nums">
                    {formatMediumDate(`${d.date}T00:00:00`)} · {grouped(d.hands)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(rows.length > 0 || repairedRows.length > 0) && (
            <ul className="flex flex-col divide-y divide-border-subtle text-xs">
              {repairedRows.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-1.5">
                  <span className="tabular-nums text-muted-foreground">{formatDateTime(r.played_at)} · {r.stakes} · {r.id}</span>
                  <span>{t('Read repaired: {note}', { note: r.note })}</span>
                </li>
              ))}
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-1.5">
                  <span className="tabular-nums text-muted-foreground">{formatDateTime(r.played_at)} · {r.stakes} · {r.id}</span>
                  <span>{r.reason ?? t('Left out of every number')}</span>
                </li>
              ))}
            </ul>
          )}
          {more > 0 && (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => setShowAll(true)}>
              {t('Show all ({n})', { n: grouped(total) })}
            </Button>
          )}
        </div>
      </SheetContent>

      <ConfirmDialog
        open={confirming}
        title={on ? t('Stop repairing damaged hands') : t('Repair damaged hands')}
        description={on
          ? t('{n} repaired {hands} will be left out of every number again. The statistics are rebuilt.', { n: grouped(effect), hands: plural(effect, 'hand', 'hands') })
          : t('{n} {hands} will be read repaired and counted, so your numbers will include hands that other trackers leave out. The statistics are rebuilt.', { n: grouped(effect), hands: plural(effect, 'hand', 'hands') })}
        confirmLabel={on ? t('Stop repairing') : t('Repair')}
        onConfirm={() => void apply()}
        onCancel={() => setConfirming(false)}
      />
    </Sheet>
  );
}
