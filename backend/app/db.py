import atexit
import contextvars
from contextlib import contextmanager
import duckdb
import logging
import os
import re
import time
import threading
from pathlib import Path

from app.duck import check_version
from app.h2n.columns import H2N_COLUMNS

check_version()

logger = logging.getLogger(__name__)

# Bump this when stat_flags.py or parser logic changes to trigger auto-rebuild.
# 8 (perf/s3-facts): stored facts (h2n_first, h2n_first_put, hp_row_facts), PLAN 3.1/3.2.
# 8 (perf/s3-vshero): hand_players.h2n_vs_opp / h2n_vs_case / h2n_vs_seat (PLAN 3.4, vs-user bits).
# 9: stage-3a merge: both of the above in one version, so DBs written by either branch rebuild.
# 10: Hand2Note's Next Actions / Faced Next rules: h2n_first start group (bits 10-11),
#     hp_row_facts.nf candidates and codes (app/reports/spots.py).
# 11: Action Profit base = Hand2Note's investment in the hand (antes and dead blinds included:
#     HandSeq.dead, h2n_seq format 3, h2n_first_put, hp_row_facts.put); hp_row_facts hit /
#     hit_eh / put stored for every popup row with a hit (stat popup Action Profit).
# 12: Reports stat sets: hp_row_facts.pot / pot_same / pot_next / fpot and
#     hand_players.h2n_first_pot (Average Pot Size), hand_players.h2n_ag_br / h2n_ag_c (the
#     Reports' Ag., Hand2Note's hand aggression).
# 13: Hand2Note's money rules per room: PokerStars blind posts / per-pot collected lines,
#     PartyPoker per-pot wins lines, PartyPoker and Winamax in the returned-bet reconciliation
#     (no PartyPoker excess fix of our own: a per-pot amount for a pot the rebuilt bank lacks,
#     like PartyPoker's unmatched all-in excess, is left out of collected, as Hand2Note leaves it
#     out of the won bank), iPoker cash-outs, rule E, rule C, the WPN fix,
#     the Winamax dead small blind; sitting-out seats dropped; bb columns, hands.bb_amount and
#     stakes from the main blind in every room; hands.is_cashout = a cash-out amount not 0.
# 14: hand_players.h2n_won_from_ref (what the player won from his reference seat's player:
#     Hand2Note's Won From User, money.winnings_by_opponent).
# 15: room time zones (app/clock.py): hands.played_at_utc, played_at = the computer's local
#     time of it plus the room's time zone shift (PokerStars / partypoker / Winamax converted
#     from their stated zone); the PokerStars rake table switch dated in UTC.
# 16: tournament hands of the other rooms (Tournaments 4): iPoker tournament sessions, which
#     earlier versions stored as cash hands (stakes $0/$0, chips read as dollars), become
#     tournament hands (hands.session_type / tournament_id, `tournaments`); hand_players.t_*
#     (the result a tournament hand states) filled for stored tournament hands.
# 17: hand_players.h2n_allin_street (the street of Hand2Note's almost-all-in effective stack: the Reports' all-in
#     step); a collected amount above the total pot by <= a cent per board is taken off the first
#     collector's first per-pot amount (as Hand2Note does), not the last.
# 18: Hand2Note 4.1.261's rules for GG (h2n_valid, money): hands with blinds it refuses are
#     refused; a preflop amount below the main blind is lifted to it and a raise to exactly the
#     amount to call is a call (the money uses those amounts); a raise below the minimum raise
#     and a bet below the main blind are refused.
# 19: GG "split raises" (a raise line read as a call: it ends exactly at the amount to call)
#     that make Hand2Note 4.1.261 leave the hand out of every stat are refused
#     (h2n_valid FALSE; app.h2n.sequence.build_sequence).
# 20: the matcher's V#1 matches Hand2Note 4.1.261's results: on each street the first action
#     that fits a V#1 filter action binds it for every start of the row (the vs. Missed C-Bet
#     rows); the GG
#     "Cash Drop to Pot" is in the pot of the action sequence (h2n_seq FORMAT_VERSION 4): the
#     stored pots (h2n_first_pot, hp_row_facts pot / fpot) and the bet-size buckets in % of pot.
# 21: hand values (hand_players.hv_<street>) on the streets run out after an all-in when the board
#     reached the river (as Hand2Note shows it: categories up to the player's last seen street,
#     the hand's last dealt street unless he folded); the Reports' Hand Strength, Flop / Turn /
#     River Hand and the hand list's Hand Value count them.
# 22: hand_players.hvm_<street>: every board's hand-value category as a bitmask (run it twice);
#     the Flop / Turn / River Hand rows and the hand-value filters match any board.
# 23: GGPoker header times are read as UTC, as Hand2Note 4.1.261 shows them (were the computer's
#     local time; the rebuild re-reads hands.played_at_utc from the header and moves played_at
#     by the computer's UTC offset); hands.played_at_shifted_utc (the UTC start plus the room's
#     shift: the Day of Week / Month of Year / Month / Year splits' clock, as Hand2Note's).
# 24: hand-value pairs on a double-paired turn / river board follow what Hand2Note 4.1.261
#     shows (the board's two pairs played by the hand are no pair: river Missed Trash;
#     one hole card pairing a board whose second pair is deuces is a pair, not Two Pairs+).
# 25: popup Bet Sizes buckets as Hand2Note 4.1.261 (Call / Fold vs. 0.6-0.75 pot added, <= 0.6
#     ends at 0.599; new bucket ids appended) and the river Boards list (Busted Flush Draw, order).
# 26: per-player money and hand values as Hand2Note 4.1.261 counts them: a GG cash-out player
#     who also collected from the pot gets collected + "Receives Cashout" (won, rake); a player's
#     later straddle replaces his earlier blind post instead of adding to it; a cash-out's
#     negative rake share is 0; all-in EV counts every pot of a multi-pot hand, a lost river
#     side pot included; a 2s that doesn't play is not in the hand (hand-value categories).
# 27: stored Faced Next codes (hp_row_facts `nf` / `fpot`) as Hand2Note's next-action filter:
#     a row on the street after the hit reads past the hit street's actions (Villains Check,
#     Flop after a preflop raise), Villain 3-Bet only after a raise with no non-fold action
#     before it.
# 28: the Reports' Ag. counts (hand_players.h2n_ag_br / h2n_ag_c) skip a call after which no
#     raise was possible (an all-in for less after his own full bet, sequence NO_REOPEN).
# 29: new bit values for the action flags in the stored sequence (hand_players.h2n_seq, seqcodec
#     FORMAT_VERSION 5); no number changes, the rebuild rewrites the stored sequences.
# 30: the Reports rows RC01 / RC02 / RC03 / RM01 / RC07 / RC08 (h2n_post_opp / h2n_post_case
#     bits 40-45, hp_row_facts rows 55-60): Hand2Note's report stats and quick actions
#     Continuation Bet Flop, 2nd Barrel Turn, 3rd Barrel, Missed / Call / Raise Continuation
#     Bet Flop (no first-raise condition; the barrels without a preflop part, a flop raise
#     allowed); the sequence's CB action flag (a bet by the hand's last bettor or raiser, the
#     continuation bet Hand2Note's Reports count).
# 31: hand_players.h2n_start and h2n_pot (app/h2n/spot_facts.py): per seat, the Faced Next
#     hand-start row, the first raiser's position, heads-up, stacks against the first raise
#     faced; the pot type, role, place on the flop and opponent. No number changes.
# 32: hands.limit_bb = the table's big blind as the parser reads it, and hands.stakes from the
#     parser again: a blind post that sets another main blind (a damaged GG post, "NL $124" at
#     $0.02/$0.05) no longer labels, filters or groups the hand as another stake. bb values
#     still divide by the main blind (hands.bb_amount); no stat number changes.
# 33: hand_players.line_preflop / line_flop / line_turn / line_river (app/h2n/lines.py): every
#     seat's canonical line per street, for the spot map's line levels (our own, not checked
#     against Hand2Note). No number changes.
# 34: the action sequence, hand values, money, spot rows, popup records and tournament heads
#     re-implemented; the rebuild re-derives every stored column with them. What can move:
#     a few turn straight-draw hand values, PokerStars street rake (published tables, rounded
#     half to even), per-player rake in whole cents, Won From User netted over the pots, and
#     GG / 888 / partypoker tournament names, buy-ins and freeroll flags.
# 35: Recompute pot awards and street hand values together with the revised evaluators.
# 36: Re-read tournament hands and summaries with separate rebuy and re-entry counts.
# 37: Refresh stat definitions, bet-size distributions and tournament data together.
# 38: Store the single-raised-pot fold separately and refresh hand strength and reply counts.
# 39: Rebuild ante pots, returns, equity, forced-hand flags, steal responses and player samples.
# 40: New hand strength categories and price bands change stored category IDs and masks.
# 41: Recompute recorded decisions and faced squeeze opportunities.
STAT_VERSION = 41

_data_dir = os.environ.get("OHM_DATA_DIR")
if _data_dir:
    DB_PATH = Path(_data_dir) / "poker.duckdb"
else:
    DB_PATH = Path(__file__).parent.parent.parent / "data" / "poker.duckdb"

_conn: duckdb.DuckDBPyConnection | None = None
# Reentrant: write paths hold the lock and then call close_db()/get_db(),
# which take it again.
_lock = threading.RLock()
# Set when the app is quitting. Long write loops (import, rebuild) check it
# between batches and roll back so the DB can be closed cleanly.
_shutdown_event = threading.Event()
# Set if startup had to move a corrupt WAL aside (surfaced via /api/health).
_wal_recovery: dict | None = None
_request_cursors: contextvars.ContextVar[list | None] = contextvars.ContextVar(
    '_request_cursors', default=None
)

# Background rebuild state (shared with health endpoint). `error` holds why the last background
# rebuild failed ("<ExceptionType>: <message>"), cleared when the next one starts.
_rebuild_status: dict = {"active": False, "processed": 0, "total": 0, "error": None}


