/**
 * A player's dated notes (docs/specs/FIELD.md §14.4): newest first, each with its date ("12 Nov
 * 2026, 14:05"; the note carried over from the old undated text says so) and its age; a note older
 * than `NOTE_OLD_DAYS` is drawn faint with "Written 7 months ago". Add (a text box and Save), Edit
 * in place, Delete with a confirm. A note written from a hand says "From hand <id>" and opens it.
 * After every write the name's views refresh (`invalidateNameData`). Notes belong to the player,
 * not to a workspace.
 *
 * Used by the Names panel (full) and the replayer's seat popover (`compact`: a quick add box and
 * the newest few notes). `addMode` opens the add box, focused; it opens again whenever `addMode`
 * turns true (the rail's Add Note on a panel already open). Model: lib/players/notes.ts.
 */
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { grouped } from '@/lib/format';
import { loadErrorWords } from '@/lib/opponents/model';
import type { PlayerNote } from '@/lib/opponents/types';
import {
  NOTE_MAX_CHARS, isOldNote, namesLink, noteAgeLine, noteDateText, noteFirstLine, noteIsLong, noteTextToSave, noteWrittenAt,
} from '@/lib/players/notes';
import { addNote, deleteNote, invalidateNameData, notesQuery, updateNote } from '@/lib/players/notes-api';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

// Loaded on demand: the replayer shows this list in a seat's popover, and the drawer holds a replayer
const HandDrawer = lazy(() => import('@/components/hands/HandDrawer'));

/** Notes the compact list shows; the rest are in the Names panel. Not checked against Hand2Note: chosen. */
const COMPACT_SHOWN = 3;

/** From this share of the limit on, the editor shows how many characters are left. */
const COUNT_FROM = 0.9;

const noop = () => {};

export interface PlayerNotesProps {
  playerId: number;
  /** The workspace the screen is in: stored with a new note, and a note's hand opens only there. */
  workspaceId: number;
  /** A new note is written from this hand (the replayer's seat): stored as its `hand_id`. */
  handId?: string | null;
  /** Open the add box, focused (the URL's `note=add`, the seat popover's quick note). */
  addMode?: boolean;
  /** Small: the add box and the newest notes only (the replayer's seat popover). */
  compact?: boolean;
  /** Called once the add box is open for `addMode` (the Names part then drops the URL's `note=add`). */
  onAddOpened?: () => void;
}

