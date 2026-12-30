"""Split reports (POST /api/reports/split): one row per group of the chain's hands.

Types (frontend types.ts `SplitType`):

- plain types, over the chain's case hands: ``results`` (stakes + fast-fold flag + table
  size), ``positions`` (BB, SB, BTN, CO, MP, EP), ``stack_sizes`` (hero starting stack in bb:
  [0;40), [40;80), [80;120), [120;200), [200;300), ≥ 300), ``hour_of_day`` (start hour on the
  computer's clock: hands.played_at is the UTC start converted to local time with the room's
  shift, app/clock.py, as Hand2Note converts the UTC start to local), ``table_size``,
  ``rooms`` (sites, in Hand2Note's room order), ``day_of_week`` (Sunday first),
  ``month_of_year``, ``month`` ("2025 March"), ``year`` (local calendar
  with the configured day start), ``format`` (Mimir Poker's own: fast-fold or regular tables,
  row filter the `mode` step),
  ``preflop_category`` (all 169 classes, docs/specs/PREFLOP-GROUPS.md), ``sessions`` (the
  target's sessions, `_session_keys`) and the Flop / Turn / River Hand splits (hand-value
  category);
- action types, relative to the chain's hit point: ``next_actions`` (hero's next decision),
  ``faced_next`` (the villains' answer to a hero action) and ``bet_sizing`` (bucket of the
  hit action; only when the chain has one). Rows are evaluated with `app.reports.spots`
  exactly as the step a row's `filter` adds, so a clicked row opens a page with the same
  numbers.

Columns come from the recipe of the page each row opens. Mixed reports rank frequency
and profit first. A row only fills its own columns. See stat_sets.split_columns.
Values: `stat_values` over the row's
case hands (Acc: money, showdown, General row bits, the Reports' Ag., the pot at the hit, the
weak-hand and vs.-user Action Profit), plus per row what the set needs: time stats (EV Won / h,
Hands / h; Duration and Avg. Tables for the session / table kinds), the Next / Faced tables and
the alternative-action profits of the row's page (`grouped_tables`, `grouped_alt`: one pass for
all rows of a plain split or Bet Sizing; Next Actions / Faced Next rows take them from the row's
own resolved page, `split`). Faced Next rows are villain actions and have no Action Profit.

Sessions types: ``tables`` (one row per hands.table_name of the case
hands, by name; hands without a table name are left out) with the table kind's columns
(Avg. Tables left out, as Hand2Note's Tables split); ``players`` (one row per opponent dealt in
to the case hands, every opponent, by name in ordinal order as Hand2Note sorts them) with
the OPPONENT's own numbers in those hands under the opponent kind's columns,
Won From User being what the opponent won from the user (the hand's first hero-account seat;
`won_from_user`).

Plain rows with at least 2 hands also carry `variance` (`row_variance`: the row's bb/100 with
its 95% interval, the results graph's rule; frontend types.ts `SplitRow.variance`). Mimir
Poker's own, for Results' interval bars: no value of the row changes, and the other split
types have none.

Rows with no case are dropped (Bet Sizing call / fold buckets stay with any sample, like the
stat popup). `summary` (only with more than one row): counts and money add up (stack boundaries count once), percentages
are recomputed from the summed cases and samples (Next Actions / Faced Next included: their
Opp-s add up over sibling rows, as Hand2Note shows them), per-hand averages are sample-weighted
(Bet Sizing's Stat Value sample = max(summed cases, largest single sample)); time stats merge
as Hand2Note shows them merged (app/sessions_h2n.py: Duration spans join where they touch,
played slots are counted once, so Hands / h = summed hands / joined played time).

Hand2Note split types not built, and why (each needs data we don't store):

- Positions with heads-up and straddle rows ('Small Blind, Heads-up', 'Big Blind, Heads-up',
  straddles, UTG5/6 apart) and Positions Full Ring (one row per exact seat, 'Under the Gun #1'
  ...): hand_players.h2n_pos stores only the 6-max group (heads-up blinds folded into SB / BB,
  every early full-ring seat in EP), and the `pos` step filters that column. Both need the exact
  Hand2Note position stored per row (a new column, a STAT_VERSION rebuild) and `pos` values for
  the new rows, which would also change what an existing SB / BB filter matches.
- In Position / Out of Position / Undefined and Hero vs. Villain Positions: both read the
  villains' positions at the chain's hit action (Hand2Note's report has many rows for it);
  nothing stored per hand holds them (the matcher's
  ipl / oopl bits are per General row, not per hit), and there is no villain-position chain
  step for a row to add.
- Number of Tables: tables the player had open at the hand's start, counted over all his hands
  of the session type with each hand's maximum duration; we store neither the per-hand
  maximum duration nor such a count, and a row would need a chain step that recomputes it.
- Number of Fishes: Hand2Note's fish count of a hand does not change after the import; our
  player types are recomputed per workspace after every import
  (app/player_classification.py), so a stored count would go stale, and the counting rule
  (which seats, at which moment) has not been worked out.
- Flop / Turn / River Board: board textures are computed per stat popup row from its record
  (app/hand_value.py), not stored per hand, and there is no board-texture chain step.
- Effective Stack Sizes: the effective stack in bb at the chain's hit action
  when the hit is an action, else at the hand
  start (the player's effective initial stack / main blind), bucketed by the
  Stack Sizes ranges. Neither value is stored: hand_players.stack_bb is the player's own
  starting stack, and the stat popup's per-action effective stack (app/popup_records.py) is
  computed inside the popup records, not kept per hit. A row also needs a chain step that
  filters on the effective stack at the previous step's hit (a new spot step kind evaluated on
  the replayed sequence, like `betsize`), and Hand2Note's effective-stack rule at the hand
  start has not been built. The Stack Sizes ranges are fixed here (STACK_RANGES); Hand2Note's
  are user-editable (the Stack Sizes dialog) and shared by both splits.

Not built yet although the data is stored:

- Preflop / Flop / Turn / River Action: for
  each hand where hero acted on the street, one row per action type possible at hero's LAST
  decision on that street, the row being hero's actions on the street with the last one
  replaced by that action (so the hand is listed under every alternative, like Next Actions
  opportunities); Fold gives no row when a check was possible. A row opens the filter-dialog
  Action row for that line with the last action as the street's last (preflop or postflop Action rows).
  Row order: shorter lines first, then action by action in the order Fold, Call,
  Raise, Check, Bet (not longer lines first). The actions and the possible actions come from hand_players.h2n_seq and
  the rows' filters from `line` steps (the filter dialog's Actions rows,
  frontend lib/lines/dsl.ts rowsToDsl). What is missing is the work: the possible-action set
  at a decision in our sequence decoder, the mapping of every line
  Hand2Note offers (one, two and longer lines, per street) onto Actions rows, and tests from
  that.
"""

from __future__ import annotations

import bisect
import dataclasses
from datetime import timedelta
import math
import re
import sys

from app.popup_records import sizing_order as _sizing_order
from app.concurrency import heavy_slot
from app.date_filters import calendar_sql
from app.duck import fetch_arrow
from app.h2n.first import (GROUP_CODE, GROUP_SHIFT, LIMP_CHOICES, decode_first,
                           group_keys, limp_group_sql, start_code)
from app.h2n.rows import ROWS
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE
from app.hand_facts import candidates
from app.hand_value import (OTHER, OTHER_LABEL, STREET_CATEGORIES, category_bit, is_weak,
                             mask_categories)
from app.popup_records import _size_hits, final_pot_bb, pot_at_bb
from app.reports import spots, stat_sets
from app.room_names import room_name
from app.reports.fact_plan import HIT_EFF, HIT_HERO, HIT_STREET, nf_code
from app.reports.chain import (
    _EV, _FROM, _RAKE, EV_BB, ORDER, POS_NAMES, RAKE_BB, TABLE_MAX_BYTES, WON_BB,
    CLASSES, RANKS, HandRec, Resolution, card_class, card_class_sql, h2n_ap_bb,
    SeqSource,
    FAST_FOLD, LIMIT_BB_SQL, POS_SQL, STACK_BB_SQL, is_chip_stakes,
    case_filter, case_row_filter, case_rows_join, iter_case_seqs, iter_records, stack_caption,
    stakes_caption, report_currency,
)
from app.sessions_h2n import (EMPTY_TIME, SLOT_SECONDS, TimeStats, epoch_s, hand_slots,
                              merge_all, time_stats)

POSITION_ORDER = ("BB", "SB", "BTN", "CO", "MP", "EP", "BBHU", "SBHU")
# Lower bound included, upper bound excluded. Manual filters can still include both.
STACK_RANGES: tuple[tuple[float, float | None], ...] = (
    (0, 40), (40, 80), (80, 120), (120, 200), (200, 300), (300, None),
)
ENTRY_HEADERS = {
    "results": "Game Type", "positions": "Position", "stack_sizes": "Stack Size",
    "hour_of_day": "Hour of Day", "table_size": "Table Size", "format": "Format", "next_actions": "Next Actions",
    "faced_next": "Faced Next", "bet_sizing": "Bet Sizing", "tables": "Tables",
    "players": "Players", "tournaments": "ID #",
    # Hand2Note's Flop / Turn / River Hand reports: the first column's header is the report name
    "flop_hand": "Flop Hand", "turn_hand": "Turn Hand", "river_hand": "River Hand",
    # The first column's header Hand2Note shows: "Room" for Poker Rooms, the report name for the
    # others
    "rooms": "Room", "day_of_week": "Day of Week", "month_of_year": "Month of Year",
    "month": "Month", "year": "Year", "preflop_category": "Preflop Hand Category",
    # The Sessions report's first column header: the report name
    "sessions": "Sessions",
}
# Flop / Turn / River Hand split type -> its street
HAND_SPLITS = {"flop_hand": "flop", "turn_hand": "turn", "river_hand": "river"}


# Bit positions (ROWS[key].bit) Acc.add reads, looked up once.
_B_V01, _B_V02, _B_P07, _B_P01, _B_P13 = (
    ROWS[k].bit for k in ("V01", "V02", "P07", "P01", "P13"))
_B_C01, _B_C02, _B_C03 = (ROWS[k].bit for k in ("RC01", "RC02", "RC03"))
# The expression Ag. (`stat_values`, default_stats=False): Flop / Turn / River Bet or Raise and
# Flop / Turn / River Call, Hand2Note's per-hand single-action stats
_E_AG = tuple(f"E_{st}_{k}" for k in ("BR", "C") for st in ("FLOP", "TURN", "RIVER"))
_B_E_AG = tuple(ROWS[k].bit for k in _E_AG)
assert all(ROWS[k].mask == "post" for k in ("RC01", "RC02", "RC03", *_E_AG))
assert all(ROWS[k].mask == "pre" for k in ("V01", "V02", "P07", "P01", "P13"))
_STREET_NAMES = ("flop", "turn", "river")
# Hand-value indices flagged weak per postflop street (Action Profit Weak), index 1..3
_WEAK = (None, *(frozenset(i for i in range(len(STREET_CATEGORIES[st])) if is_weak(st, i))
                   for st in _STREET_NAMES))


def _weak(h, street) -> bool:
    """Hand2Note's weak hand: known cards and a weak hand value on the hit street (a preflop
    hit, or none, reads the flop). A street the player did not see has no value: not weak."""
    s = 1 if not street else street
    hv = (h.hv_flop, h.hv_turn, h.hv_river)[s - 1]
    return hv is not None and hv in _WEAK[s]


# ── accumulators ─────────────────────────────────────────────────────────


class Acc:
    """Raw sums of one row (cases only, plus the opportunity count). `ag_*`: the Reports' Ag.
    of the hand-start default report (bets + raises, calls, hands with either); `agx_*`: the
    expression Ag. of every other report (bet-or-raise hands and call hands summed over flop,
    turn and river);
    `pot`: Average Pot Size; `weak_*` / `vs_*`:
    Action Profit of the weak-hand / vs.-user cases; `c0x` / `p01` / `p13`: the Reports rows
    RC01-RC03 (C-Bet, barrels), P01 and P13 (4Bet Range) over the cases."""

    __slots__ = ("hands", "opps", "won", "won_bb", "ev", "ev_bb", "rake", "rake_bb", "won_nsd",
                 "won_nsd_bb", "sq", "flop_win_sd", "win",
                 "ap", "ap_n", "vpip_c", "vpip_o", "pfr_c", "pfr_o", "tb_c", "tb_o",
                 "ag_br", "ag_c", "ag_o", "flop", "flop_sd", "flop_win",
                 "c01_o", "c01_c", "c02_o", "c02_c", "c03_o", "c03_c", "p01_o",
                 "p01_c", "p13_o", "p13_c", "pot", "pot_n", "weak_ap", "weak_n", "vs_ap", "vs_n",
                 "agx_br", "agx_c", "max_opps")

    def __init__(self):
        for s in self.__slots__:
            setattr(self, s, 0)

    def add(self, h: HandRec, ap: float | None = None, pot: float | None = None,
            street: int | None = None, vs: bool = False) -> None:
        """One case hand. `ap`: Action Profit of the hit when it is the player's own action;
        `pot`: the pot at the hit; `street`: the hit street (weak hand); `vs`: the hit action
        is vs. the user."""
        self.hands += 1
        self.won += h.won
        self.won_bb += h.won_bb
        self.ev += h.ev
        self.ev_bb += h.ev_bb
        self.rake += h.rake
        self.rake_bb += h.rake_bb
        self.sq += h.won_bb * h.won_bb
        self.win += h.win
        if not h.sd:
            self.won_nsd += h.won
            self.won_nsd_bb += h.won_bb
        if ap is not None:
            self.ap += ap
            self.ap_n += 1
            if _weak(h, street):
                self.weak_ap += ap
                self.weak_n += 1
            if vs:
                self.vs_ap += ap
                self.vs_n += 1
        if pot is not None:
            self.pot += pot
            self.pot_n += 1
        pre_o, pre_c, post_o, post_c = h.pre_opp, h.pre_case, h.post_opp, h.post_case
        self.vpip_c += (pre_c >> _B_V01) & 1
        self.vpip_o += (pre_o >> _B_V01) & 1
        self.pfr_c += (pre_c >> _B_V02) & 1
        self.pfr_o += (pre_o >> _B_V02) & 1
        self.tb_c += (pre_c >> _B_P07) & 1
        self.tb_o += (pre_o >> _B_P07) & 1
        self.p01_c += (pre_c >> _B_P01) & 1
        self.p01_o += (pre_o >> _B_P01) & 1
        self.p13_c += (pre_c >> _B_P13) & 1
        self.p13_o += (pre_o >> _B_P13) & 1
        self.c01_c += (post_c >> _B_C01) & 1
        self.c01_o += (post_o >> _B_C01) & 1
        self.c02_c += (post_c >> _B_C02) & 1
        self.c02_o += (post_o >> _B_C02) & 1
        self.c03_c += (post_c >> _B_C03) & 1
        self.c03_o += (post_o >> _B_C03) & 1
        br, c = h.ag_br, h.ag_c
        if br or c:
            self.ag_br += br
            self.ag_c += c
            self.ag_o += 1
        b0, b1, b2, b3, b4, b5 = _B_E_AG
        self.agx_br += ((post_c >> b0) & 1) + ((post_c >> b1) & 1) + ((post_c >> b2) & 1)
        self.agx_c += ((post_c >> b3) & 1) + ((post_c >> b4) & 1) + ((post_c >> b5) & 1)
        if post_c & ROWS["E_FLOP_ANY"].flag:
            self.flop_win_sd += h.sd and h.win
            self.flop += 1
            self.flop_sd += h.sd
            self.flop_win += h.win

    def merge(self, other: "Acc") -> None:
        _merge(self, other)

    def copy(self) -> "Acc":
        a = Acc.__new__(Acc)
        for s in Acc.__slots__:
            setattr(a, s, getattr(self, s))
        return a


def _make_merge():
    """Acc.merge as straight-line code: every slot summed (max_opps: the largest sample)."""
    lines = [f"    a.{s} += b.{s}\n" for s in Acc.__slots__ if s != "max_opps"]
    src = ("def merge(a, b):\n" + "".join(lines)
           + "    a.max_opps = max(a.max_opps, b.max_opps, b.opps)\n")
    ns: dict = {}
    exec(src, ns)  # noqa: S102  (generated from the slot names, no input)
    return ns["merge"]


_merge = _make_merge()


# ── Arrow aggregation (plain chains, Players) ───────────────────────────
#
# The same sums as `Acc.add`, without one Python object per hand. Plain chains fetch one
# narrow row per case hand as Arrow, in hand insertion order (chain.ORDER), and sum each group
# with Arrow's single-threaded hash aggregate: it adds every group's floats one after another
# in row order, so the results are bit-identical to `Acc.add` over the same hands in the same
# order. Counts and bit sums are exact integers either way.


def _b(which: str, key: str) -> str:
    r = ROWS[key]
    col = r.case_column if which == "case" else r.opp_column
    return f"((COALESCE(hp.{col}, 0) >> {r.bit}) & 1)"


