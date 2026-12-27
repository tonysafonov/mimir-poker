/**
 * Field tab: "Worth a look" (docs/specs/FIELD.md §11.2). Four `Panel` cards in `AUDIT_KEYS` order,
 * each a group of the target's own hands with numbers and never a verdict: a title, one plain
 * sentence, the hands, the share with its interval, bb per hand with its interval (the card
 * totals), the needed band where there is one, the rows, and Open these N hands (the backend's open
 * counts; both numbers where they differ, §11.1). Three cards come from GET /api/field/audits; the check-back
 * card from its own request (it decodes hands, §11.3) with its own skeleton and error. Context lines
 * read the response grid's All-cohort data (shared cache, §11.2). Words: lib/opponents/audits.ts.
 */
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ArrowUpRight, ChevronDown, Info, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';
import { auditsQuery, checkbackQuery, responsesForContext } from '@/lib/opponents/api-showdowns';
import {
  AUDIT_TITLES,
  auditCardByKey,
  auditCardView,
  auditsHeading,
  delayedNeedContext,
  riverCallContext,
  unstoredLine,
  type AuditCardView,
  type AuditRowView,
} from '@/lib/opponents/audits';
import type { FieldBlockContext, FieldBlockProps } from '@/lib/opponents/blocks';
import { loadErrorWords } from '@/lib/opponents/model';
import { AUDIT_KEYS, type AuditCard, type AuditKey } from '@/lib/opponents/types';
import type { Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';

/**
 * "Open these hands" with a menu for Results (§2.6). Rendered only when the steps exist and can
 * meet the filter (`ctx.canOpen`): a number whose steps can't open is not clickable.
 */
export function OpenHandsButton({ steps, ctx, label, hint }: {
  steps: Step[] | null;
  ctx: Pick<FieldBlockContext, 'openSteps' | 'canOpen'>;
  label?: string;
  /** What the opened hands are (the card's or block's tooltip). */
  hint?: string;
}) {
  if (!steps || !ctx.canOpen(steps)) return null;
  const text = label ?? t('Open these hands');
  return (
    <span className="inline-flex items-center">
      <Button variant="outline" size="xs" className="rounded-r-none" title={hint} onClick={() => ctx.openSteps(steps, 'hands')}>
        {text}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-xs" className="-ml-px rounded-l-none" aria-label={t('More ways to open')}>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => ctx.openSteps(steps, 'hands')}>{t('Open in Hands')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ctx.openSteps(steps, 'results')}>{t('Open in Results')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="shrink-0 rounded-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('How this card is counted')}
        >
          <Info className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{text}</TooltipContent>
    </Tooltip>
  );
}

function CardTitle({ title, tooltip }: { title: string; tooltip?: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{title}</h3>
      {tooltip && <InfoTip text={tooltip} />}
    </div>
  );
}

function CardSkeleton({ title }: { title: string }) {
  return (
    <Panel as="article" aria-busy aria-label={title}>
      <CardTitle title={title} />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="mt-1 h-5 w-1/2" />
      <Skeleton className="h-row w-full" />
      <Skeleton className="h-row w-full" />
    </Panel>
  );
}

function CardError({ title, error, onRetry, retrying }: { title: string; error: unknown; onRetry: () => void; retrying: boolean }) {
  return (
    <Panel as="article" aria-label={title}>
      <CardTitle title={title} />
      <p className="text-xs text-muted-foreground">{loadErrorWords(error)}</p>
      <div>
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={retrying ? 'animate-spin' : undefined} aria-hidden /> {t('Try again')}
        </Button>
      </div>
    </Panel>
  );
}

function Figure({ label, value, band, faint }: { label: string; value: string; band?: string | null; faint?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="truncate text-2xs text-muted-foreground">{label}</dt>
      {/* The band wraps under the value rather than being cut (Russian "[от +2.67 до +7.26]") */}
      <dd className={cn('flex min-w-0 flex-wrap items-baseline gap-x-1 text-cell tabular-nums', faint ? 'text-subtle-foreground' : 'text-foreground')}>
        <span className="min-w-0 truncate">{value}</span>
        {band && <span className="text-2xs whitespace-nowrap text-muted-foreground">{band}</span>}
      </dd>
    </div>
  );
}

function RowLine({ row, ctx, openHint }: { row: AuditRowView; ctx: FieldBlockContext; openHint: string | null }) {
  const canOpen = row.steps !== null && ctx.canOpen(row.steps);
  const steps = row.steps;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 border-b border-border-subtle py-1 last:border-b-0">
      <div className="min-w-0">
        <div className={cn('truncate text-cell', row.readable ? 'text-foreground' : 'text-subtle-foreground')}>{row.label}</div>
        {row.readable && (row.bb || row.needed) && (
          <div className="truncate text-2xs text-muted-foreground tabular-nums">
            {[row.bb ? `${row.bb.text}${row.bb.band ? ` ${row.bb.band}` : ''}` : null, row.needed].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
      <div className="text-right text-cell tabular-nums">
        {row.readable && row.share
          ? <span className="text-foreground">{row.share.text}</span>
          : null}
        <div className={cn('text-2xs', row.readable ? 'text-muted-foreground' : 'text-subtle-foreground')}>{row.handsText}</div>
      </div>
      <div className="flex w-control-xs justify-end">
        {canOpen && steps && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`${row.label}: ${row.openHint ?? openHint ?? t('Open these hands')}`}
            title={row.openHint ?? openHint ?? t('Open these hands')}
            onClick={() => ctx.openSteps(steps, 'hands')}
          >
            <ArrowUpRight aria-hidden />
          </Button>
        )}
      </div>
    </li>
  );
}

