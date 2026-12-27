/**
 * Column ids of the hands grid (components/hands/HandExplorer.tsx) that start hidden. Every hand
 * list shares one stored column choice ("ohm.grid.hands"), so a column that is hidden by default
 * anywhere (always, or on a compact screen) and was added after prefs could be stored without
 * column ids must be listed in HAND_ADDED_HIDDEN, or it shows up for those users
 * (ui/data-grid/logic.ts parseGridPrefs).
 */

/** Hidden on every hand list until the user picks it: the bb Won variant. */
export const HAND_DEFAULT_HIDDEN: readonly string[] = ['won_bb'];

/** Hidden by default on the narrow hand lists (the modern Stats tab's hands) so the rest fits ~1100px. */
export const COMPACT_HIDDEN_COLUMNS: readonly string[] = ['hand_value', 'flop_pot', 'turn_pot', 'river_pot', 'ev_diff', 'stakes', 'river_actions'];

/**
 * Columns the hands grid gained after prefs were stored without column ids (`seen`): Won (bb) and
 * Hand Value. Where one is hidden by default it stays hidden for such prefs unless they stored a
 * width for it; where it is shown by default (Hand Value on the full lists) nothing changes.
 */
export const HAND_ADDED_HIDDEN: readonly string[] = ['won_bb', 'hand_value'];