def rebuild_error_text(exc: BaseException) -> str:
    """How a failed background rebuild is reported (GET /api/health `rebuild_error`)."""
    return f"{type(exc).__name__}: {exc}"[:300]


# DuckDB's buffer pool cap. Measured DuckDB memory (duckdb_memory()) stays far below it:
# ~220 MB peak for the heaviest reads at 214k hands (raw_text scans, window over every
# hand_players row), ~160 MB during a 60k rebuild, and those reads run unchanged at 512 MB.
# The pool is mostly evictable block cache, so 2 GB is ~10x headroom (room for 1M hands)
# while bounding DuckDB's share of a 16 GB machine to half the former 4 GB. Spills go to
# DuckDB's default temp directory next to the database file. Override with
# OHM_DUCKDB_MEMORY_LIMIT (e.g. "4GB") and OHM_DUCKDB_THREADS (default: all cores).
DEFAULT_MEMORY_LIMIT = "2GB"
_SIZE_RE = re.compile(r"^\s*\d+(\.\d+)?\s*(B|KB|MB|GB|TB|KIB|MIB|GIB|TIB)\s*$", re.IGNORECASE)


def duckdb_limits() -> dict[str, str]:
    """The SET values get_db() applies: memory_limit always, threads only if overridden."""
    limits = {"memory_limit": DEFAULT_MEMORY_LIMIT}
    mem = os.environ.get("OHM_DUCKDB_MEMORY_LIMIT", "").strip()
    if mem:
        if _SIZE_RE.match(mem):
            limits["memory_limit"] = mem.replace(" ", "")
        else:
            logger.warning("Ignoring OHM_DUCKDB_MEMORY_LIMIT=%r (expected e.g. 2GB)", mem)
    threads = os.environ.get("OHM_DUCKDB_THREADS", "").strip()
    if threads:
        if threads.isdigit() and int(threads) > 0:
            limits["threads"] = str(int(threads))
        else:
            logger.warning("Ignoring OHM_DUCKDB_THREADS=%r (expected a positive integer)", threads)
    return limits


def _apply_duckdb_limits(conn: duckdb.DuckDBPyConnection) -> None:
    for name, value in duckdb_limits().items():
        conn.execute(f"SET {name} = '{value}'")


def _pending_restore() -> Path:
    # The marker IS the checkpointed original. Until it becomes .bak the new file
    # has not passed startup, watcher reset and CHECKPOINT.
    return DB_PATH.with_name(DB_PATH.name + ".restore-pending")


def _recover_restore() -> None:
    from app import storage_format
    pending = _pending_restore()
    if not pending.exists():
        return
    logger.warning("Rolling back an unfinished database restore")
    # A WAL left by the candidate must never be replayed against the original.
    _wal_path().unlink(missing_ok=True)
    storage_format._fsync_dir(DB_PATH.parent)
    os.replace(pending, DB_PATH)
    storage_format._fsync_dir(DB_PATH.parent)


def _open_database() -> duckdb.DuckDBPyConnection:
    """Caller holds _lock. Keep the connection private until initialization succeeds."""
    from app import clock_db, data_version, storage_format, unsupported_hands
    storage_format.convert_if_needed(DB_PATH)
    new_file = not DB_PATH.exists()
    if new_file and _pending_restore().exists():
        raise RuntimeError("The uploaded database disappeared during conversion")
    conn = _connect_with_recovery()
    try:
        # After the file lock is ours, before startup needs more disk space.
        from app import restore_upload
        restore_upload.clean_abandoned(DB_PATH)
        _apply_duckdb_limits(conn)
        init_schema(conn, new_file=new_file)
        data_version.on_open(conn)
        if clock_db.pop_startup_change():
            # Hands were re-timed before the data version was loaded.
            data_version.note_change()
        if unsupported_hands.pop_startup_change():
            data_version.note_change()
        atexit.register(close_db)
        return conn
    except BaseException:
        conn.close()
        raise


def get_db() -> duckdb.DuckDBPyConnection:
    global _conn
    if _conn is None:
        with _lock:
            if _conn is None:
                DB_PATH.parent.mkdir(parents=True, exist_ok=True)
                _recover_restore()
                _conn = _open_database()
    return _conn


@contextmanager
def replace_database(path: str):
    """Install a same-directory upload. Recover the original on error or next launch."""
    from app import storage_format
    global _conn
    with _lock:
        get_db().execute("CHECKPOINT")
        previous_status = get_rebuild_status()
        if previous_status["active"]:
            raise RuntimeError("A database rebuild is running")
        close_db()
        pending = _pending_restore()
        candidate = None
        try:
            if _wal_path().exists():
                raise RuntimeError("The current database still has outstanding writes")
            os.replace(DB_PATH, pending)
            storage_format._fsync_dir(DB_PATH.parent)
            os.replace(path, DB_PATH)
            candidate = _open_database()
            yield candidate
            candidate.execute("CHECKPOINT")
            storage_format._fsync_dir(DB_PATH.parent)
            os.replace(pending, DB_PATH.with_name(DB_PATH.name + ".bak"))
        except BaseException:
            if candidate is not None:
                candidate.close()
            _rebuild_status.update(previous_status)
            get_db()  # also handles a failed rename before the marker existed
            raise
        _conn = candidate
        try:
            storage_format._fsync_dir(DB_PATH.parent)
        except OSError:
            # The rename committed. Reporting a failed restore now would be misleading.
            logger.exception("Could not flush the directory after restoring the database")


def _wal_path() -> Path:
    return DB_PATH.with_name(DB_PATH.name + ".wal")


def _is_wal_replay_error(e: Exception) -> bool:
    return "WAL" in str(e) and _wal_path().exists()


def _quarantine_wal(e: Exception) -> None:
    """Move a WAL that DuckDB can't replay out of the way (never delete it).

    Changes since the last checkpoint are lost, but the database opens again.
    The file is kept next to the DB so it can be inspected or recovered later.
    """
    global _wal_recovery
    wal = _wal_path()
    dest = wal.with_name(f"{wal.name}.corrupt-{time.strftime('%Y%m%d-%H%M%S')}")
    wal.rename(dest)
    _wal_recovery = {"quarantined_wal": str(dest), "error": str(e)[:500]}
    logger.error("WAL replay failed (%s). Moved WAL to %s and retrying.", e, dest)


def _connect_with_recovery() -> duckdb.DuckDBPyConnection:
    quarantined = False
    lock_retries = 0
    while True:
        try:
            return duckdb.connect(str(DB_PATH))
        except duckdb.Error as e:
            # A crash or kill mid-write can leave a WAL that fails to replay
            # (IOException or InternalException depending on the damage).
            # Without this, every later launch fails the same way.
            if not quarantined and _is_wal_replay_error(e):
                _quarantine_wal(e)
                quarantined = True
                continue
            # Lock held by another process (e.g. previous backend still exiting)
            if isinstance(e, duckdb.IOException) and lock_retries < 9:
                lock_retries += 1
                time.sleep(1)
                continue
            raise


def get_wal_recovery() -> dict | None:
    return _wal_recovery


def request_shutdown() -> None:
    _shutdown_event.set()


def shutdown_requested() -> bool:
    return _shutdown_event.is_set()


def get_read_cursor() -> duckdb.DuckDBPyConnection:
    """Return a new cursor for read-only queries (no lock needed).

    DuckDB supports concurrent reads via separate cursors on the same
    connection, so read-only endpoints can run in parallel.
    Cursors are tracked per-request and closed by cleanup_request_cursors().
    """
    cursor = get_db().cursor()
    cursors = _request_cursors.get(None)
    if cursors is not None:
        cursors.append(cursor)
    return cursor


def init_request_cursors() -> contextvars.Token:
    """Call at the start of a request to enable cursor tracking; pass the returned token to
    cleanup_request_cursors() once the response has been sent completely."""
    return _request_cursors.set([])


def cleanup_request_cursors(token: contextvars.Token | None = None) -> None:
    """Close all read cursors opened during this request."""
    cursors = _request_cursors.get(None)
    if cursors:
        for c in list(cursors):
            try:
                c.close()
            except Exception:
                pass
        cursors.clear()
    if token is not None:
        _request_cursors.reset(token)
    else:
        _request_cursors.set(None)


def db_lock() -> threading.RLock:
    """Return the lock that must be held during write operations."""
    return _lock


def get_hero_player_id(db, workspace_id: int = 1) -> int | None:
    """Active hero player ID of a workspace (see app/heroes.py), used by all endpoints."""
    from app.heroes import resolve_hero
    ref = resolve_hero(db, workspace_id)
    return ref.player_id if ref else None


def get_hero_username(db, workspace_id: int = 1) -> str:
    """Active hero username of a workspace; 'Hero' when there is none."""
    from app.heroes import resolve_hero
    ref = resolve_hero(db, workspace_id)
    return ref.username if ref else "Hero"


def close_db():
    global _conn
    with _lock:
        if _conn is not None:
            try:
                from app import data_version
                data_version.on_close(_conn)
            except Exception:
                logger.exception("Storing the data version on close failed")
            try:
                # Flush the WAL into the DB file so a later hard kill
                # can't leave anything to replay.
                _conn.execute("CHECKPOINT")
            except Exception:
                logger.exception("CHECKPOINT on close failed")
            try:
                _conn.close()
            except Exception:
                pass
            _conn = None


_COLUMNS_SQL = (
    "SELECT table_name, column_name FROM duckdb_columns() "
    "WHERE database_name = current_database() AND schema_name = current_schema()"
)


