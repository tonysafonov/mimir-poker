"""Focus data: the player's hands as an additive tree of spots (contract:
frontend/src/lib/focus/types.ts).

    POST /api/reports/spot-tree   SpotTreeQuery -> SpotTreeResponse   (app/api/spot_tree.py)

Mimir Poker's own analytics: nothing here is a Hand2Note number or claims parity with one. The
money of a node is the Reports' (`chain.WON_BB`, `chain.EV_BB`), the frequencies read the stored
first decision and row bits; the tree, the intervals, the field and the norm are ours.

What it answers:

- **Is it real?** bb/100, EV bb/100 and their intervals over the chain's hands.
- **Where does it come from?** Every hand of the chain sits in exactly one node of each level, so
  siblings add up to their parent: share sums to 1 and share x EV bb/100 sums to the total. Two
  views: `start`, how the hand started (the Faced Next hand-start row, then the dims), and `pot`,
  how the preflop ended (pot type, role, place, position pair). A hand in no row is in a visible
  "other" node: it is never dropped, or the rows would stop adding up to the win rate.
- **What does the rest of the field do there?** `actions` puts the player's frequencies next to
  the same frequencies of every other player in the same spot. A frequency converges far sooner
  than a win rate, so a small database still gets evidence. The field is counted over rows, not
  players: it needs no stable names, so it also works on a room whose names last one session.
- **Against a norm?** Optional (`norm`), gated, always labelled. Cash only: the classification
  reads cash hands, so a tournament target has no regulars norm; a blind level there is no game
  either, so it has no pool norm (`norm_source: 'none'`). See `Sources` below.

Everything is SQL over `hand_players` / `hands`: `h2n_start` and `h2n_pot` (app/h2n/spot_facts.py)
are stored for every seat, so one GROUP BY reads the player and the field alike. No hand is
decoded and no heavy slot is taken. Rows without the stored columns (older than STAT_VERSION 31,
so during the rebuild) land in "other" and are counted in `unstored_hands`. A step on those columns
matches no such row, so a chain left with no hands still reports the rows it could not read. The
same holds for an `sline` step (`hand_players.line_<street>`, STAT_VERSION 33).

`hp_row_facts` is never read here: it holds the players with known cards, so an opponent's rows
there are his showdowns only. For the same reason a chain with a step on cards (`known`, `cells`,
`hv`) has no field and no norm.

Field and norm rows (`_Others`):

- every player but the target and the workspace's hero accounts;
- the target's session type, H2N-valid rows;
- the same game (`cohort`): room, main blind, fast fold or not, table size. Rake and the player
  pool differ per room and stake. A tournament's cohort has no main blind: levels change;
- the chain's steps, except the time steps (date, hour, day of week, month, year, session), which
  are left out for sample size and listed in `ignored_steps`.

Standardised (`_baseline`): a node's field or norm is the average over the cohorts weighted by
the target's own hands in that node, so a player who moved up is not compared with the stakes he
left. Cohorts without rows drop out and the rest is renormalised: `coverage` says how much of the
target's node they cover.

Sources of a node's norm, in order, each gated by `min_node_hands` and `NORM_MIN_COVERAGE`:

1. `regs`: rows of the players whose class is Reg (app/player_markers.py `class_sql`: set by
   hand, else the class rule, else the reg rule's verdict) with at least `min_player_hands`
   hands in that cohort, read through a semi-join on that list. A LEFT JOIN of the classification
   onto every row costs far more on a big database. A cohort needs `NORM_MIN_PLAYERS` such
   players; one with fewer stays out, and `coverage` falls with it.
2. `regs_parent`: the same rows at the parent node, for a thin node. Never across a position (a
   `pos` or `pair` level): what a seat wins differs too much between positions to stand in for
   each other.
3. `pool`: every other player at the node: "average player, after rake", not a target to reach.
4. none: `norm` is null.

`gain_bb100` (what closing the gap would be worth, in bb/100 of all hands) is set only for a
`regs` norm with at least `GAIN_MIN_NORM_HANDS` hands; a fallback never gives one. Ranking
works without it: `contribution_bb100` is the node's own share x EV bb/100 with its interval.

Limits of the norm, stated so nobody reads more into it: regulars are seen only at the target's
tables and their results include what they win from him; the reg rule's verdict is computed over
all stakes and is deferred during auto-import, so it lags; on a room with session names most "regs" are short
samples that ran tight, which is why the per-cohort hands rule exists.

Rows that overlap (`overlaps`): a stat's opportunities (a c-bet, a fold to a 3-bet) cut across
the nodes, so they are listed apart and never added to the tree.

Own past: send the same query with the earlier period's chain, `field: false`, no `norm`, and
join on `SpotNode.id`: ids depend only on the view, the dims and the keys.

Line levels (`under`; spec docs/specs/MODERN-UI.md "Spots" › "Lines"). Not checked against
Hand2Note: our own. A request with `under` (the keys of a leaf of the view and dims, plus the
line keys of the streets already open) answers only the next street under that node: the `start`
view's preflop, the `pot` view's flop, turn and river, one per request. The base tree (a request
without `under`) is unchanged.

- One GROUP BY over the stored canonical line `hand_players.line_<street>` (app/h2n/lines.py),
  per cohort, under the leaf (`node_pred`, the tree's own key expressions) and the open streets'
  exact `sline` steps; the field's rows in a second GROUP BY that counts only. The display keys
  are made in Python (`lines.display_line`) over the few hundred raw keys, and the cells summed.
- Nodes: the first-decision groups (`<street>_first`: the opponents' leading group, postflop
  only, and the player's first action; `m` in front on a street begun by 3+ players; `A` /
  `none` without a decision) under the `under` node, each group's lines (`<street>_line`) under
  it. Hands without a stored line (NULL, before STAT_VERSION 33; counted in `unstored_hands`)
  or not in the hand on that street ('', an anomaly under a leaf) are one Other group without
  steps. Groups sum to their parent and lines to their group.
- Rates (`rate`, a line's `first`): the node's hands over its prefix's. A group and a line that
  ends with the player's action: over the keys that share everything before that action and go
  on with an action of his; a line that ends with the others' answer: over the keys that start
  with everything through his last action. The prefix sums run over every key under the node,
  so the field's count lines the player never took. The field's rate is standardised per cohort
  (`baseline_frequency`). Rates are computed before the merge.
- Thin lines (`LineRules`): per group, the lines under `min_hands` hands and those past the top
  `max_rows` by hands merge into one `more` line whose `sline` step lists their keys. Two
  exceptions, so "Other lines" never says less than the rows it replaces: one line alone stays
  itself, and when every line of the top `max_rows` is thin none of them merges (the group
  already is their sum; only the lines past the cap do). `keep` (the comparison) merges every
  line not in it. Not checked against Hand2Note: chosen.
- No norm, no gain, no `actions`, no overlaps at the line levels; the response's own money is
  null (the base tree's request carries it), `total_hands` stays the chain's, so share and
  contribution are of all hands. No hand is decoded and no heavy slot is taken.
"""

from __future__ import annotations

import itertools
import math
from collections import Counter
from dataclasses import dataclass, field as dc_field
from typing import Annotated, Iterable, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.duck import register
from app.h2n import lines as street_lines
from app.h2n.rows import ROWS, sql_case, sql_opp
from app.h2n.sequence import CALL, CHECK, FOLD, RAISE
from app.h2n.spot_facts import (
    HEADS_UP_SQL, MULTIWAY_SQL, OPP_SQL, PLACE_CODE, PLACE_SQL, POS_CODE, POT_CODE, POT_SQL,
    RAISER_SQL, ROLE_CODE, ROLE_SQL, START_FACED_CODE, START_FACED_SQL,
)
from app.h2n.vs_user import VS_BIT
from app.heroes import hero_account_ids
from app.reports import spots
from app.reports.chain import (
    EV_BB, FAST_FOLD, LIMIT_BB_SQL, PLAIN_KINDS, POS_NAMES, STACK_BB_SQL, WON_BB, ReportQuery,
    Resolution, StreetLineStep,
    base_where, class_ids_sql, class_rules, plain_sql, spot_steps,
)
from app.room_names import room_name
from app.session_scope import SESSION_CASH, SESSION_TOURNAMENT, hp_scope

# ── thresholds: product choices, each in one place ───────────────────────