_SD = "COALESCE(hp.went_to_showdown, FALSE)"
_WIN = "COALESCE(hp.is_winner, FALSE)"
_DBL = "CAST({} AS DOUBLE)"
# a tournament row's result is in chips (won_chips; NULL on cash rows: the same float as before)
_WON = _DBL.format("COALESCE(hp.won_chips, hp.won, 0)")
# bb amounts as Hand2Note shows them (chain.h2n_bb)
_WON_BB = WON_BB
_FLOP = f"({_b('case', 'E_FLOP_ANY')} = 1)"
_AG_BR = "COALESCE(hp.h2n_ag_br, 0)"
_AG_C = "COALESCE(hp.h2n_ag_c, 0)"

# Acc slot -> per-row SQL (summed in row order); NULL rows are not added (won_nsd).
_ROW_FLOATS = {
    "won": _WON,
    "won_bb": _WON_BB,
    "ev": _DBL.format(_EV),
    "ev_bb": EV_BB,
    "rake": _DBL.format(_RAKE),
    "rake_bb": RAKE_BB,
    "sq": f"{_WON_BB} * {_WON_BB}",
    "won_nsd": f"CASE WHEN NOT {_SD} THEN {_WON} END",
    "won_nsd_bb": f"CASE WHEN NOT {_SD} THEN {_WON_BB} END",
}
_ROW_INTS = {
    "flop_win_sd": f"{_FLOP} AND {_SD} AND {_WIN}",
    "vpip_c": _b("case", "V01"), "vpip_o": _b("opp", "V01"),
    "pfr_c": _b("case", "V02"), "pfr_o": _b("opp", "V02"),
    "tb_c": _b("case", "P07"), "tb_o": _b("opp", "P07"),
    "win": f"CAST({_WIN} AS INTEGER)",
    "ag_br": _AG_BR, "ag_c": _AG_C,
    "ag_o": f"CASE WHEN {_AG_BR} + {_AG_C} > 0 THEN 1 ELSE 0 END",
    "agx_br": " + ".join(_b("case", k) for k in _E_AG[:3]),
    "agx_c": " + ".join(_b("case", k) for k in _E_AG[3:]),
    "c01_o": _b("opp", "RC01"), "c01_c": _b("case", "RC01"),
    "c02_o": _b("opp", "RC02"), "c02_c": _b("case", "RC02"),
    "c03_o": _b("opp", "RC03"), "c03_c": _b("case", "RC03"),
    "p01_o": _b("opp", "P01"), "p01_c": _b("case", "P01"),
    "p13_o": _b("opp", "P13"), "p13_c": _b("case", "P13"),
    "flop": _FLOP,
    "flop_sd": f"{_FLOP} AND {_SD}",
    "flop_win": f"{_FLOP} AND {_WIN}",
}
_ROW_SQL = ", ".join([f"{e} AS {c}" for c, e in _ROW_FLOATS.items()]
                     + [f"CAST({e} AS UTINYINT) AS {c}" for c, e in _ROW_INTS.items()])
_ROW_AGGS = [(c, "sum") for c in (*_ROW_FLOATS, *_ROW_INTS)] + [([], "count_all")]


def plain_groups(db, res: Resolution, keys: list[str],
                 extra: dict[str, str] | None = None) -> list[tuple[tuple, Acc]]:
    """(key values, Acc) per group of a SQL-backed resolution's case hands, by SQL key
    expressions (none = one group), in order of the groups' first hand (as `plain_split_groups`
    builds them)."""
    if not res.n_cases:
        return []
    return arrow_groups(db, keys, f"{res.from_sql} WHERE {res.where}", res.params, extra=extra)


def _case_row_sql(case: str) -> str:
    """`_ROW_SQL` counting only the rows where `case` holds (floats NULL, integers 0 on the
    other rows), plus `c_hands` (1 on a case row)."""
    return ", ".join([f"CASE WHEN {case} THEN {e} END AS {c}" for c, e in _ROW_FLOATS.items()]
                     + [f"CAST(CASE WHEN {case} THEN {e} ELSE 0 END AS UTINYINT) AS {c}"
                        for c, e in _ROW_INTS.items()]
                     + [f"CAST({case} AS UTINYINT) AS c_hands"])


def arrow_groups(db, keys: list[str], from_where: str, params: list, order: str = ORDER,
                 sort: list[tuple[str, str]] | None = None,
                 extra: dict[str, str] | None = None,
                 case: str | None = None) -> list[tuple[tuple, Acc]]:
    """`plain_groups` over any rows (`from_where`: FROM ... WHERE ... with aliases hp, h),
    summed in `order`. `sort`: Arrow sort keys of the groups (key columns k0, k1, ..., the
    hand count `count_all`); default: order of the groups' first row. `extra`: more Acc slots
    summed the same way ({slot: per-row SQL}, e.g. Action Profit).

    `case`: SQL condition of the rows that are cases (Next / Faced / Bet Sizing tables): the
    Acc sums and `hands` take only those rows (in `order`, skipping the others, so the floats
    are the same as summing the case rows alone), `opps` counts every row of the group, and a
    group without a case row has every sum at int 0, as an `Acc` that only counted
    opportunities."""
    names = [f"k{i}" for i in range(max(1, len(keys)))]
    kcols = [f"{k} AS k{i}" for i, k in enumerate(keys)] or ["1 AS k0"]
    extra = extra or {}
    if case is None:
        xsql = "".join(f", {e} AS {c}" for c, e in extra.items())
        row_sql, aggs = _ROW_SQL, list(_ROW_AGGS)
        vals = ["count_all"] + [c + "_sum" for c in (*_ROW_FLOATS, *_ROW_INTS, *extra)]
    else:
        xsql = "".join(f", CASE WHEN {case} THEN {e} END AS {c}" for c, e in extra.items())
        row_sql = _case_row_sql(case)
        aggs = _ROW_AGGS + [("c_hands", "sum")]
        vals = ["c_hands_sum"] + [c + "_sum" for c in (*_ROW_FLOATS, *_ROW_INTS, *extra)] + [
            "count_all"]
    tbl = fetch_arrow(db, f"SELECT {', '.join(kcols)}, {row_sql}{xsql} {from_where}{order}",
                      params)
    agg = tbl.group_by(names, use_threads=False).aggregate(
        aggs + [(c, "sum") for c in extra])
    del tbl
    agg = agg.select(names + vals)
    if sort:
        agg = agg.sort_by(sort)
    n = len(names)
    nx = len(_ACC_COLS)
    build = _build_acc   # slot order of _ACC_COLS
    # A NULL sum (no row added, e.g. won_nsd) stays int 0 like Acc.add; only columns that have
    # one are checked per group.
    nulls = [i for i, c in enumerate(vals) if agg.column(c).null_count]
    # DuckDB converts the aggregate to Python values faster than Arrow's to_pylist.
    rows = db.from_arrow(agg).fetchall()
    out = []
    nxx = nx + len(extra)
    for r in rows:
        v = r[n:]
        if nulls and any(v[i] is None for i in nulls):
            v = tuple(0 if x is None else x for x in v)
        acc = build(v[:nx])
        for c, x in zip(extra, v[nx:nxx]):
            setattr(acc, c, x)
        if case is not None:
            acc.opps = v[nxx]
        out.append((r[:n], acc))
    return out


def plain_acc(db, res: Resolution) -> Acc:
    """Acc of all case hands of a plain resolution."""
    groups = plain_groups(db, res, [])
    return groups[0][1] if groups else Acc()


_TIME_COLS = f"h.played_at, h.table_name, COALESCE(h.game_mode = '{FAST_FOLD}', FALSE)"


def plain_times(db, res: Resolution, key: str | None = None) -> dict:
    """{key value: (hand starts, table names, fast-fold flags)} of a SQL-backed resolution's
    case hands, in hand order (the inputs of `time_stats`)."""
    out: dict = {}
    if not res.n_cases:
        return out
    k = key or "NULL"
    for kv, t, tab, fast in db.execute(
            f"SELECT {k}, {_TIME_COLS} {res.from_sql} WHERE {res.where}{ORDER}",
            res.params).fetchall():
        ent = out.get(kv)
        if ent is None:
            ent = out[kv] = ([], [], [])
        ent[0].append(t)
        ent[1].append(tab)
        ent[2].append(fast)
    return out


_ACC_COLS = ("hands", *_ROW_FLOATS, *_ROW_INTS)   # order of the aggregate columns


def _make_acc_builder(names: tuple[str, ...]):
    """fn(values in `names` order) -> Acc, every other slot 0 (one tuple assignment)."""
    rest = [s for s in Acc.__slots__ if s not in names]
    src = (f"def build(vals):\n    a = new(Acc)\n"
           f"    {', '.join('a.' + n for n in names)}, = vals\n"
           + "".join(f"    a.{n} = 0\n" for n in rest) + "    return a\n")
    ns = {"Acc": Acc, "new": object.__new__}
    exec(src, ns)  # noqa: S102  (generated from the slot names above, no input)
    return ns["build"]


_build_acc = _make_acc_builder(_ACC_COLS)


def _pct(a, b):
    return a / b * 100.0 if b else None


def _dispersion(acc: Acc) -> float | None:
    """Population standard deviation of won bb per case (Hand2Note's Dispersion divides by N
    and has no sample minimum: one case gives 0, no case gives None)."""
    n = acc.hands
    if not n:
        return None
    mean = acc.won_bb / n
    var = acc.sq / n - mean * mean
    return math.sqrt(var) if var > 0 else 0.0


def _per(a, n, k=1.0):
    return a / n * k if n else None


def row_variance(acc: Acc) -> dict | None:
    """A row's win rate with its spread, in the shape of the results graph's variance
    (models.VarianceStats) and by the same rule (api/reports.graph_series): the sample standard
    deviation of won bb per case hand (divided by n - 1), the 95% interval bb/100 +/- 1.96 x
    SD x 100 / sqrt(n), rounded as there. Read from the row's own sums (`won_bb`, `sq`), so it
    centres on the row's Win Rate. Mimir Poker's own (Results' interval bars), not a Hand2Note
    column: it changes no value of the row. None under 2 hands, as the graph."""
    n = acc.hands
    if n < 2:
        return None
    mean = acc.won_bb / n
    ss = acc.sq - n * mean * mean   # sum of squared deviations from the mean
    sd = math.sqrt(ss / (n - 1)) if ss > 0 else 0.0
    winrate = round(mean * 100, 2)
    se = sd * 100 / math.sqrt(n)
    return {"sd_bb": round(sd, 4), "sd_bb100": round(sd * 10, 2), "winrate_bb100": winrate,
            "ci_lower_bb100": round(winrate - 1.96 * se, 2),
            "ci_upper_bb100": round(winrate + 1.96 * se, 2), "n": n}


# +infinity on the wire: JSON has no infinity, so the largest double stands for it (Hand2Note
# shows "∞" for an infinite or very large value); frontend lib/reports/format-value.ts reads it
# back as infinity, shown "∞".
WIRE_INF = sys.float_info.max


def _ratio(br: int, c: int) -> float | None:
    """Ag. = bets and raises / calls as Hand2Note divides them: x / 0 is +infinity, shown
    "∞" (side-by-side comparison: a Players row with a flop bet and no call), 0 / 0 is NaN,
    shown "--".
    Both paths: the default report's Ag. (bets and raises / calls, sample = the hands with
    either) and the Aggression expression."""
    if c:
        return br / c
    return WIRE_INF if br else None


# A values key set to 1 when Avg. Tables is None because the hands include fast-fold hands
# (sessions_h2n module docstring): the screens say why there is no number
# (frontend lib/reports/types.ts SplitRow.values, SpotStat.fast_fold).
FAST_FOLD_TABLES = "avg_tables_fast_fold"


def stat_values(acc: Acc, total: int = 0, *, default_stats: bool = True,
                ts: TimeStats | None = None, deep: dict | None = None,
                sizing_sample: bool = False) -> dict:
    """Every stat of the registry (app/reports/stat_sets.py) of one row, plus the sample keys.

    `default_stats`: use the hand-start report's Ag. including preflop, else the
    postflop Aggression expression. `ts`: time stats
    of the same hands (EV Won / h, Hands / h, Duration, Avg. Tables). `deep`: {"next": table,
    "faced": table, "alt": {type: [sum, count]}} for the next-action % and the alternative-action
    profits. `sizing_sample`: Bet Sizing Summary's Stat Value sample (see `action_split`)."""
    n = acc.hands
    sample = max(n, acc.max_opps) if sizing_sample else acc.opps
    p01 = (acc.p01_c * acc.p13_c / acc.p01_o / acc.p13_o * 100.0
           if acc.p01_o and acc.p13_o else None)
    v = {
        "hands": n, "opps": acc.opps, "total_hands": total,
        "hits1000": n / total * 1000.0 if total else None,
        "stat_value": _pct(n, sample), "stat_value_opps": sample,
        "vpip": _pct(acc.vpip_c, acc.vpip_o), "vpip_opps": acc.vpip_o,
        "pfr": _pct(acc.pfr_c, acc.pfr_o), "pfr_opps": acc.pfr_o,
        "threebet": _pct(acc.tb_c, acc.tb_o), "threebet_opps": acc.tb_o,
        "ag": _ratio(acc.ag_br, acc.ag_c), "ag_opps": acc.ag_o,
        "wtsd": _pct(acc.flop_sd, acc.flop), "wtsd_opps": acc.flop,
        "wsd": _pct(acc.flop_win_sd, acc.flop_sd), "wsd_opps": acc.flop_sd,
        "wwsf": _pct(acc.flop_win, acc.flop), "wwsf_opps": acc.flop,
        "won_hand": _pct(acc.win, n),
        "won": acc.won, "won_bb": acc.won_bb, "won_ev": acc.ev, "won_ev_bb": acc.ev_bb,
        "bb100": _per(acc.won_bb, n, 100.0), "ev_bb100": _per(acc.ev_bb, n, 100.0),
        "won_nsd_bb100": _per(acc.won_nsd_bb, n, 100.0),
        "rake": acc.rake, "rake_bb100": _per(acc.rake_bb, n, 100.0),
        "dispersion": _dispersion(acc),
        "avg_pot": _per(acc.pot, acc.pot_n), "avg_pot_n": acc.pot_n,
        # Hand2Note's All-in EV difference: Won - Won EV
        "ev_diff": acc.won - acc.ev,
        # Won From User needs the user's seat per hand: callers fill it (`won_from_user`)
        "won_from_user": None,
        "ap_bbs": acc.ap if acc.ap_n else None, "ap_bbh": _per(acc.ap, acc.ap_n),
        "ap_n": acc.ap_n,
        "ap_weak": _per(acc.weak_ap, acc.weak_n), "ap_weak_n": acc.weak_n,
        "ap_vs_user": _per(acc.vs_ap, acc.vs_n), "ap_vs_user_n": acc.vs_n,
        "cbet_flop": _pct(acc.c01_c, acc.c01_o), "cbet_flop_opps": acc.c01_o,
        "barrel2_turn": _pct(acc.c02_c, acc.c02_o), "barrel2_turn_opps": acc.c02_o,
        "barrel3": _pct(acc.c03_c, acc.c03_o), "barrel3_opps": acc.c03_o,
        "four_bet_range": p01, "four_bet_range_opps": min(acc.p01_o, acc.p13_o),
    }
    if not default_stats:
        # Ag. outside the hand-start default report: Hand2Note counts it as the Aggression
        # expression over the hands: (flop + turn + river bet-or-raise cases) /
        # (flop + turn + river call cases), one case per row per hand and street.
        # As in General, Mimir Poker shows the sum of cases on both sides.
        # These sample rules for Ag. and 4Bet Range are not checked against
        # Hand2Note's output.
        v["ag"] = _ratio(acc.agx_br, acc.agx_c)
        v["ag_opps"] = acc.agx_br + acc.agx_c
    if ts is not None:
        hours = ts.played_s / 3600.0
        v.update(duration=ts.duration_s if n else None, hands_h=ts.hands_per_hour,
                 avg_tables=ts.avg_tables, ev_h=acc.ev / hours if ts.played_slots else None)
        if ts.fast_fold:
            v[FAST_FOLD_TABLES] = 1
    if deep is not None:
        for which in ("next", "faced"):
            for (street, key), a in (deep.get(which) or {}).items():
                sid = stat_sets.next_id(which, street, key)
                v[sid] = _pct(a.hands, a.opps)
                v[sid + ":opps"] = a.opps
        alt = deep.get("alt") or {}
        for sid, typ in stat_sets.ALT_PROFITS.items():
            sm, cnt = alt.get(typ, (0.0, 0))
            v[sid] = sm / cnt if cnt else None
            v[sid + "_n"] = cnt
    return v