class _ColumnCatalog:
    """Column names per table, read with one catalog query.

    Startup used to probe `duckdb_columns()` once per migrated column (~55 probes, ~28 ms at
    20k and 214k alike). A snapshot answers every probe; it is re-read when a table it has
    never seen is asked about (created after the snapshot). Migrations that recreate a table
    keep its columns (CREATE TABLE AS SELECT *), so a known table's column set stays valid.
    """

    def __init__(self, conn) -> None:
        self.conn = conn
        self._cols: dict[str, set[str]] | None = None

    def _load(self) -> None:
        cols: dict[str, set[str]] = {}
        for table, column in self.conn.execute(_COLUMNS_SQL).fetchall():
            cols.setdefault(table, set()).add(column)
        self._cols = cols

    def has(self, table: str, column: str) -> bool:
        if self._cols is None or table not in self._cols:
            self._load()
        return column in self._cols.get(table, ())

    def added(self, table: str, column: str) -> None:
        if self._cols is not None:
            self._cols.setdefault(table, set()).add(column)

    def columns(self, table: str) -> frozenset[str]:
        """The table's column names (empty when it doesn't exist)."""
        if self._cols is None or table not in self._cols:
            self._load()
        return frozenset(self._cols.get(table, ()))

    def forget(self, table: str) -> None:
        """A migration dropped and recreated `table` with other columns: read it again."""
        if self._cols is not None:
            self._cols.pop(table, None)


# The snapshot of the init_schema() run in progress (None outside it).
_column_catalog: contextvars.ContextVar[_ColumnCatalog | None] = contextvars.ContextVar(
    "_column_catalog", default=None
)


def _catalog_for(conn) -> _ColumnCatalog:
    """The init_schema() snapshot when `conn` is the connection it runs on, else a fresh one."""
    catalog = _column_catalog.get()
    if catalog is None or catalog.conn is not conn:
        catalog = _ColumnCatalog(conn)
    return catalog


def table_columns(conn, table: str) -> frozenset[str]:
    """Column names of `table` (empty set when missing). Inside init_schema() answered by its one
    catalog snapshot, so schema modules (app/bet_facts_schema.py, ...) add no catalog read."""
    return _catalog_for(conn).columns(table)


def forget_table_columns(conn, table: str) -> None:
    """Tell init_schema()'s snapshot that `table` was recreated with another column set."""
    catalog = _column_catalog.get()
    if catalog is not None and catalog.conn is conn:
        catalog.forget(table)


def _add_column_if_missing(
    conn: duckdb.DuckDBPyConnection, table: str, column: str, ddl: str,
) -> None:
    """ALTER TABLE ADD COLUMN only when needed, instead of catching the error
    (a failed statement aborts the surrounding transaction, if there is one).
    `IF NOT EXISTS` keeps it safe even if the snapshot missed a column added meanwhile."""
    catalog = _catalog_for(conn)
    if not catalog.has(table, column):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {ddl}")
        catalog.added(table, column)


def init_schema(conn: duckdb.DuckDBPyConnection, *, new_file: bool = False) -> None:
    """Create the schema and run the idempotent migrations (one catalog read for all
    column checks, see _ColumnCatalog)."""
    token = _column_catalog.set(_ColumnCatalog(conn))
    try:
        _init_schema(conn, new_file=new_file)
    finally:
        _column_catalog.reset(token)


