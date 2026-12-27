/**
 * Field tab: "What they show down" (docs/specs/FIELD.md §9.4). What bettors or callers showed on
 * the turn or the river, per size bucket, against everyone or against the target, filtered by the
 * bet's line and pot (GET /api/field/showdowns). Per size one strength bar of the groups' shares
 * of the shown hands, the shown share, and on bettors the share of bluffs a call needs. The
 * selection-bias note sits under the bars, always (§9.2). Words and numbers:
 * lib/opponents/strength.ts.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/lib/i18n';
import { showdownsQuery } from '@/lib/opponents/api-showdowns';
import { unstoredLine } from '@/lib/opponents/audits';
import type { FieldBlockProps } from '@/lib/opponents/blocks';
import { loadErrorWords } from '@/lib/opponents/model';
import {
  callNeededText,
  pctWithBand,
  POST_BUCKET_LABELS,
  selectionBiasNote,
  showdownCohortLine,
  showdownOpenHint,
  showdownSideWords,
  shownShare,
  strengthReadable,
  strengthShares,
  STRENGTH_GROUP_WORDS,
  SHOWDOWN_LINES,
  SHOWDOWN_LINE_WORDS,
  SHOWDOWN_POTS,
  SHOWDOWN_POT_WORDS,
  type ShowdownSideKey,
  type ShowdownWho,
} from '@/lib/opponents/strength';
import type { PostSizeBucket, ShowdownCell, ShowdownLine, ShowdownPot } from '@/lib/opponents/types';
import { cn } from '@/lib/utils';
import { OpenHandsButton } from './AuditCards';
import StrengthBar, { StrengthLegend } from './StrengthBar';

type ShowStreet = 'turn' | 'river';

const ROW = 'grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3';

function bucketLabel(bucket: PostSizeBucket | 'all'): string {
  return bucket === 'all' ? t('All sizes') : POST_BUCKET_LABELS[bucket];
}

/** The line under a bar: the Nothing share (readable bars only), a call's need (bettors), the shown share. */
function CellFacts({ cell, who }: { cell: ShowdownCell; who: ShowdownWho }) {
  const shown = shownShare(cell, who === 'callers' ? 'calls' : 'bets');
  const nothing = strengthReadable(cell.shown) ? strengthShares(cell.groups, cell.shown)[0] : null;
  const need = who === 'bettors' ? callNeededText(cell) : null;
  return (
    <p className="col-start-2 flex min-w-0 flex-wrap gap-x-2 text-2xs text-muted-foreground tabular-nums">
      {nothing && nothing.share !== null && (
        <span className="text-foreground">{`${STRENGTH_GROUP_WORDS.nothing} ${pctWithBand(nothing.share, nothing.ci)}`}</span>
      )}
      {need && <span>{need}</span>}
      {shown.text && <span title={shown.hint ?? undefined}>{shown.text}</span>}
    </p>
  );
}

function CellRow({ cell, who, street, total }: { cell: ShowdownCell; who: ShowdownWho; street: ShowStreet; total?: boolean }) {
  return (
    <li className={cn(ROW, 'gap-y-0.5 border-b border-border-subtle py-1.5 last:border-b-0')}>
      <span className={cn('text-cell leading-tight', total ? 'font-medium text-foreground' : 'text-foreground')}>{bucketLabel(cell.bucket)}</span>
      <StrengthBar groups={cell.groups} shown={cell.shown} cats={cell.cats} street={street} />
      <CellFacts cell={cell} who={who} />
    </li>
  );
}

function MixSkeleton() {
  return (
    <ul className="flex flex-col gap-2" aria-busy>
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className={ROW}>
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-3 w-full" />
        </li>
      ))}
    </ul>
  );
}

