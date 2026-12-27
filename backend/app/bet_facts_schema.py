"""Schema of the stored bet facts: `hp_bets` and `hp_bet_answers` (docs/specs/FIELD.md §6.1).

`ensure_schema(conn)` is called from app/db.py's init (idempotent). Rows are built by
app/bet_facts.py, written by the import (app/import_worker.py, app/api/import_hands.py) and by the
background fill (app/bet_facts_backfill.py); the count per seat is `hand_players.h2n_bets`
(app/h2n/columns.py). Contract: app/h2n/CONTRACT.md "Stored bet facts".

Both tables are workspace-scoped and keyed by `hand_players.id`; no index beyond DuckDB's zonemaps
(the rows are written in hand order, readers filter by workspace_id and join by id).
"""

from __future__ import annotations

HP_BETS_DDL = """
CREATE TABLE IF NOT EXISTS hp_bets (
    hp_id BIGINT NOT NULL,          -- the bettor's hand_players row
    workspace_id INTEGER NOT NULL,
    street UTINYINT NOT NULL,       -- 0 preflop, 1 flop, 2 turn, 3 river
    idx USMALLINT NOT NULL,         -- index of the action in the street (HandSeq.streets[street])
    kind UTINYINT NOT NULL,         -- 1 bet, 2 raise (the matcher's effective type)
    spot UTINYINT NOT NULL,         -- BET_SPOT code (app/bet_facts.py), append-only
    bucket UTINYINT NOT NULL,       -- size bucket code, 255 = no_room
    betsize_ok BOOLEAN NOT NULL,    -- the betsize step selects this action under `bucket`
    ratio REAL,                     -- postflop: size in pots; preflop: raise-to in bb
    prev_to_bb REAL,                -- preflop re-raise: the raise-to (bb) it re-raises
    in_position BOOLEAN,            -- preflop re-raise: he acts after the re-raised player postflop
    pot_bb REAL,                    -- the pot before the action net of what he can't cover
    risk_bb REAL,                   -- chips the action adds, capped at his effective stack
    required REAL,                  -- risk / (pot + risk); NULL when both are 0
    allin BOOLEAN NOT NULL,         -- (almost) all-in by the Bet Sizing rule
    heads_up BOOLEAN NOT NULL,      -- the hand was dealt to two players
    n_resp UTINYINT NOT NULL,       -- players who answered it, >= 1
    n_calls UTINYINT NOT NULL,
    outcome UTINYINT NOT NULL,      -- 0 everyone folded, 1 called (no raise), 2 raised
    checked_first BOOLEAN NOT NULL, -- the bettor checked earlier on this street
    allin_behind BOOLEAN NOT NULL   -- another player is all-in (still in) when he bets
)
"""

HP_BET_ANSWERS_DDL = """
CREATE TABLE IF NOT EXISTS hp_bet_answers (
    hp_id BIGINT NOT NULL,          -- the answering player's hand_players row
    workspace_id INTEGER NOT NULL,
    bet_hp_id BIGINT NOT NULL,      -- the bettor's row (hp_bets.hp_id)
    street UTINYINT NOT NULL,       -- the bet's street and index (hp_bets.street / idx)
    idx USMALLINT NOT NULL,
    spot UTINYINT NOT NULL,         -- copied from the bet
    bucket UTINYINT NOT NULL,       -- copied from the bet
    ratio REAL,                     -- copied from the bet
    answer UTINYINT NOT NULL,       -- 0 fold, 1 call, 2 raise (his first action after the bet)
    after_call BOOLEAN NOT NULL,    -- someone called this bet before he acted
    checked_first BOOLEAN NOT NULL, -- he checked earlier on this street
    acted_before BOOLEAN NOT NULL,  -- he put chips in voluntarily earlier on this street
    was_raiser BOOLEAN NOT NULL     -- he made the bet or raise this action raises
)
"""

TABLES: tuple[str, ...] = ("hp_bets", "hp_bet_answers")

# `settings` key of the BET_FACTS_VERSION (app/bet_facts.py) the stored rows were written under.
# Missing = written before the version existed (version 1). A mismatch makes the background fill
# clear every hand's facts and write them again (app/bet_facts_backfill.py `reset_stale`).
VERSION_KEY = "bet_facts_version"


def stored_version(conn) -> int:
    """The BET_FACTS_VERSION the database's bet facts were written under (1 when not recorded)."""
    row = conn.execute("SELECT value FROM settings WHERE key = ?", [VERSION_KEY]).fetchone()
    try:
        return int(row[0]) if row else 1
    except (TypeError, ValueError):
        return 1


def record_version(conn) -> None:
    """Record the current BET_FACTS_VERSION: every stored row is the current code's (a rebuild
    wrote them all, or the fill's reset cleared the older ones)."""
    from app.bet_facts import BET_FACTS_VERSION
    conn.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)",
                 [VERSION_KEY, str(BET_FACTS_VERSION)])


# hp_bets columns added after the tables were first written: a table without one of them is
# dropped with hp_bet_answers and every hand is filled again (a fill reset, CONTRACT.md "Stored
# bet facts")
_ADDED_COLUMNS: tuple[str, ...] = ("allin_behind",)


def ensure_schema(conn) -> None:
    """Create `hp_bets` and `hp_bet_answers` when missing (FIELD.md §6.1). `hand_players.h2n_bets`
    is added by db.py's H2N column loop (app/h2n/columns.py). Tables written before a column of
    `_ADDED_COLUMNS` existed are dropped and recreated, and every `h2n_bets` set back to NULL in
    the same transaction: the background fill (app/bet_facts_backfill.py) writes them again.
    New or recreated tables record the current BET_FACTS_VERSION (`record_version`); tables
    written under another version are cleared by the fill (`reset_stale`), not here: that is
    chunked so reads keep going."""
    from app.db import forget_table_columns, table_columns
    # init_schema's one catalog snapshot answers this (tests/test_perf_platform.py)
    cols = table_columns(conn, "hp_bets")
    if cols and any(c not in cols for c in _ADDED_COLUMNS):
        conn.execute("BEGIN TRANSACTION")
        try:
            conn.execute("DROP TABLE hp_bets")
            conn.execute("DROP TABLE IF EXISTS hp_bet_answers")
            conn.execute(HP_BETS_DDL)
            conn.execute(HP_BET_ANSWERS_DDL)
            conn.execute("UPDATE hand_players SET h2n_bets = NULL WHERE h2n_bets IS NOT NULL")
            record_version(conn)
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        forget_table_columns(conn, "hp_bets")
        forget_table_columns(conn, "hp_bet_answers")
        return
    conn.execute(HP_BETS_DDL)
    conn.execute(HP_BET_ANSWERS_DDL)
    if not cols:
        # New tables: no row written under another version
        record_version(conn)
