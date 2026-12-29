"""Durable data fingerprint (`GET /api/data-version`).

The frontend keeps a few screens' responses in IndexedDB (frontend/src/lib/persist/) and shows
them on the next launch only if the fingerprint it stored them under equals the backend's
fingerprint at that launch. That is safe only if the fingerprint

1. changes after every change of anything a response can show, and
2. never takes a value it had before once it has moved on.

Under those two rules a response the frontend fetched after seeing fingerprint F holds the data
of state F whenever the fingerprint is still F later (argument in the header of
frontend/src/lib/persist/query-persist.ts).

Components:

- `db_id`: random id of the database file, in `settings`. Drawn when the file is first opened,
  after a restore (`/import/database`) or a clear, and when the previous run did not close the
  file cleanly, so whatever that run left half-written can't match anything persisted under its
  fingerprints. "Cleanly": `close_db` wrote the sidecar file `poker.duckdb.dataversion` naming
  the session id that run stored in the file at its start (crash, kill, a lost WAL or a file
  copied in from elsewhere don't match).
- `revision`: "<counter>-<token>". An in-memory change count moves on every change
  (`note_change`):
  - every data_generation bump (imports, auto-import ticks, rebuilds, finalize, deletes, the
    app settings that move numbers), registered below;
  - every API request that is not a GET (DataVersionMiddleware in main.py): every config
    section, app setting, hero account, identity / alias, tag, mark, note, saved spots,
    workspace and checkpoint write, without a per-endpoint call to forget. The only
    exceptions are the POST endpoints that only read (READ_ONLY_POSTS); the GET endpoints that
    write (WRITING_GETS) count as writes.
  Imports and auto-import ticks commit their finalize writes (heroes, classification) with
  the hands, before the bump that announces them.
  The token hashes the stored base, a random per-run nonce and the count, so two runs that
  start from the same file never produce the same revision. A clean close (`close_db`) stores
  the current revision in the sidecar as the next run's base: the next launch starts with the
  same fingerprint, and its persisted cache restores.
- `hands`, `max_hp_id`: COUNT(hands) and MAX(hand_players.id), read with the fingerprint, so
  a commit of new hands changes it at once (before the bump that follows the commit).
- `stat_version` (code and stored) and `app_version`.

The revision is read before the SQL part: a fingerprint read in the middle of a change is then
at worst (old revision, new hands), a value no later state can have.

While a background rebuild runs the fingerprint is None: nothing is persisted or restored.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import secrets
import threading
from pathlib import Path

from app import data_generation

log = logging.getLogger(__name__)

DB_ID_KEY = "data_version.db_id"
REVISION_KEY = "data_version.revision"
SESSION_KEY = "data_version.session"

# POST endpoints that only read (their bodies carry a query): they don't move the revision
READ_ONLY_POSTS = frozenset({
    "/api/study/v1/compare",
    "/api/study/v1/decisions",
    "/api/reports/spot",
    "/api/reports/split",
    "/api/reports/preflop-range",
    "/api/reports/hand-strength",
    "/api/reports/spot-tree",
    "/api/reports/spot-lines",
    "/api/tournaments/focus",
    "/api/study/practice",
    "/api/study/draw",
    "/api/money/months",
    "/api/shutdown",
    # Local permissions use a separate file. No MCP operation writes to DuckDB.
    "/api/platform/v1/connect",
    "/api/platform/v1/disconnect",
    "/api/platform/v1/call",
    "/api/platform/v1/preview-database",
    "/api/platform/v1/approve",
    "/api/platform/v1/stop",
    "/api/platform/v1/revoke-codex",
    "/api/platform/v1/revoke-client",
    "/api/platform/v1/setup-info",
    "/api/platform/v1/setup-client",
    "/api/platform/v1/validate-template",
})

# GET endpoints that write: they move the revision like a write (none at the moment)
WRITING_GETS: frozenset[str] = frozenset()

_lock = threading.Lock()
_conn_id: int | None = None   # id() of the connection the state below was loaded from
_db_id = ""
_base_counter = 0
_base_token = ""
_nonce = ""
_changes = 0
_session = ""
_disabled = False  # on_open failed: no fingerprint this run


def note_change() -> None:
    """Something a response can show may have changed (call after the change)."""
    global _changes
    with _lock:
        _changes += 1


@data_generation.on_bump
def _on_data_change() -> None:
    note_change()


def _new_token() -> str:
    return secrets.token_hex(8)


def _parse_revision(value: str | None) -> tuple[int, str]:
    if value:
        counter, _, token = value.partition("-")
        if counter.isdigit() and token:
            return int(counter), token
    return 0, _new_token()


def _revision_locked() -> str:
    if _changes == 0:
        return f"{_base_counter}-{_base_token}"
    token = hashlib.sha256(f"{_base_token}|{_nonce}|{_changes}".encode()).hexdigest()[:16]
    return f"{_base_counter + _changes}-{token}"


def _read_setting(conn, key: str) -> str | None:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", [key]).fetchone()
    return row[0] if row else None


def _load_locked(conn, *, fresh_identity: bool, revision: str | None = None) -> None:
    global _conn_id, _db_id, _base_counter, _base_token, _nonce, _changes, _session
    db_id = _read_setting(conn, DB_ID_KEY)
    _base_counter, _base_token = _parse_revision(revision or _read_setting(conn, REVISION_KEY))
    if fresh_identity or not db_id:
        db_id = _new_token()
    _db_id = db_id
    _nonce = _new_token()
    _session = _new_token()
    _changes = 0
    _conn_id = id(conn)


def _store_locked(conn) -> None:
    conn.executemany("INSERT OR REPLACE INTO settings VALUES (?, ?)", [
        [DB_ID_KEY, _db_id],
        [REVISION_KEY, f"{_base_counter}-{_base_token}"],
        [SESSION_KEY, _session],
    ])


def _sidecar() -> Path:
    from app.db import DB_PATH
    return DB_PATH.with_name(DB_PATH.name + ".dataversion")


def _read_sidecar() -> dict:
    try:
        v = json.loads(_sidecar().read_text())
        return v if isinstance(v, dict) else {}
    except Exception:
        return {}


def on_open(conn) -> None:
    """The backend opened the database file (get_db). The previous run closed it cleanly if the
    sidecar names the session stored in the file: its final revision becomes the base. Otherwise
    (crash, kill, lost WAL, a file copied in from elsewhere) a new identity is drawn. Stores the
    identity, the base and a new session id in the file."""
    global _disabled
    with _lock:
        try:
            side = _read_sidecar()
            clean = (bool(side.get("session")) and side.get("session") == _read_setting(conn, SESSION_KEY)
                     and side.get("db_id") == _read_setting(conn, DB_ID_KEY))
            if not clean:
                log.info("Database not closed cleanly by the last run (or replaced): new data identity")
            _load_locked(conn, fresh_identity=not clean, revision=side.get("revision") if clean else None)
            _store_locked(conn)
            _disabled = False
        except Exception:
            log.exception("Data version unavailable: the persisted query cache stays off")
            _disabled = True


def on_close(conn) -> None:
    """Clean close (close_db): the current revision goes to the sidecar file, the next run's base.
    Nothing is written to the database here: a write just before close_db's CHECKPOINT makes the
    checkpoint fail while any read cursor is still open (and an export would then copy a file
    without the WAL's contents)."""
    global _conn_id
    with _lock:
        if _conn_id != id(conn) or _disabled:
            return  # never loaded for this connection: nothing to carry over
        _conn_id = None  # the next connection loads again (on_open)
        record = {"db_id": _db_id, "session": _session, "revision": _revision_locked()}
    path = _sidecar()
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(record))
    os.replace(tmp, path)


