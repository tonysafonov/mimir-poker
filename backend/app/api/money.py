"""The money endpoints (contract: frontend/src/lib/money/types.ts `MoneyMonthsResponse`; computed
in app/money_ledger.py). Both only read.

- POST /api/money/months: a Reports query (target, chain) -> the rows of its case hands
  (data_version.READ_ONLY_POSTS). Cash only: a tournament query (`session_type` "tournament")
  is a 422, since tournament rows hold no money (won / rake / jackpot are 0 there) and would
  read as real months of $0.
- GET /api/money/hero?workspace_id=: the Money tab's rows: every hero account of the workspace
  (app/heroes.hero_account_ids), cash, no filter, whoever the rail's player is. No hero account:
  empty rows, `hero` false.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.db import get_read_cursor
from app.money_ledger import months, with_heroes
from app.reports.chain import ReportQuery
from app.reports.responses import cached_response

router = APIRouter()


def _serve(db, q: ReportQuery) -> dict:
    try:
        out = cached_response(db, q, ("money_months",), lambda res: months(db, res))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return with_heroes(db, q.workspace_id, out)


CASH_ONLY = "Money rows are for cash games only; tournament money is on Results."


@router.post("/money/months")
def post_months(q: ReportQuery) -> dict:
    if q.session_type != "cash":
        raise HTTPException(status_code=422, detail=CASH_ONLY)
    return _serve(get_read_cursor(), q)


@router.get("/money/hero")
def get_hero_money(workspace_id: int = Query(1)) -> dict:
    from app.heroes import hero_account_ids
    db = get_read_cursor()
    ids = hero_account_ids(db, workspace_id)
    if not ids:
        return {"rows": [], "accounts": [], "hero": False}
    return _serve(db, ReportQuery(workspace_id=workspace_id, player_ids=ids, chain=[]))


__all__ = ["router"]
