/**
 * One spot as a row, shared by Focus and the Spots tree: name and plain words, hands with the
 * sample state, share, EV bb/100 with its interval, the optional vs fold, contribution, and the
 * optional second number, gain and action. Props only: a screen builds `SpotRowData` (lib/spots/row.ts) and passes its own
 * action, so this block reads no filter and works in any layout.
 */
import type { ComponentProps, ReactNode } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toneClass } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import {
  SPOT_ROW_CAPTIONS,
  spotRowColumns,
  spotRowTemplate,
  spotRowView,
  type SpotChangeDirection,
  type SpotChangeView,
  type SpotCompareView,
  type SpotFigure,
  type SpotFigureTone,
  type SpotRowColumns,
  type SpotRowData,
} from '@/lib/spots/row';
import { cn } from '@/lib/utils';

/** An empty figure that says why it is empty in its hint. */
const NO_FIGURE: SpotFigure = { text: '--', band: null, tone: 'subtle' };

/** The row's frame, shared with the header so the columns line up. */
const GRID = 'grid items-center gap-x-3 px-cell-x';

const CHANGE_ICONS: Record<SpotChangeDirection, typeof Minus> = {
  up: ArrowUp,
  down: ArrowDown,
  unclear: Minus,
};

function figureClass(tone: SpotFigureTone): string {
  if (tone === 'plain') return 'text-foreground';
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

function Figure({ caption, figure, note }: { caption: string; figure: SpotFigure; note?: string | null }) {
  return (
    <div className="min-w-0 text-right" title={note ?? undefined}>
      <span className="sr-only">{caption}: </span>
      <div className={cn('truncate text-cell', figureClass(figure.tone))}>{figure.text}</div>
      {figure.band !== null && <div className="truncate text-2xs text-muted-foreground">{figure.band}</div>}
    </div>
  );
}

function Change({ change }: { change: SpotChangeView }) {
  const Icon = CHANGE_ICONS[change.direction];
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-0.5', figureClass(change.tone))}
      title={change.band === null ? change.label : `${change.label}: ${change.band}`}
    >
      <Icon aria-hidden className="size-3" />
      <span className="sr-only">{change.label}: </span>
      {change.text}
    </span>
  );
}

function Compare({ compare }: { compare: SpotCompareView }) {
  return (
    <div className="min-w-0 text-right" title={compare.hint ?? undefined}>
      <span className="sr-only">{SPOT_ROW_CAPTIONS.compare.label}: </span>
      <div className="flex items-baseline justify-end gap-1">
        <span className={cn('text-cell', figureClass(compare.tone))}>{compare.text}</span>
        {compare.band !== null && <span className="truncate text-2xs text-muted-foreground">{compare.band}</span>}
      </div>
      <div className="flex items-baseline justify-end gap-1 text-label text-muted-foreground">
        <span className="truncate">{compare.source}</span>
        {compare.change !== null && <Change change={compare.change} />}
      </div>
    </div>
  );
}

export interface SpotRowProps extends Omit<ComponentProps<'div'>, 'children'> {
  row: SpotRowData;
  /** The list's columns (`spotRowColumns`); default: what this row has, for a row on its own. */
  columns?: SpotRowColumns;
  /** Before the name, e.g. a tree's indent and chevron. */
  leading?: ReactNode;
  /** In place of the name and its words, e.g. a line's letters, words and rates (LineCell). */
  nameCell?: ReactNode;
  /** What the screen offers on this spot, e.g. a button or a menu. */
  action?: ReactNode;
}

