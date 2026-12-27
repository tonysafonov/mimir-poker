"""Background fill of the stored bet facts for hands imported before them (FIELD.md §6.6).

New hands get their `hp_bets` / `hp_bet_answers` rows and `hand_players.h2n_bets` at import
(app/import_worker.py). Hands already in the database have `h2n_bets IS NULL`: this thread fills
them from the stored sequence (`hand_players.h2n_seq`, app.h2n.seqcodec) with the same
`app.bet_facts.bet_facts` the import runs, so the rows are identical to an import's
(tests/test_bet_facts.py). No STAT_VERSION bump, no rebuild.

The pending hands are read per workspace one window of hand_players ids at a time (never the whole
list: at 2M hands that is ~150 MB of Python strings), sliced into chunks of `BACKFILL_CHUNK_HANDS`.
Per chunk:
- read each hand's carrier `h2n_seq` blob and its seats (`hand_players.id`, the player's name,
  `h2n_pos`) through a cursor of its own (no lock);
- decode and run `bet_facts` in a heavy slot taken only when one is free and no screen waits for
  one (`concurrency.try_heavy_slot`); otherwise the fill backs off and asks again, so it never
  holds a screen back;
- then, holding the write lock (taken without waiting: an import or a rebuild holding it makes the
  chunk wait and retry), insert both tables and set `h2n_bets` (count / 0 / -1) for every row of
  those hands in one transaction. A hand whose rows changed in between (replaced, deleted,
  rebuilt) is skipped: only rows still NULL and still on the same hand are written. A chunk read
  on another connection than the one it would be written to (the database file was restored or
  replaced in between, so its ids may name other hands) is not written at all; its hands stay
  NULL and the next pass reads them again from the new file.
A hand without a decodable sequence gets `h2n_bets = -1` on every row. Every hand with a NULL row
is filled, H2N-invalid ones included, so the database ends where an import of the same hands
would put it.

Rows written under another `BET_FACTS_VERSION` (app/bet_facts.py; recorded in `settings` by
app/bet_facts_schema.py) are cleared first (`reset_stale`): per chunk of `RESET_CHUNK_HANDS`
hands, under the write lock, one transaction deletes the hands' hp_bets / hp_bet_answers rows and
sets their `h2n_bets` back to NULL, so reads go on between chunks and the Field shows the hands
as being filled in; once every hand is cleared the current version is recorded and the pass
above writes them again. A crash midway leaves the old version recorded: the next start clears
the rest. A rebuild writes every row with the current code and records the version itself.

A rebuild rewrites every hand's facts itself: when one is running, the pass and the reset stop,
checked before any read (so during the startup rebuild a wake-up reads nothing). The thread then
waits and checks again now and then (a failed rebuild rolls back, a restored database file comes
without the facts); a check is one cheap query. Every `BACKFILL_BUMP_HANDS` hands the fill clears
the Field caches that count the bet facts (`_refresh_field`, without moving the data generation,
so Reports, the graph and the Extras keep their caches); a pass that wrote anything ends with one
`data_generation.bump_derived()`, which also drops a Field answer cached while the pass ran.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Callable, Iterator

from app.bet_facts import bet_facts
from app.h2n.seqcodec import decode_sequence

log = logging.getLogger(__name__)

# Hands per fill transaction. Not checked against Hand2Note: chosen (FIELD.md §16.1).
BACKFILL_CHUNK_HANDS = 2000
# Hands between two Field cache refreshes (`_refresh_field`) during the fill.
# Not checked against Hand2Note: chosen (FIELD.md §16.1).
BACKFILL_BUMP_HANDS = 50_000
# Hands per transaction of the version reset (`reset_stale`). Not checked against Hand2Note:
# chosen.
RESET_CHUNK_HANDS = 20_000
# Pause between chunks, wait while the write lock is busy, wait between checks once done (s)
_PAUSE = 0.05
_BUSY_WAIT = 1.0
_IDLE_WAIT = 60.0
# Wait before asking again for a heavy slot when every one is in use or a screen waits (s)
_SLOT_WAIT = 0.25
# hand_players ids per pending-hands read, as a multiple of the chunk's hands (10 = the rows of
# `chunk` full 10-max hands; a window of shorter hands holds more of them and is sliced)
_ROWS_PER_HAND = 10

_stop = threading.Event()
_thread: threading.Thread | None = None
_start_lock = threading.Lock()


class _Stopped(Exception):
    """The pass ends early: shutdown, or a rebuild started."""


def start() -> None:
    """Start the fill thread (one daemon thread; a second call while it runs does nothing).
    Call after the storage conversion and the stat-version check (app/main.py startup)."""
    global _thread
    with _start_lock:
        if _thread is not None and _thread.is_alive():
            return
        _stop.clear()
        _thread = threading.Thread(target=_run, name="bet-facts-fill", daemon=True)
        _thread.start()


def stop(timeout: float = 2.0) -> None:
    """Ask the thread to stop (between chunks) and wait for it briefly (app shutdown)."""
    _stop.set()
    t = _thread
    if t is not None and t is not threading.current_thread():
        t.join(timeout)


def pending_hands(db, workspace_id: int) -> int:
    """Hands of the workspace whose bet facts are not filled in yet (a row with NULL h2n_bets)."""
    row = db.execute(
        "SELECT COUNT(DISTINCT hand_id) FROM hand_players "
        "WHERE workspace_id = ? AND h2n_bets IS NULL", [workspace_id]).fetchone()
    return int(row[0]) if row else 0


def _run() -> None:
    from app.bet_facts_schema import ensure_schema
    from app.db import db_lock, get_db
    # Idempotent; app/db.py's init creates the tables too. Not waiting for the lock: a startup
    # rebuild may hold it for minutes (and then writes the facts itself).
    lock = db_lock()
    if lock.acquire(blocking=False):
        try:
            ensure_schema(get_db())
        except Exception:
            log.exception("Bet facts fill: schema check failed")
        finally:
            lock.release()
    while not _stop.is_set():
        try:
            reset_stale(should_stop=_stop.is_set, pause=_PAUSE)
            # Not before the reset is done (it would clear what the pass writes): a reset
            # stopped by a rebuild is finished by the rebuild, which records the version.
            # Nothing read while a rebuild runs.
            if not _stopping(_stop.is_set) and version_current():
                run_pass(should_stop=_stop.is_set, pause=_PAUSE)
        except Exception:
            # e.g. the database file being replaced (restore) under the read cursor
            log.exception("Bet facts fill failed; retrying later")
        _stop.wait(_IDLE_WAIT)


def run_pass(conn=None, *, should_stop: Callable[[], bool] | None = None,
             pause: float = 0.0) -> int:
    """Fill every hand with a NULL `h2n_bets` row, workspace by workspace; returns the hands
    written. `conn`: the connection to read and write (tests); default the app's (reads on a
    cursor of their own, writes on the shared connection under the write lock). Stops early
    when `should_stop()` says so or a rebuild runs, checked before any read: during a rebuild a
    pass reads nothing. The pending hands are read one id window at a time (`_hand_chunks`),
    never as one list."""
    stop = should_stop or (lambda: False)
    filled = 0
    unflushed = 0
    t0 = time.perf_counter()
    try:
        _check(stop)
        for ws, lo, hi in _read(conn, lambda cur: _pending_ranges(cur, "h2n_bets IS NULL")):
            _check(stop)
            log.info("Bet facts fill: workspace %s, hand_players ids %d..%d", ws, lo, hi)
            for chunk in _hand_chunks(conn, ws, "h2n_bets IS NULL", lo, hi,
                                      BACKFILL_CHUNK_HANDS, stop):
                _check(stop)
                # The connection the chunk is read on: the write refuses another one (restore)
                read_conn = _conn_of(conn)
                seats = _read(read_conn, lambda cur: _chunk_rows(cur, ws, chunk))
                bets, answers, counts = _facts_in_slot(ws, seats, stop)
                n = _write(conn, read_conn, ws, bets, answers, counts, stop)
                filled += n
                unflushed += n
                if unflushed >= BACKFILL_BUMP_HANDS:
                    _refresh_field()
                    unflushed = 0
                    dt = time.perf_counter() - t0
                    log.info("Bet facts fill: %d hands (%.0f h/s)", filled, filled / dt if dt else 0)
                if pause:
                    time.sleep(pause)
    except _Stopped:
        pass
    finally:
        if filled:
            # Once per pass: every cache, so a Field answer cached while the pass ran (its compute
            # checks the generation) is not kept
            from app import data_generation
            data_generation.bump_derived()
    if filled:
        dt = time.perf_counter() - t0
        log.info("Bet facts fill: %d hands in %.1fs (%.0f h/s)", filled, dt, filled / dt if dt else 0)
    return filled


# Field caches whose answers count stored bet facts (their `unstored` lines included); cleared
# by the fill every BACKFILL_BUMP_HANDS hands without moving the data generation, so Reports,
# the graph and the Extras keep theirs until the pass ends. Modules not loaded have no cache.
_FIELD_CACHES: tuple[str, ...] = (
    "app.field_bets", "app.field_audits", "app.field_shoves", "app.opponents_field",
)


def _refresh_field() -> None:
    """Mid-pass refresh: drop the Field caches that read the bet facts, and move the data
    fingerprint (a write outside data_generation, app/data_version.py)."""
    import sys
    for name in _FIELD_CACHES:
        mod = sys.modules.get(name)
        clear = getattr(mod, "clear_cache", None) if mod is not None else None
        if clear is not None:
            try:
                clear()
            except Exception:
                log.warning("Bet facts fill: %s.clear_cache failed", name, exc_info=True)
    try:
        from app import data_version
        data_version.note_change()
    except Exception:
        log.warning("Bet facts fill: data version note failed", exc_info=True)


def _facts_in_slot(ws: int, seats: list[tuple], stop: Callable[[], bool]):
    """`chunk_facts` inside a heavy slot (the per-hand decode),
    taken only when one is free and no screen waits for one: otherwise the fill backs off and
    tries again, so it never holds a screen back."""
    from app.concurrency import try_heavy_slot
    while True:
        with try_heavy_slot() as ok:
            if ok:
                return chunk_facts(ws, seats)
        _check(stop)
        time.sleep(_SLOT_WAIT)


def _pending_ranges(cur, cond: str) -> list[tuple[int, int, int]]:
    """(workspace_id, first id, last id) of the hand_players rows matching `cond`, per workspace:
    one aggregate, a few rows."""
    return [(int(w), int(lo), int(hi)) for w, lo, hi in cur.execute(
        f"SELECT workspace_id, MIN(id), MAX(id) FROM hand_players WHERE {cond} "
        "GROUP BY workspace_id ORDER BY workspace_id").fetchall()]


def _window_hands(cur, ws: int, cond: str, lo: int, hi: int) -> list[str]:
    """Hand ids with a row matching `cond` among the workspace's rows lo <= id < hi, in order of
    their first such row."""
    return [r[0] for r in cur.execute(
        f"SELECT hand_id FROM hand_players WHERE workspace_id = ? AND {cond} "
        "AND id >= ? AND id < ? GROUP BY hand_id ORDER BY MIN(id)", [ws, lo, hi]).fetchall()]


def _hand_chunks(conn, ws: int, cond: str, lo: int, hi: int, chunk_hands: int,
                 stop: Callable[[], bool]) -> Iterator[list[str]]:
    """Lists of at most `chunk_hands` hand ids with a row matching `cond`, read one window of
    `chunk_hands * _ROWS_PER_HAND` hand_players ids at a time from lo to hi (DuckDB skips the
    row groups outside it), so no read holds more than one window's ids. A hand whose rows
    straddle two windows comes with the first; a caller that handled it no longer matches it
    in the second (its rows changed), and one it skipped is offered again (harmless)."""
    window = max(1, chunk_hands * _ROWS_PER_HAND)
    start = lo
    while start <= hi:
        _check(stop)
        end = start + window
        ids = _read(conn, lambda cur: _window_hands(cur, ws, cond, start, end))
        start = end
        for i in range(0, len(ids), chunk_hands):
            yield ids[i:i + chunk_hands]


def version_current(conn=None) -> bool:
    """The stored bet facts are the current BET_FACTS_VERSION's."""
    from app.bet_facts import BET_FACTS_VERSION
    from app.bet_facts_schema import stored_version
    return _read(conn, stored_version) == BET_FACTS_VERSION


