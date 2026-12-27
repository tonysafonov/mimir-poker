import { t } from '@/lib/i18n';
/**
 * The Marked chip's tag filter: every tag of the catalogue as a chip (the read tags Knowledge,
 * Attention, Tilt first), each with how many marked hands of the filter carry it; a click adds or
 * removes the tag (hands carrying any picked tag). Tags no hand carries stay quiet.
 */
import { useQueries } from '@tanstack/react-query';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getHands } from '@/lib/api';
import { count } from '@/lib/format';
import { tagClasses } from '@/lib/marked/colors';
import { splitTags } from '@/lib/marked/mark-state';
import type { TagDef } from '@/lib/marked/types';
import type { TargetParams } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';

export default function TagFilterChips({ defs, chain, target, selected, onToggle }: {
  defs: readonly TagDef[];
  chain: Step[];
  target: TargetParams;
  selected: readonly number[];
  onToggle: (id: number, on: boolean) => void;
}) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const { read, own } = splitTags(defs);
  const shown = [
    ...read.flatMap((r) => (r.def ? [{ def: r.def, label: t(r.tag.label), hint: t(r.tag.hint) }] : [])),
    ...own.map((def) => ({ def, label: def.name, hint: null as string | null })),
  ];
  const totals = useQueries({
    queries: shown.map(({ def }) => ({
      queryKey: ['hands', 'marked-total', ws, target, chain, def.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => getHands({ marked: true, tag_ids: [def.id], per_page: 1, chain, ...target }, signal),
    })),
  });
  if (shown.length === 0) return null;
  return (
    <div role="group" aria-label={t('Tags')} className="flex flex-wrap items-center gap-1">
      {shown.map(({ def, label, hint }, i) => {
        const total = totals[i]?.data?.total;
        const pressed = selected.includes(def.id);
        const chip = (
          <Toggle
            size="sm"
            variant="outline"
            pressed={pressed}
            onPressedChange={(on) => onToggle(def.id, on)}
            className={cn('h-control-sm gap-1.5 rounded-pill px-2 text-xs data-[state=on]:border-primary data-[state=on]:bg-selection data-[state=on]:text-foreground', total === 0 && !pressed && 'text-subtle-foreground')}
          >
            <span aria-hidden className={cn('size-2 rounded-pill', tagClasses(def.color).dot)} />
            {label}
            {total !== undefined && <span className="text-sample tabular-nums">{count(total)}</span>}
          </Toggle>
        );
        return hint ? (
          <Tooltip key={def.id}>
            <TooltipTrigger asChild><span>{chip}</span></TooltipTrigger>
            <TooltipContent>{hint}</TooltipContent>
          </Tooltip>
        ) : <span key={def.id}>{chip}</span>;
      })}
    </div>
  );
}
