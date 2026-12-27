import { t } from '@/lib/i18n';
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import TagSwatchPicker from './TagSwatchPicker';
import ConfirmDialog from '@/components/databases/ConfirmDialog';
import {
  createTagDef, deleteTagDef, getTagDefs, moveTagDef, resetTagDefs, tagDefsQueryKey, updateTagDef,
} from '@/lib/marked/api';
import type { TagDef } from '@/lib/marked/types';
import { useLocation } from 'react-router-dom';
import { useHashDialogClose } from '@/hooks/useHashDialogClose';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import EditableChip from '@/components/configuration/EditableChip';
import InlineName from '@/components/configuration/InlineName';
import SectionHeader from '@/components/configuration/SectionHeader';
import { ConfigError, ConfigLoading } from '@/components/configuration/ConfigState';
import { SectionPlaceContext } from '@/components/configuration/settings-layout';

/** The hash that opens the tag manager over any screen (MarkPanel's "Manage tags…", old /configuration/tags links). */
export const MANAGE_TAGS_HASH = '#manage-tags';

function TagChip({ tag, first, last, onUpdate, onMove, onDelete }: {
  tag: TagDef;
  first: boolean;
  last: boolean;
  onUpdate: (patch: Partial<Pick<TagDef, 'name' | 'color'>>) => void;
  onMove: (d: 'up' | 'down') => void;
  onDelete: () => void;
}) {
  return (
    <EditableChip color={tag.color} name={tag.name} label={t('Edit {name}', { name: tag.name })}>
      <InlineName value={tag.name} label={t('Name of tag {name}', { name: tag.name })} onSave={(name) => onUpdate({ name })} onReject={() => toast.error(t('A tag needs a name'))} />
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-xs text-muted-foreground">{t('Colour')}</span>
        <TagSwatchPicker value={tag.color} label={t('Colour of {name}', { name: tag.name })} onChange={(color) => onUpdate({ color })} />
      </div>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" disabled={first} aria-label={t('Move {name} up', { name: tag.name })} title={t('Move {name} up', { name: tag.name })} onClick={() => onMove('up')}><ArrowLeft aria-hidden /></Button>
        <Button variant="ghost" size="icon-sm" disabled={last} aria-label={t('Move {name} down', { name: tag.name })} title={t('Move {name} down', { name: tag.name })} onClick={() => onMove('down')}><ArrowRight aria-hidden /></Button>
        <Button variant="ghost" size="sm" className="ml-auto text-destructive hover:text-destructive" onClick={onDelete}>
          <Trash2 aria-hidden />
          {t('Delete')}
        </Button>
      </div>
    </EditableChip>
  );
}

/** The tag catalogue: one chip per tag (name, colour, order, delete in its popover), Create and Reset. */
function TagList() {
  const qc = useQueryClient();
  const { data, isError, error } = useQuery({ queryKey: tagDefsQueryKey, queryFn: getTagDefs });
  const [deleting, setDeleting] = useState<TagDef | null>(null);

  const refreshLists = () => {
    // hand lists carry tag chips and filters
    void qc.invalidateQueries({ queryKey: ['hands'] });
    void qc.invalidateQueries({ queryKey: ['general', 'hands'] });
  };
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: tagDefsQueryKey });
    refreshLists();
  };
  const fail = (title: string) => (e: Error) => {
    toast.error(title, { description: e.message });
    refresh();
  };
  const create = useMutation({ mutationFn: () => createTagDef({}), onSuccess: refresh, onError: fail(t('Could not create the tag')) });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: Partial<Pick<TagDef, 'name' | 'color'>> }) => updateTagDef(id, patch),
    onSuccess: refresh,
    onError: fail(t('Could not save the tag')),
  });
  const move = useMutation({
    mutationFn: ({ id, d }: { id: number; d: 'up' | 'down' }) => moveTagDef(id, d),
    onSuccess: (list) => {
      qc.setQueryData(tagDefsQueryKey, list);
      refreshLists();
    },
    onError: fail(t('Could not move the tag')),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deleteTagDef(id),
    // Marked hands lose the tag
    onSuccess: () => void qc.invalidateQueries(),
    onError: fail(t('Could not delete the tag')),
  });
  const reset = useMutation({
    mutationFn: resetTagDefs,
    onSuccess: (list) => {
      qc.setQueryData(tagDefsQueryKey, list);
      void qc.invalidateQueries();
    },
  });

  if (isError) return <ConfigError error={error} />;
  if (!data) return <ConfigLoading />;

  return (
    <div>
      <SectionHeader
        title={t('Marked Hand Tags')}
        caption={t('Tags help you organise marked hands for review.')}
        action={(
          <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={create.isPending} onClick={() => create.mutate()}>
            <Plus aria-hidden />
            {t('Create Tag…')}
          </Button>
        )}
        onReset={() => reset.mutateAsync()}
        resetDescription={t('The tag list goes back to the defaults. Tags that are not in the defaults are removed from the hands that carry them.')}
      />
      <div className="flex min-h-row flex-wrap items-center gap-1.5 border-b border-border-subtle py-1">
        {data.length === 0 && <span className="text-sm text-muted-foreground">{t('No tags yet.')}</span>}
        {data.map((tg, i) => (
          <TagChip
            key={tg.id}
            tag={tg}
            first={i === 0}
            last={i === data.length - 1}
            onUpdate={(patch) => update.mutate({ id: tg.id, patch })}
            onMove={(d) => move.mutate({ id: tg.id, d })}
            onDelete={() => setDeleting(tg)}
          />
        ))}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        title={t('Delete the tag "{name}"?', { name: deleting?.name ?? '' })}
        description={t('It is removed from every marked hand. The hands stay marked.')}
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

// The dialog's title names the list: the heading line keeps the ⓘ, Create and Reset
const IN_DIALOG = { slot: null, titleShown: true, captionShown: true };

/**
 * The hand tags' manager (create, rename, recolour, reorder, delete, reset), opened by the hash
 * MANAGE_TAGS_HASH on any screen; mounted once by the frame. Closing drops the hash: Back over the
 * entry the app's link pushed, in place for a typed or linked one (lib/hash-dialog.ts).
 */
export default function TagManagerHost() {
  const { hash } = useLocation();
  const close = useHashDialogClose();
  if (hash !== MANAGE_TAGS_HASH) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Marked Hand Tags')}</DialogTitle>
          <DialogDescription>{t('Tags help you organise marked hands for review.')}</DialogDescription>
        </DialogHeader>
        <SectionPlaceContext.Provider value={IN_DIALOG}>
          <TagList />
        </SectionPlaceContext.Provider>
      </DialogContent>
    </Dialog>
  );
}
