"""One-time conversion of a database file written by DuckDB 1.x to the DuckDB 2.0 storage format.

DuckDB 2.0 opens 1.x files and keeps writing them in the old format. The new format is what
makes a CHECKPOINT after a write to `hands` cheap (0.6 s -> 7 ms at 100k hands: the old format
re-serializes the whole `uq_hands_workspace_id` index), compacts the file and reclaims deleted
rows. So the first start on 2.0 copies the database into a
new file and keeps the original, which any 1.x OHM can still open, as
`poker.duckdb.v1-<YYYYMMDD>.bak` next to it (listed in Databases with a delete button).

`convert_if_needed()` runs in `db.get_db()` before the app's connection opens, under the DB lock:

1. Finish or undo a conversion a crash interrupted (`_recover`).
2. Read the storage version: an in-memory connection ATTACHes the file READ_ONLY. Current: done.
3. A pending WAL is checkpointed into the old file first (2.0 replays a 1.x WAL and keeps the
   file's format), so the backup is one self-contained file. A WAL that can't be replayed is
   left alone: the normal open quarantines it and the next start converts.
4. Free disk must be >= 1.2 x the used size; otherwise skip (log line + /api/health flag) and
   retry on the next start.
5. `COPY FROM DATABASE` into `poker.duckdb.v2tmp`, CHECKPOINT, compare the row count of every
   table, fsync, rename to `poker.duckdb.v2ready` (the name says "complete and verified").
6. Rename `poker.duckdb` to the `.v1-*.bak`, then `.v2ready` to `poker.duckdb`; fsync the folder.

Crash safety: a kill before step 5's rename leaves the old file untouched and a `.v2tmp` that
the next start deletes. After it, the next start either finds the old file still in place (it
throws the `.v2ready` away and converts again: a downgraded OHM may have written to the old file
in between) or finds no `poker.duckdb` and moves the `.v2ready` into place.

On DuckDB 1.x (the code runs on both while the lock moves) everything here is a no-op.
"""
from __future__ import annotations

import logging
import os
import re
import shutil
import threading
import time
from datetime import date
from pathlib import Path
from typing import Callable

import duckdb

logger = logging.getLogger(__name__)

RUNTIME_MAJOR = int(duckdb.__version__.split(".")[0])
FREE_SPACE_FACTOR = 1.2

_state_lock = threading.Lock()
_status: dict = {"active": False, "phase": None, "processed": 0, "total": 0, "hands": 0}
# Why the last attempt did not convert (None: converted, current, or not tried).
_skipped: dict | None = None
# Test hook: called with the name of each finished step (kill-safety tests exit there).
_step_hook: Callable[[str], None] = lambda step: None


class ConversionError(Exception):
    pass


def tmp_path(db_path: Path) -> Path:
    return db_path.with_name(db_path.name + ".v2tmp")


def ready_path(db_path: Path) -> Path:
    return db_path.with_name(db_path.name + ".v2ready")


def _wal(path: Path) -> Path:
    return path.with_name(path.name + ".wal")


def backup_pattern(db_path: Path) -> re.Pattern:
    return re.compile(re.escape(db_path.name) + r"\.v1-\d{8}(-\d+)?\.bak")


def list_backups(db_path: Path) -> list[dict]:
    """The `.v1-*.bak` files the conversion kept, oldest first: name, size, mtime."""
    pat = backup_pattern(db_path)
    out = []
    try:
        entries = list(db_path.parent.iterdir())
    except OSError:
        return []
    for p in entries:
        if pat.fullmatch(p.name) and p.is_file():
            st = p.stat()
            out.append({"name": p.name, "size_bytes": st.st_size, "modified": st.st_mtime})
    return sorted(out, key=lambda b: (b["modified"], b["name"]))


def delete_backup(db_path: Path, name: str) -> bool:
    """Delete one `.v1-*.bak` (False if `name` is not one)."""
    if not backup_pattern(db_path).fullmatch(name):
        return False
    p = db_path.parent / name
    if not p.is_file():
        return False
    p.unlink()
    wal = _wal(p)
    if wal.exists():
        wal.unlink()
    return True


def status() -> dict:
    with _state_lock:
        return dict(_status)


def skipped() -> dict | None:
    return _skipped


def _set(**kw) -> None:
    with _state_lock:
        _status.update(kw)


def mark_pending() -> None:
    """Show the conversion in /api/health before the thread that runs it takes the DB lock."""
    _set(active=True, phase="starting", processed=0, total=0)


def clear_pending() -> None:
    _set(active=False, phase=None)


def _is_current(version: str | None) -> bool:
    """`tags['storage_version']` of duckdb_databases(): 'v1.0.0+' (1.x), 'v2.0.0+' (2.0)."""
    m = re.match(r"v(\d+)\.", version or "")
    return m is not None and int(m.group(1)) >= 2


def _file_key(path: Path) -> tuple:
    st = path.stat()
    wal = _wal(path)
    w = wal.stat() if wal.exists() else None
    return (str(path), st.st_ino, st.st_mtime_ns, st.st_size, w and (w.st_mtime_ns, w.st_size))