def _init_schema(conn: duckdb.DuckDBPyConnection, *, new_file: bool) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sites (
            id INTEGER PRIMARY KEY,
            name VARCHAR NOT NULL,
            code VARCHAR NOT NULL UNIQUE
        )
    """)
    conn.execute("""
        INSERT OR IGNORE INTO sites VALUES (1, 'GGPoker', 'GG')
    """)
    conn.execute("INSERT OR IGNORE INTO sites VALUES (2, 'PokerStars', 'PS')")
    conn.execute("INSERT OR IGNORE INTO sites VALUES (3, '888poker', '888')")
    conn.execute("INSERT OR IGNORE INTO sites VALUES (4, 'WPN', 'WPN')")
    conn.execute("INSERT OR IGNORE INTO sites VALUES (5, 'Winamax', 'WMX')")
    # iPoker: no longer read (no parser); the row and its id stay (app/unsupported_hands.py)
    conn.execute("INSERT OR IGNORE INTO sites VALUES (6, 'iPoker', 'IP')")
    conn.execute("INSERT OR IGNORE INTO sites VALUES (7, 'partypoker', 'PP')")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS players (
            id INTEGER PRIMARY KEY,
            site_id INTEGER REFERENCES sites(id),
            username VARCHAR NOT NULL,
            notes TEXT,
            color_tag VARCHAR,
            first_seen TIMESTAMP,
            last_seen TIMESTAMP,
            UNIQUE(site_id, username)
        )
    """)
    conn.execute("""
        CREATE SEQUENCE IF NOT EXISTS seq_players START 1
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hands (
            id VARCHAR PRIMARY KEY,
            site_id INTEGER REFERENCES sites(id),
            played_at TIMESTAMP NOT NULL,
            game_type VARCHAR NOT NULL,
            game_mode VARCHAR NOT NULL DEFAULT '',
            stakes VARCHAR NOT NULL,
            sb_amount DECIMAL NOT NULL,
            bb_amount DECIMAL NOT NULL,
            table_name VARCHAR,
            table_size INTEGER,
            button_seat INTEGER,
            raw_text TEXT,
            cash_drop_received DECIMAL DEFAULT 0,
            rit_boards INTEGER NOT NULL DEFAULT 1,
            is_cashout BOOLEAN NOT NULL DEFAULT FALSE,
            forced_ante_all_in BOOLEAN NOT NULL DEFAULT FALSE,
            imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            played_at_utc TIMESTAMP,
            played_at_shifted_utc TIMESTAMP
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hand_players (
            id INTEGER PRIMARY KEY,
            hand_id VARCHAR ,
            player_id INTEGER REFERENCES players(id),
            seat INTEGER NOT NULL,
            position VARCHAR NOT NULL,
            stack DECIMAL,
            stack_bb DECIMAL,
            card1 VARCHAR,
            card2 VARCHAR,
            won DECIMAL DEFAULT 0,
            won_bb DECIMAL DEFAULT 0,
            rake DECIMAL DEFAULT 0,
            rake_bb DECIMAL DEFAULT 0,
            jackpot DECIMAL DEFAULT 0,
            jackpot_bb DECIMAL DEFAULT 0,

            vpip BOOLEAN DEFAULT FALSE,
            pfr BOOLEAN DEFAULT FALSE,
            three_bet BOOLEAN DEFAULT FALSE,
            three_bet_opp BOOLEAN DEFAULT FALSE,
            three_bet_opp_ip BOOLEAN,
            four_bet BOOLEAN DEFAULT FALSE,
            four_bet_opp BOOLEAN DEFAULT FALSE,
            fold_to_3bet BOOLEAN,
            fold_to_4bet BOOLEAN,
            open_raise BOOLEAN DEFAULT FALSE,
            open_raise_opp BOOLEAN DEFAULT FALSE,
            call_open_raise BOOLEAN DEFAULT FALSE,
            call_open_raise_opp BOOLEAN DEFAULT FALSE,
            limp BOOLEAN DEFAULT FALSE,
            squeeze BOOLEAN DEFAULT FALSE,
            five_bet BOOLEAN DEFAULT FALSE,

            steal_attempted BOOLEAN DEFAULT FALSE,
            faced_steal BOOLEAN DEFAULT FALSE,
            fold_to_steal BOOLEAN,
            call_steal BOOLEAN,
            three_bet_vs_steal BOOLEAN,

            saw_flop BOOLEAN DEFAULT FALSE,
            saw_turn BOOLEAN DEFAULT FALSE,
            saw_river BOOLEAN DEFAULT FALSE,
            went_to_showdown BOOLEAN DEFAULT FALSE,
            won_at_showdown BOOLEAN,

            cbet_flop BOOLEAN,
            cbet_flop_opp BOOLEAN DEFAULT FALSE,
            cbet_turn BOOLEAN,
            cbet_turn_opp BOOLEAN DEFAULT FALSE,
            cbet_river BOOLEAN,
            cbet_river_opp BOOLEAN DEFAULT FALSE,
            fold_to_cbet_flop BOOLEAN,
            fold_to_cbet_turn BOOLEAN,
            fold_to_cbet_river BOOLEAN,

            missed_cbet_flop BOOLEAN DEFAULT FALSE,
            missed_cbet_turn BOOLEAN DEFAULT FALSE,

            donk_bet_flop BOOLEAN,
            donk_bet_turn BOOLEAN,
            donk_bet_river BOOLEAN,

            -- All-in EV (equals won_bb for non-all-in hands)
            all_in_ev_bb DECIMAL DEFAULT 0,

            -- Aggression counts per street
            flop_bets INTEGER DEFAULT 0,
            flop_raises INTEGER DEFAULT 0,
            flop_calls INTEGER DEFAULT 0,
            flop_checks INTEGER DEFAULT 0,
            flop_folds INTEGER DEFAULT 0,
            turn_bets INTEGER DEFAULT 0,
            turn_raises INTEGER DEFAULT 0,
            turn_calls INTEGER DEFAULT 0,
            turn_checks INTEGER DEFAULT 0,
            turn_folds INTEGER DEFAULT 0,
            river_bets INTEGER DEFAULT 0,
            river_raises INTEGER DEFAULT 0,
            river_calls INTEGER DEFAULT 0,
            river_checks INTEGER DEFAULT 0,
            river_folds INTEGER DEFAULT 0,

            -- Opportunity flags
            steal_opp BOOLEAN DEFAULT FALSE,
            donk_bet_flop_opp BOOLEAN DEFAULT FALSE,
            donk_bet_turn_opp BOOLEAN DEFAULT FALSE,
            donk_bet_river_opp BOOLEAN DEFAULT FALSE,
            squeeze_opp BOOLEAN DEFAULT FALSE,
            five_bet_opp BOOLEAN DEFAULT FALSE,

            -- Extended stats (limp-fold, 4bet-fold, call-4bet, pot type, cbet response, vs missed cbet)
            limp_fold BOOLEAN DEFAULT FALSE,
            four_bet_fold BOOLEAN,
            call_4bet BOOLEAN DEFAULT FALSE,
            is_3bet_pot BOOLEAN DEFAULT FALSE,
            call_cbet_flop BOOLEAN,
            raise_cbet_flop BOOLEAN,
            vs_missed_cbet_flop_opp BOOLEAN DEFAULT FALSE,
            preflop_allin_raise BOOLEAN DEFAULT FALSE,
            preflop_allin_call BOOLEAN DEFAULT FALSE,
            postflop_ip BOOLEAN,

            -- BB Defense / Iso Raise / Fold to Squeeze
            bb_defense BOOLEAN,
            bb_defense_opp BOOLEAN DEFAULT FALSE,
            iso_raise BOOLEAN DEFAULT FALSE,
            iso_raise_opp BOOLEAN DEFAULT FALSE,
            faced_squeeze BOOLEAN DEFAULT FALSE,
            fold_to_squeeze BOOLEAN

            -- H2N columns (h2n_pos, h2n_*_opp/case bitmasks, is_winner, hv_*)
            -- are added below from app.h2n.columns.H2N_COLUMNS
        )
    """)
    conn.execute("""
        CREATE SEQUENCE IF NOT EXISTS seq_hand_players START 1
    """)
    # Stored per-hand facts of the players with known hole cards (app/hand_facts.py,
    # app/h2n/CONTRACT.md "Stored facts"): one row per (hand_players row, popup row with an
    # opportunity) + row 255 (first preflop decision). Written by the import with the
    # hand_players rows, deleted with them; a rebuild rewrites it.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hp_row_facts (
            hp_id BIGINT NOT NULL,
            workspace_id INTEGER NOT NULL,
            row_id UTINYINT NOT NULL,
            code UTINYINT NOT NULL,
            rec_lo UBIGINT,
            rec_hi UBIGINT,
            size_case UINTEGER,
            size_opp UINTEGER,
            hit USMALLINT,
            hit_eh UTINYINT,
            put DOUBLE,
            nf UBIGINT,
            put_same DOUBLE,
            put_next DOUBLE,
            pot DOUBLE,
            pot_same DOUBLE,
            pot_next DOUBLE,
            fpot DOUBLE[]
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS actions (
            id INTEGER PRIMARY KEY,
            hand_id VARCHAR ,
            player_id INTEGER REFERENCES players(id),
            street VARCHAR NOT NULL,
            action_order INTEGER NOT NULL,
            action_type VARCHAR NOT NULL,
            amount DECIMAL,
            amount_bb DECIMAL,
            is_all_in BOOLEAN DEFAULT FALSE
        )
    """)
    conn.execute("""
        CREATE SEQUENCE IF NOT EXISTS seq_actions START 1
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS board_cards (
            hand_id VARCHAR ,
            street VARCHAR NOT NULL,
            card VARCHAR NOT NULL,
            card_order INTEGER NOT NULL,
            board_number INTEGER NOT NULL DEFAULT 1
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS settings (
            key VARCHAR PRIMARY KEY,
            value VARCHAR NOT NULL
        )
    """)
    if new_file:
        # Before the first fingerprint. Existing files can have no saved game_types at all.
        from app.config_sections import SIX_MAX_DEFAULT_KEY
        conn.execute("INSERT OR IGNORE INTO settings VALUES (?, '1')", [SIX_MAX_DEFAULT_KEY])
    # Auto-import per-file read state (app/auto_import.py): bytes consumed so far, per
    # target workspace (pre-workspace-key tables are migrated in _migrate_auto_import_files)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS auto_import_files (
            workspace_id INTEGER NOT NULL,
            path VARCHAR NOT NULL,
            size BIGINT NOT NULL,
            mtime DOUBLE NOT NULL,
            "offset" BIGINT NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (workspace_id, path)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hand_tags (
            hand_id VARCHAR ,
            tag VARCHAR NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (hand_id, tag)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hand_notes (
            hand_id VARCHAR PRIMARY KEY ,
            note TEXT NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_classifications (
            player_id INTEGER NOT NULL,
            workspace_id INTEGER NOT NULL DEFAULT 1,
            player_type VARCHAR NOT NULL DEFAULT 'UNK',
            PRIMARY KEY (player_id, workspace_id)
        )
    """)
    # Seed hero settings only for pre-workspace databases (new DBs get them via workspace)
    migrated = conn.execute(
        "SELECT 1 FROM settings WHERE key = 'workspace_migration'"
    ).fetchone()
    if not migrated:
        conn.execute("""
            INSERT OR IGNORE INTO settings VALUES ('hero_username', 'Hero')
        """)
        conn.execute("""
            INSERT OR IGNORE INTO settings VALUES ('hero_site', 'GG')
        """)

    # Migrations for existing databases
    for col, default in [
        ("all_in_ev_bb", "DECIMAL DEFAULT 0"),
        ("open_raise_opp", "BOOLEAN DEFAULT FALSE"),
        ("flop_checks", "INTEGER DEFAULT 0"),
        ("flop_folds", "INTEGER DEFAULT 0"),
        ("turn_checks", "INTEGER DEFAULT 0"),
        ("turn_folds", "INTEGER DEFAULT 0"),
        ("river_checks", "INTEGER DEFAULT 0"),
        ("river_folds", "INTEGER DEFAULT 0"),
        ("steal_opp", "BOOLEAN DEFAULT FALSE"),
        ("donk_bet_flop_opp", "BOOLEAN DEFAULT FALSE"),
        ("donk_bet_turn_opp", "BOOLEAN DEFAULT FALSE"),
        ("donk_bet_river_opp", "BOOLEAN DEFAULT FALSE"),
        ("squeeze_opp", "BOOLEAN DEFAULT FALSE"),
        ("five_bet_opp", "BOOLEAN DEFAULT FALSE"),
        ("jackpot", "DECIMAL DEFAULT 0"),
        ("jackpot_bb", "DECIMAL DEFAULT 0"),
        ("limp_fold", "BOOLEAN DEFAULT FALSE"),
        ("four_bet_fold", "BOOLEAN"),
        ("call_4bet", "BOOLEAN DEFAULT FALSE"),
        ("is_3bet_pot", "BOOLEAN DEFAULT FALSE"),
        ("call_cbet_flop", "BOOLEAN"),
        ("raise_cbet_flop", "BOOLEAN"),
        ("vs_missed_cbet_flop_opp", "BOOLEAN DEFAULT FALSE"),
        ("preflop_allin_raise", "BOOLEAN DEFAULT FALSE"),
        ("preflop_allin_call", "BOOLEAN DEFAULT FALSE"),
        ("postflop_ip", "BOOLEAN"),
        ("call_open_raise_opp", "BOOLEAN DEFAULT FALSE"),
        ("three_bet_opp_ip", "BOOLEAN"),
        ("bb_defense", "BOOLEAN"),
        ("bb_defense_opp", "BOOLEAN DEFAULT FALSE"),
        ("iso_raise", "BOOLEAN DEFAULT FALSE"),
        ("iso_raise_opp", "BOOLEAN DEFAULT FALSE"),
        ("faced_squeeze", "BOOLEAN DEFAULT FALSE"),
        ("fold_to_squeeze", "BOOLEAN"),
        ("pot_type", "VARCHAR DEFAULT 'SRP'"),
        ("is_multiway", "BOOLEAN DEFAULT FALSE"),
    ]:
        _add_column_if_missing(conn, "hand_players", col, default)

    # H2N-compatible columns (contract: app/h2n/CONTRACT.md)
    for col, ddl, _ in H2N_COLUMNS:
        _add_column_if_missing(conn, "hand_players", col, ddl)
    # Stored facts added with STAT_VERSION 12 (Reports Average Pot Size)
    for col, ddl in (("pot", "DOUBLE"), ("pot_same", "DOUBLE"), ("pot_next", "DOUBLE"),
                     ("fpot", "DOUBLE[]")):
        _add_column_if_missing(conn, "hp_row_facts", col, ddl)

    # Migrations for hands table
    for col, default in [
        ("cash_drop_received", "DECIMAL DEFAULT 0"),
        ("game_mode", "VARCHAR DEFAULT ''"),
        ("rit_boards", "INTEGER DEFAULT 1"),
        ("is_cashout", "BOOLEAN DEFAULT FALSE"),
        ("forced_ante_all_in", "BOOLEAN DEFAULT FALSE"),
        # UTC start (app/clock.py); NULL on rows of older versions until the STAT_VERSION 15
        # rebuild fills it
        ("played_at_utc", "TIMESTAMP"),
        # played_at_utc + the room's time zone shift (app/clock.py: Hand2Note's start time in UTC,
        # the Day of Week / Month / Year splits' clock); NULL on older rows until the
        # STAT_VERSION 23 rebuild fills it (readers fall back to played_at)
        ("played_at_shifted_utc", "TIMESTAMP"),
        # Session type (cash / tournament, as Hand2Note splits them): 'cash' or 'tournament'. A tournament
        # hand's stakes, blinds, stacks and actions are chips. tournament_id is NULL iff
        # cash; tournament_level / ante NULL for cash or when not printed. Every hand
        # reader of a cash screen filters on it (app/session_scope.py).
        ("session_type", "VARCHAR DEFAULT 'cash'"),
        ("tournament_id", "BIGINT"),
        ("tournament_level", "SMALLINT"),
        ("ante", "DECIMAL(18,3)"),
        # What a damaged GG hand was read as (app/hand_repair.py, setting hand_repair); NULL =
        # read as downloaded. raw_text always keeps the downloaded text.
        ("text_repair", "VARCHAR"),
        # The table's big blind as the parser reads it (stakes label, Results rows, the `game`
        # step); bb_amount stays the main blind every bb value divides by. NULL until the
        # STAT_VERSION 32 rebuild: readers fall back to bb_amount.
        ("limit_bb", "DECIMAL(18,3)"),
        # Ingestion path, never inferred from file names, rooms or existing history.
        # NULL on older rows. Rebuilds update facts without changing this value.
        ("import_source", "VARCHAR"),
    ]:
        _add_column_if_missing(conn, "hands", col, default)
    # hand_players copy of the session type (readers of hand_players alone filter without a
    # join; equal to hands.session_type = 'tournament', tests/test_tournaments.py) and a
    # tournament row's result in chips (NULL for cash; won / rake / jackpot stay 0 there).
    for col, ddl in (("is_tournament", "BOOLEAN DEFAULT FALSE"), ("won_chips", "DOUBLE"),
                     ("won_ev_chips", "DOUBLE")):
        _add_column_if_missing(conn, "hand_players", col, ddl)
    # The tournament result a tournament hand states for the player (ParsedHand.
    # tournament_results): place, prize,
    # bounty won, rebuy / add-on paid, money in the buy-in currency. NULL when the hand says
    # nothing about the player (cash, GG, most tournament hands). Read by
    # app/tournament_results.py (place / prize from the latest hand stating one, summed bounty /
    # rebuy / add-on).
    for col, ddl in (("t_place", "SMALLINT"), ("t_won", "DECIMAL(18,2)"),
                     ("t_bounty_won", "DECIMAL(18,2)"), ("t_rebuy", "DECIMAL(18,2)"),
                     ("t_addon", "DECIMAL(18,2)")):
        _add_column_if_missing(conn, "hand_players", col, ddl)
    _ensure_tournaments(conn)
    _ensure_tournament_summaries(conn)

    # Migration for board_cards table
    _add_column_if_missing(conn, "board_cards", "board_number", "INTEGER DEFAULT 1")

    # Backfill game_mode: RC* hands → Fast Fold, everything else → ''
    try:
        conn.execute("""
            UPDATE hands SET game_mode = 'Fast Fold'
            WHERE game_mode != 'Fast Fold' AND id LIKE 'RC%'
        """)
        conn.execute("""
            UPDATE hands SET game_mode = ''
            WHERE game_mode NOT IN ('', 'Fast Fold')
        """)
    except Exception:
        pass

    # Non-unique indexes on the big tables are gone: DuckDB plans its
    # analytical scans and joins without them (zonemaps + hash joins; point lookups measured
    # the same at 214k hands), while every insert, delete and checkpoint paid to maintain and
    # serialize them (46% of the used blocks at 20k hands). Dropping is idempotent; the
    # unique indexes (uq_hands_workspace_id, uq_hand_tags, uq_hand_notes) stay.
    for name in (
        "idx_hands_played_at", "idx_hands_stakes", "idx_hands_game_mode", "idx_h_played_stakes",
        "idx_hands_workspace", "idx_hands_workspace_played",
        "idx_hp_hand_id", "idx_hp_player_id", "idx_hp_position",
        "idx_hp_player_hand", "idx_hp_hand_player", "idx_hp_player_position",
        "idx_actions_hand_id", "idx_board_cards_hand_id",
        "idx_hand_tags_hand_id", "idx_hand_tags_tag",
    ):
        conn.execute(f"DROP INDEX IF EXISTS {name}")

    # Sync sequences to max existing IDs (prevents collisions after restart)
    for table, seq in [
        ("players", "seq_players"),
        ("hand_players", "seq_hand_players"),
        ("actions", "seq_actions"),
    ]:
        max_id = conn.execute(f"SELECT COALESCE(MAX(id), 0) FROM {table}").fetchone()[0]
        if max_id > 0:
            conn.execute(f"DROP SEQUENCE IF EXISTS {seq}")
            conn.execute(f"CREATE SEQUENCE {seq} START {max_id + 1}")

    # Workspace migration
    _migrate_to_workspaces(conn)

    # Player identities migration
    _migrate_to_identities(conn)

    # Remove analysis_views (feature removed)
    conn.execute("DROP TABLE IF EXISTS analysis_views")
    conn.execute("DROP SEQUENCE IF EXISTS seq_views")
    conn.execute("DELETE FROM settings WHERE key = 'views_migration'")

    # Allow same hand ID across workspaces (needed for composite key migration)
    _migrate_hands_composite_key(conn)

    # Add workspace_id to child tables for workspace-scoped JOINs
    _migrate_child_workspace_id(conn)

    # Fix duplicated child rows from incorrect workspace_id backfill
    _fix_child_workspace_duplicates(conn)

    # Fix hand_tags and hand_notes missed by the original dedup fix
    _fix_child_workspace_duplicates_v2(conn)

    # Add workspace_id to player_classifications for workspace-scoped classification
    _migrate_player_classifications_workspace(conn)

    # One tag per (workspace, hand, tag), one note per (workspace, hand)
    _ensure_tag_note_keys(conn)

    # Hero accounts (manual + auto-detected); backfills existing databases
    _ensure_hero_accounts(conn)

    # Field tab (docs/specs/FIELD.md): stored bet facts (hp_bets / hp_bet_answers; the
    # hand_players.h2n_bets column comes with the H2N columns above), dated player notes,
    # the classification count columns the cohorts and marker rules read
    from app.bet_facts_schema import ensure_schema as _ensure_bet_facts
    from app.player_notes import ensure_schema as _ensure_player_notes
    from app.player_markers import ensure_schema as _ensure_classification_counts
    _ensure_bet_facts(conn)
    _ensure_player_notes(conn)
    _ensure_classification_counts(conn)

    # Configuration sections: reg classification, alias flags, rebuild fingerprint
    _migrate_config_sections(conn)
    # Auto-import file states keyed by (workspace, path)
    _migrate_auto_import_files(conn)
    # Tag catalogue + marked hands; one-time migration from hand_tags (needs heroes)
    from app.marked_hands import ensure_schema as _ensure_marked_hands
    _ensure_marked_hands(conn)
    # Hands of rooms no longer read (iPoker) out of the stats, once, before a rebuild could
    # meet them (no parser can re-read their text): app/unsupported_hands.py
    from app import unsupported_hands
    unsupported_hands.ensure_schema(conn)
    unsupported_hands.move_unsupported(conn)

    _migrate_stars_stakes(conn)

    # Check stat version — trigger rebuild if outdated
    _check_stat_version(conn)
    # One-time Field migrations, each in its own transaction (FIELD.md §14.2, §14.4): the
    # Extras note text becomes an undated legacy note; the classification counts are filled
    # once (skipped while a rebuild is pending: its finalize writes them)
    from app.player_notes import migrate_legacy_notes
    from app.player_markers import backfill_counts_if_needed
    migrate_legacy_notes(conn)
    backfill_counts_if_needed(conn)
    # Hand times on the computer's current zone (app/clock_db.py); a pending rebuild does it
    if not _rebuild_status["active"]:
        from app.clock_db import check_local_zone
        check_local_zone(conn)


