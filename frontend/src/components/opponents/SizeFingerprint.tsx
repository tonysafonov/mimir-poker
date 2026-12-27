/**
 * "What he showed by size" in the Names panel (docs/specs/FIELD.md §14.6): over the whole workspace
 * (names are short-lived, so no filter), per street and postflop size bucket, two small tables.
 * "His bets": how many he bet, how often everyone folded, and a strength bar of what he showed when
 * called. "His answers to bets": how he answered other players' bets of each size (fold / call /
 * raise, per answer, with intervals). Under `RESPONSE_MIN_BETS` a share shows only as its count;
 * the strength bar shows counts under `SHOWDOWN_MIN_SHOWN` (StrengthBar does it). Model:
 * lib/opponents/model.ts (`sizeShare`, `betRows`, `answerRows`); client: lib/opponents/api-names.ts.
 */
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { grouped } from '@/lib/format';
import { nameSizesQuery } from '@/lib/opponents/api-names';
import {
  ONLY_CALLED_SHOW, answerRows, betRows, loadErrorWords, nameUnstoredLine, sizeShare, sizeStreet, type SizeShare, type SizeStreet,
} from '@/lib/opponents/model';
import { POST_BUCKET_LABELS } from '@/lib/opponents/strength';
import type { NameAnswerCell, NameSizeCell, PostSizeBucket } from '@/lib/opponents/types';
import type { SessionType } from '@/lib/players/types';
import { cn } from '@/lib/utils';
import { t, tc } from '@/lib/i18n';
import StrengthBar, { StrengthLegend } from './StrengthBar';

const STREETS: readonly SizeStreet[] = ['flop', 'turn', 'river'];

function sizeLabel(bucket: PostSizeBucket | 'all'): string {
  return bucket === 'all' ? t('All sizes') : POST_BUCKET_LABELS[bucket];
}

function Share({ share }: { share: SizeShare }) {
  return <span className={cn('tabular-nums', share.faint && 'text-subtle-foreground')} title={share.hint ?? undefined}>{share.text}</span>;
}

const TH = 'px-1.5 py-1 text-left text-2xs font-normal text-muted-foreground';
const TD = 'px-1.5 py-1 align-middle text-xs';

function BetRow({ cell, street, total }: { cell: NameSizeCell; street: SizeStreet; total?: boolean }) {
  return (
    <tr className="border-b border-border-subtle last:border-b-0">
      <th scope="row" className={cn(TD, 'text-left font-normal', total ? 'font-medium text-foreground' : 'text-foreground')}>{sizeLabel(cell.bucket)}</th>
      <td className={cn(TD, 'text-right tabular-nums')}>{grouped(cell.bets)}</td>
      <td className={cn(TD, 'text-right')}><Share share={sizeShare(cell.all_fold, cell.bets)} /></td>
      <td className={cn(TD, 'w-2/5 min-w-24')}>
        {cell.called > 0 ? <StrengthBar groups={cell.groups} shown={cell.shown} street={street} compact /> : <span className="text-2xs text-subtle-foreground">{t('Never called')}</span>}
      </td>
    </tr>
  );
}

function AnswerRow({ cell, total }: { cell: NameAnswerCell; total?: boolean }) {
  return (
    <tr className="border-b border-border-subtle last:border-b-0">
      <th scope="row" className={cn(TD, 'text-left font-normal', total ? 'font-medium text-foreground' : 'text-foreground')}>{sizeLabel(cell.bucket)}</th>
      <td className={cn(TD, 'text-right tabular-nums')}>{grouped(cell.faced)}</td>
      <td className={cn(TD, 'text-right')}><Share share={sizeShare(cell.fold, cell.faced)} /></td>
      <td className={cn(TD, 'text-right')}><Share share={sizeShare(cell.call, cell.faced)} /></td>
      <td className={cn(TD, 'text-right')}><Share share={sizeShare(cell.raise, cell.faced)} /></td>
    </tr>
  );
}

