/**
 * The lines of one spot (contract: ./types.ts, POST /api/reports/spot-lines) as text. Below a spot
 * the unit is the line and its size: how often the player takes it, how often the other players do
 * in the same spot, and per bet size what a bet needs against what it gets.
 *
 * Mimir Poker's own analytics: no number here has a Hand2Note reference. Tests in
 * tests/hand-groups.test.ts.
 */
import { fixed, grouped, pct } from '@/lib/format';
import type { Street } from '@/lib/reports/types';
import type { FieldFrequency, Frequency, SpotAction, SpotLine, SpotLinesResponse, SpotNode, SpotSize } from './types';
import { st, t } from '@/lib/i18n';

/**
 * Samples under which a frequency reads as thin and is compared with nothing. Not checked against
 * Hand2Note: chosen: twenty is the count a fold frequency is usually said to need before it
 * says something, and hundreds are what it needs to settle.
 */
export const LINE_MIN_SAMPLE = 20;

/** A node's first-decision frequencies as lines, for what the tree already knows. */
export function actionLine(action: SpotAction): SpotLine {
  return { ...action, sized: null, vs_me: null, steps: null, sizes: [] };
}

/**
 * The lines a node's panel shows: the request's, else the ones the tree came with. An 'other' node
 * has no lines of its own and keeps these.
 */
export function nodeLines(node: Pick<SpotNode, 'actions'>, data: SpotLinesResponse | undefined): SpotLine[] {
  return data && data.lines.length > 0 ? data.lines : node.actions.map(actionLine);
}

export interface FrequencyView {
  /** "42.1%", "--" without a value. */
  text: string;
  /** The interval: "38% to 46%"; null = none. */
  band: string | null;
  /** "12 of 34". */
  sample: string;
  thin: boolean;
}

/** "38% to 46%": "to", because a dash would read as a minus sign. */
export function percentBand(band: readonly [number, number] | null): string | null {
  return band === null ? null : t('{lo}% to {hi}%', { lo: fixed(band[0], 0), hi: fixed(band[1], 0) });
}

function isThin(f: Pick<Frequency, 'opps'>): boolean {
  return f.opps < LINE_MIN_SAMPLE;
}

function frequencyText(f: Frequency): FrequencyView {
  return {
    text: f.pct === null ? '--' : pct(f.pct, 1),
    band: percentBand(f.ci),
    sample: t('{hits} of {opps}', { hits: grouped(f.hits), opps: grouped(f.opps) }),
    thin: isThin(f),
  };
}

export function frequencyView(f: Frequency | null): FrequencyView | null {
  return f === null ? null : frequencyText(f);
}

export interface FieldView extends FrequencyView {
  /** Where the number comes from: always shown with it. */
  hint: string;
}

/** The field's sample is standardised on the player's, so `hits` over `opps` is not its percent. */
export function fieldView(f: FieldFrequency | null): FieldView | null {
  if (f === null) return null;
  return {
    ...frequencyText(f),
    sample: t('{count} samples', { count: grouped(f.opps) }),
    hint: t('Other players in the same spot and games, covering {share} of this sample. Against anyone, not a target.', { share: pct(f.coverage * 100, 0) }),
  };
}

/**
 * Where a fold share sits against what a bet needs: `above` / `below` when its interval clears the
 * band, `inside` when they touch, `thin` on too few samples, `none` when there is nothing to compare.
 */
export type FoldReading = 'above' | 'below' | 'inside' | 'thin' | 'none';

export function foldReading(fold: Frequency | null, required: readonly [number, number] | null): FoldReading {
  if (fold === null || required === null || fold.pct === null) return 'none';
  if (isThin(fold) || fold.ci === null) return 'thin';
  if (fold.ci[0] > required[1]) return 'above';
  return fold.ci[1] < required[0] ? 'below' : 'inside';
}

type Sized = NonNullable<SpotLine['sized']>;