# (file key, version) of the last probe: startup asks once in main.py and again in get_db(); a
# read-only ATTACH replays a pending WAL in memory, which can be large after a crash.
_probe_memo: tuple | None = None


def storage_version(path: Path) -> str | None:
    """The file's storage version as DuckDB reports it ('v1.0.0+', 'v2.0.0+'), read through
    an in-memory connection that ATTACHes it READ_ONLY."""
    global _probe_memo
    key = _file_key(path)
    if _probe_memo is not None and _probe_memo[0] == key:
        return _probe_memo[1]
    con = duckdb.connect()
    try:
        con.execute(f"ATTACH '{_sql_str(path)}' AS ohm_probe (READ_ONLY)")
        row = con.execute(
            "SELECT tags FROM duckdb_databases() WHERE database_name = 'ohm_probe'").fetchall()
        version = (row[0][0] or {}).get("storage_version") if row else None
    finally:
        con.close()
    _probe_memo = (key, version)
    return version


def needs_conversion(db_path: Path) -> bool:
    """True if this DuckDB can convert `db_path` and the file (or an interrupted conversion)
    is in the old format. Never raises: an unreadable file is left to the normal open."""
    if RUNTIME_MAJOR < 2:
        return False
    if ready_path(db_path).exists():
        return True
    if not db_path.exists():
        return False
    try:
        return not _is_current(storage_version(db_path))
    except duckdb.Error:
        return False


def convert_if_needed(db_path: Path) -> bool:
    """Convert `db_path` to the current storage format if it is older (see the module doc).
    Returns True if a conversion happened. Never raises: on any failure the old file stays in
    place, the reason is logged and reported by /api/health, and the next start tries again."""
    global _skipped
    if RUNTIME_MAJOR < 2:
        return False
    _skipped = None
    try:
        _recover(db_path)
        if not db_path.exists():
            return False
        try:
            version = storage_version(db_path)
        except duckdb.Error as e:
            # e.g. a WAL that can't be replayed: the normal open quarantines it
            logger.warning("Storage format check failed (%s); not converting this start", e)
            return False
        if _is_current(version):
            return False
        _set(active=True, phase="checking", processed=0, total=0)
        return _convert(db_path, version)
    except Exception as e:
        logger.exception("Database format conversion failed; keeping the old file")
        _skipped = {"reason": "error", "error": str(e)[:500]}
        try:
            _cleanup_tmp(db_path)
        except OSError:
            logger.exception("Could not remove the conversion's temporary files")
        return False
    finally:
        _set(active=False, phase=None)


def _recover(db_path: Path) -> None:
    """Undo or finish a conversion that a crash interrupted."""
    _cleanup_tmp(db_path)
    ready = ready_path(db_path)
    if not ready.exists():
        return
    if db_path.exists():
        # The old file was not moved yet. It may have been written since (a downgraded OHM):
        # throw the copy away and convert again.
        logger.warning("Removing %s from an interrupted conversion; converting again", ready.name)
        ready.unlink()
        if _wal(ready).exists():
            _wal(ready).unlink()
    else:
        logger.warning("Finishing an interrupted conversion: %s -> %s", ready.name, db_path.name)
        os.replace(ready, db_path)
        _fsync_dir(db_path.parent)


def _cleanup_tmp(db_path: Path) -> None:
    tmp = tmp_path(db_path)
    for p in (tmp, _wal(tmp)):
        if p.exists():
            p.unlink()
    shutil.rmtree(_temp_dir(db_path), ignore_errors=True)


def _temp_dir(db_path: Path) -> Path:
    return db_path.with_name(db_path.name + ".v2tmp.spill")


def _sql_str(path: Path) -> str:
    return str(path).replace("'", "''")


def _free_bytes(folder: Path) -> int:
    return shutil.disk_usage(folder).free