export default function SizeFingerprint({ workspaceId, playerId, sessionType, isHero = false }: {
  workspaceId: number;
  playerId: number;
  sessionType: SessionType;
  /** A hero account: the heading says "this account", not "he". */
  isHero?: boolean;
}) {
  const [street, setStreet] = useState<SizeStreet>('flop');
  const q = useQuery({ ...nameSizesQuery({ workspace_id: workspaceId, player_id: playerId, session_type: sessionType }), placeholderData: keepPreviousData });
  const data = q.data;
  const s = sizeStreet(data, street);
  const unstored = data ? nameUnstoredLine(data.unstored) : null;

  let body: ReactNode;
  if (q.isError && !data) {
    body = (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">{loadErrorWords(q.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>{t('Try again')}</Button>
      </div>
    );
  } else if (!data) {
    body = (
      <div className="flex flex-col gap-1.5" aria-busy>
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-4 w-full" />)}
      </div>
    );
  } else if (!s || (s.total.bets === 0 && s.answers_total.faced === 0)) {
    body = <p className="text-sm text-muted-foreground">{t('No bets and no answers to bets on this street.')}</p>;
  } else {
    const bets = betRows(s.cells);
    const answers = answerRows(s.answers);
    body = (
      <>
        <section aria-label={t('His bets')} className="flex flex-col gap-1">
          <h5 className="text-label text-muted-foreground uppercase">{t('His bets')}</h5>
          {s.total.bets === 0 ? <p className="text-xs text-subtle-foreground">{t('No bets on this street.')}</p> : (
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={TH}>{t('Size')}</th>
                  <th scope="col" className={cn(TH, 'text-right')}>{tc('size table', 'Bets')}</th>
                  <th scope="col" className={cn(TH, 'text-right')} title={t('Everyone folded to his bet: it took the pot at once.')}>{t('Everyone folded')}</th>
                  <th scope="col" className={TH} title={t('What he showed when his bet was called and went to showdown.')}>{t('What he showed')}</th>
                </tr>
              </thead>
              <tbody>
                {bets.length > 1 && <BetRow cell={s.total} street={street} total />}
                {bets.map((c) => <BetRow key={c.bucket} cell={c} street={street} />)}
              </tbody>
            </table>
          )}
          {s.total.bets > 0 && <StrengthLegend street={street} />}
        </section>
        <section aria-label={t('His answers to bets')} className="flex flex-col gap-1">
          <h5 className="text-label text-muted-foreground uppercase">{t('His answers to bets')}</h5>
          {s.answers_total.faced === 0 ? <p className="text-xs text-subtle-foreground">{t('He faced no bets on this street.')}</p> : (
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={TH}>{t('Size')}</th>
                  <th scope="col" className={cn(TH, 'text-right')} title={t('Bets of this size he answered')}>{tc('size table', 'Faced')}</th>
                  <th scope="col" className={cn(TH, 'text-right')}>{t('Fold')}</th>
                  <th scope="col" className={cn(TH, 'text-right')}>{t('Call')}</th>
                  <th scope="col" className={cn(TH, 'text-right')}>{t('Raise')}</th>
                </tr>
              </thead>
              <tbody>
                {answers.length > 1 && <AnswerRow cell={s.answers_total} total />}
                {answers.map((c) => <AnswerRow key={c.bucket} cell={c} />)}
              </tbody>
            </table>
          )}
        </section>
      </>
    );
  }

  return (
    <section aria-labelledby={`name-sizes-${playerId}`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={`name-sizes-${playerId}`} className="text-sm font-medium">{isHero ? t('What this account showed by size') : t('What he showed by size')}</h4>
        {q.isFetching && data && <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span>}
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={street}
          onValueChange={(v) => { if (v) setStreet(v as SizeStreet); }}
          aria-label={t('Street')}
          className="ml-auto"
        >
          {STREETS.map((st) => (
            <ToggleGroupItem key={st} value={st} className="px-2.5 text-xs">
              {st === 'flop' ? t('Flop') : st === 'turn' ? t('Turn') : t('River')}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <p className="text-xs text-subtle-foreground">{t('Every hand of this name in the database, whatever the filter: names are short-lived.')}</p>
      {unstored && <p className="text-xs text-subtle-foreground">{unstored}</p>}
      {q.isError && data && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('These numbers did not refresh: {reason}', { reason: loadErrorWords(q.error) })}
          <Button variant="ghost" size="xs" onClick={() => void q.refetch()} disabled={q.isFetching}>{t('Try again')}</Button>
        </p>
      )}
      {body}
      <p className="text-xs text-subtle-foreground">{ONLY_CALLED_SHOW}</p>
    </section>
  );
}
