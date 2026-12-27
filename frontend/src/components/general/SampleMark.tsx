/**
 * The small-sample mark after a value (H2N-COMPATIBLE-STATS.md §3.4 thresholds). Hand2Note prints
 * the sample number in small type; the readable screens (the Stats matrix, its stat detail, Spots,
 * Review: docs/specs/MODERN-UI.md "Stats", "Small samples") put a hollow dot in its place and keep
 * the number in the hover. Which one a block draws comes from `SampleMarkContext` (StatPopup sets
 * it for its readable form), so the popup's tabs don't each take a flag.
 */
import { createContext, useContext } from 'react';
import { SampleDot } from '@/components/ui/sample-dot';

export type SampleMarkMode = 'number' | 'dot';

/** Default: Hand2Note's number. */
export const SampleMarkContext = createContext<SampleMarkMode>('number');

/** The mark after a value inside a bottom-aligned flex row: nothing without a small sample. */
export function SampleMark({ text }: { text: string | null | undefined }) {
  const mode = useContext(SampleMarkContext);
  if (!text) return null;
  return mode === 'dot' ? <SampleDot n={text} /> : <span className="text-2xs text-sample">{text}</span>;
}
