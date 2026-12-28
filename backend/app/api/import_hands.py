from fastapi import APIRouter, HTTPException, Response, UploadFile, File
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse, FileResponse
from decimal import Decimal
from app import restore_upload, upload_limits
from app.models import ImportResult
from app.db import get_db, db_lock, close_db, shutdown_requested, DB_PATH
from app.parsers.common import ParsedHand, _ZERO
from app.parsers import detect_parser
from app.import_columns import BOARD_COLS, HANDS_COLS, HP_ALL_COLS, HP_BASE_COLS, STAT_FLAG_KEYS
from app.stat_flags import compute_stat_flags, compute_stat_flags_and_seq
from app.money import compute_hand_money
from app.player_classification import batch_update_player_types

import duckdb
import logging
import traceback
import zipfile
import errno
from itertools import chain, groupby
import json
import os
import shutil
import tempfile
import threading
import time
import uuid
import queue
from typing import TYPE_CHECKING, Callable, Iterable, Iterator
from contextlib import closing, contextmanager

if TYPE_CHECKING:
    import pyarrow as pa  # imported where used: it is ~30 ms of every app start otherwise

# All-in EV needs app.equity (eval7, pyparsing: ~30 ms to import). It is loaded on the first
# import, not at app start: `_equity_available()` replaces the sentinel with the function, or
# with None when eval7 is missing. Tests patch this to None to skip EV.
_EQUITY_NOT_LOADED = object()
_calc_equity = _EQUITY_NOT_LOADED

router = APIRouter(route_class=upload_limits.UploadRoute)

# ── Import session caches (cleared between import runs) ──
_player_cache: dict[tuple[int, str], int] = {}  # (site_id, username) -> player_id
_next_player_id: int | None = None
_next_hp_id: int | None = None

BATCH_SIZE = 2000

# Column keys of the Arrow inserts (app/import_columns.py: the worker processes import them
# without this module, which pulls in FastAPI and DuckDB)
_HANDS_COLS = HANDS_COLS
_HP_BASE_COLS = HP_BASE_COLS
_STAT_FLAG_KEYS = STAT_FLAG_KEYS
_HP_ALL_COLS = HP_ALL_COLS
_BOARD_COLS = BOARD_COLS


def rebuild_running() -> bool:
    """A full rebuild (startup STAT_VERSION or /import/rebuild) is scheduled or running: it
    rewrites every hand's stored facts itself (the background bet-facts fill stops for it)."""
    from app.db import _rebuild_status
    return bool(_rebuild_status["active"])


def reset_import_cache() -> None:
    """Reset caches. Call before rebuild, when tables are wiped, and when an import is done
    (the player cache grows by one entry per player seen, ~65 MB at 260k players; the next
    import re-resolves its players with one join per batch)."""
    global _player_cache, _next_player_id, _next_hp_id
    _player_cache.clear()
    _next_player_id = None
    _next_hp_id = None


class ShutdownInProgress(Exception):
    """Raised inside a bulk write when the app is quitting."""


def _check_shutdown() -> None:
    if shutdown_requested():
        raise ShutdownInProgress("App is shutting down")


@contextmanager
def _bulk_write(db: duckdb.DuckDBPyConnection):
    """One transaction for a bulk load.

    Any error (or an app shutdown) rolls the whole load back, so the DB is
    never left half-written, and the connection is never left inside an
    aborted transaction. (The big tables have no non-unique indexes to drop
    and rebuild around the load any more: see init_schema.)
    """
    db.execute("BEGIN TRANSACTION")
    db.execute("SET checkpoint_threshold = '10GB'")
    try:
        yield
        db.execute("COMMIT")
    except BaseException:
        _rollback(db)
        raise
    finally:
        # The setting is per connection: left at 10GB, nothing would be
        # checkpointed for the rest of the session.
        db.execute("RESET checkpoint_threshold")


def _checkpoint_after_bulk(db: duckdb.DuckDBPyConnection) -> None:
    """Move a finished bulk load out of the WAL and into the DB file."""
    try:
        db.execute("CHECKPOINT")
    except Exception:
        logging.getLogger(__name__).exception("CHECKPOINT after bulk write failed")


def _init_counters(db: duckdb.DuckDBPyConnection) -> None:
    """Initialize ID counters from current DB max values (once per session)."""
    global _next_player_id, _next_hp_id
    if _next_player_id is None:
        _next_player_id = db.execute(
            "SELECT COALESCE(MAX(id), 0) + 1 FROM players"
        ).fetchone()[0]
    if _next_hp_id is None:
        _next_hp_id = db.execute(
            "SELECT COALESCE(MAX(id), 0) + 1 FROM hand_players"
        ).fetchone()[0]


def _resolve_keys(db: duckdb.DuckDBPyConnection, keys: "list[tuple[int, str]]") -> list[int]:
    """Player ids of distinct (site_id, username) keys, in the same order. Players not in the
    DB are created, with consecutive new ids in the order of `keys`: callers pass the keys in
    order of first appearance in the import, so new ids are deterministic (the same import gives
    the same ids in any process, whatever the batch size or the number of workers)."""
    global _next_player_id
    uncached = [k for k in keys if k not in _player_cache]
    if uncached:
        # Existing players: one Arrow join for the whole batch. players is
        # UNIQUE(site_id, username): at most one row per key.
        import pyarrow as pa
        pa_lookup = pa.table({  # noqa: F841 (read by DuckDB's replacement scan)
            "site_id": pa.array([sid for sid, _ in uncached], pa.int32()),
            "username": pa.array([u for _, u in uncached], pa.string()),
        })
        for sid, username, pid in db.execute(
            "SELECT p.site_id, p.username, p.id FROM players p "
            "JOIN pa_lookup n ON p.site_id = n.site_id AND p.username = n.username"
        ).fetchall():
            _player_cache[(sid, username)] = pid
        new = [k for k in uncached if k not in _player_cache]
        if new:
            first = _next_player_id
            _next_player_id += len(new)
            for i, k in enumerate(new):
                _player_cache[k] = first + i
            pa_new_players = pa.table({  # noqa: F841
                "id": pa.array(range(first, first + len(new)), pa.int64()),
                "site_id": [sid for sid, _ in new],
                "username": [u for _, u in new],
            })
            db.execute(
                "INSERT INTO players (id, site_id, username) "
                "SELECT id, site_id, username FROM pa_new_players"
            )
    return [_player_cache[k] for k in keys]


def _resolve_players(db: duckdb.DuckDBPyConnection, hp: "pa.Table") -> "pa.Table":
    """A worker's hand_players table (app/import_worker.py: site_id + username, batch-local
    ids) as the rows to insert: player_id from the cache / DB / new players, ids from the
    hand_players id base. Vectorised: one dictionary pass over the usernames, one take."""
    global _next_hp_id
    import pyarrow as pa
    import pyarrow.compute as pc

    names = hp.column("username")
    sites = hp.column("site_id")
    site_ids = pc.unique(sites).to_pylist()
    if len(site_ids) == 1:
        sid = site_ids[0]
        uniq = pc.unique(names)  # in order of first appearance
        keys = [(sid, u) for u in uniq.to_pylist()]
        positions = pc.index_in(names, value_set=uniq)
    else:  # several sites in one batch (a rebuild chunk): key = "site\0username"
        combined = pc.binary_join_element_wise(pc.cast(sites, pa.string()), names, "\x00")
        uniq = pc.unique(combined)
        keys = [(int(s), u) for s, u in (k.split("\x00", 1) for k in uniq.to_pylist())]
        positions = pc.index_in(combined, value_set=uniq)
    ids = _resolve_keys(db, keys)
    player_id = pa.array(ids, pa.int64()).take(positions)
    hp = hp.drop_columns(["site_id", "username"]).append_column("player_id", player_id)
    hp = hp.set_column(hp.schema.get_field_index("id"), "id",
                       pc.add(hp.column("id"), pa.scalar(_next_hp_id, pa.int64())))
    _next_hp_id += hp.num_rows
    return hp


def _equity_available() -> bool:
    global _calc_equity
    if _calc_equity is _EQUITY_NOT_LOADED:
        try:
            from app.equity import calculate_headsup_equity
            _calc_equity = calculate_headsup_equity
        except ImportError:
            # Packaged builds have shipped without eval7's deps before; say so loudly
            # instead of silently falling back to actual winnings for all-in EV.
            logging.getLogger(__name__).warning(
                "eval7 unavailable: all-in EV will equal actual winnings", exc_info=True,
            )
            _calc_equity = None
    return _calc_equity is not None


def _compute_financials(parsed: ParsedHand):
    """Per-player money for a hand, matching Hand2Note's (app/money.py).

    Returns (player_invested, money): investment by username (uncalled bets
    included) and the HandMoney with each player's won, rake and all-in EV.
    """
    money = compute_hand_money(parsed, with_ev=_equity_available())
    player_invested = {u: pm.invested for u, pm in money.players.items()}
    return player_invested, money


def _insert_arrays(
    db: duckdb.DuckDBPyConnection,
    pa_hands: "pa.Table | None",
    pa_hp: "pa.Table | None",
    pa_board: "pa.Table | None",
    in_transaction: bool = False,
    pa_facts: "pa.Table | None" = None,
    pa_bets: "pa.Table | None" = None,
    pa_answers: "pa.Table | None" = None,
) -> None:
    """Insert pre-built PyArrow tables into the database.

    When in_transaction=True, caller manages the transaction — no BEGIN/COMMIT here.
    pa_bets / pa_answers: the batch's stored bet facts (hp_bets / hp_bet_answers, app/bet_facts.py),
    written with their hand_players rows.
    """
    if not in_transaction:
        db.execute("BEGIN TRANSACTION")
    try:
        if pa_hands is not None:
            db.execute("INSERT INTO hands BY NAME SELECT * FROM pa_hands")
        if pa_hp is not None:
            db.execute("INSERT INTO hand_players BY NAME SELECT * FROM pa_hp")
        if pa_board is not None:
            db.execute("INSERT INTO board_cards BY NAME SELECT * FROM pa_board")
        if pa_facts is not None:
            db.execute("INSERT INTO hp_row_facts BY NAME SELECT * FROM pa_facts")
        if pa_bets is not None:
            db.execute("INSERT INTO hp_bets BY NAME SELECT * FROM pa_bets")
        if pa_answers is not None:
            db.execute("INSERT INTO hp_bet_answers BY NAME SELECT * FROM pa_answers")
        if not in_transaction:
            db.execute("COMMIT")
    except Exception:
        if not in_transaction:
            db.execute("ROLLBACK")
        raise


