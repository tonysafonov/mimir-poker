"""The player's first preflop decision (Reports hand start, `hand_players.h2n_first`).

A Reports page without a spot step has its hit point at the hand start; its Next Actions rows
are the player's first preflop decision (`app.reports.spots.eval_next` with no hit). This
module holds what that needs, so the import can store it once per player (`compute_h2n` writes
`h2n_first` / `h2n_first_put`, CONTRACT.md "Stored facts") and the Reports read it in SQL.

Hand2Note's hand-start rule (the hand-start Next Actions rows Hand2Note 4.1 shows and what it
counts in them), `start_group`: take the first preflop action that is the player's own or a
VPIP action (raw call / bet / raise; posts are not actions).

- It is the player's own: the ``plain`` group. Rows: his action plus its alternatives
  (`START_ALTERNATIVES`); a row counts when its type was possible, as a case
  when he took it.
- It is a villain's, and the next VPIP-or-own action after it is the player's: ``vs_raise`` /
  ``vs_call`` by that villain action's effective type (Fold / Call / Raise vs. Raise, Fold /
  Call / Raise vs. Call: a limp or an SB complete in front, the big blind's option included).
- A second VPIP action before the player's (raise + call, raise + 3-bet, limp + raise, two
  limps): no group. Hand2Note counts the hand in no hand-start row: a row counts only when
  the first VPIP action is directly followed by the player's action.

Bits of `h2n_first` (USMALLINT): 0 = no first preflop action; else ``family`` (bits 0-1:
`FAMILY_CODE`, `start_family`, read by the line prefilter) | effective type << 2 | possible
types mask << 5 (bits 5-9) | hand-start group << 10 (bits 10-11: `GROUP_CODE`, 0 = none).
"""

from __future__ import annotations

from app.h2n.sequence import (
    BET, CALL, CHECK, FOLD, NO_REOPEN, P_BET, P_CALL, P_CHECK, P_RAISE, RAISE, VPIP, Act, HandSeq,
)

# h2n_first family codes (bits 0-1)
FAMILY_CODE = {"vs_raise": 1, "option": 2, "open": 3}
FAMILY_NAME = {v: k for k, v in FAMILY_CODE.items()}
# Hand-start groups (bits 10-11; 0 = the hand counts in no hand-start row)
GROUP_CODE = {"plain": 1, "vs_raise": 2, "vs_call": 3}
GROUP_NAME = {v: k for k, v in GROUP_CODE.items()}
GROUP_SHIFT = 10



# Alternatives of a decision: the other choices of every situation its type belongs to, in
# situation order and then choice order. A situation is the set of choices one spot offers.
# Postflop: facing a bet (fold, call, raise) or nothing to call (check, bet). Preflop a blind
# is always faced, except in the big blind's option (check, raise).
_SITUATIONS_POSTFLOP = ((FOLD, CALL, RAISE), (CHECK, BET))
_SITUATIONS_PREFLOP = ((FOLD, CALL, RAISE), (CHECK, RAISE))


def _alternatives(situations, fallback=None) -> dict[int, tuple[int, ...]]:
    out: dict[int, tuple[int, ...]] = {}
    for typ in (FOLD, CHECK, CALL, BET, RAISE):
        others: list[int] = []
        for choices in situations:
            if typ in choices:
                others += [c for c in choices if c != typ and c not in others]
        if not others and fallback is not None:
            # A type no situation of this stage offers (a preflop bet) answers as elsewhere.
            others = list(fallback[typ])
        out[typ] = tuple(others)
    return out


# effective type -> its alternative types (read by app.popup_flow)
POSTFLOP_ALTERNATIVES: dict[int, tuple[int, ...]] = _alternatives(_SITUATIONS_POSTFLOP)
PREFLOP_ALTERNATIVES: dict[int, tuple[int, ...]] = _alternatives(
    _SITUATIONS_PREFLOP, POSTFLOP_ALTERNATIVES)
