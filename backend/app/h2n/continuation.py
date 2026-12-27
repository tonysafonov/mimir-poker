"""Mimir Poker's continuation bets and replies, not checked against Hand2Note's output.

General's C01–03 and M01–05 describe a single-raised pot. Reports' RC01 also
includes reraised pots and is evaluated separately. C04–06 cover all raised
pots. The flop reply breakdowns distinguish one raise from a 3-bet.
"""

from app.h2n.sequence import (
    BET, CALL, CHECK, FOLD, IPL, OOPL, P_BET, P_CALL, RAISE,
    Act, HandSeq,
)

__all__ = ["preflop_aggressor", "called_raise", "checked_through", "evaluate"]

_BARRELS = {"C01": 1, "C02": 2, "C03": 3}
# Street, measured action, required number of preflop raises (None = any raised pot).
_REPLIES = {
    "C04": (1, FOLD, None), "C05": (2, FOLD, None), "C06": (3, FOLD, None),
    "C15": (1, FOLD, 1), "C07": (1, CALL, 1), "C08": (1, RAISE, 1),
    "C09": (1, FOLD, 2), "C10": (1, CALL, 2), "C11": (1, RAISE, 2),
}
_MISSED = {"M01": 0, "M02": IPL, "M03": OOPL, "M04": IPL, "M05": OOPL}


def preflop_aggressor(seq: HandSeq) -> int | None:
    """Seat index of the last effective preflop raiser, even if all-in."""
    raises = seq.by_type[0][RAISE]
    return seq.streets[0][raises[-1]].actor if raises else None


def called_raise(seq: HandSeq, p: int) -> bool:
    """The player's last preflop action called the final raise, at any price."""
    raises = seq.by_type[0][RAISE]
    mine = seq.own[p][0]
    return bool(raises and mine and mine[-1] > raises[-1]
                and seq.streets[0][mine[-1]].eff == CALL)


def checked_through(seq: HandSeq, street: int = 1) -> bool:
    """Require a completed street with no wager. A third player may have folded."""
    acts = seq.streets[street]
    return bool(acts and all(a.eff in (CHECK, FOLD) for a in acts)
                and all(not live[street] or seq.own[p][street]
                        for p, live in enumerate(seq.has_seq)))


def _opening_decision(seq: HandSeq, street: int, p: int) -> Act | None:
    mine = seq.own[p][street]
    if not mine or not seq.has_seq[p][street]:
        return None
    act = seq.streets[street][mine[0]]
    return act if act.flags & P_BET and act.eff in (CHECK, BET) else None


def _reply(seq: HandSeq, street: int, p: int, bettor: int | None = None) -> Act | None:
    """Answer the opening bet. Other callers may come first, a raise ends the spot."""
    bets = seq.by_type[street][BET]
    if not bets or not seq.has_seq[p][street]:
        return None
    acts = seq.streets[street]
    bet = acts[bets[0]]
    if bettor is not None and bet.actor != bettor:
        return None
    if _opening_decision(seq, street, bet.actor) is not bet:
        return None
    for act in acts[bet.idx + 1:]:
        if act.actor == p:
            return act if act.flags & P_CALL and act.eff in (FOLD, CALL, RAISE) else None
        if act.eff in (BET, RAISE):
            break
    return None


def _barrels(seq: HandSeq, street: int, aggressor: int, caller: int | None = None) -> bool:
    """Each prior street must have a bet by the same player, a call and no raise."""
    for s in range(1, street):
        if seq.by_type[s][RAISE] or not seq.by_type[s][CALL]:
            return False
        decision = _opening_decision(seq, s, aggressor)
        if decision is None or decision.eff != BET:
            return False
        if caller is not None:
            answer = _reply(seq, s, caller, aggressor)
            if answer is None or answer.eff != CALL:
                return False
    return True


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Return 0 (no opportunity), 1 (declined) or 3 (taken), with the decision index."""
    aggressor = preflop_aggressor(seq)
    if aggressor is None or not seq.has_seq[aggressor][1]:
        return 0, None
    raises = len(seq.by_type[0][RAISE])
    if key in _REPLIES:
        street, target, required = _REPLIES[key]
        if required is not None and raises != required:
            return 0, None
        if not called_raise(seq, p) or not _barrels(seq, street, aggressor, p):
            return 0, None
        act = _reply(seq, street, p, aggressor)
    elif p != aggressor or raises != 1:
        return 0, None
    elif key in _BARRELS:
        street = _BARRELS[key]
        if not _barrels(seq, street, p):
            return 0, None
        act = _opening_decision(seq, street, p)
        target = BET
    else:
        position = _MISSED[key]
        act = _opening_decision(seq, 1, p)
        if act is None or (position and not act.flags & position):
            return 0, None
        target = CHECK
        if key in ("M04", "M05"):
            if act.eff != CHECK or (key == "M04" and not checked_through(seq)):
                return 0, None
            act = _reply(seq, 2 if key == "M04" else 1, p)
            target = FOLD

    if act is None:
        return 0, None
    # Fold, call and raise partition the same replies, including decisions
    # against a shove. The effective action accounts for side pots.
    return (3 if act.eff == target else 1), (act.street, act.idx)
