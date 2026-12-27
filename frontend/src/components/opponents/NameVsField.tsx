/**
 * "Next to the field" in the Names panel (docs/specs/FIELD.md §14.7): a name's own General numbers
 * (Him), the same numbers counted only where he played against you, and his type cohort's and all
 * opponents' numbers over the same scope. Each with its 95% interval (in the tooltip) and sample;
 * under the thin threshold the value is faint. No colour: where Him's interval and a field column's
 * don't overlap, that cell gets a neutral mark and "worth a look". Model:
 * lib/opponents/name-vs-field.ts.
 */
import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { generalQueryKey, getGeneral } from '@/lib/api-general';
import { grouped } from '@/lib/format';
import { opponentFieldQuery } from '@/lib/opponents/api';
import { COHORT_WORDS } from '@/lib/opponents/cohort';
import { bandWords, type FieldFigure } from '@/lib/opponents/field';
import { loadErrorWords } from '@/lib/opponents/model';
import {
  NAME_VS_SCOPE_LINE, NAME_VS_TOURNAMENT_LINE, heroFieldParams, himParams, nameVsCohort, nameVsRows, showsVsYou, worthALookHint, type NameVsRow,
} from '@/lib/opponents/name-vs-field';
import type { FieldParams, NameCard } from '@/lib/opponents/types';
import type { SessionType } from '@/lib/players/types';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const TH = 'px-1.5 py-1 text-right text-2xs font-normal text-muted-foreground';

/** One number: the value (faint when thin), its sample under it, the interval in the tooltip. */
function Figure({ fig, mark }: { fig: FieldFigure | null | undefined; mark?: string | null }) {
  if (fig === undefined) return <Skeleton className="ml-auto h-3 w-8" />;
  if (fig === null || fig.value === null) return <span className="text-subtle-foreground">--</span>;
  const faint = fig.level === 'faint' || fig.level === 'none';
  const hint = [
    fig.band ? t('95% interval {band}', { band: bandWords(fig.band) }) : null,
    fig.sample !== null ? t('{n} chances', { n: grouped(fig.sample) }) : null,
    mark ?? null,
  ].filter(Boolean).join(' · ');
  return (
    <span className="inline-flex flex-col items-end leading-tight" title={hint || undefined}>
      <span className={cn('inline-flex items-center gap-1 tabular-nums', faint ? 'text-subtle-foreground' : 'text-foreground')}>
        {mark && <Eye className="size-3 text-muted-foreground" aria-label={t('Worth a look')} />}
        {fig.text}
      </span>
      {fig.sample !== null && <span className="text-2xs text-subtle-foreground tabular-nums">{grouped(fig.sample)}</span>}
    </span>
  );
}

function Row({ row, vsYou, showCohort, cohortName, loadingHim, loadingField }: {
  row: NameVsRow;
  vsYou: boolean;
  showCohort: boolean;
  cohortName: string;
  loadingHim: boolean;
  loadingField: boolean;
}) {
  return (
    <tr className="border-b border-border-subtle last:border-b-0">
      <th scope="row" className="px-1.5 py-1 text-left text-xs font-normal text-foreground">{row.label}</th>
      <td className="px-1.5 py-1 text-right text-xs"><Figure fig={loadingHim ? undefined : row.him} /></td>
      {vsYou && <td className="px-1.5 py-1 text-right text-xs"><Figure fig={loadingHim ? undefined : row.vsYou} /></td>}
      {showCohort && (
        <td className="px-1.5 py-1 text-right text-xs">
          <Figure fig={loadingField ? undefined : row.cohort} mark={row.apart.cohort ? worthALookHint(cohortName) : null} />
        </td>
      )}
      <td className="px-1.5 py-1 text-right text-xs">
        <Figure fig={loadingField ? undefined : row.all} mark={row.apart.all ? worthALookHint(t('All opponents')) : null} />
      </td>
    </tr>
  );
}