def _migrate_stars_stakes(conn: duckdb.DuckDBPyConnection) -> None:
    """Correct PokerStars cash stake labels without changing money or rebuilding facts.

    Only replace the two dollar signs in an old normalized label. The original
    header remains available for a rebuild. A successful change must invalidate
    any persisted response that grouped hands or filtered on the old label.
    """
    from app import data_version
    from app.session_scope import H_CASH

    key = "ps_cash_stakes_currency_v1"
    if conn.execute("SELECT 1 FROM settings WHERE key = ?", [key]).fetchone():
        return
    conn.execute("BEGIN TRANSACTION")
    try:
        # As in the parser, examine the stakes in the first line only. A player's
        # name or tournament title elsewhere in the file is not a currency.
        label = "split_part(split_part(split_part(h.raw_text, chr(10), 1), '(', 2), ')', 1)"
        changed = conn.execute(f"""
            UPDATE hands AS h
            SET stakes = replace(h.stakes, '$',
                CASE WHEN regexp_matches({label}, '€|EUR') THEN '€' ELSE '£' END)
            WHERE h.site_id = 2 AND {H_CASH} AND h.stakes LIKE '$%/$%'
              AND regexp_matches({label}, '€|EUR|£|GBP')
        """).fetchone()[0]
        if changed:
            # The next data_version.on_open sees no matching session and gives
            # this database a new identity, even if the process exits here.
            conn.execute("DELETE FROM settings WHERE key = ?", [data_version.SESSION_KEY])
        conn.execute("INSERT INTO settings VALUES (?, '1')", [key])
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def _migrate_to_workspaces(conn: duckdb.DuckDBPyConnection) -> None:
    """Create workspaces + checkpoints tables and migrate existing data.

    Idempotent — checks the 'workspace_migration' setting key before running.
    Moves hero_username/hero_site from settings into the default workspace row.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'workspace_migration'"
    ).fetchone()
    if row is not None:
        # Already migrated — ensure tables exist (e.g. fresh DB that set the flag)
        return

    logger.info("Running workspace migration...")

    # 1. Create workspaces table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS workspaces (
            id INTEGER PRIMARY KEY,
            name VARCHAR NOT NULL UNIQUE,
            hero_username VARCHAR NOT NULL DEFAULT 'Hero',
            hero_site VARCHAR NOT NULL DEFAULT 'GG',
            description TEXT,
            color VARCHAR,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("CREATE SEQUENCE IF NOT EXISTS seq_workspaces START 2")

    # 2. Read existing hero settings
    hero_row = conn.execute(
        "SELECT value FROM settings WHERE key = 'hero_username'"
    ).fetchone()
    hero_username = hero_row[0] if hero_row else 'Hero'

    site_row = conn.execute(
        "SELECT value FROM settings WHERE key = 'hero_site'"
    ).fetchone()
    hero_site = site_row[0] if site_row else 'GG'

    # 3. Insert default workspace (id=1)
    conn.execute(
        "INSERT OR IGNORE INTO workspaces (id, name, hero_username, hero_site) "
        "VALUES (1, 'My Game', ?, ?)",
        [hero_username, hero_site],
    )

    # 4. Add workspace_id column to hands table
    _add_column_if_missing(conn, "hands", "workspace_id", "INTEGER DEFAULT 1")

    # 5. Backfill any NULL workspace_id values
    conn.execute("UPDATE hands SET workspace_id = 1 WHERE workspace_id IS NULL")

    # 6. Create indexes on hands.workspace_id
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_hands_workspace_id ON hands(workspace_id, id)"
    )

    # 7. Create checkpoints table
    conn.execute("""
        CREATE TABLE IF NOT EXISTS checkpoints (
            id INTEGER PRIMARY KEY,
            workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
            name VARCHAR NOT NULL,
            checkpoint_at TIMESTAMP NOT NULL,
            note TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("CREATE SEQUENCE IF NOT EXISTS seq_checkpoints START 1")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_checkpoints_workspace ON checkpoints(workspace_id)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_checkpoints_at ON checkpoints(workspace_id, checkpoint_at)"
    )

    # 8. Remove hero settings from settings table (now in workspaces)
    conn.execute("DELETE FROM settings WHERE key IN ('hero_username', 'hero_site')")

    # 9. Mark migration as complete
    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('workspace_migration', '1')"
    )

    logger.info("Workspace migration complete.")


