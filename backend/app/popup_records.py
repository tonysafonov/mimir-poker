"""Stat popup per-hand records, street states, pots and bet-size buckets.

For one hand, one player and one popup row the stat popup aggregates a *record*: the case
flag, the board textures and hand values, the player's next decision and very next action, and
the bet-size buckets the decision is a case or an opportunity of. Records are stored as one
integer (`_pack`, a storage contract). The street states (`_street_states`) and pot helpers are
shared with the Field, Reports and bet-fact modules.

Pure (no database, files or clock) and light to import: the import's worker processes load it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import cached_property
from typing import Any, Iterable

from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE, Act, HandSeq
# contract names defined with the hand walk, re-exported here
from app.popup_flow import _Flat, _count_mask, _hero_next, _possible  # noqa: F401
from app.popup_sizing import SizeRange, describe, verdict
from app.popup_street import ActionState, walk_street

# ── constants ────────────────────────────────────────────────

_EPS: float = 1e-6                    # stack and re-raise tolerance
_TYPE_KEYS: tuple[str, ...] = ("fold", "check", "call", "bet", "raise")   # API key per type
_NONE: int = 0                        # storage form of "no record"

_STREET_NAMES = ("preflop", "flop", "turn", "river")
_CARDS_BY_STREET = {1: 3, 2: 4, 3: 5}


# ── bet-size buckets ─────────────────────────────────────────

@dataclass(frozen=True)
class _Bucket:
    """One bet-size bucket: a range of sizes of one action type on one stage."""

    id: str
    label: str
    typ: int
    preflop: bool
    lo: float
    hi: float
    units: str          # "pot" | "prev" | "bb"
    not_allin: bool
    min_spr: float = 0.0  # only for previously saved filters
    include_lo: bool = True
    include_hi: bool = True
    legacy: bool = False

    @cached_property
    def exact_range(self) -> SizeRange:
        return SizeRange.exact(self)

    @cached_property
    def stored_range(self) -> SizeRange:
        # Float arithmetic can miss an edge by ~1e-15. Keep genuine differences
        # such as 0.500001 separate. REAL rounds 35% and 70% toward their owner.
        return self.exact_range.stored(1e-12)


# Mimir Poker's price ladder (docs/specs/BET-SIZING.md). The same price in
# bets, calls and folds has the same endpoints. Not checked against Hand2Note's output.
_POT_BANDS = (
    ("le_35", "≤35%", 0, .35),
    ("35_50", ">35–50%", .35, .5),
    ("50_70", ">50–70%", .5, .7),
    ("70_100", ">70–100%", .7, 1),
    ("100_150", ">100–150%", 1, 1.5),
    ("gt_150", ">150%", 1.5, math.inf),
)


def _prices(typ: int, key: str, prefix: str) -> tuple[_Bucket, ...]:
    return tuple(_Bucket(key + suffix, prefix + caption + " pot", typ, False, lo, hi,
                         "pot", False, include_lo=False)
                 for suffix, caption, lo, hi in _POT_BANDS)


def _raises(pre: bool) -> tuple[_Bucket, ...]:
    # Separate the common 3.5x preflop size, also used by Field.
    prefix = "pre_reraise_" if pre else "raise_"
    middle = (("3_35", ">3–3.5", 3, 3.5), ("35_4", ">3.5–4", 3.5, 4)) if pre else (
        ("3_4", ">3–4", 3, 4),)
    bands = (("1_2", "1–2", 1, 2), ("2_3", ">2–3", 2, 3), *middle,
             ("gt_4", ">4", 4, math.inf))
    return tuple(_Bucket(prefix + key + "x", f"Raise {caption}x", RAISE, pre, lo, hi,
                         "prev", True, include_lo=lo == 1)
                 for key, caption, lo, hi in bands)


_OPEN = (
    _Bucket("pre_open_2bb", "Raise 2bb", RAISE, True, 2, 2, "bb", True),
    _Bucket("pre_open_2_25bb", "Raise >2–2.5bb", RAISE, True, 2, 2.5, "bb", True, include_lo=False),
    _Bucket("pre_open_25_3bb", "Raise >2.5–3bb", RAISE, True, 2.5, 3, "bb", True, include_lo=False),
    _Bucket("pre_open_gt_3bb", "Raise >3bb", RAISE, True, 3, math.inf, "bb", True, include_lo=False),
)
_BETS = _prices(BET, "bet_", "")
_CALLS = _prices(CALL, "call_vs_", "Call vs. ")
_FOLDS = _prices(FOLD, "fold_vs_", "Fold vs. ")
_POST_RAISES = _raises(False)
_RERAISES = _raises(True)

# Version 40 mask positions. Field also stores the bet (0–5) and open (15–18)
# codes. Keep the wire/display order independent of these integers.
_BUCKETS = (*reversed(_BETS), *_POST_RAISES, *_RERAISES, *_OPEN, *_CALLS, *_FOLDS)
_BIT_ORDER = tuple(b.id for b in _BUCKETS)
_BIT_OF = {bid: i for i, bid in enumerate(_BIT_ORDER)}
if len(_BIT_ORDER) != len(_BIT_OF) or len(_BIT_ORDER) > 32:
    raise ValueError("Bet Sizing needs unique ids that fit a UINTEGER")
_BUCKET_BY_ID = {b.id: b for b in _BUCKETS}
PRE_BUCKETS = tuple(b for b in _BUCKETS if b.preflop)
POST_BUCKETS = tuple(b for b in _BUCKETS if not b.preflop)


def sizing_order(b: _Bucket) -> tuple:
    """Small to large, with the two responses to each price side by side."""
    if b.preflop:
        return (0, b.units != "bb", b.lo, b.hi, b.id)
    group = 0 if b.typ == BET else 1 if b.typ == RAISE else 2
    return (1, group, b.lo, b.hi, b.typ == FOLD, b.id)


_DISPLAY_ORDER = tuple(sorted(_BUCKETS, key=sizing_order))


def buckets_for(pre: bool, types: Iterable[int]) -> tuple[_Bucket, ...]:
    """Buckets of one stage whose type is in `types`, in listing order."""
    wanted = set(types)
    return tuple(b for b in _DISPLAY_ORDER if b.preflop == pre and b.typ in wanted)


def _saved_filters() -> dict[str, _Bucket]:
    """Read v39 Reports chains without rounding their ranges to a new preset.

    These ids never enter menus or stored masks. Older bets and raises had a
    stack constraint and measured multiples against the last payment.
    """
    old = {}

    def add(key, typ, lo, hi, ends, unit="pot", pre=False):
        old[key] = _Bucket(key, key, typ, pre, lo, hi, unit, typ == RAISE,
                           1.25 if typ in (BET, RAISE) else 0, ends[0] == "[", ends[1] == "]",
                           legacy=True)

    add("bet_le_25", BET, 0, .25, "[]")
    add("bet_25_40", BET, .25, .4, "()")
    add("bet_40_60", BET, .4, .6, "[)")
    add("bet_60_80", BET, .6, .8, "[)")
    add("bet_80_100", BET, .8, 1, "[]")
    add("bet_overbet", BET, 1, math.inf, "()")
    for prefix, typ in (("call_vs_", CALL), ("fold_vs_", FOLD)):
        add(prefix + "le_60", typ, 0, .6, "[)")
        add(prefix + "60_75", typ, .6, .75, "[)")
        add(prefix + "75_100", typ, .75, 1, "[]")
        add(prefix + "overbet", typ, 1, math.inf, "()")
    add("raise_min", RAISE, 1, 2, "[]", "prev")
    add("pre_raise_lt_22bb", RAISE, 2, 2.2, "[)", "bb", True)
    add("pre_raise_22_27bb", RAISE, 2.2, 2.7, "[]", "bb", True)
    add("pre_raise_27_3bb", RAISE, 2.7, 3, "(]", "bb", True)
    add("pre_raise_gt_3bb", RAISE, 3, math.inf, "()", "bb", True)
    add("pre_raise_2_25x", RAISE, 2, 2.5, "[]", "prev", True)
    add("pre_raise_25_3x", RAISE, 2.5, 3, "(]", "prev", True)
    return old


FILTER_BUCKETS = {**_saved_filters(), **_BUCKET_BY_ID}


# ── numeric helpers for other modules ────────────────────
# The classification itself (`_size_hits`) is exact (app.popup_sizing). These float forms are
# what other modules store and compare in SQL: unrounded ratios, compared using `stored_range`.

def _rd(x: float) -> float:
    """A size ratio as stored by other modules: the float itself, unrounded."""
    return float(x)


# ── street states and pots ─────────────────────────────────────

def _street_states(seq: HandSeq, street: int, upto: int | None = None) -> list[ActionState]:
    """One state per action of the street (only through index `upto` when given), floats in
    big blinds."""
    bb = seq.bb
    acts = seq.streets[street]
    if upto is not None:
        acts = acts[:upto + 1]
    return walk_street(acts, street == 0, lambda money: money / bb, 1.0, 0.0, 1e-9)


def _chips_in(a: Act, st: ActionState, bb: float) -> float:
    """Chips an action adds to the pot, capped at the actor's effective stack (0 for a fold
    or check)."""
    if a.eff in (FOLD, CHECK):
        return 0.0
    return max(0.0, min(a.to / bb, st.eff_stack) - st.own_bet)


def pot_parts_bb(seq: HandSeq, hit: tuple[int, int]) -> tuple[float, float]:
    """(effective pot before the hit action, chips the action puts in)."""
    s, i = hit
    st = _street_states(seq, s, i)[i]
    added = _chips_in(seq.streets[s][i], st, seq.bb) if seq.bb else 0.0
    return st.eff_pot, added


def pot_at_bb(seq: HandSeq, hit: tuple[int, int]) -> float:
    """The pot after the hit action."""
    before, added = pot_parts_bb(seq, hit)
    return before + added


def _counted_span(seq: HandSeq, p: int) -> tuple[int, int]:
    """(street, index of the last counted action) of the pot `final_pot_bb` reports.

    The pot as it stood when the player's part in the hand ended. That
    is the street of his last action, counted to its end, or only up to that action when it
    is a fold. A player with no action at all: the first street with actions, to its end.
    No recorded hand has chips going in after a postflop fold, so that case is not checked
    against Hand2Note's output.
    """
    for s in range(3, -1, -1):
        own = seq.own[p][s]
        if own:
            last = own[-1]
            if seq.streets[s][last].eff == FOLD:
                return s, last
            return s, len(seq.streets[s]) - 1
    first = next(s for s in range(4) if seq.streets[s])
    return first, len(seq.streets[first]) - 1


def final_pot_bb(seq: HandSeq, p: int) -> float | None:
    """The pot of the player's hand as he saw it, or None without actions / big blind."""
    bb = seq.bb
    if not bb or not any(seq.streets):
        return None
    street, stop = _counted_span(seq, p)
    acts = seq.streets[street]
    states = _street_states(seq, street, stop)
    total = acts[0].pot / bb
    for i in range(stop + 1):
        total += _chips_in(acts[i], states[i], bb)
    return total


