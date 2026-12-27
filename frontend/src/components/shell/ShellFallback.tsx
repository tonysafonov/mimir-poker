import { Skeleton } from '@/components/ui/skeleton';
import { RouteFallback } from './RouteFallback';

/**
 * The frame while its chunk loads (a cold start): the rail at its kept width and the inset panel
 * with the header row, the screen's skeleton inside, so the first paint already has the layout of
 * views/modern/shell/ModernShell.tsx and nothing jumps when it arrives. The rail's state key is
 * ModernRail's RAIL_OPEN_KEY, read here by value so this stays out of the frame's chunk.
 */
const RAIL_OPEN_KEY = 'ohm.rail.open';

function railOpen(): boolean {
  try {
    return localStorage.getItem(RAIL_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

export function ShellFallback() {
  const open = railOpen();
  return (
    <div className="flex h-(--app-h) min-h-0 overflow-hidden bg-background">
      <div className={open ? 'flex w-52 shrink-0 flex-col gap-2 p-2' : 'flex w-12 shrink-0 flex-col items-center gap-2 p-2'} aria-hidden>
        <Skeleton className={open ? 'h-row w-full' : 'size-8'} />
        <div className="mt-2 flex w-full flex-col gap-1">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className={open ? 'h-row-menu w-full' : 'mx-auto size-6'} />
          ))}
        </div>
      </div>
      <div className="m-2 ml-0 flex min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-background">
        <div className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-3" aria-hidden>
          <Skeleton className="h-5 w-32" />
        </div>
        <main className="brand-night min-h-0 flex-1 overflow-y-auto p-4">
          <RouteFallback />
        </main>
      </div>
    </div>
  );
}