def pick(values: dict, ids, built: set | None = None) -> dict:
    """`values` reduced to the stat ids `ids`, their sample keys and FAST_FOLD_TABLES. `built`:
    the ids the row computes (split_columns); any other id is None."""
    out = {}
    for i in ids:
        d = stat_sets.stat_def(i)
        out[i] = values.get(i) if built is None or i in built else None
        if d.sample and d.sample not in out:
            out[d.sample] = values.get(d.sample, 0) if built is None or i in built else None
    if "avg_tables" in out and values.get(FAST_FOLD_TABLES):
        out[FAST_FOLD_TABLES] = 1
    return out


def plain_values(acc: Acc) -> dict:
    """Every stat of a plain row (the plain-page stats)."""
    return stat_values(acc)


def session_values(acc: Acc, ts: TimeStats) -> dict:
    """plain_values plus the time stats of the same hands."""
    return stat_values(acc, ts=ts)


def hand_time(hands) -> TimeStats:
    return time_stats([h.played_at for h in hands], [h.table for h in hands],
                      [h.mode == FAST_FOLD for h in hands])


_CASE_MONEY = ("won", "won_bb", "won_ev", "won_ev_bb", "rake", "ev_diff", "ap_bbs")


def action_row_visible(acc: Acc, cat) -> bool:
    """A Next Actions / Faced Next row is shown when it has a sample (Hand2Note
    counts a row with a sample: the hands that hit the row's filter, opportunities
    included), so a row nobody took stays with 0 hands (side-by-side comparison: Three Villains
    Call 0 / 1.5k); a hand-value row goes when its Hands is 0 (same line)."""
    return acc.opps > 0 and (acc.hands > 0 or cat.kind != "hand_value")


def action_values(acc: Acc, total: int, sizing_sample: bool = False) -> dict:
    """Every stat of an action row (the per-hand stats). A row without a case (shown for
    its opportunities) has no money: Hand2Note shows "--" for its money stats (side-by-side
    comparison: Three Villains Call, Won "--")."""
    v = stat_values(acc, total, default_stats=False, sizing_sample=sizing_sample)
    if not acc.hands:
        v.update(dict.fromkeys(_CASE_MONEY))
    return v


def columns(ids) -> list[dict]:
    """types.ts `SplitColumn`s of stat ids: header `abbrev` (the caption when it differs),
    hover `caption` (the full name, "<name> Next" for a next-action stat)."""
    out = []
    for i in ids:
        d = stat_sets.stat_def(i)
        c = {"id": i, "caption": d.name, "format": d.fmt}
        if d.abbrev:
            c["abbrev"] = d.abbrev
        if d.winnings:
            c["winnings"] = True
        if d.sample:
            c["sample"] = d.sample
        out.append(c)
    return out


# ── plain splits ─────────────────────────────────────────────────────────


def _row(key: str, caption: str, filter_step: dict, values: dict, open_tab: str | None = None,
         label: str | None = None) -> dict:
    r = {"key": key, "caption": caption, "filter": {**filter_step, "label": label or caption},
         "values": values}
    if open_tab:
        r["open_tab"] = open_tab
    return r


def _stack_range(h: HandRec):
    if h.stack_bb is None:
        return None
    for lo, hi in STACK_RANGES:
        if h.stack_bb >= lo and (hi is None or h.stack_bb < hi):
            return (lo, hi)
    return None


def _hour(h: HandRec):
    pa = h.played_at
    return getattr(pa, "hour", None)


# Day of Week rows: Hand2Note sorts by weekday number (Sunday = 0 ... Saturday = 6), so Sunday
# comes first; the key is the ISO day the `dow` step filters (1 = Monday ... 7 = Sunday).
DOW_ORDER = (7, 1, 2, 3, 4, 5, 6)
DOW_NAMES = {1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday",
             6: "Saturday", 7: "Sunday"}
MONTH_NAMES = ("", "January", "February", "March", "April", "May", "June", "July", "August",
               "September", "October", "November", "December")

# Poker Rooms rows follow this sequence of our site codes (`sites.code`); the rank is the
# position in the tuple. Our own order: alphabetical (case-insensitive) by the name the screen
# shows (`room_names.room_name`): 888poker, GG Network, partypoker, PokerStars, Winamax, WPN.
# A site whose code is not listed sorts after every listed one (the caller gives it a rank
# past the end and breaks ties by site id).
_ROOM_SEQUENCE = ("888", "GG", "PP", "PS", "WMX", "WPN")
ROOM_ORDER: dict[str, int] = {code: place for place, code in enumerate(_ROOM_SEQUENCE)}


# Mimir Poker's range partition, not checked against Hand2Note's output.
# The first matching shape wins (docs/specs/PREFLOP-GROUPS.md). Each non-pair
# has two rows in display order, suited then offsuit.
_PAIR_ROWS = ("TT-AA", "22-99")
_UNPAIRED_ROWS = {
    "broadway": ("Suited broadways", "Offsuit broadways"),
    "ace": ("A2s-A9s", "A2o-A9o"),
    "connector": ("32s-T9s", "32o-T9o"),
    "one_gap": ("42s-J9s", "42o-J9o"),
    "other": ("Other suited", "Other offsuit"),
}


def _class_group(cell: str) -> str:
    high, low = cell[:2]
    if high == low:
        return _PAIR_ROWS[0] if high in "AKQJT" else _PAIR_ROWS[1]
    gap = RANKS.index(low) - RANKS.index(high) - 1
    if low in "AKQJT":
        shape = "broadway"
    elif high == "A":
        shape = "ace"
    elif gap == 0:
        shape = "connector"
    elif gap == 1:
        shape = "one_gap"
    else:
        shape = "other"
    suited, offsuit = _UNPAIRED_ROWS[shape]
    return suited if cell.endswith("s") else offsuit


_CLASS_CATEGORY = {cell: _class_group(cell) for cell in CLASSES}
PREFLOP_CATEGORIES = {
    name: frozenset(cell for cell, group in _CLASS_CATEGORY.items() if group == name)
    for name in (*_PAIR_ROWS, *(row for pair in _UNPAIRED_ROWS.values() for row in pair))
}


def _preflop_category(h: HandRec):
    return _CLASS_CATEGORY.get(card_class(h.card1, h.card2))


def _preflop_category_sql() -> str:
    # Only fixed classes and captions enter this expression. Unknown cards stay NULL.
    whens = []
    for name, cells in PREFLOP_CATEGORIES.items():
        choices = ", ".join(f"'{c}'" for c in sorted(cells))
        whens.append(f"WHEN {card_class_sql()} IN ({choices}) THEN '{name}'")
    return "(CASE " + " ".join(whens) + " END)"


def _preflop_step(name: str, chain=()) -> dict:
    # A click can replace the current range in the filter bar. Keep its restrictions,
    # including saved ranges from earlier versions, even when the new group is wider.
    cells = PREFLOP_CATEGORIES[name]
    for step in chain:
        if step.k == "cells":
            cells = cells.intersection(step.v)
    return {"k": "cells", "v": sorted(cells)}


_CALENDAR_PARTS = {
    "day_of_week": ("isodow",),
    "month_of_year": ("month",),
    "month": ("year", "month"),
    "year": ("year",),
}


def _calendar_keys(typ: str, day_start: int):
    """The same local calendar for SQL groups, decoded hands and row filters."""
    parts = _CALENDAR_PARTS[typ]
    offset = timedelta(hours=day_start)

    def key(h: HandRec):
        if h.played_at is None:
            return None
        local = h.played_at - offset
        if typ == "month":
            return local.year, local.month
        return local.isoweekday() if typ == "day_of_week" else getattr(local, parts[0])

    sql = [f"EXTRACT({part} FROM {calendar_sql(day_start)})" for part in parts]
    return key, sql, lambda k: None if k[0] is None else (k if len(parts) > 1 else k[0])


_STACK_SQL = "CASE " + " ".join(
    f"WHEN {STACK_BB_SQL} >= {lo}"
    + (f" AND {STACK_BB_SQL} < {hi}" if hi is not None else "") + f" THEN {i}"
    for i, (lo, hi) in enumerate(STACK_RANGES)) + " END"

# split type -> (Python key of a HandRec, SQL key expressions, SQL key values -> Python key)
def _stakes_key(stakes: str, bb) -> str:
    return stakes if not bb or is_chip_stakes(stakes) else ""


_PLAIN_KEYS = {
    # One row per big blind + fast-fold flag + table size (Hand2Note groups no-limit cash by
    # the big blind, not by the SB/BB string). The big blind is the
    # table's (LIMIT_BB_SQL), not the main blind a damaged blind post can set, so such a hand
    # gets no row of its own; not checked against Hand2Note's output
    # (H2N-COMPATIBLE-STATS.md 2.2). The stakes string stays in the key
    # only for chip stakes (tournament blind levels) and hands with no big blind.
    "results": (lambda h: (_stakes_key(h.stakes, h.limit_bb), h.mode == "Fast Fold", h.tsize,
                           h.limit_bb),
                [f"CASE WHEN {LIMIT_BB_SQL} IS NULL OR {LIMIT_BB_SQL} = 0 OR "
                 f"regexp_full_match(h.stakes, '[0-9.]+/[0-9.]+') THEN h.stakes ELSE '' END",
                 "COALESCE(h.game_mode = 'Fast Fold', FALSE)", "h.table_size",
                 f"CAST({LIMIT_BB_SQL} AS DOUBLE)"],
                lambda k: k),
    "positions": (lambda h: h.pos, [POS_SQL], lambda k: k[0]),
    "stack_sizes": (_stack_range, [_STACK_SQL],
                    lambda k: None if k[0] is None else STACK_RANGES[k[0]]),
    "hour_of_day": (_hour, ["EXTRACT(hour FROM h.played_at)"],
                    lambda k: None if k[0] is None else int(k[0])),
    "table_size": (lambda h: h.tsize, ["h.table_size"], lambda k: k[0]),
    "rooms": (lambda h: h.site, ["h.site_id"], lambda k: k[0]),
    # Mimir Poker's own (Results' Format breakdown; no Hand2Note split): fast-fold tables (GG Rush
    # & Cash, PokerStars Zoom: hands.game_mode 'Fast Fold') or regular ones
    "format": (lambda h: h.mode == FAST_FOLD, [f"COALESCE(h.game_mode = '{FAST_FOLD}', FALSE)"],
               lambda k: bool(k[0])),
    "preflop_category": (_preflop_category, [_preflop_category_sql()], lambda k: k[0]),
}
# Flop / Turn / River Hand (Hand2Note's Flop / Turn / River Hand reports): the player's hand-value
# category on the street (hand_players.hv_<street>, OTHER = -1; NULL = no value: no row)
for _typ, _st in HAND_SPLITS.items():
    _PLAIN_KEYS[_typ] = ((lambda st: lambda h: getattr(h, f"hv_{st}"))(_st), [f"hp.hv_{_st}"],
                         lambda k: None if k[0] is None else int(k[0]))
# Sessions: the keys depend on the target's sessions (`_session_keys`, built per resolution)
_PLAIN_KEYS["sessions"] = None


class _SessionKeys:
    """The target's sessions (app/sessions_h2n.build_sessions: every hand of the target of the
    session type, Configuration's max break) as a plain split key. A row's key is
    (start ISO, last hand start ISO), the bounds of the `session` step the row adds (the
    Sessions list's row filter), so a row opens exactly the session's case hands: a player's
    sessions never overlap and every case hand belongs to one (the same hands, the same
    `h2n_valid` rule, the same clock). `sql`: the session index of h.played_at (a balanced
    CASE over the session starts, log2(sessions) comparisons a row); `rows`: key -> SessionRow."""

    def __init__(self, sessions):
        from app.sessions_h2n import iso
        self.sessions = list(sessions)
        self.starts = [s.start for s in self.sessions]
        self.keys = [(iso(s.start), iso(s.last_start)) for s in self.sessions]
        self.rows = dict(zip(self.keys, self.sessions))
        self.sql = self._sql()

    def _lit(self, i: int) -> str:
        return f"TIMESTAMP '{self.starts[i].isoformat(sep=' ')}'"

    def _tree(self, lo: int, hi: int) -> str:
        if hi - lo == 1:
            return str(lo)
        mid = (lo + hi) // 2
        return (f"CASE WHEN h.played_at < {self._lit(mid)} THEN {self._tree(lo, mid)} "
                f"ELSE {self._tree(mid, hi)} END")

    def _sql(self) -> str:
        if not self.sessions:
            return "CAST(NULL AS INTEGER)"
        tree = self._tree(0, len(self.starts))
        return f"(CASE WHEN h.played_at >= {self._lit(0)} THEN {tree} END)"

    def of(self, h: HandRec):
        if h.played_at is None:
            return None
        i = bisect.bisect_right(self.starts, h.played_at) - 1
        return self.keys[i] if i >= 0 else None

    def conv(self, k):
        return None if k[0] is None else self.keys[int(k[0])]


def _session_keys(db, res: Resolution) -> _SessionKeys:
    def build():
        from app.app_settings import max_break_seconds
        from app.sessions_h2n import build_sessions
        if res.target is None:
            return _SessionKeys(())
        return _SessionKeys(build_sessions(db, res.workspace_id, res.target,
                                           max_break_seconds(db)))
    return res.memo(("session_keys",), build, heavy=False,
                    size=lambda sk: 400 * len(sk.sessions) + 1024)


def _plain_keys(db, res: Resolution, typ: str):
    """(keyfn, key SQL expressions, key conversion) of a plain split type (`_PLAIN_KEYS`)."""
    if typ in _CALENDAR_PARTS:
        return _calendar_keys(typ, res.day_start)
    if typ == "sessions":
        sk = _session_keys(db, res)
        return sk.of, [sk.sql], sk.conv
    return _PLAIN_KEYS[typ]


def _session_caption(row) -> str:
    """A Sessions row's caption, as Hand2Note shows it: the local start
    ("2025 March 5, Wednesday 20:10") and the session's length (whole hours, then minutes:
    "1h 23m"). Length = end - start, the end being the last hand's start + 180 s
    (app/sessions_h2n.py, as the Sessions list's Duration)."""
    from app.sessions_h2n import MONTHS, WEEKDAYS
    st = row.start
    secs = row.duration_s
    return (f"{st.year} {MONTHS[st.month - 1]} {st.day}, {WEEKDAYS[st.weekday()]} "
            f"{st.hour:02d}:{st.minute:02d}, {secs // 3600}h {secs // 60 % 60}m")


def _hv_key(street: str, idx: int) -> str:
    return "other" if idx == OTHER else STREET_CATEGORIES[street][idx].key


def _hv_label(street: str, idx: int) -> str:
    return OTHER_LABEL if idx == OTHER else STREET_CATEGORIES[street][idx].label


def _game_step(stakes: str, bb, mode: str, tsize) -> dict:
    """A Results row's `game` step: the table's big blind (bb) for cash, the stakes string for chip
    blind levels and hands with no main blind."""
    st = {"k": "game", "stakes": stakes, "mode": mode, "tsize": tsize}
    if not stakes:
        st["bb"] = bb
    return st


def plain_split_groups(db, res: Resolution, typ: str) -> dict:
    """{group key: Acc} of a plain split type over the case hands (SQL for SQL-backed
    resolutions, records otherwise). On a page with a spot each Acc also carries the group's
    opportunity count and the case hands' Action Profit, pot, weak and vs.-user sums, exactly
    as the page the row opens (chain + the row's step) sums them."""
    groups = _plain_split_groups(db, res, typ)
    if typ in HAND_SPLITS:
        street = HAND_SPLITS[typ]
        # A hand is in the row of every category one of its boards has (run it twice), and
        # there is no Other row (Hand2Note shows a row per configured category; a hand
        # counts in a row when any board's category is the row's)
        for mask, acc in _plain_split_groups(db, res, typ, _extra_boards_key(street)).items():
            for i in mask_categories(mask):
                if i == OTHER:
                    continue
                cur = groups.get(i)
                if cur is None:
                    groups[i] = acc.copy()
                else:
                    cur = groups[i] = cur.copy()
                    cur.merge(acc)
        groups.pop(OTHER, None)
    return groups


def _extra_boards_key(street: str) -> tuple:
    """(keyfn, key SQL, conv) of the categories a hand's later boards add on `street`: the
    board mask (hvm_<street>) without the first board's category, None when nothing is added."""
    first = (f"CASE WHEN hp.hv_{street} IS NULL THEN 0 WHEN hp.hv_{street} < 0 "
             f"THEN {category_bit(OTHER)} ELSE (1 << CAST(hp.hv_{street} AS INTEGER)) END")
    sql = f"NULLIF(CAST(COALESCE(hp.hvm_{street}, 0) AS INTEGER) & ~({first}), 0)"
    return None, [sql], lambda k: None if k[0] is None else int(k[0])


