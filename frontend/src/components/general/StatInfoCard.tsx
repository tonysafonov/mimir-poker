/**
 * The hover cards of the Stats matrix (docs/specs/MODERN-UI.md "Stats"): a dark card instead of the
 * default light chip, laid out to be read at a glance. A stat's card: its name, the value large
 * with what it stands on beside it, the reference values verdict and scale when they are on
 * (components/statistics/ReferenceGauge.tsx), notes about this number, then what the stat counts.
 * A row name's card: the name and what it counts.
 */
import type { ReactNode } from 'react';
import { ReferenceScaleBar, ReferenceSourceLine, ReferenceVerdictLine } from '@/components/statistics/ReferenceGauge';
import type { CellInfo } from '@/lib/statistics/cell-info';
import type { ReferenceVerdict } from '@/lib/statistics/reference-values';

/** TooltipContent classes of a card, and of its arrow. */
export const INFO_CARD = 'w-80 rounded-lg border border-border bg-popover p-0 text-left text-popover-foreground shadow-xl';
export const INFO_CARD_ARROW = 'bg-popover fill-popover';

function Definition({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
      {lines.map((line, i) => <p key={i} className={i === 0 ? 'text-foreground' : undefined}>{line}</p>)}
    </div>
  );
}

function CardTitle({ children }: { children: ReactNode }) {
  return <div className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">{children}</div>;
}

/** A stat cell's card. `shown`: the number as the cell writes it. */
export function StatInfoCard({ info, reference, shown }: { info: CellInfo; reference: ReferenceVerdict | null; shown: string }) {
  return (
    <div className="space-y-3 p-3.5">
      <div className="space-y-1.5">
        <CardTitle>{info.title}</CardTitle>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-2xl leading-none font-semibold text-foreground tabular-nums">{info.main}</span>
          {info.basis && <span className="text-right text-xs text-muted-foreground tabular-nums">{info.basis}</span>}
        </div>
      </div>
      {reference && (
        <div className="space-y-2 rounded-md bg-background/50 px-3 py-2.5 ring-1 ring-border-subtle">
          <ReferenceVerdictLine verdict={reference} shown={shown} />
          <ReferenceScaleBar verdict={reference} shown={shown} compact />
          <ReferenceSourceLine verdict={reference} />
        </div>
      )}
      {info.notes.length > 0 && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {info.notes.map((line, i) => <p key={i}>{line}</p>)}
        </div>
      )}
      {info.about.length > 0 && (
        <div className="border-t border-border-subtle pt-3">
          <Definition lines={info.about} />
        </div>
      )}
    </div>
  );
}

/** A row name's card: the name and what the row counts. */
export function RowInfoCard({ name, lines }: { name: string; lines: string[] }) {
  return (
    <div className="space-y-2 p-3.5">
      <CardTitle>{name}</CardTitle>
      <Definition lines={lines} />
    </div>
  );
}