# The first preflop decision offers the preflop alternatives.
START_ALTERNATIVES: dict[int, tuple[int, ...]] = dict(PREFLOP_ALTERNATIVES)
_PLAIN_KEY = {FOLD: "fold", CHECK: "check", CALL: "call", BET: "bet", RAISE: "raise"}
_VS_KEYS = {
    "vs_raise": {"fold_vs_raise": FOLD, "call_vs_raise": CALL, "raise_vs_raise": RAISE},
    "vs_call": {"fold_vs_call": FOLD, "call_vs_call": CALL, "raise_vs_call": RAISE},
}
# Every hand-start Next Actions key and the effective type it ends with.
START_KEYS: dict[str, int] = {
    "fold": FOLD, "call": CALL, "raise": RAISE, "check": CHECK,
    **_VS_KEYS["vs_raise"], **_VS_KEYS["vs_call"],
}


def group_keys(group: str, eff: int) -> dict[str, int]:
    """{key: type} of the hand-start rows a first decision of effective type `eff` in `group`
    is generated in."""
    if group == "plain":
        return {_PLAIN_KEY[t]: t for t in (eff, *START_ALTERNATIVES.get(eff, ()))}
    return _VS_KEYS[group]


def start_code(group: str, eff: int, poss: int, key: str) -> int:
    """OPP | CASE code (3 / 1 / 0) of hand-start row `key` for a first decision of `group`,
    effective type `eff` and possible-types mask `poss`."""
    typ = group_keys(group, eff).get(key)
    if typ is None:
        return 0
    if eff == typ:
        return 3
    return 1 if (poss >> typ) & 1 else 0


# Report-only groups. The original *_vs_call keys remain readable for saved
# filters. No change to the stored first decision or action candidate bits.
# Not checked against Hand2Note's output.
LIMP_CHOICES = {
    "paid": {"fold_vs_limp": FOLD, "call_vs_limp": CALL, "raise_vs_limp": RAISE},
    "bb": {"check_vs_bb_limp": CHECK, "raise_vs_bb_limp": RAISE},
    "sb": {"check_vs_sb_complete": CHECK, "raise_vs_sb_complete": RAISE},
}
LIMP_KEYS = {key: group for group, choices in LIMP_CHOICES.items() for key in choices}
LIMP_CAPTIONS = {
    "fold_vs_limp": "Facing Limp · Fold", "call_vs_limp": "Facing Limp · Call",
    "raise_vs_limp": "Facing Limp · Raise",
    "check_vs_bb_limp": "BB vs Limp · Check", "raise_vs_bb_limp": "BB vs Limp · Raise",
    "check_vs_sb_complete": "BB vs SB Complete · Check",
    "raise_vs_sb_complete": "BB vs SB Complete · Raise",
}


def limp_group_sql(col: str = "hp.h2n_first") -> str:
    """One shared denominator per group. Read the stored faced situation for BB."""
    from app.h2n.spot_facts import START_FACED_CODE
    eff = f"(({col} >> 2) & 7)"
    return f"""(CASE
        WHEN (({col} >> {GROUP_SHIFT}) & 3) <> {GROUP_CODE['vs_call']} THEN NULL
        WHEN ({col} & 3) = {FAMILY_CODE['open']} AND {eff} IN ({FOLD},{CALL},{RAISE})
             AND ({col} & {1 << (5 + CALL)}) <> 0 THEN 'paid'
        WHEN ({col} & 3) = {FAMILY_CODE['option']} AND hp.position IN ('BB','BBHU')
             AND {eff} IN ({CHECK},{RAISE}) AND ({col} & {1 << (5 + RAISE)}) <> 0
        THEN CASE (hp.h2n_start & 15)
             WHEN {START_FACED_CODE['open_complete']} THEN 'sb'
             WHEN {START_FACED_CODE['one_limp']} THEN 'bb' END END)"""


