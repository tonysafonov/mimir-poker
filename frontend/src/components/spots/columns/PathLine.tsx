/**
 * The Spots path line (docs/specs/MODERN-UI.md "Spots" › "Columns"): the columns that don't fit,
 * folded to their selected rows ("All hands › Pots that saw a flop › SRP"), each a click back to
 * that row (hands and EV in its tooltip), then the steps no column says, not clickable. Parts from
 * lib/spots/column-strip.ts `pathLineParts`; nothing is drawn without parts.
 */
import { ChevronRight } from 'lucide-react';
import { Fragment } from 'react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import type { PathLinePart } from '@/lib/spots/column-strip';
import type { SpotPath } from '@/lib/spots/columns';
import { cn } from '@/lib/utils';

export interface PathLineProps {
  parts: readonly PathLinePart[];
  onSelect: (path: SpotPath) => void;
  className?: string;
}

export function PathLine({ parts, onSelect, className }: PathLineProps) {
  if (parts.length === 0) return null;
  return (
    <nav aria-label={t('Spot path')} className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 flex-wrap items-center gap-0.5 text-xs">
        {parts.map((part, i) => (
          <Fragment key={part.id}>
            {i > 0 && (
              <li aria-hidden className="text-subtle-foreground">
                <ChevronRight className="size-3" />
              </li>
            )}
            <li className="min-w-0">
              {part.path ? (
                <Button
                  variant="ghost"
                  size="xs"
                  className="max-w-48 font-normal text-muted-foreground hover:text-foreground"
                  title={part.title ?? undefined}
                  onClick={() => onSelect(part.path as SpotPath)}
                >
                  <span className="truncate">{part.label}</span>
                </Button>
              ) : (
                <span className="block max-w-48 truncate px-1.5 text-subtle-foreground" title={part.label}>{part.label}</span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
