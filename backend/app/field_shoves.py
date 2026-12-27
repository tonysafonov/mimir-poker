"""Calling all-ins: how often a seat calls an all-in, the target's, the field's and the field's
against the target's all-ins (docs/specs/FIELD.md §13; contract
frontend/src/lib/opponents/types.ts `ShoveRow`, `ShovesResponse`, `Frequency`).

    GET /api/field/shoves   -> ShovesResponse   (app/api/field_more.py)

Rows live in the target's hands of the filter (the Stats tab's hands for the same request,
`field_cohorts.target_hands_sql`'s WHERE): H2N-valid rows of the target's session type
(`Target.hp_scope`). The screen asks for it in tournaments; in cash the same counts come back and
`by_bounty` is empty.

**Facing an open all-in** (`total`, `by_cover`, `by_depth`, `by_bounty`): a row whose hand start
is the Faced Next row "Open Raise All-in" (`spot_facts.START_FACED_SQL` =
`START_FACED_CODE['open_raise_allin']`): the first raise of the hand was all-in and came before
the seat's first decision. A call is a first preflop decision (`h2n_first`, its effective type)
of call or raise; a fold is not. Hits = calls, opportunities = rows. Sides:

- `you`: the target's own rows (of the filter);
- `vs_me`: field seats (§1.1, `field_cohorts.excluded_ids` left out) whose shover was the target:
  the first raiser's stored position (`spot_facts.RAISER_SQL`) is the target's position in that
  hand AND the target's first preflop decision there was the hand's first raise (an open: family
  `open`, effective type raise). Positions repeat on a full ring (two EP seats), so the position
  alone could name the wrong seat; both together name the shover. Heads-up blinds are stored as
  SB / BB on both rows of the same hand, so SBHU / BBHU need no separate test here;
- `field`: every other field seat facing an open all-in (someone other than the target shoved).

Splits: `by_cover` the seat's stacks against the shover (`spot_facts.COVER_SQL`: covers /
covered / equal); `by_depth` the seat's own starting stack in bb (`chain.STACK_BB_SQL`) in the
`spot_tree.STACK_CUTS` buckets: depth stands in for the stage, as Focus's stage row; `by_bounty`
(tournaments) the tournament in the `bounty` step's set (`chain._BOUNTY_TOURNAMENTS_SQL`) or not,
[] when no row is in a bounty event.

**Facing a re-shove** (`reshove_total`, `reshove_by_depth`), from the stored bet facts
(`hp_bets` / `hp_bet_answers`, §6): an all-in 3-bet or squeeze (spots 4-5, `allin`) answered by
the player whose raise it re-raises (`was_raiser`); call = answer call or raise. `you` = the
target's answers; `vs_me` = field openers facing the target's re-shove; `field` = field openers
facing someone else's. Depth = the opener's own starting stack. No steps (no step selects a
re-shove over one's own raise).

Steps (the target's own rows of an open-shove row): the plain step (`covering`, `stack`, `bounty`)
plus `{k:'faced', street:'preflop', a:'open_raise_allin'}` (the Faced Next hand-start row the
`faced` step reads, the same rule as the stored code). `equal` (the covering step has no such
value), `all` and the re-shove rows: null.

`unstored`: the target's valid rows of the filter whose bet facts are not filled in yet
(`h2n_bets IS NULL`): the re-shove rows don't count them.

Hand2Note shows no such block. Not checked against Hand2Note: chosen: call = call or raise facing
an all-in, depth = the seat's own stack, the sides (FIELD.md §16.2).
"""

from __future__ import annotations

import threading
from collections import OrderedDict

from pydantic import BaseModel

from app import data_generation
from app.field_audits import Frequency, freq, param_key, target_rows_sql
from app.field_cohorts import cache_extras, excluded_ids, ids_sql
from app.h2n.first import FAMILY_CODE
from app.h2n.sequence import CALL, RAISE
from app.h2n.spot_facts import (
    COVER_CODE,
    COVER_SQL,
    POS_CODE,
    RAISER_SQL,
    START_FACED_CODE,
    START_FACED_SQL,
)
from app.reports.chain import _BOUNTY_TOURNAMENTS_SQL, STACK_BB_SQL
from app.reports.spot_tree import STACK_BUCKETS
from app.reports.spots import FACED_START
from app.targets import Target

