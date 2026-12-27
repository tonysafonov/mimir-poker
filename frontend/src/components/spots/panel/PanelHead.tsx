/**
 * The head of the Spots panel (docs/specs/MODERN-UI.md "Spots" › "Panel"): the path above the row,
 * muted; the row's title with its letters and outcome; one line of hands and the rate against the
 * field; one line of money (EV bb with bb/100, the field's bb/100, actual won), muted with its note
 * on a decision, left out on a line; vs fold on a preflop level. The actions (Save this spot, Use
 * in other tabs) sit at the right. Text from lib/spots/panel.ts `panelHead`. Props only.
 */
import type { ReactNode } from 'react';
import { CELL_TONE } from '@/components/spots/columns/ColumnRow';
import { LineLetters, OutcomeBadge } from '@/components/spots/LineCell';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import { FIELD_HINT } from '@/lib/spots/column-row';
import type { PanelHead as Head } from '@/lib/spots/panel';
import { cn } from '@/lib/utils';

const Dot = () => <span aria-hidden className="text-subtle-foreground">·</span>;

export default function PanelHead({ head, letterKey, loading = false, error = null, dim = false, actions }: {
  head: Head;
  /** The row's line key, drawn as letters after the title; null on a level. */
  letterKey: string | null;
  /** The numbers are on their way (a path past the map). */
  loading?: boolean;
  error?: { text: string; detail: string | null } | null;
  /** A previous answer shown while the next one loads. */
  dim?: boolean;
  actions?: ReactNode;
}) {
  const facts = head.hands !== null || head.rate !== null;
  return (
    <Panel quiet padded={false} aria-label={t('This spot')} className="flex-row flex-wrap items-start gap-x-3 gap-y-2 px-cell-x py-2">
      <div className={cn('flex min-w-0 flex-1 basis-80 flex-col gap-0.5', dim && 'opacity-60')}>
        {head.context && <p className="truncate text-xs text-muted-foreground" title={head.context}>{head.context}</p>}
        <h2 className="flex min-w-0 flex-wrap items-center gap-x-2 text-lg font-medium text-foreground">
          <span title={head.titleHint ?? undefined}>{head.title}</span>
          {letterKey && <LineLetters lineKey={letterKey} className="text-sm" />}
          {head.end && <OutcomeBadge end={head.end} />}
        </h2>
        {error ? (
          <p role="alert" className="text-sm text-muted-foreground" title={error.detail ?? undefined}>{error.text}</p>
        ) : loading && !facts ? (
          <div className="flex flex-col gap-1" aria-busy>
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
        ) : (
          <>
            {facts && (
              <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-foreground">
                {head.hands !== null && <span>{t('{hands} hands', { hands: head.hands })}</span>}
                {head.hands !== null && head.rate !== null && <Dot />}
                {head.rate !== null && (
                  <span
                    className={head.rateThin ? 'text-subtle-foreground' : 'text-muted-foreground'}
                    title={[head.rateTitle, head.rateField ? FIELD_HINT : null].filter(Boolean).join('\n') || undefined}
                  >
                    {head.rate}
                  </span>
                )}
              </p>
            )}
            {(head.money || head.vsFold || head.decision) && (
              <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
                {head.money && <span className={CELL_TONE[head.money.tone]} title={head.money.title}>{head.money.ev}</span>}
                {head.money?.field && <><Dot /><span className="text-muted-foreground" title={FIELD_HINT}>{head.money.field}</span></>}
                {head.money?.actual && <><Dot /><span className="text-muted-foreground">{head.money.actual}</span></>}
                {head.vsFold && <><Dot /><span className="text-muted-foreground">{head.vsFold}</span></>}
                {head.decision && <>{head.money && <Dot />}<span className="text-muted-foreground">{head.decision}</span></>}
              </p>
            )}
            {head.moneyNote && <p className="text-xs text-subtle-foreground">{head.moneyNote}</p>}
          </>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-1">{actions}</div>}
    </Panel>
  );
}
