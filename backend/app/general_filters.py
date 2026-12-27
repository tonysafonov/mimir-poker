"""Filters of the General screen as either the old query params or a Reports chain.

The old params (stakes / game_mode / date_from / date_to) and the new `chain` (JSON array of
plain Reports steps, `MATRIX_KINDS`) both end up as AND-ed SQL over `hands h` /
`hand_players hp`, plus the same filter written as chain steps (`CellDetail.chain`).
The chain SQL is `app.reports.chain.plain_sql`, so a filtered General grid's numbers equal Reports'.

Heads-up blinds. A General SB / BB column holds the heads-up blind too; the `pos` step's SB / BB
are the blinds of hands with 3+ players and SBHU / BBHU the heads-up ones, the rows of the
Positions split. A step means the same on every screen, so the General filter does not widen it:
`pos: SB` reads the 3+ player hands here as in Reports, and `pos: [SB, SBHU]` is the whole
column. `cell_steps`, which writes a cell as a chain, names both, so a cell's chain counts the
cell's hands. Not checked against Hand2Note: chosen, so that one step keeps one meaning.
"""

from __future__ import annotations

import json
import re

from fastapi import HTTPException
from pydantic import ValidationError

from app.date_filters import bound_sql
from app.h2n.columns import H2N_POSITIONS

# The date / stakes / mode steps: validate_plain_steps' default kinds.
DASHBOARD_KINDS = ("date", "stakes", "mode")
# What a General request may filter on: the steps known before the player's first decision, so
# every cell is the same count over fewer hands. Steps decided during or after the hand (allin,
# noallin, reached, lastact, wonbb, result, hv, raiser, covering, pot, sline) would select on the
# outcome and move a stat's denominator; cells / known mean showdown hands for an opponent; spot
# steps have a hit point and cells have none. A session goes as its date range.
# Not checked against Hand2Note: chosen. Filtered numbers have no Hand2Note reference; a request
# without these steps runs the same SQL as before.
MATRIX_KINDS = (*DASHBOARD_KINDS, "pos", "stack", "tsize", "room", "hour", "dow", "month", "year",
                "game", "table", "tourn", "with", "nohu", "bounty", "vs")
_HEADS_UP_BLIND = {"SB": "SBHU", "BB": "BBHU"}
_PLAIN_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def validate_plain_steps(raw, kinds: tuple[str, ...] = DASHBOARD_KINDS) -> list[dict]:
    """Validate plain steps of `kinds`; return the original dicts (extra `preset` kept).

    Raises ValueError. The Reports models forbid extra keys, so a copy without `preset` is
    validated while the stored/echoed steps stay as given.
    """
    from app.reports.chain import CHAIN

    if not isinstance(raw, list):
        raise ValueError("chain must be a list of steps")
    copies = []
    for st in raw:
        if not isinstance(st, dict):
            raise ValueError("a step must be an object")
        if st.get("k") not in kinds:
            raise ValueError(f"step kind {st.get('k')!r} is not allowed here")
        copies.append({k: v for k, v in st.items() if k != "preset"})
    try:
        CHAIN.validate_python(copies)
    except ValidationError as e:
        raise ValueError(str(e)) from e
    return list(raw)


def _models(steps: list[dict]):
    from app.reports.chain import CHAIN

    return CHAIN.validate_python([{k: v for k, v in s.items() if k != "preset"} for s in steps])


def params_to_steps(stakes, game_mode, date_from, date_to) -> list[dict]:
    """Old filter params as plain steps. Regular mode ('') is `mode: regular`
    (`game_mode = ''` and `<> 'Fast Fold'` select the same hands: the column is NOT NULL and
    only holds '' or 'Fast Fold'). A date bound that is not a plain YYYY-MM-DD (checkpoint
    datetimes) cannot be a date step and is left out."""
    out: list[dict] = []
    f = date_from if date_from and _PLAIN_DATE.match(date_from) else None
    t = date_to if date_to and _PLAIN_DATE.match(date_to) else None
    if f or t:
        step: dict = {"k": "date"}
        if f:
            step["from"] = f
        if t:
            step["to"] = t
        out.append(step)
    if stakes:
        out.append({"k": "stakes", "v": [stakes]})
    if game_mode is not None and game_mode in ("", "Fast Fold"):
        out.append({"k": "mode", "v": "fast" if game_mode == "Fast Fold" else "regular"})
    return out


def old_filters(stakes, game_mode, date_from, date_to, day_start: int = 0) -> tuple[str, list]:
    sql = ""
    params: list = []
    if stakes:
        sql += " AND h.stakes = ?"
        params.append(stakes)
    if game_mode is not None:
        sql += " AND h.game_mode = ?"
        params.append(game_mode)
    if date_from:
        frag, val = bound_sql("from", date_from, day_start)
        sql += " AND " + frag
        params.append(val)
    if date_to:
        frag, val = bound_sql("to", date_to, day_start)
        sql += " AND " + frag
        params.append(val)
    return sql, params


def resolve_filters(chain: str | None, stakes, game_mode, date_from, date_to,
                    day_start: int = 0, db=None, workspace_id: int | None = None,
                    player_id=None, session: str | None = None) -> tuple[str, list, list[dict]]:
    """(sql, params, steps) of the request's filters. 422 on a bad or conflicting request.

    A Last Session date step is expanded to the player's latest session (`player_id`: an id,
    an `app.targets.Target` (an alias: its latest session over all its accounts), None = the
    workspace hero) for the SQL; the returned steps keep it as given."""
    if chain is None:
        return (*old_filters(stakes, game_mode, date_from, date_to, day_start),
                params_to_steps(stakes, game_mode, date_from, date_to))
    if stakes or game_mode is not None or date_from or date_to:
        raise HTTPException(status_code=422,
                            detail="chain cannot be combined with stakes/game_mode/date_from/date_to")
    try:
        raw = json.loads(chain) if chain.strip() else []
        steps = validate_plain_steps(raw, MATRIX_KINDS)
        from app.reports.chain import expand_last_session, plain_sql, target_player
        models = _models(steps)
        if db is not None and workspace_id is not None:
            models = expand_last_session(db, workspace_id,
                                         target_player(db, workspace_id, player_id,
                                                       session=session), models)
        sql, params = plain_sql(models, day_start)
    except (ValueError, TypeError) as e:
        raise HTTPException(status_code=422, detail=f"invalid chain: {e}") from e
    return sql, params, steps


def cell_steps(positions, exclude: bool, row: str, label: str) -> list[dict]:
    """pos step (when the cell has a position group) + the row step. A blind brings its
    heads-up name: the column counts both (module docstring)."""
    out: list[dict] = []
    if positions is not None:
        pos = [p for p in H2N_POSITIONS if (p not in positions) == exclude]
        pos += [_HEADS_UP_BLIND[p] for p in pos if p in _HEADS_UP_BLIND]
        out.append({"k": "pos", "v": pos})
    out.append({"k": "row", "key": row, "label": label})
    return out