# Not checked against Hand2Note: chosen: the z of a two-sided 95% interval on every number.
CI_Z = 1.96
# Not checked against Hand2Note: chosen: the depths a tournament review cuts at. Half-open
# [lo, hi) like the `stack` step. Finer at the short end than the Stack Sizes report's fixed rows
# (split.STACK_RANGES), which start at 0-40; both read the same stack in bb. Tournament Focus'
# depth rows are these cuts too (`tournament_focus.DEPTH_BUCKETS_BB`).
STACK_CUTS: tuple[float, ...] = (20.0, 40.0, 60.0, 100.0)
# Not checked against Hand2Note: chosen: below 200 hands in a game a player is a short sample,
# and on a room with session names a tight run passes the reg rule. A request can lower it.
NORM_MIN_PLAYER_HANDS = 200
# Not checked against Hand2Note: chosen: fewer players than this are a few people's results, not
# a norm for regulars. Counted per game: a game below it stays out of the norm, so regulars of a
# side game can't stand behind one player's results at the main one.
NORM_MIN_PLAYERS = 10
# Not checked against Hand2Note: chosen: about the sample a single spot needs before its number
# says anything. A win rate on 500 hands is still wide: the interval says how wide.
NORM_MIN_NODE_HANDS = 500
# Not checked against Hand2Note: chosen: a norm must cover at least half of the target's hands of
# the node, or it describes games he mostly did not play.
NORM_MIN_COVERAGE = 0.5
# Not checked against Hand2Note: chosen: at 8 bb per hand of spread, 5,000 hands still leave the
# norm about 11 bb/100 wide on either side, the widest a gain is worth showing.
GAIN_MIN_NORM_HANDS = 5000
# Not checked against Hand2Note: chosen: a line under 20 hands says little on its own, and more
# than 12 lines under one decision stop being read; the rest merge into "Other lines".
LINE_MIN_HANDS = 20
LINE_MAX_ROWS = 12

# ── the spots ────────────────────────────────────────────────────────────

SpotView = Literal["start", "pot"]
Dim = Literal["pos", "raiser", "stack", "vs", "role", "place", "pair"]

VIEW_DIMS: dict[str, frozenset[str]] = {
    "start": frozenset(("pos", "raiser", "stack", "vs")),
    "pot": frozenset(("role", "place", "pair", "stack", "vs")),
}
# Not checked against Hand2Note: chosen: a tournament review reads stack depth first.
DEFAULT_DIMS: dict[tuple[str, str], tuple[str, ...]] = {
    ("start", SESSION_CASH): ("pos", "raiser"),
    ("start", SESSION_TOURNAMENT): ("stack", "pos", "raiser"),
    ("pot", SESSION_CASH): ("role", "place", "pair"),
    ("pot", SESSION_TOURNAMENT): ("stack", "role", "place", "pair"),
}
OTHER = "other"
MORE = "more"

# Line levels (module docstring): a group and a line per street, under a leaf of the view's dims.
# Not checked against Hand2Note: our own.
LineDim = Literal["preflop_first", "preflop_line", "flop_first", "flop_line",
                  "turn_first", "turn_line", "river_first", "river_line"]
VIEW_STREETS: dict[str, tuple[str, ...]] = {"start": ("preflop",),
                                            "pot": ("flop", "turn", "river")}
_NO_DECISION = frozenset(("A", "none"))

# Display groups of the hand-start rows: each row stays its own node (a `faced` step says exactly
# one row), the group lets a screen sum them.
SPOT_GROUP: dict[str, str] = {
    "unopened": "unopened", "posted_blind": "unopened",
    "open_raise": "one_raiser", "open_raise_allin": "one_raiser",
    "one_limp": "limped", "two_plus_limps": "limped", "open_complete": "limped",
    "open_raise_3bet": "several", "raise_and_call": "several", "raise_and_calls": "several",
    "limp_and_raise": "several",
}
# Rows with a raise in front of the player's first action
_RAISER_SPOTS = frozenset(("open_raise", "open_raise_allin", "open_raise_3bet", "raise_and_call",
                           "raise_and_calls", "limp_and_raise"))
_RAISED_POTS = frozenset(("single_raised", "three_bet", "four_bet_plus"))

POT_LABELS: dict[str, str] = {
    "no_flop": "No flop", "limped": "Limped pot", "single_raised": "Single-raised pot",
    "three_bet": "3-bet pot", "four_bet_plus": "4-bet+ pot",
}
ROLE_LABELS = {"raiser": "As raiser", "caller": "As caller"}
PLACE_LABELS = {"ip": "In position", "oop": "Out of position", "middle": "Between players"}
VS_LABELS = {"fish": "With a fish at the table", "regs": "Regulars only"}
_SHORT_POS = {"SBHU": "SB", "BBHU": "BB"}


def _stack_keys() -> list[tuple[str, float, float | None]]:
    """(key, lo, hi) of the stack buckets."""
    edges = [0.0, *STACK_CUTS, None]
    return [(f"{lo:g}+" if hi is None else f"{lo:g}-{hi:g}", lo, hi)
            for lo, hi in zip(edges, edges[1:])]


STACK_BUCKETS = _stack_keys()


def _case(code_sql: str, names: dict[str, int]) -> str:
    arms = " ".join(f"WHEN {code} THEN '{name}'" for name, code in names.items())
    return f"(CASE {code_sql} {arms} END)"


_HU = f"COALESCE({HEADS_UP_SQL}, FALSE)"
_OWN_POS = (f"(CASE WHEN {_HU} AND hp.h2n_pos IN ('SB', 'BB') THEN hp.h2n_pos || 'HU' "
            "ELSE hp.h2n_pos END)")


def _seat_sql(field_sql: str) -> str:
    """SQL: the stored position `field_sql` under the `pos` step's names (SBHU / BBHU heads-up);
    NULL when none is stored."""
    return (f"(CASE WHEN {field_sql} IN ({POS_CODE['SB']}, {POS_CODE['BB']}) AND {_HU} "
            f"THEN {_case(field_sql, POS_CODE)} || 'HU' ELSE {_case(field_sql, POS_CODE)} END)")


def _stack_sql() -> str:
    arms = " ".join(f"WHEN {STACK_BB_SQL} < {hi} THEN '{key}'" for key, _lo, hi in STACK_BUCKETS
                    if hi is not None)
    return f"(CASE WHEN {STACK_BB_SQL} IS NULL THEN NULL {arms} ELSE '{STACK_BUCKETS[-1][0]}' END)"


_VS_SQL = ("(CASE WHEN mix.fish_n - CAST(hp.player_id IN (SELECT player_id FROM mix_fish) AS INT) "
           "> 0 THEN 'fish' WHEN mix.reg_n - CAST(hp.player_id IN (SELECT player_id FROM mix_regs) "
           "AS INT) = mix.seats - 1 THEN 'regs' END)")

# SQL of each level's key (VARCHAR; NULL = the level's "other")
KEY_SQL: dict[str, str] = {
    "spot": f"COALESCE({_case(START_FACED_SQL, START_FACED_CODE)}, '{OTHER}')",
    "pot": f"COALESCE({_case(POT_SQL, POT_CODE)}, '{OTHER}')",
    "pos": _OWN_POS,
    "raiser": _seat_sql(RAISER_SQL),
    "stack": _stack_sql(),
    "vs": _VS_SQL,
    "role": _case(ROLE_SQL, ROLE_CODE),
    "place": _case(PLACE_SQL, PLACE_CODE),
    "pair": (f"(CASE WHEN {MULTIWAY_SQL} THEN 'multiway' "
             f"ELSE {_OWN_POS} || '_vs_' || {_seat_sql(OPP_SQL)} END)"),
    # the stored canonical line of a street (app/h2n/lines.py): NULL not computed, '' not in it
    **{f"{s}_raw": f"hp.line_{s}" for s in street_lines.STREETS},
}

COHORT_CASH = ("h.site_id", f"COALESCE(CAST({LIMIT_BB_SQL} AS DOUBLE), 0.0)",
               f"COALESCE(h.game_mode = '{FAST_FOLD}', FALSE)", "COALESCE(h.table_size, 0)")
COHORT_TOURNAMENT = (COHORT_CASH[0], *COHORT_CASH[2:])

ROWS_FROM = """
    FROM hand_players hp
    JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
"""

# Time steps the field and the norm leave out; steps on cards they can't read (module docstring)
_TIME_KINDS = frozenset(("date", "hour", "dow", "month", "year", "session"))
_CARD_KINDS = frozenset(("known", "cells", "hv"))
# Plain steps on stored columns: `h2n_start` / `h2n_pot`, and `line_<street>` (`sline`)
_STORED_KINDS = frozenset(("raiser", "covering", "pot", "sline"))


# ── lines: what a node's frequencies count ───────────────────────────────


@dataclass(frozen=True)
class Line:
    """One frequency of a spot: `hit` of `opp` (SQL 0/1 per row), `row` the General row it reads
    (None: the stored first preflop decision). `sized`: a line the size table of
    `app.reports.spot_lines` splits: `bet` the player's own bet or raise, `answer` his fold to
    one."""

    key: str
    label: str
    street: str
    opp: str
    hit: str
    row: str | None = None
    typ: int | None = None
    sized: str | None = None


_FIRST = "COALESCE(hp.h2n_first, 0)"
_EFF = f"(({_FIRST} >> 2) & 7)"
_POSSIBLE = f"(({_FIRST} >> 5) & 31)"


def _flag(cond: str) -> str:
    return f"(CASE WHEN {cond} THEN 1 ELSE 0 END)"