def _extra_boards_of(db, res: Resolution, street: str) -> dict:
    """{(hand id, player id): mask} of the hands of the records path whose later boards add a
    category on `street` (few: run-it-twice hands with a different run-out)."""
    if res.target is None:
        return {}
    _, (sql,), _ = _extra_boards_key(street)
    rows = db.execute(
        f"SELECT hp.hand_id, hp.player_id, {sql} AS m FROM hand_players hp "
        f"WHERE hp.workspace_id = ? AND {res.target.pred('hp.player_id')} "
        f"AND {res.target.hp_scope('hp')} "
        f"AND hp.hvm_{street} IS NOT NULL AND (hp.hvm_{street} & (hp.hvm_{street} - 1)) <> 0",
        [res.workspace_id, res.target.param]).fetchall()
    return {(hid, pid): int(m) for hid, pid, m in rows if m}


def _plain_split_groups(db, res: Resolution, typ: str, key=None) -> dict:
    """`plain_split_groups` by the type's key, or by `key` ((keyfn, key SQL, conv); only the
    `_extra_boards_key` of a hand split on the records path)."""
    keyfn, keys, conv = key or _plain_keys(db, res, typ)
    groups: dict = {}
    if res.plain:
        for kv, acc in plain_groups(db, res, keys):
            k = conv(kv)
            if k is not None:
                groups[k] = acc
        return groups
    if res.facts is not None:
        if not res.n_cases:
            return groups
        for kv, acc in arrow_groups(db, keys, f"{res.from_sql} WHERE {res.opp_where}",
                                    res.params, extra=_FACT_AP_EXTRA, case=res.facts.case):
            k = conv(kv)
            if k is not None and acc.hands:
                groups[k] = acc
        return groups
    if keyfn is None:
        extra = _extra_boards_of(db, res, HAND_SPLITS[typ])
        if not extra:
            return groups
        one = res.target.single if res.target is not None else None

        def keyfn(h):
            return extra.get((h.hid, h.pid if h.pid is not None else one))
    for h in res.hands:
        k = keyfn(h)
        if k is None:
            continue
        acc = groups.get(k)
        if acc is None:
            acc = groups[k] = Acc()
        acc.opps += 1
        if h.case:
            acc.add(h, h.ap if h.hit_hero else None, h.pot, h.hit[0] if h.hit else None, h.vs)
    return {k: acc for k, acc in groups.items() if acc.hands}


# ── row categories, time and next-action data per row ────────────────────


def chain_category(chain) -> stat_sets.Category:
    from app.reports.chain import chain_ctx
    return stat_sets.category(chain, chain_ctx)


def _step(d: dict):
    from app.reports.chain import CHAIN
    return CHAIN.validate_python([d])[0]


def _session(res: Resolution) -> str:
    return res.target.session if res.target is not None else "cash"


def row_category(res: Resolution, step: dict) -> stat_sets.Category:
    """Page context of the page a row opens (chain + the row's step), of the target's
    session type."""
    chain = [*res.chain, _step(step)]
    return stat_sets.with_session(chain_category(chain), _session(res), chain, _multi(res))


def _multi(res: Resolution) -> bool:
    """The target is an unnamed multi-select (app/targets.py `Target.multi`)."""
    return res.target is not None and res.target.multi


def page_category(res: Resolution) -> stat_sets.Category:
    return res.memo(("category",), lambda: stat_sets.with_session(
        chain_category(res.chain), _session(res), res.chain, _multi(res)), heavy=False)


# ── Opp-s to hit of a hand-value page ────────────────────────────────────
#
# Hand2Note: Opp-s to hit = the sample of the spot, i.e. every hand the chain does not miss.
# A hand-value filter hits a hand that saw its
# street with known hole cards: the category it asks for is a case, any other value only the
# sample; combined with the rest of the chain a hand where an
# earlier action step or an earlier hand-value step is only an opportunity is missed. So the
# Opp-s of a hand-value category = the case hands of the chain without its last hv step that
# saw that street with known hole cards: "saw the street" = went to showdown or acted on the
# street or later. Those are the hands with a hand value there (an "Other" one included), plus
# the showdown hands whose all-in run-out street matched no category (no value, no Other). The page (views._build) and its split row (split) both
# read this, so a row shows what the page it opens shows, as in Hand2Note.


def _hv_parent_chain(chain) -> tuple[list, str] | None:
    """(the chain without its last hv step, that step's street), or None without one."""
    idx = max((i for i, st in enumerate(chain) if st.k == "hv"), default=None)
    if idx is None:
        return None
    return [*chain[:idx], *chain[idx + 1:]], chain[idx].street


def hand_value_opps(db, workspace_id: int, player_id: int | None, chain,
                    typ: str | None = None):
    """Opp-s to hit of a hand-value category (rule above) of `chain`: an int, or with a plain
    split type `typ` {group key: count} (the rows chain + group step). None without an hv step.
    Resolves the parent chain: call outside any heavy slot."""
    from app.reports.chain import resolve
    p = _hv_parent_chain(chain)
    if p is None:
        return None
    parent_chain, street = p
    parent = resolve(db, workspace_id, player_id, parent_chain)
    col = f"hv_{street}"
    saw = (f"(hp.{col} IS NOT NULL OR (COALESCE(hp.went_to_showdown, FALSE) "
           f"AND hp.card1 IS NOT NULL))")

    def count():
        out: dict = {}
        def add(k, n):
            if k is not None or typ is None:
                out[k] = out.get(k, 0) + n

        if parent.sql:
            if not parent.n_cases:
                return out
            if typ is None:
                n = db.execute(f"SELECT COUNT(*) {parent.from_sql} WHERE {parent.where} "
                               f"AND {saw}", parent.params).fetchone()[0]
                out[None] = int(n)
                return out
            _keyfn, keys, conv = _plain_keys(db, parent, typ)
            cols = ", ".join(keys)
            for r in db.execute(f"SELECT {cols}, COUNT(*) {parent.from_sql} WHERE "
                                f"{parent.where} AND {saw} GROUP BY ALL",
                                parent.params).fetchall():
                add(conv(tuple(r[:-1])), int(r[-1]))
            return out
        keyfn = _plain_keys(db, parent, typ)[0] if typ is not None else None
        for h in parent.cases:
            if getattr(h, col) is None and not (h.sd and h.card1 is not None):
                continue
            k = keyfn(h) if keyfn else None
            add(k, 1)
        return out

    out = parent.memo(("hv_known", street, typ), count, size=lambda d: 64 * len(d) + 256)
    return out.get(None, 0) if typ is None else out


def _hv_action_opps(db, res: Resolution, which: str) -> dict:
    """{(street, key): Opp-s} of the Next Actions / Faced Next rows whose page has a
    hand-value category (a next step on an earlier street than the hand value)."""
    out: dict = {}
    for (street, key), acc in action_table(db, res, which).items():
        if not acc.hands:
            continue
        step = _step({"k": which, "street": spots.STREETS[street], "a": key})
        chain = [*res.chain, step]
        if chain_category(chain).kind == "hand_value":
            out[(street, key)] = hand_value_opps(db, res.workspace_id, res.target, chain)
    return out


# Hand2Note's played slots of a hand (sessions_h2n.hand_slots, a 180 s hand): the slot of its
# start and the next one.
_SLOT_SQL = f"UNNEST([e // {SLOT_SECONDS}, e // {SLOT_SECONDS} + 1])"


def group_played(db, res: Resolution, keys: list[str] | None = None, keyfn=None,
                 conv=None) -> dict:
    """{group key: TimeStats with hands and played slots only} of the case hands (Hand2Note's
    90 s slots, as `sessions_h2n.time_stats`): EV Won / h and Hands / h. Keys: SQL expressions
    (SQL-backed) or `keyfn` (records); none = one group under key None. SQL results carry the
    slot count only (`played_total` gives a split's Summary)."""
    out: dict = {}
    if not res.n_cases:
        return out
    if res.sql:
        ks = keys or []
        names = [f"k{i}" for i in range(max(1, len(ks)))]
        kcols = ", ".join([f"{k} AS k{i}" for i, k in enumerate(ks)] or ["1 AS k0"])
        nm = ", ".join(names)
        join = " AND ".join(f"a.{n} IS NOT DISTINCT FROM b.{n}" for n in names)
        sql = (f"WITH t AS (SELECT {kcols}, CAST(epoch_ms(h.played_at) // 1000 AS BIGINT) AS e "
               f"{res.from_sql} WHERE {res.where} AND h.played_at IS NOT NULL), "
               f"a AS (SELECT {nm}, COUNT(*) AS n FROM t GROUP BY {nm}), "
               f"b AS (SELECT {nm}, COUNT(DISTINCT sl) AS sl FROM "
               f"(SELECT {nm}, {_SLOT_SQL} AS sl FROM t) GROUP BY {nm}) "
               f"SELECT {', '.join('a.' + n for n in names)}, a.n, b.sl FROM a JOIN b ON {join}")
        for r in db.execute(sql, res.params).fetchall():
            kv = tuple(r[:len(names)])
            k = None if not ks else (conv(kv) if conv else kv)
            out[k] = TimeStats(int(r[-2]), int(r[-1]))
        return out
    slots: dict = {}
    for h in res.cases:
        t = h.played_at
        if t is None:
            continue
        k = keyfn(h) if keyfn else None
        ent = slots.get(k)
        if ent is None:
            ent = slots[k] = [0, set()]
        ent[0] += 1
        ent[1].update(hand_slots(epoch_s(t)))
    return {k: TimeStats(n, 0, (), frozenset(sl)) for k, (n, sl) in slots.items()}


def played_total(db, res: Resolution, keys: list[str] | None = None, keyfn=None) -> TimeStats:
    """Hands and played slots of the case hands that fall in some group (a single key that is
    not NULL; every hand for several keys): a split Summary's EV Won / h and Hands / h, the rows'
    slot sets joined as Hand2Note's Summary shows them (overlapping rows count a slot
    once)."""
    if not res.n_cases:
        return EMPTY_TIME
    if res.sql:
        cond = f" AND ({keys[0]}) IS NOT NULL" if keys and len(keys) == 1 else ""
        n, sl = db.execute(
            f"WITH t AS (SELECT CAST(epoch_ms(h.played_at) // 1000 AS BIGINT) AS e "
            f"{res.from_sql} WHERE {res.where} AND h.played_at IS NOT NULL{cond}) "
            f"SELECT (SELECT COUNT(*) FROM t), (SELECT COUNT(DISTINCT sl) FROM "
            f"(SELECT {_SLOT_SQL} AS sl FROM t))", res.params).fetchone()
        return TimeStats(int(n), int(sl or 0))
    n, played = 0, set()
    for h in res.cases:
        if h.played_at is None or (keyfn is not None and keyfn(h) is None):
            continue
        n += 1
        played.update(hand_slots(epoch_s(h.played_at)))
    return TimeStats(n, 0, (), frozenset(played))


def group_times(db, res: Resolution, key: str | None = None, keyfn=None, conv=None) -> dict:
    """{group key: full TimeStats} (Duration and Avg. Tables too: the session / table recipes)."""
    out: dict = {}
    if res.sql:
        for kv, (starts, tables, fast) in plain_times(db, res, key).items():
            out[None if key is None else (conv((kv,)) if conv else kv)] = time_stats(
                starts, tables, fast)
        return out
    groups: dict = {}
    for h in res.cases:
        groups.setdefault(keyfn(h) if keyfn else None, []).append(h)
    return {k: hand_time(hs) for k, hs in groups.items()}


_ALT_TYPES = frozenset(stat_sets.ALT_PROFITS.values())


def alt_profits(db, res: Resolution) -> dict[int, list]:
    """{effective type: [summed Action Profit, hands]} over the opportunity hands whose hit is
    the player's own call / raise / check / bet (Hand2Note's Call / Raise / Check / Bet Profit:
    no case gate), in hand order."""
    return grouped_alt(db, res).get(None, {})


def grouped_alt(db, res: Resolution, spec: tuple | None = None) -> dict:
    """`alt_profits` per group: {group key: {type: [sum, n]}}. `spec`: None (one group, key
    None), ("plain", split type) or ("sizing", buckets)."""
    out: dict = {}
    if res.plain or not res.hands:
        return out
    if res.facts is not None:
        types = ", ".join(str(t) for t in sorted(_ALT_TYPES))
        src, keys, conv = _fact_group_src(db, res, spec, opps=True)
        ks = [f"{k} AS k{i}" for i, k in enumerate(keys)]
        tbl = fetch_arrow(db, f"SELECT {', '.join([*ks, f'{HIT_EFF} AS eff'])}, "
                              f"CAST({_FACT_AP} AS DOUBLE) AS ap {src} AND {HIT_HERO} "
                              f"AND {HIT_EFF} IN ({types}){ORDER}{_spec_order(spec)}", res.params)
        names = [f"k{i}" for i in range(len(keys))]
        agg = tbl.group_by([*names, "eff"], use_threads=False).aggregate(
            [("ap", "sum"), ([], "count_all")])
        for d in agg.to_pylist():
            k = conv(tuple(d[n] for n in names)) if keys else None
            out.setdefault(k, {})[int(d["eff"])] = [d["ap_sum"], int(d["count_all"])]
        return out
    for h, groups, _seq, _p in _record_groups_seq(db, res, spec, need_seq=spec is not None
                                                  and spec[0] == "sizing"):
        if not h.hit_hero or h.hit_eff not in _ALT_TYPES:
            continue
        for k, _is_case in groups:
            ent = out.setdefault(k, {}).setdefault(h.hit_eff, [0.0, 0])
            ent[0] += h.ap
            ent[1] += 1
    return out


def _spec_order(spec) -> str:
    return ", cb.b" if spec is not None and spec[0] == "sizing" else ""


def _fact_group_src(db, res: Resolution, spec, opps: bool):
    """(FROM ... WHERE ..., key SQL expressions, key conversion) of a fact-backed resolution's
    opportunity (`opps`) or case rows per group of `spec`."""
    where = res.opp_where if opps else res.where
    if spec is None:
        return f"{res.from_sql} WHERE {where}", [], None
    if spec[0] == "plain":
        _keyfn, keys, conv = _plain_keys(db, res, spec[1])
        return f"{res.from_sql} WHERE {where}", keys, conv
    from app.popup_records import _BUCKETS, buckets_for
    buckets = spec[1]
    index = {b.id: i for i, b in enumerate(_BUCKETS)}
    rel = _values([(index[b.id],) for b in buckets], "cb(b)")
    bit = "CAST(cb.b AS UINTEGER)"
    mask = "(COALESCE(r.size_case, 0) | COALESCE(r.size_opp, 0))" if opps else "r.size_case"
    ids = {i: b.id for b, i in ((b, index[b.id]) for b in buckets)}
    return (f"{res.from_sql} CROSS JOIN {rel} WHERE {where} AND (({mask} >> {bit}) & 1) = 1",
            ["cb.b"], lambda k: ids[int(k[0])])


def _record_groups_seq(db, res: Resolution, spec, need_seq: bool):
    """(record, [(group key, is a case of the group)], sequence, player index) of a decoding
    resolution's opportunity hands in hand order; the sequence (and index) only with
    `need_seq` (Bet Sizing groups need it), else None."""
    src = None
    if need_seq:
        src = SeqSource(db, res.workspace_id, res.blobs)
        src.prefetch_missing([h.hid for h in res.hands if res.blobs.get(h.hid) is None])
    keyfn = (_plain_keys(db, res, spec[1])[0] if spec is not None and spec[0] == "plain"
             else None)
    buckets = tuple(spec[1]) if spec is not None and spec[0] == "sizing" else ()
    for h in res.hands:
        seq = p = None
        if src is not None:
            seq = src.get(h.hid)
            if seq is None:
                continue
            p = res.seat(seq, h.pid)
            if p is None:
                continue
        if spec is None:
            groups = [(None, True)]
        elif keyfn is not None:
            k = keyfn(h)
            if k is None:
                continue
            groups = [(k, True)]
        else:
            if seq is None or h.hit is None:
                continue
            groups = list(_size_hits(seq, h.hit, buckets))
        yield h, groups, seq, p


def _user_seat(res: Resolution, seq, p):
    """The user's seat for the vs-user marks of the reporting seat `p`: None when there is no
    user to mark or `p` is the user's own seat (an alias that holds the user's account)."""
    ui = seq.index.get(res.user) if res.user is not None else None
    return None if ui == p else ui


