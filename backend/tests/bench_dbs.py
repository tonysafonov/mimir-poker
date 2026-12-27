"""Databases built from the 20k-hand fixture (fixtures/bench_sample_20k.txt), shared by modules.

Importing the fixture takes tens of seconds, and many modules used to import it the same way
each (a dozen import test_reports_lite's bench_db). Here every recipe is built once per test run
into a DuckDB file under the run's temp dir, by whichever process needs it first; the xdist
workers wait for it under a file lock (`template`). Every module that asks for it gets its own
in-memory copy (the `bench_db_copy` fixture in conftest.py): COPY FROM DATABASE carries tables,
indexes and sequence positions, so the copy is the database the module used to build itself.
One copy per module fixture keeps isolation as it was: a module that writes to its database
never affects another module.

A recipe is a function of a fresh connection with the schema. It must only depend on the fixture
file and app code, never on a test's monkeypatching: whichever module asks first builds it.
"""
from __future__ import annotations

import os
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from unittest.mock import patch

import duckdb

BENCH = Path(__file__).parent / "fixtures" / "bench_sample_20k.txt"


@lru_cache(maxsize=1)
def bench_text() -> str:
    return BENCH.read_text(encoding="utf-8")


@lru_cache(maxsize=1)
def bench_hands() -> tuple[str, ...]:
    """The fixture split into hands, stripped, empties dropped (a tuple: callers can't mutate
    the shared value)."""
    from app.parsers.ggpoker import split_hands
    return tuple(h.strip() for h in split_hands(bench_text()) if h.strip())


def _manual_hero(conn: duckdb.DuckDBPyConnection) -> None:
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")


def flushed_20k(conn: duckdb.DuckDBPyConnection) -> None:
    """Hero 'Hero' as a manual account, every hand through parse -> stat flags -> financials ->
    _flush_batch in BATCH_SIZE batches, no all-in equity, no finalize pass."""
    from app.api.import_hands import BATCH_SIZE, _compute_financials, _flush_batch
    from app.parsers.ggpoker import parse_hand_history
    from app.stat_flags import compute_stat_flags

    _manual_hero(conn)
    pending = []
    with patch("app.api.import_hands._calc_equity", None):
        for raw in bench_hands():
            parsed = parse_hand_history(raw)
            pending.append((parsed, compute_stat_flags(parsed), _compute_financials(parsed)))
            if len(pending) >= BATCH_SIZE:
                _flush_batch(conn, pending)
                pending = []
        if pending:
            _flush_batch(conn, pending)


def processed_20k(conn: duckdb.DuckDBPyConnection) -> None:
    """The whole file through _process_hands (the real import, finalize included) into
    workspace 1, no all-in equity, heroes auto-detected."""
    from app.api.import_hands import _process_hands
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, [bench_text()], 1)


def processed_first(conn: duckdb.DuckDBPyConnection, n: str) -> None:
    """The first n hands (the file split on blank-line triples) as one text through
    _process_hands into workspace 1, all-in equity included, heroes auto-detected."""
    from app.api.import_hands import _process_hands
    _process_hands(conn, ["\n\n\n".join(bench_text().split("\n\n\n")[:int(n)])])


def flushed_finalized(conn: duckdb.DuckDBPyConnection, n: str) -> None:
    """Hero as a manual account, the first n hands in one _flush_batch (no all-in equity), then
    finalize_import (first/last seen, classifications, heroes)."""
    from app.api.import_hands import _compute_financials, _flush_batch, finalize_import
    from app.parsers.ggpoker import parse_hand_history
    from app.stat_flags import compute_stat_flags

    _manual_hero(conn)
    pending = []
    with patch("app.api.import_hands._calc_equity", None):
        for raw in bench_hands()[:int(n)]:
            parsed = parse_hand_history(raw)
            pending.append((parsed, compute_stat_flags(parsed), _compute_financials(parsed)))
        _flush_batch(conn, pending)
    finalize_import(conn, workspace_id=1)


INCREMENTAL_FIRST = 6000   # test_perf_incremental.FIRST