def _first_line(key: str, label: str, typ: int) -> Line:
    """The player's first preflop decision of type `typ`. A sample is a decision where the type
    was possible; a fold counts where he had something to call (he can fold a free check, then
    it is one of his folds and its own sample)."""
    took = f"{_FIRST} > 0 AND {_EFF} = {typ}"
    can = (f"(({_POSSIBLE} >> {CHECK}) & 1) = 0 OR {_EFF} = {FOLD}" if typ == FOLD
           else f"(({_POSSIBLE} >> {typ}) & 1) = 1")
    return Line(key, label, "preflop", _flag(f"{_FIRST} > 0 AND ({can})"), _flag(took), typ=typ,
                sized="bet" if typ == RAISE else None)


def _row_line(key: str, row: str, sized: str | None = None, label: str | None = None) -> Line:
    return Line(key, label or spots.ROW_SPOTS[row][0], ROWS[row].street, sql_opp(row),
                sql_case(row), row=row, sized=sized)


START_LINES: tuple[Line, ...] = (
    _first_line("fold", "Fold", FOLD),
    _first_line("check", "Check", CHECK),
    _first_line("call", "Call", CALL),
    _first_line("raise", "Raise", RAISE),
)
POT_LINES: tuple[Line, ...] = (
    _row_line("cbet", "RC01", "bet"),
    _row_line("check_cbet", "RM01"),
    _row_line("barrel2", "RC02", "bet"),
    _row_line("barrel3", "RC03", "bet"),
    _row_line("fold_cbet", "C04", "answer"),
    _row_line("call_cbet", "RC07"),
    _row_line("raise_cbet", "RC08"),
    _row_line("donk", "C12", "bet"),
    _row_line("flop_aggression", "E_FLOP_BR", label="Bet or Raise Flop"),
)
VIEW_LINES: dict[str, tuple[Line, ...]] = {"start": START_LINES, "pot": POT_LINES}


@dataclass(frozen=True)
class Overlap:
    """A stat listed beside the tree. `pos`: its seat, when the row is read for one (the General
    screen reads Fold to Steal per blind)."""

    row: str
    label: str
    pos: str | None = None


# General rows, so each has its stored against-the-player bits (`h2n_vs_*`)
OVERLAPS: tuple[Overlap, ...] = (
    Overlap("V01", "VPIP"),
    Overlap("V02", "PFR"),
    Overlap("P01", "Raise 1st In"),
    Overlap("P07", "3-Bet"),
    Overlap("P03", "Fold to 3-Bet"),
    Overlap("P26F", "BB Fold to Steal", "BB"),
    Overlap("C01", "Continuation Bet Flop"),
    Overlap("C02", "2nd Barrel Turn"),
    Overlap("C03", "3rd Barrel River"),
    Overlap("C04", "Fold to Continuation Bet Flop"),
    Overlap("C05", "Fold to 2nd Barrel Turn"),
    Overlap("C06", "Fold to 3rd Barrel River"),
    Overlap("C08", "Raise Continuation Bet Flop"),
)


# ── request ──────────────────────────────────────────────────────────────


class NormOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_player_hands: int = Field(NORM_MIN_PLAYER_HANDS, ge=1)
    min_node_hands: int = Field(NORM_MIN_NODE_HANDS, ge=1)


class LineRules(BaseModel):
    """How thin lines merge into "Other lines" (`more`), per first-decision group (module
    docstring). `keep`: the comparison's request, merging exactly like the shown street: every
    line not in it merges, whatever its hands."""

    model_config = ConfigDict(extra="forbid")
    min_hands: int = Field(LINE_MIN_HANDS, ge=0)
    max_rows: int = Field(LINE_MAX_ROWS, ge=1)
    keep: Optional[list[Annotated[str, StringConstraints(max_length=64)]]] = Field(
        None, max_length=2000)


class SpotTreeQuery(ReportQuery):
    """`chain`: plain steps only. A spot step moves the page's hit point, which a tree of whole
    hands has no use for: 422. `under`: the keys of a leaf of (view, dims) plus the line keys
    of the streets already open: the response is the next street's groups and lines under it
    (`under_plan` says what is refused). `lines`: read only with `under`."""

    view: SpotView = "start"
    dims: Optional[list[Dim]] = None         # None = `DEFAULT_DIMS` of the view and session type
    norm: Optional[NormOptions] = None       # None = no norm is read
    field: bool = True                       # the field's frequencies, `overlaps` baselines
    under: Optional[dict[str, Annotated[str, StringConstraints(max_length=64)]]] = None
    lines: Optional[LineRules] = None

    @model_validator(mode="after")
    def _check(self):
        if spot_steps(self.chain):
            raise ValueError("the spot tree takes plain steps only")
        bad = [d for d in self.dims or () if d not in VIEW_DIMS[self.view]]
        if bad:
            raise ValueError(f"dims {bad} do not belong to the {self.view} view")
        if self.dims is not None and len(set(self.dims)) != len(self.dims):
            raise ValueError("a dim can be used once")
        if self.under is not None:
            under_plan(self)
        return self


def resolved_dims(view: str, session: str, dims: Iterable[str] | None) -> tuple[str, ...]:
    """The dims a tree is built on. `vs` reads the classification, which is cash only."""
    out = DEFAULT_DIMS[view, session] if dims is None else tuple(dims)
    return tuple(d for d in out if d != "vs" or session == SESSION_CASH)


def tree_kind(q: SpotTreeQuery, hero_ids: Iterable[int], classes: tuple = ()) -> tuple:
    """What a request asks of the resolution, for the response cache. The hero accounts decide
    which rows are field rows, and a hero edit changes no data. `classes`: chain.classes_key, as
    the regulars' norm and the `vs` dim read players' classes (a class edit changes no data)."""
    norm = (q.norm.min_player_hands, q.norm.min_node_hands) if q.norm else None
    kind = ("spot_tree", q.view, tuple(q.dims) if q.dims is not None else None, norm, q.field,
            tuple(hero_ids), tuple(classes))
    if q.under is None:
        return kind
    rules = q.lines or LineRules()
    keep = tuple(sorted(set(rules.keep))) if rules.keep is not None else None
    return (*kind, "under", tuple(sorted(q.under.items())),
            (rules.min_hands, rules.max_rows, keep))


# ── line levels: what `under` names ──────────────────────────────────────


def line_group(street: str, key: str) -> str:
    """The first-decision group of a display line key: the opponents' leading group (postflop)
    and the player's first action, `m` kept; `A` / `none` are their own group."""
    if key in _NO_DECISION:
        return key
    i = 1 if key.startswith("m") else 0
    while i < len(key) and not key[i].isupper():
        i += 1
    return key[:i + 1]


def _line_ends(key: str) -> bool:
    """Nothing opens under the line: the player's fold `F`, everyone else's fold `f` heads-up,
    no decision, merged lines or an Other. A multiway `m…f` opens the next street: a player
    already all in may still be in the hand (the next street then shows `A`, or no hands when
    everyone really folded). Not checked against Hand2Note: our own."""
    if key in (*_NO_DECISION, MORE, OTHER) or key.endswith("F"):
        return True
    return key.endswith("f") and not key.startswith("m")


# A seat's key under `pos` / `raiser` / either half of `pair`: a stored position, the blinds
# heads-up as SBHU / BBHU (`_OWN_POS`, `_seat_sql`)
_SEAT_KEYS = frozenset((*POS_CODE, "SBHU", "BBHU"))
_LEVEL_KEYS: dict[str, Iterable[str]] = {
    "spot": START_FACED_CODE, "pot": POT_CODE, "role": ROLE_CODE, "place": PLACE_CODE,
    "vs": VS_LABELS, "stack": [b[0] for b in STACK_BUCKETS], "pos": _SEAT_KEYS,
    "raiser": _SEAT_KEYS,
}


@dataclass(frozen=True)
class UnderPlan:
    """What an `under` asks: the leaf's path, the open streets' (street, group, line) and the
    street to read."""

    path: tuple[tuple[str, str], ...]
    open: tuple[tuple[str, str, str], ...]
    street: str