def _insert_tables(
    db: duckdb.DuckDBPyConnection,
    hands: "pa.Table | None",
    hp: "pa.Table | None",
    board: "pa.Table | None",
    rit: "pa.Table | None" = None,
    *,
    facts: "pa.Table | None" = None,
    bets: "pa.Table | None" = None,
    answers: "pa.Table | None" = None,
    in_transaction: bool = True,
    touched: set[int] | None = None,
    inserted: list[str] | None = None,
    heroes: set[int] | None = None,
    import_source: str | None = None,
) -> int:
    """Write one batch of app.import_worker tables: resolve the players, insert, and for a
    rebuild write the re-parsed hands columns back (`rit`). `facts`: the batch's hp_row_facts
    rows (hp_id = batch position, shifted by the same hand_players id base); `bets` / `answers`:
    its hp_bets / hp_bet_answers rows (hp_id and bet_hp_id shifted the same way). Returns how many
    of the hands inserted are tournament hands (their tournaments are upserted,
    app/tournaments.py).

    touched: when given, receives the player ids written (see finalize_import).
    inserted: when given, receives the ids of the hands inserted (in insertion order), for
    finalize_import's data_generation.bump_append; only once the batch is written.
    heroes: when given, receives the players who are the only known-cards player of a hand
    of the batch (heroes.single_card_players, for the appended-only hero detection).
    """
    _init_counters(db)
    hp_base = _next_hp_id
    pa_hp = _resolve_players(db, hp) if hp is not None else None
    pa_facts = pa_bets = pa_answers = None
    if pa_hp is not None:
        pa_facts = _shift_ids(facts, hp_base, ("hp_id",))
        pa_bets = _shift_ids(bets, hp_base, ("hp_id",))
        pa_answers = _shift_ids(answers, hp_base, ("hp_id", "bet_hp_id"))
    if hands is not None and import_source is not None:
        import pyarrow as pa
        hands = hands.append_column("import_source", pa.repeat(import_source, hands.num_rows))
    _insert_arrays(db, hands, pa_hp, board, in_transaction=in_transaction, pa_facts=pa_facts,
                   pa_bets=pa_bets, pa_answers=pa_answers)
    n_tournament = 0
    if hands is not None:
        from app.tournaments import tournament_rows, upsert_from_hands
        n_tournament = tournament_rows(hands)
        if n_tournament:
            upsert_from_hands(db, hands)
    if rit is not None:
        pa_rit = rit  # noqa: F841 (replacement scan)
        # stakes may change if corruption detection improved, rit_boards / is_cashout too.
        # played_at_utc: re-read from the header, except a local-clock room's value fixed at
        # import (it depends on the computer's zone then; Hand2Note shows it as imported too).
        # played_at follows in clock_db.relocalize at the end of the rebuild.
        # Joined on (id, workspace): a hand id stored in several workspaces may have a different
        # text in each (one damaged download, one clean), so each row gets its own re-parse.
        db.execute(
            "UPDATE hands SET rit_boards = pa_rit.rit, is_cashout = pa_rit.co, "
            "forced_ante_all_in = pa_rit.forced, stakes = pa_rit.st, sb_amount = pa_rit.sb, bb_amount = pa_rit.bb, "
            "session_type = pa_rit.ss, tournament_id = pa_rit.tid, "
            "tournament_level = pa_rit.lvl, ante = pa_rit.ante, text_repair = pa_rit.rep, "
            "limit_bb = pa_rit.lbb, "
            "played_at_utc = CASE WHEN pa_rit.loc THEN COALESCE(hands.played_at_utc, pa_rit.pu) "
            "ELSE pa_rit.pu END "
            "FROM pa_rit WHERE hands.id = pa_rit.hid AND hands.workspace_id = pa_rit.ws"
        )
        from app.tournaments import upsert_from_rebuild
        upsert_from_rebuild(db, rit)
    if touched is not None and pa_hp is not None:
        import pyarrow.compute as pc
        touched.update(pc.unique(pa_hp.column("player_id")).to_pylist())
    if inserted is not None and hands is not None:
        inserted.extend(hands.column("id").to_pylist())
    if heroes is not None and pa_hp is not None:
        from app.heroes import single_card_players
        heroes.update(single_card_players(pa_hp))
    return n_tournament


def _shift_ids(table: "pa.Table | None", base: int, columns: tuple[str, ...]) -> "pa.Table | None":
    """A worker table whose hand_players references (`columns`, batch positions) are shifted
    by the batch's hand_players id base."""
    if table is None:
        return None
    import pyarrow as pa
    import pyarrow.compute as pc
    for col in columns:
        table = table.set_column(table.schema.get_field_index(col), col,
                                 pc.add(table.column(col), pa.scalar(base, pa.int64())))
    return table


def _flush_batch(
    db: duckdb.DuckDBPyConnection,
    prepared: list[tuple],
    rebuild: bool = False,
    in_transaction: bool = False,
    workspace_id: int = 1,
    touched: set[int] | None = None,
    inserted: list[str] | None = None,
) -> tuple[int, int, list[str]]:
    """Bulk-insert a batch of (parsed, player_stats, financials[, sequence]) tuples: the
    import's column building (app.import_worker.build_columns) and insert (_insert_tables),
    for hands the caller parsed itself (single-hand inserts, tests). `sequence`: the hand's H2N
    sequence from `compute_stat_flags_and_seq`, for the stored facts (without it,
    build_columns builds the sequence again).

    When rebuild=True, skips inserting into the hands table (it already has the data).
    When in_transaction=True, caller manages the transaction — no BEGIN/COMMIT per batch,
    and a failure is re-raised: DuckDB aborts the whole transaction on any error, and a
    later COMMIT then silently rolls everything back instead of failing.
    touched / inserted: see _insert_tables.
    Returns (imported_count, error_count, error_details).
    """
    if not prepared:
        return 0, 0, []

    from app.hand_facts import hand_facts
    from app.import_worker import build_columns, hand_bets
    try:
        batch_touched: set[int] = set()
        batch_inserted: list[str] = []
        hands, hp, board, facts, bets, answers = build_columns(
            [(item[0], item[1], item[2][1], workspace_id,
              hand_facts(item[0], item[3], item[1]), hand_bets(item[0], item[3], item[1]))
             if len(item) > 3
             else (item[0], item[1], item[2][1], workspace_id) for item in prepared],
            with_hands=not rebuild,
        )
        _insert_tables(db, hands, hp, board, facts=facts, bets=bets, answers=answers,
                       in_transaction=in_transaction,
                       touched=batch_touched, inserted=batch_inserted)
        if touched is not None:
            touched |= batch_touched
        if inserted is not None:
            inserted.extend(batch_inserted)
        return len(prepared), 0, []
    except Exception as e:
        if in_transaction:
            raise
        traceback.print_exc()
        return 0, len(prepared), [f"Batch insert failed: {e}"]


def finalize_import(
    db: duckdb.DuckDBPyConnection,
    workspace_id: int | None = None,
    player_ids: "set[int] | None" = None,
    hand_ids: "list[str] | None" = None,
    *,
    heroes_appended: "set[int] | None" = None,
) -> None:
    """Batch-update player first_seen/last_seen, player types and auto-detected heroes, in
    one transaction, then announce the change. For writes already committed (the deferred
    auto-import pass, the rebuild, tests); the import paths run the same writes
    (_finalize_writes) inside their own transaction instead.

    When workspace_id is provided, only recomputes player classifications for
    that workspace. When None (full rebuild), recomputes for all workspaces.

    player_ids, heroes_appended: see _finalize_writes. None = every player / a full hero scan.

    Data generation (app/data_generation.py): see _announce.
    """
    db.execute("BEGIN TRANSACTION")
    try:
        _finalize_writes(db, workspace_id, player_ids, heroes_appended)
        db.execute("COMMIT")
    except BaseException:
        _rollback(db)
        raise
    _announce(workspace_id, hand_ids)


def _rollback(db: duckdb.DuckDBPyConnection) -> None:
    """Roll back a failed import / finalize transaction and drop what it may have cached."""
    try:
        db.execute("ROLLBACK")
    except Exception:
        logging.getLogger(__name__).exception("ROLLBACK failed")
    # The cache may hold IDs that were just rolled back
    reset_import_cache()


