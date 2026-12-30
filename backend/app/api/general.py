"""GET /api/general: every cell of the Hand2Note-compatible General screen.

One scan over the player's filtered `hand_players` rows, grouped by `h2n_pos`,
sums the stored hand outcomes and the opportunity and case bits of every
matcher row the screen needs (app/h2n/CONTRACT.md). Cells then add up the
position groups they cover (app/general_cells.py) and expression stats are
evaluated here with Hand2Note's rules (docs/specs/H2N-COMPATIBLE-STATS.md
sections 3 and 4). Hands and bb/100 follow its section 7.7. Hands H2N
would refuse to import (`hand_players.h2n_valid` FALSE) are left out.

The target is one player or an alias (`alias_id`, app/targets.py: the rows of all its
players, one per player per hand, as Hand2Note reports an alias).

Vs-user counters (H2N-COMPATIBLE-STATS.md section 3.5) only exist for opponents: when
`player_id` is another player than the workspace hero (an alias without the hero's account), each action cell also gets the
counters restricted to the hands he shares with the hero whose matched action was against
the hero. They are summed from the stored vs-user bits (`hand_players.h2n_vs_*`,
app.h2n.vs_user) where those were computed against the hero's seat; the other shared hands
(e.g. a showdown with another known-cards player first) are replayed from `raw_text`.
"""

from __future__ import annotations

import logging
import math
import threading
from collections import OrderedDict, defaultdict
from decimal import Decimal

from fastapi import APIRouter, HTTPException, Query

from app.room_names import room_name
from app.session_scope import session_query
from app import data_generation
from app.concurrency import heavy_slot
from app.date_filters import bound_sql
from app.app_settings import get_app_settings
from app.db import get_hero_player_id, get_read_cursor
from app.general_filters import resolve_filters
from app.reports.chain import sql_marks_key
from app.targets import Target, alias_ref, request_target, scoped
from app.general_cells import (
    GENERAL_CELLS,
    ActionCell,
    Counts,
    StatRef,
    SummaryCell,
    action_value,
    all_refs,
    evaluate_expr,
)
from app.h2n.rows import ROWS, sql_case, sql_opp
from app.h2n.vs_user import VS_BIT, active_names, is_vs_user
from app.models_general import GeneralCell, GeneralResponse, GeneralVsUser

router = APIRouter()
log = logging.getLogger(__name__)

# Matcher rows in a stable order. The flop-action row also accumulates outcomes.
_ROW_KEYS: tuple[str, ...] = tuple(sorted({ref.row for ref in all_refs()},
                                          key=lambda k: (ROWS[k].mask, ROWS[k].bit)))

# Action rows (not hits-only) that get vs-user counters for opponents.
_VS_USER_ROWS: tuple[str, ...] = tuple(sorted(
    {c.ref.row for c in GENERAL_CELLS.values() if isinstance(c, ActionCell)},
    key=lambda k: (ROWS[k].mask, ROWS[k].bit),
))

_MASK_COLUMNS = ("h2n_pre_opp", "h2n_pre_case", "h2n_post_opp", "h2n_post_case")


def _filters(stakes, game_mode, date_from, date_to, day_start: int = 0) -> tuple[str, list]:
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


def _aggregate_query(where: str, hands_join: bool = True, group: str | None = None,
                     joins: str = "") -> str:
    """`hands_join`: join `hands h`, needed only when the filter reads it (04/F9). `group`: an
    SQL expression over `hp` that splits the rows further (the Field's cohorts): it becomes the
    first column and the first grouping key. `joins`: JOIN text placed right after `hand_players
    hp` (the Field's player types, app/field_cohorts.py). Without them the query is unchanged."""
    masks = ", ".join(f"COALESCE(hp.{c}, 0) AS {c}" for c in _MASK_COLUMNS)
    if group:
        masks = f"{group} AS grp, {masks}"
    sums = []
    for key in _ROW_KEYS:
        sums.append(f"SUM({sql_opp(key, 'b')})")
        sums.append(f"SUM({sql_case(key, 'b')})")
    acted = sql_case("E_FLOP_ANY", "b")
    sums.extend((f"SUM({acted} * b.sd)", f"SUM({acted} * b.win)", f"SUM({acted} * b.sd * b.win)"))
    join = "\n            JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id" \
        if hands_join else ""
    keys = "b.grp, b.h2n_pos" if group else "b.h2n_pos"
    return f"""
        WITH b AS (
            SELECT hp.h2n_pos, hp.won_bb, {masks},
                   COALESCE(hp.went_to_showdown, FALSE)::INTEGER AS sd,
                   COALESCE(hp.is_winner, FALSE)::INTEGER AS win
            FROM hand_players hp{joins}{join}
            WHERE {where}
        )
        SELECT {keys}, COUNT(*), SUM(b.won_bb), {", ".join(sums)}
        FROM b
        GROUP BY {keys}
    """


