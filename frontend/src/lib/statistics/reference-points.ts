/**
 * Mimir Poker reference ranges for six-handed cash games.
 * Only the point carries a source type. Both bounds are estimates.
 * Sources, calculations and caveats: docs/specs/REFERENCE-VALUES.md.
 */
export type ReferenceBasis = 'reported' | 'derived' | 'estimate';

export interface ReferencePoint {
  mid: number;
  low: number;
  high: number;
  basis: ReferenceBasis;
}

const point = (basis: ReferenceBasis) => (mid: number, low: number, high: number): ReferencePoint => ({ mid, low, high, basis });
const reported = point('reported');
const derived = point('derived');
const estimate = point('estimate');

// The same statistic can appear in two rows. Keep one range for both cells.
const btnFoldTo3Bet = estimate(62, 58, 66);
const mp3Bet = reported(7.3, 6, 9);
const co3Bet = estimate(8.5, 7, 10);
const btn3Bet = derived(10.5, 9, 12.5);
const sb3Bet = estimate(11, 9, 13);

export const REFERENCE_POINTS: Readonly<Record<string, ReferencePoint>> = {
  'summary.vpip.Total': reported(24, 21, 27),
  'summary.pfr.Total': reported(20, 17, 23),

  'preflop.open_raise.Total': reported(28, 25, 31),
  'preflop.open_raise.EP': estimate(18, 16, 21),
  'preflop.open_raise.MP': reported(21, 19, 24),
  'preflop.open_raise.CO': reported(28, 25, 31),
  'preflop.open_raise.BTN': reported(44, 40, 48),
  'preflop.open_raise.SB': reported(45, 38, 50),

  'preflop.fold_to_3bet.Total': estimate(59, 55, 62),
  'preflop.fold_to_3bet.EP': estimate(56, 52, 59),
  'preflop.fold_to_3bet.MP': estimate(57, 54, 60),
  'preflop.fold_to_3bet.CO': estimate(58, 55, 61),
  'preflop.fold_to_3bet.BTN': btnFoldTo3Bet,
  'preflop.fold_to_3bet.SB': reported(58, 53, 62),

  'preflop.call_open_raise.Total': reported(11, 9, 14),
  'preflop.call_open_raise.MP': estimate(2, 1, 4),
  'preflop.call_open_raise.CO': estimate(2.5, 1.5, 4),
  'preflop.call_open_raise.BTN': estimate(5, 3, 7),
  'preflop.call_open_raise.SB': estimate(2.5, 1, 4),
  'preflop.call_open_raise.BB': estimate(28, 24, 33),

  'preflop.three_bet.Total': reported(9.6, 8, 11),
  'preflop.three_bet.MP': mp3Bet,
  'preflop.three_bet.CO': co3Bet,
  'preflop.three_bet.BTN': btn3Bet,
  'preflop.three_bet.SB': sb3Bet,
  'preflop.three_bet.BB': derived(11, 9, 13),
  'preflop.three_bet_ip.Total': estimate(10, 8, 12),
  'preflop.three_bet_ip.MP': mp3Bet,
  'preflop.three_bet_ip.CO': co3Bet,
  'preflop.three_bet_ip.BTN': btn3Bet,
  'preflop.three_bet_ip.BB': reported(17, 14, 20),
  'preflop.three_bet_oop.Total': estimate(9.5, 8, 11),
  'preflop.three_bet_oop.SB': sb3Bet,
  'preflop.three_bet_oop.BB': derived(8.3, 7, 10),

  'preflop.four_bet.Total': estimate(14.5, 12, 17),
  'preflop.four_bet_range.Total': derived(4.1, 3.2, 5.2),
  'preflop.four_bet_fold.Total': reported(48, 42, 54),
  'preflop.fold_to_4bet.Total': estimate(54, 49, 60),
  'preflop.call_4bet.Total': estimate(27, 22, 32),
  'preflop.five_bet.Total': estimate(20, 16, 25),
  'preflop.limp.Total': estimate(0.8, 0, 2.5),
  'preflop.limp_fold.Total': estimate(52, 40, 65),
  'preflop.squeeze.Total': estimate(7.2, 5.5, 9),

  'steal.steal.Total': estimate(44, 40, 49),
  'steal.steal.BTN': reported(44, 40, 48),
  'steal.steal.SB': reported(45, 40, 50),
  'steal.fold_to_3bet.Total': estimate(60, 56, 65),
  'steal.fold_to_3bet.BTN': btnFoldTo3Bet,
  'steal.fold_to_3bet.SB': reported(58, 53, 63),
  'steal.four_bet.Total': derived(13.5, 11, 16),
  'steal.four_bet.BTN': estimate(11.5, 9, 14),
  'steal.four_bet.SB': estimate(15.5, 13, 19),
  'steal.four_bet_fold.Total': derived(50, 44, 56),
  'steal.four_bet_fold.BTN': reported(47, 41, 53),
  'steal.four_bet_fold.SB': reported(53, 47, 59),
  'steal.vs_steal_fold.SB': reported(84, 79, 88),
  'steal.vs_steal_fold.BB': derived(54, 49, 60),
  'steal.vs_steal_call.SB': reported(1.5, 0, 4),
  'steal.vs_steal_call.BB': estimate(31, 27, 36),
  'steal.vs_steal_3bet.SB': reported(15, 12, 18),
  'steal.vs_steal_3bet.BB': estimate(14, 11, 17),

  'postflop.cbet.Flop': derived(57, 51, 63),
  'postflop.cbet.Turn': estimate(51, 45, 57),
  'postflop.cbet.River': estimate(50, 44, 57),
  'postflop.fold_to_cbet.Flop': estimate(42, 37, 47),
  'postflop.fold_to_cbet.Turn': estimate(46, 40, 52),
  'postflop.fold_to_cbet.River': estimate(53, 46, 60),
  'postflop.af.Flop': reported(2.2, 1.8, 2.7),
  'postflop.af.Turn': reported(2.4, 2.0, 2.9),
  'postflop.af.River': reported(2.9, 2.4, 3.5),
  'postflop.afq.Flop': reported(34, 30, 38),
  'postflop.afq.Turn': reported(33, 29, 37),
  'postflop.afq.River': reported(32, 28, 36),
  'postflop.donk.Flop': reported(2.1, 0.5, 4),
  'postflop.donk.Turn': reported(3.7, 1.5, 6),
  'postflop.donk.River': reported(7.6, 4, 11),

  'postflop.vs_cbet_raised.Fold': derived(42, 37, 47),
  'postflop.vs_cbet_raised.Call': estimate(47, 42, 52),
  'postflop.vs_cbet_raised.Raise': estimate(11, 8, 14),
  'postflop.vs_cbet_3bet.Fold': derived(37.5, 33, 42),
  'postflop.vs_cbet_3bet.Call': derived(52, 46, 57),
  'postflop.vs_cbet_3bet.Raise': estimate(10.5, 7, 14),

  'postflop.missed_cbet.Flop': derived(43, 36, 50),
  'postflop.missed_cbet_ip.Flop': derived(34, 28, 40),
  'postflop.missed_cbet_ip_fold.Turn': reported(50, 44, 56),
  'postflop.missed_cbet_oop.Flop': derived(52, 45, 59),
  'postflop.missed_cbet_oop_fold.Flop': reported(46, 40, 52),
  'postflop.vs_missed_cbet.Flop': derived(43, 37, 49),
  'postflop.vs_missed_cbet_bet_ip.Flop': reported(43, 37, 50),
  'postflop.vs_missed_cbet_check_fold_ip.Turn': estimate(43, 35, 50),
  'postflop.vs_missed_cbet_bet_oop.Turn': reported(42, 36, 49),
  'postflop.vs_missed_cbet_check_fold_oop.Turn': estimate(46, 38, 55),

  'postflop.wtsd.Total': reported(26, 24, 29),
  'postflop.wsd.Total': reported(51, 48, 55),
  'postflop.wwsf.Total': reported(44, 42, 47),
};
