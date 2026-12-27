import { t } from '@/lib/i18n';
/**
 * The note of a hand (one per hand, whoever the row player is): a text box and Save. The drawer and
 * the Hands tab's reader show it under the hand. Keyed by the host on the hand, so a draft never
 * moves to the next hand.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { updateNote, type HandDetail } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

export default function HandNote({ handId, stored }: { handId: string; stored: string | null }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const text = draft ?? stored ?? '';
  const save = async () => {
    setSaving(true);
    try {
      await updateNote(handId, text);
      // A note belongs to the hand: every cached view of it (any row player)
      qc.setQueriesData<HandDetail>({ queryKey: queryKeys.hands.detail(handId) }, (old) => (old ? { ...old, note: text } : old));
      setDraft(null);
    } catch (e) {
      toast.error(t('Could not save the note'), { description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`hand-note-${handId}`} className="text-sm text-muted-foreground">{t('Notes')}</label>
      <Textarea
        id={`hand-note-${handId}`}
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        rows={2}
        placeholder={t('Add notes about this hand…')}
        className="resize-y text-sm"
      />
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={saving || text === (stored ?? '')}>
          {saving ? t('Saving…') : t('Save')}
        </Button>
      </div>
    </div>
  );
}
