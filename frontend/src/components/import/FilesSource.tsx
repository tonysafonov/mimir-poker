import { useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FileText, FolderOpen, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bytes, plural } from '@/lib/format';
import { int } from '@/lib/import-ui';
import { hashDialogState } from '@/lib/hash-dialog';
import { IMPORT_FILE_ACCEPT, IMPORT_FILE_KINDS } from '@/lib/import/files';
import type { PickedFiles } from '@/lib/import/dialog';
import { t } from '@/lib/i18n';

/**
 * The Files and Folder sources of the Import dialog. Files: pick or drop (a drop anywhere in the
 * window lands here, DragDropOverlay). Folder: every .txt and .zip inside it, once; watching
 * a folder is Auto import, linked from here.
 */
export default function FilesSource({ mode, picked, onPick, onClear, onLeave, disabled }: {
  mode: 'files' | 'folder';
  picked: PickedFiles | null;
  onPick: (files: File[]) => void;
  onClear: () => void;
  /** Leaves the dialog (the Auto import link) */
  onLeave: () => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const location = useLocation();
  const folder = mode === 'folder';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-card border border-border-subtle bg-surface-sunken p-gutter text-center">
        {picked ? (
          <PickedLine picked={picked} folder={folder} onClear={onClear} disabled={disabled} />
        ) : (
          <>
            {folder ? <FolderOpen className="size-6 text-muted-foreground" aria-hidden /> : <FileText className="size-6 text-muted-foreground" aria-hidden />}
            <p className="text-sm text-muted-foreground">
              {folder
                ? t('Every {kinds} file inside the folder and its subfolders is read once.', { kinds: IMPORT_FILE_KINDS })
                : t('Drop {kinds} hand histories here, or anywhere in the window.', { kinds: IMPORT_FILE_KINDS })}
            </p>
          </>
        )}
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          {folder ? (picked ? t('Choose another folder…') : t('Choose a folder…')) : (picked ? t('Choose other files…') : t('Choose files…'))}
        </Button>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          {...(folder ? { webkitdirectory: '', directory: '' } : { multiple: true, accept: IMPORT_FILE_ACCEPT })}
          onChange={(e) => {
            const list = Array.from(e.target.files || []);
            if (list.length > 0) onPick(list);
            e.target.value = '';
          }}
        />
      </div>
      {!folder && !picked && (
        <p className="text-xs text-muted-foreground">
          {t('Using PokerTracker 4 or Holdem Manager 3? Export your hand histories as .txt files and drop them here. Direct database import is unavailable.')}
        </p>
      )}
      {folder && (
        <p className="text-xs text-muted-foreground">
          {t('To bring in new hands as you play, turn on Auto import:')}{' '}
          <Link to="/databases#import" state={hashDialogState(location, null)} onClick={onLeave} className="text-highlight hover:underline">
            {t('Data › Auto import')}
          </Link>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t('Keep the GGPoker client closed. Do not import hands from GGPoker tables or PokerCraft with this app or share GGPoker hands.')}
      </p>
    </div>
  );
}

function PickedLine({ picked, folder, onClear, disabled }: { picked: PickedFiles; folder: boolean; onClear: () => void; disabled?: boolean }) {
  const n = picked.files.length;
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        {folder ? <FolderOpen className="size-4 shrink-0 text-primary" aria-hidden /> : <FileText className="size-4 shrink-0 text-primary" aria-hidden />}
        <span className="min-w-0 truncate text-foreground">
          {picked.folder ? `${picked.folder} · ` : ''}
          {int(n)} {plural(n, 'file')} · {bytes(picked.bytes)}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label={t('Clear')} title={t('Clear')} disabled={disabled} onClick={onClear}>
          <X />
        </Button>
      </div>
      {picked.skipped > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('{n} {files} left out: only {kinds} are read.', { n: int(picked.skipped), files: plural(picked.skipped, 'file'), kinds: IMPORT_FILE_KINDS })}
        </p>
      )}
      {n === 0 && <p className="text-xs text-money-neg">{t('No .txt or .zip files in what you picked')}</p>}
    </div>
  );
}
