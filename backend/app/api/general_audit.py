"""Mimir Open Stats. Trace a General cell or Reports quick filter to its player-hand rows.

The matcher bits decide membership. Stored preflop facts and effective action lines
explain the first identifiable exclusion, never change membership. Only the page
is replayed to show cards and the actual measured decision.
"""

from __future__ import annotations

from collections import Counter
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.api import general, general_popup as popup
from app.app_settings import get_app_settings
from app.concurrency import heavy_slot
from app.db import get_read_cursor
from app.general_cells import GENERAL_CELLS, ActionCell, Cell, Counts, ExprCell, StatRef, SummaryCell
from app.general_filters import resolve_filters
from app.h2n.replay import match_row
from app.h2n.rows import ROWS, sql_case, sql_opp
from app.h2n.sequence import STREET_NAMES
from app.h2n.spot_facts import POT_CODE, POT_SQL, RAISER_SQL, ROLE_CODE, ROLE_SQL
from app.models_general import GeneralCell
from app.popup_records import _TYPE_KEYS
from app.session_scope import session_query
from app.targets import Target, scoped

router = APIRouter()
Group = Literal["all", "opps", "cases", "misses", "included", "excluded"]
Inputs = dict[str, int | float]


# These Reports quick filters have their own matcher bits. In particular, P02
# here covers every position and RC01 includes the aggressor in reraised pots.
_REPORT_ROWS = {
    "reports.raise_first_in": "P02",
    "reports.cbet_flop": "RC01",
    "reports.barrel2_turn": "RC02",
    "reports.barrel3": "RC03",
    "reports.missed_cbet": "RM01",
    "reports.call_cbet": "RC07",
    "reports.raise_cbet": "RC08",
}


class Decision(BaseModel):
    street: str
    action: str


class AuditHand(popup.HandRow):
    outcome: Literal["case", "miss", "included", "excluded"]
    reason: str | None
    inputs: Inputs
    decision: Decision | None = None


class AuditCounts(BaseModel):
    cases: int | None
    opps: int | None
    misses: int | None
    included: int
    excluded: int


class CellAudit(BaseModel):
    cell_id: str
    cell: GeneralCell
    hands: int
    counts: AuditCounts
    inputs: Inputs
    reasons: dict[str, int]
    total: int
    offset: int
    limit: int
    rows: list[AuditHand]


# Each input is one additive Counts field of one registry reference. Keep the
# formula (including its sample, evaluation order and infinity rules) in General.
_COMPONENTS = {
    "four_bet_range": {"open_raise_cases": ("open_raise", "cases"),
                       "open_raise_opps": ("open_raise", "opps"),
                       "four_bet_cases": ("four_bet", "cases"),
                       "four_bet_opps": ("four_bet", "opps")},
    "aggression": {"bet_hands": ("bet", "cases"), "raise_hands": ("raise_", "cases"),
                   "call_hands": ("call", "cases")},
    "aggression_frequency": {"bet_or_raise_hands": ("bet_raise", "cases"),
                             "any_action_hands": ("any", "cases")},
    "vs_missed_cbet": {"a_cases": ("a", "cases"), "a_opps": ("a", "opps"),
                       "b_cases": ("b", "cases"), "b_opps": ("b", "opps")},
    "wtsd": {"went_to_showdown": ("base", "wtsd"), "flop_action_hands": ("base", "cases")},
    "wsd": {"won_at_showdown": ("base", "won_sd"), "went_to_showdown": ("base", "wtsd")},
    "wwsf": {"won_hands": ("base", "won"), "flop_action_hands": ("base", "cases")},
}


def _components(cell: Cell) -> dict[str, tuple[StatRef, str]]:
    if isinstance(cell, ActionCell):
        return {"cases": (cell.ref, "cases"), "opps": (cell.ref, "opps")}
    if isinstance(cell, ExprCell):
        return {k: (cell.refs[name], attr) for k, (name, attr) in _COMPONENTS[cell.expr].items()}
    return {}


def _position(ref: StatRef) -> str:
    if not ref.positions:
        return "TRUE"
    # Only registry constants, including the inverse position group for Limp-Fold.
    positions = ", ".join(f"'{p}'" for p in ref.positions)
    test = f"COALESCE(hp.h2n_pos IN ({positions}), FALSE)"
    return f"NOT {test}" if ref.exclude else test