function CardBody({ view, ctx, context }: { view: AuditCardView; ctx: FieldBlockContext; context: string | null }) {
  const titleId = `audit-${view.key}`;
  return (
    <Panel as="article" aria-labelledby={titleId}>
      <div className="flex min-w-0 items-start gap-2">
        <h3 id={titleId} className="min-w-0 flex-1 text-sm font-medium text-foreground">{view.title}</h3>
        <InfoTip text={view.tooltip} />
      </div>
      <p className="text-xs text-muted-foreground">{view.sentence}</p>
      {view.state !== 'ok' ? (
        <p className="text-xs text-subtle-foreground">{view.stateText}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Figure label={t('Hands')} value={view.handsText} />
            {view.share && <Figure label={view.shareWord} value={view.share.text} />}
            {view.bb && <Figure label={t('Result')} value={view.bb.text} band={view.bb.band} />}
            {view.needed && <Figure label={t('Needs')} value={view.needed} />}
          </dl>
          {view.openCount && <p className="text-2xs text-muted-foreground tabular-nums">{view.openCount}</p>}
          {view.rows.length > 0 && (
            <ul className="flex flex-col" aria-label={t('Rows of {card}', { card: view.title })}>
              {view.rows.map((r) => <RowLine key={r.key} row={r} ctx={ctx} openHint={view.rowOpenHint} />)}
            </ul>
          )}
        </>
      )}
      {view.state !== 'unavailable' && context && <p className="text-2xs text-muted-foreground tabular-nums">{context}</p>}
      {view.state !== 'unavailable' && view.state !== 'none' && (
        <div className="mt-auto pt-1">
          <OpenHandsButton steps={view.steps} ctx={ctx} label={view.openLabel ?? undefined} hint={view.tooltip} />
        </div>
      )}
    </Panel>
  );
}

function CardSlot({ cardKey, card, query, ctx, context }: {
  cardKey: AuditKey;
  card: AuditCard | null;
  query: Pick<UseQueryResult<unknown>, 'isPending' | 'isError' | 'error' | 'refetch' | 'isFetching'>;
  ctx: FieldBlockContext;
  context: string | null;
}) {
  const title = AUDIT_TITLES[cardKey];
  if (query.isError && !card) {
    return <CardError title={title} error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  }
  if (!card) {
    if (query.isPending) return <CardSkeleton title={title} />;
    // answered without this card: nothing to read
    return (
      <Panel as="article" aria-label={title}>
        <CardTitle title={title} />
        <p className="text-xs text-subtle-foreground">{t('None in these hands.')}</p>
      </Panel>
    );
  }
  return <CardBody view={auditCardView(card, ctx.targetName)} ctx={ctx} context={context} />;
}

export default function AuditCards({ ctx }: FieldBlockProps) {
  const name = ctx.targetName;
  const audits = useQuery({ ...auditsQuery(ctx.params), placeholderData: keepPreviousData });
  const checkback = useQuery({ ...checkbackQuery(ctx.params), placeholderData: keepPreviousData });
  // context only: a failure or a slow answer leaves the lines out, nothing else
  const responses = useQuery(responsesForContext(ctx.params));

  const updating = (audits.isFetching && audits.data !== undefined) || (checkback.isFetching && checkback.data !== undefined);
  const unstored = audits.data ? unstoredLine(audits.data.unstored, name) : null;
  const noHands = audits.data?.hands === 0;
  // a refresh that failed over numbers already shown: keep them, say so once
  const stale = audits.isError && audits.data ? audits : checkback.isError && checkback.data ? checkback : null;

  const contextOf = (key: AuditKey): string | null => {
    if (key === 'river_checkback_top_pair') return riverCallContext(responses.data, name);
    if (key === 'folds_to_delayed') return delayedNeedContext(responses.data);
    return null;
  };

  return (
    <TooltipProvider delayDuration={300}>
      <section className="flex min-w-0 flex-col gap-2" aria-labelledby="field-audits-title">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="field-audits-title" className="text-base font-medium text-foreground">{auditsHeading(name)}</h2>
          {updating && <span role="status" className="ml-auto text-xs text-subtle-foreground">{t('Updating…')}</span>}
        </div>
        {unstored && <p className="text-xs text-subtle-foreground">{unstored}</p>}
        {stale && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {t('These numbers did not refresh: {reason}', { reason: loadErrorWords(stale.error) })}
            <Button variant="ghost" size="xs" onClick={() => void stale.refetch()} disabled={stale.isFetching}>{t('Try again')}</Button>
          </p>
        )}
        {noHands ? (
          <p className="text-sm text-muted-foreground">{t('No hands for this filter.')}</p>
        ) : (
          <div className="grid grid-cols-1 gap-block md:grid-cols-2 2xl:grid-cols-4">
            {AUDIT_KEYS.map((key) => {
              const fromCheckback = key === 'river_checkback_top_pair';
              const card = fromCheckback ? (checkback.data ?? null) : auditCardByKey(audits.data?.cards, key);
              return (
                <CardSlot
                  key={key}
                  cardKey={key}
                  card={card}
                  query={fromCheckback ? checkback : audits}
                  ctx={ctx}
                  context={contextOf(key)}
                />
              );
            })}
          </div>
        )}
      </section>
    </TooltipProvider>
  );
}