def start_code_sql(key: str, col: str = "hp.h2n_first") -> str | None:
    """SQL of `start_code` over a stored `h2n_first` (None: `key` is no hand-start key)."""
    if key in LIMP_KEYS:
        group = LIMP_KEYS[key]
        typ = LIMP_CHOICES[group][key]
        return (f"CASE WHEN {limp_group_sql(col)} = '{group}' THEN "
                f"CASE WHEN (({col} >> 2) & 7) = {typ} THEN 3 ELSE 1 END ELSE 0 END")
    typ = START_KEYS.get(key)
    if typ is None:
        return None
    grp = f"(({col} >> {GROUP_SHIFT}) & 3)"
    eff = f"(({col} >> 2) & 7)"
    ors = []
    for group, code in GROUP_CODE.items():
        effs = [e for e in (FOLD, CHECK, CALL, BET, RAISE) if key in group_keys(group, e)]
        if not effs:
            continue
        if group != "plain":
            ors.append(f"{grp} = {code}")
        else:
            ors.append(f"({grp} = {code} AND {eff} IN ({', '.join(map(str, effs))}))")
    return (f"CASE WHEN NOT ({' OR '.join(ors)}) THEN 0 WHEN {eff} = {typ} THEN 3 "
            f"WHEN (({col} >> {5 + typ}) & 1) = 1 THEN 1 ELSE 0 END")


def possible_mask(a) -> int:
    """Available actions shared by Reports and Next Actions.

    A free check is not a missed fold. Keep an actual recorded fold even
    when the action cost nothing. Not checked against Hand2Note's output.
    """
    m = 1 << FOLD if a.flags & P_CALL or a.raw == FOLD else 0
    if a.flags & P_CHECK:
        m |= 1 << CHECK
    if a.flags & P_CALL:
        m |= 1 << CALL
    if a.flags & P_BET:
        m |= 1 << BET
    if a.flags & P_RAISE:
        m |= 1 << RAISE
    return m


def start_family(seq: HandSeq, p: int) -> tuple[str, int] | None:
    """(family, index of the player's first preflop action): ``vs_raise`` (an effective raise
    in front), ``option`` (nothing to call: the big blind's option) or ``open``."""
    if not seq.has_seq[p][0] or not seq.own[p][0]:
        return None
    i0 = seq.own[p][0][0]
    acts = seq.streets[0]
    if any(acts[j].eff == RAISE for j in range(i0)):
        return "vs_raise", i0
    if acts[i0].flags & P_CHECK:
        return "option", i0
    return "open", i0


def start_group(seq: HandSeq, p: int) -> tuple[str | None, int] | None:
    """(hand-start group or None, index of the player's first preflop action), None
    without a first preflop action (module docstring)."""
    if not seq.has_seq[p][0] or not seq.own[p][0]:
        return None
    i0 = seq.own[p][0][0]
    acts = seq.streets[0]
    first = next(j for j in range(i0 + 1) if j == i0 or acts[j].flags & VPIP)
    if first == i0:
        return "plain", i0
    if any(acts[j].flags & VPIP for j in range(first + 1, i0)):
        return None, i0
    t = acts[first].eff
    return ("vs_raise" if t == RAISE else "vs_call" if t == CALL else None), i0


def committed_bb(seq: HandSeq, p: int, hit: tuple[int, int]) -> float:
    """Chips the player had put in before the hit action, in big blinds (the investment the
    Reports' Action Profit counts against): everything he posted before the
    deal (antes and every blind, dead ones included: `HandSeq.dead` plus the live posts in the
    preflop street bet), then adds his street bets."""
    s, h = hit
    total = seq.dead[p]
    for t in range(s):
        own = seq.own[p][t]
        if own:
            total += seq.streets[t][own[-1]].to
    a = seq.streets[s][h]
    total += a.to - a.inc
    return total / seq.bb if seq.bb else 0.0