def _amount_bb(a: Act) -> float:
    """The action's effective amount in big blinds: the size the matcher
    reads for a bet or raise; for anything else the chips it puts in, capped at what the
    player has behind."""
    if a.eff in (BET, RAISE):
        return a.amt_bb
    return min(a.inc_bb, a.stack_left_bb)


def _amount_units(a: Act, st: ActionState, units: str, prev_amt: float | None) -> float | None:
    """The action's size in `units` as a stored float, None when the unit has no base."""
    amt = _amount_bb(a)
    if units == "bb":
        return _rd(amt)
    if units == "prev":
        return _rd(amt / prev_amt) if prev_amt else None
    if units == "pot":
        if st.eff_pot <= 0:
            return None
        if a.eff == RAISE:
            tc = min(a.to_call_bb, st.eff_stack)
            return _rd((amt - tc) / (st.eff_pot + tc))
        return _rd(amt / st.eff_pot)
    return None


# ── bet-size classification ──────────────────────────────

def _size_hits(seq: HandSeq, hit: tuple[int, int], buckets: tuple[_Bucket, ...]
               ) -> tuple[tuple[str, bool], ...]:
    """(bucket id, is case) for every bucket the decision at `hit` is a case or an
    opportunity of, in the order of `buckets`."""
    if not buckets:
        return ()
    view = describe(seq, hit, legacy=buckets[0].legacy)
    out = []
    for b in buckets:
        v = verdict(b, view)
        if v is not None:
            out.append((b.id, v))
    return tuple(out)