def reset_stale(conn=None, *, should_stop: Callable[[], bool] | None = None,
                pause: float = 0.0) -> int:
    """Clear the bet facts written under another BET_FACTS_VERSION (FIELD.md §6.6); returns the
    hands cleared. Workspace by workspace, `RESET_CHUNK_HANDS` hands per transaction under the
    write lock: their hp_bets and hp_bet_answers rows deleted and every `h2n_bets` set to NULL
    (the fill writes them again). The current version is recorded once every hand is cleared;
    nothing to do when it already is. Stops early (version not recorded) when `should_stop()`
    says so or a rebuild runs: the rebuild writes the facts and records the version itself.
    `conn` as in `run_pass`."""
    import pyarrow as pa
    from app import data_generation, duck
    from app.bet_facts import BET_FACTS_VERSION
    from app.bet_facts_schema import record_version, stored_version
    from app.db import db_lock, get_db
    stop = should_stop or (lambda: False)
    try:
        _check(stop)        # before any read: during a rebuild the reset reads nothing
    except _Stopped:
        return 0
    old = _read(conn, stored_version)
    if old == BET_FACTS_VERSION:
        return 0
    log.info("Bet facts version %s -> %s: clearing the stored facts", old, BET_FACTS_VERSION)
    cleared = 0
    lock = db_lock()
    # The connection the hand lists are read on: on another one (the database file was restored
    # or replaced meanwhile) the reset stops and the next check starts over on the new file
    read_conn = _conn_of(conn)

    def _same_file():
        db = conn if conn is not None else get_db()
        if db is not read_conn:
            raise _Stopped
        return db

    try:
        for ws, lo, hi in _read(read_conn,
                                lambda cur: _pending_ranges(cur, "h2n_bets IS NOT NULL")):
            _check(stop)
            for ids in _hand_chunks(read_conn, ws, "h2n_bets IS NOT NULL", lo, hi,
                                    RESET_CHUNK_HANDS, stop):
                chunk = pa.table({"hand_id": pa.array(ids, pa.string())})
                while not lock.acquire(blocking=False):
                    _check(stop)
                    time.sleep(_BUSY_WAIT)
                try:
                    _check(stop)
                    db = _same_file()
                    duck.register(db, "bf_reset", chunk)
                    try:
                        db.execute("BEGIN TRANSACTION")
                        try:
                            # The hands' rows: every bet and answer row of a hand belongs to
                            # one of its seats (bettor and answering player alike)
                            seats = ("SELECT hp.id FROM hand_players hp JOIN bf_reset r "
                                     "ON hp.hand_id = r.hand_id WHERE hp.workspace_id = ?")
                            db.execute(f"DELETE FROM hp_bet_answers WHERE workspace_id = ? "
                                       f"AND hp_id IN ({seats})", [ws, ws])
                            db.execute(f"DELETE FROM hp_bets WHERE workspace_id = ? "
                                       f"AND hp_id IN ({seats})", [ws, ws])
                            db.execute(
                                "UPDATE hand_players SET h2n_bets = NULL FROM bf_reset r "
                                "WHERE hand_players.hand_id = r.hand_id "
                                "AND hand_players.workspace_id = ? "
                                "AND hand_players.h2n_bets IS NOT NULL", [ws])
                            db.execute("COMMIT")
                        except BaseException:
                            try:
                                db.execute("ROLLBACK")
                            except Exception:
                                pass
                            raise
                    finally:
                        db.unregister("bf_reset")
                finally:
                    lock.release()
                cleared += chunk.num_rows
                if pause:
                    time.sleep(pause)
        # Every hand cleared: rows written from now on are the current code's
        while not lock.acquire(blocking=False):
            _check(stop)
            time.sleep(_BUSY_WAIT)
        try:
            _check(stop)
            # Hands imported meanwhile carry the current code's rows
            record_version(_same_file())
        finally:
            lock.release()
    except _Stopped:
        log.info("Bet facts version reset paused after %d hands", cleared)
    finally:
        if cleared:
            data_generation.bump_derived()
    if cleared:
        log.info("Bet facts version reset: %d hands cleared", cleared)
    return cleared


