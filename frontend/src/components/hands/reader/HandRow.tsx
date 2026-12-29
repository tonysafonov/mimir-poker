import { t, tc } from '@/lib/i18n';
/**
 * One hand in the reader's list (model: lib/hands/reader.ts). Two lines: the row player's cards,
 * position, the board as far as he saw it and the result in bb; under it his line street by street
 * ("call · raise 4.5 · call │ check · bet 3") and the result in money, small. A hand he only folded
 * before the flop is one short muted line. A marked hand shows a star; a Cash Drop or a Cashout a chip.
 */
import { memo } from 'react';
import { Star } from 'lucide-react';
import { CardBoxPair, CardBoxRow } from '@/components/hands/CardDisplay';
import ActionLine from '@/components/hands/ActionLine';
import { HandMoneyChips } from '@/components/hands/HandMoneyChips';
import type { HandSummary } from '@/lib/api';
import { moneyClass, toneClass } from '@/lib/format';
import { handMoney, handMoneyTone, orderHoleCards, resultBb } from '@/lib/hands/list-format';
import { isQuietRow, rowBoard, rowLine } from '@/lib/hands/reader';
import { cn } from '@/lib/utils';

/** "-7.5 bb", "+21 bb", "0". */
function resultText(v: number): string {
  const r = resultBb(v);
  return r === '0' ? r : t('{bb} bb', { bb: r });
}

function Cards({ h }: { h: HandSummary }) {
  if (!h.card1 || !h.card2) return <span aria-label={t('Cards unknown')} className="inline-block w-card-tile-w text-center text-subtle-foreground">–</span>;
  const [a, b] = orderHoleCards(h.card1, h.card2);
  return <CardBoxPair card1={a} card2={b} />;
}

function HandRow({ hand: h, selected, tournament, wrapLine = false, onSelect }: {
  hand: HandSummary;
  selected: boolean;
  tournament: boolean;
  /** The line wraps instead of being cut (a narrow list: the Spots panel); the list measures each row. */
  wrapLine?: boolean;
  onSelect: (h: HandSummary) => void;
}) {
  const quiet = isQuietRow(h);
  const money = h.won_bb * h.bb_amount;
  const lineSegs = quiet ? [] : rowLine(h);
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(h)}
      className={cn(
        'flex w-full flex-col gap-0.5 border-l-2 border-transparent px-2 text-left outline-none',
        'hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        quiet ? 'py-1' : 'py-1.5',
        selected && 'border-primary bg-overlay-selected',
      )}
    >
      <span className="flex w-full items-center gap-2">
        <span className="flex w-9 shrink-0"><Cards h={h} /></span>
        <span className="w-9 shrink-0 text-xs text-muted-foreground">{h.position}</span>
        {quiet ? (
          <span className="min-w-0 flex-1 truncate text-xs text-subtle-foreground">{tc('action', 'fold')}</span>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"><CardBoxRow cards={rowBoard(h)} /></span>
        )}
        {quiet && <HandMoneyChips cashDrop={h.cash_drop} cashout={h.is_cashout} />}
        {h.marked && <Star aria-label={t('Marked')} className="size-3.5 shrink-0 fill-current text-highlight" />}
        <span className={cn('shrink-0 text-right text-cell tabular-nums', quiet ? 'text-subtle-foreground' : cn('font-semibold', moneyClass(h.won_bb, 1)))}>
          {resultText(h.won_bb)}
        </span>
      </span>
      {!quiet && (
        <span className="flex w-full items-baseline gap-2 pl-22 text-xs">
          <span className={cn('min-w-0 flex-1', wrapLine ? 'break-words' : 'truncate')}>
            {lineSegs.map((seg, i) => (
              <span key={seg.street}>
                {i > 0 && <span aria-hidden className="px-1 text-border">│</span>}
                <ActionLine tokens={seg.tokens} />
              </span>
            ))}
          </span>
          <HandMoneyChips cashDrop={h.cash_drop} cashout={h.is_cashout} />
          {Math.abs(money) >= (tournament ? 0.5 : 0.005) && (
            <span className={cn('shrink-0 tabular-nums', toneClass(handMoneyTone(money, tournament)))}>{handMoney(money, tournament, h.stakes)}</span>
          )}
        </span>
      )}
    </button>
  );
}

export default memo(HandRow);