def hit_sizes(seq: HandSeq, hit: tuple[int, int], preflop: bool,
              memo: dict | None = None) -> tuple[tuple[str, bool], ...]:
    """The catalogue buckets of one stage for the decision at `hit`."""
    if memo is None:
        return _size_hits(seq, hit, PRE_BUCKETS if preflop else POST_BUCKETS)
    key = ("sizes", hit, preflop)
    if key not in memo:
        memo[key] = _size_hits(seq, hit, PRE_BUCKETS if preflop else POST_BUCKETS)
    return memo[key]


def size_masks(sizes: Iterable[tuple[str, bool]]) -> tuple[int, int]:
    """(case mask, opportunity mask), bit i = `_BUCKETS[i]`; KeyError for an unknown id."""
    masks = [0, 0]                  # [opportunities, cases]
    for bid, is_case in sizes:
        masks[bool(is_case)] |= 1 << _BIT_OF[bid]
    return masks[1], masks[0]


# ── records ────────────────────────────────────────────────────

@dataclass(frozen=True, slots=True)
class _Rec:
    """What one hand adds to one popup row for one player."""

    case: bool
    textures: tuple[tuple[int, ...], ...]
    cats: tuple[int | None, ...]
    nxt: tuple[int, int] | None
    direct: tuple[int, int] | None
    sizes: tuple[tuple[str, bool], ...]


