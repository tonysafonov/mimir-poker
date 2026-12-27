"""Focus endpoints (contract: frontend/src/lib/focus/types.ts).

    POST /api/reports/spot-tree    SpotTreeQuery -> SpotTreeResponse
    POST /api/reports/spot-lines   SpotLinesQuery -> SpotLinesResponse

Both only read: they belong in `data_version.READ_ONLY_POSTS`. The tree is SQL and takes no heavy
slot. The lines decode for their size tables and take one around that decode only. Both are served
through the Reports response cache, so every data change drops them. An invalid chain, a spot
step in the chain or a dim of the other view is a 422.

The spot tree with `under` (the keys of a leaf plus the open streets' line keys) answers one
street of line levels under that node: first-decision groups and lines with their rates, thin
lines merged by `lines` (app/reports/spot_tree.py "Line levels"; our own, not checked against
Hand2Note). Also SQL only, no heavy slot; `under` and `lines` are part of the cache key
(`tree_kind`). The response echoes `under` (null without one), so a client can tell an older
backend that ignored it. An `under` outside the view or the dims, not a leaf, with 'other',
'more', No flop, a line that ends there or past the view's last street is a 422.

Spot lines for a line node (`node` with `<street>_first` / `<street>_line`, as the tree's `under`
answers name it) give one `bet` line per bet or raise of the player on its last street, read over
the line through it (app/reports/spot_lines.py "Line nodes"; our own, not checked against
Hand2Note). A skipped street, a level under a group or a line that ends, or a bad key is a 422.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.db import get_read_cursor
from app.heroes import hero_account_ids
from app.reports import spot_lines, spot_tree
from app.reports.chain import classes_key
from app.reports.responses import cached_response

router = APIRouter()


def _serve(db, q, kind: tuple, compute) -> dict:
    try:
        return cached_response(db, q, kind, lambda res: compute(db, res, q))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/reports/spot-tree")
def post_spot_tree(q: spot_tree.SpotTreeQuery) -> dict:
    db = get_read_cursor()
    return _serve(db, q, spot_tree.tree_kind(q, hero_account_ids(db, q.workspace_id),
                                             classes_key(db)),
                  spot_tree.build)


@router.post("/reports/spot-lines")
def post_spot_lines(q: spot_lines.SpotLinesQuery) -> dict:
    db = get_read_cursor()
    # the `vs` level reads players' classes (a class edit changes no data)
    return _serve(db, q, (*spot_lines.lines_kind(q, hero_account_ids(db, q.workspace_id)),
                          classes_key(db)),
                  spot_lines.build)
