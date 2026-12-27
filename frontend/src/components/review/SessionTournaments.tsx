/**
 * Review tab: a tournament session as its tournaments. Each one with its buy-in, place, prize and
 * net won in its own currency, and the net won per currency on top; never the chips of different
 * tournaments summed into one result. From the tournament Focus request over the session
 * (`POST /api/tournaments/focus`, lib/tournaments/types.ts): a tournament the session touches counts
 * whole, with every source of its result (summary or hands).
 */
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { count, grouped, moneyClass, plural } from '@/lib/format';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { currencyTitle, moneyText, tournamentRowId, tournamentRowName } from '@/lib/tournaments/focus';
import type { ReportQuery } from '@/lib/reports/types';
import type { TournamentRow } from '@/lib/tournaments/types';
import { t } from '@/lib/i18n';

const NO_VALUE = '–';

function Place({ row }: { row: TournamentRow }) {
  if (row.place === null) return <span className="text-subtle-foreground">{NO_VALUE}</span>;
  return (
    <span>
      {grouped(row.place)}
      {row.total_players !== null && <span className="text-subtle-foreground"> / {grouped(row.total_players)}</span>}
    </span>
  );
}

export default function SessionTournaments({ query, hideMoney = false }: {
  query: ReportQuery;
  /** The Home eye: buy-ins, prizes and net won stay out; places and hands stay. */
  hideMoney?: boolean;
}) {
  const { data, isPending, isError, error } = useQuery(tournamentFocusQuery(query));
  if (isPending) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <Skeleton className="h-control w-64" />
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-row" />)}
      </div>
    );
  }
  if (isError) {
    return <p role="alert" className="text-sm text-money-neg">{t('Could not load the tournaments: {message}', { message: error.message })}</p>;
  }
  if (data.scope === 'hand_winnings') {
    return <p className="text-sm text-muted-foreground">{t('Tournament results read whole tournaments: the situation filter leaves them out.')}</p>;
  }
  if (data.rows.length === 0) return <p className="text-sm text-muted-foreground">{t('No tournaments in this session match the filter.')}</p>;

  return (
    <div className="flex flex-col gap-3">
      {hideMoney ? (
        <p className="text-sm text-muted-foreground">
          {count(data.rows.length)} {plural(data.rows.length, 'tournament')} · {t('money hidden')}
        </p>
      ) : (
      <div className="flex flex-wrap items-start gap-x-10 gap-y-3">
        {data.blocks.map((b) => {
          const known = b.totals.known;
          const missing = b.totals.all.no_result;
          return (
            <div key={b.currency ?? ''} className="flex min-w-0 flex-col">
              <span className={`text-xl font-semibold tabular-nums ${known.net_won === null ? '' : moneyClass(known.net_won)}`}>
                {known.net_won === null ? NO_VALUE : moneyText(known.net_won, b.currency, true)}
              </span>
              <span className="text-label text-muted-foreground">
                {t('Net won · {currency}', { currency: currencyTitle(b.currency) })}
                {' · '}{count(known.tournaments)} {plural(known.tournaments, 'tournament')}
              </span>
              {known.cost_sample < known.tournaments && (
                <span className="text-xs text-subtle-foreground">{t('Costs known for {count} of {total}', { count: grouped(known.cost_sample), total: grouped(known.tournaments) })}</span>
              )}
              {missing > 0 && (
                <span className="text-xs text-subtle-foreground">{t('{n} without a result, not counted', { n: count(missing) })}</span>
              )}
            </div>
          );
        })}
      </div>
      )}
      <table className="w-full text-cell tabular-nums">
        <thead>
          <tr className="h-row-header border-b border-border-subtle text-left text-label text-muted-foreground">
            <th scope="col" className="font-medium">{t('Tournament')}</th>
            {!hideMoney && <th scope="col" className="text-right font-medium">{t('Buy-in')}</th>}
            <th scope="col" className="text-right font-medium">{t('Place')}</th>
            {!hideMoney && <th scope="col" className="text-right font-medium">{t('Prize')}</th>}
            {!hideMoney && <th scope="col" className="text-right font-medium">{t('Net won')}</th>}
            <th scope="col" className="text-right font-medium">{t('Hands')}</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={tournamentRowId(r)} className="h-row border-b border-border-subtle">
              <td className="max-w-0 truncate pr-2" title={tournamentRowName(r)}>{tournamentRowName(r)}</td>
              {!hideMoney && <td className="text-right">{r.entry_cost === null ? <span className="text-subtle-foreground">{NO_VALUE}</span> : moneyText(r.entry_cost, r.currency)}</td>}
              <td className="text-right"><Place row={r} /></td>
              {!hideMoney && <td className="text-right">{r.received === null ? <span className="text-subtle-foreground">{NO_VALUE}</span> : moneyText(r.received, r.currency)}</td>}
              {!hideMoney && (
                <td className="text-right">
                  {r.net_won === null
                    ? <span className="text-subtle-foreground" title={r.result === 'none' ? t('No result stated') : t('Incomplete costs')}>{NO_VALUE}</span>
                    : <span className={moneyClass(r.net_won)}>{moneyText(r.net_won, r.currency, true)}</span>}
                </td>
              )}
              <td className="text-right text-muted-foreground">{grouped(r.hands)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
