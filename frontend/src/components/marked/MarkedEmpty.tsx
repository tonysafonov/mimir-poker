import { t } from '@/lib/i18n';
/**
 * The Marked chip's empty list: no marks at all (how to mark, import), or marks the filter or the
 * picked tags leave out (how many there are, and the way back).
 */
import { FileInput, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { countLabel } from '@/lib/marked/logic';

export default function MarkedEmpty({ hidden, tagsPicked, filtered, onAllTags, onClearFilter, onImport }: {
  /** Marked hands the filter and the tags leave out (0: none marked at all). */
  hidden: number;
  tagsPicked: boolean;
  /** The global filter narrows the hands (a situation step). */
  filtered: boolean;
  onAllTags: () => void;
  onClearFilter: () => void;
  onImport: () => void;
}) {
  if (hidden > 0) {
    return (
      <div className="py-gutter text-center">
        <p className="text-lg text-muted-foreground">{t('No marked hands match.')}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('{count} marked in total; the filter bar and the selected tags both narrow this list.', { count: countLabel(hidden, 'hand') })}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          {tagsPicked && <Button variant="outline" size="sm" onClick={onAllTags}>{t('Show all tags')}</Button>}
          {filtered && <Button variant="outline" size="sm" onClick={onClearFilter}>{t('Clear the filter')}</Button>}
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md py-gutter text-center">
      <Star className="mx-auto mb-3 size-8 text-subtle-foreground" aria-hidden />
      <p className="text-lg text-foreground">{t('No marked hands yet')}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        {t('Mark a hand to come back to it: right-click it and choose Mark…, press M, or use Mark on the hand you are reading. Knowledge, Attention and Tilt say what a hand showed; your own tags (Settings › Marked Hand Tags) sort the rest.')}
      </p>
      <Button variant="outline" size="sm" className="mt-4" onClick={onImport}>
        <FileInput aria-hidden />
        {t('Import Marked Hands…')}
      </Button>
    </div>
  );
}
