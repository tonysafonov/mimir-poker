import { useState, useMemo, useCallback, type ReactNode } from 'react';
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
  ReferenceDot,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
} from 'recharts';
import type { Checkpoint, GraphPoint, SessionMarker, VarianceStats } from '@/lib/api';
import { fixed, formatClockTime, formatDateTime, grouped, handCount, signedGrouped, signedMoneyGrouped, moneyGrouped, cashSymbol } from '@/lib/format';
import { graphAmount, graphEndTick, isMoney, type ChartUnit } from '@/lib/results/graph-prefs';
import { CALLOUT_POINTER, calloutBox, endLabelY, type Rect } from '@/lib/results/chart-labels';
import { chartColors, axisTick } from '@/lib/chart-theme';
import { ChartTooltipBox } from '@/components/ChartTooltipBox';
import { lastHandNumber } from './graph-hands';
import { graphVerticalAxis, graphXTicks, wonExtremes } from '@/lib/results/graph-axis';
import type { GraphMark } from '@/lib/results/graph-marks';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type LineToggle = 'ev' | 'showdown' | 'nonshowdown' | 'rakeback' | 'rake' | 'ci' | 'sessions' | 'poi';

const LINE_COLORS = chartColors;
const NO_MARKS: readonly GraphMark[] = [];

function formatXTick(value: number) {
  if (value >= 1000) return `${fixed(value / 1000, value % 1000 === 0 ? 0 : 1)}k`;
  return String(value);
}

/** X tick: the last one is Hand2Note's count format ("103k"), bold; the others as before. */
function XTick({ x, y, payload, last }: { x?: number; y?: number; payload?: { value: number }; last: number }) {
  if (x === undefined || y === undefined || !payload) return null;
  const end = payload.value === last;
  return (
    <text x={x} y={y + 12} textAnchor="middle" fontSize={11} fill={end ? chartColors.tooltipText : chartColors.axis} fontWeight={end ? 700 : 400}>
      {end ? graphEndTick(payload.value) : formatXTick(payload.value)}
    </text>
  );
}

/** The end label's text: Hand2Note's graph format, or Home's own (`plainMoney`). */
function endLabelText(value: number, unit: ChartUnit, plainMoney: boolean): string {
  return !plainMoney ? graphAmount(value, unit, true) : isMoney(unit) ? signedMoneyGrouped(value, unit.toUpperCase()) : signedGrouped(value, unit === 'bb' ? 1 : 0);
}

/** Home's end label: right of the line's end, in a margin of its own, so it never sits on a line. */
const END_GAP = 8;
const END_CHAR_W = 7.5;
const endMargin = (text: string): number => END_GAP + Math.ceil(text.length * END_CHAR_W) + 4;

interface Extreme {
  hand: number;
  value: number;
  /** The call-out sits above the point (the highest one). */
  above: boolean;
}

/**
 * The Won line's final amount at its right end (Hand2Note "$-339.3", bold): above the line's end,
 * below it or beside the call-out when a call-out (`extremes`) is in the way, left out when every
 * place is taken (`endLabelY`). Home (`plainMoney`) puts it right of the end instead, level with
 * it, in the margin `endMargin` keeps.
 */
function EndLabel({ cx, cy, value, unit, plainMoney, extremes }: { cx?: number; cy?: number; value: number; unit: ChartUnit; plainMoney: boolean; extremes: readonly Extreme[] }) {
  const plot = usePlotArea();
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();
  if (cx === undefined || cy === undefined || !plot) return null;
  const text = endLabelText(value, unit, plainMoney);
  if (plainMoney) {
    return (
      <text x={cx + END_GAP} y={cy} textAnchor="start" dominantBaseline="central" fontSize={12} fontWeight={700} fill={chartColors.main} pointerEvents="none" data-end-label>
        {text}
      </text>
    );
  }
  const avoid: Rect[] = [];
  if (xScale && yScale) {
    for (const e of extremes) {
      const ex = xScale(e.hand);
      const ey = yScale(e.value);
      if (typeof ex === 'number' && typeof ey === 'number') avoid.push(calloutBox(ex, ey, graphAmount(e.value, unit, true), e.above, plot).box);
    }
  }
  const y = endLabelY(cx, cy, text, avoid, plot);
  if (y === null) return null;
  return (
    <text x={cx - 4} y={y} textAnchor="end" fontSize={12} fontWeight={700} fill={chartColors.main} pointerEvents="none" data-end-label>
      {text}
    </text>
  );
}

