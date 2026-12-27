import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cellTooltip, statTitle } from '@/lib/general-titles';
import { cn } from '@/lib/utils';
import { toneClass as moneyToneClass, winRateTone } from '@/lib/format';
import { cellNumber, resolveCellDisplay, wireToNumber } from '@/lib/h2n-format';
import type { H2NCellDisplay, H2NCellInput } from '@/lib/h2n-format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { GENERAL_TONE_CLASS } from '@/lib/h2n-layout';
import type { CellAlign, GeneralCellMeta, GeneralTone } from '@/lib/h2n-layout';
import { compareCellView, type CompareCell, type CompareSource } from '@/lib/modern/compare';
import { SampleDot } from '@/components/ui/sample-dot';
import { cellInfo, cellSampleLevel, compareMark } from '@/lib/statistics/cell-info';
import { gridName } from '@/lib/statistics/definitions';
import {
  referenceGapText, referenceGlow, referenceLine, shownNumber, type ReferenceGlow, type ReferenceVerdict,
} from '@/lib/statistics/reference-values';
import { INFO_CARD, INFO_CARD_ARROW, StatInfoCard } from './StatInfoCard';
import { t } from '@/lib/i18n';

/** Every cell has 4px padding, so an empty cell is an 8x8 box (spacer rows/columns). */
const CELL_BASE = 'flex items-center whitespace-nowrap p-1';

function justify(align: CellAlign | undefined): string {
  return align === 'center' ? 'justify-center' : 'justify-start';
}

function spanStyle(span: number | undefined): CSSProperties | undefined {
  return span && span > 1 ? { gridColumn: `span ${span}` } : undefined;
}

export function H2NEmptyCell({ span }: { span?: number }) {
  return <div aria-hidden className={CELL_BASE} style={spanStyle(span)} />;
}

export function H2NTextCell({
  text,
  tone,
  section,
  align,
  span,
  info,
  found,
}: {
  text: string;
  tone: GeneralTone;
  section?: boolean;
  align?: CellAlign;
  span?: number;
  /** What the row counts (the Stats screen): a hover tooltip, the name dotted-underlined. */
  info?: ReactNode;
  /** A find-a-stat match. */
  found?: boolean;
}) {
  const cell = (
    <div
      className={cn(CELL_BASE, justify(align), GENERAL_TONE_CLASS[tone], section && 'text-lg leading-6', found && FOUND, info != null && 'cursor-help')}
      style={spanStyle(span)}
    >
      {info != null ? <span className="underline decoration-border decoration-dotted underline-offset-4">{text}</span> : text}
    </div>
  );
  if (info == null) return cell;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{cell}</TooltipTrigger>
      <TooltipContent side="right" align="start" className={cn(INFO_CARD, 'text-pretty')} arrowClassName={INFO_CARD_ARROW}>{info}</TooltipContent>
    </Tooltip>
  );
}

/** A find-a-stat match: the focus overlay with a quiet ring, under the selection's fill. */
const FOUND = 'rounded-cell bg-overlay-focus ring-1 ring-primary/50 ring-inset';

interface H2NStatCellProps {
  meta: GeneralCellMeta;
  data: H2NCellInput | undefined;
  tone: GeneralTone;
  align?: CellAlign;
  span?: number;
  selected: boolean;
  onSelect: (id: string) => void;
  /** Roving tabindex: only the grid's active cell is a tab stop (0), the rest are -1. */
  tabIndex?: number;
  onFocus?: (id: string) => void;
  /**
   * The Stats screen's reading aids (docs/specs/MODERN-UI.md "Stats"): a small sample as a hollow
   * dot instead of the sample number, a win rate on few hands marked the same, and a tooltip with
   * the value, what it stands on and what the stat counts. Absent: the plain cell (the value and its sample number).
   */
  readable?: boolean;
  /** The comparison beside the number, on the same row (with `readable`). */
  compare?: { cell: CompareCell | undefined; source: CompareSource };
  /** A find-a-stat match. */
  found?: boolean;
  /**
   * Personal ranges (with `readable`): a number outside the personal range glows from the
   * top (above) or the bottom (below) edge of its own box, brighter the further out; the hover card
   * shows the verdict and the scale. Nothing moves or resizes.
   */
  reference?: ReferenceVerdict | null;
  /** Reference values' peek (Alt held): the gap ("▲7", "▼4", "✓") drawn over the number, which keeps its place. */
  peek?: boolean;
  /** "Only these" of the reference values: a cell that is not a clear deviation fades back. */
  dimmed?: boolean;
}

/**
 * A value and its small sample: the sample number for 0 < n < 15 (bottom-aligned, 4px gap), and
 * a dimmed value for n < 10, drawn in the subtle text level rather than at reduced opacity so it
 * stays readable. With `mark`, a hollow dot stands for the sample number.
 */
function ValueSample({ d, className, mark, muted }: { d: H2NCellDisplay; className?: string; mark?: boolean; muted?: boolean }) {
  const dim = d.opacity < 1 || muted;
  return (
    <span className="flex items-end gap-1">
      <span className={dim ? 'text-subtle-foreground' : className}>{d.text}</span>
      {mark === undefined
        ? d.sampleText && <span className="text-2xs text-sample">{d.sampleText}</span>
        : mark && <SampleDot />}
    </span>
  );
}

