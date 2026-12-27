"""The Field's bet-facts readers (docs/specs/FIELD.md §7, §8, §9, §14.6; contract
frontend/src/lib/opponents/types.ts `ResponsesResponse`, `AggressionResponse`, `ShowdownsResponse`,
`NameSizesResponse` and the types they hold).

    GET /api/field/responses    -> ResponsesResponse    Response to your bets (§7)
    GET /api/field/aggression   -> AggressionResponse   How they fight back (§8)
    GET /api/field/showdowns    -> ShowdownsResponse    What they show down (§9)
    GET /api/field/name-sizes   -> NameSizesResponse    What a name showed by size (§14.6)

Routes in app/api/field_bets.py. Every number is SQL over the stored bet facts (`hp_bets`,
`hp_bet_answers`, app/bet_facts.py, FIELD.md §6) joined to `hand_players` by id: no decode and no
heavy slot. Both bet tables are filtered by `workspace_id`; every joined `hand_players` row is
H2N-valid and of the target's session type (`Target.hp_scope`). The first three read the target's
hands of the filter (`field_cohorts.target_hands_sql`: the hands the Stats tab counts for the same
request); name sizes reads every hand of the name in the workspace.

The two sides of a number (FIELD.md §1.2, §1.3). Not checked against Hand2Note: chosen.
- **Against everyone** (`field`): bets by field seats (`field_cohorts.excluded_ids` left out)
  made when no target player was in the hand any more (he had folded earlier, or was not dealt
  in): every bet a target player was still in the hand for is left out, answered or not
  (`_Ctx.in_cte`, `_out_sql`).
- **Against me** (`vs_me`): the target's bets (§7, §8), the field's bets the target called
  (§9 bettors), the field's calls of the target's bets (§9 callers).

Cohort per block (FIELD.md §3.1). Not checked against Hand2Note: chosen.
- §7: a bet counts when every player still to answer it is in the cohort (its responders and
  everyone who answers a later raise on the street, the bettor excepted: §6.4,
  `field_cohorts.to_answer_sql`; seats left out of the field are not read), a set that does not
  depend on how the bet was answered; a bet only left-out seats answer is in no cohort, `all`
  included;
- §8: the answering player;
- §9: the bettor (bettors' mix), the caller (callers' mix).

Hands whose bet facts are not filled in yet (`hand_players.h2n_bets IS NULL`, the background fill
of app/bet_facts_backfill.py) have no rows, so they are skipped; each response counts the target's
such hands as `unstored`.

Hand2Note shows no field: the rows, the sides, the cohorts, the strength groups and the bands
are Mimir Poker's own (FIELD.md §16.2). The size buckets are the Bet Sizing buckets the stat popup
shows (`popup_records._BUCKETS`), except the re-raise buckets (app/bet_facts.py).
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any, Callable

from pydantic import BaseModel, ConfigDict, Field

from app import data_generation, player_markers
from app.bet_facts import BET_SPOT, NO_ROOM, RERAISE_BUCKETS, bucket_id
from app.field_cohorts import (
    cache_extras,
    cohort_sql,
    excluded_ids,
    ids_sql,
    on_alias,
    target_hands_sql,
)
from app.h2n.spot_facts import HEADS_UP_SQL, MULTIWAY_SQL, PLACE_CODE, PLACE_SQL, POT_CODE, POT_SQL
from app.hand_value import STREET_CATEGORIES
from app.opponents_field import param_key
from app.popup_records import _BUCKET_BY_ID, _BUCKETS
from app.reports.spot_tree import frequency
from app.targets import Target

# ── Constants (FIELD.md §16) ────────────────────────────────────────────────────────────────

# Not checked against Hand2Note: chosen. Percentiles of the needed band: the fold share a bet
# needs (§7.1) and the bluff share a call needs (§9.1), 10th to 90th, with the median.
REQUIRED_BAND: tuple[float, float] = (0.10, 0.90)
_QUANTILES = f"[{REQUIRED_BAND[0]}, 0.5, {REQUIRED_BAND[1]}]"

# Position order of every positional table (§8.5); SBHU / BBHU are the heads-up blinds.
POSITIONS: tuple[str, ...] = ("EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU")

# Bucket ids in display order (contract POST_SIZE_BUCKETS / PRE_SIZE_BUCKETS / RERAISE_SIZE_BUCKETS)
POST_SIZE_BUCKETS = tuple(bucket_id(i) for i in (5, 4, 3, 2, 1, 0, NO_ROOM))
PRE_SIZE_BUCKETS = tuple(bucket_id(i) for i in (15, 16, 17, 18, NO_ROOM))
RERAISE_SIZE_BUCKETS: tuple[str, ...] = ("rr_le_3x", "rr_3_35x", "rr_35_4x", "rr_gt_4x", "no_room")
_BUCKET_LISTS = {"post": POST_SIZE_BUCKETS, "pre": PRE_SIZE_BUCKETS,
                 "reraise": RERAISE_SIZE_BUCKETS}

# The stored bucket code of every bucket id above (app/bet_facts.bucket_id, inverted)
_CODE_OF: dict[str, int] = {}
for _c in [*range(len(_BUCKETS)), *RERAISE_BUCKETS, NO_ROOM]:
    _id = bucket_id(_c)
    if any(_id in lst for lst in _BUCKET_LISTS.values()):
        _CODE_OF[_id] = _c
assert all(b in _CODE_OF for lst in _BUCKET_LISTS.values() for b in lst)

# Same groups as frontend lib/opponents/strength.ts. Each category has a
# single meaning across streets.
STRENGTH_GROUPS: tuple[str, ...] = (
    "nothing", "draw", "pair_below_top", "top_pair", "two_pair_plus", "other")
STRENGTH_GROUP_OF = {c.key: c.group for rows in STREET_CATEGORIES.values() for c in rows}
STRENGTH_GROUP_OF["other"] = "other"


def hv_key(street: str, index: int | None) -> str:
    """Decode a stored street value. Reserve Other for unclassified hands."""
    rows = STREET_CATEGORIES[street]
    if index is None or index < 0 or index >= len(rows):
        return "other"
    return rows[int(index)].key


# ── Models (contract types.ts, field by field) ─────────────────────────────────────────────


class Frequency(BaseModel):
    """types.ts `Frequency` (lib/focus/types.ts): hits / opps, pct, Wilson 95% interval in %."""
    hits: int
    opps: int
    pct: float | None
    ci: list[float] | None


class SidePair(BaseModel):
    """types.ts `SidePair`: against everyone and against me."""
    field: Frequency | None
    vs_me: Frequency | None


class BetAnswers(BaseModel):
    """types.ts `BetAnswers` (§7.1): per bet, everyone folded / called / raised."""
    model_config = ConfigDict(populate_by_name=True)
    bets: int
    fold: Frequency | None
    call: Frequency | None
    raise_: Frequency | None = Field(alias="raise")


class ResponseCell(BaseModel):
    """types.ts `ResponseCell` (§7.1)."""
    bucket: str
    field: BetAnswers | None
    vs_me: BetAnswers | None
    bets: int
    open_bets: int
    # The target's bets of the cell whatever the cohort ("Your sizes", §7.3)
    my_bets: int
    required: list[float] | None
    required_mid: float | None
    steps: list[dict] | None


class ResponseTotal(BaseModel):
    """types.ts `ResponseRow.total`."""
    field: BetAnswers | None
    vs_me: BetAnswers | None
    bets: int
    # The target's bets of the row whatever the cohort ("Your sizes", §7.3)
    my_bets: int
    required: list[float] | None
    required_mid: float | None


class ResponseRow(BaseModel):
    """types.ts `ResponseRow` (§7.2)."""
    key: str
    street: str
    cells: list[ResponseCell]
    total: ResponseTotal
    steps: list[dict] | None


class ResponsesResponse(BaseModel):
    """types.ts `ResponsesResponse` (§7)."""
    session_type: str
    cohort: str
    hands: int
    rows: list[ResponseRow]
    unstored: int


class RaiseCell(BaseModel):
    """types.ts `RaiseCell` (§8.1)."""
    bucket: str
    field: Frequency | None
    vs_me: Frequency | None


class RaiseRow(BaseModel):
    """types.ts `RaiseRow` (§8.1)."""
    key: str
    street: str
    cells: list[RaiseCell]
    total: SidePair


class VsOpenRow(BaseModel):
    """types.ts `VsOpenRow` (§8.2)."""
    pos: str
    opener: str
    three_bet: SidePair
    squeeze: SidePair
    call: SidePair
    fold: SidePair


class VsStealCell(BaseModel):
    """types.ts `VsStealCell` (§8.3)."""
    bucket: str
    fold: SidePair
    call: SidePair
    three_bet: SidePair


class VsStealRow(BaseModel):
    """types.ts `VsStealRow` (§8.3)."""
    defender: str
    stealer: str
    cells: list[VsStealCell]
    total: VsStealCell


class ReraiseAnswerRow(BaseModel):
    """types.ts `ReraiseAnswerRow` (§8.4)."""
    model_config = ConfigDict(populate_by_name=True)
    pos: str
    fold: SidePair
    call: SidePair
    raise_: SidePair = Field(alias="raise")


class AggressionResponse(BaseModel):
    """types.ts `AggressionResponse` (§8)."""
    session_type: str
    cohort: str
    hands: int
    raises: list[RaiseRow]
    vs_open: list[VsOpenRow]
    vs_steal: list[VsStealRow]
    vs_3bet: list[ReraiseAnswerRow]
    vs_4bet: list[ReraiseAnswerRow]
    unstored: int


class ShowdownCell(BaseModel):
    """types.ts `ShowdownCell` (§9.1)."""
    bucket: str
    bets: int
    called: int
    shown: int
    groups: dict[str, int]
    cats: dict[str, int]
    call_needed: list[float] | None
    steps: list[dict] | None


class ShowdownSide(BaseModel):
    """types.ts `ShowdownSide`."""
    cells: list[ShowdownCell]
    total: ShowdownCell


class ShowdownSides(BaseModel):
    """`ShowdownStreet.bettors` / `.callers`: against everyone and against me."""
    field: ShowdownSide
    vs_me: ShowdownSide


class ShowdownStreet(BaseModel):
    """types.ts `ShowdownStreet`."""
    street: str
    bettors: ShowdownSides
    callers: ShowdownSides


class ShowdownsResponse(BaseModel):
    """types.ts `ShowdownsResponse` (§9)."""
    session_type: str
    cohort: str
    line: str
    pot: str
    hands: int
    streets: list[ShowdownStreet]
    unstored: int


class NameSizeCell(BaseModel):
    """types.ts `NameSizeCell` (§14.6)."""
    bucket: str
    bets: int
    all_fold: Frequency | None
    called: int
    shown: int
    groups: dict[str, int]


class NameAnswerCell(BaseModel):
    """types.ts `NameAnswerCell` (§14.6)."""
    model_config = ConfigDict(populate_by_name=True)
    bucket: str
    faced: int
    fold: Frequency | None
    call: Frequency | None
    raise_: Frequency | None = Field(alias="raise")


class NameSizeStreet(BaseModel):
    """One entry of types.ts `NameSizesResponse.streets`."""
    street: str
    cells: list[NameSizeCell]
    total: NameSizeCell
    answers: list[NameAnswerCell]
    answers_total: NameAnswerCell


class NameSizesResponse(BaseModel):
    """types.ts `NameSizesResponse` (§14.6)."""
    player_id: int
    session_type: str
    hands: int
    streets: list[NameSizeStreet]
    unstored: int


# ── Small helpers ───────────────────────────────────────────────────────────────────────────


def _freq(hits: int, opps: int) -> Frequency | None:
    """A frequency with its Wilson 95% interval (`spot_tree.frequency`); None without opps."""
    if not opps:
        return None
    return Frequency(**frequency(int(hits), int(opps)))


def _r(x) -> float | None:
    return None if x is None else round(float(x), 4)


def _band(q) -> tuple[list[float] | None, float | None]:
    """(band, median) of a `quantile_cont(x, [lo, 0.5, hi])` result; (None, None) for NULL."""
    if q is None or len(q) != 3 or any(v is None for v in q):
        return None, None
    return [_r(q[0]), _r(q[2])], _r(q[1])


def _sp(field: tuple[int, int] | None, vs_me: tuple[int, int] | None) -> SidePair:
    """A SidePair of two (hits, opps) counts."""
    f = field or (0, 0)
    m = vs_me or (0, 0)
    return SidePair(field=_freq(*f), vs_me=_freq(*m))


def _hv_case(alias: str, street_col: str) -> str:
    """The `hv_<street>` column of the row `alias` on the bet's street (1 flop ... 3 river)."""
    return (f"(CASE {street_col} WHEN 1 THEN {alias}.hv_flop WHEN 2 THEN {alias}.hv_turn "
            f"WHEN 3 THEN {alias}.hv_river END)")


