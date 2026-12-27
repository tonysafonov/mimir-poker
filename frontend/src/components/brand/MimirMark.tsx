import { useEffect, useId, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useImport } from '@/contexts/ImportContext';
import { cn } from '@/lib/utils';

/** A query still running after this long counts as heavy work (polls finish well before). */
const SLOW_FETCH_MS = 600;

/** True while the app works: an import, a rebuild, a database upgrade, or a slow query. */
export function useAppBusy(): boolean {
  const { phase, autoRebuildProgress, storageUpgradeProgress } = useImport();
  const fetching = useIsFetching() > 0;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!fetching) return;
    const timer = setTimeout(() => setSlow(true), SLOW_FETCH_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [fetching]);
  return phase !== 'idle' || autoRebuildProgress != null || storageUpgradeProgress != null || (fetching && slow);
}

interface MimirMarkProps {
  className?: string;
  /** Pulses the eye's glow (index.css .mimir-eye-glow; off under prefers-reduced-motion). */
  busy?: boolean;
  /** Accessible name; without it the mark is decorative. */
  title?: string;
}

/**
 * The mini mark: Mimir's glowing eye in a spade, for sizes where the mascot is unreadable.
 * Same drawing as src/assets/brand/mimir-mark.svg (the favicon), here in theme tokens.
 */
export function MimirMark({ className, busy = false, title }: MimirMarkProps) {
  const glowId = `mimir-glow-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn('shrink-0', className)}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      data-busy={busy || undefined}
    >
      {title && <title>{title}</title>}
      <defs>
        <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>
      <path
        className="fill-primary stroke-background"
        strokeWidth={1.2}
        strokeLinejoin="round"
        d="M16 1.8C12.2 6.6 3.6 10.6 3.6 17.6c0 3.9 2.9 6.6 6.6 6.6 2.1 0 3.8-.9 4.8-2.3v.5c0 2.9-1.4 5.3-4 6.8h10c-2.6-1.5-4-3.9-4-6.8v-.5c1 1.4 2.7 2.3 4.8 2.3 3.7 0 6.6-2.7 6.6-6.6C28.4 10.6 19.8 6.6 16 1.8Z"
      />
      <path className="fill-background" d="M9.2 16.6Q16 9.6 22.8 16.6 16 23.6 9.2 16.6Z" />
      <circle className="mimir-eye-glow fill-highlight" cx="16" cy="16.6" r="4.2" filter={`url(#${glowId})`} />
      <circle className="fill-highlight" cx="16" cy="16.6" r="2.7" />
      <circle className="fill-foreground" cx="16.9" cy="15.7" r="1.05" />
    </svg>
  );
}