function NoteEditor({ value, onChange, onSave, onCancel, saving, autoFocus, compact, saveLabel }: {
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  autoFocus: boolean;
  compact: boolean;
  saveLabel: string;
}) {
  const ok = noteTextToSave(value) !== null;
  const ref = useRef<HTMLTextAreaElement>(null);
  // Focus once the opening gesture is over: a menu that opened the box (the rail's Add Note) hands
  // focus back to its trigger as it closes, after the box mounted, so a plain autoFocus loses
  useEffect(() => {
    if (!autoFocus) return;
    let frame = 0;
    const timer = window.setTimeout(() => {
      frame = window.requestAnimationFrame(() => ref.current?.focus());
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, [autoFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ok && !saving) {
      e.preventDefault();
      onSave();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        ref={ref}
        autoFocus={autoFocus}
        value={value}
        maxLength={NOTE_MAX_CHARS}
        rows={compact ? 2 : 3}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t('What you saw him do')}
        aria-label={t('Note')}
        className={cn('resize-y', compact && 'min-h-12 text-xs')}
      />
      <div className="flex items-center gap-2">
        {value.length >= NOTE_MAX_CHARS * COUNT_FROM && (
          <span className="text-2xs text-subtle-foreground tabular-nums">{`${grouped(value.length)} / ${grouped(NOTE_MAX_CHARS)}`}</span>
        )}
        <Button variant="ghost" size="xs" className="ml-auto" onClick={onCancel} disabled={saving}>{t('Cancel')}</Button>
        <Button size="xs" onClick={onSave} disabled={!ok || saving} title={t('Save (Ctrl+Enter)')}>{saveLabel}</Button>
      </div>
    </div>
  );
}

function NoteItem({ note, workspaceId, compact, editing, onEdit, onDelete, onOpenHand, editor }: {
  note: PlayerNote;
  workspaceId: number;
  compact: boolean;
  editing: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onOpenHand: (handId: string) => void;
  editor: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const old = isOldNote(noteWrittenAt(note));
  const age = noteAgeLine(note);
  const long = noteIsLong(note.text);
  const otherWorkspace = note.workspace_id !== null && note.workspace_id !== workspaceId;
  return (
    <li className="flex flex-col gap-1 border-b border-border-subtle py-2 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn('min-w-0 truncate text-2xs tabular-nums', old ? 'text-subtle-foreground' : 'text-muted-foreground')}>
          {noteDateText(note)}
          {age && <span>{` · ${age}`}</span>}
        </span>
        {!editing && (
          <span className="ml-auto flex shrink-0 items-center">
            <Button variant="ghost" size="icon-xs" aria-label={t('Edit note')} title={t('Edit')} onClick={onEdit}><Pencil aria-hidden /></Button>
            <Button variant="ghost" size="icon-xs" aria-label={t('Delete note')} title={t('Delete')} onClick={onDelete}><Trash2 aria-hidden /></Button>
          </span>
        )}
      </div>
      {editing ? editor : (
        <>
          <p
            className={cn(
              'break-words whitespace-pre-wrap',
              compact ? 'text-xs' : 'text-sm',
              old ? 'text-subtle-foreground' : 'text-foreground',
              long && !expanded && 'line-clamp-6',
            )}
          >
            {note.text}
          </p>
          <div className="flex flex-wrap items-center gap-x-3">
            {long && (
              <Button variant="link" size="xs" className="h-auto px-0 text-muted-foreground" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                {expanded ? t('Show less') : t('Show all')}
              </Button>
            )}
            {note.hand_id && (
              <Button
                variant="link"
                size="xs"
                className="h-auto px-0 font-mono text-muted-foreground"
                disabled={otherWorkspace}
                title={otherWorkspace ? t('Written in another database: open it there.') : t('Open the hand')}
                onClick={() => note.hand_id && onOpenHand(note.hand_id)}
              >
                {t('From hand {id}', { id: note.hand_id })}
              </Button>
            )}
          </div>
        </>
      )}
    </li>
  );
}

export default function PlayerNotes({ playerId, workspaceId, handId = null, addMode = false, compact = false, onAddOpened }: PlayerNotesProps) {
  const queryClient = useQueryClient();
  const notes = useQuery(notesQuery(playerId));
  const [adding, setAdding] = useState(addMode);
  // `addMode` turning true again opens the add box (a prop change, read during render)
  const [prevAddMode, setPrevAddMode] = useState(addMode);
  if (addMode !== prevAddMode) {
    setPrevAddMode(addMode);
    if (addMode) setAdding(true);
  }
  useEffect(() => {
    if (addMode && adding) onAddOpened?.();
  }, [addMode, adding, onAddOpened]);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [deleting, setDeleting] = useState<PlayerNote | null>(null);
  const [openHand, setOpenHand] = useState<string | null>(null);

  const refresh = () => invalidateNameData(queryClient, playerId);
  const failed = (what: string) => (e: Error) => toast.error(what, { description: loadErrorWords(e) });

  const add = useMutation({
    mutationFn: (text: string) => addNote(playerId, { text, hand_id: handId, workspace_id: workspaceId }),
    onSuccess: () => {
      setDraft('');
      setAdding(false);
      return refresh();
    },
    onError: failed(t('Could not save the note')),
  });
  const update = useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => updateNote(id, text),
    onSuccess: () => {
      setEditing(null);
      return refresh();
    },
    onError: failed(t('Could not save the note')),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deleteNote(id),
    onSuccess: () => {
      setDeleting(null);
      return refresh();
    },
    onError: failed(t('Could not delete the note')),
  });

  const saveDraft = () => {
    const text = noteTextToSave(draft);
    if (text !== null) add.mutate(text);
  };
  const saveEdit = () => {
    const text = editing ? noteTextToSave(editing.text) : null;
    if (editing && text !== null) update.mutate({ id: editing.id, text });
  };

  const list = notes.data?.notes ?? [];
  const shown = compact ? list.slice(0, COMPACT_SHOWN) : list;
  const hidden = list.length - shown.length;

  const addBox = adding && (
    <NoteEditor
      value={draft}
      onChange={setDraft}
      onSave={saveDraft}
      onCancel={() => { setAdding(false); setDraft(''); }}
      saving={add.isPending}
      autoFocus
      compact={compact}
      saveLabel={t('Save')}
    />
  );

  let body: ReactNode;
  if (notes.isError && !notes.data) {
    body = (
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {t('The notes did not load: {reason}', { reason: loadErrorWords(notes.error) })}
        <Button variant="ghost" size="xs" onClick={() => void notes.refetch()}>{t('Try again')}</Button>
      </p>
    );
  } else if (!notes.data) {
    body = (
      <div className="flex flex-col gap-1.5" aria-busy>
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-4 w-full" />
      </div>
    );
  } else if (list.length === 0) {
    body = adding ? null : <p className="text-sm text-muted-foreground">{t('No notes yet.')}</p>;
  } else {
    body = (
      <ul className="flex flex-col" aria-label={t('Notes')}>
        {shown.map((n) => (
          <NoteItem
            key={n.id}
            note={n}
            workspaceId={workspaceId}
            compact={compact}
            editing={editing?.id === n.id}
            onEdit={() => setEditing({ id: n.id, text: n.text })}
            onDelete={() => setDeleting(n)}
            onOpenHand={setOpenHand}
            editor={editing?.id === n.id && (
              <NoteEditor
                value={editing.text}
                onChange={(text) => setEditing({ id: n.id, text })}
                onSave={saveEdit}
                onCancel={() => setEditing(null)}
                saving={update.isPending}
                autoFocus
                compact={compact}
                saveLabel={t('Save')}
              />
            )}
          />
        ))}
      </ul>
    );
  }

  return (
    <section aria-label={t('Notes')} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <h4 className={cn('font-medium', compact ? 'text-xs' : 'text-sm')}>{t('Notes')}</h4>
        {list.length > 0 && <span className="text-xs text-subtle-foreground tabular-nums">{grouped(list.length)}</span>}
        {!adding && (
          <Button variant="ghost" size="xs" className="ml-auto text-muted-foreground" onClick={() => setAdding(true)}>
            <Plus aria-hidden />{t('Add note')}
          </Button>
        )}
      </div>
      {addBox}
      {body}
      {compact && hidden > 0 && (
        <Link to={namesLink(playerId)} className="text-xs text-muted-foreground hover:text-foreground">
          {t('{n} more in Names', { n: grouped(hidden) })}
        </Link>
      )}
      <Dialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Delete this note?')}</DialogTitle>
            <DialogDescription className="break-words">{deleting ? noteFirstLine(deleting.text) : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={remove.isPending}>{t('Cancel')}</Button>
            <Button variant="destructive" onClick={() => deleting && remove.mutate(deleting.id)} disabled={remove.isPending}>{t('Delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {openHand && (
        <Suspense fallback={null}>
          <HandDrawer handId={openHand} onClose={() => setOpenHand(null)} onPrev={noop} onNext={noop} />
        </Suspense>
      )}
    </section>
  );
}
