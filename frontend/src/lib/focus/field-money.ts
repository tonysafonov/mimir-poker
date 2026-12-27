/**
 * Focus's money against the field (cash): the player's EV next to the norm's, for all the hands and
 * spot by spot. Gap = EV - norm, cost = share x gap, so the costs of spots that split the hands add
 * up to the whole gap. Reads the tree's `norm` (./types.ts); `gain_bb100` stays out, it is gated to
 * regulars. Pure.
 *
 * Mimir Poker's own analytics: nothing here has a Hand2Note number to match. Most gaps are within
 * noise, so a gap only speaks when its interval leaves zero. A norm is named by its source: every
 * other player is the Field, regulars are Regs.
 */
import { bb100, fixed, grouped, handCount, signed } from '@/lib/format';
import { SPOT_EARLY_HANDS, bandText, normHint, type Interval } from '@/lib/spots/row';
import type { NormSource, SpotNode, SpotNorm, SpotTreeResponse, SpotTreeRules } from './types';
import { st, t } from '@/lib/i18n';

/** Spots a table lists at most. Not checked against Hand2Note: chosen: what one read takes in. */
export const FIELD_MONEY_BEHIND_SPOTS = 5;
export const FIELD_MONEY_AHEAD_SPOTS = 3;

export type NormName = 'Field' | 'Regs';

export function normName(source: NormSource): NormName {
  return source === 'pool' ? 'Field' : 'Regs';
}

/** The norm's name inside a sentence or heading. */
const NORM_WORDS: Record<NormName, string> = { Field: t('the field'), Regs: t('regs') };

export interface MoneyGap {
  /** EV minus norm, bb/100. */
  value: number;
  /** Null when either side has no standard error. */
  ci: Interval | null;
  /** The interval leaves zero. An unknown one doesn't. */
  clear: boolean;
}

/** The two numbers are read on different hands, so their errors add as squares. */
export function moneyGap(ev: number, evSe: number | null, norm: Pick<SpotNorm, 'ev_bb100' | 'se'>, rules: Pick<SpotTreeRules, 'ci_z'>): MoneyGap {
  const value = ev - norm.ev_bb100;
  if (evSe === null || norm.se === null) return { value, ci: null, clear: false };
  const margin = rules.ci_z * Math.hypot(evSe, norm.se);
  const ci: Interval = [value - margin, value + margin];
  return { value, ci, clear: ci[0] > 0 || ci[1] < 0 };
}

const rangeLine = (name: string, value: string, ci: Interval | null) => `${st(name)} ${value}${ci ? `: ${bandText(ci, 1)}` : ''}`;

export interface FieldMoneyLine {
  name: NormName;
  you: string;
  norm: string;
  gap: MoneyGap;
  gap_text: string;
  /** Each figure's range, then what the norm is. */
  details: string[];
}

/** All the chain's hands against the norm; null without one (tournaments, a filter on cards, too little data). */
export function fieldMoneyLine(tree: Pick<SpotTreeResponse, 'session_type' | 'ev_bb100' | 'ev_se' | 'ev_ci' | 'norm' | 'rules'>): FieldMoneyLine | null {
  const { norm, ev_bb100: ev } = tree;
  if (tree.session_type !== 'cash' || norm === null || ev === null) return null;
  const name = normName(norm.source);
  const gap = moneyGap(ev, tree.ev_se, norm, tree.rules);
  const you = bb100(ev);
  const normText = bb100(norm.ev_bb100);
  const gapText = signed(gap.value, 2);
  return {
    name,
    you,
    norm: normText,
    gap,
    gap_text: gapText,
    details: [
      rangeLine(t('You'), you, tree.ev_ci),
      rangeLine(name, normText, norm.ci),
      rangeLine(t('Gap'), gapText, gap.ci),
      normHint(norm),
    ],
  };
}

export interface FieldMoneyRow {
  id: string;
  title: string;
  /** Steps that open the spot. */
  steps: NonNullable<SpotNode['steps']>;
  hands: number;
  you: string;
  norm: string;
  gap: MoneyGap;
  gap_text: string;
  /** share x gap, in bb/100 of all hands: below zero behind the norm. */
  cost: number;
  cost_text: string;
  /** The row's tooltip. */
  details: string[];
}

export interface FieldMoney {
  /** What the rows are set against: 'Field', 'Regs', or both on a tree that mixes them. */
  column: string;
  title: string;
  behind_title: string;
  ahead_title: string;
  /** Costliest first. */
  behind: FieldMoneyRow[];
  /** Biggest gain first. */
  ahead: FieldMoneyRow[];
}

/** The hand-start spots by seat and raiser, and the unopened seats: the rows that split the hands without a parent and child counting them twice. */
function isTableSpot({ keys }: Pick<SpotNode, 'keys'>): boolean {
  return keys.spot !== undefined && keys.pos !== undefined && (keys.raiser !== undefined || keys.spot === 'unopened');
}

function rowOf(node: SpotNode, norm: SpotNorm, ev: number, steps: NonNullable<SpotNode['steps']>, rules: Pick<SpotTreeRules, 'ci_z'>): FieldMoneyRow {
  const gap = moneyGap(ev, node.ev_se, norm, rules);
  const cost = node.share * gap.value;
  const gapText = signed(gap.value, 1);
  return {
    id: node.id,
    title: node.title,
    steps,
    hands: node.hands,
    you: fixed(ev, 1),
    norm: fixed(norm.ev_bb100, 1),
    gap,
    gap_text: gapText,
    cost,
    cost_text: signed(cost, 2),
    details: [
      rangeLine(t('Gap'), gapText, gap.ci),
      `${st(normName(norm.source))}: ${handCount(norm.hands, grouped)}`,
      ...(norm.source === 'regs_parent' ? [normHint(norm)] : []),
    ],
  };
}

/** The tables of a default `start` tree; null with no such spot, so the screen shows no block. */
export function fieldMoney(tree: Pick<SpotTreeResponse, 'session_type' | 'nodes' | 'rules'>): FieldMoney | null {
  if (tree.session_type !== 'cash') return null;
  const sources = new Set<NormName>();
  const rows = tree.nodes.flatMap((node) => {
    const { norm, ev_bb100: ev, steps } = node;
    if (!isTableSpot(node) || node.hands < SPOT_EARLY_HANDS || norm === null || ev === null || steps === null) return [];
    sources.add(normName(norm.source));
    return [rowOf(node, norm, ev, steps, tree.rules)];
  });
  const behind = rows.filter((r) => r.cost < 0).sort((a, b) => a.cost - b.cost).slice(0, FIELD_MONEY_BEHIND_SPOTS);
  const ahead = rows.filter((r) => r.cost > 0).sort((a, b) => b.cost - a.cost).slice(0, FIELD_MONEY_AHEAD_SPOTS);
  if (behind.length === 0 && ahead.length === 0) return null;
  const onlyRegs = sources.size === 1 && sources.has('Regs');
  const word = NORM_WORDS[onlyRegs ? 'Regs' : 'Field'];
  return {
    column: sources.size === 2 ? t('Field / Regs') : onlyRegs ? t('Regs') : t('Field'),
    title: t('Money vs {word}', { word }),
    behind_title: t('Behind {word}', { word }),
    ahead_title: t('Ahead of {word}', { word }),
    behind,
    ahead,
  };
}
