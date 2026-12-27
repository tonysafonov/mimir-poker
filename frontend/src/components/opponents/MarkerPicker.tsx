/**
 * A player's class set by hand (docs/specs/FIELD.md §14.3 section 1, §14.5): the two classes, Fish
 * and Reg (lib/config/types.ts PLAYER_CLASSES), as swatches, plus None. A pick writes
 * `players.color_tag` through PATCH /api/players/{id}/notes `{color_tag}` ('1' / '2'; None writes '',
 * which clears it), then refreshes every view of the name (`invalidateNameData`). A class that comes
 * from a rule of the user's or from the reg rule is shown under the swatches with "By your rule" /
 * "By the reg rule": None means "nothing set by hand", so that class stays until the rules say
 * otherwise. Used by the Names panel and the replayer's seat popover (F6).
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Pin } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { updatePlayerNotes } from '@/lib/api';
import { PLAYER_CLASSES } from '@/lib/config/types';
import { classDot } from '@/lib/players/class-colors';
import { MARKER_SOURCE_WORDS, loadErrorWords, manualMarkerValue, markerSourceHint, NO_MARKER_VALUE } from '@/lib/opponents/model';
import type { MarkerRef, MarkerSource } from '@/lib/opponents/types';
import { invalidateNameData } from '@/lib/players/notes-api';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { markerName } from '@/lib/config/marker-name';

export interface MarkerPickerProps {
  playerId: number;
  /** The class set by hand as stored (`players.color_tag`: '1' Fish, '2' Reg); null = none. */
  colorTag: string | null;
  /** His class (set by hand, a rule of the user's, or the reg rule); null = No type. */
  marker: MarkerRef | null;
  markerSource: MarkerSource | null;
  /** Smaller swatches with short names (the seat popover). */
  compact?: boolean;
}

function Swatch({ marker, className }: { marker: { id: number }; className?: string }) {
  return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', classDot(marker), className)} />;
}

export default function MarkerPicker({ playerId, colorTag, marker, markerSource, compact = false }: MarkerPickerProps) {
  const queryClient = useQueryClient();
  const markers = PLAYER_CLASSES;
  // The pick shows at once; the server's answer replaces it when the name's card refreshes
  const [pending, setPending] = useState<string | null>(null);
  const set = useMutation({
    mutationFn: (value: string) => updatePlayerNotes(playerId, { color_tag: value === NO_MARKER_VALUE ? '' : value }),
    onSuccess: () => invalidateNameData(queryClient, playerId, { classChanged: true }),
    onError: (e) => toast.error(t('Could not set the player class'), { description: loadErrorWords(e) }),
    onSettled: () => setPending(null),
  });

  const value = pending ?? manualMarkerValue(colorTag);
  const derived = marker && markerSource && markerSource !== 'manual' ? marker : null;
  const manual = value !== NO_MARKER_VALUE ? markers.find((m) => String(m.id) === value) ?? null : null;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={value}
        disabled={set.isPending}
        // Clicking the picked swatch again would deselect it: keep the pick
        onValueChange={(v) => { if (v && v !== value) { setPending(v); set.mutate(v); } }}
        aria-label={t('Player class')}
        className="flex-wrap"
      >
        <ToggleGroupItem value={NO_MARKER_VALUE} className="px-2 text-xs" title={t('No class set by hand')}>
          {t('None')}
        </ToggleGroupItem>
        {markers.map((m) => (
          <ToggleGroupItem
            key={m.id}
            value={String(m.id)}
            aria-label={markerName(m)}
            title={markerName(m)}
            className={cn('gap-1.5 text-xs', compact ? 'px-2' : 'px-2.5')}
          >
            <Swatch marker={m} />
            <span className={cn('truncate', compact ? 'max-w-16' : 'max-w-28')}>{markerName(m)}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {value !== NO_MARKER_VALUE ? (
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Pin className="size-3 shrink-0" aria-hidden />
          {manual && <Swatch marker={manual} />}
          {manual && <span className="truncate text-foreground">{markerName(manual)}</span>}
          <span>{manual ? `· ${MARKER_SOURCE_WORDS.manual}` : MARKER_SOURCE_WORDS.manual}</span>
        </p>
      ) : derived ? (
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" title={markerSourceHint(derived, markerSource)}>
          <Swatch marker={derived} />
          <span className="truncate text-foreground">{markerName(derived)}</span>
          <span>· {markerSource ? MARKER_SOURCE_WORDS[markerSource] : ''}</span>
        </p>
      ) : (
        <p className="text-xs text-subtle-foreground">{t('No rule assigned a class. You can set one by hand.')}</p>
      )}
    </div>
  );
}
