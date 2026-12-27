/**
 * What each General cell counts, in plain words: the Stats screen's tooltips on row names and on
 * cells. Written from docs/specs/H2N-COMPATIBLE-STATS.md §4 (the cells) and §2.10 / §5 (expressions,
 * showdown) in our own words; the numbers themselves are the matcher's, nothing here changes them.
 * Stat names stay as the default grid shows them;
 * where a name says more or less than the stat counts, `caveat` says so instead of a rename.
 *
 * Also: the row label -> stat mapping read off the layout (`labelStatKeys`), and the one name the
 * Stats screen gives a cell (`gridName`). Pure, no React.
 */
import type { LayoutTable } from '../h2n-layout';
import { statTitle } from '../general-titles';
import { t } from '@/lib/i18n';

export interface StatDefinition {
  /** What a case is and what a chance is. */
  counts: string;
  /** Where the name misleads, or a neighbouring stat counts differently. */
  caveat?: string;
  /** A column whose cells count differently from the row (by column id). */
  columns?: Partial<Record<string, string>>;
}

/** `section.stat` of a cell id (`preflop.open_raise.BTN` -> `preflop.open_raise`). */
export function statKey(cellId: string): string {
  const i = cellId.lastIndexOf('.');
  return i < 0 ? cellId : cellId.slice(0, i);
}

const STEAL_THREEBET_NOTE = t('Total counts only 3-bets from the blinds; BTN and SB count a 3-bet from anyone.');
const STEAL_REPLY_NOTE = t('Fold, Call and 3-Bet use the same sample, including replies when you could only call or fold. A call or raise between the steal and your turn ends the spot.');

