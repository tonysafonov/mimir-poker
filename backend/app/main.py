import hmac
import logging
import os
import re
import threading

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.formparsers import MultiPartParser

from app import db as app_db, storage_format
from app.data_version import app_version
from app.db import (
    get_db, close_db, get_read_cursor, get_rebuild_status, get_wal_recovery,
    init_request_cursors, cleanup_request_cursors, request_shutdown,
)
from app.api import import_hands, import_h2n, import_tracker, stats, reports, settings, hands, cash_drop, sessions, session_types, players, population, workspaces, checkpoints, compare, identities
from app.api import general
from app.api import study as study_api
from app.api import general_popup, general_audit
from app.api import reports_lite
from app.api import heroes as heroes_api
from app.api import app_settings as app_settings_api
from app.api import config as config_api
from app.api import damaged_hands as damaged_hands_api
from app.api import unsupported_hands as unsupported_hands_api
from app.api import marked_hands as marked_hands_api
from app.api import auto_import as auto_import_api
from app.api import debug as debug_api
from app.api import tournaments as tournaments_api
from app.api import tournament_focus as tournament_focus_api
from app.api import spot_tree as spot_tree_api
from app.api import saved_spots as saved_spots_api
from app.api import home as home_api
from app.api import platform as platform_api
from app.platform import action_cache
from app.api import opponents as opponents_api
from app.api import field_bets as field_bets_api
from app.api import field_more as field_more_api
from app.api import names as names_api
from app.api import money as money_api
from app import auto_import
from app import bet_facts_backfill
from app.api import study_journal, study_practice
from app import data_version
from app.local_access import LocalAccess

MultiPartParser.max_part_size = 50 * 1024 * 1024  # 50MB

_SECRET_PARAM = re.compile(r"((?:^|[?&])(?:password|pass|pwd)=)[^&#\s]*", re.IGNORECASE)


class RedactSecretsFilter(logging.Filter):
    """Access log lines never show a password query parameter (a stale client may still send
    one in a request URL)."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and args:
            record.args = tuple(_SECRET_PARAM.sub(r"\1***", a) if isinstance(a, str) else a for a in args)
        if isinstance(record.msg, str) and "=" in record.msg:
            record.msg = _SECRET_PARAM.sub(r"\1***", record.msg)
        return True


logging.getLogger("uvicorn.access").addFilter(RedactSecretsFilter())

# The version comes from the root package.json (the one place it is written), see data_version.app_version
_port = os.getenv("OHM_DESKTOP_PORT")
app = FastAPI(title="Mimir Poker", version=app_version(),
              openapi_url=None if _port else "/openapi.json")

if not _port:
    # Dev mode: frontend on :4242, API on :4243 — need CORS
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:4242"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

class CursorCleanupMiddleware:
    """Closes the read cursors a request opened, after its response has been sent completely.

    Pure ASGI on purpose. The former BaseHTTPMiddleware ran its cleanup as soon as the
    response headers were out, so cursors a StreamingResponse generator opened later (NDJSON
    import progress) were never closed; it also piped every body through an extra memory
    stream and task. Here the cleanup runs when the inner app returns, which for a streaming
    response is after the last chunk (and after background tasks).
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        token = init_request_cursors()
        try:
            await self.app(scope, receive, send)
        finally:
            cleanup_request_cursors(token)


class DataVersionMiddleware:
    """Moves the data version (app/data_version.py) after every API request that can write:
    every method but GET/HEAD/OPTIONS, except the POST endpoints that only read, plus the GET
    endpoints that write. Once when the response starts (the endpoint has returned, so its
    writes are done, and the client can't act on the response before the move) and once more
    when the request ends (a streaming response writes while it streams). Background work a
    request starts moves it through data_generation. Status codes don't matter: a failed
    request may have written part of its change."""

    _SAFE = frozenset({"GET", "HEAD", "OPTIONS"})

    def __init__(self, app) -> None:
        self.app = app

    @classmethod
    def _writes(cls, method: str, path: str) -> bool:
        if not path.startswith("/api/"):
            return False
        if method == "POST" and path.removeprefix("/api") in import_tracker.RETIRED_PATHS:
            return False  # A retired endpoint only returns export instructions.
        if method in cls._SAFE:
            return path in data_version.WRITING_GETS
        return path not in data_version.READ_ONLY_POSTS

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or not self._writes(scope["method"], scope["path"]):
            await self.app(scope, receive, send)
            return

        async def send_moving(message) -> None:
            if message["type"] == "http.response.start":
                data_version.note_change()
            await send(message)

        try:
            await self.app(scope, receive, send_moving)
        finally:
            data_version.note_change()


