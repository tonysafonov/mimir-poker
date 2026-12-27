import { t } from '@/lib/i18n';
/**
 * The three read tags of one hand as toggles (model: ./read-tags.ts). A click marks the hand and
 * sets the tag; the hand's other tags stay, and clearing a tag leaves the hand marked, as in the
 * tag picker. `tags`: the tags the hand carries now.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useMarkHand } from '@/components/marked/useMarkHand';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getTagDefs, tagDefsQueryKey } from '@/lib/marked/api';
import { tagClasses } from '@/lib/marked/colors';
import type { TagRef } from '@/lib/marked/types';
import { cn } from '@/lib/utils';
import { READ_TAGS, ensureReadTags, readTagDef, toggledTagIds, type ReadTag } from '@/lib/marked/read-tags';

export default function ReadTags({ handId, playerId, tags, disabled = false, className }: {
  handId: string;
  /** The row's player; absent = the hero's row in the hand. */
  playerId?: number;
  tags: readonly TagRef[];
  /** The hand's tags are not known yet. */
  disabled?: boolean;
  className?: string;
}) {
  // The catalogue must be known before a click: an empty list while loading would add the tag again
  const catalogue = useQuery({ queryKey: tagDefsQueryKey, queryFn: getTagDefs, staleTime: 30_000 });
  const { mark } = useMarkHand();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  const toggle = async (tag: ReadTag) => {
    setBusy(true);
    try {
      const def = readTagDef(await ensureReadTags(qc, [tag]), tag);
      if (def) await mark(handId, toggledTagIds(tags, def.id), playerId);
    } catch (e) {
      toast.error(t('Could not add the tag'), { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="group" aria-label={t('What this hand shows')} className={cn('flex flex-wrap items-center gap-1', className)}>
      {READ_TAGS.map((rt) => {
        const def = readTagDef(catalogue.data ?? [], rt);
        const on = def !== undefined && tags.some((x) => x.id === def.id);
        return (
          <Tooltip key={rt.name}>
            <TooltipTrigger asChild>
              <span>
                <Toggle
                  size="sm"
                  variant="outline"
                  pressed={on}
                  disabled={disabled || busy || !catalogue.isSuccess}
                  onPressedChange={() => void toggle(rt)}
                  className="gap-1.5 text-xs"
                >
                  <span aria-hidden className={cn('size-2 rounded-pill', tagClasses(def?.color ?? rt.color).dot)} />
                  {t(rt.label)}
                </Toggle>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t(rt.hint)}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