export function SpotRow({ row, columns, leading, nameCell, action, className, style, ...props }: SpotRowProps) {
  useStatAppearanceVersion(); // hand counts follow the Shorten Amounts setting
  const shown = columns ?? spotRowColumns([row], action !== undefined);
  const view = spotRowView(row);
  return (
    <div
      data-slot="spot-row"
      data-sample={view.sample}
      className={cn(GRID, 'border-b border-border-subtle py-1 hover:bg-overlay-hover', className)}
      style={{ ...style, gridTemplateColumns: spotRowTemplate(shown) }}
      {...props}
    >
      <div className="flex min-w-0 items-center gap-1">
        {leading}
        {nameCell ?? (
          <div className="min-w-0">
            <div className="truncate text-sm text-foreground" title={row.name}>{row.name}</div>
            {row.plain !== '' && (
              <div className="truncate text-xs text-muted-foreground" title={row.plain}>{row.plain}</div>
            )}
          </div>
        )}
      </div>
      <div className="min-w-0 text-right" title={`${view.hands_exact}. ${view.sample_hint}`}>
        <span className="sr-only">{SPOT_ROW_CAPTIONS.hands.label}: </span>
        <div className="truncate text-cell text-foreground">{view.hands}</div>
        <div className={cn('truncate text-2xs', view.sample === 'thin' || view.sample === 'none' ? 'text-subtle-foreground' : 'text-muted-foreground')}>
          {view.sample_label}
        </div>
      </div>
      <div className="min-w-0 truncate text-right text-cell text-muted-foreground">
        <span className="sr-only">{SPOT_ROW_CAPTIONS.share.label}: </span>
        {view.share}
      </div>
      <Figure caption={SPOT_ROW_CAPTIONS.ev.label} figure={view.ev} note={view.money_note} />
      {shown.vs_fold && (view.vs_fold
        ? <Figure caption={SPOT_ROW_CAPTIONS.vs_fold.label} figure={view.vs_fold} />
        : view.vs_fold_note ? <Figure caption={SPOT_ROW_CAPTIONS.vs_fold.label} figure={NO_FIGURE} note={view.vs_fold_note} /> : <div />)}
      <Figure caption={SPOT_ROW_CAPTIONS.contribution.label} figure={view.contribution} note={view.money_note} />
      {shown.compare && (view.compare ? <Compare compare={view.compare} /> : <div />)}
      {shown.gain && (view.gain ? <Figure caption={SPOT_ROW_CAPTIONS.gain.label} figure={view.gain} /> : <div />)}
      {shown.action && <div className="flex min-w-0 justify-end">{action}</div>}
    </div>
  );
}

function Caption({ caption, end = true }: { caption: { label: string; hint: string }; end?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        className={cn('min-w-0 truncate rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', end ? 'text-right' : 'text-left')}
      >
        {caption.label}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{caption.hint}</TooltipContent>
    </Tooltip>
  );
}

/** Captions of a list of rows. Each caption explains itself on hover and on keyboard focus. */
export function SpotRowHeader({ columns, shareHint, className, style, ...props }: Omit<ComponentProps<'div'>, 'children'> & {
  columns: SpotRowColumns;
  /** What Share is of in this list (default: all the hands in the filter). */
  shareHint?: string;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <div
        data-slot="spot-row-header"
        className={cn(GRID, 'h-row-header border-b border-border text-label text-muted-foreground', className)}
        style={{ ...style, gridTemplateColumns: spotRowTemplate(columns) }}
        {...props}
      >
        <Caption caption={SPOT_ROW_CAPTIONS.spot} end={false} />
        <Caption caption={SPOT_ROW_CAPTIONS.hands} />
        <Caption caption={shareHint ? { ...SPOT_ROW_CAPTIONS.share, hint: shareHint } : SPOT_ROW_CAPTIONS.share} />
        <Caption caption={SPOT_ROW_CAPTIONS.ev} />
        {columns.vs_fold && <Caption caption={SPOT_ROW_CAPTIONS.vs_fold} />}
        <Caption caption={SPOT_ROW_CAPTIONS.contribution} />
        {columns.compare && <Caption caption={SPOT_ROW_CAPTIONS.compare} />}
        {columns.gain && <Caption caption={SPOT_ROW_CAPTIONS.gain} />}
        {columns.action && <div />}
      </div>
    </TooltipProvider>
  );
}