def _hand_view(seq: HandSeq, memo: dict | None) -> _Flat:
    if memo is None:
        return _Flat(seq)
    if "flat" not in memo:
        memo["flat"] = _Flat(seq)
    return memo["flat"]


def _board_facts(parsed: Any, username: str, street: int, case: bool,
                 stored: tuple[list[str], int | None] | None
                 ) -> tuple[tuple[tuple[int, ...], ...], tuple[int | None, ...]]:
    """(textures, hand values) of a postflop stat street, one entry per board."""
    from app import hand_value as hv

    name = _STREET_NAMES[street]
    n = _CARDS_BY_STREET[street]
    boards = [list(stored[0])] if stored is not None else hv.player_boards(parsed)
    textures = tuple(tuple(hv.board_categories(board[:n], name)) if len(board) >= n else ()
                     for board in boards)
    if not case:
        return textures, ()
    if stored is not None:
        # a stored board that stops before the stat street has no hand value there
        return textures, (stored[1] if len(boards[0]) >= n else None,)
    key = f"hv_{name}"
    return textures, tuple(b[key] for b in hv.classify_boards_for_player(parsed, username))


def record_at(parsed: Any, seq: HandSeq, p: int, username: str, case: bool,
              hit: tuple[int, int], street: int,
              stored: tuple[list[str], int | None] | None = None,
              memo: dict | None = None) -> _Rec:
    """The record of a row whose matcher gave `case` at `hit` (stat street `street`)."""
    textures, cats = ((), ()) if street == 0 else _board_facts(parsed, username, street,
                                                                 case, stored)
    nxt = direct = None
    if case:
        f = _hand_view(seq, memo)
        g = f.gidx[hit]
        nxt = _hero_next(f, g, p)
        direct = f.direct_decision(g, p)
    return _Rec(case, textures, cats, nxt, direct, hit_sizes(seq, hit, street == 0, memo))


def compute_record_ap(parsed: Any, seq: HandSeq, username: str, row: str, street: int,
                      stored: tuple[list[str], int | None] | None = None
                      ) -> tuple[_Rec | None, float | None]:
    """(record, Action Profit base) of one row for one player; (None, None) without an
    opportunity."""
    from app.h2n.first import committed_bb
    from app.h2n.replay import match_row

    res = match_row(seq, row, username)
    if res is None or not res.opp or res.hit is None:
        return None, None
    p = seq.index[username]
    rec = record_at(parsed, seq, p, username, res.case, res.hit, street, stored)
    a = seq.streets[res.hit[0]][res.hit[1]]
    own_live_case = res.case and a.actor == p and a.eff != FOLD
    return rec, committed_bb(seq, p, res.hit) if own_live_case else None


