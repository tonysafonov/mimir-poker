import { t } from '@/lib/i18n';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { handDetailQuery } from '@/components/hands/handDetailQuery';
import { handHistoryText } from '@/lib/hands/hand-plot';
import { defaultNotePlayer, handNote } from '@/lib/hands/player-note';
import { NOTE_MAX_CHARS } from '@/lib/players/notes';
import { addNote, invalidateNameData } from '@/lib/players/notes-api';
import { grouped } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

/**
 * "Add To Player Note" (Hand2Note's dialog opened from a hand row): pick a player of the hand (the
 * row player first), write a note, and a new dated note (the text, a blank line, the hand history)
 * is added to that player's notes with this hand's id (lib/hands/player-note.ts; docs/specs/FIELD.md
 * §14.4). A hand without a stored text can't go into a note.
 */
export default function AddPlayerNoteDialog({ handId, playerId, preferIds, onClose, onCloseAutoFocus }: {
  handId: string;
  /** The row player (the default pick). */
  playerId?: number;
  /** Players the filter names (its `with` steps): the first pick when one sat in the hand. */
  preferIds?: readonly number[];
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const queryClient = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const { data, isError } = useQuery(handDetailQuery(handId, playerId));
  const history = data ? handHistoryText(data) : null;
  const players = data?.players.filter((p) => p.player_id !== undefined) ?? [];
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const target = picked ?? (data ? defaultNotePlayer(data.players, playerId, preferIds) : undefined);
  const [text, setText] = useState('');
  const note = history !== null ? handNote(text, history, handId, activeWorkspaceId) : null;

  const save = useMutation({
    mutationFn: async () => {
      if (target === undefined || note === null) return null;
      await addNote(target, note.input);
      return target;
    },
    onSuccess: (saved) => {
      if (saved != null) void invalidateNameData(queryClient, saved);
      toast.success(t('Note added'));
      onClose();
    },
    onError: (e) => toast.error(t('Could not add the note'), { description: e instanceof Error ? e.message : undefined }),
  });

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t('Add To Player Note')}</DialogTitle>
          <DialogDescription>{t("A new dated note with your text and this hand's history, linked to the hand.")}</DialogDescription>
        </DialogHeader>
        {isError ? (
          <p className="text-sm text-muted-foreground">{t('Could not load the hand.')}</p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
        ) : history === null ? (
          <p className="text-sm text-muted-foreground">{t("This hand has no stored hand history, so it can't be added to a note.")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <Select value={target === undefined ? undefined : String(target)} onValueChange={(v) => setPicked(Number(v))}>
              <SelectTrigger size="sm" className="w-full" aria-label={t('Player')}>
                <SelectValue placeholder={t('Player')} />
              </SelectTrigger>
              <SelectContent>
                {players.map((p) => (
                  <SelectItem key={p.player_id} value={String(p.player_id)}>
                    {p.username} ({p.position})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Textarea
              autoFocus
              value={text}
              maxLength={NOTE_MAX_CHARS}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('Note')}
              rows={4}
              aria-label={t('Note')}
            />
            {note?.cut && (
              <p className="text-xs text-muted-foreground">
                {t('A note holds {max} characters: the hand history is cut to fit. The note still opens the hand.', { max: grouped(NOTE_MAX_CHARS) })}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button
            type="button"
            disabled={note === null || note.input.text === '' || target === undefined || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('Add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