def _migrate_to_identities(conn: duckdb.DuckDBPyConnection) -> None:
    """Create player_identities + player_aliases tables.

    Idempotent — checks the 'identities_migration' setting key before running.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'identities_migration'"
    ).fetchone()
    if row is not None:
        return

    logger.info("Running identities migration...")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_identities (
            id INTEGER PRIMARY KEY,
            display_name VARCHAR NOT NULL,
            notes TEXT,
            color VARCHAR,
            tags VARCHAR DEFAULT '[]',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("CREATE SEQUENCE IF NOT EXISTS seq_identities START 1")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS player_aliases (
            id INTEGER PRIMARY KEY,
            identity_id INTEGER NOT NULL REFERENCES player_identities(id),
            workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
            player_id INTEGER NOT NULL REFERENCES players(id),
            UNIQUE(workspace_id, player_id)
        )
    """)
    conn.execute("CREATE SEQUENCE IF NOT EXISTS seq_aliases START 1")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_aliases_identity ON player_aliases(identity_id)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_aliases_player ON player_aliases(player_id)"
    )

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('identities_migration', '1')"
    )
    logger.info("Identities migration complete.")


def _migrate_child_workspace_id(conn: duckdb.DuckDBPyConnection) -> None:
    """Add workspace_id to child tables so JOINs are workspace-scoped.

    Without this, hand_players JOIN hands ON hand_id crosses workspace
    boundaries when the same hand exists in multiple workspaces.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'child_workspace_id'"
    ).fetchone()
    if row is not None:
        return

    logger.info("Adding workspace_id to child tables...")

    for table in ("hand_players", "actions", "board_cards", "hand_tags", "hand_notes"):
        _add_column_if_missing(conn, table, "workspace_id", "INTEGER")

        # Backfill from hands table
        conn.execute(f"""
            UPDATE {table} SET workspace_id = (
                SELECT MIN(h.workspace_id) FROM hands h WHERE h.id = {table}.hand_id
            )
            WHERE workspace_id IS NULL
        """)

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('child_workspace_id', '1')"
    )
    logger.info("Child table workspace_id migration complete.")


def _fix_child_workspace_duplicates(conn: duckdb.DuckDBPyConnection) -> None:
    """Fix child rows that were all assigned to workspace 1 by the backfill.

    The _migrate_child_workspace_id backfill used MIN(h.workspace_id) which
    set ALL child rows to workspace_id=1, even those belonging to workspace 2+.
    For each hand existing in N workspaces, child tables have N× rows all in ws1.

    Fix: use ROW_NUMBER to identify duplicate rows per natural key and reassign
    the Nth copy to the Nth workspace (ordered by row id).
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'fix_child_ws_dups'"
    ).fetchone()
    if row is not None:
        return

    # Find hands that exist in multiple workspaces
    multi_ws = conn.execute("""
        SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1
    """).fetchall()
    if not multi_ws:
        conn.execute(
            "INSERT OR REPLACE INTO settings VALUES ('fix_child_ws_dups', '1')"
        )
        return

    logger.info("Fixing %d hands with duplicated child rows across workspaces...", len(multi_ws))

    # Build ordered workspace list per hand_id
    ws_map = conn.execute("""
        SELECT id, workspace_id FROM hands
        WHERE id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        ORDER BY id, workspace_id
    """).fetchall()
    # hand_id → [ws1, ws2, ...]  (ordered)
    hand_ws: dict[str, list[int]] = {}
    for hid, wid in ws_map:
        hand_ws.setdefault(hid, []).append(wid)

    # Fix hand_players: partition by (hand_id, seat), order by id
    # Row N gets workspace = Nth workspace for that hand
    dup_hp = conn.execute("""
        SELECT hp.id, hp.hand_id,
               ROW_NUMBER() OVER (PARTITION BY hp.hand_id, hp.seat ORDER BY hp.id) as rn
        FROM hand_players hp
        WHERE hp.workspace_id = 1
          AND hp.hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
    """).fetchall()

    hp_updates: dict[int, list[int]] = {}  # workspace_id → [hp.id, ...]
    for hp_id, hid, rn in dup_hp:
        ws_list = hand_ws.get(hid, [1])
        target_ws = ws_list[rn - 1] if rn <= len(ws_list) else ws_list[-1]
        if target_ws != 1:
            hp_updates.setdefault(target_ws, []).append(hp_id)

    for ws_id, ids in hp_updates.items():
        # Batch update in chunks
        for i in range(0, len(ids), 500):
            chunk = ids[i:i + 500]
            ph = ",".join(str(x) for x in chunk)
            conn.execute(f"UPDATE hand_players SET workspace_id = {ws_id} WHERE id IN ({ph})")
    logger.info("  Fixed %d hand_players rows", sum(len(v) for v in hp_updates.values()))

    # Fix board_cards (no id column — use delete+reinsert approach):
    # 1. Deduplicate: keep one row per natural key in workspace 1
    # 2. Insert copies for each additional workspace
    multi_hand_ids = list(hand_ws.keys())
    if multi_hand_ids:
        # Collect distinct board data for these hands
        bc_data = conn.execute("""
            SELECT DISTINCT hand_id, street, card, card_order, board_number
            FROM board_cards
            WHERE workspace_id = 1
              AND hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
            ORDER BY hand_id, board_number, card_order
        """).fetchall()

        # Delete all board_cards for these hands (both original and duplicates)
        conn.execute("""
            DELETE FROM board_cards
            WHERE hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        """)

        # Re-insert with correct workspace_ids — one copy per workspace
        bc_count = 0
        for hid, street, card, card_order, board_number in bc_data:
            for ws_id in hand_ws.get(hid, [1]):
                conn.execute(
                    "INSERT INTO board_cards (hand_id, street, card, card_order, board_number, workspace_id) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    [hid, street, card, card_order, board_number, ws_id],
                )
                if ws_id != 1:
                    bc_count += 1
        logger.info("  Fixed board_cards: reinserted for %d non-ws1 rows", bc_count)

    # Fix actions (has id column, same approach as hand_players)
    dup_act = conn.execute("""
        SELECT a.id, a.hand_id,
               ROW_NUMBER() OVER (
                   PARTITION BY a.hand_id, a.action_order ORDER BY a.id
               ) as rn
        FROM actions a
        WHERE a.workspace_id = 1
          AND a.hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
    """).fetchall()

    act_updates: dict[int, list[int]] = {}
    for act_id, hid, rn in dup_act:
        ws_list = hand_ws.get(hid, [1])
        target_ws = ws_list[rn - 1] if rn <= len(ws_list) else ws_list[-1]
        if target_ws != 1:
            act_updates.setdefault(target_ws, []).append(act_id)

    for ws_id, ids in act_updates.items():
        for i in range(0, len(ids), 500):
            chunk = ids[i:i + 500]
            ph = ",".join(str(x) for x in chunk)
            conn.execute(f"UPDATE actions SET workspace_id = {ws_id} WHERE id IN ({ph})")
    logger.info("  Fixed %d actions rows", sum(len(v) for v in act_updates.values()))

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('fix_child_ws_dups', '1')"
    )
    logger.info("Child workspace duplicate fix complete.")