def _stopping(stop: Callable[[], bool]) -> bool:
    """Shutdown asked, or a rebuild runs (it writes every hand's facts itself)."""
    from app.api.import_hands import rebuild_running
    return stop() or rebuild_running()


def _check(stop: Callable[[], bool]) -> None:
    if _stopping(stop):
        raise _Stopped


def _conn_of(conn):
    """`conn`, or the app's current connection (a restore replaces it with a new object)."""
    if conn is not None:
        return conn
    from app.db import get_db
    return get_db()


def _read(conn, fn):
    """fn(cursor) on a cursor of its own (never the shared connection: another thread may be
    using it), closed afterwards."""
    cur = _conn_of(conn).cursor()
    try:
        return fn(cur)
    finally:
        cur.close()


def _chunk_rows(cur, ws: int, hand_ids: list[str]) -> list[tuple]:
    """(hand_id, hand_players.id, username, h2n_pos, h2n_seq) of every row of these hands that
    is not filled in yet, in hand_players id order."""
    import pyarrow as pa
    from app import duck
    duck.register(cur, "bf_chunk", pa.table({"hand_id": pa.array(hand_ids, pa.string())}))
    try:
        return cur.execute(
            "SELECT hp.hand_id, hp.id, p.username, hp.h2n_pos, hp.h2n_seq "
            "FROM hand_players hp JOIN bf_chunk c ON hp.hand_id = c.hand_id "
            "JOIN players p ON p.id = hp.player_id "
            "WHERE hp.workspace_id = ? AND hp.h2n_bets IS NULL ORDER BY hp.id", [ws]).fetchall()
    finally:
        cur.unregister("bf_chunk")