OPEN_SHOVE = "open_raise_allin"
# The hand-start Faced Next row the open-shove rows are (and the `faced` step that opens them)
assert OPEN_SHOVE in FACED_START and OPEN_SHOVE in START_FACED_CODE
# Labelled with the Faced Next row's name, as the Spots tree labels its hand-start steps
# (`spot_tree.node_label`), so the filter pill never shows the key (§2.6)
FACED_STEP: dict = {"k": "faced", "street": "preflop", "a": OPEN_SHOVE,
                    "label": FACED_START[OPEN_SHOVE][0]}

COVER_KEYS: tuple[str, ...] = ("covers", "covered", "equal")
DEPTH_KEYS: tuple[str, ...] = tuple(k for k, _lo, _hi in STACK_BUCKETS)
BOUNTY_KEYS: tuple[str, ...] = ("bounty", "no_bounty")
# Spots of a re-raise the opener answers (bet_facts.BET_SPOT: three_bet, squeeze)
RESHOVE_SPOTS: tuple[int, ...] = (4, 5)


class ShoveRow(BaseModel):
    key: str
    you: Frequency | None
    field: Frequency | None
    vs_me: Frequency | None
    steps: list[dict] | None


class ShovesResponse(BaseModel):
    session_type: str
    hands: int
    total: ShoveRow
    by_cover: list[ShoveRow]
    by_depth: list[ShoveRow]
    by_bounty: list[ShoveRow]
    reshove_total: ShoveRow
    reshove_by_depth: list[ShoveRow]
    unstored: int


# ── SQL pieces ──────────────────────────────────────────────────────────────────────────────


def depth_sql() -> str:
    """SQL CASE: the `STACK_BUCKETS` key of the row `hp`'s own starting stack in bb (needs
    `hands h`); NULL without one. The same half-open buckets as the `stack` step without `incl`
    (`lo <= stack < hi`)."""
    arms = " ".join(f"WHEN {STACK_BB_SQL} < {hi!r} THEN '{key}'"
                    for key, _lo, hi in STACK_BUCKETS if hi is not None)
    return (f"(CASE WHEN {STACK_BB_SQL} IS NULL THEN NULL {arms} "
            f"ELSE '{STACK_BUCKETS[-1][0]}' END)")


def pos_code_sql(col: str) -> str:
    """SQL CASE: `spot_facts.POS_CODE` of an `h2n_pos` column (SB / BB also heads-up)."""
    arms = " ".join(f"WHEN '{pos}' THEN {code}" for pos, code in POS_CODE.items())
    return f"(CASE {col} {arms} END)"


def _bounty_sql(target: Target) -> str:
    if not target.is_tournament:
        return "CAST(NULL AS BOOLEAN)"
    return (f"(h.tournament_id IS NOT NULL AND (h.workspace_id, h.site_id, h.tournament_id) "
            f"IN ({_BOUNTY_TOURNAMENTS_SQL}))")


def _call_sql(col: str) -> str:
    """A first preflop decision (`h2n_first`, bits 2-4: its effective type) of call or raise."""
    return f"CAST(COALESCE((({col} >> 2) & 7) IN ({CALL}, {RAISE}), FALSE) AS INTEGER)"


# The target's first preflop decision is the hand's first raise: no raise in front of it
# (family `open`) and an effective raise (app.h2n.first bit layout)
_OPENED_SQL = (f"((tr.h2n_first & 3) = {FAMILY_CODE['open']} "
               f"AND ((tr.h2n_first >> 2) & 7) = {RAISE})")