function Failed({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {t('{what} did not load: {reason}', { what, reason: loadErrorWords(error) })}
      <Button variant="ghost" size="xs" onClick={onRetry}>{t('Try again')}</Button>
    </p>
  );
}

export default function NameVsField({ card, fieldParams, sessionType }: {
  card: NameCard;
  /** The Stats tab's request for the rail's target (its chain is cut to the scope steps here). */
  fieldParams: FieldParams;
  sessionType: SessionType;
}) {
  const params = { ...fieldParams, session_type: sessionType === 'tournament' ? sessionType : undefined };
  const himReq = himParams(params, card.id);
  // The Stats tab's general query options: a name opened as the rail's target shares this entry
  const him = useQuery({
    queryKey: generalQueryKey(himReq),
    queryFn: ({ signal }) => getGeneral(himReq, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnMount: (q) => q.state.isInvalidated,
    refetchOnWindowFocus: false,
    ...HEAVY_QUERY,
  });
  const field = useQuery({ ...opponentFieldQuery(heroFieldParams(params)), placeholderData: keepPreviousData });

  const tournament = sessionType === 'tournament';
  // In tournaments his cohort is No type (the reg rule reads cash hands), as the line above the table says
  const cohort = nameVsCohort(card.cohort, sessionType);
  const rows = nameVsRows({ him: him.data?.cells, field: field.data, cohort, isHero: card.is_hero });
  const vsYou = showsVsYou(rows, card.is_hero);
  const cohortName = COHORT_WORDS[cohort];
  // His type's column says nothing in tournaments (every seat there is No type: the same as All
  // opponents) nor on a hero account (the field is the opponents at your tables, his own type aside)
  const showCohort = !tournament && !card.is_hero;
  const updating = (him.isFetching && him.data !== undefined) || (field.isFetching && field.data !== undefined);

  let errors: ReactNode = null;
  if (him.isError || field.isError) {
    errors = (
      <div className="flex flex-col gap-1">
        {him.isError && <Failed what={t('His numbers')} error={him.error} onRetry={() => void him.refetch()} />}
        {field.isError && <Failed what={t("The field's numbers")} error={field.error} onRetry={() => void field.refetch()} />}
      </div>
    );
  }

  return (
    <section aria-labelledby={`name-vs-field-${card.id}`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 id={`name-vs-field-${card.id}`} className="text-sm font-medium">{t('Next to the field')}</h4>
        {updating && <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span>}
      </div>
      {tournament && <p className="text-xs text-muted-foreground">{NAME_VS_TOURNAMENT_LINE}</p>}
      {errors}
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={cn(TH, 'text-left')}>{t('Stat')}</th>
            <th scope="col" className={TH} title={t("{name}'s own hands over the filter's scope.", { name: card.username })}>{card.is_hero ? t('This account') : t('Him')}</th>
            {vsYou && (
              <th scope="col" className={TH} title={t('The same numbers counted only where he played against you.')}>{t('Against you')}</th>
            )}
            {showCohort && <th scope="col" className={TH} title={t('Opponents at your tables of his type, over the same scope.')}>{cohortName}</th>}
            <th scope="col" className={TH} title={t('Every opponent at your tables, over the same scope.')}>{t('All opponents')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row
              key={r.id}
              row={r}
              vsYou={vsYou}
              showCohort={showCohort}
              cohortName={cohortName}
              loadingHim={him.data === undefined && !him.isError}
              loadingField={field.data === undefined && !field.isError}
            />
          ))}
        </tbody>
      </table>
      <p className="flex items-center gap-1 text-xs text-subtle-foreground">
        <Eye className="size-3" aria-hidden />
        {card.is_hero
          ? t("Worth a look: this account's interval does not overlap the field's. Hover a number for its interval.")
          : t("Worth a look: his number's interval does not overlap the field's. Hover a number for its interval.")}
      </p>
      <p className="text-xs text-subtle-foreground">{NAME_VS_SCOPE_LINE}</p>
    </section>
  );
}
