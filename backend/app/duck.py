"""DuckDB client helpers that behave the same on DuckDB 1.5 and 2.0.

DuckDB 2.0 (Python client) changed three things OHM relies on:
- `execute(...).fetch_arrow_table()` is gone (Arrow output only from a relation: `sql()`);
- a result left open by a partial read (`fetchone()` on a 1-row result counts: the result
  stays open until a fetch returns nothing) makes `register()`, `sql()` and appender flushes
  raise ResourceInUseException; `execute()` still replaces the open result;
- one connection used from two threads at once raises instead of waiting.
"""
from __future__ import annotations

import re

import duckdb

# Oldest DuckDB the code runs on (the tests run on 1.5.6 and 2.0). Older clients lack APIs OHM
# calls, e.g. execute().to_arrow_table() (new in 1.5), and would fail deep inside a rebuild.
MIN_VERSION = (1, 5)


def check_version(version: str = duckdb.__version__) -> None:
    """Refuse to start on a DuckDB older than MIN_VERSION, e.g. a dev environment that missed
    `make setup` after requirements.txt moved on."""
    m = re.match(r"(\d+)\.(\d+)", version)
    if m is None or (int(m.group(1)), int(m.group(2))) < MIN_VERSION:
        need = ".".join(map(str, MIN_VERSION))
        raise RuntimeError(
            f"DuckDB {version} is too old: Mimir Poker needs DuckDB {need} or newer "
            f"(backend/requirements.txt). Run `make setup`."
        )

# 1.x: execute().to_arrow_table() is the fast path (fetch_arrow_table() is deprecated in 1.5;
# sql(q, params=...) is ~7x slower there). 2.0: execute() results copy and warn, sql() is fast.
_V1 = duckdb.__version__.startswith("1.")


def finish(db) -> None:
    """End a result left open by fetchone()/fetchmany() (no-op on DuckDB 1.x)."""
    complete = getattr(db, "complete", None)
    if complete is not None:
        complete()


def fetch_arrow(db, sql: str, params=None):
    """The whole result of `sql` as a pyarrow.Table."""
    if _V1:
        return db.execute(sql, params or []).to_arrow_table()
    finish(db)
    return db.sql(sql, params=params or None).to_arrow_table()


def register(db, name: str, obj) -> None:
    """`db.register(name, obj)`, after ending any result left open on `db`."""
    finish(db)
    db.register(name, obj)


def one(db, sql: str, params=None):
    """First row of `sql` (or None), with the result read to its end."""
    rows = db.execute(sql, params or []).fetchall()
    return rows[0] if rows else None