def _open_rows(db, target: Target, workspace_id: int, fsql: str, fparams: list,
               excl: str) -> list[tuple]:
    """(side, cover code, depth key, bounty, calls, rows) of the rows facing an open all-in."""
    ws = int(workspace_id)
    tr, params = target_rows_sql(target, workspace_id, fsql, fparams,
                                 "hp.id, hp.hand_id, hp.h2n_pos, hp.h2n_first")
    shover_is_target = (f"EXISTS (SELECT 1 FROM tr WHERE tr.hand_id = hp.hand_id "
                        f"AND {RAISER_SQL} = {pos_code_sql('tr.h2n_pos')} AND {_OPENED_SQL})")
    sql = f"""
        WITH tr AS ({tr}),
        r AS (
            SELECT CASE WHEN hp.id IN (SELECT id FROM tr) THEN 'you'
                        WHEN hp.player_id IN ({excl}) THEN NULL
                        WHEN {shover_is_target} THEN 'vs_me'
                        ELSE 'field' END AS side,
                   {COVER_SQL} AS cover, {depth_sql()} AS depth, {_bounty_sql(target)} AS bounty,
                   {_call_sql('hp.h2n_first')} AS c
            FROM hand_players hp
            JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            WHERE hp.workspace_id = {ws} AND {target.hp_scope('hp')}
              AND COALESCE(hp.h2n_valid, TRUE) AND {START_FACED_SQL} = {START_FACED_CODE[OPEN_SHOVE]}
              AND hp.hand_id IN (SELECT hand_id FROM tr))
        SELECT side, cover, depth, bounty, SUM(c), COUNT(*)
        FROM r WHERE side IS NOT NULL GROUP BY ALL"""
    return db.execute(sql, params).fetchall()


def _reshove_rows(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                  excl: str) -> list[tuple]:
    """(side, depth key, calls, answers) of the openers facing an all-in re-raise."""
    ws = int(workspace_id)
    tr, params = target_rows_sql(target, workspace_id, fsql, fparams, "hp.id, hp.hand_id")
    sql = f"""
        WITH tr AS ({tr}),
        r AS (
            SELECT CASE WHEN a.hp_id IN (SELECT id FROM tr) THEN 'you'
                        WHEN hp.player_id IN ({excl}) THEN NULL
                        WHEN b.hp_id IN (SELECT id FROM tr) THEN 'vs_me'
                        ELSE 'field' END AS side,
                   {depth_sql()} AS depth,
                   CAST(a.answer IN (1, 2) AS INTEGER) AS c
            FROM hp_bets b
            JOIN hp_bet_answers a ON a.workspace_id = b.workspace_id AND a.bet_hp_id = b.hp_id
                AND a.street = b.street AND a.idx = b.idx
            JOIN hand_players hp ON hp.id = a.hp_id AND hp.workspace_id = a.workspace_id
            JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            WHERE b.workspace_id = {ws} AND b.street = 0
              AND b.spot IN ({', '.join(map(str, RESHOVE_SPOTS))}) AND b.allin AND a.was_raiser
              AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE)
              AND hp.hand_id IN (SELECT hand_id FROM tr))
        SELECT side, depth, SUM(c), COUNT(*) FROM r WHERE side IS NOT NULL GROUP BY ALL"""
    return db.execute(sql, params).fetchall()


# ── assembly ────────────────────────────────────────────────────────────────────────────────

_SIDES = ("you", "field", "vs_me")


class _Acc:
    """Calls and rows per side of one row."""

    def __init__(self) -> None:
        self.n = {s: [0, 0] for s in _SIDES}

    def add(self, side: str, calls, rows) -> None:
        c = self.n[side]
        c[0] += int(calls or 0)
        c[1] += int(rows or 0)

    def row(self, key: str, steps: list[dict] | None) -> ShoveRow:
        return ShoveRow(key=key, steps=steps, **{s: freq(*self.n[s]) for s in _SIDES})

    @property
    def rows(self) -> int:
        return sum(c[1] for c in self.n.values())


def _depth_step(key: str) -> dict:
    for k, lo, hi in STACK_BUCKETS:
        if k == key:
            return {"k": "stack", "lo": lo, "hi": hi}
    raise KeyError(key)


def _cover_steps(key: str) -> list[dict] | None:
    if key == "equal":         # the covering step has no such value
        return None
    return [{"k": "covering", "v": key}, dict(FACED_STEP)]