/** The readings in words: a sign to look at, never a verdict. `bet` is his own bets, `answer` his folds to bets. */
const READING_WORDS: Record<Sized, Record<FoldReading, string>> = {
  bet: {
    above: t('Gets more folds than the bet needs'),
    below: t('Gets fewer folds than the bet needs'),
    inside: t('About what the bet needs'),
    thin: t('Too few bets to say'),
    none: '',
  },
  answer: {
    above: t('Folds more than a bluff of this size needs'),
    below: t('Folds less than a bluff of this size needs'),
    inside: t('About what a bluff of this size needs'),
    thin: t('Too few bets to say'),
    none: '',
  },
};

export interface SizeCaptions {
  count: string;
  fold: string;
  field: string;
  hint: string;
}

/** Column captions of a size table: the same columns mean different things on the two kinds of line. */
export const SIZE_CAPTIONS: Record<Sized, SizeCaptions> = {
  bet: {
    count: t('Bets'),
    fold: t('Got folds'),
    field: t('Others got'),
    hint: t('How often everyone folded to these bets, and to other players’ bets of the size in this spot.'),
  },
  answer: {
    count: t('Faced'),
    fold: t('Folded'),
    field: t('Others folded'),
    hint: t('How often the player folded to these bets, and how often other players folded to bets of the size.'),
  },
};

/** Caption and hint of the required column. */
export const REQUIRED_CAPTION = {
  label: t('Needed'),
  hint: t('Fold share at which a bet of this size breaks even with nothing behind it: chips risked over the pot once they are in. No rake and no later streets. A band, because a size bucket spans several bets.'),
} as const;

export interface SizeView {
  bucket: string;
  label: string;
  count: string;
  share: string;
  required: string | null;
  fold: FrequencyView | null;
  field: FrequencyView | null;
  reading: FoldReading;
  /** The reading in words; '' when there is nothing to say. */
  words: string;
}

export function sizeView(size: SpotSize, sized: Sized): SizeView {
  const reading = foldReading(size.fold, size.required_fold);
  return {
    bucket: size.bucket,
    label: st(size.label),
    count: grouped(size.count),
    // a size that was used never reads 0%
    share: size.share === null ? '--' : size.count > 0 && size.share < 0.5 ? `<${pct(1, 0)}` : pct(size.share, 0),
    required: percentBand(size.required_fold),
    fold: frequencyView(size.fold),
    field: frequencyView(size.field_fold),
    reading,
    words: READING_WORDS[sized][reading],
  };
}

/** First raises use big blinds, re-raises use the preceding raise-to. */
export type SizeUnit = 'prev' | 'bb' | null;

export function sizeUnit(bucket: string): SizeUnit {
  if (bucket.startsWith('pre_open_')) return 'bb';
  if (bucket.startsWith('pre_reraise_')) return 'prev';
  if (!bucket.startsWith('pre_raise_')) return null;
  return bucket.endsWith('bb') ? 'bb' : 'prev';
}

export const SIZE_UNIT_CAPTIONS: Record<Exclude<SizeUnit, null>, string> = {
  prev: t('As a multiple of the raise before'),
  bb: t('First raises in big blinds'),
};

/** Sizes split by unit, in their order; one group of unit `null` when none is a preflop raise's. */
export function sizesByUnit<T extends { bucket: string }>(sizes: readonly T[]): { unit: SizeUnit; sizes: T[] }[] {
  const out: { unit: SizeUnit; sizes: T[] }[] = [];
  for (const size of sizes) {
    const unit = sizeUnit(size.bucket);
    const group = out.find((g) => g.unit === unit);
    if (group) group.sizes.push(size);
    else out.push({ unit, sizes: [size] });
  }
  return out;
}

const STREET_NAMES: Record<Street, string> = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };

export interface LineView {
  key: string;
  label: string;
  street: string;
  own: FrequencyView;
  field: FieldView | null;
  vsMe: FrequencyView | null;
  captions: SizeCaptions | null;
  sizes: SizeView[];
}

export function lineView(line: SpotLine): LineView {
  const { sized } = line;
  return {
    key: line.key,
    label: st(line.label),
    street: STREET_NAMES[line.street],
    own: frequencyText(line),
    field: fieldView(line.field),
    vsMe: frequencyView(line.vs_me),
    captions: sized ? SIZE_CAPTIONS[sized] : null,
    sizes: sized ? line.sizes.map((s) => sizeView(s, sized)) : [],
  };
}
