/** The frame of a list of spots, and its loading rows. */
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-1" aria-busy>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-row-report w-full rounded-control" />)}
    </div>
  );
}

export function ListCard({ children }: { children: ReactNode }) {
  return <div className="rounded-card border border-border bg-card">{children}</div>;
}
