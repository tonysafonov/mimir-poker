"""The Field's "Worth a look" cards and the tournament block "Calling all-ins"
(docs/specs/FIELD.md §11, §13; contract frontend/src/lib/opponents/types.ts):

    GET /api/field/audits             AuditsResponse   app/field_audits.py   (three SQL cards)
    GET /api/field/audits/checkback   AuditCard        app/field_audits.py   (§11.3, decodes)
    GET /api/field/shoves             ShovesResponse   app/field_shoves.py

Each takes the parameters of GET /api/general (the filter as a `chain` of the General screen's
matrix step kinds, the target, the session type), so the cards and the block read exactly the
hands the Stats tab counts for the target. A bad chain or session type is a 422, an unknown
player or alias a 404. Every read is a GET: nothing for `data_version.READ_ONLY_POSTS`.

The shoves are SQL only (no heavy slot); so are the audits but for
the calls card's open counts. The check-back card and those counts resolve Reports chains whose
line step decodes sequences: the chain code takes the heavy slot where it decodes, so this module
never wraps it in one.
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app import player_markers
from app.app_settings import get_app_settings
from app.db import get_read_cursor
from app.field_audits import (
    AuditCard,
    AuditsResponse,
    cached_audits,
    cached_checkback,
    empty_audits,
    empty_checkback,
)
from app.field_shoves import ShovesResponse, cached_shoves, empty_shoves
from app.general_filters import resolve_filters
from app.session_scope import session_query
from app.targets import as_target

router = APIRouter()

_CHAIN_DOC = "JSON plain Reports steps of the General screen's kinds (as GET /api/general)"
_PLAYER_DOC = "Defaults to the workspace hero"
_ALIAS_DOC = "An alias instead (all its players)"
_SESSION_DOC = "cash (default) | tournament"
_PLAYERS_DOC = "An unnamed multi-select of players (comma-separated ids) instead"


def _resolve(chain, workspace_id, player_id, alias_id, session_type, player_ids):
    """(db, session, target or None, fsql, fparams, steps) of a request: 422 on a bad session
    type or chain, 404 on an unknown player or alias; target None when there is nobody to count
    (no hero yet, an alias without players in the workspace)."""
    session = session_query(session_type)
    player_markers.ensure_ready()     # the classification columns the fish cohort reads
    db = get_read_cursor()
    target = as_target(db, workspace_id, player_id, alias_id, session, player_ids)
    if target is None or not target.ids:
        return db, session, None, "", [], []
    day_start = int(get_app_settings(db)["day_start_hour"])
    fsql, fparams, steps = resolve_filters(chain or "[]", None, None, None, None, day_start, db,
                                           workspace_id, target, session)
    return db, session, target, fsql, fparams, steps


# Declared before any route with a path parameter could shadow it
@router.get("/field/audits/checkback", response_model=AuditCard)
def get_audit_checkback(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
) -> AuditCard:
    db, _session, target, fsql, fparams, steps = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    if target is None:
        return empty_checkback()
    return cached_checkback(db, target, workspace_id, fsql, fparams, steps)


@router.get("/field/audits", response_model=AuditsResponse)
def get_audits(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
) -> AuditsResponse:
    db, session, target, fsql, fparams, steps = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    if target is None:
        return empty_audits(session)
    return cached_audits(db, target, workspace_id, fsql, fparams, steps)


@router.get("/field/shoves", response_model=ShovesResponse)
def get_shoves(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
) -> ShovesResponse:
    db, session, target, fsql, fparams, _steps = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    if target is None:
        return empty_shoves(session)
    return cached_shoves(db, target, workspace_id, fsql, fparams)


__all__ = ["router"]
