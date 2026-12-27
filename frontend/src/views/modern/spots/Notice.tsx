/** A centred message in place of a report, with what to do next. */
import type { ReactNode } from 'react';

export default function Notice({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-card border border-dashed border-border px-6 py-gutter text-center">
      <p className="text-base text-foreground">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{detail}</p>
      {children && <div className="mt-3 flex items-center gap-2">{children}</div>}
    </div>
  );
}
