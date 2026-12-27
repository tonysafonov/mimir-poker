"""Reports screen endpoints (contract: frontend/src/lib/reports/types.ts).

    POST /api/reports/split            SplitQuery -> SplitResponse
    POST /api/reports/spot             SpotQuery -> SpotResponse (`recipe`: Sessions recipes)
    POST /api/reports/preflop-range    ReportQuery -> PreflopRangeResponse
    POST /api/reports/hand-strength    ReportQuery -> HandStrengthResponse
    GET  /api/reports/quick-filters    -> QuickFilter[]

Every POST takes the full filter chain and the player (`player_id`) or alias (`alias_id`,
app/targets.py; default: the workspace's active hero); `app.reports.chain.resolve` turns it into hands + hit points (cached), the
modules under `app/reports/` compute the answers. An invalid chain is a 422 (request
validation). GET /api/hands and GET /api/reports/graph take the same chain as a
URL-encoded JSON `chain` query parameter (`chain_hand_ids`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException

from app.db import get_read_cursor
from app.reports import split as split_mod
from app.reports import views
from app.reports.responses import cached_response
from app.reports.chain import ReportQuery, case_ids, case_row_filter, parse_chain, resolve

router = APIRouter()

SplitType = Literal["results", "positions", "next_actions", "faced_next", "bet_sizing",
                    "stack_sizes", "hour_of_day", "table_size", "tables", "players",
                    "tournaments", "flop_hand", "turn_hand", "river_hand", "rooms",
                    "day_of_week", "month_of_year", "month", "year", "preflop_category",
                    "sessions", "format"]


class SplitQuery(ReportQuery):
    type: SplitType


class SpotQuery(ReportQuery):
    recipe: Optional[Literal["session", "table", "villain", "tournament"]] = None


# CPU throttle (app.concurrency.heavy_slot, at most MAX_HEAVY at once) without holding a slot
# while waiting: a cold spot-chain resolve takes one inside `resolve`, and every response /
# table computation inside `Resolution.memo`. A cached response is served without a slot, and
# requests waiting for another request's resolve or computation of the same thing hold none.
# The finished responses are also cached outside the resolution (`reports.responses`).


def _serve(q: ReportQuery, kind: tuple, compute) -> dict:
    """`compute(db, res)` through the response cache (an invalid chain is a 422)."""
    db = get_read_cursor()
    try:
        return cached_response(db, q, kind, lambda res: compute(db, res))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/reports/spot")
def post_spot(q: SpotQuery) -> dict:
    # Rakeback / Bonus come from the settings, applied after the caches (views.apply_money_config)
    if q.recipe:
        out = _serve(q, ("recipe", q.recipe), lambda db, res: views.recipe(db, res, q.recipe))
    else:
        out = _serve(q, ("spot",), views.spot)
    return views.apply_money_config(get_read_cursor(), out)


@router.post("/reports/split")
def post_split(q: SplitQuery) -> dict:
    # Rakeback comes from the settings and the Players rows' types from the classification,
    # both applied after the caches (split.apply_rakeback, split.apply_player_types)
    db = get_read_cursor()
    out = split_mod.apply_rakeback(db, _serve(
        q, ("split", q.type), lambda db, res: split_mod.split(db, res, q.type)))
    return split_mod.apply_player_types(db, out, q.workspace_id)


@router.post("/reports/preflop-range")
def post_preflop_range(q: ReportQuery) -> dict:
    return _serve(q, ("range",), views.preflop_range)


@router.post("/reports/hand-strength")
def post_hand_strength(q: ReportQuery) -> dict:
    """Every postflop street at once (a `street` field from older clients is ignored)."""
    return _serve(q, ("strength",), views.hand_strength)


@router.get("/reports/quick-filters")
def get_quick_filters() -> list[dict]:
    return views.quick_filters()


@dataclass(frozen=True)
class ChainScope:
    """The case hands of a Reports chain for one player, as a SQL predicate on a hand-id column.

    Consumers (hand list, graph, export) use `where("h.id")` in their own WHERE clause instead of
    binding the case ids as a parameter list, and `count` instead of re-counting the case hands.
    The predicate is only valid on the cursor `chain_scope` was called with (it may reference a
    relation registered on that cursor), and only for the request's lifetime.
    """

    count: int                          # number of case hands (0 = the chain selects nothing)
    sql: str                            # predicate with a `{col}` placeholder for the hand-id column
    params: list = field(default_factory=list)

    @property
    def empty(self) -> bool:
        return self.count == 0

    def where(self, col: str) -> tuple[str, list]:
        """(predicate, params) for `col` (e.g. "h.id")."""
        return self.sql.format(col=col), list(self.params)


def chain_scope(db, workspace_id: int, player_id, chain: str | None,
                session: str | None = None) -> ChainScope | None:
    """Scope of a URL-encoded JSON chain (None: no `chain` param given); 422 if invalid.
    `player_id`: a player id, an `app.targets.Target` (player or alias) or None (the hero);
    `session`: the session type (None: a `Target`'s own, else cash).

    Same hand set as `chain_hand_ids` (any given chain, even `[]`, keeps only H2N-valid hands).
    Plain chains (no spot steps): a pure SQL subquery with the chain's own WHERE, no ids leave
    DuckDB. Spot chains: the resolution's case ids as an Arrow relation registered on `db`.
    Consumers must not depend on which form they get.
    """
    if chain is None or not chain.strip():
        return None
    try:
        steps = parse_chain(chain)
        res = resolve(db, workspace_id, player_id, steps, session=session)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"Invalid chain: {e}")
    if not res.n_cases:
        return ChainScope(0, "FALSE")
    # the target's case rows (an alias: by hand and the row's player, `case_row_filter`):
    # consumers join `hand_players hp` of the target
    pred, params = case_row_filter(db, res, "{col}")
    return ChainScope(res.n_cases, pred.replace("{", "{{").replace("}", "}}")
                      .replace("{{col}}", "{col}"), params)


def chain_hand_ids(db, workspace_id: int, player_id, chain: str | None,
                   session: str | None = None) -> list[str] | None:
    """Case hand ids of a URL-encoded JSON chain (None: no `chain` param given); 422 if invalid.

    Any given chain, even an empty `[]`, resolves to the hands the Reports spot count uses:
    `COALESCE(hp.h2n_valid, TRUE)` is applied, so page 0 (`chain=[]`) shows the same counts
    as the deeper pages. Without a `chain` param the endpoint's own filters apply unchanged.
    """
    if chain is None or not chain.strip():
        return None
    try:
        steps = parse_chain(chain)
        res = resolve(db, workspace_id, player_id, steps, session=session)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"Invalid chain: {e}")
    return case_ids(db, res)


__all__ = ["router", "chain_hand_ids", "chain_scope", "ChainScope"]