class StatUpgradeMiddleware:
    """Keep the old database intact until the rebuild commits. Health, data
    management and retry remain available even after a failed migration.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] != "OPTIONS":
            path = scope["path"]
            if path.startswith(("/api/general", "/api/reports", "/api/opponents",
                                "/api/field", "/api/spots", "/api/hands", "/api/home",
                                "/api/marked", "/api/saved-spots")):
                if get_rebuild_status().get("incompatible") or storage_format.status()["active"]:
                    response = JSONResponse(
                        {"detail": "Statistics need a database rebuild before they can be displayed."},
                        status_code=503, headers={"Retry-After": "3"})
                    await response(scope, receive, send)
                    return
        await self.app(scope, receive, send)


app.add_middleware(StatUpgradeMiddleware)
app.add_middleware(CursorCleanupMiddleware)
app.add_middleware(DataVersionMiddleware)

# Reject untrusted clients before any request can open the database, even for health.
app.add_middleware(LocalAccess, desktop_port=_port, token=os.getenv("OHM_SESSION_TOKEN"))

app.include_router(study_practice.router, prefix="/api/study", tags=["study"])
app.include_router(study_journal.router, prefix="/api/study", tags=["study"])
app.include_router(import_hands.router, prefix="/api")
app.include_router(import_h2n.router, prefix="/api")
app.include_router(import_tracker.router, prefix="/api")
app.include_router(stats.router, prefix="/api")
app.include_router(reports.router, prefix="/api")
app.include_router(settings.router, prefix="/api")
app.include_router(hands.router, prefix="/api")
app.include_router(cash_drop.router, prefix="/api")
app.include_router(sessions.router, prefix="/api")
app.include_router(session_types.router, prefix="/api")
app.include_router(players.router, prefix="/api")
app.include_router(population.router, prefix="/api")
app.include_router(workspaces.router, prefix="/api", tags=["workspaces"])
app.include_router(checkpoints.router, prefix="/api", tags=["checkpoints"])
app.include_router(compare.router, prefix="/api", tags=["compare"])
app.include_router(identities.router, prefix="/api", tags=["identities"])
app.include_router(general.router, prefix="/api", tags=["general"])
app.include_router(general_popup.router, prefix="/api", tags=["general"])
app.include_router(general_audit.router, prefix="/api", tags=["general"])
app.include_router(reports_lite.router, prefix="/api", tags=["reports"])
app.include_router(heroes_api.router, prefix="/api", tags=["heroes"])
app.include_router(app_settings_api.router, prefix="/api", tags=["settings"])
app.include_router(config_api.router, prefix="/api", tags=["config"])
app.include_router(marked_hands_api.router, prefix="/api", tags=["marked-hands"])
app.include_router(auto_import_api.router, prefix="/api", tags=["import"])
app.include_router(debug_api.router, prefix="/api", tags=["debug"])
app.include_router(tournaments_api.router, prefix="/api", tags=["tournaments"])
app.include_router(tournament_focus_api.router, prefix="/api", tags=["tournaments"])
app.include_router(spot_tree_api.router, prefix="/api", tags=["reports"])
app.include_router(saved_spots_api.router, prefix="/api", tags=["spots"])
app.include_router(platform_api.router, prefix="/api", tags=["platform"])
app.include_router(home_api.router, prefix="/api", tags=["home"])
app.include_router(opponents_api.router, prefix="/api", tags=["opponents"])
app.include_router(field_bets_api.router, prefix="/api", tags=["field"])
app.include_router(field_more_api.router, prefix="/api", tags=["field"])
app.include_router(names_api.router, prefix="/api", tags=["names"])
app.include_router(money_api.router, prefix="/api", tags=["money"])
app.include_router(damaged_hands_api.router, prefix="/api", tags=["hands"])
app.include_router(study_api.router, prefix="/api/study/v1", tags=["study"])
app.include_router(unsupported_hands_api.router, prefix="/api", tags=["hands"])


def _open_db_in_background() -> None:
    try:
        get_db()
    except Exception:
        logging.getLogger(__name__).exception("Opening the database failed")
    finally:
        storage_format.clear_pending()
    # After the conversion and the stat-version check (both in get_db)
    bet_facts_backfill.start()


@app.on_event("startup")
def startup():
    if storage_format.needs_conversion(app_db.DB_PATH):
        # The one-time format conversion takes seconds (~2 s per 100k hands): open the DB on a
        # thread so the server answers /api/health (with progress) meanwhile. Other requests
        # wait for the DB lock, as during any write.
        storage_format.mark_pending()
        threading.Thread(target=_open_db_in_background, daemon=True, name="db-convert").start()
    else:
        get_db()
        action_cache.remember_startup()
        # Bet facts of hands imported before they existed (FIELD.md §6.3); after get_db, which
        # ran the stat-version check. With a pending conversion the converting thread starts it.
        bet_facts_backfill.start()
    auto_import.start()  # idle unless the auto_import config section is enabled


@app.on_event("shutdown")
def shutdown():
    # Stop any running import/rebuild (it rolls back) so the lock frees up,
    # then checkpoint and close.
    request_shutdown()
    auto_import.stop()
    bet_facts_backfill.stop()
    close_db()


@app.post("/api/shutdown")
def shutdown_server(x_ohm_shutdown_token: str | None = Header(default=None)):
    """Graceful exit for the packaged app.

    Electron calls this on quit instead of killing the process: a hard kill
    (TerminateProcess on Windows) skips close_db() and can leave a WAL that
    fails to replay. The token comes from Electron via OHM_SHUTDOWN_TOKEN;
    the custom header also means a web page can't trigger this cross-origin.
    """
    expected = os.environ.get("OHM_SHUTDOWN_TOKEN")
    if not expected or not x_ohm_shutdown_token or not hmac.compare_digest(
        expected, x_ohm_shutdown_token
    ):
        raise HTTPException(status_code=403, detail="Forbidden")
    request_shutdown()
    server = getattr(app.state, "server", None)
    if server is not None:
        server.should_exit = True
    return {"status": "shutting_down"}


@app.get("/api/health")
def health(workspace_id: int = 1):
    conversion = storage_format.status()
    if conversion["active"]:
        # Skip DB queries: the conversion holds the DB lock and the connection isn't open yet
        return {
            "status": "ok",
            "hands": conversion["hands"],
            "rebuilding": False,
            "rebuild_required": False,
            "upgrading_storage": True,
            "storage_upgrade_progress": {
                "processed": conversion["processed"],
                "total": conversion["total"],
            },
        }
    rebuild = get_rebuild_status()
    if rebuild["active"]:
        # Skip DB query during rebuild — the write transaction blocks read cursors
        return {
            "status": "ok",
            "hands": rebuild["total"],
            "rebuilding": True,
            "rebuild_required": False,
            "rebuild_progress": {
                "processed": rebuild["processed"],
                "total": rebuild["total"],
            },
        }
    try:
        row = get_read_cursor().execute(
            "SELECT COUNT(*) FROM hands WHERE workspace_id = ?", [workspace_id]
        ).fetchone()
        hand_count = row[0] if row else 0
    except Exception:
        hand_count = 0
    reason = None
    try:
        from app.config_sections import rebuild_reason, rebuild_required
        needs_rebuild = rebuild_required(get_read_cursor())
        if needs_rebuild:
            reason = rebuild_reason(get_read_cursor())
    except Exception:
        needs_rebuild = False
    resp = {"status": "ok", "hands": hand_count, "rebuilding": False, "rebuild_required": needs_rebuild}
    if reason:
        resp["rebuild_reason"] = reason
    if rebuild["error"]:
        resp["rebuild_error"] = rebuild["error"]
    wal_recovery = get_wal_recovery()
    if wal_recovery:
        resp["wal_recovery"] = wal_recovery
    skipped = storage_format.skipped()
    if skipped:
        resp["storage_upgrade_skipped"] = skipped
    return resp


@app.get("/api/data-version")
def get_data_version():
    """Durable fingerprint of everything the UI can show (app/data_version.py): the persisted
    query cache restores only under the same value. `version` is null while it can't be trusted
    (background rebuild)."""
    try:
        fp = data_version.fingerprint(get_read_cursor())
    except Exception:
        logging.getLogger(__name__).exception("Data version failed")
        fp = None
    return fp if fp is not None else {"version": None}