def _finalize_writes(
    db: duckdb.DuckDBPyConnection,
    workspace_id: int | None,
    player_ids: "set[int] | None" = None,
    heroes_appended: "set[int] | None" = None,
) -> None:
    """The writes of finalize_import, in the caller's transaction (no data generation bump:
    the caller announces after its COMMIT, _announce). Results equal a full pass over the
    workspace (tests/test_finalize_scoped.py).

    player_ids (with a workspace_id): the players the import wrote rows for. Only they
    (plus players never finalised, first_seen NULL, e.g. written by an older version that
    crashed between commit and finalise) are recomputed: first/last seen is MIN/MAX over each
    player's own hands and the classification reads only the player's rows in the workspace,
    so nobody else's values can change. None = every player (deferred auto-import pass after a
    restart, rebuild).

    heroes_appended (with a workspace_id): the import only appended hands; the players who are
    the only known-cards player of one of them (heroes.single_card_players). Hero detection
    then skips its workspace scan when it can't change anything (heroes.detect_heroes).
    """
    # The bulk (Arrow) insert and the composite-key migration leave imported_at NULL.
    db.execute("UPDATE hands SET imported_at = CURRENT_TIMESTAMP WHERE imported_at IS NULL"
               + (" AND workspace_id = ?" if workspace_id is not None else ""),
               [workspace_id] if workspace_id is not None else [])
    if player_ids is not None and workspace_id is not None:
        import pyarrow as pa
        pa_touched = pa.table({"player_id": pa.array(sorted(player_ids), pa.int32())})  # noqa: F841
        db.execute("CREATE OR REPLACE TEMP TABLE _finalize_players AS "
                   "SELECT player_id FROM pa_touched UNION SELECT id FROM players WHERE first_seen IS NULL")
        try:
            _update_first_last_seen(db, "WHERE hp.player_id IN (SELECT player_id FROM _finalize_players)")
            from app import config_sections
            if config_sections.stats_rebuild_required(db):
                # A game-types / reg-rule change is pending: the unscoped finalize this
                # replaced re-classified the whole workspace with the current rule, so do
                # the same rather than mix old-rule and new-rule is_reg in one workspace.
                batch_update_player_types(db, workspace_id=workspace_id)
            else:
                batch_update_player_types(
                    db, workspace_id=workspace_id,
                    players_sql="SELECT player_id FROM _finalize_players")
        finally:
            db.execute("DROP TABLE IF EXISTS _finalize_players")
    else:
        _update_first_last_seen(db, "")
        batch_update_player_types(db, workspace_id=workspace_id)
    from app.heroes import detect_heroes
    detect_heroes(db, workspace_id, appended=heroes_appended if workspace_id is not None else None)


def _light_writes(db: duckdb.DuckDBPyConnection, workspace_id: int,
                  heroes_appended: "set[int] | None" = None) -> None:
    """The writes of light_finalize, in the caller's transaction."""
    db.execute("UPDATE hands SET imported_at = CURRENT_TIMESTAMP WHERE imported_at IS NULL AND workspace_id = ?",
               [workspace_id])
    from app.heroes import detect_heroes
    detect_heroes(db, workspace_id, appended=heroes_appended)


def _announce(workspace_id: int | None, hand_ids: "list[str] | None", *, derived: bool = True,
              replaced: bool = False) -> None:
    """Report a committed import / finalize to app/data_generation.py. `hand_ids` = the hands
    the import inserted (duplicates excluded), announced as an append (`bump_append`), so
    caches that extend keep their results; None (the deferred auto-import pass:
    light_finalize announced the hands) = nothing appended. `derived`: the player pass
    (classification, first/last seen) ran: `bump_derived`. workspace_id None (rebuild): a reset.
    Every write is committed before this, so a cache recomputed by a bump sees all of it."""
    from app import data_generation
    if workspace_id is None or replaced:
        # every workspace re-derived, or hands replaced (rows deleted): an append can't say it
        data_generation.bump()
    elif hand_ids is not None:
        data_generation.bump_append(workspace_id, hand_ids)
    if derived:
        data_generation.bump_derived(workspace_id)


def _update_first_last_seen(db: duckdb.DuckDBPyConnection, where: str) -> None:
    db.execute(f"""
        UPDATE players SET
            first_seen = sub.min_t,
            last_seen = sub.max_t
        FROM (
            -- Cash hands (app/session_scope.py); a player seen only in tournament hands takes
            -- those, so every player gets dates (first_seen NULL = never finalised, which
            -- _finalize_writes recomputes on every import)
            SELECT hp.player_id,
                   COALESCE(MIN(h.played_at) FILTER (WHERE hp.is_tournament IS NOT TRUE),
                            MIN(h.played_at)) AS min_t,
                   COALESCE(MAX(h.played_at) FILTER (WHERE hp.is_tournament IS NOT TRUE),
                            MAX(h.played_at)) AS max_t
            FROM hand_players hp JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            {where}
            GROUP BY hp.player_id
        ) sub
        WHERE players.id = sub.player_id
    """)


def light_finalize(db: duckdb.DuckDBPyConnection, workspace_id: int,
                   hand_ids: "list[str] | None" = None) -> None:
    """The cheap part of finalize_import, for auto-import ticks: new hands become visible at
    once (data generation, imported_at, heroes). The player pass (first/last seen,
    classification) is deferred to finalize_import when the watcher is quiet. Ticks run these
    writes inside their import transaction (import_hand_texts); this standalone form commits
    them on its own. hand_ids: the hands inserted (announced as an append); None = a reset.
    """
    db.execute("BEGIN TRANSACTION")
    try:
        _light_writes(db, workspace_id)
        db.execute("COMMIT")
    except BaseException:
        _rollback(db)
        raise
    if hand_ids is not None:
        _announce(workspace_id, hand_ids, derived=False)
    else:
        from app import data_generation
        data_generation.bump()


def insert_parsed_hand(db: duckdb.DuckDBPyConnection, parsed: ParsedHand, workspace_id: int = 1) -> str:
    """Insert a single parsed hand. Computes stats internally.

    Kept for backward compatibility (used by tests).
    """
    from app.clock_db import applied_shifts
    from app.import_worker import apply_shift
    apply_shift(parsed, applied_shifts(db))
    player_stats, seq = compute_stat_flags_and_seq(parsed)
    financials = _compute_financials(parsed)
    imported, errors, details = _flush_batch(db, [(parsed, player_stats, financials, seq)],
                                             workspace_id=workspace_id)
    if errors:
        raise RuntimeError(details[0])
    from app.heroes import detect_heroes
    detect_heroes(db, workspace_id)  # also invalidates the hero cache
    return parsed.hand_id


MAX_UPLOAD_BYTES = 500 * 1024 * 1024  # total uncompressed text per request
# Text files an upload (or a zip member) is read from: hand histories and summaries (.txt)
TEXT_EXTENSIONS = (".txt",)
MAX_ZIP_RATIO = 200  # per zip entry, uncompressed / compressed
MAX_ZIP_ENTRIES = 20_000  # all entries, including ignored ones, across the request
MAX_ZIP_DIRECTORY = 8 * 1024**2


def _check_zip_directory(path: str, remaining: int) -> None:
    # ZipFile loads the whole central directory and builds a ZipInfo per entry in its
    # constructor. Use the same ZIP64-aware footer reader as CPython to check it first.
    with open(path, "rb") as f:
        try:
            footer = zipfile._EndRecData(f)
        except OSError as exc:
            raise zipfile.BadZipFile("Invalid ZIP footer") from exc
    if footer:
        if footer[zipfile._ECD_SIZE] > MAX_ZIP_DIRECTORY:
            raise HTTPException(status_code=413, detail="ZIP directory too large")
        if footer[zipfile._ECD_ENTRIES_TOTAL] > remaining:
            raise HTTPException(status_code=413, detail="Too many ZIP entries")


def _split_upload_text(parser, box: list[str]) -> list[str]:
    """parser.split_hands(text), stripped, empty pieces dropped; text = box.pop() (the only
    reference, released once split). Strips in place so the unstripped pieces are released
    one by one instead of living next to the copies."""
    text = box.pop()
    hands = parser.split_hands(text)
    del text
    for i, h in enumerate(hands):
        hands[i] = h.strip()
    return [h for h in hands if h]


def _parser_name(parser) -> str:
    """The name a worker process finds the parser module under (app.parsers.<name>)."""
    import app.parsers
    name = parser.__name__.rsplit(".", 1)[-1]
    if getattr(app.parsers, name, None) is not parser:
        raise ValueError(f"{parser.__name__} is not a registered parser (app.parsers)")
    return name