def _shown_sql(alias: str, street_col: str) -> str:
    """The player of row `alias` showed a hand on the bet's street: went to showdown, known hole
    cards and a hand value on that street (first board). Not checked against Hand2Note: chosen
    (FIELD.md §9.1)."""
    return (f"COALESCE({alias}.went_to_showdown AND {alias}.card1 IS NOT NULL "
            f"AND {_hv_case(alias, street_col)} IS NOT NULL, FALSE)")


def _rows_where(alias: str, target: Target, workspace_id: int) -> str:
    """A joined hand_players row `alias`: the workspace, H2N-valid, the target's session type."""
    return (f"{alias}.workspace_id = {int(workspace_id)} AND {target.hp_scope(alias)} "
            f"AND COALESCE({alias}.h2n_valid, TRUE)")


def _target_counts(db, target: Target, workspace_id: int, fsql: str,
                   fparams: list) -> tuple[int, int]:
    """(hands, unstored): the target's hands of the filter (General's `hands`, rows) and those of
    them whose bet facts are not filled in yet (distinct hands with `h2n_bets IS NULL`)."""
    sql, params = target_hands_sql(target, workspace_id, fsql, fparams)
    hands = int(db.execute(f"SELECT COUNT(*) FROM ({sql})", params).fetchone()[0])
    if not hands:
        return 0, 0
    unstored = int(db.execute(
        f"SELECT COUNT(DISTINCT hand_id) FROM ({sql} AND hp.h2n_bets IS NULL)",
        params).fetchone()[0])
    return hands, unstored