def _fix_child_workspace_duplicates_v2(conn: duckdb.DuckDBPyConnection) -> None:
    """Fix hand_tags and hand_notes that were missed by the original dedup fix.

    The original _fix_child_workspace_duplicates only corrected hand_players,
    board_cards, and actions. Tags and notes for hands in workspace 2+ remain
    stranded with workspace_id=1.

    Both hand_tags and hand_notes lack an id column, so we use the
    delete+reinsert approach (same as board_cards in the original fix).
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'fix_child_ws_dups_v2'"
    ).fetchone()
    if row is not None:
        return

    # Find hands that exist in multiple workspaces
    multi_ws = conn.execute("""
        SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1
    """).fetchall()
    if not multi_ws:
        conn.execute(
            "INSERT OR REPLACE INTO settings VALUES ('fix_child_ws_dups_v2', '1')"
        )
        return

    logger.info("Fixing %d hands with duplicated hand_tags/hand_notes across workspaces...", len(multi_ws))

    # Build ordered workspace list per hand_id
    ws_map = conn.execute("""
        SELECT id, workspace_id FROM hands
        WHERE id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        ORDER BY id, workspace_id
    """).fetchall()
    hand_ws: dict[str, list[int]] = {}
    for hid, wid in ws_map:
        hand_ws.setdefault(hid, []).append(wid)

    # Fix hand_tags (no id column — delete+reinsert approach, same as board_cards)
    tag_data = conn.execute("""
        SELECT DISTINCT hand_id, tag, created_at
        FROM hand_tags
        WHERE workspace_id = 1
          AND hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        ORDER BY hand_id, tag
    """).fetchall()

    if tag_data:
        conn.execute("""
            DELETE FROM hand_tags
            WHERE hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        """)

        tag_count = 0
        for hid, tag, created_at in tag_data:
            for ws_id in hand_ws.get(hid, [1]):
                conn.execute(
                    "INSERT INTO hand_tags (hand_id, tag, created_at, workspace_id) "
                    "VALUES (?, ?, ?, ?)",
                    [hid, tag, created_at, ws_id],
                )
                if ws_id != 1:
                    tag_count += 1
        logger.info("  Fixed hand_tags: reinserted for %d non-ws1 rows", tag_count)

    # Fix hand_notes (no id column — delete+reinsert approach)
    note_data = conn.execute("""
        SELECT DISTINCT hand_id, note, updated_at
        FROM hand_notes
        WHERE workspace_id = 1
          AND hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        ORDER BY hand_id
    """).fetchall()

    if note_data:
        conn.execute("""
            DELETE FROM hand_notes
            WHERE hand_id IN (SELECT id FROM hands GROUP BY id HAVING COUNT(DISTINCT workspace_id) > 1)
        """)

        note_count = 0
        for hid, note, updated_at in note_data:
            for ws_id in hand_ws.get(hid, [1]):
                conn.execute(
                    "INSERT INTO hand_notes (hand_id, note, updated_at, workspace_id) "
                    "VALUES (?, ?, ?, ?)",
                    [hid, note, updated_at, ws_id],
                )
                if ws_id != 1:
                    note_count += 1
        logger.info("  Fixed hand_notes: reinserted for %d non-ws1 rows", note_count)

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('fix_child_ws_dups_v2', '1')"
    )
    logger.info("Child workspace duplicate fix v2 (tags+notes) complete.")


def _migrate_player_classifications_workspace(conn: duckdb.DuckDBPyConnection) -> None:
    """Add workspace_id to player_classifications for workspace-scoped classification.

    Recreates the table with (player_id, workspace_id) composite PK.
    Existing rows get workspace_id=1. After migration, batch_update_player_types
    will recompute per-workspace classifications.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'pc_workspace_migration'"
    ).fetchone()
    if row is not None:
        return

    logger.info("Migrating player_classifications to workspace-scoped schema...")

    # Check if old schema (no workspace_id column)
    cols = conn.execute(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_name = 'player_classifications'"
    ).fetchall()
    col_names = {c[0] for c in cols}

    if "workspace_id" not in col_names:
        # Recreate table with new schema (DuckDB can't add to PK)
        conn.execute(
            "CREATE TABLE _pc_tmp AS "
            "SELECT player_id, 1 AS workspace_id, player_type "
            "FROM player_classifications"
        )
        conn.execute("DROP TABLE player_classifications")
        conn.execute("""
            CREATE TABLE player_classifications (
                player_id INTEGER NOT NULL,
                workspace_id INTEGER NOT NULL DEFAULT 1,
                player_type VARCHAR NOT NULL DEFAULT 'UNK',
                PRIMARY KEY (player_id, workspace_id)
            )
        """)
        conn.execute(
            "INSERT INTO player_classifications "
            "SELECT player_id, workspace_id, player_type FROM _pc_tmp"
        )
        conn.execute("DROP TABLE _pc_tmp")

        # Duplicate classifications for each workspace that has hands
        workspace_ids = conn.execute(
            "SELECT DISTINCT workspace_id FROM hands WHERE workspace_id != 1"
        ).fetchall()
        for (ws_id,) in workspace_ids:
            conn.execute(
                "INSERT OR IGNORE INTO player_classifications (player_id, workspace_id, player_type) "
                "SELECT player_id, ?, player_type FROM player_classifications WHERE workspace_id = 1",
                [ws_id],
            )

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('pc_workspace_migration', '1')"
    )
    logger.info("Player classifications workspace migration complete.")


def _migrate_hands_composite_key(conn: duckdb.DuckDBPyConnection) -> None:
    """Change hands PK from (id) to unique(workspace_id, id).

    This allows the same hand to exist in multiple workspaces.
    Recreates the table via CREATE TABLE AS SELECT (drops the single-column PK),
    then adds a composite unique index.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'hands_composite_key'"
    ).fetchone()
    if row is not None:
        return

    logger.info("Migrating hands table to composite key (workspace_id, id)...")

    # DuckDB doesn't support ALTER TABLE DROP CONSTRAINT, so we must
    # recreate child tables (without FK) to release the hands PK dependency.
    for child in ("hand_players", "actions", "board_cards", "hand_tags", "hand_notes"):
        conn.execute(f"CREATE TABLE _{child}_tmp AS SELECT * FROM {child}")
        conn.execute(f"DROP TABLE {child}")
        conn.execute(f"ALTER TABLE _{child}_tmp RENAME TO {child}")

    conn.execute("DROP TABLE IF EXISTS _hands_tmp")
    conn.execute("CREATE TABLE _hands_tmp AS SELECT * FROM hands")
    conn.execute("DROP TABLE hands")
    conn.execute("ALTER TABLE _hands_tmp RENAME TO hands")

    # Recreate the unique key (table recreation wiped it)
    conn.execute("CREATE UNIQUE INDEX uq_hands_workspace_id ON hands(workspace_id, id)")

    conn.execute(
        "INSERT OR REPLACE INTO settings VALUES ('hands_composite_key', '1')"
    )
    logger.info("Hands composite key migration complete.")


def _ensure_tag_note_keys(conn: duckdb.DuckDBPyConnection) -> None:
    """Unique keys for hand_tags / hand_notes that include workspace_id.

    The original keys (hand_id, tag) and (hand_id) ignored the workspace, and
    the composite-key migration rebuilt both tables with CREATE TABLE AS,
    which dropped them entirely, so duplicates were possible. Idempotent.
    """
    existing = {
        r[0] for r in conn.execute(
            "SELECT index_name FROM duckdb_indexes() "
            "WHERE index_name IN ('uq_hand_tags', 'uq_hand_notes')"
        ).fetchall()
    }
    if "uq_hand_tags" not in existing:
        dupes = conn.execute("""
            SELECT COUNT(*) FROM (
                SELECT 1 FROM hand_tags GROUP BY workspace_id, hand_id, tag HAVING COUNT(*) > 1
            )
        """).fetchone()[0]
        if dupes:
            logger.info("Removing duplicate hand_tags for %d (workspace, hand, tag) keys", dupes)
            conn.execute("""
                CREATE OR REPLACE TEMP TABLE _tags_dedup AS
                SELECT hand_id, tag, MIN(created_at) AS created_at, workspace_id
                FROM hand_tags GROUP BY workspace_id, hand_id, tag
            """)
            conn.execute("DELETE FROM hand_tags")
            conn.execute(
                "INSERT INTO hand_tags (hand_id, tag, created_at, workspace_id) "
                "SELECT hand_id, tag, created_at, workspace_id FROM _tags_dedup"
            )
            conn.execute("DROP TABLE _tags_dedup")
        conn.execute("CREATE UNIQUE INDEX uq_hand_tags ON hand_tags(workspace_id, hand_id, tag)")

    if "uq_hand_notes" not in existing:
        dupes = conn.execute("""
            SELECT COUNT(*) FROM (
                SELECT 1 FROM hand_notes GROUP BY workspace_id, hand_id HAVING COUNT(*) > 1
            )
        """).fetchone()[0]
        if dupes:
            logger.info("Removing duplicate hand_notes for %d (workspace, hand) keys", dupes)
            # Keep the most recently updated note
            conn.execute("""
                CREATE OR REPLACE TEMP TABLE _notes_dedup AS
                SELECT hand_id, arg_max(note, updated_at) AS note,
                       MAX(updated_at) AS updated_at, workspace_id
                FROM hand_notes GROUP BY workspace_id, hand_id
            """)
            conn.execute("DELETE FROM hand_notes")
            conn.execute(
                "INSERT INTO hand_notes (hand_id, note, updated_at, workspace_id) "
                "SELECT hand_id, note, updated_at, workspace_id FROM _notes_dedup"
            )
            conn.execute("DROP TABLE _notes_dedup")
        conn.execute("CREATE UNIQUE INDEX uq_hand_notes ON hand_notes(workspace_id, hand_id)")


def _ensure_tournaments(conn: duckdb.DuckDBPyConnection) -> None:
    """Tournaments seen in hand histories, per workspace (app/tournaments.py): what the
    hands' headers say (ParsedHand.tournament) plus the first / last hand time. Upserted by
    the import, deleted with the workspace's hands. Results (place, prize) come from
    tournament summaries (_ensure_tournament_summaries)."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS tournaments (
            workspace_id INTEGER NOT NULL,
            site_id INTEGER NOT NULL,
            tournament_id BIGINT NOT NULL,
            name VARCHAR NOT NULL DEFAULT '',
            buy_in DECIMAL(18,2),
            currency VARCHAR,
            is_knockout BOOLEAN NOT NULL DEFAULT FALSE,
            speed VARCHAR,
            is_spin BOOLEAN NOT NULL DEFAULT FALSE,
            is_freeroll BOOLEAN NOT NULL DEFAULT FALSE,
            is_shootout BOOLEAN NOT NULL DEFAULT FALSE,
            first_hand_at TIMESTAMP,
            last_hand_at TIMESTAMP,
            PRIMARY KEY (workspace_id, site_id, tournament_id)
        )
    """)
    # Tournaments 4 (every room): buy_in is the whole price incl. rake and bounty, as Hand2Note shows it (the whole price; GG's
    # title amount already was); rake / knockout_bounty the parts the head prints (NULL = not
    # printed); spin_multiplier 0 = unknown.
    for col, ddl in (("rake", "DECIMAL(18,2)"), ("knockout_bounty", "DECIMAL(18,2)"),
                     ("is_double_or_nothing", "BOOLEAN DEFAULT FALSE"),
                     ("is_blast", "BOOLEAN DEFAULT FALSE"),
                     ("spin_multiplier", "SMALLINT DEFAULT 0")):
        _add_column_if_missing(conn, "tournaments", col, ddl)


def _ensure_tournament_summaries(conn: duckdb.DuckDBPyConnection) -> None:
    """Tournament summary files and the results they give (app/tournament_summaries.py).
    Written by the summary import (no hand changes, no STAT_VERSION bump), re-parsed from
    raw_text on a rebuild, deleted with the workspace (clear, workspace delete).

    tournament_summaries: one row per (workspace, site, tournament id), Hand2Note's one
    summary per tournament (a second file for the same tournament is a duplicate). Columns as
    app/parsers/common.TournamentSummary: buy_in (bounty part included, 0 = freeroll or no
    Buy-in line), rake / currency NULL = no Buy-in line, total_players / prize_pool NULL =
    line missing, knockout_bounty always 0 for GG.

    tournament_results: one row per (workspace, site, tournament id, player name) from the
    summaries (GG / 888 / Winamax: only the user; PokerStars: every player listed). The
    player is matched to hands by (site_id, username) when read, so a summary creates no
    player. place 0 = unknown, bounty_won NULL = the site does not say (GG, 888, PokerStars
    players other than the user).
    """
    conn.execute("""
        CREATE TABLE IF NOT EXISTS tournament_summaries (
            workspace_id INTEGER NOT NULL,
            site_id INTEGER NOT NULL,
            tournament_id BIGINT NOT NULL,
            raw_text VARCHAR NOT NULL,
            currency VARCHAR,
            buy_in DECIMAL(18,2) NOT NULL DEFAULT 0,
            rake DECIMAL(18,2),
            knockout_bounty DECIMAL(18,2) NOT NULL DEFAULT 0,
            total_players INTEGER,
            prize_pool DECIMAL(18,2),
            is_spin_title BOOLEAN NOT NULL DEFAULT FALSE,
            imported_at TIMESTAMP NOT NULL DEFAULT current_timestamp,
            PRIMARY KEY (workspace_id, site_id, tournament_id)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS tournament_results (
            workspace_id INTEGER NOT NULL,
            site_id INTEGER NOT NULL,
            tournament_id BIGINT NOT NULL,
            username VARCHAR NOT NULL,
            place INTEGER NOT NULL DEFAULT 0,
            won DECIMAL(18,2) NOT NULL DEFAULT 0,
            bounty_won DECIMAL(18,2),
            reentries SMALLINT NOT NULL DEFAULT 0,
            rebuy DECIMAL(18,2) NOT NULL DEFAULT 0,
            addon DECIMAL(18,2) NOT NULL DEFAULT 0,
            PRIMARY KEY (workspace_id, site_id, tournament_id, username)
        )
    """)
    # Tournaments 4 (every room): the file / zip member name (WPN-style readers need it;
    # a rebuild re-parses with it), 888 rebuy / add-on prices, a PokerStars satellite's
    # target buy-in, the dates a file states (NULL = not stated); per result the add-on count
    # and the knockouts the file counts (NULL = not said).
    for col, ddl in (("source_name", "VARCHAR"), ("rebuy_price", "DECIMAL(18,2)"),
                     ("addon_price", "DECIMAL(18,2)"), ("target_buy_in", "DECIMAL(18,2)"),
                     ("started_at_utc", "TIMESTAMP"), ("finished_at_utc", "TIMESTAMP")):
        _add_column_if_missing(conn, "tournament_summaries", col, ddl)
    # NULL keeps legacy summaries distinguishable until their source text is re-read.
    for col, ddl in (("addons", "SMALLINT DEFAULT 0"), ("bounty_count", "SMALLINT"),
                     ("rebuys", "SMALLINT"), ("reentries_stated", "BOOLEAN")):
        _add_column_if_missing(conn, "tournament_results", col, ddl)


def _ensure_hero_accounts(conn: duckdb.DuckDBPyConnection) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hero_accounts (
            workspace_id INTEGER NOT NULL,
            site_id INTEGER NOT NULL,
            username VARCHAR NOT NULL,
            source VARCHAR NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (workspace_id, site_id, username, source)
        )
    """)
    _add_column_if_missing(conn, "workspaces", "hero_auto_detect", "BOOLEAN DEFAULT TRUE")
    conn.execute("UPDATE workspaces SET hero_auto_detect = TRUE WHERE hero_auto_detect IS NULL")
    from app.heroes import migrate_hero_accounts
    migrate_hero_accounts(conn)


