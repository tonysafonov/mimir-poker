/**
 * A bet line's sizes (lib/focus/lines.ts `sizeView`): per size bucket, its share of the bets read,
 * the fold it got, the field's fold to bets of the size, and the fold such a bet needs, with the
 * reading in words. Shared by the decision tables (a line under its row) and a line card's "Your
 * bet", where the bets are read over the line through the bet (`XbR*`), not the node's own hands.
 * Props only.
 */
import { t } from '@/lib/i18n';
import { REQUIRED_CAPTION, SIZE_CAPTIONS, SIZE_UNIT_CAPTIONS, sizesByUnit, sizeView } from '@/lib/focus/lines';
import type { SpotLine, SpotSize } from '@/lib/focus/types';

export default function LineSizes({ name, sized, sizes, className }: {
  /** The line's name, for the list's label. */
  name: string;
  sized: SpotLine['sized'];
  sizes: readonly SpotSize[];
  className?: string;
}) {
  if (!sized || sizes.length === 0) return null;
  const captions = SIZE_CAPTIONS[sized];
  // a preflop raise's two units each their own list, so neither reads as a split of the other
  const groups = sizesByUnit(sizes);
  return (
    <div className={`flex flex-col gap-1 ${className ?? ''}`}>
      {groups.map(({ unit, sizes: list }) => (
        // Not `cn`: tailwind-merge reads the size and the colour tokens as one group and drops the size
        <ul key={unit ?? 'one'} className="flex flex-col gap-0.5 text-label text-muted-foreground" aria-label={t('{line} by bet size', { line: name })}>
          {unit && <li className="text-subtle-foreground">{SIZE_UNIT_CAPTIONS[unit]}</li>}
          {list.map((size) => {
            const v = sizeView(size, sized);
            return (
              <li key={size.bucket} className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-foreground">{v.label}</span>
                <span>{t('{share} of {what}', { share: v.share, what: captions.count.toLowerCase() })}</span>
                {v.fold && <span title={captions.hint}>{captions.fold}: <span className={v.fold.thin ? 'text-subtle-foreground' : 'text-foreground'}>{v.fold.text}</span></span>}
                {v.field && <span title={captions.hint}>{captions.field}: {v.field.text}</span>}
                {v.required && <span title={REQUIRED_CAPTION.hint}>{REQUIRED_CAPTION.label}: {v.required}</span>}
                {v.words && <span className="text-foreground">{v.words}</span>}
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
}