class _Ctx:
    """What every filtered reader needs: the target, its hands' SQL, its ids and the left-out ids
    as SQL literals, and the cohort predicate builder."""

    def __init__(self, db, target: Target, workspace_id: int, fsql: str, fparams: list,
                 cohort: str, rules: player_markers.ClassRules):
        self.target = target
        self.ws = int(workspace_id)
        self.hands_sql, self.params = target_hands_sql(target, workspace_id, fsql, fparams)
        self.tids = ids_sql(target.ids)
        self.excl = ids_sql(excluded_ids(db, workspace_id, target))
        self.cohort = cohort
        self.rules = rules

    def coh(self, player_col: str) -> str:
        return cohort_sql(self.cohort, player_col, self.ws, self.rules)

    def th(self) -> str:
        """CTE body: the target's hands of the filter, distinct."""
        return f"SELECT DISTINCT hand_id FROM ({self.hands_sql}) t"

    def in_cte(self) -> str:
        """CTE body over the CTE `th`: per target hand, `k` = the last action point
        (`street * _POINT + idx`, the bet facts' action order) a target player was still in the
        hand for. A bet at (street, idx) is on the field side only when `k` is below its point
        (`_out_sql`). Any target row of the hand counts (an alias may hold two seats).

        A player is in the hand at a bet until he folds (FIELD.md §1.2). From stored columns:
        - he never folded (`went_to_showdown`, or `is_winner`: without a showdown the player who
          did not fold) -> in for every bet;
        - he saw the next street (`saw_flop` / `saw_turn` / `saw_river`) -> in for every bet of
          the streets before it;
        - on his last street, he acts at or after the bet: his own bet / raise at a later idx
          (`hp_bets`), or an answer to that bet or a later one (`hp_bet_answers`, keyed by the
          bet it answers). A folded player's fold answers the street's last bet / raise before it,
          so he answered no bet at or after a bet he had folded before.
        Not checked against Hand2Note: chosen."""
        return f"""
            SELECT hand_id, MAX(k) AS k FROM (
                SELECT tr.hand_id,
                       CASE WHEN COALESCE(tr.went_to_showdown OR tr.is_winner, FALSE)
                                 THEN {4 * _POINT}
                            WHEN tr.saw_river THEN {3 * _POINT - 1}
                            WHEN tr.saw_turn THEN {2 * _POINT - 1}
                            WHEN tr.saw_flop THEN {_POINT - 1}
                            ELSE -1 END AS k
                FROM tr
                UNION ALL
                SELECT tr.hand_id, b.street * {_POINT} + b.idx
                FROM hp_bets b JOIN tr ON b.hp_id = tr.id WHERE b.workspace_id = {self.ws}
                UNION ALL
                SELECT tr.hand_id, a.street * {_POINT} + a.idx
                FROM hp_bet_answers a JOIN tr ON a.hp_id = tr.id WHERE a.workspace_id = {self.ws}
            ) p
            GROUP BY hand_id
        """

    def tr(self) -> str:
        """CTE body over the CTE `th`: the target players' rows of those hands."""
        return (f"SELECT hp.id, hp.hand_id, hp.went_to_showdown, hp.is_winner, hp.saw_flop, "
                f"hp.saw_turn, hp.saw_river FROM hand_players hp "
                f"WHERE hp.workspace_id = {self.ws} AND hp.player_id IN ({self.tids}) "
                f"AND hp.hand_id IN (SELECT hand_id FROM th)")

    def ctes(self) -> str:
        """`th`, `tr` and `tin` (the target's in-the-hand point per hand), for a WITH clause."""
        return (f"th AS MATERIALIZED ({self.th()}),\n"
                f"        tr AS MATERIALIZED ({self.tr()}),\n"
                f"        tin AS MATERIALIZED ({self.in_cte()})")


# A hand's action point: street * _POINT + the action's index on the street (hp_bets.idx)
_POINT = 100_000


def _out_sql(tin: str, street: str, idx: str) -> str:
    """The bet at (`street`, `idx`) was made when no target player was in the hand (FIELD.md
    §1.2): `tin` is the hand's row of the `tin` CTE (LEFT JOINed)."""
    return f"COALESCE({tin}.k, -1) < {street} * {_POINT} + {idx}"


# ── §7 Response to your bets ────────────────────────────────────────────────────────────────

S = BET_SPOT
_POT_BP = on_alias(POT_SQL, "bp")
_PLACE_BP = on_alias(PLACE_SQL, "bp")
_MW_BP = on_alias(MULTIWAY_SQL, "bp")
_SRP, _3BP, _4BP = POT_CODE["single_raised"], POT_CODE["three_bet"], POT_CODE["four_bet_plus"]
_IP, _OOP = PLACE_CODE["ip"], PLACE_CODE["oop"]


def _pot_step(v: list[str], place: str | None) -> dict:
    if place is None:
        return {"k": "pot", "v": v, "players": "multiway"}
    return {"k": "pot", "v": v, "role": "raiser", "place": place, "players": "heads_up"}


# Chip labels of the steps the rows return (contract `Step.label`: filled by the backend on the
# steps it returns), the names the Stats tab and the Reports give these rows: P02 is the Raise
# 1st In quick filter (lib/ranges/decisions.ts), RC01 / RC02 the Continuation Bet Flop / 2nd
# Barrel Turn rows of the Stats tab's clickable stats (app/reports/views.py). The `pos` and `pot`
# steps get theirs from the frontend (stepLabel), as the Spots tree's do.
_ROW_LABELS: dict[str, str] = {
    "P02": "Raise 1st In", "RC01": "Continuation Bet Flop", "RC02": "2nd Barrel Turn"}
RIVER_BARREL_LABEL = "River bet after a turn bet or raise"


def showdown_line_step(street: str, part: str) -> dict:
    """The line step of a vs-me showdown total (§9.1), labelled in plain words (contract
    `Step.label`, §2.6 "Pill labels"): bettors = the target called a bet on the street, callers =
    his bet on the street was called. Not checked against Hand2Note: chosen (the words)."""
    if part == "b":
        return {"k": "line", "dsl": f"{street}: V:B > H:C[skipc]",
                "label": f"Called a {street} bet"}
    return {"k": "line", "dsl": f"{street}: H:B > V:C",
            "label": f"{street.capitalize()} bet, called"}


def _row_step(key: str) -> dict:
    return {"k": "row", "key": key, "label": _ROW_LABELS[key]}


def betsize_step(bid: str) -> dict:
    """The `betsize` step of a Bet Sizing bucket id, labelled as the stat popup's Bet Sizing tab
    names the bucket ("Raise 2.2–2.7bb", ">25–<40% pot")."""
    return {"k": "betsize", "bucket": bid, "label": _BUCKET_BY_ID[bid].label}


def _steal_steps(pos: list[str]) -> list[dict]:
    # P02 = any open raise (a raise into an unopened pot); the position step makes it a steal
    return [{"k": "pos", "v": pos}, _row_step("P02")]


# (key, street, bucket list, row steps, SQL condition on `b` (hp_bets) and `bp` (the bettor)).
# Rules and steps: FIELD.md §7.2. Not checked against Hand2Note: chosen (which bets a row holds).
# `open`: P01 is Hand2Note's Open Raise row, iso-raises included (app/h2n/definitions.py), so it
# is not the open-raise row of spot 1. The exact step is P02 (a raise into an unopened pot) under
# the EP / MP position step, as the steal rows read it (reported as a spec deviation).
RESPONSE_ROWS: tuple[tuple[str, str, str, list[dict] | None, str], ...] = (
    ("open", "preflop", "pre", [{"k": "pos", "v": ["EP", "MP"]}, _row_step("P02")],
     f"b.spot = {S['open']}"),
    ("steal_co", "preflop", "pre", _steal_steps(["CO"]),
     f"b.spot = {S['steal']} AND bp.h2n_pos = 'CO'"),
    ("steal_btn", "preflop", "pre", _steal_steps(["BTN"]),
     f"b.spot = {S['steal']} AND bp.h2n_pos = 'BTN'"),
    # SB: heads-up included (h2n_pos never holds SBHU)
    ("steal_sb", "preflop", "pre", _steal_steps(["SB", "SBHU"]),
     f"b.spot = {S['steal']} AND bp.h2n_pos = 'SB'"),
    ("iso", "preflop", "pre", None, f"b.spot = {S['iso']}"),
    ("three_bet_ip", "preflop", "reraise", None,
     f"b.spot = {S['three_bet']} AND b.in_position IS TRUE"),
    ("three_bet_oop", "preflop", "reraise", None,
     f"b.spot = {S['three_bet']} AND b.in_position IS NOT TRUE"),
    ("squeeze", "preflop", "reraise", None, f"b.spot = {S['squeeze']}"),
    ("four_bet", "preflop", "reraise", None, f"b.spot = {S['four_bet_plus']}"),
    ("flop_cbet_srp_ip", "flop", "post",
     [_pot_step(["single_raised"], "ip"), _row_step("RC01")],
     f"b.spot = {S['flop_cbet']} AND NOT {_MW_BP} AND {_POT_BP} = {_SRP} AND {_PLACE_BP} = {_IP}"),
    ("flop_cbet_srp_oop", "flop", "post",
     [_pot_step(["single_raised"], "oop"), _row_step("RC01")],
     f"b.spot = {S['flop_cbet']} AND NOT {_MW_BP} AND {_POT_BP} = {_SRP} AND {_PLACE_BP} = {_OOP}"),
    ("flop_cbet_3bp_ip", "flop", "post",
     [_pot_step(["three_bet"], "ip"), _row_step("RC01")],
     f"b.spot = {S['flop_cbet']} AND NOT {_MW_BP} AND {_POT_BP} = {_3BP} AND {_PLACE_BP} = {_IP}"),
    ("flop_cbet_3bp_oop", "flop", "post",
     [_pot_step(["three_bet"], "oop"), _row_step("RC01")],
     f"b.spot = {S['flop_cbet']} AND NOT {_MW_BP} AND {_POT_BP} = {_3BP} AND {_PLACE_BP} = {_OOP}"),
    ("flop_cbet_multiway", "flop", "post",
     [_pot_step(["single_raised", "three_bet", "four_bet_plus", "limped"], None),
      _row_step("RC01")],
     f"b.spot = {S['flop_cbet']} AND {_MW_BP}"),
    ("flop_bet_vs_check", "flop", "post", None, f"b.spot = {S['flop_bet_vs_check']}"),
    ("turn_barrel", "turn", "post", [_row_step("RC02")], f"b.spot = {S['turn_barrel']}"),
    ("turn_delayed", "turn", "post", None, f"b.spot = {S['turn_delayed']}"),
    ("turn_probe", "turn", "post", None, f"b.spot = {S['turn_probe']}"),
    ("river_barrel", "river", "post",
     [{"k": "line", "dsl": "turn: H:B[last] | H:R[last]; river: H:B",
       "label": RIVER_BARREL_LABEL}],
     f"b.spot = {S['river_barrel']}"),
    ("river_after_check", "river", "post", None, f"b.spot = {S['river_after_check']}"),
    ("river_lead", "river", "post", None, f"b.spot = {S['river_lead']}"),
)
RESPONSE_ROW_KEYS: tuple[str, ...] = tuple(r[0] for r in RESPONSE_ROWS)
_RESPONSE_SPOTS = sorted({S[k] for k in (
    "open", "steal", "iso", "three_bet", "squeeze", "four_bet_plus", "flop_cbet",
    "flop_bet_vs_check", "turn_barrel", "turn_delayed", "turn_probe", "river_barrel",
    "river_after_check", "river_lead")})


