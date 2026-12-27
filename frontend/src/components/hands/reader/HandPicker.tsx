import { t } from '@/lib/i18n';
/**
 * The reader's list folded for a narrow window: "‹ 3 of 224,620 ›" above the hand. ‹ › step
 * through the list (as ↑ / ↓ do), the middle opens the list itself in a popover.
 */
import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { grouped } from '@/lib/format';

export default function HandPicker({ index, total, onPrev, onNext, list }: {
  /** 0-based place of the hand on show; -1 with none. */
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  /** The list, drawn in the popover; it gets a close callback for a pick. */
  list: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-1" role="group" aria-label={t('Hand picker')}>
      <Button variant="outline" size="icon-sm" aria-label={t('Previous hand')} disabled={index <= 0} onClick={onPrev}>
        <ChevronLeft />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="tabular-nums">
            {index >= 0 ? t('{n} of {total}', { n: grouped(index + 1), total: grouped(total) }) : grouped(total)}
            <ChevronDown aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex h-[60vh] w-90 flex-col p-0">
          {list(() => setOpen(false))}
        </PopoverContent>
      </Popover>
      <Button variant="outline" size="icon-sm" aria-label={t('Next hand')} disabled={index < 0 || index >= total - 1} onClick={onNext}>
        <ChevronRight />
      </Button>
    </div>
  );
}
