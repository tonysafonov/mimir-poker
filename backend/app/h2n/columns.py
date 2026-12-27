"""hand_players columns owned by the H2N layer (single source of truth).

db.py adds these columns (migration), import_hands.py writes them, and
apply_h2n() fills them per player. See CONTRACT.md in this package.
"""

from __future__ import annotations

# (column name, DuckDB DDL, value the apply_h2n stub writes)
H2N_COLUMNS: tuple[tuple[str, str, object], ...] = (
    # H2N column group: EP / MP / CO / BTN / SB / BB (HU button -> SB, HU BB -> BB)
    ("h2n_pos", "VARCHAR", None),
    # Per-row bitmasks; bit indices live in app.h2n.rows
    ("h2n_pre_opp", "UBIGINT DEFAULT 0", 0),
    ("h2n_pre_case", "UBIGINT DEFAULT 0", 0),
    ("h2n_post_opp", "UBIGINT DEFAULT 0", 0),
    ("h2n_post_case", "UBIGINT DEFAULT 0", 0),
    # H2N "is winner" (showdown winner, or did not fold when there was no showdown)
    ("is_winner", "BOOLEAN DEFAULT FALSE", False),
    # Hand-value category index within the street's set; -1 = Other; NULL = unknown/not dealt
    ("hv_flop", "SMALLINT", None),
    ("hv_turn", "SMALLINT", None),
    ("hv_river", "SMALLINT", None),
    # Every board's category on the street as a bitmask (bit i = index i, bit 15 = Other;
    # app.hand_value.hv_mask); NULL = no board has one. The Reports' hand-value filters and the
    # Flop / Turn / River Hand rows match any board (run it twice), the rest reads hv_<street>
    ("hvm_flop", "INTEGER", None),
    ("hvm_turn", "INTEGER", None),
    ("hvm_river", "INTEGER", None),
    # FALSE excludes a refused hand or one whose validity check or matcher failed.
    ("h2n_valid", "BOOLEAN DEFAULT TRUE", True),
    # Compact copy of the hand's H2N action sequence (app.h2n.seqcodec) for the stat popup.
    # Stored once per hand, in one player's row (first player with known hole cards, else the
    # first seat); NULL in every other row.
    ("h2n_seq", "BLOB", None),
    # The player's first preflop decision (app.h2n.first.first_decision): 0 = none, else family
    # (bits 0-1: 1 vs_raise, 2 option, 3 open) | effective type << 2 | possible-types mask << 5
    # | hand-start group << 10 (0 none, 1 plain, 2 vs_raise, 3 vs_call).
    # NULL = not computed (the H2N layer failed for the hand): readers decode instead.
    ("h2n_first", "USMALLINT", None),
    # Chips put in before that decision, in bb (Action Profit base); NULL without one
    ("h2n_first_put", "DOUBLE", None),
    # The pot at that decision, in bb, as the Reports' Average Pot Size reads it
    # (app.popup_records.pot_at_bb); NULL without one
    ("h2n_first_pot", "DOUBLE", None),
    # The Reports' Ag. counts (app.h2n.first.report_aggression): VPIP bets + raises and calls
    # where a raise or bet was possible, every street
    ("h2n_ag_br", "UTINYINT DEFAULT 0", 0),
    ("h2n_ag_c", "UTINYINT DEFAULT 0", 0),
    # The street (0-3) on which the player first was almost effectively all-in, after his
    # posts or after an action (app.h2n.first.allin_street):
    # the Reports' all-in step. NULL = never (or not computed)
    ("h2n_allin_street", "UTINYINT", None),
    # Vs-user bits for an opponent's General (app.h2n.vs_user, CONTRACT.md): bit k of
    # h2n_vs_opp / h2n_vs_case = the player's opportunity / case of row vs_user.VS_ROWS[k] was
    # against the player in seat h2n_vs_seat (a player with known hole cards). NULL seat = not
    # stored: readers replay the hand.
    ("h2n_vs_opp", "UBIGINT DEFAULT 0", 0),
    ("h2n_vs_case", "UBIGINT DEFAULT 0", 0),
    ("h2n_vs_seat", "INTEGER", None),
    # What the player won from the player in seat h2n_vs_seat, in the hand currency
    # (money.winnings_by_opponent: Hand2Note's Won From User when that seat is the user's). NULL =
    # no reference seat or no money for the hand: readers compute it from the hand text.
    ("h2n_won_from_ref", "DOUBLE", None),
    # How the player's hand started (app.h2n.spot_facts): the Faced Next hand-start row (bits
    # 0-3), the first raiser in front of him (bits 4-6), heads-up hand (bit 7), stacks against
    # the first raise he faced (bits 8-9). NULL = not computed: readers decode.
    ("h2n_start", "USMALLINT", None),
    # How his preflop ended (app.h2n.spot_facts): pot type (bits 0-2), role (3-4), place on the
    # flop (5-6), multiway (7), the one opponent's position (8-10). NULL = not computed.
    ("h2n_pot", "USMALLINT", None),
    # The player's stored bet facts (app/bet_facts.py, CONTRACT.md "Stored bet facts"): the
    # number of his hp_bets rows (0 = computed, none), -1 = computed, failed (no sequence, or it
    # could not be decoded), NULL = not filled in yet. Written by the import worker
    # (app/import_worker.py, over the default apply_h2n leaves) and, for hands imported before
    # it, by the background fill (app/bet_facts_backfill.py): no STAT_VERSION bump.
    ("h2n_bets", "SMALLINT", None),
    # The player's line on each street, canonical (app.h2n.lines): the number of players in the
    # hand at the street's start, then every action of the street, his uppercase, the others'
    # lowercase, up to the street's end or his fold. '' = not in the hand at the street's start
    # or the street not dealt; NULL = not computed. Display keys are derived in Python.
    ("line_preflop", "VARCHAR", None),
    ("line_flop", "VARCHAR", None),
    ("line_turn", "VARCHAR", None),
    ("line_river", "VARCHAR", None),
)

H2N_COLUMN_NAMES: tuple[str, ...] = tuple(c[0] for c in H2N_COLUMNS)

H2N_DEFAULTS: dict[str, object] = {c[0]: c[2] for c in H2N_COLUMNS}

# Allowed h2n_pos values, in General-screen column order.
H2N_POSITIONS: tuple[str, ...] = ("EP", "MP", "CO", "BTN", "SB", "BB")
