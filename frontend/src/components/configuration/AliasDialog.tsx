import { t } from '@/lib/i18n';
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { addAlias, createIdentity, getIdentities, getPlayers, removeAlias, updateIdentity, type Identity } from '@/lib/api';
import { aliasOfAccount, planAliasSave } from '@/lib/players/alias-actions';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { diffMembers, type Member } from '@/lib/config/logic';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { handCount } from '@/lib/format';
import { invalidateAliasEdits } from '@/lib/query-policy';

function membersOf(identity: Identity | null): Member[] {
  return (identity?.aliases ?? []).map((a) => ({ playerId: a.player_id, workspaceId: a.workspace_id, username: a.username, aliasId: a.id }));
}

/**
 * Create or edit an alias: name, single-person flag, members (left) and workspace players to add (right).
 * `initialPlayers`: a new alias's first members (the Reports gear menu's "Create Alias From Selected
 * Player(s)": the report's players; the player dialog's Create Alias). `initialName`: a new alias's
 * name (the gear menu's "new alias"). `onSaved`: called with the saved alias before `onClose` (the
 * Reports player dialog picks a new alias at once, as Hand2Note's Create Alias).
 *
 * An account already in another alias of its workspace can't join (one alias per account per
 * workspace; Hand2Note allows several, see lib/players/alias-actions.ts): such a member is marked
 * and left out when saving, with a warning naming it. Save is off while no member would remain
 * (Hand2Note never saves an empty alias, `planAliasSave`) and until the alias list has loaded; the
 * save itself re-reads the memberships first, so nothing is created when they changed meanwhile.
 */
