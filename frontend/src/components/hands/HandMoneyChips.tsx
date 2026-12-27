/**
 * Facts of a hand's money the room added or settled outside the play: a GGPoker Cash Drop in the pot,
 * an all-in cashed out at its equity (EV Cashout). Shown on the hand list's rows and over the hand
 * (reader, replayer); not a filter.
 */
import { Chip } from '@/components/ui/chip';
import { formatHandMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

export function CashDropChip({ amount }: { amount: number | null }) {
  const hint = amount !== null && amount > 0
    ? t('Cash Drop: the room added {amount} to this pot', { amount: formatHandMoney(amount) })
    : t('Cash Drop: the room added money to this pot');
  return <Chip size="sm" tone="neutral" title={hint} aria-label={hint}>{t('Cash Drop')}</Chip>;
}

export function CashoutChip() {
  const hint = t('Cashout: a player took his all-in equity as money (EV Cashout)');
  return <Chip size="sm" tone="neutral" title={hint} aria-label={hint}>{t('Cashout')}</Chip>;
}

/** Both chips of a hand, in this order; nothing when it has neither. */
export function HandMoneyChips({ cashDrop, cashout }: { cashDrop: number | null | undefined; cashout: boolean }) {
  const drop = (cashDrop ?? 0) > 0;
  if (!drop && !cashout) return null;
  return (
    <>
      {drop && <CashDropChip amount={cashDrop ?? null} />}
      {cashout && <CashoutChip />}
    </>
  );
}