export default function ShowdownMix({ ctx }: FieldBlockProps) {
  const [street, setStreet] = useState<ShowStreet>('river');
  const [who, setWho] = useState<ShowdownWho>('bettors');
  const [side, setSide] = useState<ShowdownSideKey>('field');
  const [line, setLine] = useState<ShowdownLine>('all');
  const [pot, setPot] = useState<ShowdownPot>('all');

  const tournament = ctx.sessionType === 'tournament';
  // §3.3: tournaments send cohort all (the frame does it already; kept here so a block never sends a type cohort there)
  const cohort = tournament ? 'all' : ctx.cohort;
  const name = ctx.targetName;
  const q = useQuery({ ...showdownsQuery(ctx.params, { cohort, line, pot }), placeholderData: keepPreviousData });

  const sideWords = showdownSideWords(who, name);
  const cohortLine = showdownCohortLine(who, cohort, tournament);
  const data = q.data;
  const streetData = data?.streets.find((s) => s.street === street) ?? null;
  const mix = streetData ? streetData[who][side] : null;
  const cells = mix ? mix.cells.filter((c) => c.bets > 0) : [];
  const unstored = data ? unstoredLine(data.unstored, name) : null;
  const updating = q.isFetching && data !== undefined;

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup type="single" variant="outline" value={street} onValueChange={(v) => v && setStreet(v as ShowStreet)} aria-label={t('Street')}>
        <ToggleGroupItem value="turn" className="h-control px-3 text-xs">{t('Turn')}</ToggleGroupItem>
        <ToggleGroupItem value="river" className="h-control px-3 text-xs">{t('River')}</ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup type="single" variant="outline" value={who} onValueChange={(v) => v && setWho(v as ShowdownWho)} aria-label={t('Whose cards')}>
        <ToggleGroupItem value="bettors" className="h-control px-3 text-xs">{t('What bettors showed')}</ToggleGroupItem>
        <ToggleGroupItem value="callers" className="h-control px-3 text-xs">{t('What callers showed')}</ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup type="single" variant="outline" value={side} onValueChange={(v) => v && setSide(v as ShowdownSideKey)} aria-label={t('Against whom')}>
        <ToggleGroupItem value="field" className="h-control px-3 text-xs">{sideWords.field}</ToggleGroupItem>
        <ToggleGroupItem value="vs_me" className="h-control px-3 text-xs">{sideWords.vs_me}</ToggleGroupItem>
      </ToggleGroup>
      <Select value={line} onValueChange={(v) => setLine(v as ShowdownLine)}>
        <SelectTrigger size="sm" aria-label={t('Line')} className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SHOWDOWN_LINES.map((l) => <SelectItem key={l} value={l}>{SHOWDOWN_LINE_WORDS[l]}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={pot} onValueChange={(v) => setPot(v as ShowdownPot)}>
        <SelectTrigger size="sm" aria-label={t('Pot')} className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SHOWDOWN_POTS.map((p) => <SelectItem key={p} value={p}>{SHOWDOWN_POT_WORDS[p]}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );

  let body: ReactNode;
  if (q.isError && !data) {
    body = (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">{loadErrorWords(q.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={q.isFetching ? 'animate-spin' : undefined} aria-hidden /> {t('Try again')}
        </Button>
      </div>
    );
  } else if (!data || !mix) {
    body = <MixSkeleton />;
  } else if (data.hands === 0) {
    body = <p className="text-sm text-muted-foreground">{t('No hands for this filter.')}</p>;
  } else if (mix.total.bets === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        {who === 'bettors' ? t('No bets of this kind in these hands.') : t('No calls of this kind in these hands.')}
      </p>
    );
  } else {
    const steps = side === 'vs_me' ? mix.total.steps : null;
    body = (
      <>
        <StrengthLegend street={street} />
        <ul className="flex flex-col" aria-label={t('Shown hands by bet size')}>
          <CellRow cell={mix.total} who={who} street={street} total />
          {cells.map((c) => <CellRow key={c.bucket} cell={c} who={who} street={street} />)}
        </ul>
        {steps && (
          <div>
            <OpenHandsButton steps={steps} ctx={ctx} hint={showdownOpenHint(who, street, name)} />
          </div>
        )}
      </>
    );
  }

  return (
    <Panel aria-labelledby="field-showdowns-title">
      <PanelHeader
        title={<span id="field-showdowns-title">{t('What they show down')}</span>}
        meta={cohortLine}
        actions={updating ? <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span> : undefined}
      />
      {controls}
      {ctx.compare && (
        <p className="text-xs text-subtle-foreground">{`${ctx.compare.name}: ${t('not shown in this block.')}`}</p>
      )}
      {unstored && <p className="text-xs text-subtle-foreground">{unstored}</p>}
      {q.isError && data && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t('These numbers did not refresh: {reason}', { reason: loadErrorWords(q.error) })}
          <Button variant="ghost" size="xs" onClick={() => void q.refetch()} disabled={q.isFetching}>{t('Try again')}</Button>
        </p>
      )}
      {body}
      <p className="text-xs text-subtle-foreground">{selectionBiasNote(ctx.rooms)}</p>
    </Panel>
  );
}