interface CalloutProps {
  cx?: number;
  cy?: number;
  value: number;
  /** The box sits above the point (the highest one) or below it (the lowest). */
  above: boolean;
  unit: ChartUnit;
  /** Mimir Poker's own number format (`plainMoney`): "-$441.70", "+1,060.2". */
  plain?: boolean;
}

/**
 * Points of interest: an amount box with a pointer on the Won line's highest or lowest point
 * (`wonExtremes`), green above 0 and red otherwise, a dot on the point; the box flips to the other
 * side at the plot edge and slides sideways to stay inside it (`calloutBox`).
 */
function PoiCallout({ cx, cy, value, above, unit, plain = false }: CalloutProps) {
  const plot = usePlotArea();
  if (cx === undefined || cy === undefined || !plot) return null;
  const text = plain ? endLabelText(value, unit, true) : graphAmount(value, unit, true);
  const { box, up } = calloutBox(cx, cy, text, above, plot);
  const positive = value > 0;
  // pointer: base on the box edge facing the point, tip 2px from the point
  const baseY = up ? box.y + box.h : box.y;
  const tipY = up ? baseY + CALLOUT_POINTER : baseY - CALLOUT_POINTER;
  const colour = positive ? chartColors.poiPos : chartColors.poiNeg;
  return (
    <g pointerEvents="none" data-poi={above ? 'max' : 'min'}>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={4} fill={positive ? chartColors.poiPosBg : chartColors.poiNegBg} stroke={colour} />
      <path d={`M${cx - CALLOUT_POINTER},${baseY} L${cx + CALLOUT_POINTER},${baseY} L${cx},${tipY} Z`} fill={colour} />
      <text x={box.x + box.w / 2} y={box.y + box.h / 2} textAnchor="middle" dominantBaseline="central" fill={colour} fontSize={13} fontWeight={600}>
        {text}
      </text>
      <circle cx={cx} cy={cy} r={3.5} fill={chartColors.poiDot} stroke={colour} strokeWidth={1.5} />
    </g>
  );
}

/**
 * A checkpoint's name in the strip above the plot, starting at its line, so the graph's lines
 * never run through it.
 */
function CheckpointLabel({ viewBox, value }: { viewBox?: { x?: number; y?: number }; value: string }) {
  if (viewBox?.x === undefined || viewBox.y === undefined) return null;
  return (
    <text x={viewBox.x + 4} y={viewBox.y - 5} fontSize={10} fill={chartColors.axis} pointerEvents="none" data-checkpoint-label>
      {value}
    </text>
  );
}

export function sessionDurationHours(s: SessionMarker): number {
  if (!s.start_time || !s.end_time) return 0;
  return (new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 3600000;
}


interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ name: string; value: number | number[]; color: string; payload?: Record<string, unknown> }>;
  label?: number;
  unit: ChartUnit;
  tooltipNames: Record<string, string>;
  activeSession?: SessionMarker | null;
  plainMoney?: boolean;
}