def _run_import(
    db: duckdb.DuckDBPyConnection,
    chunks: "Iterator[tuple[list[str], object, int]]",
    total: int,
    workspace_id: int,
    *,
    unsupported: list[str],
    import_source: str | None = None,
    cancel: threading.Event | None = None,
    date_range: tuple | None = None,
    pre_errors: list[str] | None = None,
    additional_errors: int = 0,
    on_batch: "Callable[[dict], None] | None" = None,
    summaries: "Callable[[], Iterable[str]] | None" = None,
) -> dict:
    """The body of every bulk import: dedup, compute, insert, in one transaction (_bulk_write).

    chunks: _chunks() output, (hand texts, parser, source items consumed), read lazily;
    `unsupported` is the list _chunks reports unknown-site items in. Duplicates are found here,
    in the job thread, per chunk (scoped to the workspace) plus the ids seen earlier in this
    import. The rest is computed by app.import_worker.process, in-process or on the import pool
    (app/import_pool.py: big jobs only), and written here batch by batch, in source order.
    date_range: import_date_range() spec; hands outside are counted in out_of_range.
    cancel: checked before each batch; the batch in progress is still written.
    on_batch(state) after each batch (progress). Returns the state: counts, error_details,
    touched player ids / inserted hand ids, timings, workers used. The player pass and hero
    detection (_finalize_writes, scoped to the players written) run in the same transaction,
    so the hands and what is derived from them commit together; the caller announces the
    commit (_announce) and checkpoints. summaries(): tournament summary texts, written first
    in the same transaction (app/tournament_summaries.py; counted in `summaries` /
    `summary_duplicates`, a text that does not parse is an error; the date range does not
    apply to them).
    """
    from app.import_pool import BatchRunner, pool_min_hands
    from app.import_worker import Task

    with_ev = _equity_available()
    from app.clock_db import applied_shifts
    shifts = applied_shifts(db) or None
    st = {
        "imported": 0, "duplicates": 0, "errors": len(pre_errors or ()) + additional_errors,
        "error_details": list(pre_errors or ()), "out_of_range": 0, "processed": 0,
        "cancelled": False, "t_parse": 0.0, "t_stats": 0.0, "t_equity": 0.0, "t_facts": 0.0, "t_db": 0.0,
        "touched": set(), "inserted": [], "heroes": set(), "workers": 0,
        "tournament_hands": 0, "summaries": 0, "summary_duplicates": 0, "replaced": 0,
    }
    existing_ids: set[str] = set()
    refused_ids: set[str] = set()   # stored refused hands a clean copy may replace
    from app.config_sections import hand_repair_enabled
    repair = hand_repair_enabled(db)
    to_parse = [0]  # hands left to parse when the first task is drawn: the pool decision

    def entries():
        seq = 0
        drawn = 0
        for texts, parser, consumed in chunks:
            drawn += consumed
            dups = 0
            task = None
            replace: set[str] = set()
            if texts:
                ids = [parser.extract_hand_id(h) for h in texts]
                stored = _existing_hand_ids(db, ids, workspace_id)
                existing_ids.update(stored)
                refused_ids.update(_refused_hand_ids(db, stored, workspace_id))
                send: list = []
                for h, hid in zip(texts, ids):
                    if hid is None:
                        send.append(None)  # counted as an error, in order, by the worker
                    elif hid in refused_ids and _clean_copy(h, parser):
                        refused_ids.discard(hid)
                        replace.add(hid)
                        send.append(h)
                    elif hid in existing_ids:
                        dups += 1
                    else:
                        existing_ids.add(hid)
                        send.append(h)
                if send:
                    task = Task(seq, send, _parser_name(parser), workspace_id, with_ev,
                                date_range=date_range, shifts=shifts, repair=repair)
                    seq += 1
                    to_parse[0] = len(send) + max(0, total - drawn)
            bad = unsupported[:]
            unsupported.clear()
            yield (consumed, dups, bad, replace), task

    runner = BatchRunner()
    results = runner.run(entries(), use_pool=lambda: to_parse[0] >= pool_min_hands())
    try:
        with _bulk_write(db):
            if summaries is not None:
                from app.tournament_summaries import import_texts
                sst = import_texts(db, workspace_id, summaries())
                st["summaries"] = sst["summaries"]
                st["summary_duplicates"] = sst["summary_duplicates"]
                st["errors"] += len(sst["errors"])
                st["error_details"].extend(sst["errors"])
            while True:
                _check_shutdown()
                if cancel is not None and cancel.is_set():
                    st["cancelled"] = True
                    break
                item = next(results, None)
                if item is None:
                    break
                (consumed, dups, bad, replace), res = item
                st["duplicates"] += dups
                if res is not None:
                    st["errors"] += res.errors
                    st["error_details"].extend(res.error_details[:max(0, 20 - len(st["error_details"]))])
                    st["out_of_range"] += res.out_of_range
                    st["t_parse"] += res.t_parse
                    st["t_stats"] += res.t_stats
                    st["t_equity"] += res.t_money
                    st["t_facts"] += res.t_facts
                    if res.hand_count:
                        t0 = time.perf_counter()
                        # A clean copy replaces its stored refused hand: the old rows go first
                        # (only for copies the worker produced, e.g. not one out of the range)
                        gone = replace & set(res.hands.column("id").to_pylist()) if replace else set()
                        if gone:
                            _delete_hand_rows(db, gone, workspace_id)
                            st["replaced"] += len(gone)
                        dups_left = len(replace) - len(gone)
                        st["duplicates"] += dups_left
                        st["tournament_hands"] += _insert_tables(
                            db, res.hands, res.hp, res.board, facts=res.facts,
                            bets=res.bets, answers=res.answers,
                            import_source=import_source, touched=st["touched"],
                            inserted=st["inserted"], heroes=st["heroes"])
                        st["t_db"] += time.perf_counter() - t0
                        st["imported"] += res.hand_count - len(gone)
                    elif replace:
                        st["duplicates"] += len(replace)
                st["processed"] += consumed
                if bad:
                    st["errors"] += len(bad)
                    st["error_details"].extend(bad)
                st["workers"] = runner.used_workers
                if on_batch is not None:
                    on_batch(st)
            results.close()  # a cancelled job's pool stops before the player pass
            if import_source == "study_sample" and (st["errors"] or st["imported"] != total):
                raise HTTPException(409, "sample_import_failed")
            _finalize_writes(db, workspace_id, st["touched"], st["heroes"])
    finally:
        results.close()  # stops the pool (cancel, failure, shutdown)
    st["workers"] = runner.used_workers
    return st


# ── Import jobs: every streaming import registers one so it can be cancelled ──
_jobs: dict[str, threading.Event] = {}
_jobs_lock = threading.Lock()


def _register_job() -> tuple[str, threading.Event]:
    job_id = uuid.uuid4().hex
    ev = threading.Event()
    with _jobs_lock:
        _jobs[job_id] = ev
    return job_id, ev


def _finish_job(job_id: str) -> None:
    with _jobs_lock:
        _jobs.pop(job_id, None)


def cancel_job(job_id: str) -> bool:
    """Ask a running import to stop after its current batch. False if unknown / finished."""
    with _jobs_lock:
        ev = _jobs.get(job_id)
    if ev is None:
        return False
    ev.set()
    return True


def active_import_jobs() -> int:
    """Streaming imports registered right now (auto-import skips its tick while > 0)."""
    with _jobs_lock:
        return len(_jobs)


@router.post("/import/jobs/{job_id}/cancel", status_code=204)
def cancel_import_job(job_id: str):
    """Cancel a running import. Never touches the DB (no write lock): it only flags the job."""
    if not cancel_job(job_id):
        raise HTTPException(status_code=404, detail="Unknown or finished import job")
    return Response(status_code=204)


def import_date_range(date_from: str | None, date_to: str | None) -> tuple | None:
    """An import's date range as data, (date_from, date_to, day_start_hour), or None for all
    time: the `day_start_hour` app setting is read once here, and the import workers rebuild the
    predicate from it (date_filters.played_at_filter). Raises HTTPException 400 on a bad date."""
    if not date_from and not date_to:
        return None
    from app.app_settings import get_app_settings
    from app.date_filters import played_at_filter
    cur = get_db().cursor()
    try:
        day_start = get_app_settings(cur)["day_start_hour"]
    finally:
        cur.close()
    try:
        played_at_filter(date_from, date_to, day_start)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid date range: {e}")
    return (date_from, date_to, day_start)


def import_date_filter(date_from: str | None, date_to: str | None):
    """played_at predicate for an import's date range (None = all time), with the
    `day_start_hour` app setting applied. Raises HTTPException 400 on a bad date."""
    spec = import_date_range(date_from, date_to)
    if spec is None:
        return None
    from app.date_filters import played_at_filter
    return played_at_filter(*spec)




def _acquire_lock_or_cancel(cancel: threading.Event) -> bool:
    """Wait for the write lock; give up (False) when the job is cancelled meanwhile."""
    lock = db_lock()
    while not lock.acquire(timeout=0.25):
        if cancel.is_set():
            return False
    return True


_STREAM_END = object()


def _job_stream(work: "Callable[[str, threading.Event, Callable[[dict], None]], None]",
                on_end: "Callable[[], None] | None" = None) -> StreamingResponse:
    """NDJSON response for an import job that runs in ONE dedicated worker thread.

    work(job_id, cancel, emit) does the whole import in that thread: it takes the write
    lock, writes, and releases the lock itself (db._lock is an RLock: it must be released
    by the thread that acquired it). emit(dict) queues one NDJSON line. The generator handed
    to StreamingResponse only reads the queue: Starlette runs each next() of a sync
    generator in some threadpool thread (a different one each time, possibly), so the
    generator must never own the lock. The job is registered when the stream starts and
    removed when the worker ends. When the generator is closed early (client disconnect),
    its `finally` sets the job's cancel event: the worker stops after its current batch and
    releases the lock in its own thread.
    """
    cancel = None

    def generate():
        nonlocal cancel
        job_id, cancel = _register_job()
        lines: queue.Queue = queue.Queue()

        def emit(msg: dict) -> None:
            lines.put(json.dumps(msg) + "\n")

        def run() -> None:
            try:
                work(job_id, cancel, emit)
            except Exception as e:
                logging.getLogger(__name__).exception("Import failed, rolled back")
                emit({"type": "error", "message": f"Import failed, nothing was imported: {e}"})
            finally:
                try:
                    if on_end is not None:
                        on_end()  # e.g. delete the spooled uploads
                except Exception:
                    logging.getLogger(__name__).exception("Import cleanup failed")
                _finish_job(job_id)
                lines.put(_STREAM_END)

        try:
            threading.Thread(target=run, name=f"import-{job_id[:8]}", daemon=True).start()
        except BaseException:
            _finish_job(job_id)
            if on_end is not None:
                on_end()
            raise
        try:
            while True:
                line = lines.get()
                if line is _STREAM_END:
                    return
                yield line
        finally:
            cancel.set()  # no-op once the worker is done; stops it when the client went away

    if on_end is None:
        return StreamingResponse(generate(), media_type="application/x-ndjson")

    class UploadResponse(StreamingResponse):
        async def __call__(self, scope, receive, send):
            try:
                await super().__call__(scope, receive, send)
            finally:
                # A disconnect while sending the headers never enters generate().
                if cancel is None:
                    on_end()
                else:
                    cancel.set()  # the worker owns the spool until it stops

    return UploadResponse(generate(), media_type="application/x-ndjson")


def _drain(sources: list) -> "Iterator[tuple[str, object]]":
    """(hand text, parser) items of `sources` ([parser, hands] pairs, in import order), each
    reference dropped as it is handed out: the source lists shrink while the import runs
    instead of holding every hand text until the job ends."""
    for i in range(len(sources)):
        parser, hands = sources[i]
        sources[i] = None
        hands.reverse()
        while hands:
            yield hands.pop(), parser


