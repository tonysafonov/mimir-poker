/**
 * The Stats screen's reading aids for one General cell, pure: how big its sample is (`sampleLevel`),
 * the mark beside a number in a comparison (`compareMark`), and the lines of the cell's tooltip
 * (`cellInfo`). The numbers are the grid's own (lib/format/h2n.ts); nothing here changes a value or
 * where it sits. docs/specs/MODERN-UI.md "Stats".
 */
import type { GeneralCellMeta } from '../h2n-layout';
import {
  grouped, handCount, resolveCellDisplay, sampleOpacity, shouldShowSample,
  type H2NCellDisplay, type H2NCellInput,
} from '../format';
import type { CompareCell, CompareCellView, CompareSource } from '../modern/compare';
import { cellDefinitionLines } from './definitions';
import { t } from '@/lib/i18n';

/**
 * Hands under which a win rate is marked as a small sample. Not checked against Hand2Note: chosen
 * (Hand2Note shows no sample on bb/100): a win rate over fewer hands swings by tens of bb/100.
 */
export const WIN_RATE_THIN_HANDS = 1000;

/**
 * - `none`: no opportunities ("--"), drawn quietly;
 * - `thin`: under the Stat Appearance sample threshold (Hand2Note's small grey number), a hollow dot;
 * - `faint`: also under the dim threshold, the value in the subtle text level as well;
 * - `ok`: nothing to say.
 */
export type SampleLevel = 'none' | 'thin' | 'faint' | 'ok';

/** Level of a frequency's sample, by the Stat Appearance thresholds. `null` = a value with no sample. */
export function sampleLevel(sample: number | null | undefined): SampleLevel {
  if (sample == null) return 'ok';
  if (sample <= 0) return 'none';
  const faint = sampleOpacity(sample) < 1;
  if (faint) return 'faint';
  return shouldShowSample(sample) ? 'thin' : 'ok';
}

/** Level of a win rate: by its hand count against `WIN_RATE_THIN_HANDS`, faint under the dim threshold. */
export function winRateLevel(hands: number | null | undefined): SampleLevel {
  if (hands == null) return 'ok';
  if (hands <= 0) return 'none';
  if (sampleOpacity(hands) < 1) return 'faint';
  return hands < WIN_RATE_THIN_HANDS ? 'thin' : 'ok';
}

function shownSample(input: H2NCellInput | null | undefined): number | null {
  return input ? input.sample ?? input.opps ?? null : 0;
}

/** Compact frequency and exact sample for the overall and Vs Hero rows. */
export function frequencyWithSample(input: Omit<H2NCellInput, 'vs_user'>): string {
  const { text } = resolveCellDisplay(input);
  const value = /\d$/.test(text) ? text + '%' : text;
  if (typeof input.cases === 'number' && typeof input.opps === 'number') {
    return `${value} · ${grouped(input.cases)}/${grouped(input.opps)}`;
  }
  return input.sample == null ? value : t('{value} · sample {n}', { value, n: grouped(input.sample) });
}

/** A cell's level: hand counts have none, win rates go by hands, the rest by their sample. */
export function cellSampleLevel(meta: Pick<GeneralCellMeta, 'units'>, input: H2NCellInput | null | undefined): SampleLevel {
  if (meta.units === 'count') return 'ok';
  const sample = shownSample(input);
  return meta.units === 'bb100' ? winRateLevel(sample) : sampleLevel(sample);
}

/** The level in words, for the tooltip; null when there is nothing to say. */
export function sampleWords(level: SampleLevel, sample: number | null, units: GeneralCellMeta['units']): string | null {
  if (level === 'ok' || sample === null) return null;
  if (level === 'none') return units === 'bb100' ? t('No hands.') : t('No opportunities in these hands.');
  if (units === 'bb100') return t('Only {hands}: a win rate over so few hands swings widely.', { hands: handCount(sample, grouped) });
  return level === 'faint'
    ? t('Very small sample ({n}): a hint, not a read.', { n: grouped(sample) })
    : t('Small sample ({n}).', { n: grouped(sample) });
}

// ── Comparison beside the number ─────────────────────────────────────────────────────────

export interface CompareMark {
  text: string;
  /** Own past, moved beyond chance: drawn in the foreground; anything else is quiet. */
  clear: boolean;
}

/**
 * What sits beside a number in a comparison, on the number's own row: the own past shows an arrow
 * only where the change is larger than chance (the rest says nothing, so the matrix stays quiet);
 * a reference file's corridor (a band with no point) shows an arrow when the number lies outside
 * it; another baseline shows its number. The whole sentence is in the tooltip. `now`: the shown
 * number (0-100), null without one.
 */