def _row_key_sql() -> str:
    whens = " ".join(f"WHEN {cond} THEN '{key}'" for key, _s, _b, _st, cond in RESPONSE_ROWS)
    return f"(CASE {whens} END)"


def _cohort_ctes(c: _Ctx) -> str:
    """CTE `aa` over `bb` (the bets with `hid`, `hp_id`, `street`, `idx`): per bet, `coh` = the
    bet counts under the cohort (FIELD.md §3.1, §7.1). The players still to answer a bet (§6.4,
    `to_answer_sql`) are its responders and everyone who answers a later raise on the street, the
    bettor excepted: the set does not depend on the bet's outcome (the responders alone stop at
    the first raiser, so a raised bet would need fewer players in the cohort than a folded one).
    Seats left out of the field (`field_cohorts.excluded_ids`, such as a hero target's second
    account at the table) are not among them, as in the fish card (app/field_audits.py).

    A bet counts when it has a field seat to answer it and, under a class cohort, every field
    seat to answer it is in the cohort. A bet only left-out seats answer (the hero's two accounts
    heads-up) is in no cohort, `all` included, so the class cohorts still split All's bets. A bet
    with no answer rows at all is not in `aa` (the caller counts it under every cohort).
    Not checked against Hand2Note: chosen."""
    classed = c.cohort != "all"
    coh_col = f",\n                   {c.coh('ah.player_id')} AS coh" if classed else ""
    coh_agg = (" AND COALESCE(BOOL_AND(ans.coh) FILTER (WHERE NOT ans.ex), FALSE)"
               if classed else "")
    return f"""ans AS MATERIALIZED (
            SELECT ah.hand_id AS hid, a.hp_id, a.street, a.idx,
                   COALESCE(ah.player_id IN ({c.excl}), FALSE) AS ex{coh_col}
            FROM hp_bet_answers a JOIN hand_players ah ON ah.id = a.hp_id
            WHERE a.workspace_id = {c.ws} AND {_rows_where('ah', c.target, c.ws)}
              AND ah.hand_id IN (SELECT hid FROM bb)
        ),
        aa AS (
            SELECT bb.hp_id AS bet_hp_id, bb.street, bb.idx,
                   COALESCE(BOOL_OR(NOT ans.ex), FALSE){coh_agg} AS coh
            FROM bb JOIN ans ON ans.hid = bb.hid AND ans.street = bb.street
                AND ans.idx >= bb.idx AND ans.hp_id <> bb.hp_id
            GROUP BY bb.hp_id, bb.street, bb.idx
        )"""


def _responses_sql(c: _Ctx) -> str:
    """One grouped pass (§7.2 "Performance"): the bets of the target's hands with their row key,
    side and cohort flag, grouped by (row, bucket, side) and its roll-ups. Count columns are under
    the cohort; `open_bets`, `my_bets` (the target's bets, "Your sizes") and the needed band are
    any cohort."""
    spots = ", ".join(str(s) for s in _RESPONSE_SPOTS)
    # Side (§1.2, §1.3): 1 = the target's bet; 0 = a field seat's bet made when no target player
    # was in the hand any more (`_out_sql`). Not checked against Hand2Note: chosen.
    # Needed band: bets made with another player all-in (`allin_behind`) are left out (a fold
    # to them does not win the pot the price is set against); their answers still count.
    # Not checked against Hand2Note: chosen (§7.1).
    return f"""
        WITH {c.ctes()},
        bb AS MATERIALIZED (
            SELECT b.hp_id, b.street, b.idx, b.bucket, b.betsize_ok, b.required, b.outcome,
                   b.allin_behind, bp.player_id AS pid, bp.hand_id AS hid, {_row_key_sql()} AS rk
            FROM hp_bets b JOIN hand_players bp ON bp.id = b.hp_id
            WHERE b.workspace_id = {c.ws} AND {_rows_where('bp', c.target, c.ws)}
              AND b.spot IN ({spots}) AND bp.hand_id IN (SELECT hand_id FROM th)
        ),
        {_cohort_ctes(c)},
        x AS (
            SELECT bb.rk, bb.bucket, bb.betsize_ok, bb.required, bb.outcome, bb.allin_behind,
                   CASE WHEN bb.pid IN ({c.tids}) THEN 1
                        WHEN bb.pid NOT IN ({c.excl}) AND {_out_sql('tin', 'bb.street', 'bb.idx')}
                            THEN 0
                   END AS side,
                   COALESCE(aa.coh, TRUE) AS coh
            FROM bb LEFT JOIN aa
              ON aa.bet_hp_id = bb.hp_id AND aa.street = bb.street AND aa.idx = bb.idx
            LEFT JOIN tin ON tin.hand_id = bb.hid
            WHERE bb.rk IS NOT NULL
        )
        SELECT rk, bucket, side, GROUPING(bucket) AS gb, GROUPING(side) AS gs,
               COUNT(*) FILTER (WHERE coh) AS n,
               COUNT(*) FILTER (WHERE coh AND outcome = 0) AS f,
               COUNT(*) FILTER (WHERE coh AND outcome = 1) AS c,
               COUNT(*) FILTER (WHERE coh AND outcome = 2) AS r,
               COUNT(*) FILTER (WHERE side = 1 AND betsize_ok) AS ob,
               COUNT(*) FILTER (WHERE side = 1) AS mb,
               quantile_cont(CASE WHEN NOT allin_behind THEN required * 100.0 END,
                             {_QUANTILES}) AS q
        FROM x WHERE side IS NOT NULL
        GROUP BY GROUPING SETS ((rk, bucket, side), (rk, side), (rk, bucket), (rk))
    """




def _answers(n: int, f: int, c: int, r: int) -> BetAnswers | None:
    if not n:
        return None
    return BetAnswers(bets=n, fold=_freq(f, n), call=_freq(c, n), raise_=_freq(r, n))