def grouped_tables(db, res: Resolution, spec: tuple) -> dict:
    """{group key: {"next": table, "faced": table}}: the Next / Faced tables of every group's
    page (chain + the group's row step), in one pass. `spec`: ("plain", split type) or
    ("sizing", buckets). Plain resolutions have no hit point: nothing."""
    out: dict = {}
    if res.plain or not res.n_cases or not res.username:
        return out
    if res.facts is not None:
        ncand, fcand = candidates(res.facts.ctx)
        cands = [*ncand, *fcand]
        if not cands:
            return out
        nn = len(ncand)
        rel = _values([(i, st, i < nn, spots.MEASURED_TYPE[k] == FOLD)
                       for i, (st, k) in enumerate(cands)], "cd(i, st, nx, fold)")
        code = nf_code("cd.i")
        src, keys, conv = _fact_group_src(db, res, spec, opps=False)
        frm, where = src.split(" WHERE ", 1)
        for kv, acc in arrow_groups(
                db, [*keys, "cd.i"], f"{frm} CROSS JOIN {rel} WHERE {where} AND {code} <> 0",
                res.params, order=f"{ORDER}{_spec_order(spec)}, cd.i",
                extra=_facts_nf_extra(nn), case=f"({code} & 2) = 2"):
            k = conv(kv[:-1])
            i = kv[-1]
            ent = out.setdefault(k, {"next": {}, "faced": {}})
            ent["next" if i < nn else "faced"][cands[i]] = acc
        return out
    fillers = table_fillers(res.ctx)
    if not fillers:
        return out
    with heavy_slot():
        for h, groups, seq, p in _record_groups_seq(db, res, spec, True):
            if not h.case:
                continue
            ui = _user_seat(res, seq, p)
            for k, is_case in groups:
                if not is_case:
                    continue
                ent = out.setdefault(k, {"next": {}, "faced": {}})
                for which, (cands, ev, _t) in fillers.items():
                    _table_add(ent[which], cands, ev, seq, p, h, ui)
    return out


def _merge_tables(tables) -> dict:
    out: dict = {}
    for t in tables:
        for k, a in t.items():
            if k in out:
                out[k].merge(a)
            else:
                out[k] = a.copy()
    return out


def _merge_alt(alts) -> dict:
    out: dict = {}
    for a in alts:
        for t, (sm, n) in a.items():
            ent = out.setdefault(t, [0.0, 0])
            ent[0] += sm
            ent[1] += n
    return out


def _deep_of(tables: dict | None, alt: dict | None) -> dict:
    tables = tables or {}
    return {"next": tables.get("next") or {}, "faced": tables.get("faced") or {},
            "alt": alt or {}}


_MONEY_SUMS = ("SUM(CAST(COALESCE(hp.rake, 0) AS DOUBLE)), SUM(CAST(COALESCE(hp.rake_bb, 0) AS DOUBLE)), "
               "SUM(CAST(COALESCE(hp.jackpot, 0) AS DOUBLE)), "
               "SUM(CAST(COALESCE(hp.jackpot_bb, 0) AS DOUBLE))")


def _money_by_key(db, res: Resolution, typ: str) -> dict:
    """{group key: {"rake", "rake_bb", "jackpot", "jackpot_bb"}} of a plain split's case rows:
    rake and jackpot fee apart (the stats' Rake Paid adds them). Mimir Poker's own (Results'
    Rake and Rake bb/100 columns, `SplitRow.money`); SQL only, no value of the row changes.
    Hand-value splits have no money breakdown."""
    if typ in HAND_SPLITS or not res.n_cases or res.target is None:
        return {}
    _keyfn, keys, conv = _plain_keys(db, res, typ)
    if res.sql:
        from_where, params = f"{res.from_sql} WHERE {res.where}", list(res.params)
    else:
        t = res.target
        pred, pparams = case_row_filter(db, res, "h.id")
        from_where = (f"{_FROM} WHERE hp.workspace_id = ? AND {t.pred('hp.player_id')} "
                      f"AND {t.hp_scope('hp')} AND {pred}")
        params = [res.workspace_id, t.param, *pparams]
    out: dict = {}
    cols = ", ".join(keys)
    for r in db.execute(f"SELECT {cols}, {_MONEY_SUMS} {from_where} GROUP BY ALL",
                        params).fetchall():
        k = conv(tuple(r[:len(keys)]))
        if k is None:
            continue
        m = out.setdefault(k, {"rake": 0.0, "rake_bb": 0.0, "jackpot": 0.0, "jackpot_bb": 0.0})
        for name, v in zip(("rake", "rake_bb", "jackpot", "jackpot_bb"), r[len(keys):]):
            m[name] += float(v or 0.0)
    return {k: {n: round(v, 6) for n, v in m.items()} for k, m in out.items()}


def plain_split(db, res: Resolution, typ: str, hv: dict | None = None
                ) -> tuple[list[dict], list[dict], dict | None]:
    """(columns, rows, summary) of a plain split: every row has the category of the page it
    opens; all rows of one type share it, so the columns are that category's recipe. `hv`:
    {group key: Opp-s} when that category is a hand-value one (`hand_value_opps`)."""
    keyfn, keys, conv = _plain_keys(db, res, typ)
    groups = plain_split_groups(db, res, typ)
    first = _first_step(typ, groups)
    cat = row_category(res, first) if first is not None else page_category(res)
    if cat.kind == "hand_value" and hv is not None:
        for k, acc in list(groups.items()):
            acc = groups[k] = acc.copy()
            acc.opps = hv.get(k, 0)
    ids = stat_sets.recipe_ids(cat, typ)
    nd = stat_sets.needs(ids)
    default = stat_sets.split_uses_default_stats(cat)
    times: dict = {}
    if nd["time"] and groups:
        if any(i in ids for i in ("duration", "avg_tables")):   # session / table kinds
            times = (group_times(db, res, keys[0], keyfn, conv) if len(keys) == 1
                     else _times_by_records(db, res, typ))
        else:
            times = group_played(db, res, keys, keyfn, conv)
        if typ == "sessions" and "duration" in ids:
            # Hand2Note's Sessions rows take Duration from the session itself, not from the
            # row's hands (the session's own date range): the whole session even when
            # the chain keeps only some of its hands. The Summary joins those spans.
            span = _session_keys(db, res).rows
            times = {k: dataclasses.replace(t, spans=((epoch_s(span[k].start),
                                                       epoch_s(span[k].end)),))
                     for k, t in times.items() if k in span}
    tables = grouped_tables(db, res, ("plain", typ)) if nd["tables"] and groups else {}
    alts = grouped_alt(db, res, ("plain", typ)) if nd["alt"] and groups else {}
    deep_on = nd["tables"] or nd["alt"]

    # each appended row calls `values` once, in row order: its spread and its money join the row
    spreads: list[dict | None] = []
    money = _money_by_key(db, res, typ)
    row_money: list[dict | None] = []

    def values(k, acc):
        deep = _deep_of(tables.get(k), alts.get(k)) if deep_on else None
        spreads.append(row_variance(acc))
        row_money.append(money.get(k))
        return pick(stat_values(acc, res.report_hands, default_stats=default, ts=times.get(k),
                                deep=deep), ids)

    rows: list[dict] = []
    if typ == "results":
        currency = report_currency(db, res) if _session(res) == "cash" else None
        for k in sorted(groups, key=lambda k: (k[3], not k[1], k[2] or 0)):
            stakes, fast, tsize, bb = k
            parts = [stakes_caption(bb, stakes or "", currency)]
            if tsize:
                parts.append(f"{tsize}-max")
            if fast:
                parts.append("Zoom")   # Hand2Note's word for GG Rush & Cash / Fast Fold
            mode = "fast" if fast else "regular"
            rows.append(_row(f"{stakes or bb}|{mode}|{tsize}", ", ".join(parts),
                             _game_step(stakes, bb, mode, tsize),
                             values(k, groups[k])))
    elif typ == "positions":
        for pos in POSITION_ORDER:
            if pos in groups:
                rows.append(_row(pos, POS_NAMES[pos], {"k": "pos", "v": [pos]},
                                 values(pos, groups[pos]), open_tab="next_actions"))
    elif typ == "stack_sizes":
        for lo, hi in STACK_RANGES:
            if (lo, hi) in groups:
                rows.append(_row(f"{lo}-{hi if hi is not None else ''}", stack_caption(lo, hi),
                                 {"k": "stack", "lo": lo, "hi": hi},
                                 values((lo, hi), groups[(lo, hi)])))
    elif typ == "hour_of_day":
        for hr in sorted(groups):
            rows.append(_row(str(hr), str(hr), {"k": "hour", "v": [hr]}, values(hr, groups[hr])))
    elif typ == "format":
        for fast in (True, False):
            if fast in groups:
                rows.append(_row("fast" if fast else "regular", "Fast fold" if fast else "Regular",
                                 {"k": "mode", "v": "fast" if fast else "regular"},
                                 values(fast, groups[fast])))
    elif typ == "table_size":
        for n in sorted(groups):
            rows.append(_row(str(n), f"{n}-max", {"k": "tsize", "v": [n]},
                             values(n, groups[n])))
    elif typ == "day_of_week":
        for d in DOW_ORDER:
            if d in groups:
                rows.append(_row(str(d), DOW_NAMES[d], {"k": "dow", "v": [d]},
                                 values(d, groups[d])))
    elif typ == "month_of_year":
        # Hand2Note's caption is the month number; the row's chip reads the month name, as the
        # Session tab's month filter chip does
        for m in sorted(groups):
            rows.append(_row(str(m), str(m), {"k": "month", "v": [m]}, values(m, groups[m]),
                             label=MONTH_NAMES[m]))
    elif typ == "month":
        # "2025 March" (Hand2Note: "<year> <month name> ", the trailing space dropped)
        for y, m in sorted(groups):
            cap = f"{y} {MONTH_NAMES[m]}"
            rows.append(_row(f"{y}-{m:02d}", cap, {"k": "month", "v": [m], "year": y},
                             values((y, m), groups[(y, m)])))
    elif typ == "year":
        for y in sorted(groups):
            rows.append(_row(str(y), str(y), {"k": "year", "v": [y]}, values(y, groups[y])))
    elif typ == "rooms":
        names = {int(i): (n, c) for i, n, c in db.execute(
            "SELECT id, name, code FROM sites").fetchall()}
        for sid in sorted(groups, key=lambda i: (ROOM_ORDER.get(names.get(i, ("", ""))[1], 999),
                                                 i)):
            rows.append(_row(str(sid), room_name(names.get(sid, (f"Room {sid}", ""))[0]),
                             {"k": "room", "v": [sid]}, values(sid, groups[sid])))
    elif typ == "sessions":
        # chronological (as Hand2Note orders them: by start); the key's ISO start sorts so
        sessions = _session_keys(db, res).rows
        for k in sorted(groups):
            start, last = k
            rows.append(_row(f"{start}|{last}", _session_caption(sessions[k]),
                             {"k": "session", "start": start, "end": last},
                             values(k, groups[k])))
    elif typ == "preflop_category":
        for name, cells in PREFLOP_CATEGORIES.items():
            if name not in groups:
                continue
            step = _preflop_step(name, res.chain)
            # A partial range needs its own pill, not the whole group's name.
            label = ", ".join(step["v"]) if len(step["v"]) < len(cells) else name
            rows.append(_row(name, name, step, values(name, groups[name]), label=label))
    elif typ in HAND_SPLITS:
        # Category list order (the Range tab's); no Other row (`plain_split_groups`); rows with
        # no hand are dropped
        street = HAND_SPLITS[typ]
        for i in range(len(STREET_CATEGORIES[street])):
            if i in groups:
                key = _hv_key(street, i)
                rows.append(_row(key, _hv_label(street, i),
                                 {"k": "hv", "street": street, "cats": [key]},
                                 values(i, groups[i])))
    assert len(spreads) == len(rows) == len(row_money)
    for r, v, m in zip(rows, spreads, row_money):
        if v is not None:
            r["variance"] = v
        if m is not None:
            r["money"] = m
    summary = None
    if len(rows) > 1:
        total = Acc()
        for acc in groups.values():
            total.merge(acc)
        if typ == "stack_sizes" and cat.kind == "hand_value" and hv is not None:
            total.opps = sum(hv.values())  # Include stack groups with no hits.
        ts = None
        if times:
            parts = [times[k] for k in groups if k in times]
            if all(t.slots is not None for t in parts):
                ts = merge_all(parts)
            else:   # SQL slot counts: the Summary's union counted in SQL
                ts = played_total(db, res, keys, keyfn)
            ts = dataclasses.replace(ts, hands=total.hands)
        deep = None
        if deep_on:
            # merged in group order (the same on every path: floats add up identically)
            deep = {"next": _merge_tables(tables.get(k, {}).get("next", {}) for k in groups),
                    "faced": _merge_tables(tables.get(k, {}).get("faced", {}) for k in groups),
                    "alt": _merge_alt(alts.get(k, {}) for k in groups)}
        summary = pick(stat_values(total, res.report_hands, default_stats=default, ts=ts,
                                   deep=deep), ids)
    return columns(ids), rows, summary


def _times_by_records(db, res: Resolution, typ: str) -> dict:
    """Full time stats per Results group (several key columns)."""
    keyfn, keys, conv = _plain_keys(db, res, typ)
    groups: dict = {}
    if res.sql:
        cols = ", ".join(keys)
        for r in db.execute(f"SELECT {cols}, {_TIME_COLS} {res.from_sql} "
                            f"WHERE {res.where}{ORDER}", res.params).fetchall():
            k = conv(tuple(r[:len(keys)]))
            ent = groups.setdefault(k, ([], [], []))
            ent[0].append(r[-3])
            ent[1].append(r[-2])
            ent[2].append(r[-1])
        return {k: time_stats(st, tb, ff) for k, (st, tb, ff) in groups.items()}
    for h in res.cases:
        k = keyfn(h)
        if k is not None:
            groups.setdefault(k, []).append(h)
    return {k: hand_time(hs) for k, hs in groups.items()}


_FIRST_STEP = {
    "results": lambda k: _game_step(k[0], k[3], "fast" if k[1] else "regular", k[2]),
    "positions": lambda k: {"k": "pos", "v": [k]},
    "stack_sizes": lambda k: {"k": "stack", "lo": k[0], "hi": k[1]},
    "hour_of_day": lambda k: {"k": "hour", "v": [k]},
    "table_size": lambda k: {"k": "tsize", "v": [k]},
    "format": lambda k: {"k": "mode", "v": "fast" if k else "regular"},
    "day_of_week": lambda k: {"k": "dow", "v": [k]},
    "month_of_year": lambda k: {"k": "month", "v": [k]},
    "month": lambda k: {"k": "month", "v": [k[1]], "year": k[0]},
    "year": lambda k: {"k": "year", "v": [k]},
    "rooms": lambda k: {"k": "room", "v": [k]},
    "preflop_category": _preflop_step,
    "sessions": lambda k: {"k": "session", "start": k[0], "end": k[1]},
    **{typ: (lambda st: lambda k: {"k": "hv", "street": st, "cats": [_hv_key(st, k)]})(st)
       for typ, st in HAND_SPLITS.items()},
}


def _first_step(typ: str, groups: dict) -> dict | None:
    """A row step of the split (every row of a type has the same category)."""
    if typ not in _FIRST_STEP:
        return None
    if groups:
        return _FIRST_STEP[typ](next(iter(groups)))
    if typ in HAND_SPLITS:
        return _FIRST_STEP[typ](0)
    return {"results": {"k": "game", "stakes": "", "bb": 0.01, "mode": "regular", "tsize": None},
            "positions": {"k": "pos", "v": ["BTN"]},
            "stack_sizes": {"k": "stack", "lo": 0, "hi": 40},
            "hour_of_day": {"k": "hour", "v": [0]},
            "table_size": {"k": "tsize", "v": [6]},
            "format": {"k": "mode", "v": "regular"},
            "day_of_week": {"k": "dow", "v": [1]},
            "month_of_year": {"k": "month", "v": [1]},
            "month": {"k": "month", "v": [1], "year": 2000},
            "year": {"k": "year", "v": [2000]},
            "rooms": {"k": "room", "v": [1]},
            "preflop_category": {"k": "cells", "v": ["AA"]},
            "sessions": {"k": "session", "start": "2000-01-01T00:00:00",
                         "end": "2000-01-01T00:00:00"}}[typ]


# ── Sessions splits ──────────────────────────────────────────────────────


def tables_split(db, res: Resolution) -> tuple[list[dict], list[dict], dict | None]:
    """One row per hands.table_name of the case hands (hands without a name are left out),
    by name; time stats per table (Duration, Hands / h). Columns: the category of a Tables row
    (the table kind at hand start: the session / table recipe without Avg. Tables, which
    Hand2Note leaves out of the Tables split). Summary: counts and money add up, time stats
    merge (TimeStats.merge)."""
    accs: dict[str, Acc] = {}
    times: dict[str, tuple[list, list, list]] = {}
    if res.sql:
        for (name,), acc in plain_groups(db, res, ["h.table_name"]):
            if name is not None:
                accs[name] = acc
        times = plain_times(db, res, "h.table_name")
    else:
        for h in res.cases:
            if h.table is not None:
                ent = times.get(h.table)
                if ent is None:
                    ent = times[h.table] = ([], [], [])
                    accs[h.table] = Acc()
                ent[0].append(h.played_at)
                ent[1].append(h.table)
                ent[2].append(h.mode == FAST_FOLD)
                accs[h.table].add(h)
    cat = row_category(res, {"k": "table", "v": [next(iter(accs), "")]})
    ids = stat_sets.recipe_ids(cat, "tables")
    default = stat_sets.split_uses_default_stats(cat)
    rows: list[dict] = []
    total, parts = Acc(), []
    # Hand2Note lists the Tables rows in an order with no meaning to a user; we list them by
    # name.
    for name in sorted(accs):
        acc = accs[name]
        ts = time_stats(*times[name])
        rows.append(_row(name, name, {"k": "table", "v": [name]},
                         pick(stat_values(acc, res.report_hands, default_stats=default, ts=ts),
                              ids)))
        total.merge(acc)
        parts.append(ts)
    summary = (pick(stat_values(total, res.report_hands, default_stats=default,
                                ts=merge_all(parts)), ids)
               if len(rows) > 1 else None)
    return columns(ids), rows, summary


