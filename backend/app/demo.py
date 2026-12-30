"""Public analytics only. No desktop startup, local access grants, uploads or SQL interface."""
from __future__ import annotations

import gzip
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Annotated
from pydantic import BaseModel, Field, TypeAdapter, ValidationError
from urllib.parse import parse_qsl, urlencode

import duckdb
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from app import db
from app.api import (
    app_settings, cash_drop, checkpoints, compare, config, field_bets, field_more, general,
    general_audit, general_popup, hands, heroes, home, identities, marked_hands, money,
    names, opponents, players, population, reports, reports_lite, saved_spots, session_types,
    sessions, settings, spot_tree, stats, study, study_practice, tournament_focus,
    tournaments, workspaces,
)

# Only whole path templates from these routers are eligible. A new desktop route is private by default.
GET = frozenset("""
/stats/hero /stats/detail/{stat_key}/hands /reports/graph /reports/filter-options
/reports/breakdown /reports/drift /reports/cash-drop /reports/quick-filters /settings
/hands /hands/biggest-calls /hands/{hand_id} /sessions /sessions/live /session-types
/players /players/ids /players/{player_id} /players/{player_id}/stats /players/{player_id}/head-to-head
/population/overview /population/full-stats /workspaces /workspaces/{workspace_id}
/workspaces/{workspace_id}/months /workspaces/{workspace_id}/checkpoints /workspaces/{workspace_id}/heroes
/compare/stats /identities/targets /identities /identities/{identity_id} /identities/{identity_id}/stats
/general /general/cell/{cell_id}/detail /general/cell/{cell_id}/no-allin
/general/cell/{cell_id}/action-ranges /general/cell/{cell_id}/next-actions /general/cell/{cell_id}/hands
/general/cell/{cell_id}/audit /sites /app-settings /config/{section} /tag-defs
/tournaments/{site_id}/{tournament_id}/summary /spots/saved /home/career
/opponents/field /opponents/composition /field/responses /field/aggression /field/showdowns
/field/name-sizes /field/audits/checkback /field/audits /field/shoves /names/seat-facts
/names/{player_id}/card /names/{player_id}/notes /money/hero /study/v1/options
""".split())
POST = frozenset("""
/reports/spot /reports/split /reports/preflop-range /reports/hand-strength /reports/spot-tree
/reports/spot-lines /money/months /tournaments/focus /study/v1/compare /study/v1/decisions
/study/draw /study/practice
""".split())


def open_sample(archive: Path):
    # One immutable snapshot per instance. A fresh process must never fall back to a user DB.
    with db.db_lock():
        if db._conn is not None:
            raise RuntimeError("Start the public demo in its own process")
        with tempfile.TemporaryDirectory(prefix="mimir-web-") as folder:
            path = Path(folder) / "sample.duckdb"
            with gzip.open(archive, "rb") as src, path.open("wb") as dest:
                shutil.copyfileobj(src, dest)
            conn = duckdb.connect(str(path), read_only=True, config={
                "threads": 1, "memory_limit": "1GB", "enable_external_access": False,
            })
            sample = conn.execute("""
                SELECT count(*), count(*) FILTER (WHERE session_type = 'tournament' OR workspace_id <> 1)
                FROM hands
            """).fetchone()
            if sample != (20000, 0):
                conn.close()
                raise RuntimeError("Invalid public sample")
            db._conn = conn
            # On Unix the descriptor remains live after unlink. No state survives instance disposal.


class Mark(BaseModel):
    # Only synthetic IDs, no note or tag names.
    hand: str = Field(pattern=r"^[A-Z]+SIM[0-9]{5}$")
    player: int = Field(ge=1, le=1_000_000)
    tags: list[Annotated[int, Field(ge=1, le=10000)]] | None = Field(max_length=20)


marks = TypeAdapter(Annotated[list[Mark], Field(max_length=100)])


def overlay(rows):
    def apply(cursor):
        # DuckDB TEMP tables shadow the immutable snapshot only on this request's cursor.
        cursor.execute("CREATE TEMP TABLE marked_hands AS SELECT * FROM marked_hands")
        cursor.execute("CREATE TEMP TABLE marked_hand_tags AS SELECT * FROM marked_hand_tags")
        for row in rows:
            pair = [row.hand, row.player]
            cursor.execute("DELETE FROM marked_hands WHERE hand_id=? AND player_id=?", pair)
            cursor.execute("DELETE FROM marked_hand_tags WHERE hand_id=? AND player_id=?", pair)
            if row.tags is not None:
                cursor.execute("INSERT INTO marked_hands VALUES (1, ?, ?, now())", pair)
                for position, tag in enumerate(row.tags):
                    cursor.execute("INSERT INTO marked_hand_tags VALUES (1, ?, ?, ?, ?)", [*pair, tag, position])
    return apply