def _response_rows(by_side: dict, by_cell: dict) -> list[ResponseRow]:
    """Every row of RESPONSE_ROWS with every bucket of its list, from the grouped counts:
    `by_side[(rk, bucket | None, side)] = (n, f, c, r, ob, mb)`, `by_cell[(rk, bucket | None)] =
    (n, q)` (bucket None = the row's total)."""
    zero = (0, 0, 0, 0, 0, 0)
    out: list[ResponseRow] = []
    for key, street, kind, steps, _cond in RESPONSE_ROWS:
        cells: list[ResponseCell] = []
        for bid in _BUCKET_LISTS[kind]:
            code = _CODE_OF[bid]
            fs = by_side.get((key, code, 0), zero)
            ms = by_side.get((key, code, 1), zero)
            n, q = by_cell.get((key, code), (0, None))
            band, mid = (None, None) if code == NO_ROOM else _band(q)
            # No steps on no_room: the betsize step sizes none of its bets (FIELD.md §6.2).
            # Every other bucket holds what the step selects under it (§2.6).
            cell_steps = (None if steps is None or code == NO_ROOM
                          else [*steps, betsize_step(bid)])
            cells.append(ResponseCell(
                bucket=bid, field=_answers(*fs[:4]), vs_me=_answers(*ms[:4]), bets=n,
                open_bets=int(ms[4]) if cell_steps is not None else 0, my_bets=int(ms[5]),
                required=band, required_mid=mid, steps=cell_steps))
        fs = by_side.get((key, None, 0), zero)
        ms = by_side.get((key, None, 1), zero)
        n, q = by_cell.get((key, None), (0, None))
        band, mid = _band(q)
        out.append(ResponseRow(
            key=key, street=street, cells=cells,
            total=ResponseTotal(field=_answers(*fs[:4]), vs_me=_answers(*ms[:4]), bets=n,
                                my_bets=int(ms[5]), required=band, required_mid=mid),
            steps=[dict(s) for s in steps] if steps is not None else None))
    return out


def compute_responses(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                      cohort: str = "all",
                      rules: player_markers.ClassRules | None = None) -> ResponsesResponse:
    """Response to your bets (FIELD.md §7; contract `ResponsesResponse`)."""
    rules = player_markers.get_rules(db) if rules is None else rules
    hands, unstored = _target_counts(db, target, workspace_id, fsql, fparams)
    by_side: dict = {}
    by_cell: dict = {}
    if hands:
        c = _Ctx(db, target, workspace_id, fsql, fparams, cohort, rules)
        for rk, bucket, side, gb, gs, n, f, cl, r, ob, mb, q in db.execute(
                _responses_sql(c), c.params).fetchall():
            b = None if gb else int(bucket)
            if gs:
                by_cell[(rk, b)] = (int(n), q)
            else:
                by_side[(rk, b, int(side))] = (int(n), int(f), int(cl), int(r), int(ob),
                                               int(mb))
    return ResponsesResponse(session_type=target.session, cohort=cohort, hands=hands,
                             rows=_response_rows(by_side, by_cell), unstored=unstored)


def empty_responses(session: str, cohort: str = "all") -> ResponsesResponse:
    """No target: every row and bucket present, with zeros."""
    return ResponsesResponse(session_type=session, cohort=cohort, hands=0,
                             rows=_response_rows({}, {}), unstored=0)


# ── §8 How they fight back ──────────────────────────────────────────────────────────────────

# (key, street, spot, the answering player checked first: True / False / None = either), §8.1
RAISE_ROWS: tuple[tuple[str, str, int, bool | None], ...] = (
    ("vs_flop_cbet_check_raise", "flop", S["flop_cbet"], True),
    ("vs_flop_cbet_raise", "flop", S["flop_cbet"], False),
    ("vs_turn_barrel", "turn", S["turn_barrel"], None),
    ("vs_turn_delayed", "turn", S["turn_delayed"], None),
    ("vs_turn_probe", "turn", S["turn_probe"], None),
    ("vs_river_barrel", "river", S["river_barrel"], None),
    ("vs_river_after_check", "river", S["river_after_check"], None),
    ("vs_river_lead", "river", S["river_lead"], None),
)
_FIRST_RAISES = (S["open"], S["steal"], S["iso"])
_RERAISES_3 = (S["three_bet"], S["squeeze"])
_RERAISES_4 = (S["four_bet_plus"],)
_AGGRESSION_SPOTS = sorted({*_FIRST_RAISES, *_RERAISES_3, *_RERAISES_4,
                            *(r[2] for r in RAISE_ROWS)})
# Blinds against a steal (§8.3): defender -> stealers, in display order (BB vs SB only)
_STEAL_PAIRS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("SB", ("CO", "BTN")),
    ("BB", ("CO", "BTN", "SB")),
)


def _pos_sql(alias: str, hu: str) -> str:
    """The row's position, the blinds of a heads-up hand as SBHU / BBHU."""
    return (f"(CASE WHEN {hu} AND {alias}.h2n_pos IN ('SB', 'BB') THEN {alias}.h2n_pos || 'HU' "
            f"ELSE {alias}.h2n_pos END)")


def _aggression_sql(c: _Ctx) -> str:
    """The answers of the target's hands, grouped by everything the four tables split by. Side
    (§8): 1 = an answer to the target's bet, 0 = an answer to a field seat's bet made when no
    target player was in the hand any more (`_out_sql`); the answering player is a field seat
    either way and in the cohort. Not checked against Hand2Note: chosen."""
    spots = ", ".join(str(s) for s in _AGGRESSION_SPOTS)
    hu = on_alias(HEADS_UP_SQL, "ar")
    pre = f"a.spot <= {S['four_bet_plus']}"
    return f"""
        WITH {c.ctes()},
        x AS MATERIALIZED (
            SELECT a.bet_hp_id, a.street, a.idx, a.spot, a.bucket, a.answer, a.after_call,
                   a.checked_first, a.acted_before, a.was_raiser,
                   ar.player_id AS rp, bp.player_id AS bpid, ar.hand_id AS hid,
                   CASE WHEN {pre} THEN {_pos_sql('ar', hu)} END AS rpos,
                   CASE WHEN {pre} THEN {_pos_sql('bp', hu)} END AS bpos
            FROM hp_bet_answers a
            JOIN hand_players ar ON ar.id = a.hp_id
            JOIN hand_players bp ON bp.id = a.bet_hp_id
            WHERE a.workspace_id = {c.ws} AND {_rows_where('ar', c.target, c.ws)}
              AND {_rows_where('bp', c.target, c.ws)} AND bp.hand_id = ar.hand_id
              AND a.spot IN ({spots}) AND ar.hand_id IN (SELECT hand_id FROM th)
        ),
        y AS (
            SELECT x.*,
                   CASE WHEN x.rp IN ({c.excl}) THEN NULL
                        WHEN x.bpid IN ({c.tids}) THEN 1
                        WHEN x.bpid NOT IN ({c.excl}) AND {_out_sql('tin', 'x.street', 'x.idx')}
                            THEN 0
                   END AS side
            FROM x LEFT JOIN tin ON tin.hand_id = x.hid
            WHERE {c.coh('x.rp')}
        )
        SELECT spot, bucket, checked_first, after_call, acted_before, was_raiser, rpos, bpos,
               side, answer, COUNT(*) AS n
        FROM y WHERE side IS NOT NULL
        GROUP BY ALL
    """


class _Tally:
    """Counts by key and side: `add(key, side, **counts)`; `get(key, side)` -> dict."""

    def __init__(self):
        self.d: dict = {}

    def add(self, key, side: int, n: int, **hits: int) -> None:
        into = self.d.setdefault((key, side), {"n": 0})
        into["n"] += n
        for k, v in hits.items():
            into[k] = into.get(k, 0) + v

    def pair(self, key, hit: str) -> SidePair:
        f = self.d.get((key, 0), {})
        m = self.d.get((key, 1), {})
        return _sp((f.get(hit, 0), f.get("n", 0)), (m.get(hit, 0), m.get("n", 0)))

    def has(self, key) -> bool:
        return bool(self.d.get((key, 0), {}).get("n") or self.d.get((key, 1), {}).get("n"))


