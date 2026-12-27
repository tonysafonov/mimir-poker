/**
 * Tournament money over a career: net won per tournament, added up, one currency at a time (a
 * curve never adds two currencies). A tournament with no result has no net won, so it leaves the
 * curve rather than reading as a loss; `skipped` says how many. Pure.
 */
import { signedUsdGrouped, usdGrouped } from '@/lib/format';
import type { TournamentRow } from '@/lib/tournaments/types';

export interface CurvePoint {
  /** 1-based place in the curve. */
  n: number;
  name: string;
  net: number;
  total: number;
}

export interface TournamentCurve {
  currency: string | null;
  points: CurvePoint[];
  skipped: number;
}

/** An amount in a tournament's currency, signed and grouped: dollars read "-$1,207.20", anything else "-1,207.20 EUR". */
export function moneyIn(value: number, currency: string | null): string {
  const s = signedUsdGrouped(value);
  return currency === 'USD' || currency === null ? s : `${s.replace('$', '')} ${currency}`;
}

/** An axis tick in a tournament's currency: "-$100", "1,200 EUR" (cents only when the tick has them). */
export function axisMoney(value: number, currency: string | null): string {
  const digits = Number.isInteger(value) ? 0 : 2;
  const s = usdGrouped(value, digits);
  return currency === 'USD' || currency === null ? s : `${s.replace('$', '')} ${currency}`;
}

/** Every currency's curve, most tournaments first. */
export function tournamentCurves(rows: readonly TournamentRow[]): TournamentCurve[] {
  const groups = new Map<string | null, TournamentRow[]>();
  for (const r of rows) groups.set(r.currency, [...(groups.get(r.currency) ?? []), r]);
  return [...groups.entries()]
    .map(([currency, list]) => {
      let total = 0;
      const points = list.flatMap((r) => {
        if (r.net_won === null) return [];
        total += r.net_won;
        return [{ n: 0, name: r.name, net: r.net_won, total }];
      }).map((p, i) => ({ ...p, n: i + 1 }));
      return { currency, points, skipped: list.length - points.length };
    })
    .sort((a, b) => b.points.length + b.skipped - (a.points.length + a.skipped));
}