def chunk_facts(ws: int, rows: list[tuple]) -> tuple[list[tuple], list[tuple], dict[str, dict[int, int]]]:
    """(hp_bets rows, hp_bet_answers rows, {hand_id: {hp_id: h2n_bets}}) of `_chunk_rows`
    output: per hand, decode the carrier's sequence and run `bet_facts`; -1 for every row of a
    hand without a decodable sequence or whose facts fail. Rows in the column order of
    app/import_columns.py (HP_BETS_COLS / HP_BET_ANSWERS_COLS)."""
    by_hand: dict[str, list[tuple]] = {}
    for r in rows:
        by_hand.setdefault(r[0], []).append(r)
    bets_out: list[tuple] = []
    answers_out: list[tuple] = []
    counts: dict[str, dict[int, int]] = {}
    for hid, seats in by_hand.items():
        blob = next((s[4] for s in seats if s[4] is not None), None)
        seq = decode_sequence(blob) if blob is not None else None
        result = None
        if seq is not None:
            try:
                result = bet_facts(seq, {s[2]: s[3] for s in seats})
            except Exception:
                log.warning("bet facts of hand %s failed", hid, exc_info=True)
        if result is None:
            counts[hid] = {s[1]: -1 for s in seats}
            continue
        bets, answers = result
        hp_of = {s[2]: s[1] for s in seats}
        counts[hid] = {s[1]: len(bets.get(s[2], ())) for s in seats}
        for name, brows in bets.items():
            hp = hp_of.get(name)
            if hp is not None:
                for b in brows:
                    bets_out.append((hp, ws, *b))
        for name, arows in answers.items():
            hp = hp_of.get(name)
            if hp is None:
                continue
            for a in arows:
                bettor = hp_of.get(a[0])
                if bettor is not None:
                    answers_out.append((hp, ws, bettor, *a[1:]))
    return bets_out, answers_out, counts


