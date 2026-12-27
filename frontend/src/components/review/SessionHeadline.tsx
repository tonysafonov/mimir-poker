/**
 * Review tab: a cash session's header. Four numbers (result, all-in EV result, win rate, EV win
 * rate) and the session's facts under them (hands, hands per hour, length, tables, rake). No
 * figure credits the play; a win rate wears a money colour only when its
 * range is clear. Model: lib/review/figures.ts.
 */
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { AnswerTone } from '@/lib/results/answer';
import type { HeaderFigure, SessionHeader } from '@/lib/review/figures';
import { DURATION_HINT, HOURLY_HINT } from '@/lib/sessions/time-hints';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const TONE_CLASS: Record<AnswerTone, string> = {
  pos: 'text-money-pos',
  neg: 'text-money-neg',
  zero: 'text-money-zero',
  plain: 'text-foreground',
  subtle: 'text-muted-foreground',
};

function Figure({ figure }: { figure: HeaderFigure }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div tabIndex={0} className="flex min-w-0 flex-col rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className={cn('truncate text-xl font-semibold tabular-nums', TONE_CLASS[figure.tone])}>{figure.text}</span>
          <span className="truncate text-label text-muted-foreground">{figure.caption}</span>
          {figure.sub && <span className="truncate text-xs text-subtle-foreground tabular-nums">{figure.sub}</span>}
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{figure.hint}</TooltipContent>
    </Tooltip>
  );
}

export function FactsLine({ facts }: { facts: readonly string[] }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground tabular-nums">
      {facts.map((f, i) => (
        <span key={f} className="whitespace-nowrap">
          {i > 0 && <span aria-hidden className="mr-2 text-subtle-foreground">·</span>}
          {f}
        </span>
      ))}
      <Tooltip>
        <TooltipTrigger aria-label={t('How we estimate playing time')} className="rounded-control focus-visible:ring-2 focus-visible:ring-ring">
          <Info className="size-4" />
        </TooltipTrigger>
        <TooltipContent className="max-w-xs space-y-1">
          <p>{DURATION_HINT}</p>
          <p>{HOURLY_HINT}</p>
        </TooltipContent>
      </Tooltip>
    </p>
  );
}

export default function SessionHeadline({ header, whole = false, children }: {
  header: SessionHeader;
  /** A filter narrows what follows: the figures say they are the whole session's. */
  whole?: boolean;
  /** Notes under the figures (a filter, a small sample). */
  children?: ReactNode;
}) {
  return (
    <div className="@container flex flex-col gap-3">
      {whole && <span className="text-label text-muted-foreground uppercase">{t('Whole session')}</span>}
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 @xl:grid-cols-4">
        {header.figures.map((f) => <Figure key={f.id} figure={f} />)}
      </div>
      <FactsLine facts={header.facts} />
      {children}
    </div>
  );
}
