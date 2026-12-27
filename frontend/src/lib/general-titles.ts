/** Player-facing labels for the General cells. The matcher and saved selections use ids. */
import { GENERAL_CELLS, type GeneralCellMeta } from './h2n-layout';
import { tc } from './i18n';

function streetName(column: GeneralCellMeta['column']): string {
  switch (column) {
    case 'Flop': return tc('stat', 'Flop');
    case 'Turn': return tc('stat', 'Turn');
    case 'River': return tc('stat', 'River');
    default: return column;
  }
}

/** Use the underlying stat for repeated cells. A row heading can imply a position test it lacks. */
export function statTitle(meta: GeneralCellMeta): string {
  if (meta.sameAs) return statTitle(GENERAL_CELLS[meta.sameAs]);
  const seat = (title: string) => meta.column === 'Total' ? title : `${meta.column} · ${title}`;
  const street = (title: string) => `${streetName(meta.column)} · ${title}`;
  switch (meta.id) {
    case 'preflop.three_bet.Total': return tc('stat', '3-Bet including squeezes');
    case 'preflop.three_bet_ip.Total': return tc('stat', 'Direct 3-Bet in position');
    case 'preflop.three_bet_oop.Total': return tc('stat', 'Direct 3-Bet out of position');
    case 'preflop.three_bet_ip.BB': return tc('stat', '3-Bet from BB against SB');
    case 'preflop.three_bet_oop.BB': return tc('stat', '3-Bet from BB against EP, MP, CO or BTN');
    case 'steal.steal.Total': return tc('stat', 'Steal attempt from BTN or SB');
    case 'steal.fold_to_3bet.Total': return tc('stat', 'Steal attempt · fold to a 3-Bet from the blinds');
    case 'postflop.cbet.Flop': return tc('stat', 'SRP · Flop c-bet');
    case 'postflop.cbet.Turn': return tc('stat', 'SRP · Turn barrel after a flop c-bet');
    case 'postflop.cbet.River': return tc('stat', 'SRP · Third barrel on the river');
    case 'postflop.fold_to_cbet.Flop': return tc('stat', 'All raised pots · Fold to a flop c-bet');
    case 'postflop.fold_to_cbet.Turn': return tc('stat', 'All raised pots · Fold to a second barrel on the turn');
    case 'postflop.fold_to_cbet.River': return tc('stat', 'All raised pots · Fold to a third barrel on the river');
    case 'postflop.vs_cbet_raised.Fold': return tc('stat', 'SRP · Fold to a flop c-bet');
    case 'postflop.vs_cbet_raised.Call': return tc('stat', 'SRP · Call a flop c-bet');
    case 'postflop.vs_cbet_raised.Raise': return tc('stat', 'SRP · Raise a flop c-bet');
    case 'postflop.vs_cbet_3bet.Fold': return tc('stat', 'Flop fold after calling a 3-Bet');
    case 'postflop.vs_cbet_3bet.Call': return tc('stat', 'Flop call after calling a 3-Bet');
    case 'postflop.vs_cbet_3bet.Raise': return tc('stat', 'Flop raise after calling a 3-Bet');
  }
  switch (`${meta.section}.${meta.stat}`) {
    case 'summary.hands': return tc('stat', 'Hands played');
    case 'summary.bb100': return tc('stat', 'Net result (bb/100)');
    case 'summary.vpip': return tc('stat', 'VPIP · voluntary calls and raises');
    case 'summary.pfr': return tc('stat', 'PFR · any preflop raise');
    case 'preflop.open_raise': return seat(tc('stat', 'First preflop raise'));
    case 'preflop.fold_to_3bet': return seat(tc('stat', 'Fold to 3-Bet after raising first'));
    case 'preflop.call_open_raise': return seat(tc('stat', 'Cold call of the first raise'));
    case 'preflop.three_bet': return seat(tc('stat', '3-Bet against the first raiser'));
    case 'preflop.four_bet': return tc('stat', '4-Bet after raising first');
    case 'preflop.four_bet_range': return tc('stat', 'Estimated 4-Bet range');
    case 'preflop.four_bet_fold': return tc('stat', 'Fold to a 5-Bet after a 4-Bet');
    case 'preflop.fold_to_4bet': return tc('stat', 'Fold to 4-Bet after a direct 3-Bet');
    case 'preflop.call_4bet': return tc('stat', 'Call a 4-Bet after any 3-Bet');
    case 'preflop.five_bet': return tc('stat', '5-Bet after a direct 3-Bet');
    case 'preflop.limp': return tc('stat', 'Limp outside the blinds');
    case 'preflop.limp_fold': return tc('stat', 'Fold after limping');
    case 'preflop.squeeze': return tc('stat', 'Squeeze after a raise and calls');
    case 'steal.steal': return seat(tc('stat', 'Steal attempt'));
    case 'steal.fold_to_3bet': return seat(tc('stat', 'Steal attempt · fold to a 3-Bet'));
    case 'steal.four_bet': return seat(tc('stat', '4-Bet after a steal attempt'));
    case 'steal.four_bet_fold': return seat(tc('stat', 'Steal attempt · fold to a 5-Bet'));
    case 'steal.vs_steal_fold': return seat(tc('stat', 'Fold against a steal attempt'));
    case 'steal.vs_steal_call': return seat(tc('stat', 'Call against a steal attempt'));
    case 'steal.vs_steal_3bet': return seat(tc('stat', '3-Bet against a steal attempt'));
    case 'postflop.missed_cbet': return tc('stat', 'SRP · Check instead of a flop c-bet');
    case 'postflop.missed_cbet_ip': return tc('stat', 'SRP · Skip the flop c-bet in position');
    case 'postflop.missed_cbet_ip_fold': return tc('stat', 'SRP · Turn fold after skipping the c-bet in position');
    case 'postflop.missed_cbet_oop': return tc('stat', 'SRP · Skip the flop c-bet out of position');
    case 'postflop.missed_cbet_oop_fold': return tc('stat', 'SRP · Flop check-fold as the raiser out of position');
    case 'postflop.vs_missed_cbet': return tc('stat', 'SRP · Bet vs. missed c-bet on the flop IP or turn OOP');
    case 'postflop.vs_missed_cbet_bet_ip': return tc('stat', 'SRP · Flop bet in position after the raiser checks');
    case 'postflop.vs_missed_cbet_check_fold_ip': return tc('stat', 'SRP · Turn fold after checking back as the caller');
    case 'postflop.vs_missed_cbet_bet_oop': return tc('stat', 'SRP · Turn bet out of position after the raiser checks back');
    case 'postflop.vs_missed_cbet_check_fold_oop': return tc('stat', 'SRP · Turn check-fold to the raiser after a checked flop');
    case 'postflop.wtsd': return tc('stat', 'WTSD · showdowns after flop action');
    case 'postflop.wsd': return tc('stat', 'W%SD · showdowns won after flop action');
    case 'postflop.wwsf': return tc('stat', 'WWSF · wins after flop action');
    case 'postflop.donk': return street(tc('stat', 'Donk Bet'));
    case 'postflop.af': return street(tc('stat', 'AF · aggression factor'));
    case 'postflop.afq': return street(tc('stat', 'AFq · aggression frequency'));
    default: return meta.name;
  }
}

