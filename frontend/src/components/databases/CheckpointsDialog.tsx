import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bookmark, Pencil, Plus, Trash2 } from 'lucide-react';
import { createCheckpoint, updateCheckpoint, deleteCheckpoint, getCheckpoints } from '@/lib/api';
import type { Workspace, Checkpoint } from '@/contexts/WorkspaceContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { formatLocalDate, formatHHMM, formatMediumDate } from '@/lib/format';
import { t } from '@/lib/i18n';

interface Draft {
  /** null = new checkpoint */
  id: number | null;
  name: string;
  date: string;
  time: string;
  note: string;
}

function newDraft(): Draft {
  const now = new Date();
  return { id: null, name: '', date: formatLocalDate(now), time: formatHHMM(now), note: '' };
}

/** "Feb 16, 2026 11:00", the time left out at midnight: the list can span years. */
function checkpointWhen(iso: string): string {
  const time = formatHHMM(new Date(iso));
  return time === '00:00' ? formatMediumDate(iso) : `${formatMediumDate(iso)} ${time}`;
}

const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : t('Unknown error'));

function draftOf(cp: Checkpoint): Draft {
  return {
    id: cp.id,
    name: cp.name,
    date: cp.checkpoint_at.slice(0, 10),
    time: formatHHMM(new Date(cp.checkpoint_at)),
    note: cp.note ?? '',
  };
}

interface Props {
  workspace: Workspace;
  onClose: () => void;
}

/** Lists a workspace's checkpoints with add / edit / delete. Mount only while open. */
export default function CheckpointsDialog({ workspace, onClose }: Props) {
  const qc = useQueryClient();
  const { refetchCheckpoints } = useWorkspace();
  const { data: checkpoints = [] } = useQuery({
    queryKey: ['checkpoints', workspace.id],
    queryFn: () => getCheckpoints(workspace.id),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  /** The checkpoint whose delete waits for a second click. */
  const [deleting, setDeleting] = useState<number | null>(null);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['checkpoints', workspace.id] });
    await refetchCheckpoints();
  };

  const save = async () => {
    if (!draft || !draft.name.trim()) return;
    setSaving(true);
    try {
      const body = {
        name: draft.name.trim(),
        checkpoint_at: `${draft.date}T${draft.time || '00:00'}:00`,
        note: draft.note.trim() || undefined,
      };
      if (draft.id === null) await createCheckpoint(workspace.id, body);
      else await updateCheckpoint(workspace.id, draft.id, body);
      await refresh();
      setDraft(null);
    } catch (e) {
      // The form stays open with what was typed
      toast.error(t("Couldn't save the checkpoint"), { description: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (cp: Checkpoint) => {
    setDeleting(null);
    try {
      await deleteCheckpoint(workspace.id, cp.id);
      await refresh();
      toast.success(t('Checkpoint "{name}" deleted', { name: cp.name }));
    } catch (e) {
      toast.error(t("Couldn't delete the checkpoint"), { description: errorText(e) });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-lg [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>{t('Checkpoints')}</DialogTitle>
          <DialogDescription>{t('Mark a moment in {name} to compare before and after.', { name: workspace.name })}</DialogDescription>
        </DialogHeader>

        {draft ? (
          <div className="flex flex-col gap-3 py-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">{t('Name')}</label>
              <Input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder={t('e.g., Strategy change')}
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
              />
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col gap-1.5 flex-1">
                <label className="text-sm font-medium">{t('Date')}</label>
                <DatePicker
                  value={draft.date}
                  onChange={(v) => setDraft({ ...draft, date: v || draft.date })}
                  placeholder={t('Checkpoint date')}
                  className="h-control text-sm w-full"
                />
              </div>
              <div className="flex flex-col gap-1.5 w-24">
                <label className="text-sm font-medium">{t('Time')}</label>
                <Input
                  type="time"
                  value={draft.time}
                  onChange={(e) => setDraft({ ...draft, time: e.target.value })}
                  className="h-control text-sm"
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">
                {t('Note')} <span className="text-muted-foreground font-normal">({t('optional')})</span>
              </label>
              <Input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder={t('What changed?')} />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>{t('Back')}</Button>
              <Button onClick={save} disabled={!draft.name.trim() || saving}>
                {saving ? t('Saving...') : draft.id === null ? t('Create') : t('Save')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 flex-col">
              {checkpoints.length === 0 && (
                <p className="py-2 text-sm text-muted-foreground">{t('No checkpoints yet.')}</p>
              )}
              {checkpoints.map((cp) => (
                <div key={cp.id} className="flex min-w-0 items-center gap-2 rounded-control px-2 py-1 text-sm hover:bg-overlay-hover">
                  <Bookmark className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="min-w-0 truncate font-medium" title={cp.name}>{cp.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{checkpointWhen(cp.checkpoint_at)}</span>
                    </div>
                    {cp.note && <p className="truncate text-xs text-muted-foreground" title={cp.note}>{cp.note}</p>}
                  </div>
                  {deleting === cp.id ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-xs text-muted-foreground">{t('Delete?')}</span>
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setDeleting(null)}>{t('Keep')}</Button>
                      <Button size="sm" variant="destructive" className="h-6 px-1.5 text-xs" onClick={() => void remove(cp)}>{t('Delete')}</Button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="icon" variant="ghost" className="size-6" aria-label={t('Edit {name}', { name: cp.name })} onClick={() => setDraft(draftOf(cp))}>
                        <Pencil className="size-3" />
                      </Button>
                      <Button size="icon" variant="ghost" className="size-6 text-destructive hover:text-destructive" aria-label={t('Delete {name}', { name: cp.name })} onClick={() => setDeleting(cp.id)}>
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>{t('Close')}</Button>
              <Button onClick={() => setDraft(newDraft())}>
                <Plus className="size-3.5" />
                {t('Add checkpoint')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