def _write(conn, read_conn, ws: int, bets: list[tuple], answers: list[tuple],
           counts: dict[str, dict[int, int]], stop: Callable[[], bool]) -> int:
    """Write one chunk under the write lock in one transaction; returns the hands written.
    `read_conn`: the connection the chunk was read on. When the current one is another object
    (the database file was restored or replaced since the read: `close_db()` + `get_db()` make a
    new connection, and `read_conn` keeps the old object alive, so `is` is reliable), nothing is
    written: the chunk's ids may name other hands in the new file."""
    import pyarrow as pa
    from app import duck
    from app.db import db_lock, get_db
    from app.import_columns import HP_BET_ANSWERS_COLS, HP_BETS_COLS
    from app.import_worker import bet_table
    if not counts:
        return 0
    lock = db_lock()
    while not lock.acquire(blocking=False):
        _check(stop)
        time.sleep(_BUSY_WAIT)
    try:
        _check(stop)
        db = conn if conn is not None else get_db()
        if db is not read_conn:
            return 0
        pairs = [(hid, hp) for hid, c in counts.items() for hp in c]
        duck.register(db, "bf_ids", pa.table({
            "hand_id": pa.array([p[0] for p in pairs], pa.string()),
            "hp_id": pa.array([p[1] for p in pairs], pa.int64()),
        }))
        try:
            still = {r[0] for r in db.execute(
                "SELECT hp.id FROM hand_players hp "
                "JOIN bf_ids i ON hp.id = i.hp_id AND hp.hand_id = i.hand_id "
                "WHERE hp.workspace_id = ? AND hp.h2n_bets IS NULL", [ws]).fetchall()}
        finally:
            db.unregister("bf_ids")
        # Only hands whose rows are all still unfilled and still on the same hand (none
        # replaced or rebuilt since the read)
        ok = {hp for c in counts.values() if all(hp in still for hp in c) for hp in c}
        if not ok:
            return 0
        n_hands = sum(1 for c in counts.values() if next(iter(c)) in ok)
        pa_bets = bet_table([r for r in bets if r[0] in ok], HP_BETS_COLS)  # noqa: F841
        pa_answers = bet_table([r for r in answers if r[0] in ok], HP_BET_ANSWERS_COLS)  # noqa: F841
        pa_counts = pa.table({  # noqa: F841
            "hp_id": pa.array([hp for c in counts.values() for hp in c if hp in ok], pa.int64()),
            "n": pa.array([v for c in counts.values() for hp, v in c.items() if hp in ok],
                          pa.int16()),
        })
        db.execute("BEGIN TRANSACTION")
        try:
            if pa_bets is not None:
                duck.register(db, "bf_bets", pa_bets)
                db.execute("INSERT INTO hp_bets BY NAME SELECT * FROM bf_bets")
                db.unregister("bf_bets")
            if pa_answers is not None:
                duck.register(db, "bf_answers", pa_answers)
                db.execute("INSERT INTO hp_bet_answers BY NAME SELECT * FROM bf_answers")
                db.unregister("bf_answers")
            duck.register(db, "bf_counts", pa_counts)
            db.execute(
                "UPDATE hand_players SET h2n_bets = c.n FROM bf_counts c "
                "WHERE hand_players.id = c.hp_id AND hand_players.workspace_id = ? "
                "AND hand_players.h2n_bets IS NULL", [ws])
            db.unregister("bf_counts")
            db.execute("COMMIT")
        except BaseException:
            try:
                db.execute("ROLLBACK")
            except Exception:
                pass
            raise
        return n_hands
    finally:
        lock.release()


__all__ = ["BACKFILL_CHUNK_HANDS", "BACKFILL_BUMP_HANDS", "RESET_CHUNK_HANDS", "start", "stop",
           "pending_hands", "version_current", "reset_stale", "run_pass", "chunk_facts"]
