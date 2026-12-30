/**
 * Panel: the brand's "well" (brand.css `.brand-panel`): a glass card with a lit rim, and its
 * header row (icon chip, title, meta, actions). Used by the tabs and the landing; pages without
 * a tab keep plain `bg-card` cards. Live reference: /design/brand.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

export type IconChipTone = 'eye' | 'blue' | 'win' | 'loss' | 'gold';

/** The lit square in front of a panel title. `eye` (default) for neutral sections, `win` / `loss` only where the panel is about money won or lost. */
export function IconChip({ tone = 'eye', className, children }: { tone?: IconChipTone; className?: string; children: React.ReactNode }) {
  return (
    <span className="brand-icon" data-tone={tone === 'eye' ? undefined : tone} aria-hidden>
      <span className={cn('grid size-4 place-items-center [&>svg]:size-4', className)}>{children}</span>
    </span>
  );
}

type PanelProps = React.HTMLAttributes<HTMLElement> & {
  /** Render element; `section` needs an aria-label or a heading. */
  as?: 'section' | 'div' | 'aside' | 'article';
  /** A panel inside the flow (side list, notice): rim without the lift and glow. */
  quiet?: boolean;
  /** Pad with the page gutter (default). Off for panels whose first child is a full-bleed grid. */
  padded?: boolean;
};

export function Panel({ as: Tag = 'section', quiet, padded = true, className, children, ...rest }: PanelProps) {
  return (
    <Tag className={cn('brand-panel flex min-w-0 flex-col', quiet && 'brand-quiet', padded && 'gap-2 p-gutter', className)} {...rest}>
      {children}
    </Tag>
  );
}

interface PanelHeaderProps {
  icon?: React.ReactNode;
  tone?: IconChipTone;
  title: React.ReactNode;
  /** Heading level: h1 for the screen's main panel, h2 otherwise. */
  level?: 1 | 2 | 3;
  /** Quiet text after the title (a date range, a count). */
  meta?: React.ReactNode;
  /** Controls pushed to the right edge. */
  actions?: React.ReactNode;
  className?: string;
}

export function PanelHeader({ icon, tone, title, level = 2, meta, actions, className }: PanelHeaderProps) {
  const Heading = `h${level}` as const;
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {icon && <IconChip tone={tone}>{icon}</IconChip>}
      <Heading className={level === 1 ? 'text-lg font-medium' : 'text-base font-semibold'}>{title}</Heading>
      {meta && <span className="min-w-0 truncate text-xs text-muted-foreground">{meta}</span>}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
