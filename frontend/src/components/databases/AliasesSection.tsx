import { t } from '@/lib/i18n';
import { useRef, useState } from 'react';
import { Download, Pencil, Pin, PinOff, Plus, Trash2, Upload } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  IDENTITIES_EXPORT_URL, deleteIdentity, getIdentities, importIdentitiesCsv, updateIdentity, type Identity,
} from '@/lib/api';
import { filterAliases, sortAliases } from '@/lib/config/logic';
import { queryKeys } from '@/lib/query-keys';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { handCount, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import AliasDialog from '@/components/configuration/AliasDialog';
import { ConfigError, ConfigLoading } from '@/components/configuration/ConfigState';
import { invalidateAliasEdits } from '@/lib/query-policy';
import ConfirmDialog from './ConfirmDialog';

/** Aliases listed before "Show all". */
const FIRST_ROWS = 8;

function AliasRow({ identity, onEdit, onDelete, onPatch }: {
  identity: Identity;
  onEdit: () => void;
  onDelete: () => void;
  onPatch: (patch: { pinned?: boolean; is_single_person?: boolean }) => void;
}) {
  const n = identity.player_count ?? identity.aliases.length;
  return (
    <li className="group flex min-h-row items-center gap-2 border-b border-border-subtle px-cell-x py-1 hover:bg-overlay-hover">
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {identity.pinned && <Pin className="size-3 shrink-0 text-primary" aria-label={t('Pinned')} />}
        <span className="truncate text-sm">{identity.display_name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{n} {plural(n, 'player')} · {handCount(identity.total_hands)}</span>
      </button>
      <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {t('Is single person')}
        <Switch checked={identity.is_single_person} aria-label={t('{name} is a single person', { name: identity.display_name })} onCheckedChange={(v) => onPatch({ is_single_person: v })} />
      </label>
      <div className="flex shrink-0 items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          variant="ghost"
          size="icon-xs"
          className={cn(!identity.pinned && 'text-subtle-foreground')}
          aria-pressed={identity.pinned}
          aria-label={identity.pinned ? t('Unpin {name}', { name: identity.display_name }) : t('Pin {name}', { name: identity.display_name })}
          onClick={() => onPatch({ pinned: !identity.pinned })}
        >
          {identity.pinned ? <PinOff /> : <Pin />}
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={t('Edit {name}', { name: identity.display_name })} onClick={onEdit}><Pencil /></Button>
        <Button variant="ghost" size="icon-xs" aria-label={t('Delete {name}', { name: identity.display_name })} onClick={onDelete}><Trash2 /></Button>
      </div>
    </li>
  );
}

/**
 * Data › Players › Aliases (every database: the identities are stored once): one row per alias
 * (name, players and hands, "is single person", pin / edit / delete on hover), Add, Import and
 * Export CSV, a search once the list is long.
 */
export default function AliasesSection() {
  const qc = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const { data, isError, error } = useQuery({ queryKey: queryKeys.identities.list, queryFn: getIdentities });
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [dialog, setDialog] = useState<{ identity: Identity | null } | null>(null);
  const [deleting, setDeleting] = useState<Identity | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = () => invalidateAliasEdits(qc);
  const patch = useMutation({
    mutationFn: ({ id, p }: { id: number; p: { pinned?: boolean; is_single_person?: boolean } }) => updateIdentity(id, p),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(t('Saving failed'), { description: e.message }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deleteIdentity(id),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(t('Delete failed'), { description: e.message }),
  });
  const importCsv = useMutation({
    mutationFn: (file: File) => importIdentitiesCsv(activeWorkspaceId, file),
    onSuccess: (r) => {
      toast.success(t('Imported {aliases} aliases with {players} players', { aliases: r.aliases, players: r.players }), {
        description: r.skipped_lines > 0 ? t('{count} lines skipped (unknown site or nickname in this database).', { count: r.skipped_lines }) : undefined,
      });
      void refresh();
    },
    onError: (e: Error) => toast.error(t('Import failed'), { description: e.message }),
  });

  if (isError) return <ConfigError error={error} />;
  if (!data) return <ConfigLoading />;
  const sorted = sortAliases(filterAliases(data, search));
  const shown = showAll || search ? sorted : sorted.slice(0, FIRST_ROWS);

  return (
    <div>
      <div className="flex min-h-row items-center gap-3 px-cell-x py-1">
        <span className="w-32 shrink-0 text-xs text-muted-foreground">{t('Aliases')}</span>
        <span className="min-w-0 flex-1 truncate text-sm">
          {data.length === 0 ? <span className="text-muted-foreground">{t('None yet: group the nicknames of one person under one name')}</span> : `${data.length} ${plural(data.length, 'alias', 'aliases')}`}
        </span>
        {data.length > FIRST_ROWS && (
          <Input aria-label={t('Search aliases')} placeholder={t('Search by alias or nickname…')} value={search} onChange={(e) => setSearch(e.target.value)} className="h-control-sm w-48 text-xs" />
        )}
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setDialog({ identity: null })}>
          <Plus aria-hidden />
          {t('Add')}
        </Button>
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => fileRef.current?.click()} disabled={importCsv.isPending}>
          <Upload aria-hidden />
          {t('Import CSV…')}
        </Button>
        {data.length > 0 && (
          <Button variant="ghost" size="xs" className="text-muted-foreground" asChild>
            <a href={IDENTITIES_EXPORT_URL} download="aliases.csv">
              <Download aria-hidden />
              {t('Export CSV')}
            </a>
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label={t('CSV file with aliases')}
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) importCsv.mutate(f);
          }}
        />
      </div>
      {data.length > 0 && (
        sorted.length === 0 ? (
          <p className="border-t border-border-subtle px-cell-x py-1.5 text-sm text-muted-foreground">{t('No alias matches the search.')}</p>
        ) : (
          <ul className="border-t border-border-subtle">
            {shown.map((i) => (
              <AliasRow
                key={i.id}
                identity={i}
                onEdit={() => setDialog({ identity: i })}
                onDelete={() => setDeleting(i)}
                onPatch={(p) => patch.mutate({ id: i.id, p })}
              />
            ))}
          </ul>
        )
      )}
      {shown.length < sorted.length && (
        <Button variant="ghost" size="sm" className="mt-1 ml-cell-x" onClick={() => setShowAll(true)}>
          {t('Show all ({n})', { n: sorted.length })}
        </Button>
      )}
      {dialog && <AliasDialog key={dialog.identity?.id ?? 'new'} identity={dialog.identity} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={t('Delete the alias "{name}"?', { name: deleting?.display_name ?? '' })}
        description={t('The players stay; they are no longer grouped.')}
        confirmLabel={t('Delete')}
        destructive
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id);
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