def _chunks(batches, unsupported: list[str]):
    """(hand texts, parser, source items consumed) chunks of <= BATCH_SIZE hands of one parser.

    One parser per chunk: a new chunk starts at BATCH_SIZE, when the site changes (several
    files from different sites in one upload) and at the end of each source batch (a source
    reading from a database: the import checks for cancel before reading the next one).
    Items whose parser is None (no parser knows the site) are reported in `unsupported` and
    counted in the chunk's consumed count.
    """
    for batch in batches:
        texts: list[str] = []
        parser = None
        consumed = 0
        for text, p in batch:
            consumed += 1
            if p is None:
                first = text.splitlines()[0][:80] if text else ""
                unsupported.append(f"Unsupported site: {first}")
                continue
            if texts and (p is not parser or len(texts) >= BATCH_SIZE):
                yield texts, parser, consumed - 1
                texts, consumed = [], 1
            parser = p
            texts.append(text)
        if texts or consumed:
            yield texts, parser, consumed


def _stream_import(
    all_hands: list[str],
    hand_parsers: list,
    file_count: int,
    workspace_id: int,
    pre_errors: list[str] | None = None,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
) -> StreamingResponse:
    """Import already-split hands, streaming NDJSON (start / progress / done | error).

    hand_parsers[i] is the parser module for all_hands[i]. See _stream_source.
    """
    sources: list = []
    for h, p in zip(all_hands, hand_parsers):
        if sources and sources[-1][0] is p:
            sources[-1][1].append(h)
        else:
            sources.append([p, [h]])
    return _stream_sources(sources, file_count, workspace_id, pre_errors,
                           date_from=date_from, date_to=date_to)


def _stream_sources(
    sources: list,
    file_count: int,
    workspace_id: int,
    pre_errors: list[str] | None = None,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
) -> StreamingResponse:
    """_stream_import for hands grouped as [parser, hands] pairs (in import order). The
    import takes ownership of the lists and empties them as it goes (_drain); the hands
    reach _chunks as one source batch, exactly as one flat list would."""
    total = sum(len(hands) for _, hands in sources)
    return _stream_source(
        lambda: iter([_drain(sources)]) if total else iter(()), total, file_count, workspace_id,
        pre_errors, date_from=date_from, date_to=date_to,
    )


def _stream_source(
    open_batches: "Callable[[], Iterator[list[tuple[str, object]]]]",
    total: int,
    file_count: int,
    workspace_id: int,
    pre_errors: list[str] | None = None,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    on_end: "Callable[[], None] | None" = None,
    import_source: str | None = None,
    additional_errors: int = 0,
    summaries: "Callable[[], Iterable[str]] | None" = None,
) -> StreamingResponse:
    """Import hands from a lazy source, streaming NDJSON (start / progress / done | error).

    Contract: frontend/src/lib/import/types.ts section 1. open_batches() is called in the
    import worker thread (after the start line and once the write lock is held) and yields
    batches of (hand text, parser module or None = unsupported site). The iterator is closed in
    the worker thread. The import checks for cancellation between chunks.
    total: hands in the source, for progress (and the pool decision, see
    _run_import). pre_errors: problems found before parsing (counted as errors). date_from /
    date_to: inclusive ISO dates (day-start hour applied); hands outside are skipped and
    counted in `out_of_range`. Validated here, before streaming (400). The job is registered
    when the stream starts (first line: job_id) and removed when it ends;
    POST /api/import/jobs/{job_id}/cancel (or a client disconnect) stops it after the batch in
    progress (written hands stay, finalisation still runs, done line has cancelled=true).
    summaries(): tournament summary texts of the source, read in the worker thread and
    written before the hands (_run_import); progress and done lines count them in
    `summaries` / `summary_duplicates`.
    """
    pre_errors = list(pre_errors or [])
    date_range = import_date_range(date_from, date_to)

    def _done(t_start, imported, duplicates, errors, out_of_range, cancelled, error_details, extra):
        elapsed = time.perf_counter() - t_start
        hps = imported / elapsed if elapsed > 0 else 0
        return {
            "type": "done",
            "imported": imported,
            "duplicates": duplicates,
            "errors": errors,
            "out_of_range": out_of_range,
            "cancelled": cancelled,
            "error_details": error_details[:20],
            "elapsed_ms": round(elapsed * 1000),
            "hands_per_sec": round(hps),
            **extra,
        }

    def work(job_id: str, cancel: threading.Event, emit) -> None:
        emit({
            "type": "start",
            "job_id": job_id,
            "total": total,
            "total_hands": total,  # pre-M7 field, kept for older clients
            "files": file_count,
        })

        t_start = time.perf_counter()
        if not _acquire_lock_or_cancel(cancel):
            emit(_done(t_start, 0, 0, len(pre_errors) + additional_errors, 0, True, list(pre_errors),
                       {"tournament_hands": 0, "summaries": 0, "summary_duplicates": 0,
                        "replaced": 0}))
            return
        batches = None
        try:
            db = get_db()
            unsupported: list[str] = []
            batches = open_batches()

            def progress(st: dict) -> None:
                # One line per batch (BATCH_SIZE hands)
                elapsed = time.perf_counter() - t_start
                hps = st["imported"] / elapsed if elapsed > 0 else 0
                emit({
                    "type": "progress",
                    "processed": st["processed"],
                    "total": total,
                    "imported": st["imported"],
                    "duplicates": st["duplicates"],
                    "errors": st["errors"],
                    "out_of_range": st["out_of_range"],
                    "tournament_hands": st["tournament_hands"],
                    "summaries": st["summaries"],
                    "summary_duplicates": st["summary_duplicates"],
                    "replaced": st["replaced"],
                    "elapsed_ms": round(elapsed * 1000),
                    "hands_per_sec": round(hps),
                })

            st = _run_import(db, _chunks(batches, unsupported), total, workspace_id,
                             unsupported=unsupported, cancel=cancel, date_range=date_range,
                             pre_errors=pre_errors, additional_errors=additional_errors,
                             on_batch=progress, summaries=summaries, import_source=import_source)
            _announce(workspace_id, st["inserted"], replaced=bool(st["replaced"]))
            _checkpoint_after_bulk(db)
        finally:
            try:
                if batches is not None and hasattr(batches, "close"):
                    batches.close()
            finally:
                reset_import_cache()  # still under the write lock
                db_lock().release()

        emit(_done(t_start, st["imported"], st["duplicates"], st["errors"], st["out_of_range"],
                   st["cancelled"], st["error_details"], {
                       "tournament_hands": st["tournament_hands"],
                       "summaries": st["summaries"],
                       "summary_duplicates": st["summary_duplicates"],
                       "replaced": st["replaced"],
                       # parse / stats / equity: summed over the batches (on the pool: CPU time
                       # of every worker, so more than the wall time); db: this thread
                       "parse_ms": round(st["t_parse"] * 1000),
                       "stats_ms": round(st["t_stats"] * 1000),
                       "equity_ms": round(st["t_equity"] * 1000),
                       "facts_ms": round(st["t_facts"] * 1000),
                       "db_ms": round(st["t_db"] * 1000),
                       "workers": st["workers"],
                   }))

    return _job_stream(work, on_end)




def _existing_hand_ids(db, ids: list[str | None], workspace_id: int) -> set[str]:
    """Which of these hand ids the workspace already has (one Arrow join)."""
    valid = [hid for hid in ids if hid is not None]
    if not valid:
        return set()
    import pyarrow as pa
    pa_ids = pa.table({"id": pa.array(valid, pa.string())})  # noqa: F841 (replacement scan)
    rows = db.execute(
        "SELECT DISTINCT h.id FROM hands h JOIN pa_ids n ON h.id = n.id WHERE h.workspace_id = ?",
        [workspace_id],
    ).fetchall()
    return {r[0] for r in rows}


def _refused_hand_ids(db, ids: "set[str]", workspace_id: int) -> set[str]:
    """Which of these stored hands are refused (`h2n_valid` FALSE: left out of every number,
    docs/specs/H2N-COMPATIBLE-STATS.md 2.1) or read repaired (`text_repair`, app/hand_repair.py). A refused GG hand is almost always one amount
    damaged in that download; another download of it is usually clean (_clean_copy)."""
    if not ids:
        return set()
    import pyarrow as pa
    pa_ids = pa.table({"id": pa.array(sorted(ids), pa.string())})  # noqa: F841 (replacement scan)
    rows = db.execute(
        "SELECT DISTINCT hp.hand_id FROM hand_players hp JOIN pa_ids n ON hp.hand_id = n.id "
        "WHERE hp.workspace_id = ? AND hp.h2n_valid = FALSE "
        "UNION SELECT h.id FROM hands h JOIN pa_ids n ON h.id = n.id "
        "WHERE h.workspace_id = ? AND h.text_repair IS NOT NULL",
        [workspace_id, workspace_id],
    ).fetchall()
    return {r[0] for r in rows}


def _clean_copy(text: str, parser) -> bool:
    """A new copy of a stored refused hand that reads and is not refused: it replaces the
    stored one. Not something Hand2Note does (it keeps the first copy it imported); it picks
    the undamaged text of the same hand, so the hand counts as it was played."""
    from app.h2n import hand_rejection
    try:
        return hand_rejection(parser.parse_hand_history(text)) is None
    except Exception:
        return False


# Side tables keyed by hand_players.id (hp_id): deleted before the hand_players rows they
# reference, everywhere those go (single-hand replace, rebuild, clear; workspace delete in
# api/workspaces._WORKSPACE_TABLES). hp_bet_answers.bet_hp_id names a row of the same hand.
_HP_FACT_TABLES = ("hp_row_facts", "hp_bets", "hp_bet_answers")


