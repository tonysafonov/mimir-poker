"""Reports spots: the faced-preflop situation, Next / Faced rows of a hand, popup rows, and the
money shown per spot.

The rules live in the `spotkit` helpers; this module is the public face (constants and functions).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

from app.h2n.matcher import CASE, OPP
from app.h2n.sequence import FOLD, HandSeq

from app.reports.spotkit import answers as _answers
from app.reports.spotkit import decisions as _decisions
from app.reports.spotkit import keys as _keys
from app.reports.spotkit import situation as _situation
from app.reports.spotkit.walk import action_at, next_own_action, where

# glue (provenance branch): names the out-of-scope parts below use, and names other modules
# read as spots.<name>
from dataclasses import replace  # noqa: E402
from functools import lru_cache  # noqa: E402
from app.h2n.definitions import COMPILED  # noqa: E402
from app.h2n.first import (  # noqa: E402,F401
    committed_bb, possible_mask, start_family, start_group,
)
from app.h2n.matcher import compile_def, evaluate_code  # noqa: E402,F401
from app.h2n.rows import ROWS  # noqa: E402
from app.h2n.sequence import BET, CALL, CHECK, RAISE  # noqa: E402,F401

BOTH = OPP | CASE

# ── constants ──────────────────────────────────────────────────────────────────────────────────

NEXT_CAPTIONS: dict[str, str] = dict(_keys.NEXT_CAPTIONS)
FACED_CAPTIONS: dict[str, str] = dict(_keys.FACED_CAPTIONS)
FACED_SUPPORTED: frozenset[str] = frozenset(FACED_CAPTIONS)
FACED_NO_ACTION: frozenset[str] = frozenset(
    s.key for s in _situation.SITUATIONS if s.end_type is None)

# situation key -> (caption, type of the action that ends it, bet level faced), in screen order
FACED_START: dict[str, tuple[str, int | None, int]] = {
    key: (caption, _situation.SITUATION_BY_KEY[key].end_type, _situation.SITUATION_BY_KEY[key].level)
    for key, caption in _keys.START_CAPTIONS.items()
}

# Public row rank: the number splits sort rows by inside one key group. It is not a table of its
# own; it is the running position in the display orders of the three groups read one after the
# other (Next, answers, hand start), so inside a group it orders rows exactly as the screen does
# (`spotkit.keys.display_rank` is the same position counted from the group's start).
#
# What is stored: the rank numbers themselves are not written anywhere, but their ORDER is. Other
# modules list the candidate rows of a split in this order (`next_candidates` / `faced_candidates`)
# and store per-hand facts as positions in those lists. Reordering keys inside a caption group of
# `spotkit.keys` therefore changes what facts already stored mean: it needs care (and the stored
# facts rebuilt), not just a screen change. Every value must stay exactly as the catalog golden pins
# it (fold_vs_raise 0 ... open_complete 43; tests/test_spots_tables.py checks the full list).
ACTION_ORDER: list[str] = [k for group in _keys.KEY_GROUPS for k in group]
ACTION_RANK: dict[str, int] = {key: rank for rank, key in enumerate(ACTION_ORDER)}


# ── hand rows ──────────────────────────────────────────────────────────────────────────────────

def _check_seat(seq: HandSeq, p: int) -> None:
    if not 0 <= p < len(seq.names):
        raise IndexError(f"seat index {p} is not in this hand")


def start_faced(seq: HandSeq, p: int) -> tuple[str, int] | None:
    """The situation the player faced at his first preflop decision and the idx of the action that
    made it; None when he had no preflop decision or the action in front fits no situation."""
    return _situation.classify_start(seq, p)


def eval_next(seq: HandSeq, p: int, hit: tuple[int, int] | None, street: int, key: str,
              fam=...) -> tuple[int, tuple[int, int] | None]:
    """Next row `key` on `street` after the action at `hit` (None: the hand start).

    `(0, None)` = not in the row, `(OPP, at)` = in it without doing it, `(BOTH, at)` = did it; `at` is
    the player's decision. `fam` is accepted for interface compatibility and not used.
    """
    _check_seat(seq, p)
    return _decisions.next_row(seq, p, hit, street, key)


def eval_faced(seq: HandSeq, p: int, hit: tuple[int, int] | None, street: int,
               key: str) -> tuple[int, tuple[int, int] | None]:
    """Faced row `key` on `street`: how the others answered the player's action at `hit`, or with
    `hit=None` whether `key` is his hand-start situation. Codes as for `eval_next`."""
    _check_seat(seq, p)
    return _answers.faced_row(seq, p, hit, street, key)


def eval_row(seq: HandSeq, p: int, key: str):
    """Popup row `key` (`C01`...): the compiled definition evaluated by the matcher."""
    from app.h2n.definitions import COMPILED
    from app.h2n.matcher import evaluate_code
    return evaluate_code(COMPILED[key], seq, p)


# ── money ──────────────────────────────────────────────────────────────────────────────────────

# Round out float noise around half units before applying ties-to-even.
# Action Profit retains the single-precision blind divisor. For example,
# 0.37 / float32(0.10) gives 3.6999999448657044.
UNIT_DECIMALS = 6


def _as_float32(x: float) -> float:
    return struct.unpack("f", struct.pack("f", x))[0]


def _round_half_even(units: float) -> int:
    """Nearest whole unit, ties (after 6-decimal rounding) to the even neighbour."""
    return round(round(units, UNIT_DECIMALS))


def report_ap(ev: float, put_bb: float, bb: float, chips: bool = False) -> float:
    """Amount shown for a spot, in big blinds: `ev` plus `put_bb` big blinds, rounded to cents (or
    whole chips), divided by the big blind as stored (float32). `bb <= 0` returns `put_bb`."""
    if bb <= 0:
        return put_bb
    per_unit = 1 if chips else 100
    total = ev + put_bb * bb
    rounded = _round_half_even(total * per_unit) / per_unit
    return rounded / _as_float32(bb)


def next_own_ap(seq: HandSeq, p: int, hit: tuple[int, int], ev: float, bb: float,
                chips: bool = False) -> float:
    """Compute Action Profit through the player's next decision after the hit.

    A fold or a missing decision puts no further chips at risk and returns zero.
    """
    from app.h2n.first import committed_bb
    act = action_at(seq, hit)
    decision = next_own_action(seq, p, act) if act is not None else None
    if decision is None or decision.eff == FOLD:
        return 0.0
    return report_ap(ev, committed_bb(seq, p, where(decision)), bb, chips)


# ── out of this unit (kept from the integrated file) ──

STREETS = ("preflop", "flop", "turn", "river")
STREET_INDEX = {name: i for i, name in enumerate(STREETS)}
STREET_CAPTION = ("Preflop", "Flop", "Turn", "River")

# The villain action each Faced answer row is about.
_ANSWER_TYPE: dict[str, int] = {
    "all_fold": FOLD, "villain_bet": BET, "villain_raise": RAISE, "villain_squeeze": RAISE,
    "one_call": CALL, "two_calls": CALL, "three_calls": CALL, "four_plus_calls": CALL,
    "villains_check": CHECK, "villain_3bet": RAISE, "villain_open_4bet": RAISE,
    "villain_limp_call": CALL, "villain_limp_raise": RAISE, "villain_open_call": CALL,
}
# Type each key measures: the player's action (Next keys), the villains' answer (answer keys),
# the action that ends the situation (hand-start keys; None when nothing is in front).
MEASURED_TYPE: dict[str, int | None] = {
    **{k: _keys.next_key_action(k) for k in NEXT_CAPTIONS},
    **_ANSWER_TYPE,
    **{k: v[1] for k, v in FACED_START.items()},
}
_CALL_COUNTS = frozenset(_answers.COUNT_ROWS)
# Answer keys that only exist as preflop rows of the Faced Next split.
_PREFLOP_ONLY = frozenset({"villain_open_call", "villain_3bet", "villain_open_4bet",
                           "villain_squeeze", "villain_limp_call", "villain_limp_raise"})



def vs_user_hit(seq: HandSeq, hit: tuple[int, int], user: int, actor: int) -> bool:
    """The action at `hit` is vs. the user (player index `user`): Hand2Note's vs-user rule
    (app.h2n.vs_user.is_vs_user). The players in the hand are taken as everyone with an action
    in the sequence (the rule's "action line or known hole cards" without the parsed hand);
    approximation: a player dealt in who never acted counts as not in the hand."""
    from app.h2n.vs_user import is_vs_user
    active = {seq.names[x.actor] for acts in seq.streets for x in acts}
    active.add(seq.names[user])
    return is_vs_user(active, seq, hit, user, actor)


# ── static spot context (names, kinds) ───────────────────────────────────


@dataclass(frozen=True)
class SpotCtx:
    """What is statically known about a page's hit point (for names and the spot kind).

    side: "start" (hand start), "hero" or "villain". typ: effective type of the hit action
    (None = mixed). level: preflop bet level of the hit (2 = open raise, 3 = 3-bet ...;
    for a call, the level called). plevel: postflop raise level on the hit street (1 = bet).
    barrel: hero's continuation-bet count when the hit is one (1 = c-bet); v_barrel the same
    for the villain's bet faced. hero_aggr / villain_aggr: last aggressor before the hit
    street closes.
    """

    side: str = "start"
    typ: int | None = None
    street: int = 0
    name: str | None = None
    level: int | None = None
    plevel: int | None = None
    barrel: int = 0
    v_barrel: int = 0
    hero_aggr: bool = False
    villain_aggr: bool = False
    limp: bool = False
    named: bool = True      # False: `name` is the generic "<action>, <Street>" caption
    # Effective action types at the hit when there are several (`typ` None): the page
    # context (app/reports/stat_sets.py) tells a mixed hit from a single-type one.
    types: frozenset | None = None
    mixed_sides: bool = False
    # The rows after this spot read the generic "<caption>, <Street>" names too: set on the
    # hand start and on every row that got a generic name itself.
    generic_next: bool = False
    # A hand-start Faced Next row's page (Hand2Note): no Faced
    # Next rows there.
    faced_start: bool = False


START = SpotCtx(generic_next=True)


def _h(typ, street=0, **kw) -> SpotCtx:
    return SpotCtx(side="hero", typ=typ, street=street, **kw)


# Named General rows usable as quick filters: (label, context of the hit).
ROW_SPOTS: dict[str, tuple[str, SpotCtx]] = {
    "V01": ("VPIP", _h(None, types=frozenset((CALL, RAISE)))),
    "V02": ("PFR", _h(RAISE, hero_aggr=True)),
    "P01": ("Raise 1st In", _h(RAISE, level=2, hero_aggr=True)),
    "P02": ("Steal", _h(RAISE, level=2, hero_aggr=True)),
    "P03": ("Fold to 3-Bet", _h(FOLD, level=3)),
    "P06": ("Call Open Raise", _h(CALL, level=2, villain_aggr=True)),
    "P07": ("3-Bet", _h(RAISE, level=3, hero_aggr=True)),
    "P13": ("4-Bet", _h(RAISE, level=4, hero_aggr=True)),
    "P16": ("4-Bet Fold", _h(FOLD, level=5)),
    "P19": ("Fold to 4-Bet", _h(FOLD, level=4)),
    "P20": ("Call 4-Bet", _h(CALL, level=4, villain_aggr=True)),
    "P21": ("5-Bet", _h(RAISE, level=5, hero_aggr=True)),
    "P22": ("Limp", _h(CALL, limp=True)),
    "P23": ("Limp Fold", _h(FOLD, level=2)),
    "P24": ("Squeeze", _h(RAISE, level=3, hero_aggr=True)),
    "C01": ("Continuation Bet", _h(BET, 1, plevel=1, barrel=1, hero_aggr=True)),
    "C02": ("2nd Barrel", _h(BET, 2, plevel=1, barrel=2, hero_aggr=True)),
    "C03": ("3rd Barrel", _h(BET, 3, plevel=1, barrel=3, hero_aggr=True)),
    "C04": ("Fold to Continuation Bet", _h(FOLD, 1, plevel=1)),
    "C05": ("Fold to 2nd Barrel", _h(FOLD, 2, plevel=1)),
    "C06": ("Fold to 3rd Barrel", _h(FOLD, 3, plevel=1)),
    "C07": ("Call Continuation Bet", _h(CALL, 1, plevel=1, v_barrel=1, villain_aggr=True)),
    "C08": ("Raise Continuation Bet", _h(RAISE, 1, plevel=2, hero_aggr=True)),
    "C12": ("Donk Bet", _h(BET, 1, plevel=1, hero_aggr=True)),
    "M01": ("Missed Continuation Bet", _h(CHECK, 1)),
    "N01": ("Bet vs. Missed Continuation Bet", _h(BET, 1, plevel=1, hero_aggr=True)),
    # Hand2Note's report quick actions / stats (app.h2n.rows `_R_ROWS`), same hit points as
    # the General rows they replace on the Reports (bet levels set so the rows match
    # Hand2Note's Reports quick actions)
    "RC01": ("Continuation Bet", _h(BET, 1, plevel=1, barrel=1, hero_aggr=True)),
    "RC02": ("2nd Barrel", _h(BET, 2, plevel=1, barrel=2, hero_aggr=True)),
    "RC03": ("3rd Barrel", _h(BET, 3, plevel=1, barrel=3, hero_aggr=True)),
    "RM01": ("Missed Continuation Bet", _h(CHECK, 1)),
    "RC07": ("Call Continuation Bet", _h(CALL, 1, plevel=1, v_barrel=1, villain_aggr=True)),
    "RC08": ("Raise Continuation Bet", _h(RAISE, 1, plevel=2, hero_aggr=True)),
}


def _def_ctx(d, street: int, name: str) -> SpotCtx:
    last = d.parts[-1]
    types = {r[-1].typ for r in last.rows}
    sides = {r[-1].hero for r in last.rows}
    # hero and villain hit actions together: the Next / Faced rows of a hero hit, the mixed
    # page (`mixed_sides`)
    return SpotCtx(side="hero" if sides == {True} else "villain" if sides == {False} else "hero",
                   typ=next(iter(types)) if len(types) == 1 else None,
                   types=frozenset(types), street=street, name=name, named=False,
                   mixed_sides=len(sides) > 1)


def row_ctx(key: str) -> SpotCtx:
    if key in ROW_SPOTS:
        label, ctx = ROW_SPOTS[key]
        return replace(ctx, name=label)
    d = COMPILED[key]
    return _def_ctx(d, STREET_INDEX[ROWS[key].street] if key in ROWS else d.street, key)


@lru_cache(maxsize=512)
def compile_line(dsl: str):
    """Compiled custom action line (cached by notation). ValueError names the bad token."""
    if dsl in ("opportunity:N02", "opportunity:N04"):
        decision = COMPILED[dsl.split(":")[1]]
        line = compile_def("turn: H:F | H:C | H:R")
        line.text = dsl

        def responses(seq, p):
            code, hit = evaluate_code(decision, seq, p)
            return (BOTH if code else 0), hit

        line.builtin = responses
        return line
    try:
        return compile_def(dsl)
    except ValueError as e:
        raise ValueError(f"invalid action line: {e}") from None
    except Exception as e:  # float() of a bad amt= etc.
        raise ValueError(f"invalid action line {dsl!r}: {e}") from None


def line_ctx(dsl: str) -> SpotCtx:
    d = compile_line(dsl)
    return _def_ctx(d, d.street, "Action line")


# Raise names by bet level (our naming rule): every level from 3 up is "<level>-Bet", with no
# cap, so a long raising war stays apart from a plain "Raise" (the generic Villain Raise row).
# 3-Bet, 4-Bet and 5-Bet are names Hand2Note shows (its preflop rows); names past 5-Bet are
# not checked against Hand2Note's output.


def _bet_name(level: int) -> str:
    """A preflop raise named by the level it makes: Open Raise (1-2), then 3-Bet, 4-Bet, ..."""
    return "Open Raise" if level <= 2 else f"{level}-Bet"


def _raise_level_name(level: int) -> str:
    """A bet or raise named by its level: 1 Bet, 2 Raise, then 3-Bet, 4-Bet, ..."""
    return {1: "Bet", 2: "Raise"}.get(level, f"{level}-Bet")


def _barrel_name(n: int, street: int) -> str:
    if n == 1 and street == 1:
        return "Continuation Bet"
    if n == 2:
        return "2nd Barrel" if street == 2 else f"2nd Barrel, {STREET_CAPTION[street]}"
    if n == 3 and street == 3:
        return "3rd Barrel"
    return f"Continuation Bet #{n}, {STREET_CAPTION[street]}"


def _fallback(caption: str, street: int) -> str:
    return f"{caption}, {STREET_CAPTION[street]}"


_VILLAIN = "Villain "


def _anon(name: str) -> str:
    """A spot's name inside another one ("Call 3-Bet", not "Call Villain 3-Bet"): Hand2Note
    drops the "Villain " prefix of the inner spot."""
    return name[len(_VILLAIN):] if name.startswith(_VILLAIN) else name


def _named(ctx: SpotCtx) -> str | None:
    return _anon(ctx.name) if ctx.named and ctx.name else None


# Next Actions keys by the name they get after a named spot.
_VS_RAISE = frozenset({"fold_vs_raise", "call_vs_raise", "raise_vs_raise"})
_VS_BET = frozenset({"fold_vs_bet", "call_vs_bet", "raise_vs_bet"})
_VS_CALL = frozenset({"check_vs_call", "bet_vs_call"})
_LIMP_KEYS = frozenset({"limp_fold", "limp_call", "limp_raise"})
_PLAIN = frozenset({"bet", "check"})
_RESPONSE = frozenset({"fold", "call", "raise"})


def next_spot(ctx: SpotCtx, street: int, key: str) -> SpotCtx:
    """Static context (with its name) of Next Actions row (`street`, `key`) after `ctx`."""
    typ = MEASURED_TYPE[key]
    base = SpotCtx(side="hero", typ=typ, street=street, hero_aggr=typ in (BET, RAISE),
                   villain_aggr=False)
    generic = replace(base, name=_fallback(NEXT_CAPTIONS[key], street), named=False,
                      generic_next=True)
    x = _named(ctx)

    if ctx.generic_next:
        # After the hand start or a generically named row the rows read "Raise, Preflop",
        # "Fold vs. Raise, Preflop", ...
        return replace(generic, level=2 if key == "raise" else None, limp=key == "call",
                       villain_aggr=typ == CALL)

    if ctx.side == "villain":
        # Hand2Note names hero's answer only after a villain continuation bet (fold / call /
        # raise it); every other villain spot has no next spot (generic captions).
        if ctx.typ == BET and ctx.v_barrel and x and key in _RESPONSE:
            if typ == FOLD:
                return replace(base, name=f"Fold to {x}")
            if typ == CALL:
                return replace(base, name=f"Call {x}", villain_aggr=True,
                               v_barrel=ctx.v_barrel, plevel=1)
            return replace(base, name=f"Raise {x}", plevel=2)
        return replace(generic, villain_aggr=typ == CALL, v_barrel=ctx.v_barrel if typ in (
            CALL, CHECK) else 0, plevel=1 if typ == BET else None)

    if key in _LIMP_KEYS:
        return replace(base, name=NEXT_CAPTIONS[key], level=3 if typ == RAISE else 2,
                       villain_aggr=typ == CALL)
    if key in _VS_RAISE:
        if street == 0 and ctx.level is not None:
            faced_level = ctx.level + 1
            faced = ("Squeeze" if ctx.typ == CALL and ctx.level == 2 and not ctx.limp
                     else _bet_name(faced_level))
            name = {FOLD: f"Fold to {faced}", CALL: f"Call {faced}",
                    RAISE: _bet_name(faced_level + 1)}[typ]
            return replace(base, name=name, level=faced_level + (typ == RAISE),
                           villain_aggr=typ == CALL)
        if street > 0 and ctx.typ == BET and ctx.barrel and x:
            name = {FOLD: f"Fold to Raise {x}", CALL: f"Call Raise {x}", RAISE: "3-Bet"}[typ]
            return replace(base, name=name, plevel=2 + (typ == RAISE), villain_aggr=typ == CALL)
        if street > 0 and ctx.plevel:
            faced = f"{ctx.plevel + 1}-Bet"
            name = {FOLD: f"Fold to {faced}", CALL: f"Call {faced}",
                    RAISE: f"{ctx.plevel + 2}-Bet"}[typ]
            return replace(base, name=name, plevel=ctx.plevel + 1 + (typ == RAISE),
                           villain_aggr=typ == CALL)
        return replace(generic, villain_aggr=typ == CALL)

    if key in _VS_BET:
        out = replace(generic, plevel=1 + (typ == RAISE), villain_aggr=typ == CALL)
        if street == ctx.street + 1 and ctx.villain_aggr:
            vb = ctx.v_barrel + 1
            faced = _barrel_name(vb, street)
            name = {FOLD: f"Fold to {faced}", CALL: f"Call {faced}", RAISE: f"Raise {faced}"}[typ]
            return replace(out, name=name, named=True, generic_next=False,
                           v_barrel=vb if typ == CALL else 0)
        return out

    if key in _VS_CALL:
        if ctx.hero_aggr and (ctx.street == 0 or ctx.barrel):
            n = 1 if ctx.street == 0 else ctx.barrel + 1
            barrel = _barrel_name(n, street)
            if typ == BET:
                return replace(base, name=barrel, plevel=1, barrel=n)
            return replace(base, name=f"Missed {barrel}")
        return replace(generic, plevel=1 if typ == BET else None)

    if key in _PLAIN:
        if typ == BET:
            return replace(generic, plevel=1)
        return replace(generic, villain_aggr=ctx.villain_aggr, v_barrel=ctx.v_barrel)

    # fold / call / raise (only after a villain action or at the hand start, handled above)
    return replace(generic, villain_aggr=typ == CALL)


def faced_spot(ctx: SpotCtx, street: int, key: str) -> SpotCtx:
    """Static context (with its name) of Faced Next row (`street`, `key`) after `ctx`.

    Hand2Note names a villain answer only for Villain Raise ("Villain 3-Bet", "Raise
    Continuation Bet"), Villain Bet after hero's call of the villain's aggression ("Villain
    Continuation Bet", "Villain 2nd Barrel") or check ("Villain Bet, Flop"), and Villains
    Check after that call ("Villain Missed Continuation Bet"). Every other row (All Villains
    Fold, the call counts, Villain Squeeze / 3-Bet / Open 4-Bet / Limp-Call / Limp-Raise /
    Open Call) has no named spot: "<caption>, <Street>".

    A hand-start row (`FACED_START`) is the faced preflop situation, named by its caption alone
    (the named action faced preflop in Hand2Note, side-by-side comparison "Open Raise"): a
    villain spot of the action in front, or, for Unopened / Posted Blind (no villain action;
    the default kind here), a hero hit with no single type (the plain recipe; the hit is the
    player's first action, `start_faced`). Not built: Hand2Note names hero's answers on those
    pages (Unopened + raise = "Raise 1st In", Open Raise + call = "Call Open Raise", ...);
    ours read "<action>, Preflop"."""
    if key in FACED_START:
        caption, vtyp, level = FACED_START[key]
        if vtyp is None:
            return SpotCtx(side="hero", typ=None, types=frozenset(), street=0, name=caption,
                           faced_start=True)
        return SpotCtx(side="villain", typ=vtyp, street=0, name=caption, level=level,
                       villain_aggr=vtyp == RAISE, faced_start=True)
    typ = MEASURED_TYPE[key]
    base = SpotCtx(side="villain", typ=typ, street=street)
    # unnamed Villain Raise rows read Hand2Note's caption "Villain Raises" ("Villain Raises,
    # Preflop"); the other unnamed rows keep their row caption
    generic = replace(base, name=_fallback(
        "Villain Raises" if key == "villain_raise" else FACED_CAPTIONS[key], street),
        named=False, generic_next=True)
    x = _named(ctx)
    if ctx.generic_next:
        return replace(generic, villain_aggr=typ in (BET, RAISE),
                       plevel=1 if typ == BET else None)
    if key == "villain_raise":
        if street == 0:
            if ctx.level is None and not ctx.limp:
                return replace(generic, villain_aggr=True)
            lvl = (ctx.level or 1) + 1
            return replace(base, name=_VILLAIN + _raise_level_name(lvl), level=lvl,
                           villain_aggr=True)
        if x and ctx.typ == BET and ctx.barrel:
            return replace(base, name=f"Raise {x}", plevel=2, villain_aggr=True)
        if ctx.plevel and ctx.typ in (BET, RAISE):
            lvl = ctx.plevel + 1
            return replace(base, name=_VILLAIN + _raise_level_name(lvl), plevel=lvl,
                           villain_aggr=True)
        return replace(generic, plevel=(ctx.plevel or 1) + 1, villain_aggr=True)
    if key == "villain_bet":
        if street == ctx.street + 1 and ctx.villain_aggr and ctx.typ == CALL:
            vb = ctx.v_barrel + 1
            return replace(base, name=_VILLAIN + _barrel_name(vb, street), plevel=1,
                           v_barrel=vb, villain_aggr=True)
        return replace(generic, plevel=1, villain_aggr=True)
    if key == "villains_check":
        if street == ctx.street + 1 and ctx.villain_aggr and ctx.typ == CALL:
            vb = ctx.v_barrel + 1
            return replace(base, name=f"{_VILLAIN}Missed {_barrel_name(vb, street)}")
        return replace(generic, villain_aggr=ctx.villain_aggr, v_barrel=ctx.v_barrel)
    if key in _CALL_COUNTS:
        return replace(generic, hero_aggr=ctx.hero_aggr, barrel=ctx.barrel, level=ctx.level)
    if key in _PREFLOP_ONLY:
        return replace(generic, villain_aggr=typ == RAISE)
    return generic      # all villains fold


# ── the rows a split lists after a context ───────────────────────────────────────────────
#
# Lists by street relative to the context's hit. The stored per-hand facts (`nf`, `fpot` in
# app/hand_facts.py) refer to the rows by their place in next_candidates + faced_candidates of
# the player's contexts, so those lists stay fixed per side and street; inside a list the rows
# follow `ACTION_RANK` (= the split's row order inside a key group).
#
# After the player's action: on the same street he can face a raise (preflop also the limp
# rows, postflop a bet after his check); on the next street he faces a bet or checks / bets
# (also against the call of his bet or raise). The villains answer on the same street with
# every answer key (the preflop-only ones preflop), on the next street with checks, a bet or
# everyone folding.
_HERO_NEXT_SAME = ("fold_vs_raise", "call_vs_raise", "raise_vs_raise")
_HERO_NEXT_SAME_EXTRA = {True: ("limp_fold", "limp_call", "limp_raise"),          # preflop
                         False: ("fold_vs_bet", "call_vs_bet", "raise_vs_bet")}
_HERO_NEXT_LATER = ("fold_vs_bet", "call_vs_bet", "raise_vs_bet", "check_vs_call",
                    "bet_vs_call", "check", "bet")
_HERO_FACED_LATER = ("all_fold", "villain_bet", "villains_check")
# After a villain action: the player's own action on that street, then the next street.
_VILLAIN_NEXT_SAME = ("check", "bet", "fold", "call", "raise")
_VILLAIN_NEXT_LATER = ("fold_vs_bet", "call_vs_bet", "raise_vs_bet", "check", "bet")
# The hand start: the rows of the first decision's groups (app.h2n.first).
_START_DECISIONS = ("fold", "call", "raise", "check", "fold_vs_raise", "call_vs_raise",
                    "raise_vs_raise", *_keys.LIMP_CAPTIONS)


def _by_code(keys) -> list[str]:
    return sorted(keys, key=ACTION_RANK.__getitem__)


def _rows(street: int, same, later) -> list[tuple[int, str]]:
    """(street, key) rows on the context's street, then on the next one."""
    out = [(street, k) for k in _by_code(same)]
    if street < 3:
        out += [(street + 1, k) for k in _by_code(later)]
    return out


def next_candidates(ctx: SpotCtx) -> list[tuple[int, str]]:
    """(street, key) pairs worth evaluating as Next Actions rows after `ctx`. Not built: after
    a postflop street filter the rows of the player's first decision on that street; our
    street (hv) steps never move the hit, so their rows stay those of the hit before them."""
    if ctx.side == "start":
        return [(0, k) for k in _by_code(_START_DECISIONS)]
    if ctx.side == "hero":
        return _rows(ctx.street, _HERO_NEXT_SAME + _HERO_NEXT_SAME_EXTRA[ctx.street == 0],
                     _HERO_NEXT_LATER)
    return _rows(ctx.street, _VILLAIN_NEXT_SAME, _VILLAIN_NEXT_LATER)


def faced_candidates(ctx: SpotCtx) -> list[tuple[int, str]]:
    """(street, key) pairs worth evaluating as Faced Next rows after `ctx`: after the player's
    action, or at the hand start the preflop situations (`FACED_START`, in its order); none
    after a villain action or on a page opened from a hand-start situation (`faced_start`).
    Not built: rows two streets after the hit (villains betting on in a side pot after the
    player is all in)."""
    if ctx.side == "start":
        return [(0, k) for k in FACED_START]
    if ctx.side != "hero" or ctx.faced_start:
        return []
    s = ctx.street
    same = [k for k in FACED_CAPTIONS
            if k not in FACED_START and (s == 0 or k not in _PREFLOP_ONLY)]
    return _rows(s, same, _HERO_FACED_LATER)
