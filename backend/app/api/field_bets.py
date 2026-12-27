"""The Field's bet-facts blocks (docs/specs/FIELD.md §7, §8, §9, §14.6; contract
frontend/src/lib/opponents/types.ts):

    GET /api/field/responses    ResponsesResponse    Response to your bets
    GET /api/field/aggression   AggressionResponse   How they fight back
    GET /api/field/showdowns    ShowdownsResponse    What they show down
    GET /api/field/name-sizes   NameSizesResponse    What a name showed by size

The first three take the parameters of GET /api/general (the filter as a `chain` of the General
screen's matrix step kinds, the target, the session type) plus `cohort` (default 'all'; showdowns
also `line` and `pot`), so they count inside exactly the hands the Stats tab counts for the
target. Name sizes takes `workspace_id`, `player_id` and `session_type` (no filter). A bad chain,
session type, cohort, line or pot is a 422, an unknown player or alias a 404. Without a target
(no hero yet, an alias without players) the answer has every row and bucket with zeros.

Every read is a GET (no `data_version.READ_ONLY_POSTS` entry), SQL only: no heavy slot. Numbers in
app/field_bets.py.
"""

from __future__ import annotations

import threading

from fastapi import APIRouter, HTTPException, Query

from app import field_bets as fb
from app.api.opponents import (
    _ALIAS_DOC,
    _CHAIN_DOC,
    _PLAYER_DOC,
    _PLAYERS_DOC,
    _SESSION_DOC,
    _resolve,
)
from app.db import get_read_cursor
from app.field_cohorts import parse_cohort
from app.session_scope import session_query

router = APIRouter()

_COHORT_DOC = "all (default) | reg | fish | untyped (FIELD.md §3)"

_tables_ready = False
_tables_lock = threading.Lock()


def _ensure_tables() -> None:
    """The bet-facts tables exist before a reader joins them. The startup creates them
    (app/db.py init: `bet_facts_schema.ensure_schema`); this covers a process whose database was
    opened by older code (a dev server reloaded onto new code). Checked once per process on a read
    cursor; the write lock only when missing."""
    global _tables_ready
    if _tables_ready:
        return
    with _tables_lock:
        if _tables_ready:
            return
        from app.bet_facts_schema import TABLES, ensure_schema
        from app.db import db_lock, get_db
        cur = get_read_cursor()
        have = {r[0] for r in cur.execute(
            "SELECT table_name FROM duckdb_tables() WHERE database_name = current_database() "
            "AND schema_name = current_schema()").fetchall()}
        if not set(TABLES) <= have:
            with db_lock():
                ensure_schema(get_db())
        _tables_ready = True


def _request(chain, workspace_id, player_id, alias_id, session_type, player_ids, cohort):
    """(db, session, target or None, fsql, fparams, cohort) of a filtered bet-facts request."""
    session_query(session_type)          # 422 before anything else
    _ensure_tables()
    db, session, target, fsql, fparams, _steps, _ds = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    key = parse_cohort(cohort)
    return db, session, target, fsql, fparams, key


@router.get("/field/responses", response_model=fb.ResponsesResponse)
def get_responses(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
    cohort: str | None = Query(None, description=_COHORT_DOC),
) -> fb.ResponsesResponse:
    db, session, target, fsql, fparams, key = _request(
        chain, workspace_id, player_id, alias_id, session_type, player_ids, cohort)
    if target is None:
        return fb.empty_responses(session, key)
    return fb.cached_responses(db, target, workspace_id, fsql, fparams, key)


@router.get("/field/aggression", response_model=fb.AggressionResponse)
def get_aggression(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
    cohort: str | None = Query(None, description=_COHORT_DOC),
) -> fb.AggressionResponse:
    db, session, target, fsql, fparams, key = _request(
        chain, workspace_id, player_id, alias_id, session_type, player_ids, cohort)
    if target is None:
        return fb.empty_aggression(session, key)
    return fb.cached_aggression(db, target, workspace_id, fsql, fparams, key)


@router.get("/field/showdowns", response_model=fb.ShowdownsResponse)
def get_showdowns(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
    cohort: str | None = Query(None, description=_COHORT_DOC),
    line: str | None = Query(None, description="all | barrel | after_check | lead | raise"),
    pot: str | None = Query(None, description="all (default) | srp | 3bp | multiway"),
) -> fb.ShowdownsResponse:
    line = line or "all"
    pot = pot or "all"
    if line not in fb.SHOWDOWN_LINES:
        raise HTTPException(status_code=422,
                            detail=f"line must be one of {', '.join(fb.SHOWDOWN_LINES)}")
    if pot not in fb.SHOWDOWN_POTS:
        raise HTTPException(status_code=422,
                            detail=f"pot must be one of {', '.join(fb.SHOWDOWN_POTS)}")
    db, session, target, fsql, fparams, key = _request(
        chain, workspace_id, player_id, alias_id, session_type, player_ids, cohort)
    if target is None:
        return fb.empty_showdowns(session, key, line, pot)
    return fb.cached_showdowns(db, target, workspace_id, fsql, fparams, key, line, pot)


@router.get("/field/name-sizes", response_model=fb.NameSizesResponse)
def get_name_sizes(
    player_id: int = Query(..., description="The name (players.id)"),
    workspace_id: int = Query(...),
    session_type: str | None = Query(None, description=_SESSION_DOC),
) -> fb.NameSizesResponse:
    session = session_query(session_type)
    _ensure_tables()
    db = get_read_cursor()
    if not db.execute("SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone():
        raise HTTPException(status_code=404, detail="Player not found")
    return fb.cached_name_sizes(db, workspace_id, player_id, session)