def _group_counts(rows) -> tuple[int, float, dict[str | None, dict[str, Counts]]]:
    """Parse the grouped query: hands, sum of won_bb, per position per row.

    The per-position won_bb sums are DECIMAL: they are added exactly, then converted once,
    so the total does not depend on the order DuckDB returns the groups in."""
    hands = 0
    won_total = Decimal(0)
    groups: dict[str | None, dict[str, Counts]] = {}
    for r in rows:
        pos = r[0]
        hands += int(r[1] or 0)
        won_total += Decimal(r[2] or 0)
        per_row: dict[str, Counts] = {}
        i = 3
        for key in _ROW_KEYS:
            per_row[key] = Counts(cases=int(r[i + 1] or 0), opps=int(r[i] or 0))
            i += 2
        flop = per_row["E_FLOP_ANY"]
        flop.wtsd, flop.won, flop.won_sd = (int(n or 0) for n in r[i:])
        groups[pos] = per_row
    return hands, float(won_total), groups


def _counts_by_ref(groups: dict[str | None, dict[str, Counts]]) -> dict[StatRef, Counts]:
    out: dict[StatRef, Counts] = {}
    for ref in all_refs():
        total = Counts()
        for pos, per_row in groups.items():
            if ref.includes(pos):
                total.add(per_row[ref.row])
        out[ref] = total
    return out


def wire(value: float) -> float | str | None:
    """Float for JSON: NaN -> None, +-inf -> "inf" / "-inf"."""
    if math.isnan(value):
        return None
    if math.isinf(value):
        return "inf" if value > 0 else "-inf"
    return value


# ── vs-user counters (opponents only) ────────────────────────────────────


# Vs-user counters per (filter SQL, params, player, hero), 04/F7: one SQL over the stored bits
# plus a replay from raw_text of the shared hands they don't answer. Small (one Counts per row
# and position), so a count bound is enough; cleared on every data change.
_VS_CACHE_SIZE = 64
_vs_cache: OrderedDict[tuple, dict[tuple[str, str | None], Counts]] = OrderedDict()
_vs_lock = threading.Lock()


@data_generation.on_bump
def clear_vs_cache() -> None:
    with _vs_lock:
        _vs_cache.clear()
        _vs_hv_cache.clear()


def _param_key(params: list) -> tuple:
    """Query params as part of a cache key: a list param (an alias's `with` step) is hashed as a
    tuple."""
    return tuple(tuple(p) if isinstance(p, list) else p for p in params)


def _vs_user_counts(db, where: str, params: list, player_id: int, hero_id: int,
                    hands_join: bool = True) -> dict[tuple[str, str | None], Counts]:
    """(row, h2n_pos of the player) -> vs-user Counts over shared hands (cached).

    `hands_join`: the filter in `where` reads `hands h`. The returned dict is shared with the
    cache: read it, don't change it."""
    key = (where, _param_key(params), player_id, hero_id, sql_marks_key(where))
    with _vs_lock:
        hit = _vs_cache.get(key)
        if hit is not None:
            _vs_cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out, unstored = _stored_vs_user(db, where, params, player_id, hero_id, hands_join)
    if unstored:
        for k, c in _replay_vs_user(db, where, params, player_id, hero_id).items():
            out.setdefault(k, Counts()).add(c)
    with _vs_lock:
        if data_generation.current() == gen:     # no data change while replaying
            _vs_cache[key] = out
            while len(_vs_cache) > _VS_CACHE_SIZE:
                _vs_cache.popitem(last=False)
    return out


# Hands the opponent shares with the hero (`hu`). The stored vs-user bits of the opponent's
# row answer a hand when they were computed against the hero's seat (app.h2n.vs_user).
_VS_SHARED = """
        JOIN hand_players hu ON hu.hand_id = hp.hand_id AND hu.workspace_id = hp.workspace_id
                             AND hu.player_id = ?"""
_VS_HANDS = """
        JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id"""
_VS_STORED = "(hp.h2n_vs_seat = hu.seat) IS TRUE"