def under_plan(q: SpotTreeQuery) -> UnderPlan:
    """The plan of `q.under`; ValueError (422) when it names a dim outside the view or the dims,
    is not a leaf, holds 'other' / 'more' / `pot: no_flop`, a line that ends there or a bad
    key, or goes past the view's last street (the `start` view stops at preflop)."""
    under = dict(q.under or {})
    top = "spot" if q.view == "start" else "pot"
    dims = resolved_dims(q.view, q.session_type, q.dims)
    streets = VIEW_STREETS[q.view]
    line_dims = {f"{s}_{part}" for s in streets for part in ("first", "line")}
    levels = {d: v for d, v in under.items() if d not in line_dims}
    if OTHER in under.values() or MORE in under.values():
        raise ValueError("under: no level opens under 'other' or 'more'")
    outside = sorted(d for d in levels if d != top and d not in dims)
    if outside:
        raise ValueError(f"under: {outside} are no levels of this {q.view} tree")
    if top not in levels:
        raise ValueError(f"under: needs its {top!r} key")
    for d, v in levels.items():
        known = _LEVEL_KEYS.get(d)
        if known is not None and v not in known:
            raise ValueError(f"under: unknown {d} {v!r}")
        if d == "pair" and v != "multiway" and (
                v.count("_vs_") != 1 or not set(v.split("_vs_")) <= _SEAT_KEYS):
            raise ValueError(f"under: unknown pair {v!r}")
    if q.view == "pot" and levels[top] == "no_flop":
        raise ValueError("under: no line opens under No flop")
    path = node_path(top, dims, {top: levels[top], **{d: levels.get(d) for d in dims}})
    if {d for d, _k in path} != set(levels):
        raise ValueError("under: not a leaf of the levels")
    opened: list[tuple[str, str, str]] = []
    for s in streets:
        line, first = under.get(f"{s}_line"), under.get(f"{s}_first")
        if line is None:
            if first is not None:
                raise ValueError(f"under: {s}_first without its {s}_line")
            break
        if len(opened) and _line_ends(opened[-1][2]):
            raise ValueError(f"under: nothing opens under the {opened[-1][0]} line")
        if (line in _NO_DECISION or line.endswith("*")
                or not street_lines.valid_key(s, line)):
            raise ValueError(f"under: {line!r} is no {s} line")
        group = line_group(s, line)
        if first is not None and first != group:
            raise ValueError(f"under: {s}_line {line!r} is not under {s}_first {first!r}")
        opened.append((s, group, line))
    extra = sorted(set(under) - set(levels)
                   - {f"{s}_{part}" for s, _g, _l in opened for part in ("first", "line")})
    if extra:
        raise ValueError(f"under: {extra} skip a street")
    if opened and _line_ends(opened[-1][2]):
        raise ValueError(f"under: nothing opens under the {opened[-1][0]} line")
    if len(opened) == len(streets):
        raise ValueError("under: no street after the "
                         f"{streets[-1]} in the {q.view} view")
    return UnderPlan(tuple(path), tuple(opened), streets[len(opened)])


# ── numbers ──────────────────────────────────────────────────────────────


def se100(total: float, squares: float, n: float) -> float | None:
    """Standard error of a mean per hand, in bb/100, from a sum and a sum of squares (sample
    variance); None under two hands."""
    if n < 2:
        return None
    var = max(squares / n - (total / n) ** 2, 0.0) * n / (n - 1)
    return 100.0 * math.sqrt(var / n)


def interval(mean: float | None, se: float | None) -> list[float] | None:
    if mean is None or se is None:
        return None
    return [_r(mean - CI_Z * se), _r(mean + CI_Z * se)]


def wilson(p: float, n: float) -> list[float] | None:
    """Wilson interval of a proportion in percent. Holds up at 0% and 100% and on small samples,
    where a normal interval collapses. `n` may be an effective sample."""
    if n <= 0:
        return None
    z2 = CI_Z * CI_Z
    mid = (p + z2 / (2 * n)) / (1 + z2 / n)
    half = CI_Z * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / (1 + z2 / n)
    return [_r(max(mid - half, 0.0) * 100.0), _r(min(mid + half, 1.0) * 100.0)]


def frequency(hits: int, opps: int) -> dict:
    return {"hits": int(hits), "opps": int(opps), "pct": _r(hits * 100.0 / opps) if opps else None,
            "ci": wilson(hits / opps, opps) if opps else None}


def _r(x: float | None, nd: int = 4) -> float | None:
    return None if x is None else round(x, nd)


# Cell layout: hands, won bb, EV bb, won bb squared, EV bb squared, then hit, opp per line
_N, _WON, _EV, _WON2, _EV2, _LINES = 0, 1, 2, 3, 4, 5


def baseline_frequency(mine: dict, others: dict, hit: int, opp: int) -> dict | None:
    """A frequency of the `others` rows standardised on the target's own samples per cohort
    (module docstring); the interval from the effective sample of that weighted mean."""
    total = sum(c[opp] for c in mine.values())
    if not total:
        return None
    p = covered = inv = hits = opps = 0.0
    for cohort, c in mine.items():
        w = c[opp] / total
        o = others.get(cohort)
        if not w or o is None or not o[opp]:
            continue
        p += w * o[hit] / o[opp]
        covered += w
        inv += w * w / o[opp]
        hits += o[hit]
        opps += o[opp]
    if not covered:
        return None
    p /= covered
    return {"hits": int(hits), "opps": int(opps), "pct": _r(p * 100.0),
            "ci": wilson(p, covered * covered / inv), "coverage": _r(covered)}


def _baseline(mine: dict, others: dict) -> dict | None:
    """EV bb/100 of the `others` rows, standardised on the target's hands per cohort. The spread
    is pooled over the cohorts: a small cohort's own would be noise."""
    total = sum(c[_N] for c in mine.values())
    if not total:
        return None
    mean = covered = hands = ss = dof = 0.0
    parts = []
    for cohort, c in mine.items():
        o = others.get(cohort)
        w = c[_N] / total
        if not w or o is None or not o[_N]:
            continue
        n = o[_N]
        mean += w * o[_EV] / n
        covered += w
        hands += n
        ss += max(o[_EV2] - o[_EV] ** 2 / n, 0.0)
        dof += n - 1
        parts.append((w, n))
    if not covered:
        return None
    var = ss / dof if dof else 0.0
    se = 100.0 * math.sqrt(sum((w / covered) ** 2 * var / n for w, n in parts)) if dof else None
    return {"ev_bb100": mean / covered * 100.0, "se": se, "hands": int(hands), "coverage": covered}


# ── rows ─────────────────────────────────────────────────────────────────


@dataclass
class Source:
    """Where rows come from: an optional WITH, the FROM and its parameters."""

    with_sql: str = ""
    from_sql: str = ROWS_FROM
    params: list = dc_field(default_factory=list)


def row_source(workspace_id: int, session: str, dims: Iterable[str], rules=None) -> Source:
    """The FROM of a tree's rows, with the per-hand table mix when the `vs` dim asks for it. Mix
    counts the Fish and Reg players seated in each hand (their class, chain.class_ids_sql;
    `rules` None: the current class rules): two semi-joins on the id lists and one pass, then
    each row takes itself out, the same rule as the `vs` step."""
    if "vs" not in dims:
        return Source()
    ws = int(workspace_id)
    rules = rules if rules is not None else class_rules()
    fish, regs = class_ids_sql(rules, ws, "fish"), class_ids_sql(rules, ws, "reg")
    mix = ("SELECT vo.hand_id, COUNT(*) AS seats, "
           "COUNT(*) FILTER (WHERE vo.player_id IN (SELECT player_id FROM mix_fish)) AS fish_n, "
           "COUNT(*) FILTER (WHERE vo.player_id IN (SELECT player_id FROM mix_regs)) AS reg_n "
           f"FROM hand_players vo WHERE vo.workspace_id = {ws} AND {hp_scope(session, 'vo')} "
           "GROUP BY vo.hand_id")
    return Source(f"WITH mix_fish AS ({fish}), mix_regs AS ({regs}), mix AS ({mix}) ",
                  ROWS_FROM + " JOIN mix ON mix.hand_id = hp.hand_id")


def node_pred(node: dict[str, str]) -> tuple[str, list]:
    """SQL (leading " AND ") and params: the row is in the node. The tree's own key expressions, so
    a node here is the rows it counted there."""
    parts = "".join(f" AND {KEY_SQL[d]} = ?" for d in node)
    return parts, list(node.values())


def _groups(db, src: Source, keys: list[str], cohort: tuple[str, ...], lines: tuple[Line, ...],
            where: str, params: list) -> list[tuple[dict, tuple, list]]:
    """Sums of the rows of `where` per level keys and cohort: (keys, cohort, cell)."""
    won, ev = f"({WON_BB})", f"({EV_BB})"
    cols = [f"{KEY_SQL[k]} AS k_{k}" for k in keys]
    cols += [f"{c} AS c_{i}" for i, c in enumerate(cohort)]
    cols += ["COUNT(*)", f"SUM({won})", f"SUM({ev})", f"SUM({won} * {won})", f"SUM({ev} * {ev})"]
    for ln in lines:
        cols += [f"SUM({ln.hit})", f"SUM({ln.opp})"]
    rows = db.execute(
        f"{src.with_sql}SELECT {', '.join(cols)} {src.from_sql} WHERE {where} GROUP BY ALL",
        [*src.params, *params]).fetchall()
    nk, nc = len(keys), len(cohort)
    return [(dict(zip(keys, r[:nk])), tuple(r[nk:nk + nc]),
             [float(x or 0) for x in r[nk + nc:]]) for r in rows]


def _lit(v) -> str:
    return "TRUE" if v is True else "FALSE" if v is False else repr(v)


def cohort_sql(cols: tuple[str, ...], cohorts: Iterable[tuple]) -> str:
    """SQL: the row's cohort is one of `cohorts`. Literals: the values are ids, blinds and flags
    read from the database."""
    vals = ", ".join("(" + ", ".join(_lit(v) for v in c) + ")" for c in sorted(cohorts))
    return f"({', '.join(cols)}) IN (VALUES {vals})"


@dataclass
class Others:
    """The rows of the field and the norm (module docstring). `base`: the same game, whatever the
    chain says; `where`: narrowed by the chain's steps. `blocked`: steps on cards, no rows."""

    base: str
    base_params: list
    where: str
    params: list
    ignored: list[str]
    blocked: list[str]