/** Stats whose value is a built-in total rather than a hand-pattern stat. */
const SYSTEM_STATS = new Set(['summary.hands.Total', 'summary.bb100.Total', 'preflop.four_bet_range.Total']);

/**
 * Native tooltip of a grid cell: built-in totals (Hands, Win Rate, 4-Bet
 * Range) show their full name, other expression stats their formula, and
 * action stats nothing (clicking opens their detail).
 */
export function cellTooltip(meta: GeneralCellMeta): string | undefined {
  if (SYSTEM_STATS.has(meta.id)) return statTitle(meta);
  if (meta.kind === 'expression') return meta.formula ?? statTitle(meta);
  return undefined;
}

/** The action a stat measures; the popup remembers its last tab per (street group, action). */
export type StatAction = 'raise' | 'call' | 'fold' | 'bet' | 'check' | 'vpip';

const ACTION_BY_STAT: Record<string, StatAction> = {
  'summary.vpip': 'vpip',
  'summary.pfr': 'raise',
  'preflop.open_raise': 'raise',
  'preflop.fold_to_3bet': 'fold',
  'preflop.call_open_raise': 'call',
  'preflop.three_bet': 'raise',
  'preflop.three_bet_ip': 'raise',
  'preflop.three_bet_oop': 'raise',
  'preflop.four_bet': 'raise',
  'preflop.four_bet_fold': 'fold',
  'preflop.fold_to_4bet': 'fold',
  'preflop.call_4bet': 'call',
  'preflop.five_bet': 'raise',
  'preflop.limp': 'call',
  'preflop.limp_fold': 'fold',
  'preflop.squeeze': 'raise',
  'steal.steal': 'raise',
  'steal.fold_to_3bet': 'fold',
  'steal.four_bet': 'raise',
  'steal.four_bet_fold': 'fold',
  'steal.vs_steal_fold': 'fold',
  'steal.vs_steal_call': 'call',
  'steal.vs_steal_3bet': 'raise',
  'postflop.cbet': 'bet',
  'postflop.fold_to_cbet': 'fold',
  'postflop.donk': 'bet',
  'postflop.missed_cbet': 'check',
  'postflop.missed_cbet_ip': 'check',
  'postflop.missed_cbet_oop': 'check',
  'postflop.missed_cbet_ip_fold': 'fold',
  'postflop.missed_cbet_oop_fold': 'fold',
  'postflop.vs_missed_cbet_bet_ip': 'bet',
  'postflop.vs_missed_cbet_bet_oop': 'bet',
  'postflop.vs_missed_cbet_check_fold_ip': 'fold',
  'postflop.vs_missed_cbet_check_fold_oop': 'fold',
};

export function statAction(meta: GeneralCellMeta): StatAction | null {
  if (meta.stat === 'vs_cbet_raised' || meta.stat === 'vs_cbet_3bet') {
    return meta.column.toLowerCase() as StatAction;
  }
  return ACTION_BY_STAT[`${meta.section}.${meta.stat}`] ?? null;
}

export const statLabel = statTitle;