def get_rebuild_status() -> dict:
    """Return current background rebuild status."""
    return dict(_rebuild_status)


def _migrate_config_sections(conn: duckdb.DuckDBPyConnection) -> None:
    """Columns + defaults added by the Configuration sections (idempotent)."""
    cols = {c[0] for c in conn.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'player_classifications'"
    ).fetchall()}
    if "is_reg" not in cols:
        conn.execute("ALTER TABLE player_classifications ADD COLUMN is_reg BOOLEAN")
        if conn.execute("SELECT COUNT(*) FROM hands").fetchone()[0] > 0:
            from app.player_classification import batch_update_player_types
            batch_update_player_types(conn)
    for col in ("is_single_person", "pinned"):
        conn.execute(f"ALTER TABLE player_identities ADD COLUMN IF NOT EXISTS {col} BOOLEAN DEFAULT FALSE")
    # Databases whose player_identities predates the tags column (CREATE TABLE IF NOT EXISTS
    # never adds it) failed every identity query that reads or writes tags.
    conn.execute("ALTER TABLE player_identities ADD COLUMN IF NOT EXISTS tags VARCHAR DEFAULT '[]'")
    from app.config_sections import ensure_rebuild_fingerprint, fold_custom_markers
    ensure_rebuild_fingerprint(conn)
    folded = fold_custom_markers(conn)
    if folded:
        logger.info("Player colours are fixed to Fish / Reg: %d hand-marked players moved", folded)


def _migrate_auto_import_files(conn: duckdb.DuckDBPyConnection) -> None:
    """auto_import_files was keyed by path alone (M7 first cut): re-key by (workspace, path).
    The old rows belonged to the then configured target workspace (null = the first one)."""
    cols = {r[0] for r in conn.execute(
        "SELECT column_name FROM duckdb_columns() WHERE database_name = current_database() "
        "AND schema_name = current_schema() AND table_name = 'auto_import_files'"
    ).fetchall()}
    if "workspace_id" in cols or not cols:
        return
    import json
    ws = None
    row = conn.execute("SELECT value FROM settings WHERE key = 'config.auto_import'").fetchone()
    if row:
        try:
            ws = json.loads(row[0]).get("workspace_id")
        except (ValueError, AttributeError):
            ws = None
    if ws is None or not conn.execute("SELECT 1 FROM workspaces WHERE id = ?", [ws]).fetchone():
        ws = conn.execute("SELECT MIN(id) FROM workspaces").fetchone()[0] or 1
    conn.execute("BEGIN TRANSACTION")
    try:
        conn.execute("ALTER TABLE auto_import_files RENAME TO auto_import_files_old")
        conn.execute("""
            CREATE TABLE auto_import_files (
                workspace_id INTEGER NOT NULL,
                path VARCHAR NOT NULL,
                size BIGINT NOT NULL,
                mtime DOUBLE NOT NULL,
                "offset" BIGINT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (workspace_id, path)
            )
        """)
        conn.execute(
            'INSERT INTO auto_import_files SELECT ?, path, size, mtime, "offset", updated_at '
            "FROM auto_import_files_old", [ws],
        )
        conn.execute("DROP TABLE auto_import_files_old")
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def _check_stat_version(conn: duckdb.DuckDBPyConnection) -> None:
    """Auto-rebuild stats if STAT_VERSION has been bumped since last run.

    Runs in a background thread so the app is usable immediately.
    """
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'stat_version'"
    ).fetchone()
    db_version = int(row[0]) if row else 0

    hand_count = conn.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    # A failed upgrade must not expose old category numbers as the new labels.
    _rebuild_status["incompatible"] = bool(hand_count and db_version < STAT_VERSION)
    if hand_count == 0 and db_version < STAT_VERSION:
        # Summaries can arrive before any hands. Migrate their stored results
        # atomically even when there is no hand rebuild to schedule.
        from app.tournament_summaries import reparse_all
        conn.execute("BEGIN TRANSACTION")
        try:
            reparse_all(conn)
            conn.execute(
                "INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)",
                [str(STAT_VERSION)],
            )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        from app.clock_db import ensure_state
        ensure_state(conn)
        return
    if db_version >= STAT_VERSION:
        return

    logger.info(
        "Stat version changed (%d → %d), scheduling background rebuild for %d hands...",
        db_version, STAT_VERSION, hand_count,
    )

    _rebuild_status["active"] = True
    _rebuild_status["processed"] = 0
    _rebuild_status["total"] = hand_count
    _rebuild_status["error"] = None

    def _bg_rebuild():
        with _lock:
            if _conn is not conn:
                return  # a failed restore rolled this connection back
            try:
                db = conn
                from app.api.import_hands import _run_rebuild_sync

                def _on_progress(processed: int, total: int):
                    _rebuild_status["processed"] = processed
                    _rebuild_status["total"] = total

                _run_rebuild_sync(db, on_progress=_on_progress)

                db.execute(
                    "INSERT OR REPLACE INTO settings VALUES ('stat_version', ?)",
                    [str(STAT_VERSION)],
                )
                from app.config_sections import store_rebuild_fingerprint
                store_rebuild_fingerprint(db)
                _rebuild_status["incompatible"] = False
                logger.info("Background rebuild complete, stat_version set to %d", STAT_VERSION)
            except Exception as e:
                logger.exception("Background rebuild failed")
                _rebuild_status["error"] = rebuild_error_text(e)
            finally:
                from app import data_generation
                data_generation.bump()
                _rebuild_status["active"] = False

    t = threading.Thread(target=_bg_rebuild, daemon=True, name="stat-rebuild")
    t.start()
