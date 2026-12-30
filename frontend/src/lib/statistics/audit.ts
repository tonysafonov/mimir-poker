import type { AuditHand, AuditSelection, CellAudit } from '../api-general';
import { cellNumber, grouped, resolveCellDisplay, trimmed } from '../format';
import { GENERAL_CELLS } from '../h2n-layout';
import { t } from '../i18n';

const reasons: Record<string, string> = {
  position: t('Different seat'),
  intervening_call: t('Call between the raise and the response'),
  no_caller: t('No call between the raise and the first decision'),
  not_three_bettor: t('Did not 3-bet'),
  no_five_bet: t('No 5-bet in the line'),
  no_bet_faced: t('Did not face a bet on this street'),
  limper_before: t('Call before the first decision'),
  blind: t('Player in the blinds'),
  no_preflop_decision: t('No preflop decision'),
  raise_unavailable: t('Could not raise'),
  raised_before: t('Raise before the first decision'),
  no_raise_faced: t('Did not face a raise'),
  not_first_raiser: t('Was not the first raiser'),
  no_three_bet: t('No 3-bet in the line'),
  no_four_bet: t('No 4-bet in the line'),
  no_limp: t('Did not limp'),
  no_flop: t('Did not reach the flop'),
  limped: t('No preflop raise'),
  single_raised: t('One preflop raise'),
  three_bet: t('3-bet pot'),
  four_bet_plus: t('4-bet pot or higher'),
  not_raiser: t('Was not the last preflop raiser'),
  not_caller: t('Was not a preflop caller'),
  bet_before: t('Faced a bet before acting on this street'),
  no_flop_action: t('No qualifying flop action'),
  no_turn_action: t('No qualifying turn action'),
  no_river_action: t('No qualifying river action'),
  no_previous_barrel: t('Missing a previous barrel'),
  no_showdown: t('No showdown'),
  no_bet_raise_call: t('No bet, raise or call'),
  no_opportunity: t('Other conditions not met'),
};

const components: Record<string, string> = {
  hands: t('Hands'),
  won_bb: t('Net winnings in bb'),
  open_raise_cases: t('Open raises'),
  open_raise_opps: t('Open raise opportunities'),
  four_bet_cases: t('4-bets'),
  four_bet_opps: t('4-bet opportunities'),
  bet_hands: t('Hands with a bet'),
  raise_hands: t('Hands with a raise'),
  call_hands: t('Hands with a call'),
  bet_or_raise_hands: t('Hands with a bet or raise'),
  any_action_hands: t('Hands with any action'),
  // The combined vs. missed c-bet expression uses a = N03, b = N01.
  a_cases: t('Turn bets OOP'),
  a_opps: t('Turn opportunities OOP'),
  b_cases: t('Flop bets IP'),
  b_opps: t('Flop opportunities IP'),
  went_to_showdown: t('Reached showdown'),
  won_at_showdown: t('Won at showdown'),
  won_hands: t('Won the hand'),
  flop_action_hands: t('Hands with flop action'),
};

export function reasonLabel(key: string) {
  return reasons[key] ?? reasons.no_opportunity;
}

export function componentLabel(key: string) {
  return components[key] ?? key;
}

export function inputValue(key: string, n: number) {
  return key === 'won_bb' ? trimmed(n, 4) : grouped(n);
}

export function selectionLabel(s: AuditSelection) {
  switch (s.group) {
    case 'all': return s.component ? componentLabel(s.component) : s.hand_id ? t('Hand ID') : t('All hands');
    case 'cases': return t('Numerator');
    case 'opps': return t('Denominator');
    case 'misses': return t('Denominator only');
    case 'included': return t('Included');
    case 'excluded': return s.reason ? reasonLabel(s.reason) : t('Excluded');
  }
}

const streets = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };
const actions = { fold: t('Fold'), check: t('Check'), bet: t('Bet'), call: t('Call'), raise: t('Raise') };

/** A hand may contribute to several inputs, even in a single street. */
export function handContribution(row: Pick<AuditHand, 'outcome' | 'reason' | 'inputs' | 'decision'>) {
  if (row.outcome === 'excluded') return reasonLabel(row.reason ?? '');
  if (row.decision) return `${streets[row.decision.street]} · ${actions[row.decision.action]}`;
  const labels = Object.entries(row.inputs)
    .filter(([key, n]) => key !== 'cases' && key !== 'opps' && key !== 'hands' && (n !== 0 || key === 'won_bb'))
    .map(([key, n]) => key === 'won_bb' ? `${inputValue(key, n)} bb` : componentLabel(key));
  if (labels.length) return labels.join(' · ');
  return null;
}

/** Reports-only actions share the matrix percentage and sample notation. */
export function auditMeta(id: string) {
  return GENERAL_CELLS[id] ?? { kind: 'action', stat: id, units: 'percent' } as const;
}

/** Substitute actual inputs into the formula, retaining the grid's result and
 * appearance settings. The intermediate figure is for reading, never used to
 * recompute the final value (double rounding changes close decisions). */
export function calculation({ cell_id, cell, inputs: v, counts }: Pick<CellAudit, 'cell_id' | 'cell' | 'inputs' | 'counts'>) {
  const meta = auditMeta(cell_id);
  const shown = resolveCellDisplay(cell, meta.units).text;
  const value = cellNumber(cell);
  const unit = meta.units === 'bb100' ? ' bb/100' : meta.units === 'percent' && meta.stat !== 'af' ? '%' : '';
  const result = Number.isFinite(value) && shown !== '--' ? shown + unit : shown;
  const n = (key: string) => inputValue(key, v[key]);
  let equation: string;
  switch (meta.stat) {
    case 'hands': equation = n('hands'); break;
    case 'bb100': equation = `${n('won_bb')} ÷ ${n('hands')} × 100`; break;
    case 'af': equation = `(${n('bet_hands')} + ${n('raise_hands')}) ÷ ${n('call_hands')}`; break;
    case 'four_bet_range':
      equation = `${n('open_raise_cases')} × ${n('four_bet_cases')} ÷ ${n('open_raise_opps')} ÷ ${n('four_bet_opps')} × 100`;
      break;
    case 'vs_missed_cbet':
      equation = `(${n('b_cases')} + ${n('a_cases')}) ÷ (${n('b_opps')} + ${n('a_opps')}) × 100`;
      break;
    default:
      equation = `${grouped(counts.cases!)} ÷ ${grouped(counts.opps!)} × 100`;
  }
  const precise = Number.isFinite(value) && meta.stat !== 'hands' ? trimmed(value, 4) + unit : null;
  return { equation, result, precise: precise !== result ? precise : null };
}
