import { t } from '@/lib/i18n';
import { useRef } from 'react';
import { ALL_CLASSES, GRID_SIZE, classAt, invertClasses, rectClasses, toggleClass, unionClasses, type GridPos } from '@/lib/reports/range-grid';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const GRID_POSITIONS: GridPos[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => ({
  row: Math.floor(i / GRID_SIZE),
  col: i % GRID_SIZE,
}));

/**
 * A 13x13 preflop range picker without numbers: the filter dialog's Hand Strength range
 * (Hand2Note's preflop range grid of the dialog, a page filter).
 * Click toggles a class, shift-click adds the rectangle from the last clicked one. The page's
 * Preflop Range tab (tabs/PreflopRangeTab) is the same grid with frequencies, for the lower
 * selection.
 */
export default function RangeCellsPicker({ selected, onChange }: { selected: string[]; onChange: (cells: string[]) => void }) {
  const last = useRef<GridPos | null>(null);
  const set = new Set(selected);
  return (
    <div className="flex flex-col gap-2">
      <div
        role="grid"
        aria-label={t('Preflop range filter')}
        aria-multiselectable
        className="grid w-full max-w-md select-none gap-px"
        style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
      >
        {GRID_POSITIONS.map((pos) => {
          const cls = classAt(pos.row, pos.col);
          const on = set.has(cls);
          return (
            <button
              key={cls}
              type="button"
              role="gridcell"
              aria-selected={on}
              aria-label={cls}
              onClick={(e) => {
                onChange(e.shiftKey && last.current ? unionClasses(selected, rectClasses(last.current, pos)) : toggleClass(selected, cls));
                last.current = pos;
              }}
              className={cn(
                'flex aspect-square min-w-0 items-center justify-center rounded-cell text-2xs leading-tight outline-none',
                'focus-visible:ring-2 focus-visible:ring-foreground',
                on ? 'bg-selection font-medium text-primary ring-1 ring-primary ring-inset' : 'bg-muted text-muted-foreground hover:bg-overlay-hover',
              )}
            >
              {cls}
            </button>
          );
        })}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => onChange([...ALL_CLASSES])}>{t('Select All')}</Button>
        <Button variant="outline" size="sm" onClick={() => onChange([])}>{t('Unselect All')}</Button>
        <Button variant="outline" size="sm" onClick={() => onChange(invertClasses(selected))}>{t('Invert')}</Button>
      </div>
    </div>
  );
}
