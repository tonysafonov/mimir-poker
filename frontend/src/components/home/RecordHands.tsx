/**
 * The career's record hands as two panels: highs (the hands that went well) and lows (the ones
 * that hurt). One row per hand (a hand that holds two records names the second under the first);
 * a row opens the hand; luck rows show how far the result left its EV. Each side shows its first
 * rows; a side with more says "Show all (5)", which opens both sides at once (the panels stay
 * level), and "Show fewer" folds them back.
 */
import { useMemo, useState } from 'react';
import { ChevronRight, TrendingDown, TrendingUp } from 'lucide-react';
import HandDrawer from '@/components/hands/HandDrawer';
import { PlayingCard } from '@/components/hands/replayer/Cards';
import { BOARD } from '@/components/hands/replayer/seatLayout';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { formatDateTime, formatMediumDate, toneClass, winningsTone } from '@/lib/format';
import { RECORD_HINTS, alsoText, recordAmount, recordLabel, recordSides } from '@/lib/home/records';
import type { CareerRecord } from '@/lib/home/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** Rows each side shows before "Show all". */
const FOLDED_ROWS = 3;
/** Two hole cards and the gap between them: rows without cards keep their text in line. */
const CARDS_WIDTH = BOARD.multi.w * 2 + 4;

export default function RecordHands({ records, hideMoney }: { records: readonly CareerRecord[]; hideMoney: boolean }) {
  const sides = useMemo(() => recordSides(records), [records]);
  // The drawer steps through the rows in reading order: the highs, then the lows
  const flat = useMemo(() => sides.flatMap((s) => s.rows.map((r) => r.record)), [sides]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const foldable = sides.some((s) => s.rows.length > FOLDED_ROWS);
  const limit = foldable && !expanded ? FOLDED_ROWS : Infinity;
  const open = openIndex === null ? undefined : flat[openIndex];
  const step = (by: number) => setOpenIndex((i) => (i === null ? i : (i + by + flat.length) % flat.length));
  if (flat.length === 0) return null;

  return (
    <>
      {sides.map((side, i) => {
        const Icon = side.id === 'highs' ? TrendingUp : TrendingDown;
        return (
          <Panel key={side.id} aria-label={side.label} className="gap-1">
            <PanelHeader icon={<Icon />} tone={side.id === 'highs' ? 'win' : 'loss'} title={side.label} meta={t('Record hands')} className="pb-1" />
            {side.rows.length === 0 ? (
              <p className="px-2 py-2 text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border-subtle">
                {side.rows.slice(0, limit).map((row) => {
                  const r = row.record;
                  const amount = recordAmount(r, hideMoney);
                  const also = alsoText(row);
                  return (
                    <li key={r.kind}>
                      <button
                        type="button"
                        onClick={() => setOpenIndex(flat.indexOf(r))}
                        className="group flex w-full items-center gap-3 rounded-control px-2 py-2 text-left outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring"
                        title={`${RECORD_HINTS[r.kind]} · ${formatDateTime(r.played_at)}`}
                      >
                        <span className="flex shrink-0 gap-1" style={{ width: CARDS_WIDTH }}>
                          {r.card1 && <PlayingCard card={r.card1} size="boardMulti" />}
                          {r.card2 && <PlayingCard card={r.card2} size="boardMulti" />}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-base font-medium text-foreground">{recordLabel(r)}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {[formatMediumDate(r.played_at), r.stakes, also].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-0.5">
                          <span className={cn('text-lg font-semibold', toneClass(winningsTone(amount.value)))}>{amount.text}</span>
                          {amount.detail && <span className="text-xs text-subtle-foreground">{amount.detail}</span>}
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {side.rows.length > FOLDED_ROWS && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-auto self-start text-muted-foreground"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? t('Show fewer') : t('Show all ({n})', { n: side.rows.length })}
              </Button>
            )}
            {i === 0 && open && (
              <HandDrawer
                handId={open.hand_id}
                playerId={open.player_id}
                onClose={() => setOpenIndex(null)}
                onPrev={() => step(-1)}
                onNext={() => step(1)}
                evBb={open.ev_bb}
              />
            )}
          </Panel>
        );
      })}
    </>
  );
}