def _input_sql(ref: StatRef, attr: str) -> str:
    bit = sql_opp(ref.row) if attr == "opps" else sql_case(ref.row)
    terms = [f"COALESCE({bit}, 0)"]
    if ref.positions:
        terms.append(f"({_position(ref)})::INTEGER")
    if attr in ("wtsd", "won_sd"):
        terms.append("(hp.went_to_showdown IS TRUE)::INTEGER")
    if attr in ("won", "won_sd"):
        terms.append("(hp.is_winner IS TRUE)::INTEGER")
    return " * ".join(terms)


def _membership(cell: Cell) -> tuple[str | None, str]:
    """Case and opportunity columns, or just inclusion for non-binary formulas."""
    if isinstance(cell, SummaryCell):
        return None, "i_hands"
    if isinstance(cell, ActionCell):
        return "i_cases", "i_opps"
    return {
        "four_bet_range": (None, "i_open_raise_opps + i_four_bet_opps"),
        "aggression": (None, "i_bet_hands + i_raise_hands + i_call_hands"),
        "aggression_frequency": ("i_bet_or_raise_hands", "i_any_action_hands"),
        "vs_missed_cbet": ("i_a_cases + i_b_cases", "i_a_opps + i_b_opps"),
        "wtsd": ("i_went_to_showdown", "i_flop_action_hands"),
        "wsd": ("i_won_at_showdown", "i_went_to_showdown"),
        "wwsf": ("i_won_hands", "i_flop_action_hands"),
    }[cell.expr]


def _exclusions(cell: Cell, street: str):
    """Facts available without replay. The first match labels an already excluded row."""
    if isinstance(cell, ActionCell):
        key = cell.ref.row
        if cell.ref.positions:
            yield f"NOT ({_position(cell.ref)})", "position"
    elif isinstance(cell, ExprCell):
        key = cell.expr
    else:
        return

    if street == "preflop":
        yield "hp.h2n_first = 0", "no_preflop_decision"
        if key == "P22":
            yield "hp.h2n_pos IN ('SB', 'BB')", "blind"
        if key in ("P01", "P02", "P22", "four_bet_range"):
            yield f"{RAISER_SQL} <> 0", "raised_before"
        if key in ("P02", "P04", "P05", "P14", "P15", "P17", "P18") or key.startswith(("P25", "P26")):
            yield "regexp_matches(hp.line_preflop, '^[0-9]+[fx]*c')", "limper_before"
        if key in ("P03", "P04", "P05", "P13", "P14", "P15", "P16", "P17", "P18"):
            yield f"{sql_case('P01')} = 0", "not_first_raiser"
        if key == "P23":
            yield f"{sql_case('P22')} = 0", "no_limp"
        if key.startswith("P") and key not in ("P01", "P02", "P22"):
            yield "NOT contains(hp.line_preflop, 'r')", "no_raise_faced"
        if key in ("P03", "P04", "P05", "P13", "P14", "P15", "P16", "P17", "P18",
                   "P19", "P20", "P21"):
            yield "NOT regexp_matches(hp.line_preflop, '[rR].*[rR]')", "no_three_bet"
        if key in ("P19", "P20", "P21"):
            yield f"{sql_case('P07')} = 0", "not_three_bettor"
        if key in ("P16", "P17", "P18", "P19", "P20", "P21"):
            yield "NOT regexp_matches(hp.line_preflop, '[rR].*[rR].*[rR]')", "no_four_bet"
        if key in ("P16", "P17", "P18"):
            yield "NOT regexp_matches(hp.line_preflop, '([rR].*){4}')", "no_five_bet"
        if key == "P24":
            yield "regexp_matches(hp.line_preflop, '^[0-9]+[fxc]*r[fx]*[FCR]')", "no_caller"
        if key in ("P06", "P08", "P09", "P10", "P11", "P12") or key.startswith(("P25", "P26")):
            yield "regexp_matches(hp.line_preflop, '^[0-9]+[fxc]*r[fx]*c')", "intervening_call"
        if key in ("V02", "P01", "P02", "P07", "P08", "P09", "P10", "P11", "P12", "P24"):
            yield f"{sql_opp('V02')} = 0", "raise_unavailable"
        return

    yield f"{POT_SQL} = {POT_CODE['no_flop']}", "no_flop"
    if key in ("RC01", "RM01", "RC07", "RC08"):
        yield f"{POT_SQL} = {POT_CODE['limped']}", "limped"
        if key in ("RC01", "RM01"):
            yield f"{ROLE_SQL} = {ROLE_CODE['caller']}", "not_raiser"
        else:
            yield f"{ROLE_SQL} = {ROLE_CODE['raiser']}", "not_caller"
    if key not in ("C13", "C14") and key.startswith(("C", "M", "N", "vs_missed")):
        yield f"{POT_SQL} = {POT_CODE['limped']}", "limped"
        if key in ("C09", "C10", "C11"):
            yield f"{POT_SQL} = {POT_CODE['single_raised']}", "single_raised"
            yield f"{POT_SQL} = {POT_CODE['four_bet_plus']}", "four_bet_plus"
        elif key not in ("C04", "C05", "C06", "C12"):
            for pot in ("three_bet", "four_bet_plus"):
                yield f"{POT_SQL} = {POT_CODE[pot]}", pot
        if key in ("C01", "C02", "C03") or key.startswith("M"):
            yield f"{ROLE_SQL} = {ROLE_CODE['caller']}", "not_raiser"
        else:
            yield f"{ROLE_SQL} = {ROLE_CODE['raiser']}", "not_caller"
    if key in ("C02", "C03"):
        previous = "C01" if key == "C02" else "C02"
        yield f"{sql_case(previous)} = 0", "no_previous_barrel"
    yield f"{sql_case(f'E_{street.upper()}_ANY')} = 0", f"no_{street}_action"
    if key in ("C01", "C02", "C03", "C12", "C13", "C14", "M01", "M02", "M03", "M05",
               "N01", "N03", "RC01", "RM01", "RC02", "RC03"):
        # Canonical line: seat count, then others' lowercase and own uppercase actions.
        yield f"regexp_matches(hp.line_{street}, '^[0-9]+[xf]*b')", "bet_before"
    if key in ("C04", "C05", "C06", "C07", "C08", "C09", "C10", "C11", "C15",
               "M04", "M05", "N02", "N04", "RC07", "RC08"):
        yield f"NOT contains(hp.line_{street}, 'b')", "no_bet_faced"
    if key == "wsd":
        yield "hp.went_to_showdown IS NOT TRUE", "no_showdown"
    if key == "aggression":
        yield "TRUE", "no_bet_raise_call"