export default function AliasDialog({ identity, onClose, initialPlayers, initialName, onSaved }: {
  identity: Identity | null;
  onClose: () => void;
  initialPlayers?: { id: number; username: string }[];
  initialName?: string;
  onSaved?: (saved: { id: number; name: string; playerCount: number }) => void;
}) {
  const qc = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const [name, setName] = useState(identity?.display_name ?? initialName ?? '');
  const [single, setSingle] = useState(identity?.is_single_person ?? false);
  const [members, setMembers] = useState<Member[]>(() => identity ? membersOf(identity)
    : (initialPlayers ?? []).map((p) => ({ playerId: p.id, workspaceId: activeWorkspaceId, username: p.username })));
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const { data } = useQuery({
    queryKey: ['alias-player-search', search, activeWorkspaceId],
    queryFn: ({ signal }) => getPlayers({ search: search || undefined, min_hands: 1, per_page: 30 }, signal),
  });
  const allAliases = useQuery({ queryKey: queryKeys.identities.list, queryFn: getIdentities, staleTime: 60_000 });
  /** The other alias an account of the member's workspace is in (it can't join this one). */
  const elsewhere = (m: Member) => (m.aliasId === undefined
    ? aliasOfAccount(allAliases.data, m.workspaceId, identity?.id ?? null).get(m.playerId) : undefined);
  // What a save would store, from the alias list on screen (the save re-reads it)
  const shown = planAliasSave(members, diffMembers(membersOf(identity), members).add, allAliases.data, identity?.id ?? null);
  const empty = shown.remaining === 0;
  const taken = new Set(members.map((m) => `${m.workspaceId}:${m.playerId}`));
  const candidates = (data?.players ?? []).filter((p) => !taken.has(`${activeWorkspaceId}:${p.id}`));

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      // Fresh memberships before anything is written: the list on screen may be missing or old,
      // and an account of another alias would make addAlias fail after the alias exists
      const list = await qc.fetchQuery({ queryKey: queryKeys.identities.list, queryFn: getIdentities, staleTime: 0 });
      const { add, remove } = diffMembers(membersOf(identity), members);
      const plan = planAliasSave(members, add, list, identity?.id ?? null);
      if (plan.remaining === 0) {
        // Hand2Note never saves an empty alias; the dialog stays open with Save off
        toast.warning(members.length ? t('Not saved: every player is already in another alias') : t('Not saved: an alias needs at least one player'));
        return;
      }
      const target = identity
        ? await updateIdentity(identity.id, { display_name: trimmed, is_single_person: single })
        : await createIdentity({ display_name: trimmed });
      if (!identity && single) await updateIdentity(target.id, { is_single_person: true });
      for (const m of remove) if (m.aliasId !== undefined) await removeAlias(target.id, m.aliasId);
      for (const m of plan.join) await addAlias(target.id, { workspace_id: m.workspaceId, player_id: m.playerId });
      await invalidateAliasEdits(qc);
      if (plan.skipped.length) toast.warning(t('Not added, already in another alias: {names}', { names: plan.skipped.map((m) => m.username).join(', ') }));
      onSaved?.({ id: target.id, name: trimmed, playerCount: plan.remaining });
      onClose();
    } catch (e) {
      toast.error(t('Saving the alias failed'), { description: e instanceof Error ? e.message : undefined });
      await invalidateAliasEdits(qc);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{identity ? t('Edit alias') : t('Add alias')}</DialogTitle>
          <DialogDescription>{t('An alias joins the nicknames of one person (or one shared account) into a single player.')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex items-end gap-4">
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="alias-name" className="text-sm font-medium">{t('Name')}</label>
              <Input id="alias-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
            </div>
            <label className="flex h-control items-center gap-2 text-sm">
              <Switch checked={single} onCheckedChange={setSingle} />
              {t('Is single person')}
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <section aria-label={t('Members')} className="flex min-h-56 flex-col rounded-card border border-border">
              <h3 className="border-b border-border px-3 py-2 text-sm font-medium">{t('Members ({count})', { count: members.length })}</h3>
              <ul className="max-h-56 flex-1 overflow-y-auto">
                {members.map((m) => {
                  const other = elsewhere(m);
                  return (
                    <li key={`${m.workspaceId}:${m.playerId}`} className="group flex h-row items-center justify-between gap-2 px-3 hover:bg-overlay-hover">
                      <span className={cn('truncate text-sm', other !== undefined && 'text-muted-foreground')}>{m.username}</span>
                      {other !== undefined && (
                        <span className="ml-auto shrink-0 truncate text-xs text-muted-foreground" title={t("An account joins one alias per database; it won't be added")}>
                          {t('in {alias}', { alias: other })}
                        </span>
                      )}
                      <Button variant="ghost" size="icon" className="size-6" aria-label={t('Remove {name}', { name: m.username })} onClick={() => setMembers(members.filter((x) => x !== m))}>
                        <X className="size-3.5" />
                      </Button>
                    </li>
                  );
                })}
                {members.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t('No players yet. Add some from the right.')}</li>}
              </ul>
            </section>
            <section aria-label={t('Players in this database')} className="flex min-h-56 flex-col rounded-card border border-border">
              <div className="border-b border-border p-2">
                <Input aria-label={t('Search players in this database')} placeholder={t('Search players…')} value={search} onChange={(e) => setSearch(e.target.value)} className="h-control" />
              </div>
              <ul className="max-h-56 flex-1 overflow-y-auto">
                {candidates.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex h-row w-full items-center justify-between gap-2 px-3 text-left text-sm outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
                      aria-label={t('Add {name}', { name: p.username })}
                      onClick={() => setMembers([...members, { playerId: p.id, workspaceId: activeWorkspaceId, username: p.username }])}
                    >
                      <span className="truncate">{p.username}</span>
                      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">{handCount(p.hands)}<Plus className="size-3.5" aria-hidden /></span>
                    </button>
                  </li>
                ))}
                {candidates.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{search ? t('No players found') : t('No players to add')}</li>}
              </ul>
            </section>
          </div>
        </div>
        <DialogFooter>
          {empty && !allAliases.isPending && (
            <p className="mr-auto self-center text-xs text-muted-foreground">
              {members.length ? t('Every player is already in another alias; an alias needs at least one player') : t('An alias needs at least one player')}
            </p>
          )}
          <Button variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button onClick={() => void save()} disabled={!name.trim() || saving || allAliases.isPending || empty}>{saving ? t('Saving…') : t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