const DEFINITIONS: Readonly<Record<string, StatDefinition>> = {
  // Top line / right list
  'summary.hands': { counts: t('Hands in the current filter.') },
  'summary.bb100': {
    counts: t('Winnings in big blinds per 100 hands. Tournaments: chip winnings in big blinds.'),
  },
  'summary.vpip': {
    counts: t('How often you put money in before the flop by choice: a call or a raise. Opportunities: every preflop decision; a walk is not one.'),
  },
  'summary.pfr': {
    counts: t('How often you raise before the flop. Opportunities: preflop decisions where a raise was possible.'),
    caveat: t('Facing an all-in that covers you is a VPIP opportunity but not a PFR one, so PFR has fewer opportunities.'),
  },

  // PRE-FLOP table
  'preflop.open_raise': {
    counts: t('You make the first raise before the flop. Opportunities: you acted before anyone raised, with a raise possible. Columns: your position.'),
    caveat: t('Raises over limpers count too, not only raising first in.'),
  },
  'preflop.fold_to_3bet': {
    counts: t('After raising first, how often you fold when facing a 3-bet. Calls and re-raises also count as opportunities.'),
    caveat: t('Squeezes are left out (someone called your raise before the 3-bet), and so are spots where someone called the 3-bet before you.'),
  },
  'preflop.call_open_raise': {
    counts: t('You flat-call the first raise as your first money in.'),
    caveat: t('Overcalls (someone called before you) and limp-calls are left out, so at 6-max EP has no opportunities.'),
  },
  'preflop.three_bet': {
    counts: t('You re-raise when facing exactly one raise. Opportunities: facing exactly one raise with a re-raise possible.'),
    caveat: t('Total includes squeezes; the position columns count only a direct re-raise of the first raise, so they do not add up to Total.'),
  },
  'preflop.three_bet_ip': {
    counts: t('Total counts direct 3-bets in position against everyone who voluntarily entered the pot.'),
    caveat: t('EP to BTN repeat the 3-Bet row: those cells test no position despite the name. BB: a 3-bet against a raise from the small blind.'),
  },
  'preflop.three_bet_oop': {
    counts: t('Total counts direct 3-bets out of position against everyone who voluntarily entered the pot.'),
    caveat: t('SB repeats the 3-Bet SB cell. BB: a 3-bet against a raise from BTN, CO, MP or EP.'),
  },
  'preflop.four_bet': {
    counts: t('You made the first raise, faced a 3-bet and re-raised. Opportunities need a re-raise to be possible.'),
    caveat: t('Left out when anyone called between your raise and the 3-bet, or between the 3-bet and you.'),
  },
  'preflop.four_bet_range': {
    counts: t('Open Raise × 4-Bet / 100. The smaller sample limits this estimate.'),
  },
  'preflop.four_bet_fold': {
    counts: t('You made the first raise, 4-bet the 3-bet, then folded to a 5-bet.'),
  },
  'preflop.fold_to_4bet': {
    counts: t('You 3-bet the first raiser directly and folded to a 4-bet from anyone.'),
    caveat: t('Squeezes are left out. Fold to 4-Bet, Call 4-Bet and 5-Bet have different opportunities, so they need not add up to 100.'),
  },
  'preflop.call_4bet': {
    counts: t('After any 3-bet of yours, squeezes included, you call a 4-bet.'),
  },
  'preflop.five_bet': {
    counts: t('You 3-bet the first raiser directly and re-raise the 4-bet.'),
    caveat: t('A 4-bet all-in that covers you is not an opportunity.'),
  },
  'preflop.limp': {
    counts: t('Outside the blinds, you call before anyone raised: an open-limp or an over-limp.'),
    caveat: t('Small blind completes are not limps here.'),
  },
  'preflop.limp_fold': {
    counts: t('You limped and folded to the first raise. Other players may have called in between.'),
    caveat: t('Small blind completes are excluded from both limp stats.'),
  },
  'preflop.squeeze': {
    counts: t('Your first decision was a reraise after one raise and at least one call.'),
  },

  // Steal / vs. Steal
  'steal.steal': {
    counts: t('From the button or the small blind, you raise into an unopened pot. Limped pots are not opportunities.'),
  },
  'steal.fold_to_3bet': {
    counts: t('You raised from BTN or SB and folded to a 3-bet.'),
    caveat: t('The opening raise must be first in, except in the BTN column.'),
    columns: {
      Total: t('Total: only 3-bets from the blinds.'),
      BTN: t('BTN: the PRE-FLOP Fold to 3Bet BTN cell (raises over limpers and a 3-bet from anyone count).'),
      SB: t('SB: only raises into an unopened pot, a 3-bet from anyone.'),
    },
  },
  'steal.four_bet': {
    counts: t('You tried to steal the blinds and responded to a 3-bet with a 4-bet.'),
    caveat: STEAL_THREEBET_NOTE,
  },
  'steal.four_bet_fold': {
    counts: t('You tried to steal the blinds, made a 4-bet and folded to a 5-bet.'),
    caveat: STEAL_THREEBET_NOTE,
  },
  'steal.vs_steal_fold': {
    counts: t('In the blinds you fold to an opening raise. SB: a raise from the button; BB: from the button or the small blind.'),
    caveat: STEAL_REPLY_NOTE,
  },
  'steal.vs_steal_call': {
    counts: t('In the blinds you call an opening raise. SB: a raise from the button; BB: from the button or the small blind.'),
    caveat: STEAL_REPLY_NOTE,
  },
  'steal.vs_steal_3bet': {
    counts: t('In the blinds you re-raise an opening raise. SB: a raise from the button; BB: from the button or the small blind.'),
    caveat: STEAL_REPLY_NOTE,
  },

  // POSTFLOP
  'postflop.cbet': {
    counts: t('You made the only raise before the flop and bet the flop. Turn and river: you also bet every street before. Opportunities: a decision where a bet was possible.'),
    caveat: t('A delayed c-bet (check the flop, bet the turn) does not count. Multiway pots and raises over limpers count.'),
  },
  'postflop.fold_to_cbet': {
    counts: t('You called the last preflop raise and folded to that player’s bet. On later streets you called that player’s earlier barrels.'),
    caveat: t('Includes pots with a 3-bet or further raises. Any preflop call size counts. A raise before your response ends the opportunity.'),
  },
  'postflop.af': {
    counts: t('(Hands with a bet + hands with a raise) / hands with a call, on that street.'),
    caveat: t('The sample adds bet, raise and call counts. A hand can count once per category. ∞ means aggression without calls.'),
  },
  'postflop.afq': {
    counts: t('Hands with a bet or a raise, of hands where you acted on that street (folds included).'),
  },
  'postflop.donk': {
    counts: t('You called the last bet or raise on the previous street and bet before that aggressor acted.'),
    caveat: t('Checks by other players are allowed. A checked-through street leaves no aggressor.'),
  },
  'postflop.vs_cbet_raised': {
    counts: t('You called the only preflop raise and faced that player’s flop c-bet.'),
    caveat: t('Fold, call and raise share the same sample, including replies to shoves.'),
  },
  'postflop.vs_cbet_3bet': {
    counts: t('You called a 3-bet and faced the 3-bettor’s flop bet.'),
    caveat: t('Cold calls count. All three replies include decisions against shoves. A 4-bet ends this spot.'),
  },
  'postflop.missed_cbet': {
    counts: t('You made the only raise before the flop and checked the flop instead of betting.'),
    caveat: t('A bet and a check are the two outcomes of this decision.'),
  },
  'postflop.missed_cbet_ip': {
    counts: t('The missed c-bet, with you in position on the flop.'),
    caveat: t('A multiway middle seat is neither in nor out of position, but is in the total.'),
  },
  'postflop.missed_cbet_ip_fold': {
    counts: t('After checking back in position, you fold to a turn bet as your first turn action.'),
  },
  'postflop.missed_cbet_oop': {
    counts: t('The missed c-bet, with you out of position on the flop.'),
    caveat: t('A multiway middle seat is neither in nor out of position, but is in the total.'),
  },
  'postflop.missed_cbet_oop_fold': {
    counts: t('After checking out of position, you fold to a bet on the same flop.'),
  },
  'postflop.vs_missed_cbet': {
    counts: t('You called the only preflop raise and bet after the raiser checked. Out of position, the flop must check through first.'),
    caveat: t('Divide the number of bets on the flop in position and on the turn out of position by the total opportunities in both spots.'),
  },
  'postflop.vs_missed_cbet_bet_ip': {
    counts: t('You called the first raise; the raiser checks the flop and you bet in position.'),
    caveat: t('An earlier check by another player is allowed.'),
  },
  'postflop.vs_missed_cbet_check_fold_ip': {
    counts: t('You checked behind on the flop and folded to the preflop raiser’s turn bet.'),
  },
  'postflop.vs_missed_cbet_bet_oop': {
    counts: t('You called the first raise, checked the flop, the raiser checked behind, and you bet the turn.'),
  },
  'postflop.vs_missed_cbet_check_fold_oop': {
    counts: t('You checked before the preflop raiser on the flop and turn, then folded to that player’s turn bet.'),
    caveat: t('The flop must check through. A third player can also check.'),
  },
  'postflop.wtsd': {
    counts: t('How often you reached showdown in hands where you acted on the flop.'),
    caveat: t('Checks and folds count as actions. A board dealt without a flop decision is excluded.'),
  },
  'postflop.wsd': {
    counts: t('How often you won at showdown after acting on the flop. A split pot counts as a win.'),
    caveat: t('The sample counts only showdowns in hands where you acted on the flop.'),
  },
  'postflop.wwsf': {
    counts: t('How often you won after acting on the flop, with or without showdown. A split pot counts as a win.'),
  },
};

