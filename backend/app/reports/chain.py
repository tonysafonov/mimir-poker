"""Reports filter chain: request models, plain-step SQL and per-hand spot resolution.

Contract: frontend/src/lib/reports/types.ts (`Step`, `ReportQuery`).

`resolve(db, workspace_id, player, chain)` returns a `Resolution`: every hand of the
player (or of every account of an alias: `player` is an `app.targets.Target`, one row per
account per hand, as Hand2Note reports an alias) that passes the chain's plain steps and is an opportunity of its last spot step,
with the hit point and the per-hand facts the reports read. Plain chains (no spot step)
have no hit point and every matching hand is a case.

- Plain steps (pos, stakes, mode, tsize, date, hour, dow, month, stack, game, cells, known,
  hv, allin, reached, lastact, wonbb, result, the Sessions steps session / table / with, and
  Mimir Poker's own raiser / covering / pot / noallin / nohu / bounty / vs / sline, which have
  no Hand2Note counterpart) become one SQL WHERE over `hands` / `hand_players`,
  together with `COALESCE(hp.h2n_valid, TRUE)` (the General screen leaves hands H2N would
  refuse out of every number). `pos`, `stack`, `cells`, `hv`, `sline` and the spot steps are
  about the reporting player's own seat; the others are about the hand.
- Spot steps (row, line, next, faced, betsize) are evaluated in chain order on the hand's stored
  action sequence (`hand_players.h2n_seq`, re-parsed from `raw_text` when missing) by
  `app.reports.spots`. Every spot step but the last must be a case; the last one decides
  case / opportunity. One page's quick filters (consecutive `row` steps with the same `grp`)
  are one step, checked together, as Hand2Note does for a quick-filter group (`row_group_code`). `row` steps also prefilter in SQL on their General bit (case bit, or
  the opportunity bit for the last spot step); `line` steps on what the line implies about the
  player's stored facts (`app.reports.line_prefilter`: streets reached, single-action row bits,
  position), and on the hands a cached evaluation of the same line matched
  (`app.reports.line_sets`). A chain whose first spot step has stored facts and whose second
  is a `next` / `faced` step reads only the hands where the first step's stored Next / Faced
  code lets the second match (`fact_plan.decode_prefilter`, PLAN 3.5), and a chain whose first
  spot step is a hand-start `faced` step only the hands of that row (`hand_players.h2n_start`).
  All of these only skip hands the chain can't match.

Plain chains are not materialized: their Resolution carries the SQL WHERE of the case rows
and the views aggregate in SQL / Arrow (split.plain_groups); hand lists and the graph filter
with `case_filter` (a subquery, or the spot cases as a registered Arrow relation).

Fact-backed chains (`app.reports.fact_plan`, PLAN 3.3: one spot step, a quick-filter `row` or a
hand-start `next preflop`, for a player whose candidate rows all have stored facts) are not
materialized either: their opportunity and case rows are SQL rows joined to the stored
`hp_row_facts` row (`Resolution.from_sql`, `opp_where`, `where`), and every view aggregates
them like a plain chain's, reading the hit, its Action Profit base, the Next / Faced codes and
the bet-size buckets from the stored facts (split.facts_*). Other spot chains (custom lines,
depth >= 2, opponents without stored facts) decode every hand.

Resolutions are cached (LRU bounded by estimated bytes) by workspace, player, the chain
without labels and the day-start setting, so the several requests a Reports page fires share
one resolution; split tables and finished responses computed from a resolution are cached on it
(`Resolution.memo`). Cold resolves and memoized computations that decode run in
`app.concurrency.heavy_slot()`; SQL-backed ones (plain, fact-backed) take no slot (PLAN 3.7);
requests waiting for one of them hold no slot.

A cached resolution records the data generation it was computed at (`app.data_generation`,
read before computing) and a cheap data version (the workspace's hand count and highest
`hand_players.id`, which a rebuild moves; it also catches a write that did not report itself).
At a newer generation it is extended, not recomputed, when only hands were appended since
(`data_generation.changes_since`): the new hands go through the same plain SQL filter, row bits
and spot evaluation as `_compute`, in hand order after the existing ones (every new hand has a
higher `rowid`, which also dedupes a hand seen twice; `_rowids_kept` verifies that, see
`_NEW_IDS`), and the Next / Faced / Sizing tables are extended with them; every other
memoized table and response is dropped and recomputed from the merged records. Plain chains
recount in SQL and extend their Next / Faced tables the same way; fact-backed chains recount
(their views aggregate in SQL again).
Chains have absolute dates only (the frontend resolves date presets), so a chain's filter means
the same after an import. A reset (`data_generation.bump`) drops the cache.
"""

from __future__ import annotations

import datetime as _dt
import itertools
import json
import logging
import math
import re
import struct
import sys
import threading
from collections import OrderedDict
from contextlib import nullcontext
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import (AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter,
                      field_validator, model_validator)

from app import data_generation, player_markers
from app.concurrency import heavy_slot
from app.api.general_popup import _fetch_raw
from app.popup_records import FILTER_BUCKETS, _size_hits, pot_at_bb
from app.date_filters import bound_sql, calendar_sql
from app.db import get_hero_player_id, get_rebuild_status
from app.targets import Target, as_target, usernames as target_usernames
from app.h2n import lines as street_lines
from app.h2n.definitions import COMPILED
from app.h2n.matcher import CASE, OPP
from app.h2n.rows import ROWS, sql_case, sql_opp
from app.h2n.seqcodec import decode_sequence
from app.h2n.spot_facts import (
    COVER_CODE, COVER_SQL, HEADS_UP_SQL, MULTIWAY_SQL, OPP_SQL, PLACE_CODE, PLACE_SQL, POT_CODE,
    POT_SQL, RAISER_SQL, ROLE_CODE, ROLE_SQL, seat_sql,
)
from app.hand_value import OTHER, STREET_CATEGORIES, category_bit, strength_filter
from app.reports import fact_plan, line_sets, spots
from app.reports.line_prefilter import line_key, line_modes, line_prefilter
from app.reports.spots import FACED_SUPPORTED, START, SpotCtx

log = logging.getLogger(__name__)


# ── the starting stack in bb as Hand2Note's Stack Sizes rows place it ───
#
# Hand2Note 4.1.261's Stack Sizes split and Stack From / To filter place a hand by a starting
# stack in bb that is rounded down to a coarse grid: 200.1 bb counts as 200 there, and a hand
# with $20.01 at $0.05/$0.10 sits in the Stack Sizes rows [120; 200] and [200; 300] (side-by-side
# comparison). `h2n_stack_bb` gives those rows: the stack over the main blind, rounded down
# (toward zero) to a step of 1/1024 of the power of two at or below it (0.125 bb between 128 and
# 256 bb, 0.25 bb between 256 and 512 bb).


def h2n_stack_bb(stack, bb) -> float | None:
    """Starting stack in bb as Hand2Note's Stack Sizes rows place it (see above), for a
    starting stack `stack` at main blind `bb` (both in money or both in chips): the quotient
    rounded down to the grid above (the step stops shrinking below 2^-14 bb; infinite from
    65536 bb). None without a stack or a main blind."""
    if stack is None or not bb or bb <= 0:
        return None
    f32 = struct.Struct("f")
    q = f32.unpack(f32.pack(float(stack) / f32.unpack(f32.pack(float(bb)))[0]))[0]
    if q <= 0:
        return q
    if q >= 65536.0:
        return math.inf
    e = max(math.frexp(q)[1] - 1, -14)   # q in [2^e, 2^(e+1)); subnormals share 2^-14's step
    step = 2.0 ** (e - 10)
    return math.floor(q / step) * step


# The same in SQL over hp.stack / h.bb_amount (hand_players.stack_bb is rounded to 3 decimals,
# so it can't be the input). LOG2 of a power of two is exact, so the step is too.
_STACK_Q = "CAST(CAST(hp.stack AS DOUBLE) / CAST(CAST(h.bb_amount AS FLOAT) AS DOUBLE) AS FLOAT)"
_STACK_STEP = f"POW(2.0, GREATEST(FLOOR(LOG2({_STACK_Q})), -14) - 10)"
STACK_BB_SQL = (f"(CASE WHEN hp.stack IS NULL OR NOT COALESCE(h.bb_amount > 0, FALSE) THEN NULL "
                f"WHEN {_STACK_Q} <= 0 THEN CAST({_STACK_Q} AS DOUBLE) "
                f"WHEN {_STACK_Q} >= 65536 THEN CAST('inf' AS DOUBLE) "
                f"ELSE FLOOR({_STACK_Q} / {_STACK_STEP}) * {_STACK_STEP} END)")

# ── request models (types.ts Step / ReportQuery) ─────────────────────────

StreetName = Literal["preflop", "flop", "turn", "river"]
STREETS_INDEX = {"preflop": 0, "flop": 1, "turn": 2, "river": 3}
PosName = Literal["EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU"]
NextAction = Literal[
    "fold_vs_limp", "call_vs_limp", "raise_vs_limp", "check_vs_bb_limp", "raise_vs_bb_limp",
    "check_vs_sb_complete", "raise_vs_sb_complete",
    "fold_vs_raise", "call_vs_raise", "raise_vs_raise", "fold_vs_bet", "call_vs_bet",
    "raise_vs_bet", "fold_vs_call", "call_vs_call", "raise_vs_call", "check_vs_call",
    "bet_vs_call", "check", "bet", "fold", "call", "raise",
    "limp_fold", "limp_call", "limp_raise",
]
FacedAction = Literal[
    "all_fold", "villain_bet", "villain_raise", "villain_squeeze", "villains_check",
    "one_call", "two_calls", "three_calls", "four_plus_calls", "villain_3bet",
    "villain_open_4bet", "villain_limp_call", "villain_limp_raise", "villain_open_call",
    # hand start: the faced preflop situation (spots.FACED_START)
    "unopened", "one_limp", "two_plus_limps", "posted_blind", "open_raise", "open_raise_3bet",
    "raise_and_call", "raise_and_calls", "open_raise_allin", "limp_and_raise", "open_complete",
]
ModeName = Literal["fast", "regular"]

RANKS = "AKQJT98765432"


def _all_classes() -> list[str]:
    """The 169 preflop classes in 13x13 order: pairs on the diagonal, suited above."""
    out = []
    for i, a in enumerate(RANKS):
        for j, b in enumerate(RANKS):
            if i == j:
                out.append(a + b)
            elif j > i:
                out.append(a + b + "s")
            else:
                out.append(b + a + "o")
    return out


CLASSES: list[str] = _all_classes()
_CLASS_SET = frozenset(CLASSES)