# Signs of the tournament currencies the parsers read (app/parsers/common.TournamentInfo); a
# currency without a sign (FPP points, another code) is written after the amount
_CURRENCY_SIGN = {"USD": "$", "T$": "T$", "EUR": "€", "GBP": "£", "CAD": "C$"}


def _tournament_caption(tid: int, name: str | None, buy_in, currency: str | None) -> str:
    """A Tournaments row's caption: the id (Hand2Note shows the id alone, under "ID #"), then
    what the hand headers say about the tournament: its name and buy-in ("123 Bounty Hunters
    $5.40"). A free or unknown buy-in is left out, and so is a buy-in the name already states:
    the GG parser keeps "Title $X ..." titles' amount in the name (parsers/ggpoker.py, "N0": no
    decimals), which would print the buy-in twice ("Bounty Hunters $5 $5.40")."""
    parts = [str(tid)]
    if name:
        parts.append(name)
    if buy_in is not None and buy_in > 0:
        sign = _CURRENCY_SIGN.get(currency or "", "")
        amount = f"{float(buy_in):,.2f}".removesuffix(".00")
        if not (sign and name and _names_amount(name, sign, float(buy_in), amount)):
            suffix = f" {currency}" if currency and not sign else ""
            parts.append(f"{sign}{amount}{suffix}")
    return " ".join(parts)


def _names_amount(name: str, sign: str, buy_in: float, amount: str) -> bool:
    """`name` holds the buy-in as a whole token: the caption's amount or the parser's N0 form
    (whole number with separators, either way a .5 rounds)."""
    forms = {amount, f"{math.floor(buy_in + 0.5):,}", f"{buy_in:,.0f}"}
    return any(re.search(r"(?<![A-Za-z])" + re.escape(sign + f) + r"(?![\d.,])", name)
               for f in forms)


def per_tournament_values(n: int, buy_ins: list[float], won_ev: float) -> dict:
    """Tournament Count, ChipEV/T (the chips won EV of the
    hands / tournament count) and ABI (the buy-ins / their sample).

    Where we differ from Hand2Note: its ABI counts a header without a buy-in (a GG title
    without an amount, Spin & Gold here) as 0,
    which pulls the average down with tournaments that were not free; we average only the
    known buy-ins (`abi_n`), so a freeroll (buy-in 0) still counts. Its Spin & Gold buy-in is
    a tier table we can't check."""
    return {"tournaments": n,
            "chipev_t": won_ev / n if n else None,
            "abi": sum(buy_ins) / len(buy_ins) if buy_ins else None,
            "abi_n": len(buy_ins)}


def tournaments_split(db, res: Resolution) -> tuple[list[dict], list[dict], dict | None]:
    """Hand2Note's Tournaments split (a tournament session page 0's middle tab, and an item
    of the Reports pages' Select Report list): one row per hands.tournament_id of the case
    hands (Hand2Note shows one row per id), ordered by id as Hand2Note lists them. Every
    imported tournament gets a row, with or without a summary, as in Hand2Note. A row opens
    the tournament's page ({"k": "tourn"}).

    Each tournament row uses the report recipe for its category after adding the
    tournament step. ChipEV/T is the row's chips won EV, and ABI is its buy-in.
    The summary adds counts and money and averages the known buy-ins.

    Name, buy-in and currency come from the `tournaments` table by (site, id) of the case
    hands (one id on two rooms are two tournaments there; the row stays keyed by the id, as
    in Hand2Note)."""
    accs: dict[int, Acc] = {}
    times: dict[int, tuple[list, list]] = {}
    if res.sql:
        for (tid,), acc in plain_groups(db, res, ["h.tournament_id"]):
            if tid is not None:
                accs[int(tid)] = acc
        times = {int(k): v for k, v in plain_times(db, res, "h.tournament_id").items()
                 if k is not None}
    elif res.n_cases:
        pred, params = case_filter(db, res, "h.id")
        tid_of = dict(db.execute(
            f"SELECT h.id, h.tournament_id FROM hands h WHERE h.workspace_id = ? AND {pred} "
            "AND h.tournament_id IS NOT NULL", [res.workspace_id, *params]).fetchall())
        for h in res.cases:
            tid = tid_of.get(h.hid)
            if tid is None:
                continue
            ent = times.get(tid)
            if ent is None:
                ent = times[tid] = ([], [])
                accs[tid] = Acc()
            ent[0].append(h.played_at)
            ent[1].append(h.table)
            accs[tid].add(h)
    info: dict[int, tuple] = {}
    if accs:
        pred, params = case_filter(db, res, "h.id")
        for tid, name, buy_in, cur in db.execute(
                "SELECT h.tournament_id, MAX(t.name), MAX(t.buy_in), MAX(t.currency) "
                "FROM hands h JOIN tournaments t ON t.workspace_id = h.workspace_id "
                "AND t.site_id = h.site_id AND t.tournament_id = h.tournament_id "
                f"WHERE h.workspace_id = ? AND {pred} GROUP BY h.tournament_id",
                [res.workspace_id, *params]).fetchall():
            info[int(tid)] = (name, buy_in, cur)
    first = min(accs, default=0)
    cat = row_category(res, {"k": "tourn", "v": [first]})
    ids = stat_sets.recipe_ids(cat, "tournaments")
    default = stat_sets.split_uses_default_stats(cat)
    rows: list[dict] = []
    total, parts, buy_ins = Acc(), [], []
    for tid in sorted(accs):
        acc = accs[tid]
        ts = time_stats(*times.get(tid, ([], [], [])))
        name, buy_in, cur = info.get(tid, (None, None, None))
        known = [float(buy_in)] if buy_in is not None else []
        v = stat_values(acc, res.report_hands, default_stats=default, ts=ts)
        v.update(per_tournament_values(1, known, v["won_ev"]))
        caption = _tournament_caption(tid, name, buy_in, cur)
        rows.append(_row(str(tid), caption, {"k": "tourn", "v": [tid]}, pick(v, ids)))
        total.merge(acc)
        parts.append(ts)
        buy_ins += known
    summary = None
    if len(rows) > 1:
        v = stat_values(total, res.report_hands, default_stats=default, ts=merge_all(parts))
        v.update(per_tournament_values(len(rows), buy_ins, v["won_ev"]))
        summary = pick(v, ids)
    return columns(ids), rows, summary


# ── Won From User ────────────────────────────────────────────────────────


def won_from_user(db, res: Resolution, opponents: bool = False) -> dict[int, float]:
    """Hand2Note's Won From User over the chain's case hands: {player id: what that player won
    from the user}, whoever the page reports on. `opponents`: every other player of the case
    hands (the Players split rows), else the reporting player (an opponent page).

    The user of a hand (Hand2Note):
    the first seat, in seat order, whose player is one of the database's user accounts (here
    every hero account of the workspace, `heroes.hero_account_ids`), not only the active hero.
    Per hand row: 0 when no hero account is in the hand or the row's player is the user; the
    stored h2n_won_from_ref when the row's reference seat is the user's seat; otherwise computed
    from the hand text (money.winnings_by_opponent; rows whose reference seat is someone else, e.g.
    histories of another account in which the hero appears)."""
    from app.heroes import hero_account_ids

    if res.target is None or not res.n_cases:
        return {}
    users = hero_account_ids(db, res.workspace_id)
    if not users:
        return {}
    t = res.target   # an alias: its accounts' rows, opponents = players outside it
    who = t.not_pred("hp.player_id") if opponents else t.pred("hp.player_id")
    # hu: the hand's user seat, the lowest seat a hero account sits in (seats are unique per
    # hand, so arg_min picks that seat's player)
    joins = (f"{_FROM} JOIN (SELECT u.hand_id, MIN(u.seat) AS seat, "
             f"arg_min(u.player_id, u.seat) AS player_id FROM hand_players u "
             f"WHERE u.workspace_id = ? AND u.player_id = ANY(?::INTEGER[]) "
             f"GROUP BY u.hand_id) hu ON hu.hand_id = hp.hand_id ")
    jparams: list = [res.workspace_id, users]
    if len(t.ids) <= 1:
        pred, pparams = case_filter(db, res, "hp.hand_id")
    elif opponents:     # an alias: an opponent once per case row of the alias in the hand
        cj, cparams = case_rows_join(db, res, "hp.hand_id")
        joins += cj + " "
        jparams += cparams
        pred, pparams = "TRUE", []
    else:               # an alias's own rows: its case rows only (by hand and account)
        pred, pparams = case_row_filter(db, res, "hp.hand_id", "hp.player_id")
    where = (f"WHERE h.workspace_id = ? AND {who} AND hp.player_id <> hu.player_id "
             f"AND COALESCE(hp.h2n_valid, TRUE) AND {pred}")
    base = joins + where
    params = [*jparams, res.workspace_id, t.param, *pparams]
    stored = "hp.h2n_vs_seat = hu.seat AND hp.h2n_won_from_ref IS NOT NULL"
    # (hand order, player id, amount), summed per player in hand order (the same floats on
    # every resolution path)
    parts: list[tuple] = [
        (o, int(pid), float(v)) for o, pid, v in db.execute(
            f"SELECT h.rowid, hp.player_id, hp.h2n_won_from_ref {base} AND {stored}",
            params).fetchall()]
    replay = db.execute(
        f"SELECT h.rowid, hp.player_id, p.username, pu.username, h.site_id, h.raw_text "
        f"{joins}JOIN players p ON p.id = hp.player_id JOIN players pu ON pu.id = hu.player_id "
        f"{where} AND NOT COALESCE({stored}, FALSE) AND h.raw_text IS NOT NULL",
        params).fetchall()
    if replay:
        from app.money import compute_hand_money, winnings_by_opponent
        from app.parsers import PARSER_BY_SITE_ID

        with heavy_slot():
            for o, pid, name, user, site_id, text in replay:
                parser = PARSER_BY_SITE_ID.get(site_id)
                if parser is None:
                    continue
                try:
                    parsed = parser.parse_hand_history(text)
                    amount = winnings_by_opponent(compute_hand_money(parsed, with_ev=False)).get(
                        name, {}).get(user, 0)
                except Exception:   # an unparsable hand counts 0, as one Hand2Note rejects
                    continue
                parts.append((o, int(pid), float(amount)))
    parts.sort(key=lambda t: t[0])
    out: dict[int, float] = {}
    for _o, pid, v in parts:
        out[pid] = out.get(pid, 0.0) + v
    return out


# Resident bytes of one players_table entry (tuple, Acc with its boxed floats, name string),
# measured with tracemalloc on the 20k fixture.
PLAYER_ENTRY_BYTES = 760


def players_table(db, res: Resolution) -> list[tuple[int, str, Acc]]:
    """`_players_table`, kept on the resolution while it fits TABLE_MAX_BYTES: the Players
    response itself is too big to cache (a dict per opponent), rebuilding it from this
    compact table is several times cheaper than recomputing the sums."""
    return res.memo(("players_table",), lambda: _players_table(db, res),
                    size=lambda t: PLAYER_ENTRY_BYTES * len(t) + 1024,
                    max_bytes=TABLE_MAX_BYTES, heavy=True)


def _players_table(db, res: Resolution) -> list[tuple[int, str, Acc]]:
    """(player id, username, Acc of the opponent's own rows) per opponent dealt in to the
    chain's case hands, every hand counted (a long-time opponent's row covers his whole sample,
    whatever the hand order), Hands descending: the opponents' rows summed per player in hand order
    (Arrow, like the plain splits) instead of one HandRec per row. The same arithmetic as
    folding the records hand by hand; the previous fold took the rows in the order of 5000-id
    chunk queries, so sums can differ from it in the last bits (constant results such as a
    dispersion of 0 are exact either way)."""
    if res.target is None or not res.n_cases:
        return []
    if len(res.target.ids) <= 1:
        join, jparams = "", []
        pred, pparams = case_filter(db, res, "hp.hand_id")
    else:   # an alias: an opponent's row once per case row of the alias in the hand
        join, jparams = case_rows_join(db, res, "hp.hand_id")
        pred, pparams = "TRUE", []
    # Hands descending, then username, then id (Arrow compares the UTF-8 bytes: the same
    # order as Python's str comparison).
    rows = arrow_groups(
        db, ["hp.player_id", "p.username"],
        f"{_FROM}{join} JOIN players p ON p.id = hp.player_id WHERE h.workspace_id = ? "
        f"AND {res.target.not_pred('hp.player_id')} AND COALESCE(hp.h2n_valid, TRUE) "
        f"AND {pred}",
        [*jparams, res.workspace_id, res.target.param, *pparams],
        sort=[("count_all", "descending"), ("k1", "ascending"), ("k0", "ascending")])
    return [(int(pid), name, acc) for (pid, name), acc in rows]


# A Players row shows the opponent's own results over the case hands. The
# opponent has no hit point here, even if the original player selected a spot.
_OPPONENT = stat_sets.Category(kind="opponent")


def _ordinal(name: str) -> bytes:
    """Sort key of the order Hand2Note lists names in: by UTF-16 code units."""
    return name.encode("utf-16-be", "surrogatepass")


def _with_step(target) -> dict:
    """The Players rows' filter step: hands with the reporting player (or alias)."""
    if target is None or not target.ids:
        return {"k": "with", "player_id": 0}
    if len(target.ids) == 1:
        return {"k": "with", "player_id": target.ids[0]}
    return {"k": "with", "player_id": target.ids[0], "player_ids": list(target.ids)}


def players_split(db, res: Resolution) -> tuple[list[dict], list[dict], dict | None]:
    """One row per opponent, every opponent, by username in ordinal order (as Hand2Note sorts
    them; ties by player id). Row filter =
    {k: 'with', player_id: <the reporting player>}: the page it opens reports on the opponent
    (row.player) in hands with the reporting player, so it shows the row's numbers when the
    parent chain has only hand-level steps (session, table, date, stakes, ...). An alias's
    rows: opponents are the players outside the alias, and the filter is the hands with any of
    its accounts ({k: 'with', player_id: <first>, player_ids: <all>})."""
    with_step = _with_step(res.target)
    cat = row_category(res, with_step)
    if cat.kind != "opponent":
        cat = _OPPONENT
    ids = stat_sets.recipe_ids(cat, "players")
    # The session's Players rows are the session's villains
    # (players whose category at hand start is a Villain kind), so never
    # the default report: the expression Ag. of the per-hand stats (side-by-side
    # comparison)
    default = stat_sets.split_uses_default_stats(cat)
    wfu = won_from_user(db, res, opponents=True) if "won_from_user" in ids else {}
    rows: list[dict] = []
    total = Acc()
    table = sorted(players_table(db, res), key=lambda t: (_ordinal(t[1]), t[0]))
    for pid, name, acc in table:
        vals = stat_values(acc, res.report_hands, default_stats=default)
        vals["won_from_user"] = wfu.get(pid, 0.0)
        r = _row(str(pid), name, dict(with_step), pick(vals, ids))
        r["player"] = {"id": pid, "username": name}
        rows.append(r)
        total.merge(acc)
    summary = None
    if len(table) > 1:
        vals = stat_values(total, res.report_hands, default_stats=default)
        vals["won_from_user"] = sum(wfu.get(pid, 0.0) for pid, _n, _a in table)
        summary = pick(vals, ids)
    return columns(ids), rows, summary


# ── action tables (computed once per resolution, cached on it) ──────────


def _table_add(table: dict, cands, ev, seq, p: int, h: HandRec, user: int | None = None
               ) -> None:
    """Add one case hand to a Next / Faced table (opps Acc per (street, key)). `user`: the
    user's player index when the reporting player is someone else (Action Profit vs. User;
    not computed for the hand-start rows, whose stored first decision has no vs-user flag)."""
    hit = h.hit
    for street, key in cands:
        code, nhit = ev(seq, p, hit, street, key)
        if not code:
            continue
        acc = table.get((street, key))
        if acc is None:
            acc = table[(street, key)] = Acc()
        acc.opps += 1
        if code & spots.CASE:
            ap = None
            vs = False
            a = seq.streets[nhit[0]][nhit[1]]
            if a.actor == p:
                ap = (0.0 if a.eff == FOLD else
                      spots.report_ap(h.ev, spots.committed_bb(seq, p, nhit), h.bb_amount,
                                      h.chips))
                if user is not None and hit is not None:
                    vs = spots.vs_user_hit(seq, nhit, user, p)
            # Unopened / Posted Blind (hand-start Faced Next): Hand2Note shows their Average
            # Pot Size as the final pot of the player's report hand (spots.start_faced)
            pot = (final_pot_bb(seq, p) if key in spots.FACED_NO_ACTION
                   else pot_at_bb(seq, nhit))
            acc.add(h, ap, pot, nhit[0], vs)


