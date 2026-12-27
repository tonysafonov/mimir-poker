import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { tagClasses } from '@/lib/marked/colors';
import { cn } from '@/lib/utils';

/**
 * A named colour as a chip (a player colour, a hand tag); a click opens its editor in a popover.
 * `note` is a quiet word after the name ("regular").
 */
export default function EditableChip({ color, name, note, label, children }: {
  color: string;
  name: string;
  note?: string;
  /** Accessible name of the chip: "Edit <name>". */
  label: string;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex h-control-sm max-w-56 items-center gap-1.5 rounded-pill border border-border-subtle px-2 text-xs outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-overlay-selected"
        >
          <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', tagClasses(color).dot)} />
          <span className="truncate">{name}</span>
          {note && <span className="text-subtle-foreground">{note}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-64 flex-col gap-2 p-2">{children}</PopoverContent>
    </Popover>
  );
}
