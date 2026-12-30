import { useLayoutEffect, useRef, useState } from 'react';
import { History, Trophy } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/ui/panel';

const roles = [
  ['caption', 'Hands played', 'type-caption'],
  ['section', 'SESSION HISTORY', 'type-section'],
  ['row', '21:00   ·   1h 12m   ·   200', 'type-row'],
  ['action', 'Review this session', 'type-action'],
  ['heading', 'Last session', 'type-heading'],
  ['session', 'April 11, Saturday 21:00', 'type-session'],
  ['result', '−$48.55', 'type-result'],
  ['career', '−$417.02', 'type-career'],
] as const;

/** Read computed values so the guide follows the same roles used in the UI. */
export default function VisualRoles() {
  const table = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!table.current) return;
    setMetrics(Array.from(table.current.querySelectorAll('[data-example]'), element => {
      const style = getComputedStyle(element);
      return [style.fontSize, style.lineHeight, style.fontWeight].join(' / ');
    }));
  }, []);

  return (
    <section className="flex flex-col gap-block">
      <h2 className="type-session">Home and Review</h2>
      <div className="grid gap-block sm:grid-cols-2">
        <Panel>
          <PanelHeader icon={<History />} title="Last session" />
          <div className="type-result text-money-neg">−$48.55</div>
          <p className="type-caption text-muted-foreground">200 hands · 1h 12m</p>
        </Panel>
        <Panel>
          <PanelHeader icon={<Trophy />} title="Best session" />
          <div className="type-result text-money-pos">+$54.73</div>
          <p className="type-caption text-muted-foreground">200 hands · 1h 12m</p>
        </Panel>
      </div>
      <div ref={table} className="rounded-card border border-border bg-card px-gutter">
        <div className="flex justify-between gap-2 py-2 type-section text-muted-foreground">
          <span>Role / sample</span><span>Size / line / weight</span>
        </div>
        {roles.map(([role, sample, className], index) => (
          <div key={role} className="grid grid-cols-2 items-center gap-2 border-t border-border-subtle py-2 sm:grid-cols-[8rem_1fr_auto]">
            <code className="font-mono text-xs text-highlight">{role}</code>
            <span data-example className={className}>{sample}</span>
            <span className="type-row text-muted-foreground">{metrics[index]}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
