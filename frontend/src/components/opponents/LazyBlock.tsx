/**
 * Field tab: a block that mounts, and so sends its requests, only once it scrolls within one
 * viewport of the screen (FIELD.md §2.2, §17.1). Until then it holds a skeleton of the block's
 * height, so the page doesn't jump; once mounted it stays mounted (scrolling away keeps its numbers
 * and its cache subscription). The screen scrolls inside the shell's main area, not the window, so
 * the observer watches the nearest scrolling ancestor.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** The nearest ancestor that scrolls vertically; null = the viewport. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return p;
  }
  return null;
}

export interface LazyBlockProps {
  children: ReactNode;
  /** The skeleton's height class while not mounted ("h-96"); the block's own height once it is. */
  skeletonClassName?: string;
  className?: string;
  /** What the block is, for assistive tech while it waits. */
  label?: string;
}

export default function LazyBlock({ children, skeletonClassName = 'h-64', className, label }: LazyBlockProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (mounted) return;
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMounted(true);
          observer.disconnect();
        }
      },
      // One viewport ahead (and behind): the block is ready by the time it is seen
      { root: scrollParent(el), rootMargin: '100% 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted]);

  if (mounted) return <div className={cn('min-w-0', className)}>{children}</div>;
  return (
    <div ref={ref} role="status" className={cn('min-w-0', className)} aria-busy aria-label={label}>
      <Skeleton className={cn('w-full rounded-card', skeletonClassName)} />
    </div>
  );
}