def _rules_for(db, steps):
    """The class rules when a `vs` step is among `steps`, else None (none read)."""
    return class_rules(db) if any(s.k == "vs" for s in steps) else None


def others_scope(db, res: Resolution, cohort: tuple[str, ...], cohorts: Iterable[tuple]) -> Others:
    target = res.target
    skip = sorted({*target.ids, *hero_account_ids(db, res.workspace_id)})
    base = (f"hp.workspace_id = ? AND NOT (hp.player_id = ANY(?::INTEGER[])) "
            f"AND {target.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE) "
            f"AND {cohort_sql(cohort, cohorts)}")
    params = [res.workspace_id, skip]
    plain = [s for s in res.chain if s.k in PLAIN_KINDS]
    ignored = sorted({s.k for s in plain if s.k in _TIME_KINDS})
    blocked = sorted({s.k for s in plain if s.k in _CARD_KINDS})
    psql, pparams = plain_sql([s for s in plain if s.k not in _TIME_KINDS | _CARD_KINDS],
                              rules=_rules_for(db, plain))
    return Others(base, params, base + psql, [*params, *pparams], ignored, blocked)


def eligible_regs(db, res: Resolution, others: Others, cohort: tuple[str, ...], min_hands: int
                  ) -> list[tuple]:
    """(player, *cohort, hands) of the regulars (class Reg) with at least `min_hands` hands in
    that cohort."""
    cols = ", ".join(f"{c} AS c_{i}" for i, c in enumerate(cohort))
    regs = class_ids_sql(class_rules(db), res.workspace_id, "reg")
    return db.execute(
        f"SELECT hp.player_id, {cols}, COUNT(*) {ROWS_FROM} WHERE {others.base} "
        f"AND hp.player_id IN ({regs}) GROUP BY ALL HAVING COUNT(*) >= ?",
        [*others.base_params, min_hands]).fetchall()


# ── the tree ─────────────────────────────────────────────────────────────


def _applies(dim: str, top: str) -> bool:
    """Does the level `dim` exist under the top-level key? A level that does not exist there is
    skipped (an unopened hand has no raiser), so its children hang from the level above."""
    if dim == "raiser":
        return top in _RAISER_SPOTS
    if dim == "role":
        return top in _RAISED_POTS
    if dim in ("place", "pair"):
        return top != "no_flop"
    return True


def node_path(top_dim: str, dims: tuple[str, ...], keys: dict) -> list[tuple[str, str]]:
    """The (level, key) path of a row, top level first. "other" at the top level is one leaf: a
    hand in no row has nothing to split on, except `vs`: who sat at the table is known for every
    hand, so a tree's `vs` leaves together are the hands of the `vs` step."""
    top = keys[top_dim]
    path = [(top_dim, top)]
    if top == OTHER:
        return path + [("vs", keys["vs"] or OTHER)] if "vs" in dims else path
    path += [(d, keys[d] or OTHER) for d in dims if _applies(d, top)]
    return path


def _pos_label(pos: str) -> str:
    return POS_NAMES.get(pos, pos)


def _stack_step(key: str) -> dict:
    lo, hi = next((b[1], b[2]) for b in STACK_BUCKETS if b[0] == key)
    return {"k": "stack", "lo": lo, "hi": hi, "label": _stack_label(key)}


def _stack_label(key: str) -> str:
    return f"{key} bb"


def node_label(dim: str, key: str) -> str:
    if key == OTHER:
        return "Other"
    if dim == "spot":
        return spots.FACED_START[key][0]
    if dim == "pot":
        return POT_LABELS[key]
    if dim == "pos":
        return _pos_label(key)
    if dim == "raiser":
        return f"vs {_pos_label(key)}"
    if dim == "stack":
        return _stack_label(key)
    if dim == "vs":
        return VS_LABELS[key]
    if dim == "role":
        return ROLE_LABELS[key]
    if dim == "place":
        return PLACE_LABELS[key]
    if key == "multiway":
        return "Multiway"
    own, opp = key.split("_vs_")
    return f"{_SHORT_POS.get(own, own)} vs {_SHORT_POS.get(opp, opp)}"


def node_steps(path: list[tuple[str, str]]) -> list[dict] | None:
    """The steps that add this node to a chain, in a form `chain.Step` reads; None when no chain
    says exactly this node (an "other" anywhere on the path). All plain steps but a hand-start
    `faced`, which the Reports decode on that row's hands only."""
    if any(key == OTHER for _dim, key in path):
        return None
    out: list[dict] = []
    pot: dict | None = None
    for dim, key in path:
        label = node_label(dim, key)
        if dim == "spot":
            out.append({"k": "faced", "street": "preflop", "a": key, "label": label})
        elif dim == "pot":
            pot = {"k": "pot", "v": [key], "label": label}
            out.append(pot)
        elif dim in ("role", "place"):
            pot[dim] = key
            pot["label"] += f", {label.lower()}"
        elif dim == "pair":
            if key == "multiway":
                pot["players"] = "multiway"
                pot["label"] += f", {label}"
            else:
                # the pot step names the opponent only: the own seat is the `pos` step after
                # it, so a crumb cut at the pot step reads what it opens
                own, opp = key.split("_vs_")
                pot.update(players="heads_up", opp=[opp])
                pot["label"] += f", vs {_SHORT_POS.get(opp, opp)}"
                out.append({"k": "pos", "v": [own], "label": _pos_label(own)})
        elif dim == "stack":
            out.append(_stack_step(key))
        else:
            out.append({"k": dim, "v": key if dim == "vs" else [key], "label": label})
    return out


class _Node:
    __slots__ = ("id", "parent", "dim", "key", "path", "mine", "field", "regs")

    def __init__(self, nid: str, parent: str | None, path: list[tuple[str, str]]):
        self.id = nid
        self.parent = parent
        self.dim, self.key = path[-1]
        self.path = path
        self.mine: dict[tuple, list[float]] = {}
        self.field: dict[tuple, list[float]] = {}
        self.regs: dict[tuple, list[float]] = {}


def _add(cells: dict, cohort: tuple, cell: list[float]) -> None:
    have = cells.get(cohort)
    if have is None:
        cells[cohort] = list(cell)
    else:
        for i, x in enumerate(cell):
            have[i] += x


def _sum_cells(cells: dict) -> list[float] | None:
    out = None
    for c in cells.values():
        out = list(c) if out is None else [a + b for a, b in zip(out, c)]
    return out


class _Tree:
    def __init__(self, top: str, dims: tuple[str, ...]):
        self.top = top
        self.dims = dims
        self.nodes: dict[str, _Node] = {}
        self.children: dict[str | None, list[_Node]] = {}

    def add_mine(self, keys: dict, cohort: tuple, cell: list[float]) -> None:
        path = node_path(self.top, self.dims, keys)
        parent = None
        for i in range(1, len(path) + 1):
            nid = "/".join(k for _d, k in path[:i])
            node = self.nodes.get(nid)
            if node is None:
                node = self.nodes[nid] = _Node(nid, parent, path[:i])
                self.children.setdefault(parent, []).append(node)
            _add(node.mine, cohort, cell)
            parent = nid

    def add_other(self, side: str, keys: dict, cohort: tuple, cell: list[float]) -> None:
        """A field or norm row: only the nodes the target has."""
        path = node_path(self.top, self.dims, keys)
        for i in range(1, len(path) + 1):
            node = self.nodes.get("/".join(k for _d, k in path[:i]))
            if node is None:
                return
            _add(getattr(node, side), cohort, cell)

    def walk(self, parent: str | None = None):
        """Parents first; siblings by hands, "other" last."""
        kids = self.children.get(parent, ())
        for n in sorted(kids, key=lambda n: (n.key == OTHER, -sum(c[_N] for c in n.mine.values()),
                                             n.key)):
            yield n
            yield from self.walk(n.id)


def _money(cell: list[float]) -> dict:
    """bb/100, EV bb/100 and their spread of a summed cell."""
    n = cell[_N]
    bb = cell[_WON] / n * 100.0 if n else None
    ev = cell[_EV] / n * 100.0 if n else None
    bb_se = se100(cell[_WON], cell[_WON2], n)
    ev_se = se100(cell[_EV], cell[_EV2], n)
    return {"bb100": _r(bb), "bb100_se": _r(bb_se), "bb100_ci": interval(bb, bb_se),
            "ev_bb100": _r(ev), "ev_se": _r(ev_se), "ev_ci": interval(ev, ev_se)}


def _actions(lines: tuple[Line, ...], node: _Node, cell: list[float], field: bool) -> list[dict]:
    out = []
    for i, ln in enumerate(lines):
        hit, opp = _LINES + 2 * i, _LINES + 2 * i + 1
        if not cell[opp]:
            continue
        out.append({"key": ln.key, "label": ln.label, "street": ln.street,
                    **frequency(cell[hit], cell[opp]),
                    "field": baseline_frequency(node.mine, node.field, hit, opp) if field
                    else None})
    return out


