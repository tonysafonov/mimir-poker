import { t } from '@/lib/i18n';
/**
 * The one place to mark a hand (model: lib/marked/mark-state.ts): marked or not, what the hand
 * showed (the read tags Knowledge, Attention, Tilt) and the user's own tags. Every switch saves at
 * once: a tag marks the hand, unmarking removes its tags. Opened from a row's right-click "Mark…",
 * key M in the Hands tab and the Mark button of a hand being read (MarkButton).
 */
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import TagCheckboxGrid from './TagCheckboxGrid';
import { MANAGE_TAGS_HASH } from './TagManager';
import { hashDialogState } from '@/lib/hash-dialog';
import { useMarkHand } from './useMarkHand';
import { getTagDefs, tagDefsQueryKey } from '@/lib/marked/api';
import { tagClasses } from '@/lib/marked/colors';
import { ensureReadTags, readTagDef, type ReadTag } from '@/lib/marked/read-tags';
import { splitTags, switchedTag } from '@/lib/marked/mark-state';
import type { TagRef } from '@/lib/marked/types';
import { cn } from '@/lib/utils';

export default function MarkPanel({ handId, playerId, marked: initialMarked, tags: initialTags, onManage }: {
  handId: string;
  playerId?: number;
  marked: boolean;
  tags: readonly TagRef[];
  /** "Manage tags…" opens the tag manager over the screen: the host closes its popover. */
  onManage?: () => void;
}) {
  // The catalogue must be known before a click: an empty list while loading would add a read tag twice
  const location = useLocation();
  const { pathname, search } = location;
  const catalogue = useQuery({ queryKey: tagDefsQueryKey, queryFn: getTagDefs, staleTime: 30_000 });
  const qc = useQueryClient();
  const { mark, unmark } = useMarkHand();
  const [marked, setMarked] = useState(initialMarked);
  const [ids, setIds] = useState<number[]>(() => initialTags.map((x) => x.id));
  const [busy, setBusy] = useState(false);
  const { read, own } = splitTags(catalogue.data ?? []);

  const save = async (next: number[]) => {
    const before = { marked, ids };
    setIds(next);
    setMarked(true);
    setBusy(true);
    const state = await mark(handId, next, playerId);
    setBusy(false);
    if (state) {
      setIds((state.tags ?? []).map((x) => x.id));
      setMarked(state.marked);
    } else {
      setIds(before.ids);
      setMarked(before.marked);
    }
  };

  const onMarked = async (on: boolean) => {
    setBusy(true);
    if (on) {
      const state = await mark(handId, undefined, playerId);
      if (state) setMarked(state.marked);
    } else if (await unmark(handId, playerId)) {
      setMarked(false);
      setIds([]);
    }
    setBusy(false);
  };

  const onRead = async (tag: ReadTag, on: boolean) => {
    setBusy(true);
    try {
      const def = readTagDef(await ensureReadTags(qc, [tag]), tag);
      setBusy(false);
      if (def) await save(switchedTag(ids, def.id, on));
    } catch (e) {
      setBusy(false);
      toast.error(t('Could not add the tag'), { description: e instanceof Error ? e.message : undefined });
    }
  };

  const disabled = busy || !catalogue.isSuccess;
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={marked} disabled={busy} onCheckedChange={(v) => void onMarked(v)} aria-describedby={`mark-hint-${handId}`} />
        <span className="font-medium">{marked ? t('Marked') : t('Not marked')}</span>
        <span id={`mark-hint-${handId}`} className="text-xs text-muted-foreground">
          {marked ? t('switching off removes its tags') : t('a tag marks it too')}
        </span>
      </label>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{t('What this hand shows')}</span>
        <div role="group" aria-label={t('What this hand shows')} className="flex flex-wrap items-center gap-1">
          {read.map(({ tag, def }) => {
            const on = def !== undefined && ids.includes(def.id);
            return (
              <Tooltip key={tag.name}>
                <TooltipTrigger asChild>
                  <span>
                    <Toggle size="sm" variant="outline" pressed={on} disabled={disabled} onPressedChange={(v) => void onRead(tag, v)} className="gap-1.5 text-xs data-[state=on]:border-primary data-[state=on]:bg-selection data-[state=on]:text-foreground">
                      <span aria-hidden className={cn('size-2 rounded-pill', tagClasses(def?.color ?? tag.color).dot)} />
                      {t(tag.label)}
                    </Toggle>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{t(tag.hint)}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{t('Your tags')}</span>
        {own.length === 0 ? (
          <p className="text-sm text-subtle-foreground">{t('No tags of your own yet.')}</p>
        ) : (
          <TagCheckboxGrid tags={own} selected={ids} onToggle={(id, on) => void save(switchedTag(ids, id, on))} disabled={disabled} />
        )}
        <Link to={{ pathname, search, hash: MANAGE_TAGS_HASH }} state={hashDialogState(location)} onClick={onManage} className="text-xs text-primary hover:underline">
          {t('Manage tags…')}
        </Link>
      </div>
    </div>
  );
}