def _delete_hand_rows(db, hand_ids: "set[str]", workspace_id: int) -> None:
    """Remove these hands and every row derived from them (a hand being replaced by another
    copy of itself). Notes, tags and marks are keyed by the hand id and stay with it."""
    import pyarrow as pa
    pa_del = pa.table({"id": pa.array(sorted(hand_ids), pa.string())})  # noqa: F841
    for facts_table in _HP_FACT_TABLES:
        db.execute(
            f"DELETE FROM {facts_table} WHERE workspace_id = ? AND hp_id IN (SELECT hp.id FROM "
            "hand_players hp JOIN pa_del d ON hp.hand_id = d.id WHERE hp.workspace_id = ?)",
            [workspace_id, workspace_id])
    for table in ("actions", "board_cards", "hand_players", "hands"):
        col = "id" if table == "hands" else "hand_id"
        db.execute(f"DELETE FROM {table} WHERE workspace_id = ? AND {col} IN (SELECT id FROM pa_del)",
                   [workspace_id])


UPLOAD_CHUNK_BYTES = 1024 * 1024
UPLOAD_TMP_PREFIX = "upload-"
UPLOAD_TMP_MAX_AGE = 6 * 3600  # leftovers of a job that never ended (crash) are swept after this


class _UploadText:
    """One text of an upload that has hands: where it lives (a spooled file, or one member of
    a spooled .zip), its parser and how many hands it splits into (the counting pass), and
    the file / zip member name (tournament summary readers may need it)."""
    __slots__ = ("path", "member", "parser", "count", "name")

    def __init__(self, path: str, member: int | None, parser, count: int, name: str = ""):
        self.path, self.member, self.parser, self.count = path, member, parser, count
        self.name = name


def _sweep_upload_tmp(root: str) -> None:
    """Remove spool directories of jobs that ended abnormally (never normal ones)."""
    try:
        now = time.time()
        for d in os.scandir(root):
            if d.name.startswith(UPLOAD_TMP_PREFIX) and now - d.stat().st_mtime > UPLOAD_TMP_MAX_AGE:
                shutil.rmtree(d.path, ignore_errors=True)
    except OSError:
        pass


def _upload_too_large() -> HTTPException:
    return HTTPException(status_code=413, detail="Upload too large (limit 500 MB uncompressed)")


def _read_spooled_text(item: _UploadText) -> str:
    with open(item.path, "rb") as f:
        return f.read().decode("utf-8", errors="replace")


def _planned_texts(items: list[_UploadText]):
    """Open each archive once per pass, even for thousands of tiny members."""
    for path, group in groupby(items, key=lambda item: item.path):
        first = next(group)
        if first.member is None:
            yield first, [_read_spooled_text(first)]
        else:
            with zipfile.ZipFile(path) as zf:
                for item in chain((first,), group):
                    yield item, [zf.read(zf.infolist()[item.member]).decode("utf-8", errors="replace")]


def _plan_uploads(spooled: list[tuple[str, str]],
                  summaries: "list[_UploadText] | None" = None, *,
                  extra_text_bytes: int = 0) -> tuple[list[_UploadText], int]:
    """The counting pass over spooled uploads [(file name, path)]: one text at a time, decoded, split, counted, dropped.
    Returns (texts with hands, number of texts incl. those without hands). Tournament summary
    texts (app/tournament_summaries.is_summary_text: by file / zip member name and content)
    are appended to `summaries` (parser None, count 0) when it is given."""
    from app.tournament_summaries import is_summary_text
    seen = extra_text_bytes  # marked imports also bring hand histories in JSON
    entries = 0
    items: list[_UploadText] = []
    file_count = 0

    def plan(box: list[str], path: str, member: int | None, name: str = "") -> None:
        # box: the only reference to the text (released once split)
        parser = detect_parser(box[0][:500])
        if parser is None and summaries is not None and is_summary_text(box[0], name):
            box.clear()
            summaries.append(_UploadText(path, member, None, 0, name))
            return
        if parser is not None:
            n = len(_split_upload_text(parser, box))
            if n:
                items.append(_UploadText(path, member, parser, n))

    for fname, path in spooled:
        lname = fname.lower()
        if lname.endswith(".zip"):
            try:
                _check_zip_directory(path, MAX_ZIP_ENTRIES - entries)
                with zipfile.ZipFile(path) as zf:
                    # The footer count can be wrong. Charge the actual directory as well.
                    entries += len(zf.infolist())
                    if entries > MAX_ZIP_ENTRIES:
                        raise HTTPException(status_code=413, detail="Too many ZIP entries")
                    for i, info in enumerate(zf.infolist()):
                        name = info.filename
                        if name.lower().endswith(TEXT_EXTENSIONS) and not name.startswith("__MACOSX"):
                            seen += info.file_size
                            if seen > MAX_UPLOAD_BYTES:
                                raise _upload_too_large()
                            if info.file_size > 1024 * 1024 and \
                                    info.file_size > MAX_ZIP_RATIO * max(info.compress_size, 1):
                                raise HTTPException(status_code=413, detail="ZIP compression ratio too high")
                            if info.flag_bits & 1:
                                raise HTTPException(status_code=400, detail="Encrypted ZIP entry")
                            box = [zf.read(info).decode("utf-8", errors="replace")]
                            file_count += 1
                            plan(box, path, i, name)
            except zipfile.BadZipFile:
                pass
        elif lname.endswith(TEXT_EXTENSIONS):
            seen += os.path.getsize(path)
            if seen > MAX_UPLOAD_BYTES:
                raise _upload_too_large()
            file_count += 1
            plan([_read_spooled_text(_UploadText(path, None, None, 0))], path, None, fname)
    return items, file_count


def _spooled_hands(items: list[_UploadText]) -> "Iterator[tuple[str, object]]":
    """(hand text, parser) of the planned texts in order, reading one text from its spool
    file when its turn comes: the import (and its pool) starts on the first file while the
    rest is still on disk, and only one text's hands are in memory at a time."""
    with closing(_planned_texts(items)) as texts:
        for item, box in texts:
            hands = _split_upload_text(item.parser, box)
            hands.reverse()
            while hands:
                yield hands.pop(), item.parser


def _upload_batches(items):
    with closing(_spooled_hands(items)) as hands:
        yield hands


def _spooled_summaries(items):
    with closing(_planned_texts(items)) as texts:
        for item, box in texts:
            yield box.pop(), item.name


def new_upload_dir():
    root = str(DB_PATH.parent)
    os.makedirs(root, exist_ok=True)
    _sweep_upload_tmp(root)
    return tempfile.TemporaryDirectory(prefix=UPLOAD_TMP_PREFIX, dir=root)


def _prepare_upload(files, root, *, extra_text_bytes=0):
    """Make the job independent of the request's file handles. Run off the event loop."""
    budget = upload_limits.WriteBudget(root, upload_limits.MAX_INCOMING_BYTES)
    size = sum(f.size or 0 for f in files)
    upload_limits.check_size(size, budget.limit)
    upload_limits.check_space(root, size)
    spooled = []
    txt_bytes = extra_text_bytes
    if txt_bytes > MAX_UPLOAD_BYTES:
        raise _upload_too_large()
    for n, f in enumerate(files):
        fname = f.filename or ""
        if not fname.lower().endswith(TEXT_EXTENSIONS + (".zip",)):
            continue
        path = os.path.join(root, f"{n}.upload")
        with open(path, "wb") as out:
            while chunk := f.file.read(UPLOAD_CHUNK_BYTES):
                budget.add(len(chunk))
                if fname.lower().endswith(TEXT_EXTENSIONS):
                    txt_bytes += len(chunk)
                    if txt_bytes > MAX_UPLOAD_BYTES:
                        raise _upload_too_large()
                out.write(chunk)
        spooled.append((fname, path))
    summaries = []
    items, file_count = _plan_uploads(spooled, summaries, extra_text_bytes=extra_text_bytes)
    return items, file_count, summaries


@router.post("/import/files", response_model=ImportResult)
def import_files(files: list[UploadFile] = File(...), workspace_id: int = 1):
    with new_upload_dir() as root:
        items, _, summaries = _prepare_upload(files, root)
        with db_lock(), closing(_upload_batches(items)) as batches:
            return _process_batches(get_db(), batches, sum(i.count for i in items), workspace_id,
                                    lambda: _spooled_summaries(summaries), import_source="upload")


@router.post("/import/files/stream")
def import_files_stream(
    files: list[UploadFile] = File(...),
    workspace_id: int = 1,
    date_from: str | None = None,
    date_to: str | None = None,
):
    spool = new_upload_dir()
    try:
        items, file_count, summaries = _prepare_upload(files, spool.name)
        return _stream_source(
            lambda: _upload_batches(items), sum(i.count for i in items), file_count, workspace_id,
            date_from=date_from, date_to=date_to, on_end=spool.cleanup, import_source="upload",
            summaries=(lambda: _spooled_summaries(summaries)) if summaries else None,
        )
    except BaseException:
        spool.cleanup()
        raise