def _convert(db_path: Path, version: str | None) -> bool:
    global _skipped
    t0 = time.perf_counter()
    wal = _wal(db_path)
    if wal.exists():
        # Replay it into the old file (2.0 keeps the file's 1.x format) so the backup is one
        # self-contained file a 1.x OHM opens as it is.
        try:
            con = duckdb.connect(str(db_path))
            try:
                con.execute("CHECKPOINT")
            finally:
                con.close()
        except duckdb.Error as e:
            logger.warning("Could not replay the WAL before converting (%s); not converting", e)
            _skipped = {"reason": "wal", "error": str(e)[:500]}
            return False
        _step_hook("wal")
        if wal.exists():
            logger.warning("The WAL is still there after a checkpoint; not converting")
            _skipped = {"reason": "wal", "error": "WAL not checkpointed"}
            return False

    tmp = tmp_path(db_path)
    spill = _temp_dir(db_path)
    con = duckdb.connect()
    try:
        from app.db import duckdb_limits
        for name, value in duckdb_limits().items():
            con.execute(f"SET {name} = '{value}'")
        con.execute(f"SET temp_directory = '{_sql_str(spill)}'")
        con.execute(f"ATTACH '{_sql_str(db_path)}' AS ohm_old (READ_ONLY)")
        block_size, used_blocks = con.execute(
            "SELECT block_size, used_blocks FROM pragma_database_size() "
            "WHERE database_name = 'ohm_old'").fetchall()[0]
        used = int(block_size) * int(used_blocks)
        need = int(used * FREE_SPACE_FACTOR)
        free = _free_bytes(db_path.parent)
        if free < need:
            logger.warning(
                "Not converting the database to the DuckDB 2.0 format: %d MB free, %d MB needed. "
                "Retrying on the next start.", free >> 20, need >> 20)
            _skipped = {"reason": "disk", "free_bytes": free, "needed_bytes": need}
            return False
        hands = 0
        if con.execute("SELECT count(*) FROM duckdb_tables() WHERE database_name = 'ohm_old' "
                       "AND table_name = 'hands'").fetchall()[0][0]:
            hands = con.execute("SELECT count(*) FROM ohm_old.hands").fetchall()[0][0]
        _set(phase="copying", processed=0, total=used, hands=hands)
        logger.info("Converting the database (%s, %d MB used, %d hands) to the DuckDB %s format",
                    version, used >> 20, hands, duckdb.__version__)

        con.execute(f"ATTACH '{_sql_str(tmp)}' AS ohm_new")
        done = threading.Event()
        watcher = threading.Thread(target=_watch_size, args=(tmp, used, done), daemon=True)
        watcher.start()
        try:
            con.execute("COPY FROM DATABASE ohm_old TO ohm_new")
            con.execute("CHECKPOINT ohm_new")
        finally:
            done.set()
            watcher.join()
        _set(phase="verifying", processed=used)
        _verify(con)
        con.execute("DETACH ohm_new")
        con.execute("DETACH ohm_old")
    finally:
        con.close()
        shutil.rmtree(spill, ignore_errors=True)
    _step_hook("copied")

    if _wal(tmp).exists():
        raise ConversionError("the new file still has a WAL after CHECKPOINT")
    _fsync_file(tmp)
    ready = ready_path(db_path)
    os.replace(tmp, ready)
    _fsync_dir(db_path.parent)
    _step_hook("ready")

    _set(phase="swapping")
    if wal.exists():   # nothing writes the old file while we hold the lock; be sure anyway
        ready.unlink()
        raise ConversionError("a WAL appeared next to the old file during the conversion")
    backup = _backup_name(db_path)
    try:
        os.rename(db_path, backup)
    except OSError:
        ready.unlink()
        raise
    _fsync_dir(db_path.parent)
    _step_hook("moved")
    try:
        os.replace(ready, db_path)
    except OSError:
        # Never leave the app without its file (the open would create an empty one)
        os.rename(backup, db_path)
        ready.unlink()
        raise
    _fsync_dir(db_path.parent)
    _step_hook("done")
    logger.info("Database converted in %.1f s; the old file is kept as %s (%d MB)",
                time.perf_counter() - t0, backup.name, backup.stat().st_size >> 20)
    return True


def _verify(con) -> None:
    """Same tables, views, indexes and sequences, and the same row count in every table."""
    for fn, name, extra in (("duckdb_tables", "table_name", ""),
                            ("duckdb_views", "view_name", " AND NOT internal"),
                            ("duckdb_indexes", "index_name", ""),
                            ("duckdb_sequences", "sequence_name", "")):
        sql = (f"SELECT schema_name || '.' || {name} FROM {fn}() "
               f"WHERE database_name = ?{extra} ORDER BY 1")
        old = con.execute(sql, ["ohm_old"]).fetchall()
        new = con.execute(sql, ["ohm_new"]).fetchall()
        if old != new:
            raise ConversionError(f"{fn} differ after the copy: {old} != {new}")
    for (qualified,) in con.execute(
            "SELECT '\"' || schema_name || '\".\"' || table_name || '\"' FROM duckdb_tables() "
            "WHERE database_name = 'ohm_old' ORDER BY 1").fetchall():
        a = con.execute(f"SELECT count(*) FROM ohm_old.{qualified}").fetchall()[0][0]
        b = con.execute(f"SELECT count(*) FROM ohm_new.{qualified}").fetchall()[0][0]
        if a != b:
            raise ConversionError(f"row count of {qualified} differs after the copy: {a} != {b}")


def _watch_size(path: Path, total: int, done: threading.Event) -> None:
    """Progress of the copy: the new file's size against the old file's used bytes."""
    while not done.wait(0.25):
        try:
            size = path.stat().st_size
        except OSError:
            continue
        _set(processed=min(size, int(total * 0.99)))


def _backup_name(db_path: Path) -> Path:
    stem = f"{db_path.name}.v1-{date.today():%Y%m%d}"
    p = db_path.with_name(stem + ".bak")
    n = 2
    while p.exists():
        p = db_path.with_name(f"{stem}-{n}.bak")
        n += 1
    return p


def _fsync_file(path: Path) -> None:
    fd = os.open(path, os.O_RDWR)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _fsync_dir(folder: Path) -> None:
    if os.name == "nt":   # directories can't be opened for fsync on Windows; renames are journaled
        return
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