def _stored_vs_user(db, where: str, params: list, player_id: int, hero_id: int,
                    hands_join: bool = True) -> tuple[dict[tuple[str, str | None], Counts], int]:
    """((row, h2n_pos) -> vs-user Counts over the shared hands whose stored bits are against
    the hero, number of shared hands they don't answer: `_replay_vs_user` covers those).

    One pass: the stored rows grouped by their (few distinct) masks, decoded here; the other
    rows only counted."""
    rows = db.execute(f"""
        SELECT hp.h2n_pos, hp.h2n_vs_opp, hp.h2n_vs_case, {_VS_STORED} AS stored, COUNT(*)
        FROM hand_players hp{_VS_HANDS if hands_join else ""}{_VS_SHARED}
        WHERE {where} AND (hp.h2n_vs_opp <> 0 OR NOT {_VS_STORED})
        GROUP BY ALL
    """, [hero_id, *params]).fetchall()
    out: dict[tuple[str, str | None], Counts] = {}
    unstored = 0
    bits = [(key, VS_BIT[key]) for key in _VS_USER_ROWS]
    for pos, opp, case, stored, n in rows:
        if not stored:
            unstored += n
            continue
        for key, b in bits:
            if opp >> b & 1:
                c = out.get((key, pos))
                if c is None:
                    c = out[(key, pos)] = Counts()
                c.opps += n
                if case >> b & 1:
                    c.cases += n
    return out, unstored


def _stored_vs_user_ids(db, where: str, params: list, user_ids, hands_join: bool = True,
                        group: str | None = None, joins: str = "") -> tuple[dict, int]:
    """`_stored_vs_user` against a set of users' seats (the Field's against-me counts of a hero
    target, docs/specs/FIELD.md §4.3): ((grp, row, h2n_pos) -> Counts, or (row, h2n_pos) without
    `group`; rows whose stored bits are not against one of `user_ids` in that hand).

    The users' row is joined on the seat the bits were computed against (`hu.seat =
    hp.h2n_vs_seat`), so two of the users in one hand never count a row twice. Unstored rows are
    only counted, not replayed. `user_ids` are validated integers inlined in the SQL; `group` /
    `joins` as in `_aggregate_query` (no `?` in them): `params` are `where`'s alone."""
    ids = ", ".join(str(int(i)) for i in user_ids) or "NULL"
    grp = f"{group} AS grp, " if group else ""
    rows = db.execute(f"""
        SELECT {grp}hp.h2n_pos, hp.h2n_vs_opp, hp.h2n_vs_case, hu.seat IS NOT NULL AS stored,
               COUNT(*)
        FROM hand_players hp{joins}{_VS_HANDS if hands_join else ""}
        LEFT JOIN hand_players hu ON hu.workspace_id = hp.workspace_id
                                 AND hu.hand_id = hp.hand_id AND hu.seat = hp.h2n_vs_seat
                                 AND hu.player_id IN ({ids})
        WHERE {where} AND (hp.h2n_vs_opp <> 0 OR hu.seat IS NULL)
        GROUP BY ALL
    """, params).fetchall()
    out: dict[tuple, Counts] = {}
    unstored = 0
    bits = [(key, VS_BIT[key]) for key in _VS_USER_ROWS]
    for r in rows:
        head, (pos, opp, case, stored, n) = (r[:1], r[1:]) if group else ((), r)
        if not stored:
            unstored += n
            continue
        for key, b in bits:
            if opp >> b & 1:
                k = (*head, key, pos)
                c = out.get(k)
                if c is None:
                    c = out[k] = Counts()
                c.opps += n
                if case >> b & 1:
                    c.cases += n
    return out, unstored