def import_hand_texts(db, hands: list[tuple[str, object]], workspace_id: int, *,
                      full_finalize: bool = True, import_source: str | None = None) -> dict:
    """Import a small set of (hand_text, parser) without streaming (auto-import: a few
    hands per tick). Caller holds the write lock.

    Same pipeline as file import, always in-process (no pool for a tick): dedup by id within
    the workspace, parse, stats, money (app.import_worker.process), then one transaction
    with the inserts and the finalize writes (full_finalize: the player pass and heroes,
    _finalize_writes; otherwise imported_at and heroes only, _light_writes), then the commit
    is announced (bump_append, and bump_derived after a player pass). Raises on a failed
    insert or finalize (rolled back, nothing written). Returns imported / duplicates / errors
    counts and `touched`, the ids of the players written (auto-import's deferred player pass).
    """
    from app.import_worker import Task, process
    texts = [h for h, _ in hands]
    ids = [p.extract_hand_id(h) for h, p in hands]
    existing_ids = _existing_hand_ids(db, ids, workspace_id)
    with_ev = _equity_available()
    from app.clock_db import applied_shifts
    from app.config_sections import hand_repair_enabled
    shifts = applied_shifts(db) or None
    repair = hand_repair_enabled(db)
    results: list = []
    duplicates = errors = 0
    error_details: list[str] = []
    # Group consecutive hands by parser (one parser per task)
    start = 0
    for i in range(1, len(hands) + 1):
        if i == len(hands) or hands[i][1] is not hands[start][1]:
            send: list = []
            for h, hid in zip(texts[start:i], ids[start:i]):
                if hid is None:
                    send.append(None)
                elif hid in existing_ids:
                    duplicates += 1
                else:
                    existing_ids.add(hid)
                    send.append(h)
            if send:
                res = process(Task(0, send, _parser_name(hands[start][1]), workspace_id, with_ev,
                                   shifts=shifts, repair=repair))
                errors += res.errors
                error_details.extend(res.error_details)
                if res.hand_count:
                    results.append(res)
            start = i
    imported = n_tournament = 0
    touched: set[int] = set()
    inserted: list[str] = []
    heroes: set[int] = set()
    if results:
        db.execute("BEGIN TRANSACTION")
        try:
            for res in results:
                n_tournament += _insert_tables(db, res.hands, res.hp, res.board, facts=res.facts,
                                               bets=res.bets, answers=res.answers,
                                               import_source=import_source, touched=touched,
                                               inserted=inserted, heroes=heroes)
                imported += res.hand_count
            if full_finalize:
                _finalize_writes(db, workspace_id, touched, heroes)
            else:
                _light_writes(db, workspace_id, heroes)
            db.execute("COMMIT")
        except BaseException:
            _rollback(db)
            raise
        _announce(workspace_id, inserted, derived=full_finalize)
        reset_import_cache()
    return {"imported": imported, "duplicates": duplicates, "errors": errors,
            "error_details": error_details[:20], "touched": touched,
            "tournament_hands": n_tournament}


def _process_hands(db, text_contents: list[str], workspace_id: int = 1) -> ImportResult:
    """Process hands from text contents in memory with the streaming
    import's pipeline (_run_import), pool included for big uploads. Texts of an unknown site
    are skipped. Tournament summaries are found by content only (the file names are not
    passed here)."""
    from app.tournament_summaries import is_summary_text
    sources: list = []
    summary_texts: list[str] = []
    for content in text_contents:
        parser = detect_parser(content[:500])
        if parser is None:
            if is_summary_text(content):
                summary_texts.append(content)
            continue
        hands = _split_upload_text(parser, [content])
        if hands:
            sources.append([parser, hands])
    total = sum(len(hands) for _, hands in sources)
    return _process_batches(db, iter([_drain(sources)]), total, workspace_id,
                            (lambda: summary_texts) if summary_texts else None)


def _process_batches(db, batches, total, workspace_id, summaries, *, import_source=None) -> ImportResult:
    unsupported: list[str] = []
    try:
        st = _run_import(db, _chunks(batches, unsupported), total, workspace_id,
                         unsupported=unsupported, summaries=summaries, import_source=import_source)
        _announce(workspace_id, st["inserted"], replaced=bool(st["replaced"]))
        _checkpoint_after_bulk(db)
    finally:
        reset_import_cache()

    return ImportResult(
        imported=st["imported"],
        duplicates=st["duplicates"],
        errors=st["errors"],
        error_details=st["error_details"][:20],
        tournament_hands=st["tournament_hands"],
        summaries=st["summaries"],
        summary_duplicates=st["summary_duplicates"],
        replaced=st["replaced"],
    )




@router.post("/import/rebuild")
async def rebuild_hands():
    """Re-parse all hands from stored raw_text in a background thread.

    Rebuilds ALL workspaces (child rows are deleted globally and recreated
    with the correct workspace_id for each hand).
    Returns immediately. Poll GET /api/health for progress.

    When the only thing out of date is the room time zone shifts (stats current, a shift
    changed in Configuration › Poker Sites), only the hand times are rewritten
    (app/clock_db.relocalize: one SQL pass, no re-parse), with the same status flow.
    """
    import threading
    from app.db import get_rebuild_status, _rebuild_status, rebuild_error_text, STAT_VERSION

    if upload_limits.restoring():
        raise HTTPException(status_code=409, detail="A database restore is running")
    status = get_rebuild_status()
    if status["active"]:
        return {"status": "already_running"}

    from app import config_sections
    cur = get_db().cursor()   # not the shared connection: an import may be using it
    try:
        total = cur.execute("SELECT COUNT(*) FROM hands").fetchall()[0][0]
        row = cur.execute("SELECT value FROM settings WHERE key = 'stat_version'").fetchone()
        times_only = (row is not None and int(row[0]) >= STAT_VERSION
                      and not config_sections.stats_rebuild_required(cur)
                      and config_sections.shifts_rebuild_required(cur))
    finally:
        cur.close()
    if total == 0:
        return {"status": "empty"}

    _rebuild_status["active"] = True
    _rebuild_status["processed"] = 0
    _rebuild_status["total"] = total
    _rebuild_status["error"] = None

    def _bg_rebuild():
        try:
            with db_lock():
                conn = get_db()

                def _on_progress(processed: int, t: int):
                    _rebuild_status["processed"] = processed
                    _rebuild_status["total"] = t

                if times_only:
                    from app.clock_db import relocalize
                    relocalize(conn)
                    _on_progress(total, total)
                    logging.getLogger(__name__).info("Hand times rebuilt for the new room shifts")
                    return

                _run_rebuild_sync(conn, on_progress=_on_progress)

                conn.execute(
                    "INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)",
                    [str(STAT_VERSION)],
                )
                from app.config_sections import store_rebuild_fingerprint
                store_rebuild_fingerprint(conn)
                _rebuild_status["incompatible"] = False
                logging.getLogger(__name__).info("User-triggered rebuild complete")
        except Exception as e:
            logging.getLogger(__name__).exception("Rebuild failed")
            _rebuild_status["error"] = rebuild_error_text(e)
        finally:
            from app import data_generation
            data_generation.bump()
            _rebuild_status["active"] = False

    t = threading.Thread(target=_bg_rebuild, daemon=True, name="user-rebuild")
    t.start()

    return {"status": "started", "total": total}


def _run_rebuild_sync(db, on_progress: 'Callable[[int, int], None] | None' = None) -> None:
    """Synchronous rebuild for auto-upgrade. Called from db.py at startup (lock already held)."""
    total = db.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    if total == 0:
        return

    # Only the order (as Arrow, no Python objects) up front; raw_text is read chunk by chunk
    # (_rebuild_chunks) instead of holding every hand text for the whole rebuild.
    from app.duck import fetch_arrow
    order = fetch_arrow(db, "SELECT id, workspace_id FROM hands ORDER BY played_at ASC, id ASC")
    import pyarrow as pa
    order = order.append_column("pos", pa.array(range(order.num_rows), pa.int64()))

    reset_import_cache()
    with _bulk_write(db):
        # Inside the transaction: if the rebuild fails or the app quits
        # midway, the old rows come back instead of empty stats tables.
        db.execute("DELETE FROM player_classifications")
        db.execute("DELETE FROM actions")
        db.execute("DELETE FROM board_cards")
        for facts_table in _HP_FACT_TABLES:
            db.execute(f"DELETE FROM {facts_table}")
        db.execute("DELETE FROM hand_players")
        # Tournaments: filled again from the re-parsed hands, chunk by chunk
        # (tournaments.upsert_from_rebuild in _insert_tables)
        db.execute("DELETE FROM tournaments")
        # Keep players table intact — player_aliases has FK references, and
        # _resolve_keys looks up the existing players in the DB.
        imported, errors, t_start = _rebuild_rows(db, _rebuild_chunks(db, order), total, on_progress)
        # A worker records individual failures instead of raising. A rebuild
        # replaces all derived rows, so committing even one omission loses data.
        if errors or imported != total:
            raise RuntimeError(
                f"Rebuilt {imported} of {total} hands ({errors} errors). "
                "Previous statistics retained. Check the source hands and retry."
            )
        # Tournament summaries: re-read from their stored texts (no hand reads them)
        from app.tournament_summaries import reparse_all
        reparse_all(db)
        # Every hand's bet facts were written by the current code (FIELD.md §6.6)
        from app.bet_facts_schema import record_version
        record_version(db)

    # Hand times from the re-read played_at_utc, with the configured room shifts
    # (app/clock_db.py); finalize_import below refreshes first / last seen
    from app.clock_db import relocalize
    relocalize(db, finalize=False)
    # Full rebuild: recompute classifications for all workspaces
    finalize_import(db, workspace_id=None)
    _checkpoint_after_bulk(db)
    reset_import_cache()

    elapsed = time.perf_counter() - t_start
    hps = imported / elapsed if elapsed > 0 else 0
    logging.getLogger(__name__).info(
        "Auto-rebuild complete: %d hands in %.1fs (%.0f h/s, %d errors)",
        imported, elapsed, hps, errors,
    )


def _rebuild_chunks(db, order: "pa.Table") -> "Iterator[list[tuple]]":
    """(id, workspace_id, site_id, raw_text) rows in `order`, BATCH_SIZE at a time. Each
    chunk is one join on (id, workspace_id) (unique), read on the rebuild's own connection
    and transaction between its writes (raw_text, id and played_at are never written)."""
    for start in range(0, order.num_rows, BATCH_SIZE):
        pa_chunk = order.slice(start, BATCH_SIZE)  # noqa: F841 (replacement scan)
        yield db.execute(
            "SELECT h.id, h.workspace_id, h.site_id, h.raw_text FROM pa_chunk k "
            "JOIN hands h ON h.id = k.id AND h.workspace_id = k.workspace_id ORDER BY k.pos"
        ).fetchall()