export function compareMark(
  view: CompareCellView | null,
  cell: Pick<CompareCell, 'value' | 'band'> | undefined,
  source: Pick<CompareSource, 'ownPast'>,
  now: number | null,
): CompareMark | null {
  if (!view || !cell) return null;
  if (source.ownPast) return view.change?.clear ? { text: view.change.arrow, clear: true } : null;
  if (cell.value === null) {
    if (!cell.band || now === null || !Number.isFinite(now)) return null;
    if (now > cell.band[1]) return { text: '↑', clear: true };
    if (now < cell.band[0]) return { text: '↓', clear: true };
    return null;
  }
  return view.text ? { text: view.text, clear: false } : null;
}

/** The line above the matrix saying what the marks beside the numbers are. `corridor`: a reference file. */
export function inlineCompareNote(source: Pick<CompareSource, 'name' | 'ownPast'>, corridor = false): string {
  if (source.ownPast) {
    return t('Compared with {name}: an arrow beside a number means it moved more than chance (not that it got better). Hover a number for both values.', { name: source.name });
  }
  if (corridor) return t('Compared with {name}: an arrow beside a number means it lies above or below the file\'s range. Hover a number for the range.', { name: source.name });
  return t('Compared with {name}: its number is the small one beside each stat. Hover a number for the likely range.', { name: source.name });
}

/** The line when the baseline has no hands at all, so no number gets a mark. */
export function emptyBaselineNote(source: Pick<CompareSource, 'name'>): string {
  return t('{name} has no hands for this filter, so there is nothing to compare.', { name: source.name });
}

// ── Tooltip ────────────────────────────────────────────────────────────────────────────

export interface CellInfo {
  /** The stat's name as the grid says it. */
  title: string;
  /** The value with its unit and what it is out of. */
  value: string;
  /** The value alone, as the card shows it large ("69%", "3.2 bb/100", "225,676 hands"). */
  main: string;
  /** What it stands on ("4,659 of 6,717 opportunities", "sample 40", "over 5,000 hands"); null = nothing to say. */
  basis: string | null;
  /** About this number: against whom, its sample, the comparison. */
  notes: string[];
  /** What the stat counts (the definition, its column's note, where the name misleads). */
  about: string[];
}

/**
 * The tooltip of a stat cell: its name, the value with what it stands on ("54% · 1,234 of 2,285
 * opportunities"), the sample in words when small, the comparison, then the definition.
 */
export function cellInfo(
  meta: Pick<GeneralCellMeta, 'id' | 'units' | 'kind'>,
  name: string,
  input: H2NCellInput | null | undefined,
  display: Pick<H2NCellDisplay, 'text'>,
  compare: CompareCellView | null = null,
): CellInfo {
  const sample = shownSample(input);
  const level = cellSampleLevel(meta, input);
  let value: string;
  let main: string;
  let basis: string | null = null;
  if (meta.units === 'count') {
    value = handCount(typeof input?.value === 'number' ? input.value : 0, grouped);
    main = value;
  } else if (meta.units === 'bb100') {
    value = display.text === '--' ? '--' : t('{value} bb/100 over {hands}', { value: display.text, hands: handCount(sample ?? 0, grouped) });
    main = display.text === '--' ? '--' : t('{value} bb/100', { value: display.text });
    if (display.text !== '--') basis = t('over {hands}', { hands: handCount(sample ?? 0, grouped) });
  } else if (display.text === '--') {
    value = '--';
    main = '--';
  } else {
    // Aggression is a ratio, not a share: no % after it
    const ratio = meta.id.startsWith('postflop.af.');
    const pct = /\d$/.test(display.text) && !ratio ? `${display.text}%` : display.text;
    main = pct;
    if (typeof input?.cases === 'number' && typeof input.opps === 'number') {
      value = t('{value} · {cases} of {opps} opportunities', { value: pct, cases: grouped(input.cases), opps: grouped(input.opps) });
      basis = t('{cases} of {opps} opportunities', { cases: grouped(input.cases), opps: grouped(input.opps) });
    } else if (sample !== null) {
      value = t('{value} · sample {n}', { value: pct, n: grouped(sample) });
      basis = t('sample {n}', { n: grouped(sample) });
    } else {
      value = pct;
    }
  }
  const vsHero = meta.kind === 'action' && input?.vs_user
    ? [`${t('Vs Hero')} · ${frequencyWithSample(input.vs_user)}`]
    : [];
  const words = sampleWords(level, sample, meta.units);
  return {
    title: name,
    value,
    main,
    basis,
    notes: [...(words ? [words] : []), ...vsHero, ...(compare ? [compare.title] : [])],
    about: cellDefinitionLines(meta.id),
  };
}