def _replay_vs_user(db, where: str, params: list, player_id: int, hero_id: int,
                    only_unstored: bool = True) -> dict[tuple[str, str | None], Counts]:
    """Vs-user Counts by re-parsing `raw_text`: of the shared hands the stored bits don't
    answer (`only_unstored`), or of all of them (the equality test's reference)."""
    from app.h2n.definitions import COMPILED
    from app.h2n.matcher import evaluate, gate
    from app.h2n.replay import parser_for, replay_parsed

    unstored = f" AND NOT {_VS_STORED}" if only_unstored else ""
    rows = db.execute(f"""
        SELECT h.raw_text, h.site_id, p.username, u.username
        FROM hand_players hp{_VS_HANDS}{_VS_SHARED}
        JOIN players p ON p.id = hp.player_id
        JOIN players u ON u.id = hu.player_id
        WHERE {where}{unstored}
    """, [hero_id, *params]).fetchall()
    acc: dict[tuple[str, str | None], Counts] = defaultdict(Counts)
    for raw_text, site_id, name, user_name in rows:
        if not raw_text:
            continue
        try:
            parsed = parser_for(int(site_id)).parse_hand_history(raw_text)
            seq = replay_parsed(parsed)
        except Exception:
            log.warning("vs-user replay failed", exc_info=True)
            continue
        p = seq.index.get(name)
        u = seq.index.get(user_name)
        if p is None or u is None:
            continue
        active = active_names(parsed)
        pos = seq.pos[p]
        cache: dict = {}
        for key in _VS_USER_ROWS:
            d = COMPILED[key]
            if not gate(d, seq, p):
                continue
            res = evaluate(d, seq, p, cache)
            if not res.opp or res.hit is None:
                continue
            if not is_vs_user(active, seq, res.hit, u, p):
                continue
            c = acc[(key, pos)]
            c.opps += 1
            if res.case:
                c.cases += 1
    return dict(acc)


# Vs-user hand values per (row, hand-value column, filter SQL, params, player, hero): the stat
# popup's Vs-User histogram. Same bound and clearing as `_vs_cache`.
_vs_hv_cache: OrderedDict[tuple, dict[tuple[str | None, int], int]] = OrderedDict()


def _vs_user_hv(db, where: str, params: list, player_id: int, hero_id: int, row: str,
                hv_col: str, hands_join: bool = True) -> dict[tuple[str | None, int], int]:
    """(h2n_pos, hand value) -> the player's vs-user cases of `row` with a known `hv_col`, over
    the hands shared with the hero (cached; the returned dict is shared, read it only).

    The stat popup's Vs-User mini bar: Hand2Note counts the stat's vs-user hands that carry a
    hand value, i.e. the same hands as the Vs-User value's cases, counted by
    the player's hand value. Stored vs-user bits answer the hands computed against the hero's
    seat; the rest are replayed from raw_text as in `_replay_vs_user`."""
    key = (row, hv_col, where, _param_key(params), player_id, hero_id, sql_marks_key(where))
    with _vs_lock:
        hit = _vs_hv_cache.get(key)
        if hit is not None:
            _vs_hv_cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    bit = VS_BIT[row]
    hands = _VS_HANDS if hands_join else ""
    out: dict[tuple[str | None, int], int] = defaultdict(int)
    for pos, val, n in db.execute(f"""
        SELECT hp.h2n_pos, {hv_col}, COUNT(*)
        FROM hand_players hp{hands}{_VS_SHARED}
        WHERE {where} AND {_VS_STORED} AND {hv_col} IS NOT NULL
          AND ((hp.h2n_vs_case >> {bit}) & 1) = 1
        GROUP BY ALL
    """, [hero_id, *params]).fetchall():
        out[(pos, int(val))] += n
    rows = db.execute(f"""
        SELECT h.raw_text, h.site_id, p.username, u.username, {hv_col}
        FROM hand_players hp{_VS_HANDS}{_VS_SHARED}
        JOIN players p ON p.id = hp.player_id
        JOIN players u ON u.id = hu.player_id
        WHERE {where} AND NOT {_VS_STORED} AND {hv_col} IS NOT NULL
    """, [hero_id, *params]).fetchall()
    if rows:
        from app.h2n.definitions import COMPILED
        from app.h2n.matcher import evaluate, gate
        from app.h2n.replay import parser_for, replay_parsed
        d = COMPILED[row]
        with heavy_slot():
            for raw_text, site_id, name, user_name, val in rows:
                if not raw_text:
                    continue
                try:
                    parsed = parser_for(int(site_id)).parse_hand_history(raw_text)
                    seq = replay_parsed(parsed)
                except Exception:
                    log.warning("vs-user replay failed", exc_info=True)
                    continue
                p = seq.index.get(name)
                u = seq.index.get(user_name)
                if p is None or u is None or not gate(d, seq, p):
                    continue
                res = evaluate(d, seq, p, {})
                if not (res.opp and res.case) or res.hit is None:
                    continue
                if is_vs_user(active_names(parsed), seq, res.hit, u, p):
                    out[(seq.pos[p], int(val))] += 1
    out = dict(out)
    with _vs_lock:
        if data_generation.current() == gen:
            _vs_hv_cache[key] = out
            while len(_vs_hv_cache) > _VS_CACHE_SIZE:
                _vs_hv_cache.popitem(last=False)
    return out