function CustomTooltip({ active, payload, label, unit, tooltipNames, activeSession, plainMoney = false }: CustomTooltipProps) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as GraphPoint | undefined;
  const prefix = isMoney(unit) ? cashSymbol(unit.toUpperCase()) : '';
  const suffix = unit === 'bb' ? ' BB' : unit === 'chips' ? ' chips' : '';
  return (
    <ChartTooltipBox>
      <div style={{ marginBottom: 4, color: chartColors.tooltipMuted }}>
        {point?.played_at ? formatDateTime(point.played_at) : ''}
      </div>
      <div style={{ marginBottom: 6, fontWeight: 600 }}>
        {t('Hand #{number}', { number: Number(label).toLocaleString() })}
      </div>
      {payload.map((entry, i) => {
        const name = tooltipNames[entry.name] ?? entry.name;
        if (Array.isArray(entry.value)) {
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: entry.color, display: 'inline-block', flexShrink: 0 }} />
              <span>{t('{name}: {from} to {to}', { name, from: `${prefix}${fixed(entry.value[0], 1)}${suffix}`, to: `${prefix}${fixed(entry.value[1], 1)}${suffix}` })}</span>
            </div>
          );
        }
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: entry.color, display: 'inline-block', flexShrink: 0 }} />
            <span>{name}: {plainMoney && isMoney(unit) ? moneyGrouped(entry.value, unit.toUpperCase()) : `${prefix}${fixed(entry.value, 2)}${suffix}`}</span>
          </div>
        );
      })}
      {activeSession && (() => {
        const hands = activeSession.end_hand - activeSession.start_hand + 1;
        const hrs = sessionDurationHours(activeSession);
        const hph = hrs > 0 ? Math.round(hands / hrs) : 0;
        return (
          <div style={{ marginTop: 6, paddingTop: 6, borderTop: `1px solid ${chartColors.tooltipBorder}`, color: chartColors.tooltipMuted, fontSize: 11 }}>
            {t('Session: {from} – {to}', { from: formatClockTime(activeSession.start_time), to: formatClockTime(activeSession.end_time) })}
            <span style={{ marginLeft: 8 }}>({hph > 0 ? t('{hands} · {rate} hands/hr', { hands: handCount(hands), rate: hph }) : handCount(hands)})</span>
          </div>
        );
      })()}
    </ChartTooltipBox>
  );
}

/**
 * A reference win rate as a range, never one number: from hand 0 it opens into the amount that rate
 * would have won by each hand. Drawn on the bb graph only: the money and chip series mix stakes and
 * blind levels, so a bb/100 has no single amount there, and the legend says so.
 */
export interface ChartBand {
  /** Names the source; shown in the legend and the tooltip. */
  label: string;
  lo_bb100: number;
  hi_bb100: number;
}

export interface ResultsChartProps {
  points: GraphPoint[];
  sessions: SessionMarker[];
  variance: VarianceStats | null;
  /** 'chips': the money series of a tournament hand graph, drawn without a currency symbol. */
  unit: ChartUnit;
  lines: ReadonlySet<LineToggle>;
  /** Checkpoints to draw as reference lines (already filtered by the caller's visibility toggle). */
  checkpoints?: Checkpoint[];
  /** The checkpoints' legend entry. */
  checkpointLabel?: string;
  /** A reference win rate to draw as a band; absent = none. */
  band?: ChartBand | null;
  height?: number;
  /** Hands marked on the Won line (lib/results/graph-marks.ts); absent = none. */
  marks?: readonly GraphMark[];
  /** A mark's click (its key); the marks are buttons only with it. */
  onMark?: (key: string) => void;
  /** The mark drawn as picked (the hand being read). */
  activeMark?: string | null;
  /** The marks' legend entries, one per kind shown. */
  markLabels?: Partial<Record<GraphMark['kind'], string>>;
  /**
   * Numbers in Mimir Poker's own format (Home, Results): "-$100" on the axis, "-$1,267.28" at the
   * line's end and in the points of interest, thousands separators on bb too ("-3,636.8"). The
   * points of interest then never repeat the end label (a high or low on the last point is left
   * to it) and never mark the origin (a line that never went above or below 0 has no such point).
   * Off (default): Hand2Note's graph format ("$-100", "$-354.5"), as Review's graph shows it.
   */
  plainMoney?: boolean;
  /**
   * Lines whose legend entry is a switch (with `onToggleLine`): listed lines show in the legend
   * whether drawn or not, dimmed when off, and a click calls `onToggleLine`. Absent = the legend
   * only names the drawn lines (Home, Review).
   */
  lineOptions?: readonly LineToggle[];
  onToggleLine?: (line: LineToggle) => void;
}

