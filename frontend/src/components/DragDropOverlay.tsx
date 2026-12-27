import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderUp } from 'lucide-react';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { collectFilesFromEntry } from '@/lib/file-utils';
import { IMPORT_FILE_KINDS } from '@/lib/import/files';
import { t } from '@/lib/i18n';

/**
 * Drag and drop anywhere in the window: while files are dragged over it, a hint says where they
 * go; a drop opens the Import dialog on Files with them picked (or hands them to the open dialog),
 * so nothing is imported before its start button. Ignored while an import or rebuild runs.
 */
export default function DragDropOverlay() {
  const { openImport, phase } = useImport();
  const { activeWorkspace } = useWorkspace();
  const [dragging, setDragging] = useState(false);
  const counterRef = useRef(0);

  const onDrop = useCallback(
    async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      counterRef.current = 0;
      setDragging(false);
      if (phase !== 'idle') return;

      const items = Array.from(e.dataTransfer?.items ?? []);
      const entries = items
        .map((item) => item.webkitGetAsEntry?.())
        .filter(Boolean) as FileSystemEntry[];

      let files: File[];
      if (entries.length > 0) {
        const all: File[] = [];
        for (const entry of entries) {
          all.push(...(await collectFilesFromEntry(entry)));
        }
        files = all;
      } else {
        files = Array.from(e.dataTransfer?.files ?? []);
      }
      if (files.length > 0) openImport('files', files);
    },
    [openImport, phase],
  );

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      if (!e.dataTransfer?.types.includes('Files')) return;
      counterRef.current++;
      if (counterRef.current === 1 && phase === 'idle') setDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      counterRef.current--;
      if (counterRef.current <= 0) {
        counterRef.current = 0;
        setDragging(false);
      }
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();

    document.addEventListener('dragenter', onDragEnter);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragenter', onDragEnter);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, [phase, onDrop]);

  if (!dragging) return null;

  // Above the Import dialog too: a drop on the open dialog lands the same way
  return (
    <div className="pointer-events-none fixed inset-0 z-(--z-popover) flex items-center justify-center bg-background/80 backdrop-blur-sm">
      <div className="flex w-full max-w-sm flex-col items-center gap-2 rounded-card border border-primary bg-popover px-cell-x py-gutter text-center shadow-lg">
        <FolderUp className="size-8 text-primary" aria-hidden />
        <p className="text-base font-medium text-foreground">{t('Drop files to import')}</p>
        <p className="text-sm text-muted-foreground">{t('{kinds} hand histories', { kinds: IMPORT_FILE_KINDS })}</p>
        <p className="text-sm">
          <span className="text-muted-foreground">{t('Into database')} </span>
          <span className="font-medium text-foreground">{activeWorkspace?.name ?? '…'}</span>
        </p>
        <p className="text-xs text-muted-foreground">{t('Nothing is imported until you press Import.')}</p>
      </div>
    </div>
  );
}