def new_identity(conn) -> None:
    """The file's contents were replaced (restore, clear): nothing persisted may match."""
    with _lock:
        _load_locked(conn, fresh_identity=True)
        _store_locked(conn)


_app_version: str | None = None


def app_version() -> str:
    """The app's version: OHM_APP_VERSION (Electron passes app.getVersion()), else the repo's
    package.json (dev)."""
    global _app_version
    if _app_version is None:
        v = os.environ.get("OHM_APP_VERSION", "").strip()
        if not v:
            try:
                pkg = Path(__file__).resolve().parents[2] / "package.json"
                v = str(json.loads(pkg.read_text())["version"])
            except Exception:
                v = "unknown"
        _app_version = v
    return _app_version


def fingerprint(cur) -> dict | None:
    """The current fingerprint (see the module docstring), or None while it can't be trusted
    (background rebuild). `cur`: a read cursor of the app's connection."""
    from app import db as app_db
    if _disabled or app_db.get_rebuild_status()["active"]:
        return None
    conn = app_db._conn
    with _lock:
        if conn is not None and _conn_id != id(conn):
            # A connection opened without on_open (tests patch app.db._conn): load it as is
            _load_locked(conn, fresh_identity=False)
        db_id, revision = _db_id, _revision_locked()
    hands, max_hp_id, stored_sv = cur.execute(
        "SELECT (SELECT COUNT(*) FROM hands), (SELECT MAX(id) FROM hand_players), "
        "(SELECT value FROM settings WHERE key = 'stat_version')"
    ).fetchone()
    parts = {
        "db_id": db_id,
        "revision": revision,
        "hands": int(hands or 0),
        "max_hp_id": int(max_hp_id or 0),
        "stat_version": f"{app_db.STAT_VERSION}/{stored_sv}",
        "app_version": app_version(),
    }
    digest = hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest()[:24]
    return {"version": digest, **parts}


__all__ = ["READ_ONLY_POSTS", "WRITING_GETS", "note_change", "on_open", "on_close", "new_identity",
           "fingerprint", "app_version"]