/** One legend entry: plain text, or a switch when the chart offers the line as one. */
function LegendItem({ line, on, options, onToggle, children }: {
  line?: LineToggle;
  on?: boolean;
  options?: readonly LineToggle[];
  onToggle?: (line: LineToggle) => void;
  children: ReactNode;
}) {
  if (line && onToggle && options?.includes(line)) {
    return (
      <button
        type="button"
        aria-pressed={on}
        onClick={() => onToggle(line)}
        className={cn(
          'flex items-center gap-1.5 rounded-control px-1 outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          !on && 'opacity-50',
        )}
      >
        {children}
      </button>
    );
  }
  return <span className="flex items-center gap-1.5">{children}</span>;
}

/** A marked hand on the Won line: filled for a hand to read again, hollow for an all-in the cards decided. */
function MarkDot({ cx, cy, mark, active, onMark }: { cx?: number; cy?: number; mark: GraphMark; active: boolean; onMark?: (key: string) => void }) {
  if (cx === undefined || cy === undefined) return null;
  const read = mark.kind === 'read';
  const r = active ? 6 : 4.5;
  const dot = (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill={read ? chartColors.markRead : chartColors.tooltipBg}
      stroke={read ? chartColors.tooltipBg : chartColors.markCards}
      strokeWidth={read ? 1.5 : 2}
    />
  );
  if (!onMark) return <g aria-label={mark.label}><title>{mark.label}</title>{dot}</g>;
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={mark.label}
      aria-pressed={active}
      className="cursor-pointer outline-none"
      onClick={() => onMark(mark.key)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMark(mark.key); } }}
    >
      <title>{mark.label}</title>
      {/* A wider target than the dot */}
      <circle cx={cx} cy={cy} r={10} fill="transparent" />
      {dot}
    </g>
  );
}