@dataclass(frozen=True)
class _Gate:
    min_node_hands: int

    def passes(self, b: dict | None) -> bool:
        return (b is not None and b["hands"] >= self.min_node_hands
                and b["coverage"] >= NORM_MIN_COVERAGE)


def _pick_norm(tree: _Tree, node: _Node, gate: _Gate) -> tuple[dict, str] | None:
    """The node's norm and its source (module docstring)."""
    regs = _baseline(node.mine, node.regs)
    if gate.passes(regs):
        return regs, "regs"
    if node.parent is not None and node.dim not in ("pos", "pair"):
        up = _baseline(node.mine, tree.nodes[node.parent].regs)
        if gate.passes(up):
            return up, "regs_parent"
    pool = _baseline(node.mine, node.field)
    if gate.passes(pool):
        return pool, "pool"
    return None


def _root_norm(top_nodes: list[_Node], gate: _Gate) -> dict | None:
    """The norm of all the chain's hands: the same sources, without a parent to fall back on."""
    mine: dict = {}
    regs: dict = {}
    field: dict = {}
    for n in top_nodes:
        for side, cells in ((mine, n.mine), (regs, n.regs), (field, n.field)):
            for c, cell in cells.items():
                _add(side, c, cell)
    for rows, source in ((regs, "regs"), (field, "pool")):
        b = _baseline(mine, rows)
        if gate.passes(b):
            return _norm_out(b, source)
    return None


def _norm_out(b: dict, source: str) -> dict:
    return {"ev_bb100": _r(b["ev_bb100"]), "se": _r(b["se"]),
            "ci": interval(b["ev_bb100"], b["se"]), "hands": b["hands"],
            "coverage": _r(b["coverage"]), "source": source}


def _node_out(tree: _Tree, node: _Node, lines: tuple[Line, ...], total: float, field: bool,
              gate: _Gate | None, counts: dict[str, int]) -> dict:
    cell = _sum_cells(node.mine)
    money = _money(cell)
    share = cell[_N] / total
    ev = cell[_EV] / cell[_N] * 100.0
    ev_se = se100(cell[_EV], cell[_EV2], cell[_N])
    contribution = share * ev
    contribution_se = share * ev_se if ev_se is not None else None
    picked = _pick_norm(tree, node, gate) if gate is not None else None
    counts[picked[1] if picked else "none"] += 1
    gain = gain_se = None
    if picked and picked[1] == "regs" and picked[0]["hands"] >= GAIN_MIN_NORM_HANDS:
        gain = share * (picked[0]["ev_bb100"] - ev)
        if ev_se is not None and picked[0]["se"] is not None:
            gain_se = share * math.hypot(ev_se, picked[0]["se"])
    keys = {d: k for d, k in node.path}
    labels = [node_label(d, k) for d, k in node.path]
    return {
        "id": node.id, "parent": node.parent, "dim": node.dim, "key": node.key, "keys": keys,
        "group": SPOT_GROUP.get(keys.get("spot"), OTHER) if tree.top == "spot" else None,
        "label": labels[-1], "title": " · ".join(labels), "steps": node_steps(node.path),
        "hands": int(cell[_N]), "share": _r(share, 6), **money,
        "contribution_bb100": _r(contribution), "contribution_se": _r(contribution_se),
        "contribution_ci": interval(contribution, contribution_se),
        "actions": _actions(lines, node, cell, field),
        "norm": _norm_out(*picked) if picked else None,
        "gain_bb100": _r(gain), "gain_se": _r(gain_se), "gain_ci": interval(gain, gain_se),
    }


def _overlap_cols(alias: str = "hp") -> list[str]:
    cols = []
    for o in OVERLAPS:
        seat = f"{alias}.h2n_pos = '{o.pos}'" if o.pos else "TRUE"
        cols += [f"SUM(CASE WHEN {seat} THEN {sql_case(o.row, alias)} ELSE 0 END)",
                 f"SUM(CASE WHEN {seat} THEN {sql_opp(o.row, alias)} ELSE 0 END)"]
    return cols


def _overlap_cells(db, cohort: tuple[str, ...], where: str, params: list) -> dict[tuple, list]:
    """{cohort: [hit, opp per overlap row]}."""
    cols = [f"{c} AS c_{i}" for i, c in enumerate(cohort)]
    n = len(cohort)
    return {tuple(r[:n]): [float(x or 0) for x in r[n:]] for r in db.execute(
        f"SELECT {', '.join(cols + _overlap_cols())} {ROWS_FROM} WHERE {where} GROUP BY ALL",
        params).fetchall()}


def _overlap_money(db, res: Resolution) -> list[tuple[float, float]]:
    """(EV bb, EV bb squared) over each overlap row's opportunity hands of the target."""
    ev = f"({EV_BB})"
    cols = []
    for o in OVERLAPS:
        seat = f"hp.h2n_pos = '{o.pos}' AND " if o.pos else ""
        on = f"{seat}{sql_opp(o.row)} = 1"
        cols += [f"SUM(CASE WHEN {on} THEN {ev} ELSE 0 END)",
                 f"SUM(CASE WHEN {on} THEN {ev} * {ev} ELSE 0 END)"]
    r = db.execute(f"SELECT {', '.join(cols)} {ROWS_FROM} WHERE {res.where}", res.params).fetchone()
    return [(float(r[2 * i] or 0), float(r[2 * i + 1] or 0)) for i in range(len(OVERLAPS))]


def _vs_me(db, res: Resolution) -> dict[str, tuple[int, int]]:
    """{row: (hits, opportunities)} of the other players' rows against the target, over the
    chain's hands. Their stored bits count an action as against the player when he was the
    only opponent left or had put chips in on that street, and they say so only when the hand's
    reference seat is his (`hp.h2n_vs_seat`, app/h2n/vs_user.py), which it is in the hands dealt
    to him. A hand with another reference is not counted."""
    cols = []
    for o in OVERLAPS:
        bit = VS_BIT[o.row]
        seat = f"vo.h2n_pos = '{o.pos}' AND " if o.pos else ""
        cols += [f"SUM(CASE WHEN {seat}((vo.h2n_vs_case >> {bit}) & 1) = 1 THEN 1 ELSE 0 END)",
                 f"SUM(CASE WHEN {seat}((vo.h2n_vs_opp >> {bit}) & 1) = 1 THEN 1 ELSE 0 END)"]
    r = db.execute(
        f"SELECT {', '.join(cols)} {ROWS_FROM} JOIN hand_players vo ON vo.hand_id = hp.hand_id "
        f"AND vo.workspace_id = hp.workspace_id AND {res.target.not_pred('vo.player_id')} "
        f"WHERE {res.where} AND vo.h2n_vs_seat = hp.seat",
        [res.target.param, *res.params]).fetchone()
    return {o.row: (int(r[2 * i] or 0), int(r[2 * i + 1] or 0)) for i, o in enumerate(OVERLAPS)}


def _overlaps(db, res: Resolution, cohort: tuple[str, ...], others: Others | None) -> list[dict]:
    mine = _overlap_cells(db, cohort, res.where, res.params)
    field = _overlap_cells(db, cohort, others.where, others.params) if others else None
    money = _overlap_money(db, res)
    against = _vs_me(db, res) if others else None
    total = _sum_cells(mine)
    out = []
    for i, o in enumerate(OVERLAPS):
        hit, opp = 2 * i, 2 * i + 1
        if not total[opp]:
            continue
        ev, ev2 = money[i]
        n = total[opp]
        mean = ev / n * 100.0
        se = se100(ev, ev2, n)
        steps: list[dict] = [{"k": "row", "key": o.row, "label": o.label}]
        if o.pos:
            # `hp.h2n_pos` counts the heads-up blind too; the `pos` step names it apart
            seats = [o.pos, f"{o.pos}HU"] if o.pos in ("SB", "BB") else [o.pos]
            steps.insert(0, {"k": "pos", "v": seats, "label": _pos_label(o.pos)})
        out.append({
            "key": o.row, "label": o.label, "street": ROWS[o.row].street,
            **frequency(total[hit], n), "share": _r(n / res.n_cases, 6),
            "ev_bb100": _r(mean), "ev_se": _r(se), "ev_ci": interval(mean, se),
            "steps": steps,
            "field": baseline_frequency(mine, field, hit, opp) if field is not None else None,
            "vs_me": frequency(*against[o.row]) if against and against[o.row][1] else None,
        })
    return out


def _games(db, tree_cohorts: dict[tuple, float], regs: dict[tuple, float],
           field: dict[tuple, float], session: str) -> list[dict]:
    """The target's games with the rows the baselines read in each, most hands first."""
    sites = dict(db.execute("SELECT id, name FROM sites").fetchall())
    out = []
    for c, n in sorted(tree_cohorts.items(), key=lambda kv: -kv[1]):
        bb = c[1] if session == SESSION_CASH else None
        fast, tsize = c[-2], c[-1]
        out.append({"room": room_name(sites.get(c[0])), "site_id": c[0], "bb": bb,
                    "mode": "fast" if fast else "regular", "tsize": tsize or None,
                    "hands": int(n), "reg_hands": int(regs.get(c, 0)),
                    "field_hands": int(field.get(c, 0))})
    return out


