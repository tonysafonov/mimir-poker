"""The "without all-ins" second number of a preflop stat: pure, one hand at a time.

A preflop stat counts shoves with everything else: a 3-Bet that was all-in, a Fold to 3-Bet
against a 3-bet that was. This is a second, named number next to the stat. It never replaces a
cell, and the stat itself does not change. The rule looks only at the stat's decision:

- the raise he answers there was all-in: the hand leaves the stat, opportunity and case. He knew
  that when he decided, so the cut does not read his answer.
- his own measured raise was all-in: the hand stops being a case and stays an opportunity. Taking
  it out of the opportunities too would cut on what he chose, and the sample would shrink only
  on the side of the stat.

So it is not the `noallin` Reports step, which drops a hand by how it went (a player who got his
chips in on any street): under that cut a Fold to 3-Bet leaves only non-folds out and reads
higher. All-in is the sequence's flag: the action puts the effective stack in.

Not checked against Hand2Note: chosen. A size cap on the raise is not the same thing: it keeps
small all-ins and drops big raises that were not all-in.
"""

from __future__ import annotations

from app.h2n.replay import match_row
from app.h2n.rows import ROWS
from app.h2n.sequence import ALLIN, BET, RAISE, HandSeq

NAME = "Without all-ins"

# Not checked against Hand2Note: chosen. The preflop action rows, every one of which has a raise
# at its decision (faced or his own). Left out: the summary rows (VPIP, PFR: no one decision),
# Limp (P22: no raise in it) and postflop rows.
NO_ALLIN_ROWS = frozenset(k for k, r in ROWS.items()
                          if r.street == "preflop" and k.startswith("P") and k != "P22")

_AGGRESSIVE = (RAISE, BET)


def decision_allins(seq: HandSeq, row: str, player: str) -> tuple[bool, bool] | None:
    """(the raise he answers at the row's decision was all-in, the measured action is his own
    all-in raise) in this hand; None when the hand is no opportunity of the row for him or the
    decision can't be found."""
    res = match_row(seq, row, player)
    if res is None or not res.opp or res.hit is None:
        return None
    street, i = res.hit
    p = seq.index[player]
    acts = seq.streets[street]
    faced = False
    for a in reversed(acts[:i]):
        if a.eff in _AGGRESSIVE:
            faced = a.actor != p and bool(a.flags & ALLIN)
            break
    own = acts[i]
    return faced, res.case and own.actor == p and own.eff in _AGGRESSIVE and bool(own.flags & ALLIN)
