/** A label that explains itself on demand, and a section title with one. */
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export default function Hint({ hint, children, className }: { hint: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger type="button" className={cn('rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
        {children}
      </TooltipTrigger>
      <TooltipContent className="flex max-w-xs flex-col gap-1">{hint}</TooltipContent>
    </Tooltip>
  );
}

export function SectionTitle({ title, hint, className }: { title: string; hint: string; className?: string }) {
  return (
    <h2 className={cn('px-1 text-sm font-medium text-foreground', className)}>
      <Hint hint={hint}>{title}</Hint>
    </h2>
  );
}