def _cohort_hands(nodes: Iterable[_Node], side: str) -> dict[tuple, float]:
    out: dict[tuple, float] = {}
    for n in nodes:
        for c, cell in getattr(n, side).items():
            out[c] = out.get(c, 0) + cell[_N]
    return out


def _rules(q: SpotTreeQuery) -> dict:
    return {"ci_z": CI_Z, "stack_cuts": list(STACK_CUTS),
            "min_player_hands": q.norm.min_player_hands if q.norm else NORM_MIN_PLAYER_HANDS,
            "min_node_hands": q.norm.min_node_hands if q.norm else NORM_MIN_NODE_HANDS,
            "min_players": NORM_MIN_PLAYERS, "min_coverage": NORM_MIN_COVERAGE,
            "min_gain_hands": GAIN_MIN_NORM_HANDS}


def _empty(q: SpotTreeQuery, session: str, dims: tuple[str, ...]) -> dict:
    return {"view": q.view, "dims": list(dims), "session_type": session, "total_hands": 0,
            "bb100": None, "bb100_se": None, "bb100_ci": None, "ev_bb100": None, "ev_se": None,
            "ev_ci": None, "unstored_hands": 0, "under": q.under, "norm_source": "none",
            "norm": None,
            "cohort": None, "ignored_steps": [], "blocked_steps": [], "rules": _rules(q),
            "nodes": [], "overlaps": []}


_reg_lists = itertools.count()


def _read_regs(db, res: Resolution, tree: _Tree, others: Others, q: SpotTreeQuery, src: Source,
               keys: list[str], cohort: tuple[str, ...], lines: tuple[Line, ...]) -> dict:
    """Fill the regulars' rows into the tree; the list's players and hands, and whether it was
    `used`: a game under `NORM_MIN_PLAYERS` stays out, a few players are no norm. With none left
    `players` is the best game's count, what the rule was short of."""
    import pyarrow as pa

    listed = eligible_regs(db, res, others, cohort, q.norm.min_player_hands)
    per_game = Counter(tuple(r[1:-1]) for r in listed)
    found = [r for r in listed if per_game[tuple(r[1:-1])] >= NORM_MIN_PLAYERS]
    if not found:
        return {"players": max(per_game.values(), default=0),
                "hands": sum(r[-1] for r in listed), "used": False}
    players = {r[0] for r in found}
    name = f"_ohm_regs_{next(_reg_lists)}"
    cols = {"player_id": [r[0] for r in found]}
    for i in range(len(cohort)):
        cols[f"c_{i}"] = [r[1 + i] for r in found]
    register(db, name, pa.table(cols))
    try:
        rel = ", ".join(["hp.player_id", *cohort])
        names = ", ".join(cols)
        where = f"{others.where} AND ({rel}) IN (SELECT {names} FROM {name})"
        for k, c, cell in _groups(db, src, keys, cohort, lines, where, others.params):
            tree.add_other("regs", k, c, cell)
    finally:
        db.unregister(name)
    return {"players": len(players), "hands": sum(r[-1] for r in found), "used": True}


def _unstored_column(q: SpotTreeQuery) -> str:
    return "hp.h2n_start" if q.view == "start" else "hp.h2n_pot"


def _unstored_behind(db, res: Resolution, q: SpotTreeQuery) -> int:
    """Rows a chain that matched nothing could not read: the same chain without its steps on the
    stored columns, without those columns. They match no such step (module docstring). The
    view's column stands for `raiser` / `covering` / `pot`, as before; an `sline` step reads its
    street's `line_<street>` (NULL before STAT_VERSION 33)."""
    dropped = [s for s in res.chain if s.k in _STORED_KINDS]
    kept = [s for s in res.chain if s.k in PLAIN_KINDS and s.k not in _STORED_KINDS]
    if len(kept) == len(res.chain):
        return 0
    missing = sorted({f"hp.line_{s.street} IS NULL" for s in dropped if s.k == "sline"})
    if any(s.k != "sline" for s in dropped):
        missing.insert(0, f"{_unstored_column(q)} IS NULL")
    where, params = base_where(res.target, res.workspace_id)
    psql, pparams = plain_sql(kept, res.day_start, rules=_rules_for(db, kept))
    return int(db.execute(
        f"SELECT COUNT(*) {ROWS_FROM} WHERE {where}{psql} AND ({' OR '.join(missing)})",
        [*params, *pparams]).fetchone()[0])


def build(db, res: Resolution, q: SpotTreeQuery) -> dict:
    """The response of a plain chain's resolution."""
    session = res.target.session if res.target is not None else SESSION_CASH
    dims = resolved_dims(q.view, session, q.dims)
    if res.target is None:
        return _empty(q, session, dims)
    if not res.n_cases:
        return {**_empty(q, session, dims), "unstored_hands": _unstored_behind(db, res, q)}
    if q.under is not None:
        return _build_street(db, res, q, session, dims, under_plan(q))
    top = "spot" if q.view == "start" else "pot"
    keys = [top, *dims]
    cohort = COHORT_CASH if session == SESSION_CASH else COHORT_TOURNAMENT
    lines = VIEW_LINES[q.view]
    src = row_source(res.workspace_id, session, dims, class_rules(db) if "vs" in dims else None)
    tree = _Tree(top, dims)
    cohorts: set[tuple] = set()
    for k, c, cell in _groups(db, src, keys, cohort, lines, res.where, res.params):
        tree.add_mine(k, c, cell)
        cohorts.add(c)
    others = others_scope(db, res, cohort, cohorts)
    usable = not others.blocked
    want_norm = q.norm is not None and session == SESSION_CASH and usable
    if (q.field or want_norm) and usable:
        for k, c, cell in _groups(db, src, keys, cohort, lines, others.where, others.params):
            tree.add_other("field", k, c, cell)
    regs = _read_regs(db, res, tree, others, q, src, keys, cohort, lines) if want_norm else None
    return _assemble(db, res, q, session, dims, tree, lines, cohort, others, regs, want_norm)


def _assemble(db, res: Resolution, q: SpotTreeQuery, session: str, dims: tuple[str, ...],
              tree: _Tree, lines: tuple[Line, ...], cohort: tuple[str, ...], others: Others,
              regs: dict | None, want_norm: bool) -> dict:
    nodes = list(tree.walk())
    top_nodes = tree.children[None]
    totals = _sum_cells({i: _sum_cells(n.mine) for i, n in enumerate(top_nodes)})
    total = totals[_N]
    usable = not others.blocked
    show_field = q.field and usable
    gate = _Gate(q.norm.min_node_hands) if want_norm else None
    counts = {"regs": 0, "regs_parent": 0, "pool": 0, "none": 0}
    out_nodes = [_node_out(tree, n, lines, total, show_field, gate, counts) for n in nodes]
    source = ("regs" if counts["regs"] + counts["regs_parent"] else
              "pool" if counts["pool"] else "none")
    mine_by_cohort: dict[tuple, float] = _cohort_hands(top_nodes, "mine")
    cohort_out = None
    if want_norm:
        cohort_out = {
            "players": regs["players"], "hands": int(regs["hands"]), "used": regs["used"],
            "games": _games(db, mine_by_cohort, _cohort_hands(top_nodes, "regs"),
                            _cohort_hands(top_nodes, "field"), session),
        }
    unstored = int(db.execute(
        f"SELECT COUNT(*) {ROWS_FROM} WHERE {res.where} AND {_unstored_column(q)} IS NULL",
        res.params).fetchone()[0])
    return {
        "view": q.view, "dims": list(dims), "session_type": session, "total_hands": int(total),
        **_money(totals), "unstored_hands": unstored, "under": None,
        "norm_source": source, "norm": _root_norm(top_nodes, gate) if gate else None,
        "cohort": cohort_out, "ignored_steps": others.ignored,
        "blocked_steps": others.blocked, "rules": _rules(q), "nodes": out_nodes,
        "overlaps": _overlaps(db, res, cohort, others if show_field else None),
    }


# ── line levels: one street under a leaf (module docstring) ──────────────


def _line_step(street: str, keys: list[str]) -> dict:
    return {"k": "sline", "street": street, "v": keys,
            "label": f"{street.capitalize()} {' / '.join(keys)}"}


def _line_counts(db, src: Source, raw_sql: str, cohort: tuple[str, ...], where: str,
                 params: list) -> list[tuple[tuple, str | None, int]]:
    """(cohort, raw line, rows) of `where`: the field's side, which needs counts only."""
    cols = [f"{raw_sql} AS raw", *(f"{c} AS c_{i}" for i, c in enumerate(cohort)), "COUNT(*)"]
    rows = db.execute(
        f"{src.with_sql}SELECT {', '.join(cols)} {src.from_sql} WHERE {where} GROUP BY ALL",
        [*src.params, *params]).fetchall()
    n = len(cohort)
    return [(tuple(r[1:1 + n]), r[0], int(r[-1])) for r in rows]


