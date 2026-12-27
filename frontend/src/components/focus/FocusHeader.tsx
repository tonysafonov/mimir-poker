/** What both Focus screens open with: the one question the tab answers, and notes kept on demand. */
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { st, t } from '@/lib/i18n';

export function FocusTitle() {
  return <h1 className="text-lg font-medium text-foreground">{t('How do I play vs the field?')}</h1>;
}

/** Text, or just the icon with a `label`, that shows `lines` on hover and on keyboard focus. */
export function FocusHint({ lines, label, children, className }: {
  lines: readonly string[];
  label?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        aria-label={label}
        className={cn('inline-flex items-center gap-1.5 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
      >
        {children}
        <Info className="size-3 text-subtle-foreground" aria-hidden />
      </TooltipTrigger>
      <TooltipContent className="flex max-w-xs flex-col gap-1">
        {lines.map((line) => <p key={line}>{st(line)}</p>)}
      </TooltipContent>
    </Tooltip>
  );
}