def _raise_cell(p: SidePair, bucket: str) -> RaiseCell:
    return RaiseCell(bucket=bucket, field=p.field, vs_me=p.vs_me)


def _aggression(groups: list[tuple], session: str, cohort: str, hands: int,
                unstored: int) -> AggressionResponse:
    """The four tables from the grouped answers (`_aggression_sql` rows)."""
    raises, vs_open, steal, rr3, rr4 = _Tally(), _Tally(), _Tally(), _Tally(), _Tally()
    spot_rows: dict[int, list[tuple[str, bool | None]]] = {}
    for key, _street, spot, cf in RAISE_ROWS:
        spot_rows.setdefault(spot, []).append((key, cf))
    for (spot, bucket, checked_first, after_call, acted_before, was_raiser, rpos, bpos, side,
         answer, n) in groups:
        side, n, answer = int(side), int(n), int(answer)
        raised = n if answer == 2 else 0
        for key, cf in spot_rows.get(spot, ()):
            if cf is None or bool(checked_first) == cf:
                raises.add((key, int(bucket)), side, n, raise_=raised)
                raises.add((key, None), side, n, raise_=raised)
        if rpos is None:
            continue
        counts = {"fold": n if answer == 0 else 0, "call": n if answer == 1 else 0}
        if spot in _FIRST_RAISES and not acted_before and bpos is not None:
            # Limpers facing an iso (and anyone who had put chips in on the street) are left
            # out: they answer a raise of their own limp. Not checked against Hand2Note: chosen.
            ans = dict(counts, three_bet=raised if not after_call else 0,
                       squeeze=raised if after_call else 0)
            vs_open.add((rpos, "any"), side, n, **ans)
            vs_open.add((rpos, bpos), side, n, **ans)
        if spot == S["steal"] and rpos in ("SB", "BB") and bpos in ("CO", "BTN", "SB"):
            ans = dict(counts, three_bet=raised)
            steal.add((rpos, bpos, int(bucket)), side, n, **ans)
            steal.add((rpos, bpos, None), side, n, **ans)
        if was_raiser and spot in _RERAISES_3:
            rr3.add(rpos, side, n, raise_=raised, **counts)
        elif was_raiser and spot in _RERAISES_4:
            rr4.add(rpos, side, n, raise_=raised, **counts)

    raise_rows = [
        RaiseRow(key=key, street=street,
                 cells=[_raise_cell(raises.pair((key, _CODE_OF[bid]), "raise_"), bid)
                        for bid in POST_SIZE_BUCKETS],
                 total=raises.pair((key, None), "raise_"))
        for key, street, _spot, _cf in RAISE_ROWS]

    open_rows: list[VsOpenRow] = []
    for pos in POSITIONS:
        for opener in ("any", *POSITIONS):
            k = (pos, opener)
            if vs_open.has(k):
                open_rows.append(VsOpenRow(
                    pos=pos, opener=opener, three_bet=vs_open.pair(k, "three_bet"),
                    squeeze=vs_open.pair(k, "squeeze"), call=vs_open.pair(k, "call"),
                    fold=vs_open.pair(k, "fold")))

    def steal_cell(k, bucket: str) -> VsStealCell:
        return VsStealCell(bucket=bucket, fold=steal.pair(k, "fold"), call=steal.pair(k, "call"),
                           three_bet=steal.pair(k, "three_bet"))

    steal_rows = [
        VsStealRow(defender=d, stealer=s,
                   cells=[steal_cell((d, s, _CODE_OF[bid]), bid) for bid in PRE_SIZE_BUCKETS],
                   total=steal_cell((d, s, None), "all"))
        for d, stealers in _STEAL_PAIRS for s in stealers if steal.has((d, s, None))]

    def reraise_rows(t: _Tally) -> list[ReraiseAnswerRow]:
        return [ReraiseAnswerRow(pos=p, fold=t.pair(p, "fold"), call=t.pair(p, "call"),
                                 raise_=t.pair(p, "raise_"))
                for p in POSITIONS if t.has(p)]

    return AggressionResponse(
        session_type=session, cohort=cohort, hands=hands, raises=raise_rows, vs_open=open_rows,
        vs_steal=steal_rows, vs_3bet=reraise_rows(rr3), vs_4bet=reraise_rows(rr4),
        unstored=unstored)


def compute_aggression(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                       cohort: str = "all",
                       rules: player_markers.ClassRules | None = None) -> AggressionResponse:
    """How they fight back (FIELD.md §8; contract `AggressionResponse`). Per answer; the cohort
    is the answering player's."""
    rules = player_markers.get_rules(db) if rules is None else rules
    hands, unstored = _target_counts(db, target, workspace_id, fsql, fparams)
    groups: list[tuple] = []
    if hands:
        c = _Ctx(db, target, workspace_id, fsql, fparams, cohort, rules)
        groups = db.execute(_aggression_sql(c), c.params).fetchall()
    return _aggression(groups, target.session, cohort, hands, unstored)


def empty_aggression(session: str, cohort: str = "all") -> AggressionResponse:
    """No target: the raise rows with every bucket present, the positional tables empty."""
    return _aggression([], session, cohort, 0, 0)


# ── §9 What they show down ──────────────────────────────────────────────────────────────────

SHOWDOWN_LINES: tuple[str, ...] = ("all", "barrel", "after_check", "lead", "raise")
SHOWDOWN_POTS: tuple[str, ...] = ("all", "srp", "3bp", "multiway")
_SD_STREETS = ((2, "turn"), (3, "river"))


def _line_sql(line: str) -> str:
    """Which bets of the turn and river a mix reads (§9.1 `line`), on `b` (hp_bets)."""
    if line == "all":
        return "b.kind = 1"
    if line == "raise":
        return "b.kind = 2"
    spots = {
        "barrel": (S["turn_barrel"], S["river_barrel"]),
        "after_check": (S["turn_delayed"], S["turn_probe"], S["river_after_check"]),
        "lead": (S["turn_lead"], S["river_lead"]),
    }[line]
    return f"b.spot IN ({', '.join(str(s) for s in spots)})"


def _pot_sql(pot: str) -> str:
    """The bettor's pot (§9.1 `pot`, his `h2n_pot`), on `bp`. Not checked against Hand2Note:
    chosen (3bp = a three-bet pot or more)."""
    if pot == "all":
        return "TRUE"
    if pot == "srp":
        return f"({_POT_BP} = {_SRP} AND NOT {_MW_BP})"
    if pot == "3bp":
        return f"({_POT_BP} >= {_3BP} AND NOT {_MW_BP})"
    return f"COALESCE({_MW_BP}, FALSE)"


