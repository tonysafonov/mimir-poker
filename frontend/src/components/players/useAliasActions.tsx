/**
 * Hand2Note's gear-menu alias actions for a report player: "Edit Alias" when
 * the report player is an alias, "Add Selected Player(s) To Alias" (one item per alias, every alias,
 * the report's own included) when any alias exists, "Create Alias From Selected Player(s)" always.
 * Used by the filter bar's player menu: `items` go inside a DropdownMenuContent, `dialogs` next to
 * it (they outlive the closed menu).
 */
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { addAlias, getHeroes, getIdentities, getIdentity, getPlayer, type Identity } from '@/lib/api';
import {
  addToAliasSummary, canCreateAliasFrom, editableAliasId, planAddToAlias, reportPlayers, type ReportPlayer,
} from '@/lib/players/alias-actions';
import type { PlayerTarget } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';
import { invalidateAliasEdits } from '@/lib/query-policy';
import AliasDialog from '@/components/configuration/AliasDialog';
import {
  DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/lib/i18n';

/** Hand2Note names the new alias "new alias". */
const NEW_ALIAS_NAME = 'new alias';

type DialogState =
  | { kind: 'edit'; identity: Identity }
  | { kind: 'create'; players: ReportPlayer[] }
  | null;

/** `editOnly`: just "Edit Alias" (Hand2Note's Statistics header). */
export function useAliasActions(workspaceId: number, target: PlayerTarget | null, opts: { editOnly?: boolean } = {}): { items: ReactNode; dialogs: ReactNode } {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>(null);
  const full = !opts.editOnly;
  // Every alias (Hand2Note's alias list), in creation order, with its accounts
  const aliases = useQuery({ queryKey: queryKeys.identities.list, queryFn: getIdentities, staleTime: 60_000, enabled: full });
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000, enabled: full });
  const players = reportPlayers(target, aliases.data, heroes.data?.active ?? null, workspaceId);
  const aliasId = editableAliasId(target);

  /** Nicknames of the report's players (a multi-select knows only ids). */
  const named = async (list: readonly ReportPlayer[]) => Promise.all(list.map(async (p) => (
    p.username ? p : { id: p.id, username: (await getPlayer(p.id)).username }
  )));

  const openEdit = async () => {
    if (aliasId == null) return;
    try {
      setDialog({ kind: 'edit', identity: await getIdentity(aliasId) });
    } catch (e) {
      toast.error(t('Could not open the alias'), { description: e instanceof Error ? e.message : undefined });
    }
  };
  const openCreate = async () => {
    try {
      setDialog({ kind: 'create', players: await named(players) });
    } catch (e) {
      toast.error(t('Could not read the players'), { description: e instanceof Error ? e.message : undefined });
    }
  };
  const addTo = async (alias: Identity) => {
    // Fresh memberships: another screen may have changed them since the menu's list was read
    const list = await qc.fetchQuery({ queryKey: queryKeys.identities.list, queryFn: getIdentities, staleTime: 0 })
      .catch(() => aliases.data);
    const plan = planAddToAlias(await named(players).catch(() => players), list, alias.id, workspaceId);
    let added = 0;
    const failed: string[] = [];
    for (const p of plan.add) {
      try {
        await addAlias(alias.id, { workspace_id: workspaceId, player_id: p.id });
        added += 1;
      } catch {
        failed.push(p.username || `#${p.id}`);
      }
    }
    if (added > 0 || failed.length > 0) await invalidateAliasEdits(qc);
    const text = addToAliasSummary(alias.display_name, {
      added, already: plan.already.length,
      elsewhere: plan.elsewhere.map((p) => p.username || `#${p.id}`), failed,
    });
    (plan.elsewhere.length || failed.length ? toast.warning : toast.success)(text);
  };

  const all = aliases.data ?? [];
  // Our own choice (Hand2Note's report always has a player): disabled while no account is known
  // (no hero yet), there is nothing to add
  const edit = aliasId != null && <DropdownMenuItem onSelect={() => void openEdit()}>{t('Edit Alias')}</DropdownMenuItem>;
  const items = !full ? edit : (
    <>
      {edit}
      {all.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={players.length === 0}>{t('Add Selected Player(s) To Alias')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
            {all.map((a) => (
              <DropdownMenuItem key={a.id} onSelect={() => void addTo(a)}>{a.display_name}</DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {/* Off too when every account is already in an alias: the new alias would be empty (canCreateAliasFrom) */}
      <DropdownMenuItem disabled={!canCreateAliasFrom(players, aliases.data, workspaceId)} onSelect={() => void openCreate()}>
        {t('Create Alias From Selected Player(s)')}
      </DropdownMenuItem>
    </>
  );
  const dialogs = dialog && (
    <AliasDialog
      key={dialog.kind === 'edit' ? `edit-${dialog.identity.id}` : 'create'}
      identity={dialog.kind === 'edit' ? dialog.identity : null}
      initialPlayers={dialog.kind === 'create' ? dialog.players : undefined}
      initialName={dialog.kind === 'create' ? NEW_ALIAS_NAME : undefined}
      onClose={() => setDialog(null)}
    />
  );
  return { items, dialogs };
}
