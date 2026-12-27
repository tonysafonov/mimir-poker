"""Stored per-seat spot facts: `hand_players.h2n_start` and `hand_players.h2n_pot`.

Every seat's row carries how its hand started and how its preflop ended, as small integers, so
a spot can be read in SQL for the hero and for opponents alike, without decoding the hand.
`compute_h2n` fills both for every player. NULL = not computed (the H2N layer failed for the
hand, or a row older than STAT_VERSION 31).

`h2n_start` (USMALLINT):

- bits 0-3, the Faced Next hand-start row (`START_FACED_CODE`, `app.reports.spots.start_faced`):
  0 = in no row. Each hand is in at most one row, so a hand-start `faced` step only has to decode
  the hands of its own code (`app.reports.fact_plan.decode_prefilter`).
- bits 4-6, the position of the first raiser in front of the player's first preflop action
  (`POS_CODE`): 0 = no raise in front of it, or no first action.
- bit 7, a heads-up hand: exactly two players seated, as `chain.HU_SQL` reads it.
- bits 8-9, stacks against the first raise by another player that the player faced preflop
  (`COVER_CODE`, `cover_code`): 0 = no such raise.

`h2n_pot` (USMALLINT), the additive "how did the preflop end" view: each seat has one pot type.

- bits 0-2, pot type (`POT_CODE`): 1 no flop (the player folded preflop, or nobody called: a
  walk, an uncalled raise); else by the effective raises of the preflop: 2 limped (none),
  3 single raised, 4 three-bet, 5 four-bet or more. 0 = other: the seat was not in the hand.
- bits 3-4, role (`ROLE_CODE`): 1 raiser (made the preflop's last effective raise), 2 caller
  (every other player left in a raised pot), 0 in a limped pot or without a flop.
- bits 5-6, place on the flop among the players left (`PLACE_CODE`): 1 acts last, 2 acts
  first, 3 between them. By seat order alone: a player all-in preflop has a place too.
- bit 7, multiway: three or more players left.
- bits 8-10, the one opponent's position (`POS_CODE`) when exactly two players are left.

Not checked against Hand2Note: chosen. Nothing here is a Hand2Note number. The pot types, roles,
places and covering are Mimir Poker's own reading of what the hand history states: the raises
(the matcher's effective types, so an all-in that can't be called for more is no raise), the
folds, the seats and the stacks. All-in hands keep their pot type: they reach the flop, and
`h2n_allin_street` tells them apart.

Codes are stored: they are append-only, and a change needs a STAT_VERSION bump.

Pure: no FastAPI, DuckDB or app.db (worker processes import it).
"""

from __future__ import annotations

import math

from app.h2n.columns import H2N_POSITIONS
from app.h2n.sequence import _AMT_EPS, FOLD, RAISE, HandSeq

# app.reports.spots.FACED_START keys (tests/test_spot_facts.py checks they all have a code)
START_FACED_CODE: dict[str, int] = {
    "unopened": 1, "one_limp": 2, "two_plus_limps": 3, "posted_blind": 4, "open_raise": 5,
    "open_raise_3bet": 6, "raise_and_call": 7, "raise_and_calls": 8, "open_raise_allin": 9,
    "limp_and_raise": 10, "open_complete": 11,
}
POS_CODE: dict[str, int] = {pos: i + 1 for i, pos in enumerate(H2N_POSITIONS)}
COVER_CODE: dict[str, int] = {"covers": 1, "covered": 2, "equal": 3}
POT_CODE: dict[str, int] = {"no_flop": 1, "limped": 2, "single_raised": 3, "three_bet": 4,
                            "four_bet_plus": 5}
ROLE_CODE: dict[str, int] = {"raiser": 1, "caller": 2}
PLACE_CODE: dict[str, int] = {"ip": 1, "oop": 2, "middle": 3}

RAISER_SHIFT = 4
HEADS_UP_BIT = 1 << 7
COVER_SHIFT = 8
ROLE_SHIFT = 3
PLACE_SHIFT = 5
MULTIWAY_BIT = 1 << 7
OPP_SHIFT = 8


def first_raiser(seq: HandSeq, p: int) -> int | None:
    """Player index of the first effective raise in front of player `p`'s first preflop action;
    None when there is none, or he has no first action."""
    own = seq.own[p][0]
    if not own:
        return None
    return next((a.actor for a in seq.streets[0][:own[0]] if a.eff == RAISE), None)


def faced_raiser(seq: HandSeq, p: int) -> int | None:
    """Player index of the first effective raise by another player that `p` faced preflop: in
    front of his first action or after it, before he folded. None without one, or when he had
    no action at all (a player all-in on his blind decides nothing)."""
    if not seq.own[p][0]:
        return None
    for a in seq.streets[0]:
        if a.actor == p:
            if a.eff == FOLD:
                return None
        elif a.eff == RAISE:
            return a.actor
    return None


