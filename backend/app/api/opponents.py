"""The Field's core reads (docs/specs/FIELD.md §4, §5.2; contract
frontend/src/lib/opponents/types.ts):

    GET /api/opponents/field         FieldResponse        app/opponents_field.py
    GET /api/opponents/composition   CompositionResponse  app/field_composition.py

Both take the parameters of GET /api/general (the filter as a `chain` of the General screen's
matrix step kinds, the target, the session type), so the field sits in exactly the hands the
Stats tab counts for the target. A bad chain or session type is a 422, an unknown player or alias
a 404. SQL only: no heavy slot.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app import player_markers
from app.app_settings import get_app_settings
from app.config_sections import get_reg_rule
from app.db import get_read_cursor
from app.field_composition import (
    BY_VALUES,
    CompositionResponse,
    cached_composition,
    empty_composition,
)
from app.general_filters import resolve_filters
from app.opponents_field import FieldResponse, cached_field, empty_field
from app.session_scope import session_query
from app.targets import as_target

router = APIRouter()

_CHAIN_DOC = "JSON plain Reports steps of the General screen's kinds (as GET /api/general)"
_PLAYER_DOC = "Defaults to the workspace hero"
_ALIAS_DOC = "An alias instead (all its players)"
_SESSION_DOC = "cash (default) | tournament"
_PLAYERS_DOC = "An unnamed multi-select of players (comma-separated ids) instead"


def _resolve(chain, workspace_id, player_id, alias_id, session_type, player_ids):
    """(db, session, target or None, fsql, fparams, steps, day_start) of a field request."""
    session = session_query(session_type)
    player_markers.ensure_ready()     # the classification columns the cohorts read
    db = get_read_cursor()
    target = as_target(db, workspace_id, player_id, alias_id, session, player_ids)
    day_start = int(get_app_settings(db)["day_start_hour"])
    if target is None or not target.ids:
        return db, session, None, "", [], [], day_start
    fsql, fparams, steps = resolve_filters(chain or "[]", None, None, None, None, day_start, db,
                                           workspace_id, target, session)
    return db, session, target, fsql, fparams, steps, day_start


@router.get("/opponents/field", response_model=FieldResponse)
def get_field(
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
) -> FieldResponse:
    db, session, target, fsql, fparams, _steps, _ds = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    if target is None:
        return empty_field(session, int(get_reg_rule(db).min_hands))
    return cached_field(db, target, workspace_id, fsql, fparams)


@router.get("/opponents/composition", response_model=CompositionResponse)
def get_composition(
    by: str | None = Query(None, description="week | month (required)"),
    chain: str | None = Query(None, description=_CHAIN_DOC),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description=_PLAYER_DOC),
    alias_id: int | None = Query(None, description=_ALIAS_DOC),
    session_type: str | None = Query(None, description=_SESSION_DOC),
    player_ids: str | None = Query(None, description=_PLAYERS_DOC),
) -> CompositionResponse:
    if by not in BY_VALUES:
        raise HTTPException(status_code=422, detail="by must be 'week' or 'month'")
    db, session, target, fsql, fparams, steps, day_start = _resolve(
        chain, workspace_id, player_id, alias_id, session_type, player_ids)
    if target is None:
        return empty_composition(session, by)
    return cached_composition(db, target, workspace_id, fsql, fparams, by, day_start, steps)
