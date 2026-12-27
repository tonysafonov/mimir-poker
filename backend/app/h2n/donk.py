"""Mimir Poker's Donk Bet rules, not checked against Hand2Note's output.

Each street looks back exactly one street. A turn or river lead can follow
a change of aggressor, including in a pot that was limped preflop.
"""

from app.h2n.sequence import BET, CALL, CHECK, P_BET, RAISE, HandSeq

_STREET = {"C12": 1, "C13": 2, "C14": 3}


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Count the caller's first check (1) or bet (3) before the aggressor acts."""
    street = _STREET[key]
    mine = seq.own[p][street]
    if not mine or not seq.has_seq[p][street]:
        return 0, None
    decision = seq.streets[street][mine[0]]
    if not decision.flags & P_BET or decision.eff not in (CHECK, BET):
        return 0, None

    prev = street - 1
    actions = seq.streets[prev]
    prior = seq.own[p][prev]
    if not prior or actions[prior[-1]].eff != CALL:
        return 0, None
    # A posted blind doesn't supply a preflop aggressor. After the flop,
    # a raise takes precedence over the initial bet.
    wagers = seq.by_type[prev][RAISE]
    if prev and not wagers:
        wagers = seq.by_type[prev][BET]
    if not wagers or prior[-1] <= wagers[-1]:
        return 0, None
    aggressor = actions[wagers[-1]].actor
    turns = seq.own[aggressor][street]
    if not seq.has_seq[aggressor][street] or (turns and turns[0] <= decision.idx):
        return 0, None
    return (3 if decision.eff == BET else 1), (street, decision.idx)
