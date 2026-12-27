import { cn } from '@/lib/utils';
import type { Strength, StrengthBucket } from '@/lib/api-general';
import { HEADER_CELL, POPUP_TABLE_HEADER, barWidthPct, formatApPerHand, formatFrequency, formatRangeCount } from '@/lib/general-notation';
import { winningsTone } from '@/lib/format';
import { hvColor } from '@/lib/hv-color';
import { st, t } from '@/lib/i18n';

/**
 * Column template shared by the header and the rows (Hand Value | Frequency | [Action Profit] |
 * Range). The Range column is exactly the bar row's 200px minimum (H2N-COMPATIBLE-STATS.md 6.4);
 * letting it stretch would lengthen every bar and break the clamp below.
 */
const RANGE_ROW_PX = 200;
const COLUMNS = `125px 115px ${RANGE_ROW_PX}px`;
const COLUMNS_AP = `125px 65px 75px ${RANGE_ROW_PX}px`;
const AP_TITLE = 'Action Profit, bb/hand';

interface RangeTabProps {
  strength: Strength | null;
  selectedKey: string | null;
  onSelect: (bucket: StrengthBucket) => void;
}

/**
 * Range tab (H2N-COMPATIBLE-STATS.md 6.4): one row per hand-value category with its
 * share of the stat's hands and a bar + count. Bars are sized against the
 * biggest category inside a 200px-minimum flex row, so the largest bars all
 * clamp to the same length as in the reference. Rows with no hands stay
 * visible but dimmed and can't be selected. Hand2Note 4.1 adds an "Action Profit, bb/hand"
 * column (per category profit / hands, green above zero, red otherwise) whenever some category
 * has a non-zero profit (`strength.show_ap`).
 */
export default function RangeTab({ strength, selectedKey, onSelect }: RangeTabProps) {
  if (!strength) {
    return <p className="px-4 py-block text-sm text-muted-foreground">{t('Preflop stats have no hand values.')}</p>;
  }
  const total = strength.total;
  const max = strength.buckets.reduce((m, b) => Math.max(m, b.count), 0);
  const showAp = strength.show_ap;
  const columns = showAp ? COLUMNS_AP : COLUMNS;

  return (
    <div role="listbox" aria-label={t('Hand values')} className="pb-2">
      <div
        className={cn('grid items-center px-4 py-1 text-sm', POPUP_TABLE_HEADER)}
        style={{ gridTemplateColumns: columns, minHeight: 41 }}
      >
        <span className={HEADER_CELL}>{t('Hand Value')}</span>
        <span className={HEADER_CELL}>{t('Frequency, %')}</span>
        {showAp && <span className={HEADER_CELL}>{AP_TITLE}</span>}
        <span className={HEADER_CELL}>{t('Range')}</span>
      </div>
      <div className="pt-2">
        {/* No hands at all: Hand2Note keeps the header and draws its "No hands yet" placeholder instead of the rows */}
        {total === 0 && <p className="px-4 py-gutter text-center text-sm text-muted-foreground">{t('No hands yet')}</p>}
        {total > 0 && strength.buckets.map((b) => {
          const empty = b.count === 0;
          const selected = selectedKey === b.key;
          return (
            <button
              key={b.key}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={empty}
              title={st(b.description)}
              onClick={() => onSelect(b)}
              className={cn(
                'grid min-h-row-dense w-full items-center justify-start px-4 text-left text-sm leading-4.5 text-foreground outline-none',
                empty
                  ? 'cursor-default font-extralight opacity-30'
                  : 'cursor-pointer font-normal focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset',
                selected ? 'bg-selection' : !empty && 'hover:bg-overlay-hover',
              )}
              style={{ gridTemplateColumns: columns }}
            >
              <span className="py-0.5 pr-2">{st(b.label)}</span>
              <span>{formatFrequency(b.count, total)}</span>
              {showAp && (
                <span
                  title={AP_TITLE}
                  className={empty ? undefined : winningsTone(b.ap_bb / b.count) === 'pos' ? 'text-money-pos' : 'text-money-neg'}
                >
                  {formatApPerHand(b.ap_bb, b.count)}
                </span>
              )}
              <span className="flex items-center gap-2" style={{ width: RANGE_ROW_PX, minWidth: RANGE_ROW_PX }}>
                {!empty && (
                  <>
                    <span
                      aria-hidden
                      className="block h-1.5"
                      style={{ width: `${barWidthPct(b.count, max)}%`, background: hvColor(b.key) }}
                    />
                    <span className="shrink-0 text-muted-foreground">{formatRangeCount(b.count)}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