/** The definition of a row (`section.stat`) or of a cell's row; null for an unknown key. */
export function statDefinition(key: string): StatDefinition | null {
  return DEFINITIONS[key] ?? DEFINITIONS[statKey(key)] ?? null;
}

/** Every `section.stat` with a definition (tests check each layout row has one). */
export const DEFINED_STATS: readonly string[] = Object.freeze(Object.keys(DEFINITIONS));

/** A cell's definition as lines: what it counts, its column's note, then the caveat. */
export function cellDefinitionLines(cellId: string): string[] {
  const def = statDefinition(statKey(cellId));
  if (!def) return [];
  const column = cellId.slice(cellId.lastIndexOf('.') + 1);
  const note = def.columns?.[column];
  return [def.counts, ...(note ? [note] : []), ...(def.caveat ? [def.caveat] : [])];
}

/** A row's definition as lines (the row name's tooltip): what it counts, each column's note, the caveat. */
export function rowDefinitionLines(key: string): string[] {
  const def = statDefinition(key);
  if (!def) return [];
  return [def.counts, ...Object.values(def.columns ?? {}).filter((n): n is string => !!n), ...(def.caveat ? [def.caveat] : [])];
}

/**
 * The stat each row label names, by `row-column` position in the table: a label (or a block
 * heading that starts a row of numbers) names the stat cell right after it in the same row, empty
 * cells between allowed. Column headers and headings with no number after them name nothing.
 */
export function labelStatKeys(table: LayoutTable): Map<string, string> {
  const out = new Map<string, string>();
  table.rows.forEach((row, r) => {
    // Only the text right before a number (empty cells between are fine): column headers that
    // precede another label never name it
    let pending: number | null = null;
    row.forEach((cell, c) => {
      if (cell.type === 'text') pending = cell.section ? null : c;
      else if (cell.type === 'stat') {
        if (pending !== null) out.set(`${r}-${pending}`, statKey(cell.id));
        pending = null;
      }
    });
  });
  return out;
}

/** The grid, detail panel and popup share the same localized name. */
export const gridName = statTitle;
