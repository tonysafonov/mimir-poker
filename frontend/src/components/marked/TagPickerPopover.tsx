import { t } from '@/lib/i18n';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { TagRef } from '@/lib/marked/types';
import MarkPanel from './MarkPanel';

interface Props {
  handId: string;
  playerId?: number;
  /** Tags the hand carries when the panel opens. */
  initialTags: readonly TagRef[];
  /** Whether the hand is marked now (absent: marked when it carries a tag). */
  marked?: boolean;
  onClose: () => void;
  /** Where the popover sits (client coordinates), or children as an anchor element. */
  point?: { x: number; y: number };
  children?: React.ReactNode;
}

/**
 * The mark panel (MarkPanel: marked, what the hand shows, the user's tags) in a popover, for a row's
 * right-click "Mark…" and the Mark button. Every switch saves at once. Render it only while open
 * (state starts from the hand's mark); `children` is the anchor, or pass `point`.
 */
export default function TagPickerPopover({ handId, playerId, initialTags, marked, onClose, point, children }: Props) {
  return (
    <Popover open onOpenChange={(o) => { if (!o) onClose(); }}>
      {point ? (
        <PopoverAnchor asChild>
          <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: point.x, top: point.y }} />
        </PopoverAnchor>
      ) : (
        <PopoverAnchor asChild>{children}</PopoverAnchor>
      )}
      <PopoverContent
        align="start"
        aria-label={t('Mark')}
        className="w-auto max-w-sm min-w-64 p-3"
        onOpenAutoFocus={(e) => {
          // the mark switch, not the close button
          const first = e.currentTarget instanceof HTMLElement ? e.currentTarget.querySelector<HTMLElement>('[role="switch"]') : null;
          if (first) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-4">
          <span className="text-sm font-medium">{t('Mark')}</span>
          <Button variant="ghost" size="icon-sm" aria-label={t('Close')} onClick={onClose}>
            <X />
          </Button>
        </div>
        <MarkPanel handId={handId} playerId={playerId} marked={marked ?? initialTags.length > 0} tags={initialTags} onManage={onClose} />
      </PopoverContent>
    </Popover>
  );
}
