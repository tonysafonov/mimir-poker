/** The highlight panel's picks: the best tournament and the best finish. Pure. */
import { grouped } from '@/lib/format';
import { FINAL_TABLE_PLACES } from './badges';
import type { TournamentRow } from '@/lib/tournaments/types';

/** The most net won in one tournament of `currency`; a better place breaks a tie. Null with no win. */
export function bestTournament(rows: readonly TournamentRow[], currency: string | null): TournamentRow | null {
  let best: TournamentRow | null = null;
  for (const r of rows) {
    if (r.currency !== currency || r.net_won === null || r.net_won <= 0) continue;
    if (!best || r.net_won > (best.net_won as number) || (r.net_won === best.net_won && (r.place ?? Infinity) < (best.place ?? Infinity))) best = r;
  }
  return best;
}

/** The highest place reached, in any currency; a bigger field breaks a tie. Null with no place known. */
export function bestFinish(rows: readonly TournamentRow[]): TournamentRow | null {
  let best: TournamentRow | null = null;
  for (const r of rows) {
    if (r.place === null || r.place < 1) continue;
    if (!best || r.place < (best.place as number) || (r.place === best.place && (r.total_players ?? 0) > (best.total_players ?? 0))) best = r;
  }
  return best;
}

/** "3 / 120", or "3" when the field size is not stated. */
export function finishText(r: TournamentRow): string {
  if (r.place === null) return '--';
  return r.total_players === null ? grouped(r.place) : `${grouped(r.place)} / ${grouped(r.total_players)}`;
}

export const finalTables = (rows: readonly TournamentRow[]): number =>
  rows.filter((r) => r.place !== null && r.place >= 1 && r.place <= FINAL_TABLE_PLACES).length;