def _rebuild_rows(db, chunks: "Iterator[list[tuple]]", total, on_progress) -> tuple[int, int, float]:
    """Re-derive every chunk of _rebuild_chunks: app.import_worker.process (in-process, or on
    the import pool for >= pool_min_hands() hands), written here in chunk order. Within a
    chunk the rows are grouped by workspace (first appearance), as the rebuild always did:
    hands of several workspaces may be interleaved (the same hand id in ws1 and ws2)."""
    from app.import_pool import BatchRunner, pool_min_hands
    from app.import_worker import Task

    with_ev = _equity_available()
    from app.config_sections import hand_repair_enabled
    repair = hand_repair_enabled(db)
    imported = 0
    errors = 0
    processed = 0
    t_start = time.perf_counter()

    def entries():
        for seq, chunk in enumerate(chunks):
            task = Task(
                seq, [r[3] for r in chunk], None, [r[1] for r in chunk], with_ev,
                rebuild=True, site_ids=[r[2] for r in chunk], repair=repair,
            ) if chunk else None
            yield len(chunk), task

    runner = BatchRunner()
    results = runner.run(entries(), use_pool=lambda: total >= pool_min_hands())
    try:
        ci = 0
        while True:
            _check_shutdown()
            item = next(results, None)
            if item is None:
                break
            n, res = item
            if res is not None:
                errors += res.errors
                if res.hp is not None or res.board is not None or res.rit is not None:
                    _insert_tables(db, None, res.hp, res.board, res.rit, facts=res.facts,
                                   bets=res.bets, answers=res.answers)
                imported += res.hand_count
            processed += n
            if on_progress:
                on_progress(processed, total)
            ci += 1
            if ci % 5 == 0 or processed >= total:
                elapsed = time.perf_counter() - t_start
                hps = imported / elapsed if elapsed > 0 else 0
                logging.getLogger(__name__).info(
                    "Auto-rebuild: %d/%d hands (%.0f h/s, %d workers)",
                    imported, total, hps, runner.used_workers,
                )
    finally:
        results.close()

    return imported, errors, t_start




@router.post("/import/clear")
async def clear_hands(workspace_id: int = 1):
    with db_lock():
        db = get_db()
        # Delete data scoped to workspace
        db.execute(
            "DELETE FROM hand_tags WHERE hand_id IN (SELECT id FROM hands WHERE workspace_id = ?) AND workspace_id = ?",
            [workspace_id, workspace_id],
        )
        db.execute(
            "DELETE FROM hand_notes WHERE hand_id IN (SELECT id FROM hands WHERE workspace_id = ?) AND workspace_id = ?",
            [workspace_id, workspace_id],
        )
        db.execute(
            "DELETE FROM board_cards WHERE hand_id IN (SELECT id FROM hands WHERE workspace_id = ?) AND workspace_id = ?",
            [workspace_id, workspace_id],
        )
        db.execute(
            "DELETE FROM actions WHERE hand_id IN (SELECT id FROM hands WHERE workspace_id = ?) AND workspace_id = ?",
            [workspace_id, workspace_id],
        )
        for facts_table in _HP_FACT_TABLES:
            db.execute(f"DELETE FROM {facts_table} WHERE workspace_id = ?", [workspace_id])
        db.execute(
            "DELETE FROM hand_players WHERE hand_id IN (SELECT id FROM hands WHERE workspace_id = ?) AND workspace_id = ?",
            [workspace_id, workspace_id],
        )
        db.execute("DELETE FROM hands WHERE workspace_id = ?", [workspace_id])
        db.execute("DELETE FROM tournaments WHERE workspace_id = ?", [workspace_id])
        from app.tournament_summaries import delete_workspace as delete_summaries
        delete_summaries(db, workspace_id)
        # Hands of rooms no longer read, kept for export (app/unsupported_hands.py)
        from app import unsupported_hands
        unsupported_hands.delete(db, workspace_id)
        # Players also seen in other workspaces: first/last seen over the hands left. Imports
        # only recompute the players they touch, so this can't wait for the next import.
        _update_first_last_seen(db, "")
        from app.marked_hands import delete_workspace_marks
        delete_workspace_marks(db, workspace_id)
        # Player notes stay; their "From hand" links to the cleared hands go
        from app.player_notes import unlink_workspace
        unlink_workspace(db, workspace_id)
        db.execute("DELETE FROM player_classifications WHERE workspace_id = ?", [workspace_id])
        # Manual hero accounts stay; auto-detected ones go with the hands
        db.execute(
            "DELETE FROM hero_accounts WHERE workspace_id = ? AND source = 'auto'",
            [workspace_id],
        )
        from app.heroes import invalidate_hero_cache
        invalidate_hero_cache(workspace_id)
        reset_import_cache()
        # Auto-import forgets how far it read the watched files: they are read again
        from app import auto_import
        auto_import.forget_workspace(db, workspace_id)
        from app import data_generation, data_version
        data_generation.bump()
        data_version.new_identity(db)
    return {"status": "ok"}


def _export_copy(dest: str) -> None:
    """Write a copy of the open database to `dest` (a new file)."""
    with db_lock():
        if int(duckdb.__version__.split(".")[0]) >= 2:
            # COPY FROM DATABASE into a new file: compacted, in the current storage format, and
            # the live connection stays open (reads go on; writes wait for the lock). DuckDB
            # 1.x can't do this: it copies tables in an order that breaks foreign keys.
            cur = get_db().cursor()
            try:
                db_name = cur.execute("SELECT current_database()").fetchall()[0][0]
                alias = f"ohm_export_{uuid.uuid4().hex[:8]}"
                quoted = dest.replace("'", "''")
                cur.execute(f"ATTACH '{quoted}' AS {alias}")
                try:
                    cur.execute(f'COPY FROM DATABASE "{db_name}" TO {alias}')
                finally:
                    # DETACH checkpoints and closes the file, so it can be read (Windows too)
                    cur.execute(f"DETACH {alias}")
            finally:
                cur.close()
            return
        # 1.x: close (and checkpoint) before copying: on Windows the open DB file can't be read
        # through another handle (WinError 32). Other requests wait on the lock until we reopen.
        close_db()
        try:
            shutil.copy2(str(DB_PATH), dest)
        finally:
            get_db()


@router.get("/import/export")
async def export_database():
    """Export the database as a downloadable .duckdb file."""
    from starlette.concurrency import run_in_threadpool
    tmp_dir = tempfile.mkdtemp(prefix="ohm-export-")
    tmp_path = os.path.join(tmp_dir, "export.duckdb")
    try:
        await run_in_threadpool(_export_copy, tmp_path)
    except BaseException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise

    from datetime import datetime
    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    filename = f"ohm-backup-{timestamp}.duckdb"

    def cleanup():
        shutil.rmtree(tmp_dir, ignore_errors=True)

    from starlette.background import BackgroundTask
    return FileResponse(
        tmp_path,
        media_type="application/octet-stream",
        filename=filename,
        background=BackgroundTask(cleanup),
    )


def _restore_file(path: str) -> int:
    """Validate the upload and install it only if all restore steps succeed."""
    from app import auto_import, config_sections, data_generation, data_version
    from app.db import replace_database
    from app.heroes import invalidate_hero_cache

    try:
        with duckdb.connect(path, read_only=True, config={"enable_external_access": "false"}) as probe:
            if not probe.execute(
                "SELECT 1 FROM duckdb_tables() WHERE schema_name = 'main' AND table_name = 'hands'"
            ).fetchone():
                raise ValueError("Missing hands table")
            count = probe.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    except (ValueError, duckdb.Error) as e:
        raise ValueError(f"Invalid database file: {e}") from e

    # The watcher archives outside db_lock. Drain that part of the tick too.
    with auto_import.tick_lock, db_lock():
        if rebuild_running() or active_import_jobs():
            raise HTTPException(status_code=409, detail="An import or rebuild is running")
        _check_shutdown()
        with replace_database(path) as db:
            config_sections.quarantine_restored_folders(db)
            # A database file cannot prove that its past uploads belong to the
            # current user. Keep the hands usable locally but revoke both kinds of
            # export eligibility, even for a backup from this installation.
            db.execute("UPDATE hands SET import_source = 'restored' "
                       "WHERE import_source IN ('upload', 'study_sample')")
            auto_import.forget_all(db)
            data_version.new_identity(db)
            _check_shutdown()
        reset_import_cache()
        auto_import.reset_state()
        invalidate_hero_cache()
        data_generation.bump()
    return count


@router.post("/import/database")
async def import_database(file: UploadFile = File(...)):
    """Restore a trusted Mimir Poker backup. Stage on the same volume as the live file."""
    budget = upload_limits.WriteBudget(DB_PATH.parent, upload_limits.MAX_BACKUP_BYTES)
    upload_limits.check_size(file.size or 0, budget.limit)
    upload_limits.check_space(DB_PATH.parent, file.size or 0)
    try:
        with restore_upload.stage(DB_PATH) as tmp_path:
            with open(tmp_path, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)) as f:
                while chunk := await file.read(UPLOAD_CHUNK_BYTES):
                    budget.add(len(chunk))
                    f.write(chunk)
                f.flush()
                os.fsync(f.fileno())
            hand_count = await run_in_threadpool(_restore_file, str(tmp_path))
        return {"status": "ok", "hands": hand_count}
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except HTTPException:
        raise
    except Exception as e:
        if isinstance(e, OSError) and e.errno == errno.ENOSPC:
            raise upload_limits.no_space() from e
        raise HTTPException(status_code=500, detail=f"Database import failed: {e}") from e