def incremental_first(conn: duckdb.DuckDBPyConnection) -> None:
    """test_perf_incremental's `live` database: Hero as a manual account, the first
    INCREMENTAL_FIRST hands through import_hand_texts (the auto-import path) with the full
    finalize, no all-in equity."""
    from app.api import import_hands as ih
    from app.parsers import ggpoker

    _manual_hero(conn)
    with patch("app.api.import_hands._calc_equity", None):
        ih.import_hand_texts(conn, [(t, ggpoker) for t in bench_hands()[:INCREMENTAL_FIRST]], 1,
                             full_finalize=True)


RECIPES = {
    "flushed_20k": flushed_20k,
    "processed_20k": processed_20k,
    "incremental_first": incremental_first,
    # name:argument
    "processed_first": processed_first,
    "flushed_finalized": flushed_finalized,
}


def _run_recipe(conn: duckdb.DuckDBPyConnection, recipe: str) -> None:
    name, _, arg = recipe.partition(":")
    RECIPES[name](conn, *([arg] if arg else []))


def build(path: Path, recipe: str) -> None:
    """Build `recipe` in memory, as the modules did, and save it to a new database file at
    `path`."""
    from app import data_generation
    from app.api.import_hands import reset_import_cache
    from app.db import init_schema
    from app.heroes import invalidate_hero_cache

    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    try:
        init_schema(conn)
        _run_recipe(conn, recipe)
        conn.execute(f"ATTACH '{path}' AS bench_dst")
        conn.execute("COPY FROM DATABASE memory TO bench_dst")
        conn.execute("CHECKPOINT bench_dst")   # all in the file, no WAL next to it
        conn.execute("DETACH bench_dst")
    finally:
        conn.close()
        reset_import_cache()
        invalidate_hero_cache()


@contextmanager
def _exclusive(lock_path: Path):
    """An exclusive lock on lock_path across processes (POSIX flock: released by the OS if the
    holder dies). Without fcntl (Windows) a no-op: `template` then gets a per-process dir."""
    try:
        import fcntl
    except ImportError:
        yield
        return
    with open(lock_path, "w") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def template(shared_dir: Path, recipe: str) -> Path:
    """The database file of `recipe` in shared_dir, built by the first caller. Other callers
    (other xdist workers) block on the lock until it is there; a builder that fails or dies
    leaves no file, so the next caller builds it. The file appears complete (rename)."""
    if os.name == "nt":   # no flock: one copy of the files per process
        shared_dir = shared_dir / str(os.getpid())
    shared_dir.mkdir(parents=True, exist_ok=True)
    stem = recipe.replace(":", "-")
    path = shared_dir / f"{stem}.duckdb"
    with _exclusive(shared_dir / f"{stem}.lock"):
        if not path.exists():
            partial = shared_dir / f"{stem}.partial.duckdb"
            partial.unlink(missing_ok=True)
            partial.with_name(partial.name + ".wal").unlink(missing_ok=True)
            build(partial, recipe)
            os.replace(partial, path)
    return path


def exercise(recipe: str, hands: int = 20) -> None:
    """Run `recipe` on the first `hands` hands into a throwaway database. For pytest-testmon,
    which picks the tests to rerun by the code each one ran: a test on a copy ran no import
    code, so without this a change to the parser or the import would not rerun it."""
    from app.api.import_hands import reset_import_cache
    from app.db import init_schema

    few = bench_hands()[:hands]
    text = "\n\n\n".join(bench_text().split("\n\n\n")[:hands])
    conn = duckdb.connect(":memory:")
    try:
        with patch(f"{__name__}.bench_hands", lambda: few), patch(f"{__name__}.bench_text", lambda: text):
            init_schema(conn)
            _run_recipe(conn, recipe)
    finally:
        conn.close()
        reset_import_cache()


def copy_to_memory(path: Path) -> duckdb.DuckDBPyConnection:
    """A new in-memory database with everything in the database file at `path`."""
    conn = duckdb.connect(":memory:")
    conn.execute(f"ATTACH '{path}' AS bench_src (READ_ONLY)")
    conn.execute("COPY FROM DATABASE bench_src TO memory")
    conn.execute("DETACH bench_src")
    return conn