def _page_filter(group, reason, component, hand_id, inputs) -> tuple[str, list]:
    where = [{"all": "TRUE", "opps": "outcome IN ('case', 'miss')",
              "cases": "outcome = 'case'", "misses": "outcome = 'miss'",
              "included": "outcome <> 'excluded'", "excluded": "outcome = 'excluded'"}[group]]
    params = []
    if reason is not None:
        where.append("reason = ?")
        params.append(reason)
    if hand_id is not None:
        where.append("hand_id = ?")
        params.append(hand_id)
    if component is not None:
        if component not in inputs:
            raise HTTPException(422, "Unknown cell component")
        where.append(f"i_{component} <> 0")
    return " AND ".join(where), params


def _audit(db, cell: Cell, target: Target, workspace_id: int, filters, *,
           group, reason, component, hand_id, offset, limit) -> CellAudit:
    refs = _components(cell)
    inputs = {k: _input_sql(*v) for k, v in refs.items()}
    if isinstance(cell, SummaryCell):
        inputs = {"hands": "1"}
        if cell.what == "bb100":
            inputs["won_bb"] = "COALESCE(hp.won_bb, 0)"
    # For pooled N01/N03, show the flop on the hand list (same as the cell).
    street = ("flop" if isinstance(cell, ExprCell) and cell.expr == "vs_missed_cbet"
              else ROWS[next(iter(refs.values()))[0].row].street if refs else "preflop")
    cases, included = _membership(cell)
    result = f"CASE WHEN {cases} > 0 THEN 'case' ELSE 'miss' END" if cases else "'included'"
    outcome = f"CASE WHEN {included} > 0 THEN {result} ELSE 'excluded' END"
    tests = " ".join(f"WHEN {test} THEN '{code}'" for test, code in _exclusions(cell, street))
    why = f"CASE {tests} ELSE 'no_opportunity' END" if tests else "NULL::VARCHAR"
    columns = ", ".join(f"{sql} AS i_{key}" for key, sql in inputs.items())
    where, params = _page_filter(group, reason, component, hand_id, inputs)
    scope = popup._Scope([target.pred("hp.player_id"), "hp.workspace_id = ?", target.hp_scope(),
                          "COALESCE(hp.h2n_valid, TRUE)"], [target.param, workspace_id], *filters)

    def query(page: bool, suffix: str, extra: list):
        fields = popup._PAGE_COLUMNS if page else "hp.hand_id"
        sql, bindings = scope.sql(f"{fields}, {columns}, {why} AS why", hands=page)
        return db.execute(f"""
            WITH facts AS ({sql}),
            outcomes AS (SELECT *, {outcome} AS outcome FROM facts),
            audit AS (SELECT *, IF(outcome = 'excluded', why, NULL) AS reason FROM outcomes)
            {suffix}
        """, [*bindings, *params, *extra]).fetchall()

    sums = ", ".join(f"SUM(i_{key})" for key in inputs)
    groups = query(False, f"""
        SELECT outcome, reason, COUNT(*), COUNT(*) FILTER (WHERE {where}), {sums}
        FROM audit GROUP BY outcome, reason
    """, [])
    totals = Counter()
    outcomes = Counter()
    reasons = {}
    total = 0
    for status, code, n, selected, *values in groups:
        total += selected
        outcomes[status] += n
        if code:
            reasons[code] = n
        totals.update(dict(zip(inputs, values, strict=True)))

    hands = outcomes.total()
    counts = AuditCounts(cases=outcomes["case"] if cases else None,
                         opps=outcomes["case"] + outcomes["miss"] if cases else None,
                         misses=outcomes["miss"] if cases else None,
                         included=hands - outcomes["excluded"], excluded=outcomes["excluded"])
    by_ref = {}
    for key, (ref, attr) in refs.items():
        setattr(by_ref.setdefault(ref, Counts()), attr, totals[key])
    bb100 = float(totals["won_bb"]) / hands * 100 if hands and "won_bb" in inputs else None
    if isinstance(cell, ActionCell):
        headline = general.action_cell(cell, by_ref[cell.ref])
    elif target.ids:
        headline = general.general_cells(by_ref, hands, bb100, ids=[cell.id])[cell.id]
    else:
        headline = general._empty_cell(cell)

    rows = []
    if total > offset:
        page = query(True, f"""
            SELECT * EXCLUDE (why) FROM audit WHERE {where}
            ORDER BY played_at DESC, hand_id DESC, player_id ASC LIMIT ? OFFSET ?
        """, [limit, offset])
        # Each result is the existing popup hand fields plus inputs, outcome and reason.
        tail = len(inputs) + 2
        fields = [row[:-tail] for row in page]
        rendered = popup.hand_page(db, workspace_id, target, fields, STREET_NAMES.index(street))
        for values, (hand, seq, name) in zip(page, rendered, strict=True):
            status, code = values[-2:]
            decision = None
            if isinstance(cell, ActionCell) and status != "excluded" and seq is not None:
                match = match_row(seq, cell.ref.row, name)
                if match and match.opp and match.hit and match.case == (status == "case"):
                    s, idx = match.hit
                    decision = Decision(street=STREET_NAMES[s], action=_TYPE_KEYS[seq.streets[s][idx].eff])
            rows.append(AuditHand(**hand.model_dump(), outcome=status, reason=code,
                                  inputs=dict(zip(inputs, values[-tail:-2], strict=True)),
                                  decision=decision))
    return CellAudit(cell_id=cell.id, cell=headline, hands=hands, counts=counts,
                     inputs={k: totals[k] for k in inputs}, reasons=reasons, total=total,
                     offset=offset, limit=limit, rows=rows)