def _candidates(ctx, which: str):
    if which == "next":
        return spots.next_candidates(ctx), spots.eval_next
    return spots.faced_candidates(ctx), spots.eval_faced


def table_fillers(ctx) -> dict:
    """{which: (candidates, evaluator, empty table)} of the Next / Faced tables at `ctx`
    (filled by chain._compute while it has each case's sequence decoded)."""
    out = {}
    for which in ("next", "faced"):
        cands, ev = _candidates(ctx, which)
        if cands:
            out[which] = (cands, ev, {})
    return out


def fill_tables(fill: dict, seq, p: int, h: HandRec, user: int | None = None) -> None:
    for cands, ev, table in fill.values():
        _table_add(table, cands, ev, seq, p, h, user)


def _table_bytes(table: dict) -> int:
    return 600 * len(table) + 1024


def copy_table(table: dict) -> dict:
    """A Next / Faced table (or Sizing accumulators) with copied Accs, to extend."""
    return {k: acc.copy() for k, acc in table.items()}


# ── hand start Next Actions from the stored first decision (hand_players.h2n_first) ──
#
# A plain chain's Next Actions rows are the player's first preflop decision
# (`spots.eval_next` at the hand start, Hand2Note's hand-start rule in app/h2n/first.py): its
# start group, effective type and possible types are stored per row, and the Action Profit base too
# (`h2n_first_put`). The table is then two queries: opportunity counts per stored value
# (integers), and the case hands' sums per key in hand order (`arrow_groups`, bit-identical to
# `Acc.add` hand by hand). A case is the key of the group whose type was taken (the plain
# group's key is the action itself).

_GRP = f"((hp.h2n_first >> {GROUP_SHIFT}) & 3)"
_EFF = "((hp.h2n_first >> 2) & 7)"
_LIMP_CASE = "CASE " + " ".join(
    f"WHEN {limp_group_sql()} = '{group}' AND {_EFF} = {typ} THEN '{key}'"
    for group, choices in LIMP_CHOICES.items() for key, typ in choices.items()) + " END"
_FIRST_CASE_KEY = f"CASE WHEN {_GRP} = {GROUP_CODE['vs_call']} THEN {_LIMP_CASE} " + " ".join(
    f"WHEN {_GRP} = {GROUP_CODE[g]} AND {_EFF} = {typ} THEN '{key}'"
    for g in GROUP_CODE if g != "vs_call" for typ in (FOLD, CHECK, CALL, BET, RAISE)
    for key, t in group_keys(g, typ).items() if t == typ) + " END"
_FIRST_AP = (f"CASE WHEN {_EFF} = {FOLD} THEN 0.0 "
             f"ELSE {h2n_ap_bb('hp.h2n_first_put')} END")


def _weak_sql(street: str) -> str:
    """SQL: the player's hand value on `street` (a SQL street index; 0 reads the flop) is a
    weak one (`_weak`); FALSE without a value."""
    conds = []
    for i, name in enumerate(_STREET_NAMES, 1):
        idx = sorted(_WEAK[i])
        conds.append(f"hp.hv_{name} IN ({', '.join(map(str, idx))})" if idx else "FALSE")
    return (f"COALESCE(CASE WHEN {street} <= 1 THEN {conds[0]} WHEN {street} = 2 "
            f"THEN {conds[1]} ELSE {conds[2]} END, FALSE)")


_FIRST_EXTRA = {
    "ap": _FIRST_AP,
    "pot": "hp.h2n_first_pot", "pot_n": "CAST(hp.h2n_first_pot IS NOT NULL AS UTINYINT)",
    "weak_ap": f"CASE WHEN {_weak_sql('0')} THEN {_FIRST_AP} END",
    "weak_n": f"CAST({_weak_sql('0')} AS UTINYINT)",
}


def start_next_table(db, res: Resolution) -> dict | None:
    """The Next Actions table of a plain resolution from the stored first decisions (same Accs
    as the decode path, every slot); None when a case row has none (`h2n_first` NULL: hands
    whose H2N layer failed, or rows written before the column): the caller decodes."""
    table: dict = {}
    if not res.n_cases:
        return table
    opps: dict[str, int] = {}
    # Keys in first-met order, as the decode path inserts them (hand order, then candidate
    # order): the stored codes by their first hand, each code's keys in candidate order.
    order = [k for _s, k in spots.next_candidates(spots.START)]
    for code, group, n, _first in db.execute(
            f"SELECT hp.h2n_first, {limp_group_sql()}, COUNT(*), MIN(h.rowid) {_FROM} WHERE {res.where} "
            "GROUP BY 1, 2 ORDER BY 4", res.params).fetchall():
        if code is None:
            return None
        if not code:
            continue
        _fam, eff, poss, grp = decode_first(int(code))
        if grp is None:
            continue
        if grp == "vs_call":
            for key in LIMP_CHOICES.get(group, {}):
                opps[key] = opps.get(key, 0) + n
            continue
        for key in order:
            if start_code(grp, eff, poss, key):
                opps[key] = opps.get(key, 0) + n
    if not opps:
        return table
    cases = {k: acc for (k,), acc in arrow_groups(
        db, [_FIRST_CASE_KEY],
        f"{_FROM} WHERE {res.where} AND hp.h2n_first <> 0 AND {_FIRST_CASE_KEY} IS NOT NULL",
        res.params, extra=_FIRST_EXTRA)}
    for key, n in opps.items():
        acc = cases.get(key)
        if acc is None:
            acc = Acc()
        else:
            acc.ap_n = acc.hands
        acc.opps = n
        table[(0, key)] = acc
    return table


# ── fact-backed resolutions (app.reports.fact_plan, PLAN 3.3) ──────────────
#
# A fact-backed resolution's opportunity / case hands are SQL rows joined to their stored
# hp_row_facts row (alias r). Every view sums them like a plain chain's (`arrow_groups`: hand
# order, bit-identical to `Acc.add` hand by hand); what the decode path reads from the decoded
# sequence comes from the stored facts:
# - Action Profit of the hit: `put` (chips in before it) when the hit is the player's action
#   (`chain.h2n_ap_bb`, the SQL twin of `spots.report_ap`);
# - Next / Faced tables: the stored 2-bit code of every candidate after the hit (`nf`), the
#   candidates as a VALUES relation (CROSS JOIN); a Next case is the player's own action of
#   the key's type, its Action Profit base `put_same` / `put_next` (hit street / next street);
# - Bet Sizing: the hit's bucket masks (`size_case`, `size_opp`).

_FACT_AP = (f"CASE WHEN {HIT_HERO} THEN (CASE WHEN {HIT_EFF} = {FOLD} THEN 0.0 "
            f"ELSE {h2n_ap_bb('r.put')} END) END")
_FACT_AP_N = f"CAST({HIT_HERO} AS UTINYINT)"
_FACT_AP_EXTRA = {
    "ap": _FACT_AP, "ap_n": _FACT_AP_N,
    "pot": "r.pot", "pot_n": "CAST(r.pot IS NOT NULL AS UTINYINT)",
    "weak_ap": f"CASE WHEN {_weak_sql(HIT_STREET)} THEN {_FACT_AP} END",
    "weak_n": f"CAST({HIT_HERO} AND {_weak_sql(HIT_STREET)} AS UTINYINT)",
}


def facts_case_acc(db, res: Resolution) -> Acc:
    """`views._case_acc` of a fact-backed resolution: Acc of the case hands with the Action
    Profit of the player's own hit actions; `opps` = the opportunity hands."""
    groups = plain_groups(db, res, [], extra=_FACT_AP_EXTRA)
    acc = groups[0][1] if groups else Acc()
    acc.opps = res.n_opps
    return acc


def facts_hit_types(db, res: Resolution) -> dict[int, int]:
    """{effective type of the hit: case hands} of a fact-backed resolution."""
    if not res.n_cases:
        return {}
    return {int(e): int(n) for e, n in db.execute(
        f"SELECT {HIT_EFF}, COUNT(*) {res.from_sql} WHERE {res.where} GROUP BY 1",
        res.params).fetchall()}


def _values(rows: list[tuple], names: str) -> str:
    return "(VALUES " + ", ".join("(" + ", ".join(str(int(x)) for x in r) + ")"
                                  for r in rows) + f") {names}"


def _facts_nf_extra(nn: int) -> dict[str, str]:
    """Acc extras of a Next / Faced candidate row (cd: i, st, nx, fold): Action Profit of a Next
    case (`put_same` / `put_next`), the pot at the case action (`pot_same` / `pot_next`, a Faced
    case's from `fpot`) and the weak-hand Action Profit."""
    put = f"(CASE WHEN cd.st = {HIT_STREET} THEN r.put_same ELSE r.put_next END)"
    ap = (f"CASE WHEN cd.nx = 1 THEN (CASE WHEN cd.fold = 1 THEN 0.0 ELSE {h2n_ap_bb(put)} "
          f"END) END")
    pot = (f"CASE WHEN cd.nx = 1 THEN (CASE WHEN cd.st = {HIT_STREET} THEN r.pot_same "
           f"ELSE r.pot_next END) ELSE r.fpot[cd.i - {nn} + 1] END")
    weak = f"cd.nx = 1 AND {_weak_sql('cd.st')}"
    return {"ap": ap, "ap_n": "CAST(cd.nx AS UTINYINT)", "pot": pot,
            "pot_n": f"CAST(({pot}) IS NOT NULL AS UTINYINT)",
            "weak_ap": f"CASE WHEN {weak} THEN {ap} END",
            "weak_n": f"CAST({weak} AS UTINYINT)"}


def facts_tables(db, res: Resolution) -> dict[str, dict]:
    """{"next": table, "faced": table} of a fact-backed resolution, in one pass: the same
    entries in the same order (first appearance by hand, then candidate) and the same Accs as
    `_compute_action_table` on the decode path. Rows: case hands x candidates whose stored
    code is not 0 (opportunities); cases: code with CASE."""
    ncand, fcand = candidates(res.facts.ctx)
    cands = [*ncand, *fcand]
    out: dict[str, dict] = {"next": {}, "faced": {}}
    if not cands or not res.n_cases:
        return out
    nn = len(ncand)
    rel = _values([(i, st, i < nn, spots.MEASURED_TYPE[k] == FOLD)
                   for i, (st, k) in enumerate(cands)], "cd(i, st, nx, fold)")
    code = nf_code("cd.i")
    extra = _facts_nf_extra(nn)
    for (i,), acc in arrow_groups(
            db, ["cd.i"], f"{res.from_sql} CROSS JOIN {rel} WHERE {res.where} AND {code} <> 0",
            res.params, order=f"{ORDER}, cd.i", extra=extra, case=f"({code} & 2) = 2"):
        out["next" if i < nn else "faced"][cands[i]] = acc
    return out


def facts_sizing(db, res: Resolution) -> tuple[list, dict]:
    """`_compute_sizing` of a fact-backed resolution with opportunity hands: per bucket, the
    opportunity hands whose hit has it in `size_case | size_opp` (a GROUP BY count), and the
    chain's case hands with it in `size_case` (`arrow_groups`; fewer rows than one pass over
    every opportunity)."""
    from app.popup_records import _BUCKETS, buckets_for

    if res.ctx.typ is not None:
        types = {res.ctx.typ}
    else:
        types = set(facts_hit_types(db, res))
    pre = res.ctx.street == 0
    buckets = buckets_for(pre, types)
    if not buckets:
        return [], {}
    index = {b.id: i for i, b in enumerate(_BUCKETS)}
    rel = _values([(index[b.id],) for b in buckets], "cd(b)")
    bit = "CAST(cd.b AS UINTEGER)"
    src = f"{res.from_sql} CROSS JOIN {rel}"
    opps = dict(db.execute(
        f"SELECT cd.b, COUNT(*) {src} WHERE {res.opp_where} AND "
        f"(((COALESCE(r.size_case, 0) | COALESCE(r.size_opp, 0)) >> {bit}) & 1) = 1 "
        "GROUP BY 1", res.params).fetchall())
    cases = {k[0]: acc for k, acc in arrow_groups(
        db, ["cd.b"], f"{src} WHERE {res.where} AND ((r.size_case >> {bit}) & 1) = 1",
        res.params, order=f"{ORDER}, cd.b", extra=_FACT_AP_EXTRA)} if opps else {}
    accs: dict = {}
    for b in buckets:
        acc = cases.get(index[b.id]) or Acc()
        acc.opps = int(opps.get(index[b.id], 0))
        accs[b.id] = acc
    return list(buckets), accs


def _compute_action_table(db, res: Resolution, which: str) -> dict:
    cands, ev = _candidates(res.ctx, which)
    table: dict = {}
    if not cands or not res.username:
        return table
    if res.facts is not None:   # both tables in one pass, kept on the resolution
        return res.memo(("facts_tables",), lambda: facts_tables(db, res),
                        size=lambda t: sum(map(_table_bytes, t.values())))[which]
    if res.plain and which == "next":
        stored = start_next_table(db, res)
        if stored is not None:
            # No rowid mark: an extension (chain._extend_plain) recomputes it the same way
            return stored
    if res.plain:
        # Plain chains keep no blobs: each chunk's come with its records and are dropped after
        # it. The rowid mark lets chain._extend_plain add only hands this table hasn't seen.
        # This memo computation runs without a slot (SQL-backed): the decode takes one.
        mark = [-1]
        with heavy_slot():
            add_case_seqs(db, res, which, table, iter_case_seqs(db, res, mark=mark))
        with res.lock:
            res.table_marks[which] = mark[0]
    else:
        add_case_seqs(db, res, which, table,
                      ((recs, res.blobs) for recs in iter_records(db, res)))
    return table


def add_case_seqs(db, res: Resolution, which: str, table: dict, chunks) -> None:
    """Add the case hands of `chunks` ((records, {hand id: blob}) in hand order) to a Next /
    Faced table of `res`."""
    cands, ev = _candidates(res.ctx, which)
    for recs, blobs in chunks:
        ids = [h.hid for h in recs]
        src = SeqSource(db, res.workspace_id, blobs)
        src.prefetch_missing([h for h in ids if blobs.get(h) is None])
        for h in recs:
            seq = src.get(h.hid)
            if seq is None:
                continue
            p = res.seat(seq, h.pid)
            if p is None:
                continue
            _table_add(table, cands, ev, seq, p, h, _user_seat(res, seq, p))


def action_table(db, res: Resolution, which: str) -> dict:
    """{(street, key): (opps Acc with cases)} for "next" or "faced" rows after the hit."""
    return res.memo(("table", which), lambda: _compute_action_table(db, res, which),
                    size=_table_bytes)


def _sizing_types(res: Resolution) -> set[int]:
    if res.ctx.typ is not None:
        return {res.ctx.typ}
    return {h.hit_eff for h in res.cases if h.hit_eff is not None}


def _compute_sizing(db, res: Resolution) -> tuple[list, dict]:
    from app.popup_records import _BUCKETS, _size_hits, buckets_for

    out: tuple[list, dict] = ([], {})
    if res.facts is not None:
        return facts_sizing(db, res) if res.username and res.n_opps else out
    if res.has_spot and res.username and res.hands:
        types = _sizing_types(res)
        pre = res.ctx.street == 0
        buckets = buckets_for(pre, types)
        if buckets:
            ids = [h.hid for h in res.hands]
            src = SeqSource(db, res.workspace_id, res.blobs)
            src.prefetch_missing([h for h in ids if res.blobs.get(h) is None])
            accs = {b.id: Acc() for b in buckets}
            for h in res.hands:
                seq = src.get(h.hid)
                if seq is None or h.hit is None:
                    continue
                for bid, is_case in _size_hits(seq, h.hit, buckets):
                    acc = accs[bid]
                    acc.opps += 1
                    if is_case and h.case:
                        acc.add(h, h.ap, h.pot, h.hit[0], h.vs)
            out = (list(buckets), accs)
    return out


def sizing_extender(base: Resolution, sizing: tuple[list, dict]):
    """`base`'s Bet Sizing accumulators, copied, to extend with the new records of an
    extension: (add(record, sequence), finish(res)). `add` is called for each new record in hand
    order while its sequence is decoded, so no sequence is kept. `finish(res)` (`res`: the
    extended resolution) is the extended (buckets, accumulators), or None when the merged
    records select other buckets (the table is then recomputed lazily). None: not extendable."""
    from app.popup_records import _BUCKETS, _size_hits, buckets_for

    buckets, accs = sizing
    if not (base.has_spot and base.username and base.hands):
        return None
    tb = tuple(buckets)
    accs = copy_table(accs)

    def add(h, seq) -> None:
        if not tb or seq is None or h.hit is None:
            return
        for bid, is_case in _size_hits(seq, h.hit, tb):
            acc = accs[bid]
            acc.opps += 1
            if is_case and h.case:
                acc.add(h, h.ap, h.pot, h.hit[0], h.vs)

    def finish(res: Resolution) -> tuple[list, dict] | None:
        pre = res.ctx.street == 0
        types = _sizing_types(res)
        if list(buckets_for(pre, types)) != list(buckets):
            return None
        return (list(buckets), accs) if tb else sizing

    return add, finish