class _Sums:
    """Hands per cohort and display key under the node, and their prefix sums: `starts[p]` the
    keys that start with p, `goes_on[p]` those that go on with an action of the player right
    after p. Keys without a decision (`A`, `none`) and Other are no part of any prefix."""

    def __init__(self):
        self.keys: dict[tuple, dict[str, float]] = {}
        self.starts: dict[tuple, Counter] = {}
        self.goes_on: dict[tuple, Counter] = {}

    def add(self, cohort: tuple, key: str, n: float) -> None:
        if key in _NO_DECISION or key == OTHER:
            return
        mine = self.keys.setdefault(cohort, {})
        mine[key] = mine.get(key, 0.0) + n
        starts = self.starts.setdefault(cohort, Counter())
        goes_on = self.goes_on.setdefault(cohort, Counter())
        for i in range(len(key) + 1):
            starts[key[:i]] += n
            if i < len(key) and key[i].isupper():
                goes_on[key[:i]] += n

    def cells(self, key: str, group: bool) -> dict[tuple, list[float]]:
        """{cohort: [hits, opps]} of the rate of `key` (a group's or a line's)."""
        of = key[:-1]
        base = self.goes_on if key[-1].isupper() else self.starts
        out = {}
        for c, keys in self.keys.items():
            hits = self.starts[c][key] if group else keys.get(key, 0.0)
            opps = base[c][of]
            if opps:
                out[c] = [hits, opps]
        return out


def _line_rate(key: str, group: bool, mine: _Sums, field: _Sums | None) -> dict:
    """`LineRate` of a group or a line (module docstring); `of` '' when nothing comes before
    the rated action (the multiway mark alone included)."""
    cells = mine.cells(key, group)
    of = key[:-1]
    return {**frequency(sum(c[0] for c in cells.values()), sum(c[1] for c in cells.values())),
            "of": "" if of in ("", "m") else of,
            "who": "you" if key[-1].isupper() else "they",
            "field": (baseline_frequency(cells, field.cells(key, group), 0, 1)
                      if field is not None else None)}


def _merged(lines: list[tuple[str, float]], rules: LineRules) -> set[str]:
    """The line keys of one group that merge into `more` (`lines` by hands, most first)."""
    if rules.keep is not None:
        keep = set(rules.keep)
        return {k for k, _n in lines if k not in keep}
    top, past = lines[:rules.max_rows], {k for k, _n in lines[rules.max_rows:]}
    thin = {k for k, n in top if n < rules.min_hands}
    if len(thin) == len(top):
        thin = set()            # every line thin: the group is already their sum
    merged = past | thin
    return merged if len(merged) >= 2 else set()


def _line_node(nid: str, parent: str, dim: str, key: str, keys: dict, label: str, title: str,
               steps: list[dict] | None, cell: list[float], total: float, rate: dict | None,
               first: dict | None) -> dict:
    n = cell[_N]
    share = n / total
    ev = cell[_EV] / n * 100.0
    ev_se = se100(cell[_EV], cell[_EV2], n)
    contribution = share * ev
    contribution_se = share * ev_se if ev_se is not None else None
    return {
        "id": nid, "parent": parent, "dim": dim, "key": key, "keys": keys, "group": None,
        "label": label, "title": title, "steps": steps, "hands": int(n), "share": _r(share, 6),
        **_money(cell), "contribution_bb100": _r(contribution),
        "contribution_se": _r(contribution_se),
        "contribution_ci": interval(contribution, contribution_se), "actions": [],
        "norm": None, "gain_bb100": None, "gain_se": None, "gain_ci": None,
        "rate": rate, "first": first,
    }


def _build_street(db, res: Resolution, q: SpotTreeQuery, session: str, dims: tuple[str, ...],
                  plan: UnderPlan) -> dict:
    """The groups and lines of `plan.street` under the `under` node (module docstring)."""
    street = plan.street
    cohort = COHORT_CASH if session == SESSION_CASH else COHORT_TOURNAMENT
    src = row_source(res.workspace_id, session, dims, class_rules(db) if "vs" in dims else None)
    pred, pred_params = node_pred(dict(plan.path))
    open_sql, open_params = plain_sql(
        [StreetLineStep(k="sline", street=s, v=[line]) for s, _g, line in plan.open])
    tail, tail_params = pred + open_sql, [*pred_params, *open_params]
    raw = f"{street}_raw"
    cells: dict[str, dict[tuple, list[float]]] = {}
    mine = _Sums()
    unstored = 0
    for k, c, cell in _groups(db, src, [raw], cohort, (), res.where + tail,
                              [*res.params, *tail_params]):
        line = k[raw]
        if line is None:
            unstored += int(cell[_N])
        key = street_lines.display_line(street, line) if line else OTHER
        _add(cells.setdefault(key, {}), c, cell)
        mine.add(c, key, cell[_N])
    out = {**_empty(q, session, dims), "total_hands": int(res.n_cases),
           "unstored_hands": unstored}
    if not cells:
        return out
    others = others_scope(db, res, cohort, {c for by in cells.values() for c in by})
    out.update(ignored_steps=others.ignored, blocked_steps=others.blocked)
    field: _Sums | None = None
    if q.field and not others.blocked:
        field = _Sums()
        for c, line, n in _line_counts(db, src, KEY_SQL[raw], cohort, others.where + tail,
                                       [*others.params, *tail_params]):
            if line:
                field.add(c, street_lines.display_line(street, line), n)
    # the `under` node
    base_id = "/".join([*(k for _d, k in plan.path),
                        *(part for _s, g, line in plan.open for part in (g, line))])
    base_keys: dict[str, str] = dict(plan.path)
    for s, g, line in plan.open:
        base_keys.update({f"{s}_first": g, f"{s}_line": line})
    base_steps = [*node_steps(list(plan.path)),
                  *(_line_step(s, [line]) for s, _g, line in plan.open)]
    base_title = " · ".join([*(node_label(d, k) for d, k in plan.path),
                             *(line for _s, _g, line in plan.open)])
    # groups and their lines
    by_group: dict[str, list[str]] = {}
    for key in cells:
        by_group.setdefault(key if key == OTHER else line_group(street, key), []).append(key)
    rules = q.lines or LineRules()
    hands = {key: _sum_cells(by)[_N] for key, by in cells.items()}
    total = float(res.n_cases)
    first_dim, line_dim = f"{street}_first", f"{street}_line"
    group_rows = []
    for g, keys in by_group.items():
        cell = _sum_cells({i: _sum_cells(cells[k]) for i, k in enumerate(keys)})
        group_rows.append((g, keys, cell))
    group_rows.sort(key=lambda r: (r[0] == OTHER, -r[2][_N], r[0]))
    nodes = []
    for g, keys, cell in group_rows:
        gid = f"{base_id}/{g}"
        decision = g not in _NO_DECISION and g != OTHER
        rate = _line_rate(g, True, mine, field) if decision else None
        nodes.append(_line_node(
            gid, base_id, first_dim, g, {**base_keys, first_dim: g},
            "Other" if g == OTHER else g, f"{base_title} · {'Other' if g == OTHER else g}",
            None if g == OTHER else
            [*base_steps, _line_step(street, [f"{g}*" if decision else g])],
            cell, total, rate, None))
        if not decision:
            continue
        ranked = sorted(((k, hands[k]) for k in keys), key=lambda kn: (-kn[1], kn[0]))
        merged = _merged(ranked, rules)
        line_keys = {**base_keys, first_dim: g}
        for k, _n in ranked:
            if k in merged:
                continue
            nodes.append(_line_node(
                f"{gid}/{k}", gid, line_dim, k, {**line_keys, line_dim: k}, k,
                f"{base_title} · {k}", [*base_steps, _line_step(street, [k])],
                _sum_cells(cells[k]), total, _line_rate(k, False, mine, field), rate))
        if merged:
            more = sorted(merged)
            cell = _sum_cells({i: _sum_cells(cells[k]) for i, k in enumerate(more)})
            nodes.append(_line_node(
                f"{gid}/{MORE}", gid, line_dim, MORE, {**line_keys, line_dim: MORE},
                "Other lines", f"{base_title} · Other lines",
                [*base_steps, _line_step(street, more)], cell, total, None, rate))
    out["nodes"] = nodes
    return out


__all__ = ["SpotTreeQuery", "NormOptions", "LineRules", "UnderPlan", "under_plan", "line_group",
           "node_pred", "LINE_MIN_HANDS", "LINE_MAX_ROWS", "VIEW_STREETS", "MORE", "build",
           "tree_kind", "resolved_dims", "KEY_SQL",
           "VIEW_LINES", "OVERLAPS", "Line", "frequency", "baseline_frequency", "wilson",
           "others_scope", "row_source", "cohort_sql", "ROWS_FROM", "COHORT_CASH",
           "COHORT_TOURNAMENT", "STACK_BUCKETS", "STACK_CUTS", "CI_Z", "OTHER",
           "NORM_MIN_PLAYER_HANDS", "NORM_MIN_PLAYERS", "NORM_MIN_NODE_HANDS",
           "NORM_MIN_COVERAGE", "GAIN_MIN_NORM_HANDS"]