def _compute_record(parsed: Any, seq: HandSeq, username: str, row: str, street: int,
                    stored: tuple[list[str], int | None] | None = None) -> _Rec | None:
    """The record alone (see `compute_record_ap`)."""
    return compute_record_ap(parsed, seq, username, row, street, stored)[0]


# ── storage form ───────────────────────────────────────────────
# Layout from the lowest bit: (name, width); the variable lists follow at bit 90.

_LAYOUT: tuple[tuple[str, int], ...] = (
    ("one", 1), ("case", 1), ("nxt", 8), ("direct", 8),
    ("case_buckets", 32), ("opp_buckets", 32), ("n_textures", 4), ("n_cats", 4),
)
_AT: dict[str, tuple[int, int]] = {}
_pos = 0
for _name, _width in _LAYOUT:
    _AT[_name] = (_pos, _width)
    _pos += _width
_LISTS_AT = _pos                 # 90
_TEX_W, _CAT_W = 4, 5
_MAX_ENTRIES = 15
del _pos, _name, _width


def _code_next(n: tuple[int, int] | None) -> int:
    """A (type, mask) decision as 1..160; 0 for None."""
    if n is None:
        return 0
    typ, mask = n
    return 1 + (typ << 5 | mask)


def _decode_next(c: int) -> tuple[int, int] | None:
    """Inverse of `_code_next`."""
    if c == 0:
        return None
    return (c - 1) >> 5, (c - 1) & 31


def _get(v: int, name: str) -> int:
    at, width = _AT[name]
    return v >> at & ((1 << width) - 1)


def _pack(rec: _Rec | None) -> int:
    """The record as one non-zero int (0 for None); bit layout `_LAYOUT`."""
    if rec is None:
        return _NONE
    if len(rec.textures) > _MAX_ENTRIES or len(rec.cats) > _MAX_ENTRIES:
        raise ValueError("a record holds at most 15 boards")
    cases, opps = size_masks(rec.sizes)
    fields = {"one": 1, "case": int(rec.case), "nxt": _code_next(rec.nxt),
              "direct": _code_next(rec.direct), "case_buckets": cases, "opp_buckets": opps,
              "n_textures": len(rec.textures), "n_cats": len(rec.cats)}
    v = 0
    for name, value in fields.items():
        v |= value << _AT[name][0]
    at = _LISTS_AT
    for tex in rec.textures:
        v |= sum(1 << k for k in set(tex)) << at
        at += _TEX_W
    for c in rec.cats:
        v |= (0 if c is None else c + 2) << at
        at += _CAT_W
    return v


def _unpack(v: int) -> _Rec | None:
    """Inverse of `_pack`; sizes in bit order, a bucket with both bits reads as a case."""
    if v == _NONE:
        return None
    cases, opps = _get(v, "case_buckets"), _get(v, "opp_buckets")
    sizes = tuple((bid, bool(cases >> i & 1)) for i, bid in enumerate(_BIT_ORDER)
                  if (cases | opps) >> i & 1)
    at = _LISTS_AT
    textures = []
    for _ in range(_get(v, "n_textures")):
        bits = v >> at & 0xF
        textures.append(tuple(k for k in range(_TEX_W) if bits >> k & 1))
        at += _TEX_W
    cats = []
    for _ in range(_get(v, "n_cats")):
        c = v >> at & 0x1F
        cats.append(None if c == 0 else c - 2)
        at += _CAT_W
    return _Rec(bool(_get(v, "case")), tuple(textures), tuple(cats),
                _decode_next(_get(v, "nxt")), _decode_next(_get(v, "direct")), sizes)


def _pack_case(v: int) -> bool:
    """The case flag of a packed record."""
    return bool(_get(v, "case"))
