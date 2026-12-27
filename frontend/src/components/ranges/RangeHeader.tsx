/**
 * The head of the Ranges tab, built like the Spots card's (docs/specs/MODERN-UI.md "Ranges"): the
 * spot's name with its path, its hands with the sample in words, how the decision splits over all
 * of them, and the selection's totals. "Hands" opens the hands of the filter (the selection
 * included) on the Hands tab. Props only.
 */
import { t } from '@/lib/i18n';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Spade } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { grouped, handCount, pct } from '@/lib/format';
import { SESSION_LINK } from '@/lib/modern/filter';
import { verbColor, type ActionPart } from '@/lib/ranges/decisions';
import { verbName } from '@/lib/spots/decisions';
import { SPOT_SAMPLE_WORDS, spotSampleState } from '@/lib/spots/row';
import { cn } from '@/lib/utils';

export interface RangeSelectionFigure {
  caption: string;
  /** The picked hands or categories, cut short. */
  list: string;
  hands: number;
  /** How the picked hands' decisions split, as text; null = no decision read. */
  split: string | null;
}

function Figure({ caption, hint, children, below, swatch }: {
  caption: ReactNode;
  hint?: string;
  children: ReactNode;
  below?: ReactNode;
  swatch?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="flex items-center gap-1.5 truncate text-label text-muted-foreground" title={hint}>
        {swatch && <span aria-hidden className="size-2 shrink-0 rounded-cell" style={{ background: swatch }} />}
        {caption}
      </dt>
      <dd className="text-base text-foreground tabular-nums">{children}</dd>
      {below && <dd className="truncate text-2xs text-muted-foreground">{below}</dd>}
    </div>
  );
}

export default function RangeHeader({ name, plain, hands, loading, error, decision, splitting, selection, children, bare = false }: {
  name: string;
  plain: string;
  /** The spot's hands; null while loading. */
  hands: number | null;
  loading: boolean;
  error: { text: string; detail: string | null } | null;
  /** The decision over all the spot's hands; null when the grid reads none. */
  decision: { title: string; totals: ActionPart[]; rest: number } | null;
  /** The decision's counts are on their way. */
  splitting: boolean;
  selection: RangeSelectionFigure | null;
  /** A line under the figures (what the grid reads). */
  children?: ReactNode;
  /**
   * Inside a page that has its own head (the Spots page's Preflop Range and Hand Strength tabs):
   * no panel, name, hands or link, only the decision's split, the selection and the line; nothing
   * when there is none of them.
   */
  bare?: boolean;
}) {
  const state = hands === null ? null : spotSampleState(hands);
  const thin = state === 'thin' || state === 'none';

  if (bare) {
    if (error) return <p role="alert" className="px-1 text-sm text-muted-foreground" title={error.detail ?? undefined}>{error.text}</p>;
    if (!decision && !splitting && !selection && !children) return null;
    return (
      <div className="flex min-w-0 flex-col gap-2 px-1">
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          {decision && decision.totals.map((p) => (
            <Figure
              key={p.verb}
              caption={verbName(p.verb)}
              swatch={verbColor(p.verb)}
              hint={t('{decision}: how often you took it, of every hand of the spot', { decision: decision.title })}
              below={handCount(p.hands, grouped)}
            >
              <span className={thin ? 'text-subtle-foreground' : undefined}>{p.share === null ? '--' : pct(p.share, 1)}</span>
            </Figure>
          ))}
          {!decision && splitting && <Skeleton className="h-row w-48" aria-busy />}
          {selection && (
            <Figure caption={selection.caption} hint={selection.list} below={selection.split ?? selection.list}>
              <span className={cn(selection.hands < 1 && 'text-subtle-foreground')}>{handCount(selection.hands, grouped)}</span>
            </Figure>
          )}
        </dl>
        {children}
      </div>
    );
  }

  let body: ReactNode;
  if (error) {
    body = <p role="alert" className="text-sm text-muted-foreground" title={error.detail ?? undefined}>{error.text}</p>;
  } else if (loading || hands === null || state === null) {
    body = (
      <div className="flex flex-col gap-2" aria-busy>
        <Skeleton className="h-5 w-56" />
        <div className="flex gap-6">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-control-lg w-20" />)}</div>
      </div>
    );
  } else {
    const words = SPOT_SAMPLE_WORDS[state];
    body = (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-medium text-foreground" title={name}>{name}</p>
          {plain !== '' && <p className="truncate text-xs text-muted-foreground" title={plain}>{plain}</p>}
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <Figure caption={t('Hands')} hint={words.hint} below={<span className={thin ? 'text-subtle-foreground' : undefined}>{words.label}</span>}>
            {grouped(hands)}
          </Figure>
          {decision && decision.totals.map((p) => (
            <Figure
              key={p.verb}
              caption={verbName(p.verb)}
              swatch={verbColor(p.verb)}
              hint={t('{decision}: how often you took it, of every hand of the spot', { decision: decision.title })}
              below={handCount(p.hands, grouped)}
            >
              <span className={thin ? 'text-subtle-foreground' : undefined}>{p.share === null ? '--' : pct(p.share, 1)}</span>
            </Figure>
          ))}
          {!decision && splitting && <Skeleton className="h-control-lg w-48" aria-busy />}
          {selection && (
            <Figure caption={selection.caption} hint={selection.list} below={selection.split ?? selection.list}>
              <span className={cn(selection.hands < 1 && 'text-subtle-foreground')}>{handCount(selection.hands, grouped)}</span>
            </Figure>
          )}
        </dl>
        {children}
      </div>
    );
  }

  return (
    <Panel quiet padded={false} aria-label={t('This spot')} className="flex-row items-start gap-3 px-cell-x py-2">
      <div className="min-w-0 flex-1">{body}</div>
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <Link to="/explore/hands" state={SESSION_LINK} title={t('Show the hands of this filter, the selection included')}>
          <Spade aria-hidden />
          {t('Hands')}
        </Link>
      </Button>
    </Panel>
  );
}