def sizing_table(db, res: Resolution) -> tuple[list, dict]:
    return res.memo(("sizing",), lambda: _compute_sizing(db, res),
                    size=lambda t: 600 * len(t[1]) + 1024)


def _sort_key(item):
    (street, key) = item
    return (street, spots.ACTION_RANK.get(key, 99))


_FOLD_KEYS = frozenset(k for k, t in spots.MEASURED_TYPE.items() if t == FOLD)


def action_split(db, res: Resolution, typ: str, hv: dict | None = None) -> dict:
    """next_actions / faced_next / bet_sizing: {"columns", "rows", "summary", "children"}.

    Every row has the category of the page it opens; the columns follow `stat_sets.split_columns`
    over the rows in first-met order (table order: first appearance by hand). Next-action % and
    alternative-profit columns that survive need the row page's own Next / Faced tables:
    `children` lists (row index, row step) for `split` to resolve outside this computation.
    `hv`: Opp-s of the rows with a hand-value category ({(street, key): n}, `_hv_action_opps`;
    Bet Sizing {bucket id: n})."""
    total = res.report_hands
    rows: list[dict] = []
    if typ in ("next_actions", "faced_next"):
        which = "next" if typ == "next_actions" else "faced"
        table = action_table(db, res, which)
        entries = []
        for street, key in table:                       # first-met order
            acc = table[(street, key)]
            sname = spots.STREETS[street]
            step = {"k": which, "street": sname, "a": key}
            cat = row_category(res, step)
            if not action_row_visible(acc, cat):
                continue
            if cat.kind == "hand_value" and hv and (street, key) in hv:
                acc = acc.copy()
                acc.opps = hv[(street, key)]
            entries.append(((street, key), acc, step, cat))
        cols, built = stat_sets.split_columns(
            [(stat_sets.split_ids(cat, typ), stat_sets.is_fold(cat)) for *_x, cat in entries])
        built_of = {e[0]: b for e, b in zip(entries, built)}
        deep_ids = [i for i in cols if stat_sets.parse_next(i) or i in stat_sets.ALT_PROFITS]
        children = []
        for (street, key), acc, step, cat in sorted(entries, key=lambda e: _sort_key(e[0])):
            sname = spots.STREETS[street]
            if which == "next":
                ctx = spots.next_spot(res.ctx, street, key)
                tab = "faced_next"
            else:
                ctx = spots.faced_spot(res.ctx, street, key)
                tab = "next_actions"
            vals = pick(action_values(acc, total), cols, built_of[(street, key)])
            rows.append(_row(f"{sname}:{key}", ctx.name or key, step, vals, open_tab=tab))
            wanted = [i for i in deep_ids if i in built_of[(street, key)]]
            if wanted:
                children.append((len(rows) - 1, step, wanted))
        summary = None
        if len(rows) > 1:
            t = Acc()
            for _k, acc, _s, _c in entries:
                t.merge(acc)
            # Hand2Note's Summary shows the summed Opp-s and the Stat Value of the summed
            # cases and opps (sibling rows share a decision, so a decision counts once per
            # row; we show the same). Only the stats every row shows (stat_sets.summary_columns);
            # next-action columns have no summary.
            summary = pick(action_values(t, total),
                           [i for i in stat_sets.summary_columns(cols, built)
                            if i not in deep_ids])
        return {"columns": columns(cols), "rows": rows, "summary": summary,
                "children": children, "deep": deep_ids}
    # bet sizing: every row keeps the page's category (a Bet Sizing row filter keeps it); no
    # open_tab (Hand2Note preselects a lower tab only for Next Actions / Faced Next / Positions
    # rows; a Bet Sizing row's page opens on Hands)
    buckets, baccs = sizing_table(db, res)
    cat = page_category(res)
    ids = stat_sets.recipe_ids(cat, typ)
    nd = stat_sets.needs(ids)
    spec = ("sizing", tuple(buckets))
    tables = grouped_tables(db, res, spec) if nd["tables"] and buckets else {}
    alts = grouped_alt(db, res, spec) if nd["alt"] and buckets else {}
    deep_on = nd["tables"] or nd["alt"]
    kept: list[tuple[str, Acc]] = []
    for b in sorted(buckets, key=_sizing_order):
        acc = baccs[b.id]
        visible = acc.hands > 0 if b.typ in (BET, RAISE, CHECK) else acc.opps > 0
        if not visible:
            continue
        if cat.kind == "hand_value" and hv and b.id in hv:
            acc = acc.copy()
            acc.opps = hv[b.id]
        deep = _deep_of(tables.get(b.id), alts.get(b.id)) if deep_on else None
        rows.append(_row(b.id, b.label, {"k": "betsize", "bucket": b.id},
                         pick(stat_values(acc, total, default_stats=False, deep=deep), ids)))
        kept.append((b.id, acc))
    summary = None
    if len(rows) > 1:
        t = Acc()
        for _bid, a in kept:
            t.merge(a)
        deep = None
        if deep_on:
            ks = [bid for bid, _a in kept]
            deep = {"next": _merge_tables(tables.get(k, {}).get("next", {}) for k in ks),
                    "faced": _merge_tables(tables.get(k, {}).get("faced", {}) for k in ks),
                    "alt": _merge_alt(alts.get(k, {}) for k in ks)}
        # Hand2Note 4.1's Bet Sizing Summary Stat Value counts the cases twice per row (a
        # counting slip); we differ: cases summed,
        # sample = max(summed cases, largest single sample).
        summary = pick(stat_values(t, total, default_stats=False, deep=deep,
                                   sizing_sample=True), ids)
    # An empty Bet Sizing shows only its first column's header (Hand2Note shows no stat columns
    # without rows; the Faced Next split does the same)
    return {"columns": columns(ids) if rows else [], "rows": rows, "summary": summary,
            "children": [], "deep": []}


def _response_bytes(d: dict) -> int:
    """Rough resident size of a split / spot response (dict per row with ~20 values)."""
    return 2500 * (len(d.get("rows") or d.get("stats") or d.get("cells") or ())) + 4096


def split(db, res: Resolution, typ: str) -> dict:
    """The finished response, cached on the resolution. Next Actions / Faced Next rows whose next-action %
    or alternative-profit columns survive take them from the row's own page (chain + row step,
    resolved here, outside any heavy slot), so a clicked row opens a page with its numbers."""
    key = ("split", typ)
    with res.lock:
        cached = key in res.tables
    hv = None if cached else _hand_value_inputs(db, res, typ)
    base = res.memo(key, lambda: _split(db, res, typ, hv), size=_response_bytes)
    children = base.get("children")
    if not children:
        return base
    from app.reports import chain as chain_mod
    out = {**base, "rows": [dict(r) for r in base["rows"]]}
    for i, step, wanted in children:
        child = chain_mod.resolve(db, res.workspace_id, res.target,
                                  [*res.chain, _step(step)])
        vals = child_deep_values(db, child)
        row = out["rows"][i] = {**out["rows"][i], "values": dict(out["rows"][i]["values"])}
        row["values"].update(pick(vals, wanted))
    return _public(out)


def _hand_value_inputs(db, res: Resolution, typ: str) -> dict | None:
    """The Opp-s of the rows whose page has a hand-value category (resolved here, outside any
    heavy slot): plain types {group key: n}, Next Actions / Faced Next {(street, key): n},
    Bet Sizing {bucket id: n}, Flop / Turn / River Hand {category index: n}."""
    if typ in HAND_SPLITS:
        # Every row's page is chain + its own hv step: Opp-s = the chain's hands with a value
        # on that street, the same for every row (Hand2Note counts each hand in every category
        # row of the street: a hit for its own category, the sample for the others)
        first = _step(_FIRST_STEP[typ](0))
        chain = [*res.chain, first]
        if chain_category(chain).kind != "hand_value":
            return None
        n = hand_value_opps(db, res.workspace_id, res.target, chain)
        return {i: n for i in [*range(len(STREET_CATEGORIES[HAND_SPLITS[typ]])), OTHER]}
    if page_category(res).kind != "hand_value":
        return None         # a plain row keeps the page's kind; a next row can't become one
    if typ in _PLAIN_KEYS or typ in _CALENDAR_PARTS:
        return hand_value_opps(db, res.workspace_id, res.target, res.chain, typ)
    if typ in ("next_actions", "faced_next"):
        return _hv_action_opps(db, res, "next" if typ == "next_actions" else "faced")
    if typ == "bet_sizing":         # a Bet Sizing row keeps the page's category
        buckets, _accs = sizing_table(db, res)
        return {b.id: hand_value_opps(db, res.workspace_id, res.target,
                                      [*res.chain, _step({"k": "betsize", "bucket": b.id})])
                for b in buckets}
    return None


def child_deep_values(db, res: Resolution) -> dict:
    """The next-action % and alternative profits of a page (its Stats tab's values)."""
    return res.memo(("deep_values",), lambda: stat_values(
        Acc(), res.report_hands, default_stats=False,
        deep=_deep_of({"next": action_table(db, res, "next"),
                       "faced": action_table(db, res, "faced")}, alt_profits(db, res))),
        size=lambda d: 8 * 1024)


def _public(d: dict) -> dict:
    return {k: v for k, v in d.items() if k not in ("children", "deep")}


def _split(db, res: Resolution, typ: str, hv: dict | None = None) -> dict:
    children: list = []
    deep: list = []
    if typ == "next_actions" and any(st.k == "allin" for st in res.chain):
        # Hand2Note shows no Next Actions rows under an all-in filter
        columns_, rows, summary = [], [], None
    elif typ in ("next_actions", "faced_next", "bet_sizing"):
        r = action_split(db, res, typ, hv)
        columns_, rows, summary = r["columns"], r["rows"], r["summary"]
        children, deep = r["children"], r["deep"]
    elif typ == "tables":
        columns_, rows, summary = tables_split(db, res)
    elif typ == "players":
        columns_, rows, summary = players_split(db, res)
    elif typ == "tournaments":
        columns_, rows, summary = tournaments_split(db, res)
    else:
        columns_, rows, summary = plain_split(db, res, typ, hv)
    if _session(res) != "cash":
        columns_ = stat_sets.tournament_columns(columns_, typ)
    if _multi(res):
        # an unnamed multi-select adds no played time (Hand2Note shows none for one)
        rows = [{**r, "values": _no_time(r["values"])} for r in rows]
        summary = _no_time(summary) if summary is not None else None
    out = {"type": typ, "entry_header": ENTRY_HEADERS[typ], "columns": columns_, "rows": rows,
           "summary": summary, "total_hands": res.report_hands}
    if _session(res) == "cash":
        currency = out["currency"] = report_currency(db, res)
        amounts = {c["id"] for c in columns_ if c["format"] == "money"}
        out["columns"] = [{**c, "currency": currency} if c["id"] in amounts else c for c in columns_]
        if currency is None:
            # A single display unit for the full grid, including its summary. Do not
            # mutate the cached row values shared with action and sizing reports.
            def bb_only(values):
                return {k: None if k in amounts else v for k, v in values.items()}

            out["rows"] = [
                {**r, "values": bb_only(r["values"]),
                 **({"money": {**r["money"], "rake": None, "jackpot": None}} if r.get("money") else {})}
                for r in rows]
            if summary is not None:
                out["summary"] = bb_only(summary)
    if any(c["id"] == "rakeback" for c in columns_):
        out["_money"] = {"pids": list(res.target.ids) if res.target is not None else []}
    if children:
        out["children"], out["deep"] = children, deep
    return out


_TIME_STATS = ("duration", "hands_h", "ev_h", "avg_tables")


def _no_time(values: dict) -> dict:
    return {k: (None if k in _TIME_STATS else v) for k, v in values.items()}


def apply_player_types(db, out: dict, workspace_id: int) -> dict:
    """A Players split response with each row's opponent typed (frontend/src/lib/reports/types.ts
    `SplitRow.player`), from the workspace's classification and the player's notes, applied
    after the caches like the rakeback (a classification pass, a class rule, a class set by hand
    or a note changes no hand):
      `reg`: True (class Reg), False (class Fish) or None (No type): `cohort` as a flag, the
        class the `vs` step and the spot tree's regulars read;
      `cohort`: his class as the Field counts it (docs/specs/FIELD.md §3.2, §14.5: set by hand,
        else the user's Fish / Reg rule, else the reg rule's verdict with at least its min_hands
        hands, else No type; app/player_markers.py `resolve_class`);
      `marker` {id, name, color} / `marker_source`: that class as a marker (Fish 1, Reg 2; None
        for No type) and where it came from;
      `note`: his dated notes' NoteSummary (FIELD.md §14.4).
    One read for the classification and manual markers, one for the note summaries. Other
    splits pass unchanged."""
    rows = out.get("rows") or []
    if not rows or not all("player" in r for r in rows):
        return out
    from app import player_markers as pm
    from app.player_notes import note_summaries
    pm.ensure_ready()
    ids = [int(r["player"]["id"]) for r in rows]
    found = {int(r[0]): (r[1], pm.classification_row(r[2:])) for r in db.execute(
        f"SELECT p.id, p.color_tag, {pm.classification_sql('pc')} FROM players p "
        "LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = ? "
        "WHERE p.id = ANY(?::INTEGER[])", [workspace_id, ids]).fetchall()}
    rules = pm.get_rules(db)
    notes = note_summaries(db, ids)

    def typed(player: dict) -> dict:
        pid = int(player["id"])
        color_tag, cls = found.get(pid, (None, None))
        cohort, source = pm.resolve_class(rules, color_tag, cls)
        reg = True if cohort == "reg" else False if cohort == "fish" else None
        return {**player, "reg": reg,
                "cohort": cohort, "marker": pm.class_marker(cohort),
                "marker_source": source, "note": notes[pid].model_dump(mode="json")}

    return {**out, "rows": [{**r, "player": typed(r["player"])} for r in rows]}


def apply_rakeback(db, out: dict) -> dict:
    """A split response with its Rakeback column filled from Configuration > Rakeback (after
    the caches: a settings change needs no rebuild) and the private input dropped. A row's
    Rakeback = its Rake Paid x the accounts' rakeback percent / 100 when every account of the
    target has the same percent (one player, or an alias whose accounts share it; an account
    without a percent has 0, as in Hand2Note); an alias whose accounts differ gets no value in
    split rows (the rows keep no rake per account; the Stats tab sums it per account). Hand2Note
    shows the column with 0 when nothing is configured; so do we. Players split rows report on
    their own opponent: that player's percent."""
    money = out.get("_money")
    if money is None:
        return out
    from app.config_sections import rakeback_rates
    rows = out["rows"]
    if rows and all("player" in r for r in rows):
        # the Players split: each row reports on its own opponent (rate 0 unless configured);
        # the Summary adds the rows up
        rates = rakeback_rates(db, [r["player"]["id"] for r in rows])
        filled = [{**r, "values": _with_rakeback(r["values"], rates.get(r["player"]["id"], 0.0))}
                  for r in rows]
        summary = out.get("summary")
        if summary is not None:
            parts = [r["values"]["rakeback"] for r in filled]
            summary = {**summary, "rakeback": None if None in parts else sum(parts)}
        return {**{k: v for k, v in out.items() if k != "_money"}, "rows": filled,
                "summary": summary}
    pids = money["pids"]
    rates = rakeback_rates(db, pids)
    distinct = {rates.get(int(p), 0.0) for p in pids}
    rate = next(iter(distinct)) if len(distinct) == 1 else None
    return {**{k: v for k, v in out.items() if k != "_money"},
            "rows": [{**r, "values": _with_rakeback(r["values"], rate)} for r in rows],
            "summary": _with_rakeback(out.get("summary"), rate)}


def _with_rakeback(values: dict | None, rate: float | None) -> dict | None:
    """A row's values with Rakeback = its Rake Paid x `rate` (None: unknown rate)."""
    if values is None:
        return None
    rake = values.get("rake")
    return {**values, "rakeback": rake * rate if rate is not None and rake is not None else None}


__all__ = ["split", "action_table", "Acc", "stat_values", "plain_values", "action_values",
           "session_values", "hand_time", "plain_acc", "plain_groups", "plain_times", "pick",
           "columns", "alt_profits", "group_played", "group_times", "page_category",
           "chain_category", "row_category", "hand_value_opps", "won_from_user",
           "played_total", "per_tournament_values", "tournaments_split", "apply_rakeback",
           "row_variance"]