def cover_code(seq: HandSeq, p: int) -> int:
    """`COVER_CODE` of `p` against `faced_raiser`, 0 without one. Not checked against Hand2Note:
    chosen: "covers" means a loss to that player leaves `p` with chips and a win takes all of
    his, so it compares what each brings to the hand after antes and dead posts
    (`HandSeq.start_total`), strictly; the same chips (within half a cent or chip) are neither.
    An unknown stack (0) says nothing."""
    q = faced_raiser(seq, p)
    if q is None:
        return 0
    mine, theirs = seq.start_total[p], seq.start_total[q]
    if mine <= 0.0 or theirs <= 0.0:
        return 0
    if abs(mine - theirs) <= _AMT_EPS:
        return COVER_CODE["equal"]
    return COVER_CODE["covers" if mine > theirs else "covered"]


def start_value(seq: HandSeq, p: int, faced: tuple[str, int] | None) -> int:
    """`h2n_start` of player index `p` (module docstring); `faced`: his `start_faced`."""
    out = START_FACED_CODE[faced[0]] if faced is not None else 0
    raiser = first_raiser(seq, p)
    if raiser is not None:
        out |= POS_CODE.get(seq.pos[raiser], 0) << RAISER_SHIFT
    if len(seq.names) == 2:
        out |= HEADS_UP_BIT
    return out | cover_code(seq, p) << COVER_SHIFT


def pot_values(seq: HandSeq) -> list[int]:
    """`h2n_pot` of every player index (module docstring). Needs a sequence from build_sequence
    (start_left; seats that sit out are not in it, an infinite value counts as not dealt)."""
    n = len(seq.names)
    dealt = [math.isfinite(left) for left in seq.start_left]
    left = [p for p in range(n) if dealt[p] and seq.fold_street[p] != 0]
    out = [POT_CODE["no_flop"] if dealt[p] else 0 for p in range(n)]
    if len(left) < 2:
        return out
    raisers = [a.actor for a in seq.streets[0] if a.eff == RAISE]
    pot = POT_CODE["limped" if not raisers else "single_raised" if len(raisers) == 1
                   else "three_bet" if len(raisers) == 2 else "four_bet_plus"]
    # postflop order, as build_sequence's: the seat after the button acts first
    turn = {p: (p - seq.btn - 1) % n for p in left}
    first, last = min(turn.values()), max(turn.values())
    for p in left:
        code = pot
        if raisers:
            code |= ROLE_CODE["raiser" if p == raisers[-1] else "caller"] << ROLE_SHIFT
        place = "ip" if turn[p] == last else "oop" if turn[p] == first else "middle"
        code |= PLACE_CODE[place] << PLACE_SHIFT
        if len(left) > 2:
            code |= MULTIWAY_BIT
        else:
            other = left[0] if p == left[1] else left[1]
            code |= POS_CODE.get(seq.pos[other], 0) << OPP_SHIFT
        out[p] = code
    return out


# ── SQL over the stored columns (alias `hp`) ─────────────────────────────

START_FACED_SQL = "(hp.h2n_start & 15)"
RAISER_SQL = f"((hp.h2n_start >> {RAISER_SHIFT}) & 7)"
HEADS_UP_SQL = f"((hp.h2n_start & {HEADS_UP_BIT}) <> 0)"
COVER_SQL = f"((hp.h2n_start >> {COVER_SHIFT}) & 3)"
POT_SQL = "(hp.h2n_pot & 7)"
ROLE_SQL = f"((hp.h2n_pot >> {ROLE_SHIFT}) & 3)"
PLACE_SQL = f"((hp.h2n_pot >> {PLACE_SHIFT}) & 3)"
MULTIWAY_SQL = f"((hp.h2n_pot & {MULTIWAY_BIT}) <> 0)"
OPP_SQL = f"((hp.h2n_pot >> {OPP_SHIFT}) & 7)"


def seat_sql(field: str, names) -> str:
    """SQL: the stored position `field` (`RAISER_SQL`, `OPP_SQL`) is one of `names`, the `pos`
    step's names: SB / BB are the blinds of hands with 3+ players, SBHU / BBHU the heads-up
    ones (`chain.POS_SQL`)."""
    ors = []
    for name in dict.fromkeys(names):
        heads_up = name.endswith("HU")
        code = POS_CODE[name[:-2] if heads_up else name]
        if heads_up:
            ors.append(f"({field} = {code} AND {HEADS_UP_SQL})")
        elif name in ("SB", "BB"):
            ors.append(f"({field} = {code} AND NOT {HEADS_UP_SQL})")
        else:
            ors.append(f"{field} = {code}")
    return "(" + " OR ".join(ors) + ")"