def _vs_user_cell(ref: StatRef, vs: dict[tuple[str, str | None], Counts]) -> GeneralVsUser:
    total = Counts()
    for (row, pos), c in vs.items():
        if row == ref.row and ref.includes(pos):
            total.add(c)
    return GeneralVsUser(value=wire(action_value(total.cases, total.opps)), sample=total.opps,
                         cases=total.cases, opps=total.opps)


# ── endpoint ─────────────────────────────────────────────────────────────


def action_cell(cell: ActionCell, counts: Counts, vs: dict | None = None) -> GeneralCell:
    """Shared wire format for a matcher row in the grid or its calculation."""
    return GeneralCell(
        kind="action", row=cell.ref.row, same_as=cell.same_as,
        cases=counts.cases, opps=counts.opps, sample=counts.opps,
        value=wire(action_value(counts.cases, counts.opps)),
        vs_user=_vs_user_cell(cell.ref, vs) if vs is not None else None,
    )


def general_cells(counts: dict[StatRef, Counts], hands: int, bb100: float | None,
                  vs: dict | None = None, ids=None) -> dict[str, GeneralCell]:
    """The cells `ids` (default: every General cell) from the counters of one set of rows."""
    cells: dict[str, GeneralCell] = {}
    for cid in GENERAL_CELLS if ids is None else ids:
        cell = GENERAL_CELLS[cid]
        if isinstance(cell, SummaryCell):
            if cell.what == "hands":
                cells[cid] = GeneralCell(kind="expression", value=hands, sample=None)
            else:
                cells[cid] = GeneralCell(kind="expression", value=bb100, sample=hands)
        elif isinstance(cell, ActionCell):
            cells[cid] = action_cell(cell, counts[cell.ref], vs)
        else:
            value, sample, inputs = evaluate_expr(cell, counts)
            cells[cid] = GeneralCell(kind="expression", value=wire(value),
                                     sample=sample, inputs=inputs)
    return cells




def compute_general(db, player_id, workspace_id: int = 1, *, stakes: str | None = None,
                    game_mode: str | None = None, date_from: str | None = None,
                    date_to: str | None = None, hero_id: int | None = None,
                    filter_sql: tuple[str, list] | None = None) -> GeneralResponse:
    """Every General cell for `player_id` (an id or an `app.targets.Target`: a player or an
    alias) over the filtered hands (`filter_sql` = ready AND-ed SQL + params, e.g. from a
    Reports chain, replaces the stakes/mode/date params)."""
    t = player_id if isinstance(player_id, Target) else Target.player(player_id)
    fsql, fparams = filter_sql or _filters(stakes, game_mode, date_from, date_to)
    # Hands H2N refuses to import (app.h2n.hand_rejection) are in none of its stats.
    # the target's session type only (app/session_scope.py)
    where = (f"{t.pred('hp.player_id')} AND hp.workspace_id = ? AND {t.hp_scope('hp')} "
             "AND COALESCE(hp.h2n_valid, TRUE)" + fsql)
    params = [t.param, workspace_id, *fparams]
    hands, won_bb, groups = _group_counts(
        db.execute(_aggregate_query(where, hands_join=bool(fsql.strip())), params).fetchall())
    counts = _counts_by_ref(groups)

    is_hero = hero_id is None or hero_id in t.ids
    vs: dict | None = None
    if not is_hero and hands:
        vs = _vs_user_counts(db, where, params, t, hero_id,
                             hands_join=bool(fsql.strip()))

    # Win rate = big blinds won / hands * 100
    bb100 = won_bb / hands * 100.0 if hands else None
    cells = general_cells(counts, hands, bb100, vs)

    player = site = None
    alias = alias_ref(db, t)
    if alias is not None:
        player = alias["name"]
        site = alias["sites"][0] if len(alias["sites"]) == 1 else None
    else:
        row = db.execute(
            "SELECT p.username, s.name FROM players p LEFT JOIN sites s ON s.id = p.site_id "
            "WHERE p.id = ?", [t.single],
        ).fetchone()
        if row:
            player, site = row
    return GeneralResponse(hands=hands, bb100=bb100, player=player,
                           player_id=None if alias is not None else t.single,
                           site=room_name(site), is_hero=is_hero, cells=cells, alias=alias)