def _showdowns_sql(c: _Ctx, line: str, pot: str) -> str:
    """Three grouped parts over the turn and river bets of the cell: 'b' the bettors (side,
    called, shown, hand value), 'c' the callers (per call), 'q' the bettors' call-needed band.
    Bettors' side: 0 = made when no target player was in the hand any more (`_out_sql`), 1 = a
    target player called it; callers' side: 0 = a field seat's bet made when no target player was
    in the hand any more, 1 = the target's bet. The bettor (or the caller) is a field seat in the
    cohort. Not checked against Hand2Note: chosen."""
    out = _out_sql("tin", "bb.street", "bb.idx")
    sides_b = (f"CASE WHEN bb.bpid IN ({c.excl}) THEN NULL WHEN ta.t_called THEN 1 "
               f"WHEN {out} THEN 0 END")
    return f"""
        WITH {c.ctes()},
        bb AS MATERIALIZED (
            SELECT b.hp_id, b.street, b.idx, b.bucket, b.ratio, b.outcome, bp.player_id AS bpid,
                   bp.hand_id AS hid,
                   {_shown_sql('bp', 'b.street')} AS shown, {_hv_case('bp', 'b.street')} AS hv
            FROM hp_bets b JOIN hand_players bp ON bp.id = b.hp_id
            WHERE b.workspace_id = {c.ws} AND {_rows_where('bp', c.target, c.ws)}
              AND b.street IN (2, 3) AND {_line_sql(line)} AND {_pot_sql(pot)}
              AND bp.hand_id IN (SELECT hand_id FROM th)
        ),
        aa AS MATERIALIZED (
            SELECT a.bet_hp_id, a.street, a.idx, a.answer, ah.player_id AS cp,
                   {_shown_sql('ah', 'a.street')} AS shown, {_hv_case('ah', 'a.street')} AS hv
            FROM hp_bet_answers a JOIN hand_players ah ON ah.id = a.hp_id
            WHERE a.workspace_id = {c.ws} AND {_rows_where('ah', c.target, c.ws)}
              AND a.street IN (2, 3) AND a.bet_hp_id IN (SELECT hp_id FROM bb)
        ),
        ta AS (
            SELECT bet_hp_id, street, idx, BOOL_OR(answer = 1) AS t_called
            FROM aa WHERE cp IN ({c.tids}) GROUP BY bet_hp_id, street, idx
        ),
        xb AS (
            SELECT bb.street, bb.bucket, bb.ratio, bb.outcome, bb.shown, bb.hv, {sides_b} AS side
            FROM bb LEFT JOIN ta
              ON ta.bet_hp_id = bb.hp_id AND ta.street = bb.street AND ta.idx = bb.idx
            LEFT JOIN tin ON tin.hand_id = bb.hid
            WHERE {c.coh('bb.bpid')}
        ),
        xc AS (
            SELECT bb.street, bb.bucket, aa.shown, aa.hv,
                   CASE WHEN bb.bpid IN ({c.tids}) THEN 1
                        WHEN bb.bpid NOT IN ({c.excl}) AND {out} THEN 0
                   END AS side
            FROM aa JOIN bb ON bb.hp_id = aa.bet_hp_id AND bb.street = aa.street AND bb.idx = aa.idx
            LEFT JOIN tin ON tin.hand_id = bb.hid
            WHERE aa.answer = 1 AND aa.cp NOT IN ({c.excl}) AND {c.coh('aa.cp')}
        )
        SELECT 'b' AS part, CAST(street AS INTEGER) AS street, CAST(bucket AS INTEGER) AS bucket,
               CAST(side AS INTEGER) AS side, outcome = 1 AS called, shown,
               CAST(hv AS INTEGER) AS hv, COUNT(*) AS n, NULL::DOUBLE[] AS q
        FROM xb WHERE side IS NOT NULL GROUP BY ALL
        UNION ALL
        SELECT 'c', CAST(street AS INTEGER), CAST(bucket AS INTEGER), CAST(side AS INTEGER), TRUE,
               shown, CAST(hv AS INTEGER), COUNT(*), NULL::DOUBLE[]
        FROM xc WHERE side IS NOT NULL GROUP BY ALL
        UNION ALL
        SELECT 'q', CAST(street AS INTEGER),
               CASE WHEN GROUPING(bucket) = 1 THEN -1 ELSE CAST(bucket AS INTEGER) END,
               CAST(side AS INTEGER), CAST(NULL AS BOOLEAN), CAST(NULL AS BOOLEAN),
               CAST(NULL AS INTEGER), COUNT(*),
               CAST(quantile_cont(ratio / (1 + 2 * ratio) * 100.0, {_QUANTILES}) AS DOUBLE[])
        FROM xb WHERE side IS NOT NULL AND ratio IS NOT NULL AND ratio >= 0
        GROUP BY GROUPING SETS ((street, bucket, side), (street, side))
    """


def _zero_groups() -> dict[str, int]:
    return {g: 0 for g in STRENGTH_GROUPS}


class _Mix:
    """Bets, called, shown, groups and categories of one showdown cell."""

    __slots__ = ("bets", "called", "shown", "groups", "cats")

    def __init__(self):
        self.bets = self.called = self.shown = 0
        self.groups = _zero_groups()
        self.cats: dict[str, int] = {}

    def add(self, street: str, n: int, called: bool, shown: bool, hv) -> None:
        self.bets += n
        if called:
            self.called += n
            if shown:
                self.shown += n
                key = hv_key(street, hv)
                self.cats[key] = self.cats.get(key, 0) + n
                self.groups[STRENGTH_GROUP_OF.get(key, "other")] += n


def _sd_cell(mix: _Mix | None, bucket: str, call_needed, steps) -> ShowdownCell:
    m = mix or _Mix()
    # DuckDB can emit GROUP BY rows in any order. Keep the serialized
    # categories stable when another session type is imported.
    return ShowdownCell(bucket=bucket, bets=m.bets, called=m.called, shown=m.shown,
                        groups=dict(m.groups), cats={k: v for k, v in sorted(m.cats.items()) if v},
                        call_needed=call_needed, steps=steps)


def _showdowns(rows: list[tuple], session: str, cohort: str, line: str, pot: str, hands: int,
               unstored: int) -> ShowdownsResponse:
    mixes: dict[tuple, _Mix] = {}
    bands: dict[tuple, list[float] | None] = {}
    names = dict(_SD_STREETS)
    for part, street, bucket, side, called, shown, hv, n, q in rows:
        st = names[int(street)]
        if part == "q":
            b = None if int(bucket) < 0 else int(bucket)
            bands[(st, b, int(side))] = _band(q)[0]
            continue
        for b in (int(bucket), None):
            mixes.setdefault((part, st, b, int(side)), _Mix()).add(
                st, int(n), bool(called), bool(shown), hv)

    plain = line == "all" and pot == "all"

    def side_of(st: str, part: str, side: int) -> ShowdownSide:
        def needed(b):
            # Bettors only; none on raises and on no_room (it mixes short bets and all-in raises)
            if part != "b" or line == "raise" or b == NO_ROOM:
                return None
            return bands.get((st, b, side))

        steps = None
        if plain and side == 1:
            # The target's own hands of the vs-me totals: he called a bet (bettors; `skipc`: also
            # after another player called it, as his stored answer counts) or was called
            # (callers) on the street, then he went to showdown (§9.1). The counts are per bet
            # and per call and read the bettor's or the caller's showdown, so in multiway pots
            # the opened hands can differ from them by a few (the tooltip says so)
            steps = [showdown_line_step(st, part), {"k": "result", "v": "went_to_showdown"}]
        cells = [_sd_cell(mixes.get((part, st, _CODE_OF[bid], side)), bid,
                          needed(_CODE_OF[bid]), None)
                 for bid in POST_SIZE_BUCKETS]
        total = _sd_cell(mixes.get((part, st, None, side)), "all", needed(None), steps)
        return ShowdownSide(cells=cells, total=total)

    streets = [ShowdownStreet(
        street=st,
        bettors=ShowdownSides(field=side_of(st, "b", 0), vs_me=side_of(st, "b", 1)),
        callers=ShowdownSides(field=side_of(st, "c", 0), vs_me=side_of(st, "c", 1)))
        for _code, st in _SD_STREETS]
    return ShowdownsResponse(session_type=session, cohort=cohort, line=line, pot=pot,
                             hands=hands, streets=streets, unstored=unstored)


def compute_showdowns(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                      cohort: str = "all", line: str = "all", pot: str = "all",
                      rules: player_markers.ClassRules | None = None) -> ShowdownsResponse:
    """What they show down (FIELD.md §9; contract `ShowdownsResponse`). `line` / `pot` are
    validated by the router (422)."""
    if line not in SHOWDOWN_LINES or pot not in SHOWDOWN_POTS:
        raise ValueError(f"bad line / pot: {line!r} / {pot!r}")
    rules = player_markers.get_rules(db) if rules is None else rules
    hands, unstored = _target_counts(db, target, workspace_id, fsql, fparams)
    rows: list[tuple] = []
    if hands:
        c = _Ctx(db, target, workspace_id, fsql, fparams, cohort, rules)
        rows = db.execute(_showdowns_sql(c, line, pot), c.params).fetchall()
    return _showdowns(rows, target.session, cohort, line, pot, hands, unstored)


