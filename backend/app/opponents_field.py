"""The Field: how the target's opponents play, as one field and by cohort (docs/specs/FIELD.md
§4; contract frontend/src/lib/opponents/types.ts `FieldResponse`, `FieldGroup`, `FieldVsCell`,
`FieldScope`, `RoomRef`).

    GET /api/opponents/field   -> FieldResponse   (app/api/opponents.py)

The field of a target is every field seat (§1.1) of the target's hands of the filter: the hands
the Stats tab's General screen counts for the target (the same request parameters and the same
filter SQL, `general_filters.resolve_filters`), and in each of them every H2N-valid seat of the
session type that is not left out (`field_cohorts.excluded_ids`: for a hero target every hero
account, otherwise the target's own ids, so the hero is part of an opponent's field).

Its numbers are General cells (app/general_cells.py) summed over those rows with the General
screen's own query (`api.general._aggregate_query`): a field cell counts, over many players'
rows, what the same cell counts over one player's. So VPIP of the field is every field seat that
put money in voluntarily over every field seat, not an average of players' VPIPs; a player with
many hands weighs more.

Groups (§3, §4.1): `all`, then the class cohorts `reg`, `fish`, `untyped` (each player's class,
app/player_markers.py through app/field_cohorts.py `player_types_sql`), every group always
present. Counting is three passes: one General aggregate grouped by the cohort (`all` is their
sum), one distinct pass (seats, players, hands, the top-five share) with GROUPING SETS, and for a
hero target the against-me pass over the stored vs-user bits (§4.3).

`scope` (§4.5): the rooms, stakes and table sizes of the target's hands of the filter, and the
same over every hand of the target of this session type (no chain), each by hands descending.

Not checked against Hand2Note: Hand2Note shows no field numbers. The rows, the weighting and the
cohorts are chosen here; each cell's own counting is the General screen's.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Literal

from pydantic import BaseModel

from app import data_generation
from app.api.general import (
    _aggregate_query,
    _counts_by_ref,
    _group_counts,
    _stored_vs_user_ids,
    general_cells,
    wire,
)
from app.player_markers import ClassRules, get_rules
from app.field_cohorts import (
    COHORT_TYPES,
    cache_extras,
    excluded_ids,
    ids_sql,
    is_hero_target,
    player_types_sql,
    target_hands_sql,
)
from app.general_cells import GENERAL_CELLS, ActionCell, Counts, action_value
from app.models_general import GeneralCell
from app.room_names import room_name
from app.targets import Target

# The cells the field block shows, by General cell id (frontend lib/opponents/field.ts lists the
# same ids in its own order). Chosen: what players read an opponent pool by.
FIELD_CELLS: tuple[str, ...] = (
    "summary.vpip.Total",
    "summary.pfr.Total",
    "preflop.three_bet.Total",
    "preflop.fold_to_3bet.Total",
    "steal.steal.Total",
    "steal.vs_steal_fold.SB",
    "steal.vs_steal_fold.BB",
    "postflop.cbet.Flop",
    "postflop.cbet.Turn",
    "postflop.cbet.River",
    "postflop.fold_to_cbet.Flop",
    "postflop.fold_to_cbet.Turn",
    "postflop.fold_to_cbet.River",
    "postflop.afq.Flop",
    "postflop.afq.Turn",
    "postflop.afq.River",
    "postflop.wtsd.Total",
    "postflop.wsd.Total",
    "postflop.wwsf.Total",
)
# The action cells among them: the ones with against-me counts (§4.3).
FIELD_ACTION_CELLS: tuple[str, ...] = tuple(
    c for c in FIELD_CELLS if isinstance(GENERAL_CELLS[c], ActionCell))

# Not checked against Hand2Note: chosen. The top-five share (§4.2): seats of the five players
# with most seats in a group over the group's seats.
TOP_PLAYERS = 5

# The cohort of a seat (its player's class): the cohorts partition the seats, so `all` is their sum.
_KEY_SQL = "pt.t"


class RoomRef(BaseModel):
    id: int
    name: str


class FieldScope(BaseModel):
    rooms: list[RoomRef]
    stakes: list[str]
    table_sizes: list[int]
    all_rooms: list[RoomRef]
    all_stakes: list[str]
    all_table_sizes: list[int]


class FieldVsCell(BaseModel):
    cases: int
    opps: int
    value: float | None             # cases / opps x 100; None when opps is 0


class FieldGroup(BaseModel):
    key: str                        # CohortKey: 'all' | 'reg' | 'fish' | 'untyped'
    seats: int                      # field seats of the group in the target's hands
    players: int                    # distinct players among them
    hands: int                      # the target's hands with at least one seat of the group
    top5_share: float               # 0-1; 0 without seats
    cells: dict[str, GeneralCell]   # FIELD_CELLS
    vs_me: dict[str, FieldVsCell] | None   # FIELD_ACTION_CELLS; None unless vs_me == 'ok'


class TypeRule(BaseModel):
    min_hands: int


class FieldResponse(BaseModel):
    hands: int                      # the target's hands of the filter (General's `hands`)
    session_type: str
    groups: list[FieldGroup]        # all, reg, fish, untyped
    vs_me: Literal["ok", "not_hero"]
    vs_me_unstored: int
    type_rule: TypeRule
    scope: FieldScope


GROUP_KEYS: tuple[str, ...] = ("all", *COHORT_TYPES)


def _in_group(key: str, t: str) -> bool:
    """The cohort `t` belongs to the group `key`."""
    return key == "all" or t == key


def field_where(target: Target, workspace_id: int, fsql: str, fparams: list,
                excluded: list[int]) -> tuple[str, list, str, list]:
    """(rows SQL, params, hands SQL, params): the field's rows and the target's hands they sit in.

    The hands subquery is General's WHERE for the target with its filter
    (`field_cohorts.target_hands_sql`); inside it `hp` is the target's row, outside the field's.
    The workspace id and the left-out ids are inlined: the rows' params are the subquery's."""
    hands_sql, hands_params = target_hands_sql(target, workspace_id, fsql, fparams)
    rows_sql = (f"hp.workspace_id = {int(workspace_id)} AND {target.hp_scope('hp')} "
                f"AND COALESCE(hp.h2n_valid, TRUE) AND hp.player_id NOT IN ({ids_sql(excluded)}) "
                f"AND hp.hand_id IN ({hands_sql})")
    return rows_sql, list(hands_params), hands_sql, hands_params


def _distinct_sql(where: str, pts: str) -> str:
    """Seats, players, hands and the top-five seats per cohort and overall (GROUPING SETS ((t),
    ())): `gt` says which set a row is of. A player has one cohort, so `pp` holds one row per
    player."""
    return f"""
        WITH f AS MATERIALIZED (
            SELECT hp.player_id, hp.hand_id, pt.t
            FROM hand_players hp JOIN ({pts}) pt ON pt.player_id = hp.player_id
            WHERE {where}
        ),
        pp AS (SELECT player_id, t, COUNT(*) AS n FROM f GROUP BY player_id, t),
        rk AS (
            SELECT t, n,
                   row_number() OVER (PARTITION BY t ORDER BY n DESC) AS rt,
                   row_number() OVER (ORDER BY n DESC) AS ra
            FROM pp
        ),
        a AS (
            SELECT t, GROUPING(t) AS gt, SUM(n) AS seats, COUNT(*) AS players,
                   SUM(CASE WHEN rt <= {TOP_PLAYERS} THEN n ELSE 0 END) AS top_t,
                   SUM(CASE WHEN ra <= {TOP_PLAYERS} THEN n ELSE 0 END) AS top_a
            FROM rk GROUP BY GROUPING SETS ((t), ())
        ),
        b AS (
            SELECT t, GROUPING(t) AS gt, COUNT(DISTINCT hand_id) AS hands
            FROM f GROUP BY GROUPING SETS ((t), ())
        )
        SELECT a.gt, a.t, a.seats, a.players, a.top_t, a.top_a, b.hands
        FROM a JOIN b ON a.gt = b.gt AND a.t IS NOT DISTINCT FROM b.t
    """


def _distinct(db, where: str, params: list, pts: str) -> dict[str, tuple[int, int, int, float]]:
    """{group key: (seats, players, hands, top5_share)} of the groups with seats."""
    out: dict[str, tuple[int, int, int, float]] = {}
    for gt, t, seats, players, top_t, top_a, hands in db.execute(
            _distinct_sql(where, pts), params).fetchall():
        key, top = ("all", top_a) if gt else (t, top_t)
        seats = int(seats or 0)
        out[key] = (seats, int(players or 0), int(hands or 0),
                    float(top or 0) / seats if seats else 0.0)
    return out


def _scope_sql(hands_sql: str, workspace_id: int) -> str:
    """Rooms, stakes and table sizes of the hands of `hands_sql`, hands per value (GROUPING SETS:
    `g` 0 = room, 1 = stakes, 2 = table size)."""
    return f"""
        SELECT CASE WHEN GROUPING(h.site_id) = 0 THEN 0
                    WHEN GROUPING(h.stakes) = 0 THEN 1 ELSE 2 END AS g,
               h.site_id, h.stakes, h.table_size, COUNT(*) AS n
        FROM hands h
        WHERE h.workspace_id = {int(workspace_id)} AND h.id IN ({hands_sql})
        GROUP BY GROUPING SETS ((h.site_id), (h.stakes), (h.table_size))
    """


def _scope_lists(db, hands_sql: str, params: list, workspace_id: int,
                 room_names: dict[int, str]) -> tuple[list[RoomRef], list[str], list[int]]:
    rooms: list[tuple[int, int]] = []
    stakes: list[tuple[int, str]] = []
    sizes: list[tuple[int, int]] = []
    for g, site, stake, size, n in db.execute(_scope_sql(hands_sql, workspace_id),
                                              params).fetchall():
        if g == 0 and site is not None:
            rooms.append((int(n), int(site)))
        elif g == 1 and stake is not None:
            stakes.append((int(n), str(stake)))
        elif g == 2 and size is not None:
            sizes.append((int(n), int(size)))
    rooms.sort(key=lambda r: (-r[0], r[1]))
    stakes.sort(key=lambda r: (-r[0], r[1]))
    sizes.sort(key=lambda r: (-r[0], r[1]))
    return ([RoomRef(id=s, name=room_names.get(s) or str(s)) for _, s in rooms],
            [s for _, s in stakes], [s for _, s in sizes])


def _scope(db, target: Target, workspace_id: int, hands_sql: str,
           hands_params: list) -> FieldScope:
    names = {int(i): room_name(n) for i, n in db.execute("SELECT id, name FROM sites").fetchall()}
    rooms, stakes, sizes = _scope_lists(db, hands_sql, hands_params, workspace_id, names)
    every_sql, every_params = target_hands_sql(target, workspace_id, "", [])
    all_rooms, all_stakes, all_sizes = _scope_lists(db, every_sql, every_params, workspace_id,
                                                    names)
    return FieldScope(rooms=rooms, stakes=stakes, table_sizes=sizes, all_rooms=all_rooms,
                      all_stakes=all_stakes, all_table_sizes=all_sizes)


def _vs_cells(vs: dict, parts: list[str]) -> dict[str, FieldVsCell]:
    """Against-me cells of the cohorts `parts`, from `_stored_vs_user_ids` counts keyed
    (cohort, row, h2n_pos)."""
    wanted = set(parts)
    out: dict[str, FieldVsCell] = {}
    for cid in FIELD_ACTION_CELLS:
        ref = GENERAL_CELLS[cid].ref
        total = Counts()
        for (grp, row, pos), c in vs.items():
            if row == ref.row and grp in wanted and ref.includes(pos):
                total.add(c)
        out[cid] = FieldVsCell(cases=total.cases, opps=total.opps,
                               value=wire(action_value(total.cases, total.opps))
                               if total.opps else None)
    return out


def compute_field(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                  rules: ClassRules | None = None) -> FieldResponse:
    if rules is None:
        rules = get_rules(db)
    excluded = excluded_ids(db, workspace_id, target)
    where, params, hands_sql, hands_params = field_where(target, workspace_id, fsql, fparams,
                                                         excluded)
    hands = int(db.execute(f"SELECT COUNT(*) FROM ({hands_sql})", hands_params).fetchone()[0])
    pts = player_types_sql(workspace_id, rules)
    joins = f" JOIN ({pts}) pt ON pt.player_id = hp.player_id"

    # 1. One General aggregate pass over the cohort
    by_key: dict[str, list] = {}
    for r in db.execute(_aggregate_query(where, hands_join=False, group=_KEY_SQL, joins=joins),
                        params).fetchall():
        by_key.setdefault(r[0], []).append(r[1:])
    combined = {k: _group_counts(rows) for k, rows in by_key.items()}

    # 2. Seats, players, hands, top-five share
    distinct = _distinct(db, where, params, pts)

    # 3. Against me: a hero target only (the stored bits are against the hand history's hero)
    hero = is_hero_target(db, workspace_id, target)
    vs: dict = {}
    unstored = 0
    if hero and hands:
        vs, unstored = _stored_vs_user_ids(db, where, params, target.ids, hands_join=False,
                                           group=_KEY_SQL, joins=joins)

    groups: list[FieldGroup] = []
    for key in GROUP_KEYS:
        parts = [t for t in combined if _in_group(key, t)]
        seats_n, _won, per_pos = _merged(combined[k] for k in parts)
        seats, players, group_hands, top5 = distinct.get(key, (0, 0, 0, 0.0))
        groups.append(FieldGroup(
            key=key, seats=seats, players=players,
            hands=group_hands, top5_share=top5,
            cells=general_cells(_counts_by_ref(per_pos), seats_n, None, ids=FIELD_CELLS),
            vs_me=_vs_cells(vs, parts) if hero else None))
    return FieldResponse(
        hands=hands, session_type=target.session, groups=groups,
        vs_me="ok" if hero else "not_hero", vs_me_unstored=unstored,
        type_rule=TypeRule(min_hands=int(rules.min_hands)),
        scope=_scope(db, target, workspace_id, hands_sql, hands_params))


def _merged(parts) -> tuple[int, float, dict]:
    """`_group_counts` results of disjoint rows added up: seats, won bb, counters per position."""
    seats, won = 0, 0.0
    per_pos: dict = {}
    for n, w, groups in parts:
        seats += n
        won += w
        for pos, per_row in groups.items():
            into = per_pos.setdefault(pos, {})
            for row, c in per_row.items():
                into.setdefault(row, Counts()).add(c)
    return seats, won, per_pos


def empty_field(session: str, min_hands: int = 0) -> FieldResponse:
    """No target (no hero yet, an alias without players here): nothing to count. Every group is
    present with zeros, the scope lists are empty."""
    empty = general_cells(_counts_by_ref({}), 0, None, ids=FIELD_CELLS)
    return FieldResponse(
        hands=0, session_type=session,
        groups=[FieldGroup(key=k, seats=0, players=0, hands=0, top5_share=0.0, cells=empty,
                           vs_me=None)
                for k in GROUP_KEYS],
        vs_me="not_hero", vs_me_unstored=0, type_rule=TypeRule(min_hands=int(min_hands)),
        scope=FieldScope(rooms=[], stakes=[], table_sizes=[], all_rooms=[], all_stakes=[],
                         all_table_sizes=[]))


# Finished responses per (workspace, target, session, filter SQL + params, hero ids, class rules
# hash, manual class counter): a few KB each, so a count bound is enough; cleared on
# every data change (a classification pass included), not stored when the data moved meanwhile.
_CACHE_SIZE = 32
_cache: OrderedDict[tuple, FieldResponse] = OrderedDict()
_lock = threading.Lock()


@data_generation.on_bump
def clear_cache() -> None:
    with _lock:
        _cache.clear()


def param_key(fparams: list) -> tuple:
    """Filter params as part of a cache key (a list param, an alias's `with` step, as a tuple)."""
    return tuple(tuple(p) if isinstance(p, list) else p for p in fparams)


def cached_field(db, target: Target, workspace_id: int, fsql: str, fparams: list) -> FieldResponse:
    rules = get_rules(db)
    key = (workspace_id, target.ids, target.session, fsql, param_key(fparams),
           *cache_extras(db, workspace_id))
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out = compute_field(db, target, workspace_id, fsql, fparams, rules=rules)
    with _lock:
        if data_generation.current() == gen:     # no data change while computing
            _cache[key] = out
            while len(_cache) > _CACHE_SIZE:
                _cache.popitem(last=False)
    return out
