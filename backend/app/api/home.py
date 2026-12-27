"""GET /api/home/career: the modern Home screen's career figures (contract:
frontend/src/lib/home/types.ts; computed in app/career.py). It only reads."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Query

from app.career import career
from app.db import get_read_cursor

router = APIRouter()


@router.get("/home/career")
def get_career(workspace_id: int = Query(1), player_id: Optional[int] = Query(None),
               alias_id: Optional[int] = Query(None),
               player_ids: Optional[str] = Query(None)) -> dict:
    return career(get_read_cursor(), workspace_id, player_id, alias_id, player_ids)


__all__ = ["router"]
