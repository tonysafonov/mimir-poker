/**
 * Find a stat on the Stats matrix (lib/statistics/find.ts): a small search box above the grid.
 * Typing highlights every matching cell and its row name and scrolls the first into view; Enter
 * goes to the next match (Shift+Enter the previous), Escape clears. "/" focuses it from anywhere on
 * the screen. The matrix itself does not move: matches are only highlighted.
 */
import { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { t } from '@/lib/i18n';

interface FindStatProps {
  value: string;
  onChange: (value: string) => void;
  /** Number of matches and the one in view (0-based); null = nothing typed. */
  count: number;
  current: number;
  /** Go to the next (+1) or previous (-1) match. */
  onStep: (dir: 1 | -1) => void;
}

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

export default function FindStat({ value, onChange, count, current, onStep }: FindStatProps) {
  const ref = useRef<HTMLInputElement>(null);

  // "/" focuses the box, unless the user is typing somewhere else
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const typed = value.trim().length > 0;
  return (
    <div role="search" className="flex items-center gap-2">
      <div className="relative w-56">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-subtle-foreground" />
        <Input
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && count > 0) {
              e.preventDefault();
              onStep(e.shiftKey ? -1 : 1);
            } else if (e.key === 'Escape' && value) {
              e.preventDefault();
              e.stopPropagation();
              onChange('');
            }
          }}
          placeholder={t('Find a stat (/)')}
          aria-label={t('Find a stat')}
          className="h-control-sm pr-7 pl-7 text-xs"
        />
        {value && (
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-1/2 right-0.5 size-5 -translate-y-1/2 text-subtle-foreground hover:text-foreground"
            aria-label={t('Clear the search')}
            onClick={() => {
              onChange('');
              ref.current?.focus();
            }}
          >
            <X aria-hidden className="size-3" />
          </Button>
        )}
      </div>
      {typed && (
        <span role="status" className="text-xs text-muted-foreground tabular-nums">
          {count === 0 ? t('No stat with that name') : t('{current} of {count}', { current: current + 1, count })}
        </span>
      )}
    </div>
  );
}
