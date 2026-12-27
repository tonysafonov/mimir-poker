/**
 * Results' money data: the hand side (POST /api/money/months) for a query, the player's payouts and
 * rakeback deals (Configuration › Bonuses / Rakeback), joined into the ledger (lib/money/ledger.ts).
 * Saving a payout or a deal goes through `useConfigSection`, which invalidates the report queries that
 * read those sections (`MONEY_CONFIG_KEY_PREFIXES`: the Stats tab's Rakeback / Bonus, the graph line).
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useConfigSection } from '@/components/configuration/useConfigSection';
import { getSites } from '@/lib/api';
import type { BonusesConfig, RakebackConfig } from '@/lib/config/types';
import { isCashMoneyQuery, moneyMonthsQuery } from '@/lib/money/api';
import { buildLedger, type Ledger, type MonthWindow } from '@/lib/money/ledger';
import { payoutsOf } from '@/lib/money/payouts';
import type { MoneyMonthsResponse } from '@/lib/money/types';
import { queryKeys } from '@/lib/query-keys';
import { MONEY_CONFIG_KEY_PREFIXES } from '@/lib/query-policy';
import type { ReportQuery } from '@/lib/reports/types';

export function useMoneyConfig() {
  const bonuses = useConfigSection<BonusesConfig>('bonuses', { invalidate: MONEY_CONFIG_KEY_PREFIXES });
  const rakeback = useConfigSection<RakebackConfig>('rakeback', { invalidate: MONEY_CONFIG_KEY_PREFIXES });
  return { bonuses, rakeback };
}

export function useSites() {
  return useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
}

export interface MoneyData {
  /** The query is a tournament one: money rows are cash only, nothing was asked (`data` stays undefined). */
  cashOnly: boolean;
  data: MoneyMonthsResponse | undefined;
  ledger: Ledger | null;
  isPending: boolean;
  error: Error | null;
  config: ReturnType<typeof useMoneyConfig>;
}

/**
 * The ledger of `query` (cash): payouts and deals only when `withPayouts` (date-only filter, the hero).
 * A tournament query asks nothing and comes back `cashOnly`, not pending.
 */
export function useMoneyLedger(query: ReportQuery, opts: { window: MonthWindow | null; withPayouts: boolean; enabled?: boolean }): MoneyData {
  const cashOnly = !isCashMoneyQuery(query);
  const months = useQuery({ ...moneyMonthsQuery(query), enabled: !cashOnly && (opts.enabled ?? true) });
  const config = useMoneyConfig();
  const bonuses = config.bonuses.env?.value;
  const rakeback = config.rakeback.env?.value;
  const ledger = useMemo(() => {
    if (!months.data) return null;
    return buildLedger({
      rows: months.data.rows,
      accounts: months.data.accounts,
      payouts: payoutsOf(bonuses),
      rakeback,
      window: opts.window,
      withPayouts: opts.withPayouts && months.data.hero,
    });
  }, [months.data, bonuses, rakeback, opts.window, opts.withPayouts]);
  return { cashOnly, data: months.data, ledger, isPending: !cashOnly && months.isPending, error: months.error, config };
}
