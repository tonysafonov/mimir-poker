"""Tournament endpoints (app/tournament_summaries.py). Contract:
frontend/src/lib/tournaments/types.ts."""

from fastapi import APIRouter

from app.db import get_read_cursor
from app.tournament_summaries import summary_text

router = APIRouter()


@router.get("/tournaments/{site_id}/{tournament_id}/summary")
def get_tournament_summary(site_id: int, tournament_id: int, workspace_id: int = 1):
    """The tournament's summary file as imported ("Show Tournament Summary"); text null when
    the workspace has none (the UI says "Tournament Summary not found")."""
    return {"text": summary_text(get_read_cursor(), workspace_id, site_id, tournament_id)}