/** Cumulative results chart: legend line plus the Recharts chart (Actual, All-in EV, showdown split, rake, CI, sessions). */
export default function ResultsChart({ points: data, sessions, variance, unit, lines, checkpoints = [], checkpointLabel = t('Checkpoints'), band = null, height = 400, marks = NO_MARKS, onMark, activeMark = null, markLabels, plainMoney = false, lineOptions, onToggleLine }: ResultsChartProps) {
  const [activeSession, setActiveSession] = useState<SessionMarker | null>(null);
  const hasEVData = useMemo(() => data.some(d => d.cumulative_ev_bb !== d.cumulative_bb), [data]);

  const handleChartMouseMove = useCallback((e: { activeLabel?: string | number }) => {
    if (!e.activeLabel || !lines.has('sessions')) { setActiveSession(null); return; }
    const hand = Number(e.activeLabel);
    const found = sessions.find(s => hand >= s.start_hand && hand <= s.end_hand) ?? null;
    setActiveSession(found);
  }, [sessions, lines]);

  const handleChartMouseLeave = useCallback(() => setActiveSession(null), []);

  // The backend already sends at most 1000 points, highs and lows of every line kept; this is a no-op guard.
  const chartData = useMemo(() => {
    const max = 1000;
    if (data.length <= max) return data;
    const step = (data.length - 1) / (max - 1);
    const sampled: GraphPoint[] = [];
    for (let i = 0; i < max - 1; i++) {
      sampled.push(data[Math.round(i * step)]);
    }
    sampled.push(data[data.length - 1]);
    return sampled;
  }, [data]);

  const shownBand = unit === 'bb' ? band : null;

  const chartDataEnriched = useMemo(() => {
    const addRake = lines.has('rake');
    const addCI = lines.has('ci') && variance;
    if (!addRake && !addCI && !shownBand) return chartData;
    const mean = variance ? variance.winrate_bb100 / 100 : 0;
    const sd = variance ? variance.sd_bb : 0;
    return chartData.map(d => {
      const i = d.hand_number;
      const sqrtI = Math.sqrt(i);
      return {
        ...d,
        ...(addRake ? {
          neg_rake_bb: -d.cumulative_rake_bb,
          neg_rake_usd: d.cumulative_rake_usd === null ? null : -d.cumulative_rake_usd,
        } : {}),
        ...(addCI ? {
          ci_range: [
            Math.round((mean * i - 1.96 * sd * sqrtI) * 100) / 100,
            Math.round((mean * i + 1.96 * sd * sqrtI) * 100) / 100,
          ],
        } : {}),
        ...(shownBand ? {
          compare_band: [
            Math.round(shownBand.lo_bb100 * i) / 100,
            Math.round(shownBand.hi_bb100 * i) / 100,
          ],
        } : {}),
      };
    });
  }, [chartData, lines, variance, shownBand]);

  // Checkpoint reference lines — map each checkpoint to the nearest graph data point
  const checkpointLines = useMemo(() => {
    if (checkpoints.length === 0 || data.length === 0) return [];
    const firstTime = new Date(data[0].played_at).getTime();
    const lastTime = new Date(data[data.length - 1].played_at).getTime();
    return checkpoints
      .map(cp => {
        const cpTime = new Date(cp.checkpoint_at).getTime();
        // Skip if outside the graph's date range
        if (cpTime < firstTime || cpTime > lastTime) return null;
        // Find nearest data point by timestamp
        let bestIdx = 0;
        let bestDiff = Math.abs(cpTime - new Date(data[0].played_at).getTime());
        for (let i = 1; i < data.length; i++) {
          const diff = Math.abs(cpTime - new Date(data[i].played_at).getTime());
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        return { handNumber: data[bestIdx].hand_number, name: cp.name, id: cp.id };
      })
      .filter((x): x is { handNumber: number; name: string; id: number } => x !== null);
  }, [checkpoints, data]);

  const k = (base: string) => unit === 'bb' ? `${base}_bb` : `${base}_usd`;
  const mainKey = k('cumulative') as 'cumulative_bb' | 'cumulative_usd';
  const evKey = k('cumulative_ev');
  const sdKey = k('cumulative_showdown');
  const nsdKey = k('cumulative_nonshowdown');
  const rbKey = k('cumulative_rakeback');
  const negRakeKey = unit === 'bb' ? 'neg_rake_bb' : 'neg_rake_usd';

  const tooltipNames: Record<string, string> = {
    [mainKey]: t('Won'),
    [evKey]: t('All-in EV'),
    [sdKey]: t('Won at Showdown'),
    [nsdKey]: t('Won without Showdown'),
    [rbKey]: t('Won with Rakeback and Bonuses'),
    [negRakeKey]: t('Rake'),
    ci_range: t('95% CI'),
    compare_band: band?.label ?? '',
  };

  // Y axis as Hand2Note draws it: a whole-number step, 0 inside, one step past the lines (lines that are shown)
  const yAxis = useMemo(() => {
    const keys: string[] = [mainKey];
    if (lines.has('ev') && hasEVData) keys.push(evKey);
    if (lines.has('showdown')) keys.push(sdKey);
    if (lines.has('nonshowdown')) keys.push(nsdKey);
    if (lines.has('rakeback')) keys.push(rbKey);
    if (lines.has('rake')) keys.push(negRakeKey);
    let lo = Infinity;
    let hi = -Infinity;
    for (const d of chartDataEnriched as unknown as Record<string, unknown>[]) {
      for (const key of keys) {
        const v = d[key];
        if (typeof v !== 'number') continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const ci = d.ci_range;
      if (lines.has('ci') && Array.isArray(ci)) {
        lo = Math.min(lo, ci[0]);
        hi = Math.max(hi, ci[1]);
      }
      const reference = d.compare_band;
      if (Array.isArray(reference)) {
        lo = Math.min(lo, reference[0]);
        hi = Math.max(hi, reference[1]);
      }
    }
    return Number.isFinite(lo) ? graphVerticalAxis(lo, hi) : null;
  }, [chartDataEnriched, lines, hasEVData, mainKey, evKey, sdKey, nsdKey, rbKey, negRakeKey]);

  // Points of interest: the Won line's highest and lowest point (the origin when it never crosses 0)
  const poi = useMemo(() => {
    if (!lines.has('poi') || chartData.length === 0) return null;
    return wonExtremes(chartData.map((d) => ({ hand: d.hand_number, won: d[mainKey] ?? d.cumulative_bb })));
  }, [lines, chartData, mainKey]);
  // Mimir Poker's own format: no call-out at the origin, none on the last point (the end label says it)
  const lastHand = chartData.length > 0 ? chartData[chartData.length - 1].hand_number : 0;
  const shownPoi = (p: { hand: number; value: number }) => !plainMoney || (p.hand !== 0 && p.hand !== lastHand);

  // A mark sits on the Won line at its hand: the drawn point of that hand number, else the nearest before it
  const placedMarks = useMemo(() => {
    if (marks.length === 0 || chartData.length === 0) return [];
    return marks.flatMap((m) => {
      let point: GraphPoint | null = null;
      for (const d of chartData) {
        if (d.hand_number > m.x) break;
        point = d;
      }
      return point ? [{ ...m, x: point.hand_number, y: point[mainKey] ?? point.cumulative_bb }] : [];
    });
  }, [marks, chartData, mainKey]);

  const lastX = lastHandNumber(data);
  const offered = (line: LineToggle) => !!onToggleLine && !!lineOptions?.includes(line);
  const endPoint = chartData.length > 0 ? chartData[chartData.length - 1] : null;
  const extremes: Extreme[] = poi
    ? [{ hand: poi.max.hand, value: poi.max.value, above: true }, { hand: poi.min.hand, value: poi.min.value, above: false }]
    : [];

  return (
    <>
      <div className="flex justify-center gap-4 mt-1.5 mb-1 text-xs text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.main }} />
          {t('Won')}
        </span>
        {hasEVData && (lines.has('ev') || offered('ev')) && (
          <LegendItem line="ev" on={lines.has('ev')} options={lineOptions} onToggle={onToggleLine}>
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.ev, opacity: 0.8 }} />
            {t('All-in EV')}
          </LegendItem>
        )}
        {(lines.has('showdown') || offered('showdown')) && (
          <LegendItem line="showdown" on={lines.has('showdown')} options={lineOptions} onToggle={onToggleLine}>
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.showdown }} />
            {t('Won at Showdown')}
          </LegendItem>
        )}
        {(lines.has('nonshowdown') || offered('nonshowdown')) && (
          <LegendItem line="nonshowdown" on={lines.has('nonshowdown')} options={lineOptions} onToggle={onToggleLine}>
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.nonshowdown }} />
            {t('Won without Showdown')}
          </LegendItem>
        )}
        {(lines.has('rakeback') || offered('rakeback')) && (
          <LegendItem line="rakeback" on={lines.has('rakeback')} options={lineOptions} onToggle={onToggleLine}>
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.rakeback }} />
            {t('Won with Rakeback and Bonuses')}
          </LegendItem>
        )}
        {lines.has('rake') && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.rake }} />
            {t('Rake')}
          </span>
        )}
        {lines.has('ci') && variance && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-2 rounded opacity-30" style={{ background: LINE_COLORS.ci }} />
            {t('95% CI')}
          </span>
        )}
        {lines.has('sessions') && sessions.length > 1 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 rounded" style={{ background: LINE_COLORS.session, borderTop: `1px dashed ${chartColors.axis}` }} />
            {t('Sessions')}
          </span>
        )}
        {checkpointLines.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 border-t border-dashed border-highlight" />
            {checkpointLabel}
          </span>
        )}
        {markLabels?.read && marks.some((m) => m.kind === 'read') && (
          <span className="flex items-center gap-1.5">
            <svg aria-hidden width="10" height="10"><circle cx="5" cy="5" r="4" fill={chartColors.markRead} /></svg>
            {markLabels.read}
          </span>
        )}
        {markLabels?.cards && marks.some((m) => m.kind === 'cards') && (
          <span className="flex items-center gap-1.5">
            <svg aria-hidden width="10" height="10"><circle cx="5" cy="5" r="3.5" fill="none" stroke={chartColors.markCards} strokeWidth="1.5" /></svg>
            {markLabels.cards}
          </span>
        )}
        {band && (
          <span className="flex items-center gap-1.5">
            {shownBand && <span className="inline-block w-4 h-2 rounded bg-chart-norm opacity-30" />}
            {shownBand ? band.label : t('{label}: shown on the bb graph only', { label: band.label })}
          </span>
        )}
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={chartDataEnriched} margin={{ top: unit === 'bb' || checkpointLines.length > 0 ? 18 : 4, right: plainMoney && endPoint ? endMargin(endLabelText((endPoint[mainKey] ?? endPoint.cumulative_bb), unit, true)) : 16, bottom: 4, left: 8 }} onMouseMove={handleChartMouseMove} onMouseLeave={handleChartMouseLeave}>
          <defs>
            <linearGradient id="gradientMain" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LINE_COLORS.main} stopOpacity={0.25} />
              <stop offset="100%" stopColor={LINE_COLORS.main} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={chartColors.grid} strokeDasharray="none" />
          <XAxis
            dataKey="hand_number"
            type="number"
            domain={[0, 'dataMax']}
            ticks={graphXTicks(lastHandNumber(data))}
            stroke={chartColors.axis}
            tick={(p: object) => <XTick {...(p as object)} last={lastX} />}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={yAxis ? [yAxis.min, yAxis.max] : undefined}
            ticks={yAxis?.ticks}
            stroke={chartColors.axis}
            tick={axisTick(11)}
            axisLine={false}
            tickLine={false}
            width={50}
            tickFormatter={(v: number) => !plainMoney ? (isMoney(unit) ? `${cashSymbol(unit.toUpperCase())}${v}` : String(v)) : isMoney(unit) ? moneyGrouped(v, unit.toUpperCase(), Number.isInteger(v) ? 0 : 2) : grouped(v)}
            label={unit === 'bb' ? { value: 'bb', position: 'top', offset: 8, ...axisTick(11) } : undefined}
          />
          <Tooltip
            content={<CustomTooltip unit={unit} tooltipNames={tooltipNames} activeSession={activeSession} plainMoney={plainMoney} />}
          />
          <ReferenceLine y={0} stroke={chartColors.zeroLine} strokeDasharray="4 4" />
          {lines.has('sessions') && activeSession && (
            <ReferenceArea
              x1={activeSession.start_hand}
              x2={activeSession.end_hand}
              fill={chartColors.main}
              fillOpacity={0.06}
              strokeOpacity={0}
            />
          )}
          {lines.has('sessions') && sessions.slice(1).map(s => (
            <ReferenceLine
              key={`session-${s.start_hand}`}
              x={s.start_hand}
              stroke={LINE_COLORS.session}
              strokeDasharray="4 4"
              strokeWidth={1}
              label={{
                value: formatClockTime(s.start_time),
                position: 'top',
                fill: chartColors.axis,
                fontSize: 9,
              }}
            />
          ))}
          {checkpointLines.map(cp => (
            <ReferenceLine
              key={`checkpoint-${cp.id}`}
              x={cp.handNumber}
              stroke={chartColors.checkpoint}
              strokeDasharray="4 4"
              strokeWidth={1}
              label={<CheckpointLabel value={cp.name} />}
            />
          ))}
          {shownBand && (
            <Area
              type="monotone"
              dataKey="compare_band"
              name="compare_band"
              stroke={LINE_COLORS.norm}
              strokeWidth={0.5}
              strokeOpacity={0.5}
              fill={LINE_COLORS.norm}
              fillOpacity={0.12}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          )}
          {lines.has('ci') && variance && (
            <Area
              type="monotone"
              dataKey="ci_range"
              name="ci_range"
              stroke={LINE_COLORS.ci}
              strokeWidth={0.5}
              strokeOpacity={0.3}
              fill={LINE_COLORS.ci}
              fillOpacity={0.08}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          )}
          <Area
            type="monotone"
            dataKey={mainKey}
            name={mainKey}
            fill="url(#gradientMain)"
            stroke={LINE_COLORS.main}
            strokeWidth={2}
            dot={false}
            connectNulls
            isAnimationActive={false}
            baseValue={0}
          />
          {lines.has('ev') && hasEVData && (
            <Line
              type="monotone"
              dataKey={evKey}
              name={evKey}
              stroke={LINE_COLORS.ev}
              strokeWidth={1.5}
              dot={false}
              connectNulls
              strokeDasharray="6 3"
              opacity={0.8}
              isAnimationActive={false}
            />
          )}
          {lines.has('showdown') && (
            <Line
              type="monotone"
              dataKey={sdKey}
              name={sdKey}
              stroke={LINE_COLORS.showdown}
              strokeWidth={1.5}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          {lines.has('nonshowdown') && (
            <Line
              type="monotone"
              dataKey={nsdKey}
              name={nsdKey}
              stroke={LINE_COLORS.nonshowdown}
              strokeWidth={1.5}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          {lines.has('rakeback') && (
            <Line
              type="monotone"
              dataKey={rbKey}
              name={rbKey}
              stroke={LINE_COLORS.rakeback}
              strokeWidth={1.5}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          {poi && (
            <>
              {shownPoi(poi.max) && (
                <ReferenceDot x={poi.max.hand} y={poi.max.value} r={0} ifOverflow="visible" shape={(p: { cx?: number; cy?: number }) => <PoiCallout cx={p.cx} cy={p.cy} value={poi.max.value} above unit={unit} plain={plainMoney} />} />
              )}
              {/* both stay at the origin only when every point is 0: one call-out there */}
              {(poi.min.hand !== poi.max.hand || poi.min.value !== poi.max.value) && shownPoi(poi.min) && (
                <ReferenceDot x={poi.min.hand} y={poi.min.value} r={0} ifOverflow="visible" shape={(p: { cx?: number; cy?: number }) => <PoiCallout cx={p.cx} cy={p.cy} value={poi.min.value} above={false} unit={unit} plain={plainMoney} />} />
              )}
            </>
          )}
          {endPoint && (
            <ReferenceDot x={endPoint.hand_number} y={(endPoint[mainKey] ?? endPoint.cumulative_bb)} r={0} ifOverflow="visible" shape={(p: { cx?: number; cy?: number }) => <EndLabel cx={p.cx} cy={p.cy} value={(endPoint[mainKey] ?? endPoint.cumulative_bb)} unit={unit} plainMoney={plainMoney} extremes={extremes} />} />
          )}
          {placedMarks.map((m) => (
            <ReferenceDot
              key={`mark-${m.key}`}
              x={m.x}
              y={m.y}
              r={0}
              ifOverflow="visible"
              shape={(p: { cx?: number; cy?: number }) => <MarkDot cx={p.cx} cy={p.cy} mark={m} active={m.key === activeMark} onMark={onMark} />}
            />
          ))}
          {lines.has('rake') && (
            <Line
              type="monotone"
              dataKey={negRakeKey}
              name={negRakeKey}
              stroke={LINE_COLORS.rake}
              strokeWidth={1.5}
              dot={false}
              connectNulls
              strokeDasharray="4 2"
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </>
  );
}
