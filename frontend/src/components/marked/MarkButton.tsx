import { t } from '@/lib/i18n';
/**
 * The Mark button of a hand being read (the Hands tab's reader, the replayer drawer): "Mark", or
 * what the mark carries ("Marked · Tilt"); it opens the one mark panel (MarkPanel). `open` /
 * `onOpenChange` let the host open it from the keyboard (M).
 */
import { useState } from 'react';
import { Star, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { plural } from '@/lib/format';
import { markSummary, tagLabel } from '@/lib/marked/mark-state';
import type { TagRef } from '@/lib/marked/types';
import { cn } from '@/lib/utils';
import MarkPanel from './MarkPanel';

export default function MarkButton({ handId, playerId, marked, tags, open, onOpenChange, disabled = false, className }: {
  handId: string;
  playerId?: number;
  marked: boolean;
  tags: readonly TagRef[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const shown = tags.map((x) => { const l = tagLabel(x.name); return { name: l.read ? t(l.text) : l.text }; });
  const label = markSummary(marked, shown, { marked: t('Marked'), tags: (n) => `${n} ${plural(n, 'tag')}` }) ?? t('Mark');
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} className={cn('max-w-56', className)} title={t('Mark this hand (M)')}>
          <Star aria-hidden className={cn(marked && 'fill-current text-highlight')} />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={t('Mark')}
        className="w-auto max-w-sm min-w-64 p-3"
        onOpenAutoFocus={(e) => {
          const first = e.currentTarget instanceof HTMLElement ? e.currentTarget.querySelector<HTMLElement>('[role="switch"]') : null;
          if (first) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-4">
          <span className="text-sm font-medium">{t('Mark')}</span>
          <Button variant="ghost" size="icon-sm" aria-label={t('Close')} onClick={() => setOpen(false)}>
            <X />
          </Button>
        </div>
        {/* keyed on the hand: the panel's state starts from the hand's mark */}
        <MarkPanel key={`${handId}:${playerId ?? ''}`} handId={handId} playerId={playerId} marked={marked} tags={tags} onManage={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