class DemoRequests:
    """One Vercel function URL, routed in-process to the explicitly mounted FastAPI reads."""

    def __init__(self, app):
        self.app = app
        self.slots = threading.BoundedSemaphore(12)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                message.setdefault("headers", []).append((b"cache-control", b"private, no-store"))
            await send(message)

        async def reject(status):
            await JSONResponse({"detail": "Unavailable in demo"}, status_code=status)(scope, receive, send)

        if scope["path"] != "/api/demo" or scope["method"] not in {"GET", "POST"}:
            return await reject(404)
        query = scope["query_string"]
        if len(query) > 16384:
            return await reject(414)
        pairs = parse_qsl(query.decode("ascii", errors="ignore"), keep_blank_values=True)
        routes = [v for k, v in pairs if k == "route"]
        if len(routes) != 1:
            return await reject(404)
        route = routes[0]
        params = urlencode([(k, v) for k, v in pairs if k != "route"]).encode()
        if not route.startswith("/api/") or len(route) > 256 or ".." in route:
            return await reject(404)
        if not self.slots.acquire(blocking=False):
            return await reject(429)
        token = db.init_request_cursors()
        mark_token = None
        try:
            payload = dict(scope["headers"]).get(b"x-demo-marks")
            if payload and route.startswith("/api/hands"):
                if len(payload) > 7000:
                    return await reject(413)
                try:
                    edits = marks.validate_json(payload)
                except ValidationError:
                    return await reject(422)
                mark_token = hands.mark_overlay.set(overlay(edits))
            if scope["method"] == "POST":
                content_type = dict(scope["headers"]).get(b"content-type", b"")
                if content_type.partition(b";")[0].lower() != b"application/json":
                    return await reject(415)
                body = bytearray()
                while True:
                    msg = await receive()
                    if msg["type"] == "http.disconnect":
                        return
                    body.extend(msg["body"])
                    if len(body) > 65536:
                        return await reject(413)
                    if not msg.get("more_body"):
                        break
                async def buffered():
                    nonlocal body
                    if body is None:
                        return await receive()
                    data, body = bytes(body), None
                    return {"type": "http.request", "body": data, "more_body": False}
                reader = buffered
            else:
                reader = receive
            await self.app(dict(scope, path=route, raw_path=route.encode(), query_string=params), reader, private_send)
        finally:
            if mark_token is not None:
                hands.mark_overlay.reset(mark_token)
            db.cleanup_request_cursors(token)
            self.slots.release()


def create_app(archive: Path) -> FastAPI:
    open_sample(archive)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    app.add_middleware(DemoRequests)
    for module in (
        app_settings, cash_drop, checkpoints, compare, config, field_bets, field_more, general,
        general_audit, general_popup, hands, heroes, home, identities, marked_hands, money,
        names, opponents, players, population, reports, reports_lite, saved_spots, session_types,
        sessions, settings, spot_tree, stats, study, study_practice, tournament_focus,
        tournaments, workspaces,
    ):
        prefix = "/study/v1" if module is study else "/study" if module is study_practice else ""
        for route in module.router.routes:
            if not isinstance(route, APIRoute):
                continue
            path = prefix + route.path
            if (route.methods == {"GET"} and path in GET) or (route.methods == {"POST"} and path in POST):
                app.add_api_route("/api" + path, route.endpoint, methods=list(route.methods),
                                  response_model=route.response_model,
                                  response_model_exclude_none=route.response_model_exclude_none)

    @app.post("/api/study/verify")
    def verify(request: study_practice.PracticeRequest):
        # Bind a local exercise to the exact original hands without uploading the journal.
        if not request.queue:
            raise HTTPException(422, "Missing decisions")
        with study.study_snapshot() as cursor:
            page = study_practice.practice_page(cursor, request)
            return [{"hand_id": d.hand_id, "action_index": d.action_index, "fingerprint": d.fingerprint}
                    for d in page.decisions]

    @app.get("/api/health")
    def health():
        return {"status": "ok", "hands": 20000, "rebuilding": False, "rebuild_required": False,
                "demo": "live"}

    return app