def report_aggression(seq: HandSeq, p: int) -> tuple[int, int]:
    """(bets and raises, calls) of player index `p` for the Reports' Ag. (Hand2Note's hand
    aggression): every VPIP action of his, preflop included, where a raise or a bet was possible
    (as Hand2Note counts it, so a
    call of an all-in for less after his own full bet is not counted, `NO_REOPEN`; in the side-by-side
    comparison, hour 8 shows Ag. 4.4); a raise (preflop) or a bet / raise (postflop) counts as aggressive,
    any other such action as a call. Capped at 255 each (stored as UTINYINT)."""
    br = c = 0
    for s in range(4):
        acts = seq.streets[s]
        for i in seq.own[p][s]:
            a = acts[i]
            f = a.flags
            if not f & VPIP or not (f & P_BET or (f & P_RAISE and not f & NO_REOPEN)):
                continue
            if a.eff == RAISE or (s > 0 and a.eff == BET):
                br += 1
            else:
                c += 1
    return min(br, 255), min(c, 255)


# Hand2Note's almost-all-in rule: at most this many big blinds of the
# effective stack are left behind after the action
ALMOST_ALLIN_BB = 1.5


def _almost_allin(remaining: float, bb: float) -> bool:
    # Allow float noise in chip amounts, well below one millionth (the hand text grid).
    return remaining <= ALMOST_ALLIN_BB * (bb or 1.0) + 1e-9


def almost_allin_after(a: Act) -> bool:
    """Effective chips left at this decision, independent of the room's all-in marker.

    Reports counts any action (§10.2). Applying the same threshold to money actions in
    Bet Sizes and Field is our choice, not checked against Hand2Note's output.
    """
    return _almost_allin(a.stack_left - a.inc, a.bb)


def allin_street(seq: HandSeq, p: int) -> int | None:
    """The street (0-3) where player index `p` first was almost effectively all-in, None if
    never: Hand2Note's almost-all-in street, the Reports' All-in Preflop / Flop / Turn /
    River filters.

    Two moments count. At the hand start (after the posts) it is preflop when the effective
    stack left after the posts (`HandSeq.start_left`) is at most 1.5 big blinds: a player
    all-in on his blind post (common in tournaments) or a short big blind in a walk, who never
    acts, is all-in preflop. After that an action counts when the effective chips behind
    before it (`Act.stack_left`: the effective stack among the players left minus his street
    bet) less what it adds (`Act.inc`) is at most 1.5 big blinds; every action type counts,
    folds and checks included, as Hand2Note counts the street on any action. Cap games' "reached
    the cap" rule is left out (we import no cap tables). A sequence decoded from storage has
    no start_left and gets the action rule only."""
    start = seq.start_left
    if start is not None and _almost_allin(start[p], seq.bb):
        return 0
    for s in range(4):
        acts = seq.streets[s]
        for i in seq.own[p][s]:
            if almost_allin_after(acts[i]):
                return s
    return None


def first_decision(seq: HandSeq, p: int) -> tuple[int, float | None]:
    """(h2n_first, h2n_first_put) of player index `p`.

    h2n_first: 0 = no first preflop decision; else family code (bits 0-1) | effective type of
    the action << 2 (bits 2-4) | possible-types mask << 5 (bits 5-9) | hand-start group
    << 10 (bits 10-11, module docstring). h2n_first_put: the chips put in before it, in bb
    (`committed_bb`, the Action Profit base), None without one.
    """
    fam = start_family(seq, p)
    if fam is None:
        return 0, None
    i0 = fam[1]
    a0 = seq.streets[0][i0]
    grp = start_group(seq, p)
    g = GROUP_CODE.get(grp[0], 0) if grp is not None else 0
    return (FAMILY_CODE[fam[0]] | a0.eff << 2 | possible_mask(a0) << 5 | g << GROUP_SHIFT,
            committed_bb(seq, p, (0, i0)))


def decode_first(code: int) -> tuple[str, int, int, str | None] | None:
    """(family, effective type, possible mask, start group or None) of an h2n_first value;
    None for 0."""
    if not code:
        return None
    return (FAMILY_NAME[code & 3], (code >> 2) & 7, (code >> 5) & 31,
            GROUP_NAME.get((code >> GROUP_SHIFT) & 3))