@router.get("/general/cell/{cell_id}/audit", response_model=CellAudit)
def get_cell_audit(
    cell_id: str,
    group: Group = "all",
    reason: str | None = None,
    component: str | None = None,
    hand_id: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    stakes: str | None = None,
    game_mode: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    chain: str | None = None,
    workspace_id: int = 1,
    player_id: int | None = None,
    alias_id: int | None = None,
    session_type: str | None = None,
    player_ids: str | None = None,
):
    """Audit the General headline. Group, component, reason and hand id narrow the list only."""
    cell = GENERAL_CELLS.get(cell_id)
    if cell_id in _REPORT_ROWS:
        cell = ActionCell(cell_id, StatRef(_REPORT_ROWS[cell_id]))
    if cell is None:
        raise HTTPException(404, "Unknown cell")
    session = session_query(session_type)
    with heavy_slot():
        db = get_read_cursor()
        player = popup._target_player(db, workspace_id, player_id, alias_id, session, player_ids)
        target = scoped(player, session) or Target((), session=session)
        fsql, fparams, _ = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                            int(get_app_settings(db)["day_start_hour"]),
                                            db, workspace_id, player, session)
        return _audit(db, cell, target, workspace_id, (fsql, fparams),
                      group=group, reason=reason, component=component, hand_id=hand_id,
                      offset=offset, limit=limit)
