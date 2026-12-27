"""POST /api/tournaments/focus: ReportQuery -> TournamentFocusResponse (contract:
frontend/src/lib/tournaments/types.ts; computed in app/reports/tournament_focus.py). It only
reads, and it always reports on tournament hands, whatever `session_type` says."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.db import get_read_cursor
from app.reports.chain import ReportQuery
from app.reports.responses import cached_response
from app.reports.tournament_focus import focus

router = APIRouter()


@router.post("/tournaments/focus")
def post_tournament_focus(q: ReportQuery) -> dict:
    db = get_read_cursor()
    query = q.model_copy(update={"session_type": "tournament"})
    try:
        return cached_response(db, query, ("tournament_focus",), lambda res: focus(db, res))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