@router.get("/general", response_model=GeneralResponse)
def get_general(
    stakes: str | None = Query(None),
    game_mode: str | None = Query(None),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    chain: str | None = Query(None, description="JSON plain Reports steps, instead of the filters above"),
    workspace_id: int = Query(1),
    player_id: int | None = Query(None, description="Defaults to the workspace hero"),
    alias_id: int | None = Query(None, description="Report on this alias instead (all its "
                                 "players in the workspace)"),
    session_type: str | None = Query(None, description="cash (default) | tournament"),
    player_ids: str | None = Query(None, description="An unnamed multi-select of players "
                                   "(comma-separated ids) instead"),
):
    session = session_query(session_type)
    with heavy_slot():
        return _general(stakes, game_mode, date_from, date_to, chain, workspace_id, player_id,
                        alias_id, session, player_ids)


# Finished General responses per (workspace, player, hero, filter SQL + params). One response is
# ~30 KB serialized, so a count bound is enough; cleared on every data change (it can't be
# extended), and a response computed while the data changed is not kept.
_GENERAL_CACHE_SIZE = 32
_general_cache: OrderedDict[tuple, GeneralResponse] = OrderedDict()
_general_lock = threading.Lock()


@data_generation.on_bump
def clear_general_cache() -> None:
    with _general_lock:
        _general_cache.clear()


def _general(stakes, game_mode, date_from, date_to, chain, workspace_id: int,
             player_id: int | None, alias_id: int | None = None,
             session: str = "cash", player_ids=None) -> GeneralResponse:
    from app.db import get_rebuild_status
    db = get_read_cursor()
    group = request_target(db, workspace_id, alias_id, player_ids, session)
    if group is not None:
        # a Target (alias or multi-select), 404 when unknown
        player_id = group
    gen = data_generation.current()
    day_start = int(get_app_settings(db)["day_start_hour"])
    # The filter SQL is a function of the settings (day start) and the request: it keys the cache.
    fsql, fparams, _steps = resolve_filters(chain, stakes, game_mode, date_from, date_to,
                                            day_start, db, workspace_id,
                                            scoped(player_id, session), session)
    hero_id = get_hero_player_id(db, workspace_id)
    # (an alias: by its player set, plus its id for the echoed alias)
    # (a `vs` step reads classes: hand-set marks change neither the SQL nor the data generation)
    key = (workspace_id, player_id, getattr(player_id, "alias_id", None), hero_id, fsql,
           _param_key(fparams), session, sql_marks_key(fsql))
    cacheable = not get_rebuild_status().get("active")
    if cacheable:
        with _general_lock:
            hit = _general_cache.get(key)
            if hit is not None:
                _general_cache.move_to_end(key)
                return hit
    out = _general_uncached(db, fsql, fparams, workspace_id, player_id, hero_id, session)
    if cacheable:
        with _general_lock:
            if data_generation.current() == gen:     # no data change while computing
                _general_cache[key] = out
                while len(_general_cache) > _GENERAL_CACHE_SIZE:
                    _general_cache.popitem(last=False)
    return out


def _general_uncached(db, fsql: str, fparams: list, workspace_id: int,
                      player_id: int | None, hero_id: int | None,
                      session: str = "cash") -> GeneralResponse:
    target = player_id if player_id is not None else hero_id
    if target is None:
        return GeneralResponse(
            cells={cid: _empty_cell(c) for cid, c in GENERAL_CELLS.items()},
        )
    if isinstance(target, Target):
        if not target.ids:      # an alias without players in this workspace
            return GeneralResponse(
                cells={cid: _empty_cell(c) for cid, c in GENERAL_CELLS.items()},
                player=target.alias_name, player_id=None, alias=alias_ref(db, target),
                is_hero=False)
    elif player_id is not None and not db.execute(
            "SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone():
        raise HTTPException(status_code=404, detail="Player not found")
    return compute_general(db, scoped(target, session), workspace_id, hero_id=hero_id,
                           filter_sql=(fsql, fparams))


def _empty_cell(cell) -> GeneralCell:
    if isinstance(cell, ActionCell):
        return GeneralCell(kind="action", row=cell.ref.row, same_as=cell.same_as,
                           cases=0, opps=0, sample=0)
    if isinstance(cell, SummaryCell) and cell.what == "hands":
        return GeneralCell(kind="expression", value=0, sample=None)
    return GeneralCell(kind="expression", value=None, sample=0)


__all__ = ["router", "compute_general"]