def compute_shoves(db, target: Target, workspace_id: int, fsql: str,
                   fparams: list) -> ShovesResponse:
    """The block's rows over the target's hands of the filter. SQL only: no heavy slot."""
    sql, params = target_rows_sql(target, workspace_id, fsql, fparams,
                                  "COUNT(*), COUNT(*) FILTER (WHERE hp.h2n_bets IS NULL)")
    hands, unstored = (int(v) for v in db.execute(sql, params).fetchone())
    excl = ids_sql(excluded_ids(db, int(workspace_id), target))

    total = _Acc()
    cover = {k: _Acc() for k in COVER_KEYS}
    depth = {k: _Acc() for k in DEPTH_KEYS}
    bounty = {k: _Acc() for k in BOUNTY_KEYS}
    any_bounty = False
    if hands:
        for side, cv, dp, bt, calls, rows in _open_rows(db, target, workspace_id, fsql, fparams,
                                                         excl):
            total.add(side, calls, rows)
            for key, code in COVER_CODE.items():
                if cv == code:
                    cover[key].add(side, calls, rows)
            if dp in depth:
                depth[dp].add(side, calls, rows)
            if bt is not None:
                bounty["bounty" if bt else "no_bounty"].add(side, calls, rows)
                any_bounty = any_bounty or bool(bt)

    re_total = _Acc()
    re_depth = {k: _Acc() for k in DEPTH_KEYS}
    if hands:
        for side, dp, calls, rows in _reshove_rows(db, target, workspace_id, fsql, fparams,
                                                    excl):
            re_total.add(side, calls, rows)
            if dp in re_depth:
                re_depth[dp].add(side, calls, rows)

    by_bounty = []
    if target.is_tournament and any_bounty:
        by_bounty = [bounty[k].row(k, [{"k": "bounty", "v": k}, dict(FACED_STEP)])
                     for k in BOUNTY_KEYS]
    return ShovesResponse(
        session_type=target.session, hands=hands,
        total=total.row("all", None),
        by_cover=[cover[k].row(k, _cover_steps(k)) for k in COVER_KEYS],
        by_depth=[depth[k].row(k, [_depth_step(k), dict(FACED_STEP)]) for k in DEPTH_KEYS],
        by_bounty=by_bounty,
        reshove_total=re_total.row("all", None),
        reshove_by_depth=[re_depth[k].row(k, None) for k in DEPTH_KEYS],
        unstored=unstored)


def empty_shoves(session: str) -> ShovesResponse:
    """No target (no hero yet, an alias without players here): every row empty."""
    def blank(key: str, steps=None) -> ShoveRow:
        return ShoveRow(key=key, you=None, field=None, vs_me=None, steps=steps)
    return ShovesResponse(
        session_type=session, hands=0, total=blank("all"),
        by_cover=[blank(k, _cover_steps(k)) for k in COVER_KEYS],
        by_depth=[blank(k, [_depth_step(k), dict(FACED_STEP)]) for k in DEPTH_KEYS],
        by_bounty=[], reshove_total=blank("all"),
        reshove_by_depth=[blank(k) for k in DEPTH_KEYS], unstored=0)


# ── cache (§17.2) ───────────────────────────────────────────────────────────────────────────

# Finished responses per (workspace, target, session, filter SQL + params, hero ids, markers
# hash, marker counter): small, so a count bound is enough; cleared on every data change, not
# stored when the data moved meanwhile.
_CACHE_SIZE = 32
_cache: OrderedDict[tuple, ShovesResponse] = OrderedDict()
_lock = threading.Lock()


@data_generation.on_bump
def clear_cache() -> None:
    with _lock:
        _cache.clear()


def cached_shoves(db, target: Target, workspace_id: int, fsql: str,
                  fparams: list) -> ShovesResponse:
    key = (workspace_id, target.ids, target.session, fsql, param_key(fparams),
           *cache_extras(db, workspace_id))
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out = compute_shoves(db, target, workspace_id, fsql, fparams)
    with _lock:
        if data_generation.current() == gen:     # no data change while computing
            _cache[key] = out
            _cache.move_to_end(key)
            while len(_cache) > _CACHE_SIZE:
                _cache.popitem(last=False)
    return out


__all__ = ["OPEN_SHOVE", "FACED_STEP", "COVER_KEYS", "DEPTH_KEYS", "BOUNTY_KEYS",
           "RESHOVE_SPOTS", "ShoveRow", "ShovesResponse", "depth_sql", "pos_code_sql",
           "compute_shoves", "empty_shoves", "cached_shoves", "clear_cache"]
