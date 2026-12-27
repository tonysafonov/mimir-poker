"""Session types of a report target (contract: frontend/src/lib/players/types.ts
`SessionTypeCounts`).

    GET /api/session-types?workspace_id=&player_id=|alias_id= -> SessionTypeCounts

The target's hands per session type (app/session_scope.py; one row per player per hand, and only
the hands the reports read: a hand the H2N layer refused is in no report) and the most relevant
session type: the screens' default when the user
has not picked one. Where we differ: Hand2Note opens on the session type of the player's
biggest game (by game type, players in hand, table size and big blind); we compare the two
session types' totals (a player with many cash limits and one big tournament level can
differ), ties go to cash (not checked against Hand2Note: chosen).
A target without hands is cash: Hand2Note picks Tournament there, we keep cash so that an
empty database shows the cash screens' empty state with its import button. An unknown player
or alias answers 404 like every target endpoint; no hero yet answers zero counts.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Query

from app.db import get_read_cursor
from app.session_scope import SESSION_CASH, SESSION_TOURNAMENT
from app.targets import as_target

router = APIRouter()


def session_type_counts(db, workspace_id: int, player_id: int | None = None,
                        alias_id: int | None = None, player_ids=None) -> dict:
    target = as_target(db, workspace_id, player_id, alias_id, player_ids=player_ids)
    cash = tour = 0
    if target is not None and target.ids:
        row = db.execute(
            "SELECT COUNT(*) FILTER (WHERE hp.is_tournament IS NOT TRUE), "
            "COUNT(*) FILTER (WHERE hp.is_tournament IS TRUE) "
            f"FROM hand_players hp WHERE hp.workspace_id = ? AND {target.pred('hp.player_id')} "
            "AND COALESCE(hp.h2n_valid, TRUE)",
            [workspace_id, target.param]).fetchone()
        cash, tour = int(row[0] or 0), int(row[1] or 0)
    return {"cash_hands": cash, "tournament_hands": tour,
            "most_relevant": SESSION_TOURNAMENT if tour > cash else SESSION_CASH}


@router.get("/session-types")
def get_session_types(workspace_id: int = Query(1), player_id: Optional[int] = Query(None),
                      alias_id: Optional[int] = Query(None),
                      player_ids: Optional[str] = Query(None)) -> dict:
    return session_type_counts(get_read_cursor(), workspace_id, player_id, alias_id,
                               player_ids)


__all__ = ["router", "session_type_counts"]