/**
 * A cell's reference glow, inside its own rounded box: a gradient from the top edge (above the
 * range) or the bottom edge (below), with a hairline on that edge for a clear deviation. `strength`
 * is the layer's opacity, so the colour stays a token.
 */
function ReferenceGlowLayer({ glow }: { glow: ReferenceGlow }) {
  const top = glow.side === 'top';
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-0.5 inset-y-0 overflow-hidden rounded-cell" style={{ opacity: glow.strength }}>
      <span className={cn('absolute inset-0 from-highlight/30 to-transparent to-75%', top ? 'bg-linear-to-b' : 'bg-linear-to-t')} />
      {glow.clear && <span className={cn('absolute inset-x-1 h-0.5 rounded-pill bg-highlight', top ? 'top-0' : 'bottom-0')} />}
    </span>
  );
}

/**
 * A stat value with the H2N sample rules (ValueSample).
 * Clicking selects the cell; the selection is the blue selection fill with a primary ring.
 */
export function H2NStatCell({ meta, data, tone, align, span, selected, onSelect, tabIndex = 0, onFocus, readable, compare, found, reference, peek, dimmed }: H2NStatCellProps) {
  useStatAppearanceVersion();
  const display = resolveCellDisplay(data, meta.units);

  // Win rate, as Hand2Note shows it: positive above -0.01, negative from -0.01 down; no value
  // keeps the cell's own tone.
  let toneClass = GENERAL_TONE_CLASS[tone];
  if (meta.units === 'bb100') {
    const tn = data ? winRateTone(wireToNumber(data.value)) : null;
    toneClass = tn ? moneyToneClass(tn) : GENERAL_TONE_CLASS.winrate;
  }

  // Readable: a small sample is a dot (and, under the dim threshold, the subtle text level); a win
  // rate over few hands is marked and drawn without its colour, which would read as a verdict
  const level = readable ? cellSampleLevel(meta, data) : 'ok';
  const mark = readable ? level === 'thin' || level === 'faint' : undefined;
  const muted = readable && meta.units === 'bb100' && level !== 'ok';
  const view = readable && compare?.cell ? compareCellView(compare.cell, compare.source) : null;
  const cmp = readable && compare ? compareMark(view, compare.cell, compare.source, data ? cellNumber(data) : null) : null;
  const info = readable ? cellInfo(meta, gridName(meta), data, display, view) : null;
  const ref = readable ? reference ?? null : null;
  const glow = ref ? referenceGlow(ref) : null;
  const peekText = peek && ref ? referenceGapText(ref, shownNumber(display.text)) ?? '✓' : null;

  const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(meta.id);
    }
  };

  // The definition is read from the tooltip (described-by while it shows), not on every arrow key
  const label = info
    ? [`${info.title}: ${info.value}`, ...info.notes, ...(ref ? [referenceLine(ref)] : [])].join('. ')
    : `${statTitle(meta)}: ${display.text}${display.sampleText ? t(', sample {sample}', { sample: display.sampleText }) : ''}`;

  const cell = (
    <div
      role="button"
      tabIndex={tabIndex}
      aria-pressed={selected}
      aria-label={label}
      title={info ? undefined : cellTooltip(meta)}
      data-cell-id={meta.id}
      onClick={() => onSelect(meta.id)}
      onFocus={onFocus ? () => onFocus(meta.id) : undefined}
      onKeyDown={handleKey}
      className={cn(
        CELL_BASE,
        justify(align),
        'relative cursor-pointer rounded-cell outline-none transition-opacity',
        dimmed && !selected && 'opacity-30 hover:opacity-100 focus-visible:opacity-100',
        'focus-visible:ring-2 focus-visible:ring-primary',
        selected ? 'bg-selection ring-1 ring-primary ring-inset' : found ? FOUND : 'hover:bg-overlay-hover',
      )}
      style={spanStyle(span)}
    >
      {glow && <ReferenceGlowLayer glow={glow} />}
      <span className={cn('relative flex items-end gap-1', peekText && 'invisible')}>
        <ValueSample d={display} className={toneClass} mark={mark} muted={muted} />
        {cmp && (
          <span aria-hidden className={cn(cmp.clear ? 'text-xs text-foreground' : 'text-2xs text-muted-foreground', view?.thin && !cmp.clear && 'text-subtle-foreground')}>
            {cmp.text}
          </span>
        )}
      </span>
      {peekText && ref && (
        <span
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center px-1 font-medium tabular-nums',
            justify(align),
            ref.place === 'inside' ? 'text-subtle-foreground' : ref.clear ? 'text-highlight' : 'text-muted-foreground',
          )}
        >
          <span className="mr-px text-2xs">{peekText.slice(0, 1)}</span>
          {peekText.slice(1)}
        </span>
      )}
    </div>
  );
  if (!info) return cell;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{cell}</TooltipTrigger>
      <TooltipContent side="bottom" className={cn(INFO_CARD, 'text-pretty')} arrowClassName={INFO_CARD_ARROW}>
        <StatInfoCard info={info} reference={ref} shown={display.text} />
      </TooltipContent>
    </Tooltip>
  );
}