def empty_showdowns(session: str, cohort: str = "all", line: str = "all",
                    pot: str = "all") -> ShowdownsResponse:
    """No target: both streets, every side and bucket present, with zeros."""
    return _showdowns([], session, cohort, line, pot, 0, 0)


# ── §14.6 What a name showed by size ────────────────────────────────────────────────────────

_NAME_STREETS = ((1, "flop"), (2, "turn"), (3, "river"))


def _name_sql(target: Target, workspace_id: int) -> tuple[str, str]:
    """(his bets, his answers) grouped: his flop / turn / river bets (kind 1) by bucket, outcome,
    shown and hand value; his answers to other players' bets (kind 1: spots under the postflop
    raise codes) by bucket and answer. Every hand of his in the workspace and session type."""
    mine = f"hp.player_id = ? AND {_rows_where('hp', target, workspace_id)}"
    ws = int(workspace_id)
    raises = min(S["check_raise"], S["bet_raise"])
    bets = f"""
        SELECT b.street, b.bucket, b.outcome, {_shown_sql('hp', 'b.street')} AS shown,
               {_hv_case('hp', 'b.street')} AS hv, COUNT(*) AS n
        FROM hp_bets b JOIN hand_players hp ON hp.id = b.hp_id
        WHERE b.workspace_id = {ws} AND b.kind = 1 AND b.street IN (1, 2, 3) AND {mine}
        GROUP BY ALL
    """
    answers = f"""
        SELECT a.street, a.bucket, a.answer, COUNT(*) AS n
        FROM hp_bet_answers a JOIN hand_players hp ON hp.id = a.hp_id
        WHERE a.workspace_id = {ws} AND a.street IN (1, 2, 3) AND a.spot < {raises} AND {mine}
        GROUP BY ALL
    """
    return bets, answers


def _name_sizes(player_id: int, session: str, hands: int, unstored: int, bet_rows: list[tuple],
                answer_rows: list[tuple]) -> NameSizesResponse:
    bets: dict[tuple, _Mix] = {}
    folds: dict[tuple, int] = {}
    answers: dict[tuple, list[int]] = {}
    names = dict(_NAME_STREETS)
    for street, bucket, outcome, shown, hv, n in bet_rows:
        st = names[int(street)]
        for b in (int(bucket), None):
            bets.setdefault((st, b), _Mix()).add(st, int(n), int(outcome) == 1, bool(shown), hv)
            if int(outcome) == 0:
                folds[(st, b)] = folds.get((st, b), 0) + int(n)
    for street, bucket, answer, n in answer_rows:
        st = names[int(street)]
        for b in (int(bucket), None):
            into = answers.setdefault((st, b), [0, 0, 0])
            into[int(answer)] += int(n)

    def bet_cell(st: str, b, bid: str) -> NameSizeCell:
        m = bets.get((st, b)) or _Mix()
        return NameSizeCell(bucket=bid, bets=m.bets, all_fold=_freq(folds.get((st, b), 0), m.bets),
                            called=m.called, shown=m.shown, groups=dict(m.groups))

    def answer_cell(st: str, b, bid: str) -> NameAnswerCell:
        f, c, r = answers.get((st, b), (0, 0, 0))
        n = f + c + r
        return NameAnswerCell(bucket=bid, faced=n, fold=_freq(f, n), call=_freq(c, n),
                              raise_=_freq(r, n))

    streets = [NameSizeStreet(
        street=st,
        cells=[bet_cell(st, _CODE_OF[bid], bid) for bid in POST_SIZE_BUCKETS],
        total=bet_cell(st, None, "all"),
        answers=[answer_cell(st, _CODE_OF[bid], bid) for bid in POST_SIZE_BUCKETS],
        answers_total=answer_cell(st, None, "all"),
    ) for _code, st in _NAME_STREETS]
    return NameSizesResponse(player_id=int(player_id), session_type=session, hands=hands,
                             streets=streets, unstored=unstored)


def compute_name_sizes(db, workspace_id: int, player_id: int,
                       session: str = "cash") -> NameSizesResponse:
    """What a name showed by size (FIELD.md §14.6; contract `NameSizesResponse`): over every
    hand of his in the workspace and session type, no filter (names are short-lived)."""
    target = Target.player(int(player_id), session)
    ws = int(workspace_id)
    hands, unstored = db.execute(
        f"SELECT COUNT(*), COUNT(DISTINCT hp.hand_id) FILTER (WHERE hp.h2n_bets IS NULL) "
        f"FROM hand_players hp WHERE hp.player_id = ? AND {_rows_where('hp', target, ws)}",
        [int(player_id)]).fetchone()
    hands, unstored = int(hands or 0), int(unstored or 0)
    bet_rows: list[tuple] = []
    answer_rows: list[tuple] = []
    if hands:
        bets_sql, answers_sql = _name_sql(target, ws)
        bet_rows = db.execute(bets_sql, [int(player_id)]).fetchall()
        answer_rows = db.execute(answers_sql, [int(player_id)]).fetchall()
    return _name_sizes(player_id, target.session, hands, unstored, bet_rows, answer_rows)


# ── Caches (FIELD.md §17.2) ─────────────────────────────────────────────────────────────────

# One LRU per reader: finished responses (< 100 KB each) per (workspace, target ids, session,
# filter SQL + params, extra parameters, hero ids, class rules hash, manual class counter); cleared on every data change (the fill and the classification passes bump too), and
# not stored when the data moved during the compute.
_CACHE_SIZE = 32
_lock = threading.Lock()
_caches: dict[str, OrderedDict] = {
    "responses": OrderedDict(), "aggression": OrderedDict(), "showdowns": OrderedDict(),
    "name_sizes": OrderedDict(),
}


@data_generation.on_bump
def clear_cache() -> None:
    with _lock:
        for c in _caches.values():
            c.clear()


def _cached(name: str, key: tuple, compute: Callable[[], Any]):
    cache = _caches[name]
    with _lock:
        hit = cache.get(key)
        if hit is not None:
            cache.move_to_end(key)
            return hit
    gen = data_generation.current()
    out = compute()
    with _lock:
        if data_generation.current() == gen:
            cache[key] = out
            while len(cache) > _CACHE_SIZE:
                cache.popitem(last=False)
    return out


def _key(db, target: Target, workspace_id: int, fsql: str, fparams: list,
         extra: tuple) -> tuple:
    return (int(workspace_id), target.ids, target.session, fsql, param_key(fparams), extra,
            *cache_extras(db, workspace_id))


def cached_responses(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                     cohort: str = "all") -> ResponsesResponse:
    rules = player_markers.get_rules(db)
    return _cached("responses",
                   _key(db, target, workspace_id, fsql, fparams, (cohort,)),
                   lambda: compute_responses(db, target, workspace_id, fsql, fparams, cohort,
                                             rules=rules))


def cached_aggression(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                      cohort: str = "all") -> AggressionResponse:
    rules = player_markers.get_rules(db)
    return _cached("aggression",
                   _key(db, target, workspace_id, fsql, fparams, (cohort,)),
                   lambda: compute_aggression(db, target, workspace_id, fsql, fparams, cohort,
                                              rules=rules))


def cached_showdowns(db, target: Target, workspace_id: int, fsql: str, fparams: list,
                     cohort: str = "all", line: str = "all",
                     pot: str = "all") -> ShowdownsResponse:
    rules = player_markers.get_rules(db)
    return _cached("showdowns",
                   _key(db, target, workspace_id, fsql, fparams, (cohort, line, pot)),
                   lambda: compute_showdowns(db, target, workspace_id, fsql, fparams, cohort,
                                             line, pot, rules))


def cached_name_sizes(db, workspace_id: int, player_id: int,
                      session: str = "cash") -> NameSizesResponse:
    return _cached("name_sizes", (int(workspace_id), int(player_id), session),
                   lambda: compute_name_sizes(db, workspace_id, player_id, session))
