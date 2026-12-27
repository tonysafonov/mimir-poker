"""Column lists of the import's Arrow tables (hands, hand_players, board_cards).

A light module on purpose: the import worker processes (app/import_worker.py) import it, and
they must not pull in FastAPI or DuckDB (app/api/import_hands.py does both).
"""

from app.h2n.columns import H2N_COLUMN_NAMES

HANDS_COLS = (
    "id", "site_id", "played_at", "game_type", "game_mode", "stakes",
    "sb_amount", "bb_amount", "table_name", "table_size", "button_seat", "raw_text",
    "cash_drop_received", "workspace_id", "rit_boards", "is_cashout", "forced_ante_all_in", "played_at_utc",
    "played_at_shifted_utc",
    # Session type and tournament fields (app/parsers/common.py ParsedHand; NULL for cash)
    "session_type", "tournament_id", "tournament_level", "ante",
    # What a repaired hand's text was read as (app/hand_repair.py); NULL = as downloaded
    "text_repair",
    # The table's big blind as the parser reads it (the stakes label's), next to bb_amount =
    # the main blind every bb value divides by (H2N-COMPATIBLE-STATS.md 2.2)
    "limit_bb",
)
HP_BASE_COLS = (
    "id", "hand_id", "player_id", "seat", "position",
    "stack", "stack_bb", "card1", "card2",
    "won", "won_bb", "rake", "rake_bb", "jackpot", "jackpot_bb", "all_in_ev_bb",
    "workspace_id",
    # Tournament rows: money columns stay 0, the result is in chips (NULL for cash)
    "is_tournament", "won_chips", "won_ev_chips",
    # The tournament result the hand states for the player (ParsedHand.tournament_results;
    # NULL when it says nothing)
    "t_place", "t_won", "t_bounty_won", "t_rebuy", "t_addon",
)
STAT_FLAG_KEYS = (
    "vpip", "pfr", "three_bet", "three_bet_opp", "three_bet_opp_ip", "four_bet", "four_bet_opp",
    "fold_to_3bet", "fold_to_4bet",
    "open_raise", "open_raise_opp", "call_open_raise", "call_open_raise_opp", "limp", "squeeze", "five_bet",
    "steal_attempted", "faced_steal", "fold_to_steal", "call_steal", "three_bet_vs_steal",
    "saw_flop", "saw_turn", "saw_river", "went_to_showdown", "won_at_showdown",
    "cbet_flop", "cbet_flop_opp", "cbet_turn", "cbet_turn_opp", "cbet_river", "cbet_river_opp",
    "fold_to_cbet_flop", "fold_to_cbet_turn", "fold_to_cbet_river",
    "missed_cbet_flop", "missed_cbet_turn",
    "donk_bet_flop", "donk_bet_turn", "donk_bet_river",
    "flop_bets", "flop_raises", "flop_calls", "flop_checks", "flop_folds",
    "turn_bets", "turn_raises", "turn_calls", "turn_checks", "turn_folds",
    "river_bets", "river_raises", "river_calls", "river_checks", "river_folds",
    "steal_opp", "donk_bet_flop_opp", "donk_bet_turn_opp", "donk_bet_river_opp",
    "squeeze_opp", "five_bet_opp",
    "limp_fold", "four_bet_fold", "call_4bet", "is_3bet_pot",
    "call_cbet_flop", "raise_cbet_flop", "vs_missed_cbet_flop_opp",
    "preflop_allin_raise", "preflop_allin_call",
    "postflop_ip",
    "bb_defense", "bb_defense_opp", "iso_raise", "iso_raise_opp",
    "faced_squeeze", "fold_to_squeeze",
    "pot_type", "is_multiway",
) + H2N_COLUMN_NAMES  # h2n_pos, h2n_*_opp/case, is_winner, hv_* (app/h2n/CONTRACT.md)
HP_ALL_COLS = HP_BASE_COLS + STAT_FLAG_KEYS
BOARD_COLS = ("hand_id", "street", "card", "card_order", "workspace_id", "board_number")

# The worker's hand_players table carries the player as (site_id, username) instead of
# player_id: the main process resolves them (import_hands._resolve_players). Its `id` column is
# the row's position in the batch; the main process adds the hand_players id base.
HP_WORKER_BASE_COLS = tuple(
    c for c in HP_BASE_COLS if c != "player_id"
) + ("site_id", "username")

# Rebuild: the hands columns a re-parse may change (written back with one UPDATE per batch).
# pu = played_at_utc as parsed; loc = the room reads its times on the computer's clock
# (app/clock.py LOCAL: the UTC value fixed at import is kept, see import_hands._insert_tables).
# ss / tid / lvl / ante: session type and tournament fields as parsed. lbb = hands.limit_bb.
# ws = the row's workspace: the same hand id can be stored in several workspaces with different
# texts (a damaged download in one, a clean one in another), so the UPDATE joins on (hid, ws).
REBUILD_HANDS_COLS = ("hid", "rit", "co", "forced", "st", "sb", "bb", "pu", "loc", "ss", "tid", "lvl", "ante",
                      "rep", "lbb", "ws")

# Stored bet facts (app/bet_facts.py, app/bet_facts_schema.py, FIELD.md §6.1): the Arrow
# columns of the hp_bets / hp_bet_answers inserts, as (name, pyarrow type name) in table order.
# hp_id / bet_hp_id = the batch position of the hand_players row in the worker's tables; the
# main process adds the hand_players id base (import_hands._insert_tables).
HP_BETS_COLS = (
    ("hp_id", "int64"), ("workspace_id", "int32"),
    ("street", "uint8"), ("idx", "uint16"), ("kind", "uint8"), ("spot", "uint8"),
    ("bucket", "uint8"), ("betsize_ok", "bool_"), ("ratio", "float32"),
    ("prev_to_bb", "float32"), ("in_position", "bool_"), ("pot_bb", "float32"),
    ("risk_bb", "float32"), ("required", "float32"), ("allin", "bool_"), ("heads_up", "bool_"),
    ("n_resp", "uint8"), ("n_calls", "uint8"), ("outcome", "uint8"), ("checked_first", "bool_"),
    ("allin_behind", "bool_"),
)
HP_BET_ANSWERS_COLS = (
    ("hp_id", "int64"), ("workspace_id", "int32"), ("bet_hp_id", "int64"),
    ("street", "uint8"), ("idx", "uint16"), ("spot", "uint8"), ("bucket", "uint8"),
    ("ratio", "float32"), ("answer", "uint8"), ("after_call", "bool_"),
    ("checked_first", "bool_"), ("acted_before", "bool_"), ("was_raiser", "bool_"),
)
