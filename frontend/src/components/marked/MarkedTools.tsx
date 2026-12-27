import { t } from '@/lib/i18n';
/**
 * The marked hands' file actions, beside the Marked chip: import marks from files, export them
 * (JSON or plain text; the picked tags only, when some are picked), unmark every hand (asks
 * first). The global filter limits none of them, and the dialogs say so.
 */
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { exportMarkedUrl, importMarked, unmarkAll } from '@/lib/marked/api';
import { countLabel } from '@/lib/marked/logic';

export interface MarkedToolsHandle {
  /** Opens the file picker of Import Marked Hands… (the empty state's button). */
  importFiles: () => void;
}

const MarkedTools = forwardRef<MarkedToolsHandle, { tagIds: readonly number[] }>(function MarkedTools({ tagIds }, ref) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ importFiles: () => fileRef.current?.click() }), []);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['hands'] });
    qc.invalidateQueries({ queryKey: ['general', 'hands'] });
  };

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const tid = toast.loading(t('Importing marked hands…'));
    try {
      const r = await importMarked(ws, Array.from(files));
      toast.success(t('Marked {count}', { count: countLabel(r.marked, 'hand') }), {
        id: tid,
        description: `${t('{imported} new, {duplicates} already in the database', { imported: r.imported, duplicates: r.duplicates })}${r.errors ? t(', {errors} with errors', { errors: r.errors }) : ''}.`,
      });
      refresh();
    } catch (e) {
      toast.error(t('Import failed'), { id: tid, description: e instanceof Error ? e.message : undefined });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const download = (format: 'json' | 'txt') => {
    const a = document.createElement('a');
    a.href = exportMarkedUrl(ws, format, [...tagIds]);
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const doUnmarkAll = async () => {
    setBusy(true);
    try {
      const r = await unmarkAll(ws, [...tagIds]);
      toast.success(t('Unmarked {count}', { count: countLabel(r.unmarked, 'hand') }));
      setConfirmOpen(false);
      refresh();
    } catch (e) {
      toast.error(t('Could not unmark hands'), { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('Marked hands actions')}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => fileRef.current?.click()}>{t('Import Marked Hands…')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => download('json')}>{t('Export Marked Hands…')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => download('txt')}>{t('Export as Plain Text…')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>{t('Unmark All Hands')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept=".json,.txt,.zip"
        className="hidden"
        aria-label={t('Marked hands files')}
        onChange={(e) => void onFiles(e.target.files)}
      />
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Unmark all hands?')}</DialogTitle>
            <DialogDescription>
              {tagIds.length > 0
                ? t('Every marked hand with the selected tags loses its mark and its tags (the global filter does not limit this). The hands stay in the database. This cannot be undone.')
                : t('Every marked hand in this database loses its mark and its tags (the global filter does not limit this). The hands stay in the database. This cannot be undone.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>{t('Cancel')}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void doUnmarkAll()}>{t('Unmark')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
});

export default MarkedTools;