class _Step(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    label: Optional[str] = None


class PosStep(_Step):
    k: Literal["pos"]
    v: list[PosName] = Field(min_length=1)


class StakesStep(_Step):
    k: Literal["stakes"]
    v: list[str] = Field(min_length=1)


class ModeStep(_Step):
    k: Literal["mode"]
    v: ModeName


class TsizeStep(_Step):
    k: Literal["tsize"]
    v: list[int] = Field(min_length=1)


class DateStep(_Step):
    """A date range: plain dates are whole days (shifted by the day start hour), a value with a
    time part ("Last 24 Hours", an expanded Last Session) is an exact bound. `last_session` is
    the player's latest session; `expand_last_session` turns it into exact bounds before the
    chain is keyed or turned into SQL."""
    k: Literal["date"]
    from_: Optional[str] = Field(None, alias="from")
    to: Optional[str] = None
    last_session: bool = False

    @field_validator("from_", "to")
    @classmethod
    def _iso(cls, v):
        if v is not None:
            _dt.datetime.fromisoformat(v)
        return v


class HourStep(_Step):
    k: Literal["hour"]
    v: list[Annotated[int, Field(ge=0, le=23)]] = Field(min_length=1)


class DowStep(_Step):
    """Local day of play, ISO 1 = Monday ... 7 = Sunday."""

    k: Literal["dow"]
    v: list[Annotated[int, Field(ge=1, le=7)]] = Field(min_length=1)


class MonthStep(_Step):
    """Months of the local day of play (1-12), optionally within one year."""

    k: Literal["month"]
    v: list[Annotated[int, Field(ge=1, le=12)]] = Field(min_length=1)
    # a calendar month of one year (the Month split's row: Hand2Note's Month row, a year and a
    # month); None = these months of every year (Month of Year)
    year: Optional[int] = Field(default=None, ge=1970, le=9999)


class YearStep(_Step):
    """Years of the local day of play."""

    k: Literal["year"]
    v: list[Annotated[int, Field(ge=1970, le=9999)]] = Field(min_length=1)


class RoomStep(_Step):
    """Hands of these rooms (sites.id: the Poker Rooms split's row, Hand2Note's Room filter)."""

    k: Literal["room"]
    v: list[int] = Field(min_length=1, max_length=100)


class KnownStep(_Step):
    """Hands where the reporting player's hole cards are known (Hand2Note's Hand Strength tab
    "Cards are known")."""

    k: Literal["known"]


class ReachedStep(_Step):
    """Hands where the player saw `street` (Hand2Note's General tab "Went to {street}" checkbox,
    chip "Saw Flop"): hand_players.saw_flop / saw_turn /
    saw_river. Hand2Note has one checkbox per postflop street, each its own condition; ours is
    one street per step (seeing the river implies the earlier streets)."""

    k: Literal["reached"]
    street: Literal["flop", "turn", "river"]


class LastActStep(_Step):
    """Hands where the player's last action was on `street` (Hand2Note's General tab "Last
    Action {street}" checkbox, chip "Last Action Flop"): his last street with an
    action (a fold included) from the stored "any action on the street" case bits, preflop when
    he had a first preflop decision (h2n_first) and no postflop action. Hand2Note also lets in
    a hand where the player had no action at all and the hand's last action was preflop when he
    won it (a walk). It
    does so for every street's checkbox, so its Last Action Flop counts walks too; ours counts
    them for Last Action Preflop only, the street the hand ended on (a Hand2Note counting slip
    we don't follow). One street per step: two checked streets match no hand in Hand2Note. Like
    `reached` it is a street filter that sets no hit point of its own
    (app/reports/stat_sets.category)."""

    k: Literal["lastact"]
    street: StreetName


class WonStep(_Step):
    """Hands whose amount won or lost is in [lo, hi] big blinds (Hand2Note's General tab Result
    "Amount Won or Lost (bbs)": a plain per-hand
    check |amount won| / main blind, both ends included (1e-6
    tolerance); not a hand-result condition, so the page keeps the hit point it had). `hi`
    None = no upper end."""

    k: Literal["wonbb"]
    lo: float = Field(ge=0)
    hi: Optional[float] = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _order(self):
        if self.hi is not None and self.hi < self.lo:
            raise ValueError("the upper end is below the lower end")
        return self


class ResultStep(_Step):
    """A hand-result flag of the player (the filters a click on the WTSD and Won Hand stats of
    Hand2Note's Reports Stats tab opens; page / chip "Went to Showdown", "Won
    Hand"). `went_to_showdown`: hand_players.went_to_showdown (the
    raw result). `postflop_showdown` additionally requires a flop action; `won_hand`: hand_players.is_winner (Won
    Hand's flag). A hand-result filter: its point in the hand is the hand's end
    (app/reports/stat_sets.category)."""

    k: Literal["result"]
    v: Literal["went_to_showdown", "postflop_showdown", "won_hand"]


class StackStep(_Step):
    """The player's starting stack in bb, as Hand2Note's Stack Sizes rows place it
    (`h2n_stack_bb`: rounded toward zero, so 200.1 bb is 200). `incl` (the filter dialog's
    Stack From / To, Hand2Note's starting stack filter): both ends included (our tolerance:
    1e-6), so From 50 To 50 is the hands at 50 bb. Without it [lo, hi): the Stack Sizes
    split rows, whose buckets count a boundary hand in one row (split.STACK_RANGES: Hand2Note
    counts it in both, a deliberate difference). `hi` None = no upper end."""

    k: Literal["stack"]
    lo: float
    hi: Optional[float] = None
    incl: Optional[bool] = None   # None = absent (canonical chains of the half-open step unchanged)


class GameStep(_Step):
    k: Literal["game"]
    stakes: str
    mode: ModeName
    # The table's big blind ($ per bb, LIMIT_BB_SQL) a Results row filters on (stakes is ""
    # then); None = an old chain / a chip blind level, which filters on the stakes string
    bb: Optional[float] = None
    tsize: Optional[int] = None  # None = unknown table size (SQL IS NULL)


class CellsStep(_Step):
    k: Literal["cells"]
    v: list[str] = Field(min_length=1)

    @field_validator("v")
    @classmethod
    def _classes(cls, v):
        bad = [c for c in v if c not in _CLASS_SET]
        if bad:
            raise ValueError(f"unknown hand classes {bad}")
        return v


class HvStep(_Step):
    k: Literal["hv"]
    street: StreetName
    cats: list[str] = Field(min_length=1)

    @field_validator("street")
    @classmethod
    def _postflop(cls, v):
        if v == "preflop":
            raise ValueError("hand values exist on the flop, turn and river only")
        return v

    @model_validator(mode="after")
    def _known_cats(self):
        keys = strength_filter(self.street, self.cats)
        if keys != self.cats:
            self.cats = keys
            self.label = None  # The saved caption may name retired categories.
        for c in self.cats:
            hv_index(self.street, c)
        return self


def _naive_iso(v: str) -> _dt.datetime:
    t = _dt.datetime.fromisoformat(v)
    if t.tzinfo is not None:
        raise ValueError("session bounds are naive local datetimes (no zone)")
    return t


class SessionStep(_Step):
    """A Sessions list row: played_at in [start, end] (end = the session's last hand start)."""

    k: Literal["session"]
    start: str
    end: str

    @model_validator(mode="after")
    def _bounds(self):
        if _naive_iso(self.end) < _naive_iso(self.start):
            raise ValueError("session end is before its start")
        return self


class TableStep(_Step):
    k: Literal["table"]
    v: list[str] = Field(min_length=1)


class TournStep(_Step):
    """A Tournaments row (Hand2Note's Tournaments split row filter): hands of these
    tournament ids (hands.tournament_id; keyed by the id alone, as Hand2Note's row)."""

    k: Literal["tourn"]
    v: list[int] = Field(min_length=1, max_length=1000)


class WithStep(_Step):
    """Hands where this player was dealt in (any seat of the hand). `player_ids`: hands where
    any of them was (an alias's Players rows: the villain page's hands with the alias)."""

    k: Literal["with"]
    player_id: int
    player_ids: Optional[list[int]] = Field(default=None, min_length=1, max_length=1000)


class AllinStep(_Step):
    """Hands where the player's first almost-all-in action was on `street` (Hand2Note's All-in
    Preflop / Flop / Turn / River hand filters: hand_players.h2n_allin_street, app.h2n.first.
    allin_street). Hand2Note's filter has one checkbox per street, each its own condition, so
    two checked streets match no hand; ours is one street per step (the dialog offers one)."""

    k: Literal["allin"]
    street: StreetName


class RaiserStep(_Step):
    """Hands where the first raiser in front of the player's first preflop action sat in one
    of these positions (hand_players.h2n_start, app.h2n.spot_facts.first_raiser). The names are
    the `pos` step's: SB / BB in hands with 3+ players, SBHU / BBHU heads-up. No hand matches
    when nobody raised in front of him: he opened, limped, or had no action. Read by the
    position pairs of the spot tree. Not checked against Hand2Note's output."""

    k: Literal["raiser"]
    v: list[PosName] = Field(min_length=1)


class CoveringStep(_Step):
    """Hands by stacks against the first raise by another player that the player faced preflop,
    in front of his first action or after it (a 3-bet of his open): `covers` he has more chips
    than that raiser, `covered` fewer (app.h2n.spot_facts.cover_code: the chips each brings to
    the hand after antes and dead posts). Equal stacks and hands without such a raise match
    neither. Not checked against Hand2Note's output."""

    k: Literal["covering"]
    v: Literal["covers", "covered"]


class PotStep(_Step):
    """Hands by how the player's preflop ended (hand_players.h2n_pot, app.h2n.spot_facts). Each
    of his hands has exactly one pot type, so one step per type adds up to all his hands (a row
    with no stored value is in none). `v`: any of these types. The optional fields narrow it,
    each only on a hand that reached a flop: `role` the last raiser or a caller in a raised
    pot; `place` acts last (`ip`), first (`oop`) or between them on the flop; `players` two
    left or three and more; `opp` the one opponent's position, heads-up on the flop (the `pos`
    step's names). Not checked against Hand2Note's output. It reads how the hand went, so it
    stays out of the Statistics matrix."""

    k: Literal["pot"]
    v: list[Literal["no_flop", "limped", "single_raised", "three_bet", "four_bet_plus"]] = Field(
        min_length=1)
    role: Optional[Literal["raiser", "caller"]] = None
    place: Optional[Literal["ip", "oop", "middle"]] = None
    players: Optional[Literal["heads_up", "multiway"]] = None
    opp: Optional[list[PosName]] = Field(default=None, min_length=1)


class NoAllinStep(_Step):
    """Hands where the player was never almost effectively all-in, on any street: the negation
    of the `allin` step (hand_players.h2n_allin_street). A separate kind, so a page with it is
    not an all-in page. Not checked against Hand2Note's output.

    It selects hands on how they went, so it is not "the same number without all-ins". The cut
    takes out the hands he got his chips in and leaves the hands he folded: a Fold to 3-Bet under
    this step reads higher than the stat, because only non-folds left its sample. The player
    folding to someone else's all-in stays in. Show it as a second named number, never in place
    of a stat, and keep it out of the Statistics matrix."""

    k: Literal["noallin"]


class NoHeadsUpStep(_Step):
    """Hands with three or more players seated: no heads-up hand, as the `pos` step's SBHU / BBHU
    read heads-up (exactly two players seated, whatever the table size; `tsize` can't say this,
    a heads-up hand on a 6-max table has table size 6). Not checked against Hand2Note's
    output."""

    k: Literal["nohu"]


class BountyStep(_Step):
    """Tournament hands by whether the tournament has bounties, one rule with
    `tournament_results.Tournament.has_bounty`: a head or a summary says so, or a hand line or a
    result states bounty money. `no_bounty` is any other, so not only freezeouts (a re-entry
    without bounties is `no_bounty`; a head does not say that), and a room whose heads don't say
    (888, partypoker) reads `no_bounty` until a source does. No cash hand matches either. Not
    checked against Hand2Note's output."""

    k: Literal["bounty"]
    v: Literal["bounty", "no_bounty"]


class VsStep(_Step):
    """Cash hands by who else was dealt in, from each opponent's class as the Field counts it
    (app/player_markers.py `class_sql`: Fish / Reg set by hand, else the user's class rule, else
    the reg rule of Configuration › Game Types with at least its min_hands hands, else No type):
    `fish` at least one opponent is Fish, `regs` every opponent is Reg. Each is known when the
    hand starts, so it does not select on how the hand went. A hand with a No type opponent and
    no Fish matches neither; no tournament hand matches. Caches of a `vs` chain carry
    `classes_key`, or `sql_marks_key` when keyed by its SQL (a class edit changes no hand). Not
    checked against Hand2Note's output."""

    k: Literal["vs"]
    v: Literal["regs", "fish"]


# A display key of a street line (app/h2n/lines.py): letters, an optional `m` in front and `*`
# at the end, or `A` / `none`. The 48 letters are lines.MAX_TOKENS.
LineKey = Annotated[str, StringConstraints(
    pattern=r"^(m?[XBCRFxbcrf]{1,48}\*?|A|none)$")]


class StreetLineStep(_Step):
    """The player's line on one street, in display keys (app/h2n/lines.py, spec MODERN-UI.md
    "Lines"): any of `v`, each a display key (`XbC`, `mxB`), a prefix (`Xb*`: every line that
    starts so), `A` (on a postflop street without a decision) or `none` (preflop without one).
    Plain: the hit point stays at the hand start. Matched against the stored canonical column
    `hand_players.line_<street>` with `lines.display_regex`, so a notation change needs no
    rebuild; a row without the stored line (NULL, before STAT_VERSION 33) matches no value. A key
    no line of that street can show (`none` on the flop, `m` preflop, letters after an `F`) is
    refused (422). It reads how the hand went, so it stays out of the Statistics matrix.
    Not checked against Hand2Note's output."""

    k: Literal["sline"]
    street: StreetName
    v: list[LineKey] = Field(min_length=1)

    @model_validator(mode="after")
    def _shown(self):
        for key in self.v:
            street_lines.display_regex(self.street, key)   # ValueError -> 422
        return self


class RowStep(_Step):
    """A quick filter / General row. `grp`: the page's quick-filter group (types.ts `grp`):
    consecutive row steps with the same `grp` are one quick-filter group as in Hand2Note, evaluated
    together (`row_group_code`) instead of one after another. Renumbered 1, 2, ... in chain
    order by `group_rows` (a lone row loses it), so the canonical chain doesn't depend on the
    frontend's ids."""

    k: Literal["row"]
    key: str
    grp: Optional[int] = None

    @field_validator("key")
    @classmethod
    def _known(cls, v):
        if v not in COMPILED:
            raise ValueError(f"unknown row {v!r}")
        return v


LINE_MAX_LEN = 2000


class LineStep(_Step):
    """A custom action line: H2N matcher row notation (`app.h2n.matcher` docstring)."""

    k: Literal["line"]
    dsl: str = Field(max_length=LINE_MAX_LEN)

    @field_validator("dsl")
    @classmethod
    def _compiles(cls, v):
        spots.compile_line(v)  # ValueError -> 422 with the bad token in the message
        return v


class NextStep(_Step):
    k: Literal["next"]
    street: StreetName
    a: NextAction


class FacedStep(_Step):
    k: Literal["faced"]
    street: StreetName
    a: FacedAction

    @field_validator("a")
    @classmethod
    def _supported(cls, v):
        if v not in FACED_SUPPORTED:
            raise ValueError(f"faced action {v!r} is not supported")
        return v


class BetsizeStep(_Step):
    k: Literal["betsize"]
    bucket: str

    @field_validator("bucket")
    @classmethod
    def _known(cls, v):
        if v not in FILTER_BUCKETS:
            raise ValueError(f"unknown bet size bucket {v!r}")
        return v


Step = Annotated[
    Union[PosStep, StakesStep, ModeStep, TsizeStep, DateStep, HourStep, DowStep, MonthStep,
          YearStep, RoomStep,
          StackStep, GameStep, CellsStep, KnownStep, ReachedStep, LastActStep, WonStep, ResultStep, HvStep, AllinStep, SessionStep, TableStep, TournStep, WithStep,
          RaiserStep, CoveringStep, PotStep, NoAllinStep, NoHeadsUpStep, BountyStep, VsStep,
          StreetLineStep, RowStep,
          LineStep, NextStep, FacedStep, BetsizeStep],
    Field(discriminator="k"),
]


def _row_street(key: str) -> int:
    """Street index (0 = preflop) of a row's hit action."""
    return spots.row_ctx(key).street


def group_runs(chain: list[_Step]) -> list[tuple[int, int]]:
    """(start, end) index ranges (end exclusive) of every quick-filter group of two or more
    rows: consecutive row steps with the same non-null `grp`."""
    out = []
    i = 0
    n = len(chain)
    while i < n:
        st = chain[i]
        j = i + 1
        if st.k == "row" and st.grp is not None:
            while j < n and chain[j].k == "row" and chain[j].grp == st.grp:
                j += 1
            if j - i >= 2:
                out.append((i, j))
        i = j
    return out


def group_rows(chain: list[_Step]) -> list[_Step]:
    """The chain with its quick-filter groups normalised: rows of a group ordered by street
    (stable; the group's hit is its last row, on the deepest street), groups numbered 1, 2, ...
    in chain order, a row outside a group of two or more without `grp`."""
    runs = group_runs(chain)
    inside: set[int] = set()
    out = list(chain)
    for g, (a, b) in enumerate(runs, 1):
        rows = sorted(chain[a:b], key=lambda st: _row_street(st.key))
        for i, st in zip(range(a, b), rows):
            out[i] = st if st.grp == g else st.model_copy(update={"grp": g})
            inside.add(i)
    for i, st in enumerate(out):
        if st.k == "row" and st.grp is not None and i not in inside:
            out[i] = st.model_copy(update={"grp": None})
    return out


CHAIN = TypeAdapter(Annotated[list[Step], AfterValidator(group_rows)])

PLAIN_KINDS = frozenset(("pos", "stakes", "mode", "tsize", "date", "hour", "dow", "month",
                         "year", "room",
                         "stack", "game", "cells", "known", "reached", "lastact", "wonbb", "result", "hv",
                         "allin", "session", "table",
                         "tourn", "with", "raiser", "covering", "pot", "noallin", "nohu",
                         "bounty", "vs", "sline"))
SPOT_KINDS = frozenset(("row", "line", "next", "faced", "betsize"))


class ReportQuery(BaseModel):
    model_config = ConfigDict(extra="ignore")
    workspace_id: int = 1
    player_id: Optional[int] = None
    alias_id: Optional[int] = None    # report on this alias instead (app/targets.py)
    # or on an unnamed multi-select of players (app/targets.py; alias_id wins)
    player_ids: Optional[list[int]] = None
    # Session type (app/session_scope.py); absent = cash
    session_type: Literal["cash", "tournament"] = "cash"
    chain: Annotated[list[Step], AfterValidator(group_rows)] = []


def canonical(chain: list[_Step]) -> str:
    return json.dumps([s.model_dump(by_alias=True, exclude={"label"}, exclude_none=True)
                       for s in chain], sort_keys=True, separators=(",", ":"))


def expand_last_session(db, workspace_id: int, player, chain: list[_Step]) -> list[_Step]:
    """The chain with a Last Session date step replaced by the player's latest session as exact
    bounds (first to last hand start, the session step's range). A player without sessions keeps
    the flag, which selects no hands. Same list when the chain has no such step."""
    if not any(isinstance(s, DateStep) and s.last_session for s in chain):
        return chain
    from app.api.sessions import last_session_range
    rng = last_session_range(db, workspace_id, player) if player is not None else None
    if rng is None:
        return chain
    return [DateStep(k="date", from_=rng[0], to=rng[1], label=s.label)
            if isinstance(s, DateStep) and s.last_session else s for s in chain]


def parse_chain(text: str | None) -> list[_Step]:
    """Chain from a query-string JSON value (ValueError when invalid)."""
    if not text:
        return []
    return CHAIN.validate_json(text)


# ── plain steps -> SQL ───────────────────────────────────────────────────

FAST_FOLD = "Fast Fold"


def _card_rank(col: str) -> str:
    return (f"replace(upper(substr({col}, 1, length({col}) - 1)), '10', 'T')")


def _card_suit(col: str) -> str:
    return f"lower(right({col}, 1))"


def card_class_sql(alias: str = "hp") -> str:
    """SQL expression: preflop class ("AKs", "QQ", "T9o") of card1/card2, NULL if unknown."""
    r1, r2 = _card_rank(f"{alias}.card1"), _card_rank(f"{alias}.card2")
    s1, s2 = _card_suit(f"{alias}.card1"), _card_suit(f"{alias}.card2")
    sfx = f"(CASE WHEN {s1} = {s2} THEN 's' ELSE 'o' END)"
    return (f"(CASE WHEN {alias}.card1 IS NULL OR {alias}.card2 IS NULL THEN NULL "
            f"WHEN {r1} = {r2} THEN {r1} || {r2} "
            f"WHEN strpos('{RANKS}', {r1}) < strpos('{RANKS}', {r2}) THEN {r1} || {r2} || {sfx} "
            f"ELSE {r2} || {r1} || {sfx} END)")


def card_class(c1: str | None, c2: str | None) -> str | None:
    if not c1 or not c2:
        return None
    r1, r2 = c1[:-1].upper().replace("10", "T"), c2[:-1].upper().replace("10", "T")
    if r1 not in RANKS or r2 not in RANKS:
        return None
    if r1 == r2:
        return r1 + r2
    sfx = "s" if c1[-1].lower() == c2[-1].lower() else "o"
    if RANKS.index(r1) > RANKS.index(r2):
        r1, r2 = r2, r1
    return r1 + r2 + sfx


def hv_index(street: str, key: str) -> int:
    if key == "other":
        return OTHER
    for i, c in enumerate(STREET_CATEGORIES[street]):
        if c.key == key:
            return i
    raise ValueError(f"unknown hand value {key!r} on the {street}")


def _marks(n: int) -> str:
    return ", ".join("?" for _ in range(n))


def _mode_sql(mode: str) -> str:
    return "h.game_mode = 'Fast Fold'" if mode == "fast" else "h.game_mode <> 'Fast Fold'"


_POST_STREETS = ("flop", "turn", "river")


def _lastact_sql(street: str) -> str:
    """SQL of a `lastact` step (LastActStep): an action on `street` and none after it."""
    def act(s: str, alias: str = "hp") -> str:
        return sql_case(f"E_{s.upper()}_ANY", alias)
    later = _POST_STREETS[_POST_STREETS.index(street) + 1:] if street != "preflop" else _POST_STREETS
    none_after = [f"{act(s)} = 0" for s in later]
    if street != "preflop":
        return "(" + " AND ".join([f"{act(street)} = 1", *none_after]) + ")"
    # no action at all and nobody acted after preflop: a won hand counts (a walk)
    walk = ("(hp.h2n_first = 0 AND COALESCE(hp.is_winner, FALSE) AND NOT EXISTS (SELECT 1 FROM "
            "hand_players x WHERE x.hand_id = hp.hand_id AND x.workspace_id = hp.workspace_id "
            f"AND {act('flop', 'x')} = 1))")
    return "(" + " AND ".join([*none_after, f"(hp.h2n_first <> 0 OR {walk})"]) + ")"


# An opponent of the row's player in the hand, with his mark and classification (VsStep)
_OPPONENTS = ("FROM hand_players vo JOIN players vp ON vp.id = vo.player_id "
              "LEFT JOIN player_classifications vc "
              "ON vc.player_id = vo.player_id AND vc.workspace_id = vo.workspace_id "
              "WHERE vo.hand_id = h.id AND vo.workspace_id = h.workspace_id "
              "AND vo.player_id <> hp.player_id")


def class_rules(db=None) -> player_markers.ClassRules:
    """The current class rules (app/player_markers.py `get_rules`); `db` None: a read cursor."""
    if db is None:
        from app.db import get_read_cursor
        db = get_read_cursor()
    return player_markers.get_rules(db)


def classes_key(db) -> tuple:
    """What a player's class reads besides the hands: the rules' hash and the count of hand-set
    marks (app/player_markers.py; neither bumps a data generation). Part of the key of every
    cache whose result reads classes (a `vs` chain, the spot tree's regulars and `vs` dim)."""
    return (player_markers.rules_hash(class_rules(db)), player_markers.marker_counter())


def chain_classes_key(db, chain) -> tuple:
    """`classes_key` when the chain has a `vs` step (its rows depend on classes), else ()."""
    return classes_key(db) if any(getattr(st, "k", None) == "vs" for st in chain) else ()


def sql_marks_key(sql: str) -> tuple:
    """For a cache keyed by filter SQL (General, its stat popups' vs-user counts): the count of
    hand-set marks when the SQL reads classes (a `vs` step's opponents), else (). The class
    rules are written into that SQL, so only the marks are missing from such a key."""
    return (player_markers.marker_counter(),) if _OPPONENTS in sql else ()


def class_ids_sql(rules: player_markers.ClassRules, workspace_id: int, cohort: str) -> str:
    """SELECT of the ids (`player_id`) of the players whose class in the workspace is `cohort`
    ('reg' | 'fish'), for a semi-join. A class comes from a hand-set mark (no classification row
    needed) or the workspace's classification row, so a player with neither is left out before
    the class is read."""
    if cohort not in ("reg", "fish"):
        raise ValueError(cohort)
    ws = int(workspace_id)
    return ("SELECT p.id AS player_id FROM players p LEFT JOIN player_classifications pc "
            f"ON pc.player_id = p.id AND pc.workspace_id = {ws} "
            "WHERE (pc.player_id IS NOT NULL OR p.color_tag IS NOT NULL) "
            f"AND {player_markers.class_sql(rules, 'pc', 'p')} = '{cohort}'")


def _pot_sql(st: PotStep) -> str:
    """SQL of a `pot` step (PotStep)."""
    types = ", ".join(str(POT_CODE[t]) for t in st.v)
    out = [f"{POT_SQL} IN ({types})"]
    if st.role:
        out.append(f"{ROLE_SQL} = {ROLE_CODE[st.role]}")
    if st.place:
        out.append(f"{PLACE_SQL} = {PLACE_CODE[st.place]}")
    if st.players:
        # the flag is 0 without a flop too: heads-up needs two players left
        out.append(MULTIWAY_SQL if st.players == "multiway"
                   else f"(NOT {MULTIWAY_SQL} AND {POT_SQL} > {POT_CODE['no_flop']})")
    if st.opp:
        out.append(seat_sql(OPP_SQL, st.opp))
    return " AND ".join(out)


def sline_regex(st: StreetLineStep) -> str:
    """One regular expression over `hand_players.line_<street>` (full match) for the step's
    keys: their `display_regex` patterns as alternatives, so a row is read once whatever the
    number of keys. A NULL or '' column matches none (every pattern needs the count)."""
    pats = sorted({street_lines.display_regex(st.street, key) for key in st.v})
    return pats[0] if len(pats) == 1 else "|".join(f"(?:{p})" for p in pats)


def plain_sql(chain: list[_Step], day_start: int = 0,
              rules: player_markers.ClassRules | None = None) -> tuple[str, list]:
    """AND-ed SQL conditions (leading " AND ") and params of the chain's plain steps.
    `day_start` = app setting day_start_hour: a date step's day D is [D h:00, D+1 h:00).
    `rules`: the class rules a `vs` step reads (None: read the current ones)."""
    sql: list[str] = []
    params: list = []
    for st in chain:
        k = st.k
        if k == "pos":
            # SB / BB are the 6-max positions of hands with 3+ players; SBHU / BBHU the
            # heads-up blinds (Hand2Note's own positions: "Small Blind, Heads-up")
            col = POS_SQL if any(v in ("SB", "BB", "SBHU", "BBHU") for v in st.v) \
                else "hp.h2n_pos"
            sql.append(f"{col} IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "stakes":
            sql.append(f"h.stakes IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "mode":
            sql.append(_mode_sql(st.v))
        elif k == "tsize":
            sql.append(f"h.table_size IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "date":
            if st.last_session:
                sql.append("FALSE")       # not expanded: the player has no session
                continue
            for kind, value in (("from", st.from_), ("to", st.to)):
                if value:
                    frag, val = bound_sql(kind, value, day_start)
                    sql.append(frag)
                    params.append(val)
        elif k == "hour":
            sql.append(f"EXTRACT(hour FROM h.played_at) IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k in ("dow", "month", "year"):
            local = calendar_sql(day_start)
            part = "isodow" if k == "dow" else k
            sql.append(f"EXTRACT({part} FROM {local}) IN ({_marks(len(st.v))})")
            params += list(st.v)
            if k == "month" and st.year is not None:
                sql.append(f"EXTRACT(year FROM {local}) = ?")
                params.append(st.year)
        elif k == "room":
            sql.append(f"h.site_id IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "stack" and st.incl:
            sql.append(f"{STACK_BB_SQL} >= ?")
            params.append(st.lo - 1e-6)
            if st.hi is not None:
                sql.append(f"{STACK_BB_SQL} <= ?")
                params.append(st.hi + 1e-6)
        elif k == "stack":
            sql.append(f"{STACK_BB_SQL} >= ?")
            params.append(st.lo)
            if st.hi is not None:
                sql.append(f"{STACK_BB_SQL} < ?")
                params.append(st.hi)
        elif k == "game":
            if st.bb is not None:
                sql.append(f"ABS(CAST({LIMIT_BB_SQL} AS DOUBLE) - ?) < 1e-9")
                params.append(st.bb)
            else:
                sql.append("h.stakes = ?")
                params.append(st.stakes)
            sql.append(_mode_sql(st.mode))
            if st.tsize is None:
                sql.append("h.table_size IS NULL")
            else:
                sql.append("h.table_size = ?")
                params.append(st.tsize)
        elif k == "cells":
            sql.append(f"{card_class_sql()} IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "known":
            sql.append("hp.card1 IS NOT NULL AND hp.card2 IS NOT NULL")
        elif k == "reached":
            # Hand2Note: the street counts when the player
            # had an action on it (not folded, not already all-in): the stored "any action on
            # the street" case bit, not saw_<street> (true for an all-in player with no action).
            sql.append(f"{sql_case(f'E_{st.street.upper()}_ANY')} = 1")
        elif k == "lastact":
            sql.append(_lastact_sql(st.street))
        elif k == "wonbb":
            won = "ABS(CAST(COALESCE(hp.won_bb, 0) AS DOUBLE))"
            sql.append(f"{won} >= ?")
            params.append(st.lo - 1e-6)
            if st.hi is not None:
                sql.append(f"{won} <= ?")
                params.append(st.hi + 1e-6)
        elif k == "result":
            col = "is_winner" if st.v == "won_hand" else "went_to_showdown"
            if st.v == "postflop_showdown":
                sql.append(f"{sql_case('E_FLOP_ANY')} = 1")
            sql.append(f"COALESCE(hp.{col}, FALSE)")
        elif k == "hv":
            # any board's category (as Hand2Note counts it: one category per street and
            # board): hvm_<street>
            mask = 0
            for c in st.cats:
                mask |= category_bit(hv_index(st.street, c))
            sql.append(f"(COALESCE(hp.hvm_{st.street}, 0) & ?) <> 0")
            params.append(mask)
        elif k == "allin":
            sql.append("hp.h2n_allin_street = ?")
            params.append(STREETS_INDEX[st.street])
        elif k == "session":
            sql.append("h.played_at BETWEEN CAST(? AS TIMESTAMP) AND CAST(? AS TIMESTAMP)")
            params += [_naive_iso(st.start).isoformat(sep=" "),
                       _naive_iso(st.end).isoformat(sep=" ")]
        elif k == "table":
            sql.append(f"h.table_name IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "tourn":
            sql.append(f"h.tournament_id IN ({_marks(len(st.v))})")
            params += list(st.v)
        elif k == "with":
            if st.player_ids:
                sql.append("EXISTS (SELECT 1 FROM hand_players wp WHERE wp.hand_id = h.id "
                           "AND wp.workspace_id = h.workspace_id "
                           "AND wp.player_id = ANY(?::INTEGER[]))")
                params.append(sorted(set(st.player_ids)))
            else:
                sql.append("EXISTS (SELECT 1 FROM hand_players wp WHERE wp.hand_id = h.id "
                           "AND wp.workspace_id = h.workspace_id AND wp.player_id = ?)")
                params.append(st.player_id)
        elif k == "raiser":
            sql.append(seat_sql(RAISER_SQL, st.v))
        elif k == "covering":
            sql.append(f"{COVER_SQL} = {COVER_CODE[st.v]}")
        elif k == "pot":
            sql.append(_pot_sql(st))
        elif k == "noallin":
            # NULL also means not computed: such a row can't be said to have no all-in
            sql.append("hp.h2n_allin_street IS NULL AND hp.h2n_first IS NOT NULL")
        elif k == "nohu":
            # Seats are known without the stored bit, so a row that has no bit (a rebuild still
            # running or failed) stays in
            sql.append(f"COALESCE(NOT {HEADS_UP_SQL}, {_NOT_TWO_SEATED_SQL})")
        elif k == "bounty":
            sql.append("h.tournament_id IS NOT NULL AND (h.workspace_id, h.site_id, "
                       f"h.tournament_id) {'' if st.v == 'bounty' else 'NOT '}IN "
                       f"({_BOUNTY_TOURNAMENTS_SQL})")
        elif k == "sline":
            sql.append(f"regexp_full_match(hp.line_{st.street}, ?)")
            params.append(sline_regex(st))
        elif k == "vs":
            if rules is None:
                rules = class_rules()
            cls = player_markers.class_sql(rules, "vc", "vp")
            sql.append("h.tournament_id IS NULL AND " + (
                f"EXISTS (SELECT 1 {_OPPONENTS} AND {cls} = 'fish')" if st.v == "fish"
                else f"NOT EXISTS (SELECT 1 {_OPPONENTS} AND {cls} <> 'reg')"))
    return "".join(" AND " + s for s in sql), params


def _row_bits_sql(chain: list[_Step]) -> str:
    """Bit prefilter of the row steps: case bit, or opp bit for the last spot step. A
    quick-filter group (`row_group_code`) that is the last spot step: opp bit on its deepest
    street, case bit on the streets before; a group before a later spot step: case bits."""
    moving = [i for i, st in enumerate(chain) if st.k in ("row", "line", "next", "faced")]
    runs = {a: b for a, b in group_runs(chain)}
    deepest = {}
    for a, b in runs.items():
        d = max(_row_street(chain[i].key) for i in range(a, b))
        last = b - 1 == moving[-1]
        for i in range(a, b):
            deepest[i] = last and _row_street(chain[i].key) == d
    out = []
    for i in moving:
        st = chain[i]
        if st.k != "row":
            continue
        opp = deepest[i] if i in deepest else i == moving[-1]
        out.append(f"{sql_opp(st.key) if opp else sql_case(st.key)} = 1")
    return "".join(" AND " + s for s in out)


def _line_sql(chain: list[_Step]) -> str:
    """Prefilter of the line steps (`app.reports.line_prefilter`): conditions every hand
    satisfies where each line is what the chain needs of it (an opportunity or a case)."""
    out = []
    for i, need_case in line_modes(chain):
        cond = line_prefilter(spots.compile_line(chain[i].dsl), need_case)
        if cond:
            out.append(cond)
    return "".join(" AND " + s for s in out)


# ── spot evaluation ──────────────────────────────────────────────────────


def spot_steps(chain: list[_Step]) -> list[_Step]:
    return [s for s in chain if s.k in SPOT_KINDS]


def row_group_code(seq, p: int, rows: list[_Step]) -> tuple[int, tuple[int, int] | None]:
    """(code, hit) of one page's quick-filter group (rows ordered by street, `group_rows`), as
    Hand2Note counts a set of quick actions: not in the set unless every row has its
    opportunity; a
    case when every row was taken; else an opportunity only when every row on a street before
    the deepest one was taken (the rows on the deepest street need only their opportunity).
    The hit is the last row's (deepest street). Hand2Note's recipe for such a filter follows a
    street, not an action, which the spot evaluation here has no counterpart of; the deepest
    row's own action is the closest equivalent (not checked against Hand2Note's output)."""
    codes = [(spots.eval_row(seq, p, st.key), _row_street(st.key)) for st in rows]
    if any(not (c & OPP) for (c, _h), _s in codes):
        return 0, None
    hit = codes[-1][0][1]
    if hit is None:
        return 0, None
    if all(c & CASE for (c, _h), _s in codes):
        return OPP | CASE, hit
    deepest = max(s for _c, s in codes)
    if any(s < deepest and not (c & CASE) for (c, _h), s in codes):
        return 0, None
    return OPP, hit


def evaluate_spot(seq, p: int, steps: list[_Step], start: tuple = (OPP | CASE, None)
                  ) -> tuple[int, tuple[int, int] | None]:
    """(code, hit) of the chain's spot steps for player index p (code 0 = not in the set).
    `start`: (code, hit) before `steps` (a caller that evaluated a leading line step itself
    passes its result and the steps after it). A quick-filter group of rows (`group_runs`)
    counts as one step (`row_group_code`)."""
    code, hit = start
    groups = dict(group_runs(steps))
    skip = 0
    for i, st in enumerate(steps):
        if i < skip:
            continue
        if i in groups:
            if not code & CASE:
                return 0, None
            skip = groups[i]
            code, hit = row_group_code(seq, p, steps[i:skip])
            if not code or hit is None:
                return 0, None
            continue
        if st.k == "betsize":
            if hit is None or not code:
                return 0, None
            b = FILTER_BUCKETS[st.bucket]
            sizes = _size_hits(seq, hit, (b,))
            if not sizes:
                return 0, None
            code = (OPP | CASE) if (sizes[0][1] and code & CASE) else OPP
            continue
        if not code & CASE:
            return 0, None
        if st.k == "row":
            code, hit = spots.eval_row(seq, p, st.key)
        elif st.k == "line":
            lcode, lhit = spots.evaluate_code(spots.compile_line(st.dsl), seq, p)
            if hit is None:
                code, hit = lcode, lhit
            elif lcode & CASE:   # after a hit-moving step the line only filters; the hit stays
                continue
            else:
                return 0, None
        elif st.k == "next":
            code, hit = spots.eval_next(seq, p, hit, spots.STREET_INDEX[st.street], st.a)
        else:
            code, hit = spots.eval_faced(seq, p, hit, spots.STREET_INDEX[st.street], st.a)
        if not code or hit is None:
            return 0, None
    return code, hit


def chain_ctx(chain: list[_Step]) -> SpotCtx:
    """Static context of the chain's final hit point (hand start for plain chains)."""
    ctx = START
    moved = False
    for st in chain:
        if st.k == "row":
            ctx = spots.row_ctx(st.key)
        elif st.k == "line":
            if not moved:   # a later line only filters, the hit point stays
                ctx = spots.line_ctx(st.dsl)
        elif st.k == "next":
            ctx = spots.next_spot(ctx, spots.STREET_INDEX[st.street], st.a)
        elif st.k == "faced":
            ctx = spots.faced_spot(ctx, spots.STREET_INDEX[st.street], st.a)
        else:
            continue
        moved = True
    return ctx


POS_NAMES = {"BB": "Big Blind", "SB": "Small Blind", "BBHU": "Big Blind, Heads-up",
             "SBHU": "Small Blind, Heads-up", "BTN": "Button", "CO": "Cutoff",
             "MP": "Middle Position", "EP": "Early Position"}


# Magnitude bands of `shorten_amount` above 100: (exclusive upper bound of |amount|, divisor,
# decimals kept after dividing (None = a whole number), suffix). Rounding is Python's `round`
# and happens after the band is chosen, so a value just under a bound can print as the bound
# ("999.95" -> "1000", "999500" -> "1000k"). The last band also takes inf / NaN, whose
# `round` raises (OverflowError / ValueError).
_AMOUNT_BANDS: tuple[tuple[float, int, int | None, str], ...] = (
    (1_000, 1, 1, ""),
    (10_000, 1, None, ""),          # a whole hundred is written in k instead, see below
    (100_000, 1_000, 1, "k"),
    (1_000_000, 1_000, None, "k"),
    (10_000_000, 1_000_000, 2, "m"),
    (math.inf, 1_000_000, None, "m"),
)
# The thousands written in k when they are a whole hundred (1300 -> "1.3k", 1234 -> "1234")
_HUNDREDS_BAND = (1_000, 10_000)


def _amount_text(x: float) -> str:
    """A whole number as its integer digits ("-0.0" -> "0"), anything else as the float's
    shortest round-trip text."""
    return str(int(x)) if x == int(x) else repr(float(x))


def shorten_amount(amount: float) -> str:
    """`amount` as short text: "7.5", "450.3", "1234", "1.3k", "25.5k", "250k", "1.23m", "12m".
    Mirrors the frontend's `shortenAmountAlways` (frontend/src/lib/format/h2n.ts). The band is
    picked by the unrounded magnitude; the sign is kept. Under 100 nothing is rounded."""
    size = abs(amount)
    if size < 100:
        return _amount_text(amount)
    if _HUNDREDS_BAND[0] <= size < _HUNDREDS_BAND[1]:
        hundreds = amount / 100
        # tolerance only above a hundred: trunc() rounds toward zero
        if abs(hundreds - math.trunc(hundreds)) < 1e-6:
            return _amount_text(round(amount / 1_000, 1)) + "k"
    divisor, decimals, suffix = next(
        (band[1:] for band in _AMOUNT_BANDS if size < band[0]), _AMOUNT_BANDS[-1][1:])
    scaled = amount / divisor
    shown = round(scaled) if decimals is None else round(scaled, decimals)
    return _amount_text(shown) + suffix


# The table's big blind: what the stakes label, the Results rows and the `game` step read
# (hands.limit_bb, the parser's); hands.bb_amount is the main blind every bb value divides by,
# which a blind post can set to something else (a damaged GG post: $1.24 at $0.02/$0.05;
# H2N-COMPATIBLE-STATS.md 2.2). Rows from before STAT_VERSION 32 have no limit_bb.
LIMIT_BB_SQL = "COALESCE(h.limit_bb, h.bb_amount)"


def is_chip_stakes(stakes: str | None) -> bool:
    """A tournament stakes label: blinds in chips, no currency symbol ("125/250"); every cash
    parser writes its symbol ("$0.05/$0.10", "\u20ac0.05/\u20ac0.10")."""
    return bool(stakes) and re.fullmatch(r"[\d.]+/[\d.]+", stakes) is not None


def report_currency(db, res: Resolution) -> str | None:
    """Currency across the case rows of a report, independent of row grouping or paging."""
    from app.cash_currency import CASH_CURRENCY, single_currency

    def read():
        t = res.target
        if t is None or not t.ids or not res.n_cases:
            return "USD"
        pred, params = case_row_filter(db, res, "h.id")
        rows = db.execute(
            f"SELECT DISTINCT {CASH_CURRENCY} FROM hand_players hp JOIN hands h "
            f"ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id "
            f"WHERE hp.workspace_id = ? AND {t.pred('hp.player_id')} AND {t.hp_scope('hp')} AND {pred}",
            [res.workspace_id, t.param, *params]).fetchall()
        return single_currency(row[0] for row in rows)

    return res.memo(("currency",), read, heavy=False)


def stakes_caption(bb: float | None, stakes: str, currency: str | None = "USD") -> str:
    """Results row caption of a stake: Hand2Note writes the
    limit, a space, then 100 x the main blind as money ("NL $10", "NL $2", "NL $1k"). The
    symbol is omitted when the sample mixes currencies. No "Ante": antes are not stored.

    A tournament hand's stakes label has no currency symbol ("125/250", chips): it is shown
    as is, never as a cash limit ("NL $25k"). Hand2Note's tournament Results rows are not
    blind levels but buy-in / type rows ("10$ MTT"); those
    are not built yet, so the rows stay per blind level with the plain blinds as caption."""
    if is_chip_stakes(stakes):
        return stakes
    if bb:
        cents = round(float(bb) * 100, 2)
        symbol = {"USD": "$", "GBP": "£", "EUR": "€"}.get(currency, "")
        return f"NL {symbol}{shorten_amount(cents)}"
    return stakes


def stack_caption(lo: float, hi: float | None) -> str:
    return f"≥ {lo:g}" if hi is None else f"[{lo:g}; {hi:g})"


# ── resolution ───────────────────────────────────────────────────────────

# Hand2Note's position of the row: a hand with exactly two players seated puts its blinds in
# "Small Blind, Heads-up" / "Big Blind, Heads-up" (h2n_pos stores them as SB / BB;
# sequence.h2n_positions: two names = heads-up). Not in the table: SBHU / BBHU.
HU_SQL = ("(hp.h2n_pos IN ('SB', 'BB') AND (h.workspace_id, h.id) IN (SELECT workspace_id, "
          "hand_id FROM hand_players GROUP BY workspace_id, hand_id HAVING COUNT(*) = 2))")
POS_SQL = f"(CASE WHEN {HU_SQL} THEN hp.h2n_pos || 'HU' ELSE hp.h2n_pos END)"
_NOT_TWO_SEATED_SQL = ("((h.workspace_id, h.id) NOT IN (SELECT workspace_id, hand_id FROM "
                       "hand_players GROUP BY workspace_id, hand_id HAVING COUNT(*) = 2))")
# The tournaments the `bounty` step calls bounty tournaments (BountyStep)
_BOUNTY_TOURNAMENTS_SQL = (
    "SELECT workspace_id, site_id, tournament_id FROM tournaments "
    "WHERE is_knockout OR knockout_bounty > 0 "
    "UNION SELECT workspace_id, site_id, tournament_id FROM tournament_summaries "
    "WHERE knockout_bounty > 0 "
    "UNION SELECT workspace_id, site_id, tournament_id FROM tournament_results "
    "WHERE bounty_won > 0 "
    "UNION SELECT bh.workspace_id, bh.site_id, bh.tournament_id FROM hand_players bp "
    "JOIN hands bh ON bh.id = bp.hand_id AND bh.workspace_id = bp.workspace_id "
    "WHERE bp.t_bounty_won > 0")

_FROM = """
    FROM hand_players hp
    JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
"""


@dataclass(slots=True)
class HandRec:
    """One hand of a spot resolution (facts from SQL + the spot result).

    Low-cardinality strings (stakes, mode, position, cards, table) are interned: a cached
    resolution holds one copy of each value instead of one per hand."""

    hid: str
    case: bool
    hit: tuple[int, int] | None
    won: float
    won_bb: float
    ev_bb: float
    ev: float               # won EV in money
    rake: float
    sd: bool
    win: bool
    pos: str | None
    stack_bb: float | None   # Hand2Note's starting stack in bb (STACK_BB_SQL)
    played_at: Any
    stakes: str
    bb_amount: float
    mode: str
    tsize: int | None
    card1: str | None
    card2: str | None
    hv_flop: int | None
    hv_turn: int | None
    hv_river: int | None
    pre_opp: int
    pre_case: int
    post_opp: int
    post_case: int
    saw_flop: bool
    rake_bb: float = 0.0
    table: str | None = None
    ag_br: int = 0               # the Reports' Ag. counts (hand_players.h2n_ag_br / h2n_ag_c)
    ag_c: int = 0
    ap: float | None = None      # Action Profit, bb (hero action hits; spots.report_ap)
    chips: bool = False          # a tournament row: Action Profit kept in whole chips
    # Villain action hits: Action Profit of the player's next own action after it (any later
    # street), 0 when he has none; the range tabs' per-hand Action Profit (views.range_ap).
    ap_next: float | None = None
    hit_eff: int | None = None   # effective type of the hit action
    hit_hero: bool = False       # the hit action is the player's own
    pot: float | None = None     # the pot at the hit action, bb (popup_records.pot_at_bb)
    vs: bool = False             # the hit action is vs. the user (Resolution.user)
    pid: int | None = None       # the row's player, when the target has several (an alias)
    site: int | None = None      # hands.site_id (the Poker Rooms split)
    limit_bb: float = 0.0        # the table's big blind (LIMIT_BB_SQL): the Results row

    @property
    def hv(self) -> tuple[int | None, int | None, int | None]:
        return (self.hv_flop, self.hv_turn, self.hv_river)


# Approximate resident bytes of one HandRec (slots, boxed floats, id string, datetime, the
# 4 bitmask ints, hit tuple; interned strings excluded). Measured
# ~700-800 B with tracemalloc.
REC_BYTES = 768
# A derived table / response bigger than this (estimate) is not kept on the resolution.
MEMO_MAX_BYTES = 16 << 20
# Compact per-row tables (one Acc per row, no response dicts) may be kept up to this size:
# rebuilding the response from them is ~5x cheaper than recomputing (e.g. the Players split).
TABLE_MAX_BYTES = 96 << 20


class PlainResolutionError(RuntimeError):
    """A plain or fact-backed resolution has no per-hand records: aggregate in SQL
    (`case_filter`, `case_ids`) instead of reading `.cases` / `.case_ids`."""


class PlainCases:
    """`Resolution.hands` of a SQL-backed resolution: only its length is known (plain chains:
    the case count; fact-backed chains: the opportunity count)."""

    __slots__ = ("n",)

    def __init__(self, n: int):
        self.n = n

    def __len__(self) -> int:
        return self.n

    def __iter__(self):
        raise PlainResolutionError("plain resolution: no per-hand records")

    def __getitem__(self, i):
        raise PlainResolutionError("plain resolution: no per-hand records")


@dataclass
class Resolution:
    """The hands of a chain for one player.

    SQL-backed resolutions (`sql`) hold no per-hand records: the cases are the rows of
    `SELECT ... {from_sql} WHERE {where}` (`params`), counted in `n_cases` (`hands` is a
    length-only `PlainCases`); views aggregate them in SQL. These are the plain chains (no
    spot step, `from_sql` = `_FROM`) and the fact-backed spot chains (`facts`: a
    `fact_plan.FactPlan`; `from_sql` joins the stored row, alias r; the opportunity rows are
    `opp_where`, counted in `n_opps`). Other spot chains hold one `HandRec` per opportunity
    hand (`hands`) and their blobs."""

    workspace_id: int
    target: Target | None                  # the player or alias (app/targets.py)
    username: str | None                   # a player name of the target (None: no players)
    chain: list
    ctx: SpotCtx
    has_spot: bool
    total_hands: int
    hands: list[HandRec] | PlainCases = field(default_factory=list)  # cases + opportunity-only hands
    blobs: dict[str, bytes | None] = field(default_factory=dict)
    replay_failed: int = 0
    tables: dict = field(default_factory=dict)            # cached derived tables / responses
    lock: threading.Lock = field(default_factory=threading.Lock)
    n_cases: int = 0
    day_start: int = 0
    where: str = "FALSE"                                  # case rows (aliases hp, h of _FROM)
    params: list = field(default_factory=list)
    from_sql: str = _FROM                                 # FROM of `where` / `opp_where`
    facts: Any = None                                     # fact_plan.FactPlan (fact-backed)
    opp_where: str = "FALSE"                              # fact-backed: opportunity rows
    n_opps: int = 0
    blob_bytes: int = 0
    table_bytes: int = 0
    _flights: dict = field(default_factory=dict, repr=False)   # memo key -> _Flight
    # Incremental extension (module docstring): data generation and version the resolution was
    # computed at, the highest hands.rowid its records were read from (spot chains), and the
    # same for each plain-chain Next / Faced table (`table_marks[which]`), and the whole
    # table's rowid snapshot that proves those watermarks still mean the same rows.
    gen: int = -1
    version: tuple = ()
    max_rowid: int = -1
    table_marks: dict = field(default_factory=dict, repr=False)
    rowid_snap: tuple = ()    # (highest hands.rowid, row count) after the reads: _rowid_snapshot
    # The user (the workspace's active hero) by username when the reporting player is someone
    # else: the decode path marks hit actions vs. him (Action Profit vs. User). None for the
    # user's own reports: an action of the user is never vs. the user.
    user: str | None = None
    # player id -> username of the target's players (one entry for a single player)
    names: dict = field(default_factory=dict)

    def seat(self, seq, pid=None):
        """Seat index of the target's player in a decoded hand, None when he didn't sit in.
        An alias: the seat of the row's own account `pid` (records carry it); without one,
        the first of its accounts found at the table."""
        if len(self.names) <= 1:
            return seq.index.get(self.username) if self.username is not None else None
        if pid is not None:
            name = self.names.get(pid)
            return seq.index.get(name) if name is not None else None
        for n in self.names.values():
            p = seq.index.get(n)
            if p is not None:
                return p
        return None

    @property
    def plain(self) -> bool:
        return not self.has_spot

    @property
    def report_hands(self) -> int:
        """Hands the page's reports read: Hits Per 1000 Hands' base. Hand2Note counts a hand
        in a page's reports once it passes every page filter of the stack, a spot step on
        its opportunity, and divides the cases by that count (cases / that sample x 1000). So: the page's hands on a plain chain, its opportunity
        hands on a spot chain, every hand of the player on the first page."""
        return len(self.hands)

    @property
    def sql(self) -> bool:
        """No per-hand records: the views aggregate `from_sql` / `where` in SQL."""
        return not self.has_spot or self.facts is not None

    @property
    def cases(self) -> list[HandRec]:
        if self.sql:
            raise PlainResolutionError("SQL-backed resolution: no per-hand records")
        return [h for h in self.hands if h.case]

    @property
    def case_ids(self) -> list[str]:
        if self.sql:
            raise PlainResolutionError("SQL-backed resolution: use chain.case_ids(db, res)")
        return [h.hid for h in self.hands if h.case]

    def memo(self, key, fn, size=None, max_bytes: int = MEMO_MAX_BYTES,
             heavy: bool | None = None):
        """`fn()` computed once per key (racing requests wait for the first one) and kept in
        `tables` unless its estimated size (`size(value)`, default 1 KB) is over `max_bytes`
        (MEMO_MAX_BYTES by default).

        Requests that arrive while a key is being computed take that computation's value (a
        per-key `_Flight`, as in `resolve`), also when it is too big to keep: an over-cap value
        is computed once per burst of racing requests, not once per waiter. When the
        computation fails, its waiters try again.

        `heavy`: the computation runs in a `heavy_slot()`; the CPU work of the Reports
        endpoints happens in memoized computations, so this is where they are throttled.
        Default: the resolutions that decode (records); computations of SQL-backed ones (plain
        and fact-backed chains: DuckDB and Arrow, which release the GIL) take no slot
        (PLAN 3.7), except where a caller says so (the Players table: Python per opponent),
        and the plain Next Actions table's decode fallback takes one itself (nobody holding a
        slot waits for that table). A cached value is returned without a slot, and a request
        waiting for another request's computation of the same key holds no slot (the
        endpoints call this outside any slot). As in `resolve`, the computing request takes
        its slot *before* it registers the flight, so a flight always belongs to a request
        that is already running. Nested keys (Next / Faced / Sizing / Players tables) of a
        decoding resolution are only computed inside a heavy computation, whose slot is
        re-entrant. `case_ids_arrow` is also built outside any slot (hand list, graph) and is
        cheap: it takes none."""
        if heavy is None:
            heavy = not self.sql
        slot = heavy_slot if heavy else nullcontext
        while True:
            with self.lock:
                if key in self.tables:
                    return self.tables[key]
                flight = self._flights.get(key)
            if flight is not None:          # someone is computing it: wait without a slot
                flight.done.wait()
                if flight.ok:
                    return flight.result
                continue                    # that computation failed: try again
            with slot():
                with self.lock:
                    if key in self.tables:
                        return self.tables[key]
                    flight = self._flights.get(key)
                    owner = flight is None
                    if owner:
                        flight = self._flights[key] = _Flight()
                if not owner:
                    continue                # lost the race while taking the slot: wait
                try:
                    value = fn()
                    nbytes = size(value) if size is not None else 1024
                    if nbytes <= max_bytes:
                        with self.lock:
                            self.tables[key] = value
                            self.table_bytes += nbytes
                        if nbytes > (1 << 20):
                            _CACHE.trim()
                    flight.result, flight.ok = value, True
                    return value
                finally:
                    with self.lock:
                        if self._flights.get(key) is flight:
                            del self._flights[key]
                    flight.done.set()

    def approx_bytes(self) -> int:
        recs = 0 if self.sql else len(self.hands)
        return recs * REC_BYTES + self.blob_bytes + self.table_bytes + 4096


_D = "CAST({} AS DOUBLE)"
# Rake Paid is everything the site kept (as Hand2Note shows it): the jackpot fee OHM
# stores apart is part of it (app/money.py rake_columns: rake + jackpot = H2N's rake)
_RAKE = "COALESCE(hp.rake, 0) + COALESCE(hp.jackpot, 0)"
_RAKE_BB = "COALESCE(hp.rake_bb, 0) + COALESCE(hp.jackpot_bb, 0)"
# Won: a tournament row's result is in chips (won_chips; its money columns are 0), a cash
# row's won_chips is NULL: the same per-row float as before for cash.
_WON_ANY = "COALESCE(hp.won_chips, hp.won, 0)"
# Won EV in money (chips for a tournament row): the stored all-in EV in bb times the main blind
_EV = "COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) * h.bb_amount"


def h2n_bb(amount: str) -> str:
    """SQL of a per-hand amount in big blinds for the reports. Hand2Note shows a Win Rate of
    "13" where the exact value is the rounding midpoint 12.5 over four hands.
    The SQL divides the amount by the main blind cast to
    FLOAT (the rake and the all-in EV the same), so $0.03 at $0.02 is 1.5000000335 bb, not 1.5;
    that Win Rate becomes 12.5000003 and rounds to the "13" shown. 0 without a main blind
    (hand_players' bb columns are 0 there too)."""
    return (f"CASE WHEN h.bb_amount > 0 THEN CAST({amount} AS DOUBLE) / "
            "CAST(CAST(h.bb_amount AS FLOAT) AS DOUBLE) ELSE 0.0 END")


def h2n_ap_bb(put: str) -> str:
    """SQL of the Reports' Action Profit (bb) of one of the row's player's own actions, `put`
    = SQL of the chips he had put in before it (bb): spots.report_ap (the money amount kept
    to the cent, whole chips on a tournament row, half to even; / the main blind cast to FLOAT)."""
    unit = "(CASE WHEN COALESCE(hp.is_tournament, FALSE) THEN 1.0 ELSE 100.0 END)"
    return (f"CASE WHEN h.bb_amount > 0 THEN round_even(round((CAST({_EV} AS DOUBLE) + "
            f"({put}) * h.bb_amount) * {unit}, 6), 0) / {unit} / "
            f"CAST(CAST(h.bb_amount AS FLOAT) AS DOUBLE) ELSE ({put}) END")


WON_BB = h2n_bb(_WON_ANY)
EV_BB = h2n_bb(_EV)
RAKE_BB = h2n_bb(_RAKE)
_COLS = f"""h.id, {_D.format(_WON_ANY)}, {WON_BB}, {EV_BB}, {_D.format(_EV)},
           {_D.format(_RAKE)}, COALESCE(hp.went_to_showdown, FALSE),
           COALESCE(hp.is_winner, FALSE), {POS_SQL}, {STACK_BB_SQL}, h.played_at,
           h.stakes, {_D.format("h.bb_amount")}, h.game_mode, h.table_size, hp.card1, hp.card2,
           hp.hv_flop, hp.hv_turn, hp.hv_river,
           COALESCE(hp.h2n_pre_opp, 0), COALESCE(hp.h2n_pre_case, 0),
           COALESCE(hp.h2n_post_opp, 0), COALESCE(hp.h2n_post_case, 0),
           {RAKE_BB}, h.table_name,
           COALESCE(hp.h2n_ag_br, 0), COALESCE(hp.h2n_ag_c, 0), h.site_id,
           {_D.format(LIMIT_BB_SQL)}, COALESCE(hp.saw_flop, FALSE)"""
# Money columns are DECIMAL: CAST(... AS DOUBLE) is the same float as Python's float(Decimal)
# (exact int64 / power of ten, rounded once; the EV product is cast after the exact DECIMAL
# product), without one Decimal object per value.
_SELECT = f"SELECT {_COLS} {_FROM}"
# The target's session type only (app/session_scope.py: cash or tournament, never mixed)
_BASE_WHERE = "{player} AND h.workspace_id = ? AND {scope} AND COALESCE(hp.h2n_valid, TRUE)"


def base_where(target: Target, workspace_id: int) -> tuple[str, list]:
    """The target's H2N-valid rows of its session type in the workspace: (SQL over `_FROM`,
    params)."""
    return (_BASE_WHERE.format(player=target.pred("hp.player_id"), scope=target.hp_scope("hp")),
            [target.param, workspace_id])
# Hands in insertion order: the per-hand float sums are sequential in this order, so they are
# the same on every request (a parallel scan without ORDER BY may return rows in any order).
ORDER = " ORDER BY h.rowid"

_intern = sys.intern


def _istr(s):
    return None if s is None else _intern(s)


def _rec(r, case: bool = True, hit=None) -> HandRec:
    return HandRec(
        hid=r[0], case=case, hit=hit, won=r[1], won_bb=r[2], ev_bb=r[3], ev=r[4],
        rake=r[5], sd=bool(r[6]), win=bool(r[7]), pos=_istr(r[8]),
        stack_bb=r[9], played_at=r[10], stakes=_istr(r[11]),
        bb_amount=r[12] if r[12] is not None else 0.0, mode=_istr(r[13] or ""), tsize=r[14],
        card1=_istr(r[15]), card2=_istr(r[16]), hv_flop=r[17], hv_turn=r[18], hv_river=r[19],
        pre_opp=int(r[20]), pre_case=int(r[21]), post_opp=int(r[22]), post_case=int(r[23]),
        rake_bb=r[24], table=_istr(r[25]), ag_br=int(r[26]), ag_c=int(r[27]), site=r[28],
        limit_bb=r[29] if r[29] is not None else 0.0, saw_flop=r[30],
    )


_reg_names = itertools.count()


def register_ids(db, ids) -> str:
    """Register `ids` (list or Arrow string array) as a one-column (`id`) relation on `db`;
    returns its name. Valid on that cursor only."""
    import pyarrow as pa
    arr = ids if isinstance(ids, pa.Array) else pa.array(ids, pa.string())
    name = f"_ohm_ids_{next(_reg_names)}"
    from app.duck import register
    register(db, name, pa.table({"id": arr}))
    return name


def case_ids(db, res: Resolution) -> list[str]:
    """Case hand ids of a resolution (SQL-backed: from SQL, in hand insertion order)."""
    if not res.sql:
        return [h.hid for h in res.hands if h.case]
    if not res.n_cases:
        return []
    from app.duck import fetch_arrow
    return fetch_arrow(db, f"SELECT h.id {res.from_sql} WHERE {res.where}{ORDER}",
                       res.params).column(0).to_pylist()


def case_filter(db, res: Resolution, col: str) -> tuple[str, list]:
    """(SQL predicate, params) selecting the case hands by the hand-id column `col`.

    SQL-backed resolutions: a subquery with the chain's own FROM / WHERE (no ids leave
    DuckDB). Other spot chains: the case ids as an Arrow relation registered on `db` (built
    once per resolution)."""
    if res.sql:
        if not res.n_cases:
            return "FALSE", []
        return f"{col} IN (SELECT h.id {res.from_sql} WHERE {res.where})", list(res.params)
    import pyarrow as pa
    arr = res.memo(("case_ids_arrow",),
                   lambda: pa.array([h.hid for h in res.hands if h.case], pa.string()),
                   size=lambda a: a.nbytes + 1024, heavy=False)
    if not len(arr):
        return "FALSE", []
    return f"{col} IN (SELECT id FROM {register_ids(db, arr)})", []


def case_row_filter(db, res: Resolution, col: str, pcol: str = "hp.player_id"
                    ) -> tuple[str, list]:
    """`case_filter` for the consumers that list the target's own rows (hand list, graph,
    export): by hand id `col` and, for a target of several players (an alias), by the row's
    player `pcol` too, since one of an alias's accounts may be a case of a hand another of them
    sat in without being one. Same as `case_filter` for one player."""
    t = res.target
    if t is None or len(t.ids) <= 1:
        return case_filter(db, res, col)
    if not res.n_cases:
        return "FALSE", []
    if res.sql:
        return (f"({col}, {pcol}) IN (SELECT h.id, hp.player_id {res.from_sql} "
                f"WHERE {res.where})", list(res.params))
    import pyarrow as pa
    cases = [h for h in res.hands if h.case]
    tbl = res.memo(("case_rows_arrow",),
                   lambda: pa.table({"id": pa.array([h.hid for h in cases], pa.string()),
                                     "pid": pa.array([h.pid for h in cases], pa.int32())}),
                   size=lambda tb: tb.nbytes + 1024, heavy=False)
    name = f"_ohm_rows_{next(_reg_names)}"
    from app.duck import register
    register(db, name, tbl)
    return f"({col}, {pcol}) IN (SELECT id, pid FROM {name})", []


def case_rows_join(db, res: Resolution, col: str = "hp.hand_id") -> tuple[str, list]:
    """(JOIN clause, params) keeping the rows of the hands in `col` once per case row of the
    resolution: the other players of a hand two of an alias's accounts are both cases of
    count twice, as Hand2Note counts a hand's opponents once per report row. Only for targets of
    several players (one player: `case_filter`, one case row per hand). Place it before the
    WHERE; its params come first."""
    if res.sql:
        return (f" JOIN (SELECT h.id AS cid {res.from_sql} WHERE {res.where}) cr "
                f"ON cr.cid = {col}", list(res.params))
    import pyarrow as pa
    arr = res.memo(("case_ids_rows",),
                   lambda: pa.array([h.hid for h in res.hands if h.case], pa.string()),
                   size=lambda a: a.nbytes + 1024, heavy=False)
    return f" JOIN {register_ids(db, arr)} cr ON cr.id = {col}", []


def iter_records(db, res: Resolution, chunk: int = 20_000):
    """The case hands as HandRec lists (SQL-backed resolutions: fetched in chunks, never kept,
    without hit facts)."""
    if not res.sql:
        yield [h for h in res.hands if h.case]
        return
    if not res.n_cases:
        return
    cur = db.cursor()   # own cursor: callers run other queries on `db` between chunks
    try:
        cur.execute(f"SELECT {_COLS} {res.from_sql} WHERE {res.where}{ORDER}", res.params)
        while True:
            rows = cur.fetchmany(chunk)
            if not rows:
                break
            yield [_rec(r) for r in rows]
    finally:
        cur.close()


class CaseRec:
    """The facts of one case hand that `split.Acc.add` and the Next / Faced tables read (plain
    chains: built per chunk, never kept). Same values as the matching HandRec fields."""

    __slots__ = ("hid", "won", "won_bb", "ev_bb", "ev", "rake", "sd", "win", "pre_opp",
                 "pre_case", "post_case", "rake_bb", "post_opp", "ag_br", "ag_c", "hv_flop",
                 "hv_turn", "hv_river", "saw_flop", "pid", "bb_amount", "chips")
    hit = None   # plain chains have no hit point

    def __init__(self, hid, won, won_bb, ev_bb, ev, rake, sd, win, pre_opp, pre_case,
                 post_case, rake_bb, post_opp, ag_br, ag_c, hv_flop, hv_turn, hv_river,
                 saw_flop, pid=None, bb_amount=0.0, chips=False):
        self.pid = pid   # the row's player (an alias's rows: its seat in the decoded hand)
        self.bb_amount = bb_amount   # the main blind (Action Profit: spots.report_ap)
        self.chips = chips           # a tournament row (Action Profit in whole chips)
        self.hid = hid
        self.won = won
        self.won_bb = won_bb
        self.ev_bb = ev_bb
        self.ev = ev
        self.rake = rake
        self.sd = sd
        self.win = win
        self.saw_flop = saw_flop
        self.pre_opp = pre_opp
        self.pre_case = pre_case
        self.post_case = post_case
        self.rake_bb = rake_bb
        self.post_opp = post_opp
        self.ag_br = ag_br
        self.ag_c = ag_c
        self.hv_flop = hv_flop
        self.hv_turn = hv_turn
        self.hv_river = hv_river


# CaseRec fields, then the hand's stored sequence blob (the one hand_players row carrying it,
# app/h2n/CONTRACT.md), in one query.
_SEQ_SELECT = f"""SELECT h.id, {_D.format(_WON_ANY)}, {WON_BB}, {EV_BB}, {_D.format(_EV)},
           {_D.format(_RAKE)}, COALESCE(hp.went_to_showdown, FALSE),
           COALESCE(hp.is_winner, FALSE), COALESCE(hp.h2n_pre_opp, 0),
           COALESCE(hp.h2n_pre_case, 0), COALESCE(hp.h2n_post_case, 0),
           {RAKE_BB}, COALESCE(hp.h2n_post_opp, 0),
           COALESCE(hp.h2n_ag_br, 0), COALESCE(hp.h2n_ag_c, 0), hp.hv_flop, hp.hv_turn,
           hp.hv_river, COALESCE(hp.saw_flop, FALSE), sq.h2n_seq, h.rowid,
           hp.player_id, {_D.format("h.bb_amount")},
           COALESCE(hp.is_tournament, FALSE) {_FROM}
    LEFT JOIN hand_players sq ON sq.hand_id = hp.hand_id AND sq.workspace_id = hp.workspace_id
        AND sq.h2n_seq IS NOT NULL"""


def iter_case_seqs(db, res: Resolution, chunk: int = 8192, mark: list | None = None,
                   extra: tuple[str, list] = ("", [])):
    """Plain chains: the case hands as (CaseRec list, {hand id: stored blob or None}) chunks in
    hand order, from one query (nothing is kept on the resolution).

    `mark` ([int]): receives the highest hands.rowid read (the extension watermark of a table
    built from these chunks). `extra`: more SQL conditions (leading " AND ") and their params."""
    if not res.plain:
        raise PlainResolutionError("iter_case_seqs is for plain resolutions")
    if not res.n_cases:
        return
    cur = db.cursor()   # own cursor: callers run other queries on `db` between chunks
    try:
        cur.execute(f"{_SEQ_SELECT} WHERE {res.where}{extra[0]}{ORDER}", [*res.params, *extra[1]])
        while True:
            rows = cur.fetchmany(chunk)
            if not rows:
                break
            if mark is not None:
                mark[0] = max(mark[0], rows[-1][20])   # rows come in rowid order
            yield ([CaseRec(*r[:19], pid=r[21], bb_amount=r[22] or 0.0, chips=bool(r[23]))
                    for r in rows], {r[0]: r[19] for r in rows})
    finally:
        cur.close()


def opponent_recs(db, workspace_id: int, ids: list[str], player
                  ) -> list[tuple[int, str, HandRec]]:
    """(player id, username, record) of every other player dealt in to the given hands
    (H2N-valid rows only, as the opponent's own Reports page would count them). `player`: a
    player id or a `Target` (an alias: players outside it)."""
    t = player if isinstance(player, Target) else Target.player(player)
    out: list[tuple[int, str, HandRec]] = []
    for i in range(0, len(ids), 5000):
        chunk = ids[i:i + 5000]
        for r in db.execute(
            f"SELECT hp.player_id, p.username, {_COLS} {_FROM} "
            "JOIN players p ON p.id = hp.player_id "
            f"WHERE h.workspace_id = ? AND {t.not_pred('hp.player_id')} "
            "AND COALESCE(hp.h2n_valid, TRUE) "
            "AND hp.hand_id IN (SELECT UNNEST(?::VARCHAR[]))",
            [workspace_id, t.param, chunk],
        ).fetchall():
            out.append((int(r[0]), r[1], _rec(r[2:])))
    return out


def fetch_seqs(db, workspace_id: int, ids: list[str]) -> dict[str, bytes]:
    """Stored sequence blobs of the given hands (one row per hand carries it)."""
    out: dict[str, bytes] = {}
    if not ids:
        return out
    name = register_ids(db, ids)
    try:
        for hid, blob in db.execute(
            "SELECT hand_id, h2n_seq FROM hand_players "
            f"WHERE workspace_id = ? AND h2n_seq IS NOT NULL AND hand_id IN (SELECT id FROM {name})",
            [workspace_id],
        ).fetchall():
            out[hid] = bytes(blob)
    finally:
        db.unregister(name)
    return out


class SeqSource:
    """Decoded sequences of a resolution's hands (stored blob, else raw_text replay)."""

    def __init__(self, db, workspace_id: int, blobs: dict[str, bytes | None]):
        self.db = db
        self.workspace_id = workspace_id
        self.blobs = blobs
        self._replayed: dict[str, Any] = {}

    def prefetch_missing(self, ids: list[str]) -> None:
        missing = [h for h in ids if self.blobs.get(h) is None and h not in self._replayed]
        if not missing:
            return
        from app.h2n.replay import replay
        raw = _fetch_raw(self.db, self.workspace_id, missing)
        for hid in missing:
            seq = None
            src = raw.get(hid)
            if src and src[0]:
                try:
                    seq = replay(src[0], int(src[1]))
                except Exception:
                    log.warning("reports replay failed for hand %s", hid, exc_info=True)
            self._replayed[hid] = seq

    def get(self, hid: str):
        blob = self.blobs.get(hid)
        if blob is not None:
            seq = decode_sequence(blob)
            if seq is not None:
                return seq
        if hid not in self._replayed:
            self.prefetch_missing([hid])
        return self._replayed.get(hid)


def target_player(db, workspace_id: int, player=None, alias_id: int | None = None,
                  session: str | None = None, player_ids=None) -> Target | None:
    """The report target (app/targets.py): an alias, a multi-select (`player_ids`), a player
    id (404 when unknown), a `Target`, or None = the active hero (None without one), of the
    session type `session` (None: a `Target` keeps its own, else cash)."""
    return as_target(db, workspace_id, player, alias_id, session, player_ids)


class _LineRecorder:
    """Notes the line's code per row for the per-line result cache (`line_sets`): the rowids
    where it is an opportunity (`opp`, when the rows cover every possible one) and a case."""

    __slots__ = ("d", "opp", "case")

    def __init__(self, d, with_opp: bool):
        self.d = d
        self.opp: list[int] | None = [] if with_opp else None
        self.case: list[int] = []

    def evaluate(self, seq, p: int, rowid: int):
        code, hit = spots.evaluate_code(self.d, seq, p)
        if code and hit is not None:     # what evaluate_spot treats as a match
            if self.opp is not None:
                self.opp.append(rowid)
            if code & CASE:
                self.case.append(rowid)
        return code, hit

    def unknown(self, rowid: int) -> None:
        """A row whose line code is not known (no sequence, an evaluation error): kept in both
        sets, so a chain restricted to them still reads (and counts) it."""
        if self.opp is not None and (not self.opp or self.opp[-1] != rowid):
            self.opp.append(rowid)
        if not self.case or self.case[-1] != rowid:
            self.case.append(rowid)


class _KnownLines:
    """The per-line result cache (`line_sets`) around one spot-chain computation.

    Lookup: each line step with a fresh cached set restricts the rows to it (`sql`: a rowid
    semi-join on a relation registered on `db`, dropped by `release`), the line's opportunities
    or its cases, whichever the chain needs of it (`line_modes`).

    Recording (`recorder`, then `store`): only when the rows are exactly the player's hands
    passing one line's own prefilter: the first spot step is the chain's only line step, no
    plain or row step narrows the rows (`record_ok`) and no cached set was used. A line that
    must be a case was read on its case prefilter only, so only its cases are recorded."""

    def __init__(self, db, workspace_id: int, target: Target, chain: list[_Step],
                 steps: list[_Step], record_ok: bool):
        self.db = db
        self.sql = ""
        self.names: list[str] = []
        self.recorder: _LineRecorder | None = None
        modes = line_modes(chain)
        if not modes or get_rebuild_status().get("active"):
            return
        import pyarrow as pa
        from app.duck import register
        self.gen = data_generation.current()          # read before computing
        self.version = _version(db, workspace_id)
        for i, need_case in modes:
            key = (workspace_id, target, line_key(spots.compile_line(chain[i].dsl)))
            ent = line_sets.CACHE.get(key, self.gen, self.version)
            arr = None if ent is None else (ent.case if need_case else ent.opp)
            if arr is None:
                continue
            name = f"_ohm_line_{next(_reg_names)}"
            register(db, name, pa.table({"r": arr}))
            self.names.append(name)
            self.sql += f" AND h.rowid IN (SELECT r FROM {name})"
        if record_ok and not self.names and len(modes) == 1 and steps[0].k == "line":
            d = spots.compile_line(steps[0].dsl)
            self.key = (workspace_id, target, line_key(d))
            self.recorder = _LineRecorder(d, with_opp=not modes[0][1])

    def release(self) -> None:
        for name in self.names:
            self.db.unregister(name)
        self.names = []

    def store(self) -> None:
        rec = self.recorder
        if rec is None:
            return
        import pyarrow as pa
        opp = None if rec.opp is None else pa.array(rec.opp, pa.int64())
        line_sets.CACHE.put(self.key, line_sets.LineSet(
            self.gen, self.version, opp, pa.array(rec.case, pa.int64())))


def _compute(db, workspace_id: int, target: Target | None, chain: list[_Step],
             day_start: int = 0) -> Resolution:
    if target is not None and not isinstance(target, Target):
        target = Target.player(target)      # a player id (tests, internal callers)
    ctx = chain_ctx(chain)
    steps = spot_steps(chain)
    res = Resolution(workspace_id, target, None, chain, ctx, bool(steps), 0, day_start=day_start)
    if target is None:
        return res
    res.names = target_usernames(db, target)
    res.username = res.names[target.ids[0]] if target.ids and target.ids[0] in res.names \
        else next(iter(res.names.values()), None)
    hero = get_hero_player_id(db, workspace_id)
    # No user for the hero's own reports, nor for an alias holding his account (as the General
    # screen and the stat popups: no vs-user numbers for that alias at all)
    if hero is not None and hero not in target.ids:
        urow = db.execute("SELECT username FROM players WHERE id = ?", [hero]).fetchone()
        res.user = urow[0] if urow else None
    bsql, base = base_where(target, workspace_id)
    res.total_hands = int(db.execute(f"SELECT COUNT(*) {_FROM} WHERE {bsql}",
                                     base).fetchone()[0])
    psql, pparams = plain_sql(chain, day_start,
                              class_rules(db) if any(st.k == "vs" for st in chain) else None)
    bits = _row_bits_sql(chain)
    res.where = bsql + psql + bits + _line_sql(chain)
    res.params = [*base, *pparams]
    if not steps:
        res.n_cases = res.total_hands if res.where == bsql else int(db.execute(
            f"SELECT COUNT(*) {_FROM} WHERE {res.where}", res.params).fetchone()[0])
        res.hands = PlainCases(res.n_cases)
        res.rowid_snap = _rowid_snapshot(db)
        return res
    plan = fact_plan.plan(chain)
    if plan is not None and res.username is not None and _facts_resolution(db, res, plan):
        return res
    res.where += fact_plan.decode_prefilter(chain)
    known = _KnownLines(db, workspace_id, target, chain, steps,
                        record_ok=res.username is not None and not psql and not bits)
    try:
        rows = db.execute(f"{_SELECT_ROWID} WHERE {res.where}{known.sql}{ORDER}",
                          res.params).fetchall()
    finally:
        known.release()
    res.rowid_snap = _rowid_snapshot(db)
    # Next / Faced tables are filled here from the sequence decoded for the spot step
    # (same evaluators, same hand order as split.action_table), so no tab decodes it again.
    from app.reports import split as split_mod
    fill = split_mod.table_fillers(ctx) if res.username else {}
    extra = {"record": known.recorder} if known.recorder is not None else {}
    with heavy_slot():   # re-entrant: `resolve` took it already unless the chain has a plan
        out, blobs, failed, fill, top = _evaluate(db, res, rows, steps, fill, **extra)
    known.store()
    res.replay_failed = failed
    res.max_rowid = top
    res.hands = out
    res.n_cases = sum(1 for h in out if h.case)
    res.blobs = blobs
    res.blob_bytes = sum(len(b) + 120 if b is not None else 120 for b in res.blobs.values())
    for which, (_cands, _ev, table) in fill.items():
        res.tables[("table", which)] = table
        res.table_bytes += 600 * len(table) + 1024
    return res


_SELECT_ROWID = f"SELECT {_COLS}, h.rowid, hp.player_id {_FROM}"   # rowid: column _ROWID
_ROWID = 31
_PID = 32   # the row's player (an alias's rows belong to several)


def _facts_resolution(db, res: Resolution, plan) -> bool:
    """Make `res` (its `where` / `params` = the player's rows passing the plain steps and row
    bits) a fact-backed resolution of `plan` (app.reports.fact_plan): counts only. False when
    a candidate row lacks a stored fact the views read: the caller decodes."""
    missing, n_opps, n_cases = db.execute(
        fact_plan.counts_sql(plan, _FROM, res.where), res.params).fetchone()
    if missing:
        return False
    base = res.where
    res.facts = plan
    res.from_sql = _FROM + plan.join
    res.where = f"{base} AND {plan.case}"
    res.opp_where = f"{base} AND {plan.opp}"
    res.n_opps, res.n_cases = int(n_opps), int(n_cases)
    res.hands = PlainCases(res.n_opps)
    res.rowid_snap = _rowid_snapshot(db)
    return True


def _evaluate(db, res: Resolution, rows: list, steps: list[_Step], fill: dict, on_rec=None,
              record=None):
    """The spot records of `rows` (`_SELECT_ROWID` rows of the player, hand order): (records,
    {hand id: blob} of the records, replay failures, `fill` (emptied when a table fill
    failed), highest rowid read). Case records are added to the `fill` tables
    (split.table_fillers) in hand order; `on_rec(record, sequence)` sees every record in hand
    order while its sequence is decoded (no sequence outlives its hand).

    `record` (a `_LineRecorder`; the first spot step is a line): the line is evaluated by it,
    which notes the line's code per row, then the steps after it from its result (the same
    as `evaluate_spot` over all steps)."""
    from app.reports import split as split_mod
    ids = [r[0] for r in rows]
    stored = fetch_seqs(db, res.workspace_id, ids)
    blobs = {h: stored.get(h) for h in ids}
    src = SeqSource(db, res.workspace_id, blobs)
    src.prefetch_missing(ids)
    names = res.names
    name = res.username
    user = res.user
    chips = res.target is not None and res.target.session != "cash"
    out: list[HandRec] = []
    failed = 0
    for r in rows:
        seq = src.get(r[0])
        if seq is None:
            if record is not None:
                record.unknown(r[_ROWID])
            failed += 1
            continue
        p = seq.index.get(names.get(r[_PID], name) if len(names) > 1 else name)
        if p is None:
            continue
        try:
            if record is None:
                code, hit = evaluate_spot(seq, p, steps)
            else:
                lcode, lhit = record.evaluate(seq, p, r[_ROWID])
                code, hit = (evaluate_spot(seq, p, steps[1:], (lcode, lhit))
                             if lcode and lhit is not None else (0, None))
        except Exception:
            log.warning("reports spot evaluation failed for hand %s", r[0], exc_info=True)
            if record is not None:
                record.unknown(r[_ROWID])
            failed += 1
            continue
        if not code:
            continue
        rec = _rec(r, bool(code & CASE), hit)
        if len(names) > 1:
            rec.pid = r[_PID]
        a = seq.streets[hit[0]][hit[1]]
        rec.hit_eff = a.eff
        rec.hit_hero = a.actor == p
        rec.pot = pot_at_bb(seq, hit)
        rec.chips = chips
        ui = seq.index.get(user) if user is not None else None
        if ui == p:            # an alias's row of the user himself: nothing is vs. the user
            ui = None
        if a.actor == p:
            rec.ap = (0.0 if a.eff == spots.FOLD else
                      spots.report_ap(rec.ev, spots.committed_bb(seq, p, hit), rec.bb_amount,
                                      chips))
            if ui is not None:
                rec.vs = spots.vs_user_hit(seq, hit, ui, p)
        elif rec.case:
            rec.ap_next = spots.next_own_ap(seq, p, hit, rec.ev, rec.bb_amount, chips)
        out.append(rec)
        if on_rec is not None:
            on_rec(rec, seq)
        if fill and rec.case:
            try:
                split_mod.fill_tables(fill, seq, p, rec, ui)
            except Exception:  # the lazy path recomputes (and reports) it
                log.warning("reports table fill failed for hand %s", r[0], exc_info=True)
                fill = {}
    top = rows[-1][_ROWID] if rows else -1
    return out, {h.hid: blobs.get(h.hid) for h in out}, failed, fill, top


# ── incremental extension ────────────────────────────────────────────────


# The appended hands of an extension, as a condition (a list parameter: the plain path reads
# through its own cursor, which can't see a relation registered on `db`).
#
# `h.rowid > watermark` relies on hands.rowid only growing between resets. DuckDB numbers rows
# by position and a checkpoint may vacuum deleted rows, which renumbers the rows after them;
# today that never happens to `hands` because DuckDB (1.4) skips checkpoint vacuum on tables
# with an index and `hands` keeps uq_hands_workspace_id (db.py). Deletes are resets anyway, but
# a vacuum checkpointed later could move appended hands below a watermark taken in between.
# `_rowids_kept` checks the snapshot every extension relies on, so if the index ever goes,
# extensions fall back to a full compute instead of missing hands
# (test_perf_incremental_review checks both the index and this fallback).
_NEW_IDS = " AND h.rowid > ? AND h.id IN (SELECT UNNEST(?::VARCHAR[]))"


def _rowid_snapshot(db) -> tuple[int, int]:
    """(highest rowid, row count) of the whole hands table, read after a resolution's rows (so
    its watermarks are at most the highest rowid)."""
    top, n = db.execute("SELECT MAX(rowid), COUNT(*) FROM hands").fetchone()
    return (-1 if top is None else int(top), int(n))


def _rowids_kept(db, snap: tuple) -> bool:
    """True when no hands row moved to or below `snap`'s highest rowid since the snapshot: the
    same rows still sit there (appends only take higher rowids), so a watermark at or below it
    still separates the rows read from the appended ones. False after a renumbering vacuum
    (or an unreported delete): the caller recomputes. Read after the extension's own reads."""
    if not snap:
        return False
    top, n = snap
    return int(db.execute("SELECT COUNT(*) FROM hands WHERE rowid <= ?",
                          [top]).fetchone()[0]) == n


def _extend(db, base: Resolution, ids: list[str], day_start: int) -> Resolution | None:
    """`base` extended with the appended hands `ids` (module docstring), as a new Resolution
    (requests still reading `base` keep a consistent object). None: recompute instead."""
    if base.target is None or base.username is None:
        return None
    if base.plain:
        return _extend_plain(db, base, ids, day_start)
    if base.facts is not None:   # counts only: recount (the views aggregate in SQL again)
        return _compute(db, base.workspace_id, base.target, base.chain, day_start)
    from app.reports import split as split_mod
    res = Resolution(base.workspace_id, base.target, base.username, base.chain, base.ctx,
                     True, 0, day_start=day_start)
    res.user = base.user
    res.names = base.names
    res.where, res.params = base.where, list(base.params)
    with base.lock:
        tables = dict(base.tables)
    bsql, bparams = base_where(base.target, base.workspace_id)
    res.total_hands = int(db.execute(f"SELECT COUNT(*) {_FROM} WHERE {bsql}",
                                     bparams).fetchone()[0])
    rows = db.execute(f"{_SELECT_ROWID} WHERE {res.where}{_NEW_IDS}{ORDER}",
                      [*res.params, base.max_rowid, list(dict.fromkeys(ids))]).fetchall()
    if not _rowids_kept(db, base.rowid_snap) or base.max_rowid > base.rowid_snap[0]:
        return None   # the watermark may no longer separate old and new rows: recompute
    res.rowid_snap = _rowid_snapshot(db)
    # Next / Faced tables: the base's, copied, take the new case hands (same evaluators and hand
    # order as a full compute). A table the base doesn't have is computed lazily as usual.
    fill = {}
    fillers = split_mod.table_fillers(base.ctx)
    for which, (cands, ev, _empty) in fillers.items():
        old = tables.get(("table", which))
        if old is not None:
            fill[which] = (cands, ev, split_mod.copy_table(old))
    for which in ("next", "faced"):   # no candidates at this hit point: always empty
        if which not in fillers and ("table", which) in tables:
            res.tables[("table", which)] = tables[("table", which)]
            res.table_bytes += 1024
    sizing = tables.get(("sizing",))
    sizer = split_mod.sizing_extender(base, sizing) if sizing is not None else None
    with heavy_slot():
        out, blobs, failed, fill, top = _evaluate(db, res, rows, spot_steps(base.chain), fill,
                                                  on_rec=sizer[0] if sizer else None)
    res.hands = [*base.hands, *out]
    res.n_cases = base.n_cases + sum(1 for h in out if h.case)
    res.replay_failed = base.replay_failed + failed
    res.max_rowid = max(base.max_rowid, top)
    res.blobs = {**base.blobs, **blobs}
    res.blob_bytes = base.blob_bytes + sum(len(b) + 120 if b is not None else 120
                                           for b in blobs.values())
    for which, (_cands, _ev, table) in fill.items():
        res.tables[("table", which)] = table
        res.table_bytes += 600 * len(table) + 1024
    if sizer is not None:
        ext = sizer[1](res)
        if ext is not None:
            res.tables[("sizing",)] = ext
            res.table_bytes += 600 * len(ext[1]) + 1024
    return res


def _extend_plain(db, base: Resolution, ids: list[str], day_start: int) -> Resolution:
    """Plain chains: recount (two COUNT queries) and extend the base's Next / Faced tables
    with the new case hands after each table's own rowid mark."""
    from app.reports import split as split_mod
    res = _compute(db, base.workspace_id, base.target, base.chain, day_start)
    with base.lock:
        tables = {k: v for k, v in base.tables.items() if k[0] == "table"}
        marks = dict(base.table_marks)
        sizing = base.tables.get(("sizing",))
    # A mark above the base's snapshot (a table built later, after an unreported commit) can't
    # be checked: that table is recomputed lazily.
    marks = {w: m for w, m in marks.items() if m <= (base.rowid_snap or (-1,))[0]}
    if sizing is not None:   # plain chains have no hit point: never any bucket
        res.tables[("sizing",)] = sizing
        res.table_bytes += 1024
    if not tables or not res.n_cases:
        return res
    new = list(dict.fromkeys(ids))
    for (_t, which), old in tables.items():
        if which not in marks:
            if not split_mod._candidates(res.ctx, which)[0]:   # always empty: keep it
                res.tables[("table", which)] = old
                res.table_bytes += 1024
            continue
        mark = [marks[which]]
        table = split_mod.copy_table(old)
        split_mod.add_case_seqs(db, res, which, table, iter_case_seqs(
            db, res, mark=mark, extra=(_NEW_IDS, [marks[which], new])))
        res.tables[("table", which)] = table
        res.table_marks[which] = mark[0]
        res.table_bytes += 600 * len(table) + 1024
    if marks and not _rowids_kept(db, base.rowid_snap):
        return None   # a renumbering vacuum moved rows below the marks: recompute
    return res


# ── cache ────────────────────────────────────────────────────────────────


class _LRU:
    """LRU of resolutions, bounded by entry count and by their estimated resident bytes
    (`Resolution.approx_bytes`: records, blobs and cached tables). An entry over the whole
    budget is not kept (callers waiting on the same computation still get it)."""

    def __init__(self, capacity: int, max_bytes: int):
        self.capacity = capacity
        self.max_bytes = max_bytes
        self._d: OrderedDict = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            v = self._d.get(key)
            if v is not None:
                self._d.move_to_end(key)
            return v

    def put(self, key, value) -> None:
        with self._lock:
            self._d[key] = value
            self._d.move_to_end(key)
            self._trim()

    def trim(self) -> None:
        with self._lock:
            self._trim()

    def _trim(self) -> None:
        total = sum(v.approx_bytes() for v in self._d.values())
        while self._d and (len(self._d) > self.capacity or total > self.max_bytes):
            _k, v = self._d.popitem(last=False)
            total -= v.approx_bytes()

    def nbytes(self) -> int:
        with self._lock:
            return sum(v.approx_bytes() for v in self._d.values())

    def __len__(self) -> int:
        return len(self._d)

    def clear(self) -> None:
        with self._lock:
            self._d.clear()


CACHE_MAX_BYTES = 384 << 20
_CACHE = _LRU(32, CACHE_MAX_BYTES)
_inflight: dict = {}
_inflight_lock = threading.Lock()


def clear_cache() -> None:
    _CACHE.clear()
    line_sets.clear_cache()


# A reset (delete, clear, rebuild, restore, ...) drops the resolutions. Appends extend them on
# their next lookup (`resolve`); derived-data changes don't affect them.
data_generation.on_reset(clear_cache)


def bump_generation() -> None:
    """Reset after a write that changes hands / hand_players in place (drops resolutions)."""
    data_generation.bump()
    _CACHE.clear()


def _version(db, workspace_id: int) -> tuple:
    """(hand count, highest hand_players.id) of the workspace: catches a write that did not
    report itself to data_generation (e.g. tests inserting hands directly)."""
    n, top = db.execute(
        "SELECT (SELECT COUNT(*) FROM hands WHERE workspace_id = ?), "
        "(SELECT MAX(id) FROM hand_players WHERE workspace_id = ?)",
        [workspace_id, workspace_id]).fetchone()
    return (int(n), top)


def data_version(db, workspace_id: int) -> tuple:
    n, last = db.execute(
        "SELECT COUNT(*), MAX(imported_at) FROM hands WHERE workspace_id = ?", [workspace_id]
    ).fetchone()
    top = db.execute("SELECT MAX(id) FROM hand_players WHERE workspace_id = ?",
                     [workspace_id]).fetchone()[0]
    return (int(n), str(last), top, data_generation.current())


class _Flight:
    """One in-progress computation of a cache key; waiters take its result (`resolve`: None
    when the computation failed; `Resolution.memo`: `ok` False). On failure they try again."""

    __slots__ = ("done", "result", "ok")

    def __init__(self):
        self.done = threading.Event()
        self.result = None
        self.ok = False


def user_key(db, workspace_id: int, target) -> int | None:
    """The active hero when `target` is someone else, else None: part of every cache key of a
    resolution or of a response built on it. An opponent's resolution reads the hero
    (`Resolution.user`: Action Profit vs. User), and the hero changes with a hero edit
    (api/heroes.py, no data change) or an import that gives another account the most hands."""
    if target is None:
        return None
    ids = target.ids if isinstance(target, Target) else (target,)
    hero = get_hero_player_id(db, workspace_id)
    return None if hero in ids else hero


def resolve(db, workspace_id: int, player, chain: list[_Step],
            alias_id: int | None = None, session: str | None = None) -> Resolution:
    """Resolution of `chain` for the player (an id or an `app.targets.Target`, None = the
    workspace's active hero) or the alias `alias_id`, cached by the player set.

    Parallel requests for one key share one computation, also during a background rebuild
    (when nothing is cached because the data is changing). A cached resolution from an older
    data generation is extended with the hands appended since (`_extend`) when it can be;
    that runs on the same in-flight entry and throttle as a cold resolve.

    A cold spot-chain resolve that decodes (per-hand sequence decoding and evaluation) runs in
    a `heavy_slot()`: every caller (Reports endpoints, hand list, graph, export) is throttled
    here. The computing request takes the slot *before* it registers the in-flight entry, so
    an entry always belongs to a request that is already running; requests waiting for it
    hold no slot of their own. Plain chains resolve with two COUNT queries and fact-backed
    chains (`fact_plan.plan`) with one COUNT query: they take no slot (PLAN 3.7). When a
    fact-backed chain's facts turn out incomplete (a player without stored facts), `_compute`
    takes the slot itself before decoding, after the entry is registered; that can't deadlock
    because no caller resolves while holding a slot (the export builds its filters before
    taking one), so the slots it waits for are never held by its own waiters."""
    target = target_player(db, workspace_id, player, alias_id, session)
    chain = expand_last_session(db, workspace_id, target, chain)
    from app.app_settings import get_app_settings
    day_start = int(get_app_settings(db)["day_start_hour"])
    cacheable = not get_rebuild_status().get("active")
    key = (workspace_id, target, canonical(chain), day_start,
           user_key(db, workspace_id, target), chain_classes_key(db, chain))
    slot = heavy_slot if spot_steps(chain) and fact_plan.plan(chain) is None else nullcontext
    while True:
        gen = data_generation.current()
        if cacheable:
            hit = _CACHE.get(key)
            if hit is not None and hit.gen == gen and hit.version == _version(db, workspace_id):
                return hit
        with _inflight_lock:
            flight = _inflight.get(key)
        if flight is not None:            # someone is computing it: wait without a slot
            flight.done.wait()
            if flight.result is not None and (not cacheable or flight.result.gen >= gen):
                return flight.result
            continue                      # failed, or older than this request: look again
        with slot():
            with _inflight_lock:
                flight = _inflight.get(key)
                owner = flight is None
                if owner:
                    flight = _inflight[key] = _Flight()
            if not owner:
                continue                  # lost the race while taking the slot: leave it, wait
            try:
                hit = _fresh(db, workspace_id, target, chain, day_start, key, cacheable)
                flight.result = hit
                return hit
            finally:
                with _inflight_lock:
                    if _inflight.get(key) is flight:
                        del _inflight[key]
                flight.done.set()


def _fresh(db, workspace_id: int, target: Target | None, chain: list[_Step], day_start: int,
           key: tuple, cacheable: bool) -> Resolution:
    """The resolution at the current data generation (owner of the in-flight entry): cached,
    extended from an older cached one, or computed; stored when cacheable."""
    gen = data_generation.current()          # read before computing (module docstring)
    version = _version(db, workspace_id)
    base = _CACHE.get(key) if cacheable else None
    if base is not None and base.gen == gen and base.version == version:
        return base
    res = None
    # A `vs` step reads the classification, which moves without a hand changing (a derived
    # change, and an import's players pass reclassifies hands already in the resolution)
    if base is not None and base.gen < gen and not any(st.k == "vs" for st in chain):
        ids = data_generation.changes_since(base.gen, workspace_id)
        if ids is not None and not ids and version == base.version:
            base.gen = gen                   # no hand of this workspace changed: still valid
            return base
        if ids:
            try:
                res = _extend(db, base, ids, day_start)
            except Exception:
                log.warning("reports resolution extension failed; recomputing", exc_info=True)
                res = None
    if res is None:
        res = _compute(db, workspace_id, target, chain, day_start)
    res.gen, res.version = gen, version
    if cacheable:
        _CACHE.put(key, res)
    return res


def resolved_ids(db, workspace_id: int, player, chain: list[_Step]) -> list[str]:
    """Case hand ids of the chain (the hands a page lists / graphs)."""
    return case_ids(db, resolve(db, workspace_id, player, chain))


__all__ = [
    "Step", "ReportQuery", "CHAIN", "parse_chain", "resolve", "resolved_ids", "Resolution",
    "HandRec", "SeqSource", "plain_sql", "opponent_recs", "card_class", "card_class_sql", "CLASSES",
    "chain_ctx", "canonical", "clear_cache", "user_key", "POS_NAMES", "case_ids",
    "class_rules", "classes_key", "chain_classes_key", "class_ids_sql", "sql_marks_key",
    "case_filter", "case_row_filter", "case_rows_join", "iter_records",
    "iter_case_seqs", "CaseRec", "register_ids", "stakes_caption",
    "stack_caption", "target_player", "ROWS", "base_where", "Target", "h2n_bb", "WON_BB",
    "EV_BB", "RAKE_BB", "LIMIT_BB_SQL",
]
