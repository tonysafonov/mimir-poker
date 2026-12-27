"""Stored bet facts: the `hp_bets` / `hp_bet_answers` rows of one hand (docs/specs/FIELD.md §6).

One `hp_bets` row per effective bet or raise that somebody answered, one `hp_bet_answers` row per
answer, so every reader of the Field tab (how the field answers bets by size, how it fights back,
what it shows down) is SQL over stored columns instead of a decode of `h2n_seq` per hand. Layout,
values and the rules every writer keeps: app/h2n/CONTRACT.md "Stored bet facts".

`bet_facts(seq, pos_of)` reads only what a sequence decoded from `hand_players.h2n_seq`
(app.h2n.seqcodec) holds too: the actions with their effective types and amounts, the names, the
positions, who folded and who has a sequence on a street. So the import (the sequence the worker
built) and the background fill (app/bet_facts_backfill.py, the stored copy) write the same rows.

Pure: no FastAPI, DuckDB or app.db imports (the import worker processes import it).
"""

from __future__ import annotations

from typing import Mapping

from app.h2n.first import almost_allin_after
from app.h2n.sequence import _EPS as _SEQ_EPS
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE, HandSeq
from app.popup_records import (
    _BUCKETS,
    _EPS,
    _amount_units,
    _rd,
    _street_states,
)

__all__ = [
    "BET_SPOT", "SPOT_KEY", "RERAISE_BUCKETS", "RERAISE_EDGES", "NO_ROOM",
    "BET_FACTS_VERSION", "BET_COLUMNS", "ANSWER_COLUMNS", "bucket_id", "bet_facts",
]

# Spot of a bet (FIELD.md §6.3). The codes are stored in hp_bets.spot / hp_bet_answers.spot:
# APPEND ONLY, never renumber or reuse a code (a new spot is a new code, and the stored rows
# need a fill reset or a STAT_VERSION bump to carry it).
BET_SPOT: dict[str, int] = {
    # preflop
    "open": 1,
    "steal": 2,
    "iso": 3,
    "three_bet": 4,
    "squeeze": 5,
    "four_bet_plus": 6,
    # flop bets
    "flop_cbet": 10,
    "flop_donk": 11,
    "flop_bet_vs_check": 12,
    "flop_bet_limped": 13,
    "flop_other": 14,
    # turn bets
    "turn_barrel": 20,
    "turn_delayed": 21,
    "turn_probe": 22,
    "turn_lead": 23,
    "turn_other": 24,
    # river bets
    "river_barrel": 30,
    "river_after_check": 31,
    "river_lead": 32,
    "river_other": 33,
    # postflop raises
    "check_raise": 40,
    "bet_raise": 41,
}
SPOT_KEY: dict[int, str] = {v: k for k, v in BET_SPOT.items()}
assert len(SPOT_KEY) == len(BET_SPOT)

# Re-raise size buckets (preflop 3-bets, squeezes, 4-bets+): the raise-to as a multiple of the
# raise-to it re-raises, upper edges inclusive. Not checked against Hand2Note: chosen (FIELD.md
# §6.2, §16.1).
RERAISE_EDGES: tuple[float, float, float] = (3.0, 3.5, 4.0)
RERAISE_BUCKETS: dict[int, str] = {
    100: "rr_le_3x",
    101: "rr_3_35x",
    102: "rr_35_4x",
    103: "rr_gt_4x",
}
# Raises leaving at most 1.5bb, or actions without a measurable size.
NO_ROOM = 255

# Version of the rows `bet_facts` writes (hp_bets / hp_bet_answers, hand_players.h2n_bets). A
# change to what they hold (a rule, a size, a spot, an answer) bumps it, not STAT_VERSION: at
# startup the background fill clears the facts of a database written under another version and
# writes them again (app/bet_facts_backfill.py, FIELD.md §6.6, CONTRACT.md "Stored bet facts").
# 2: an all-in postflop bet with 1.25 pots behind is sized as the betsize step sizes it.
# 3: continuous bet and raise intervals, including 2.2 bb in the 2.2–2.7 bb bucket.
# 4: shared price bands and first raises. Even short all-in bets are sized.
BET_FACTS_VERSION = 4

# Columns of an hp_bets row as bet_facts returns it (hp_id and workspace_id are added by the
# writer: the worker / the fill)
BET_COLUMNS: tuple[str, ...] = (
    "street", "idx", "kind", "spot", "bucket", "betsize_ok", "ratio", "prev_to_bb",
    "in_position", "pot_bb", "risk_bb", "required", "allin", "heads_up", "n_resp", "n_calls",
    "outcome", "checked_first", "allin_behind",
)
# Columns of an hp_bet_answers row as bet_facts returns it: `bet_hp_id` holds the bettor's NAME
# (the writer maps it to his hand_players row)
ANSWER_COLUMNS: tuple[str, ...] = (
    "bet_hp_id", "street", "idx", "spot", "bucket", "ratio", "answer", "after_call",
    "checked_first", "acted_before", "was_raiser",
)

# Bucket bits (popup_records._BUCKETS positions) the stored codes use:
# postflop bets in pots (bits 0-5), first preflop raises in big blinds (bits 15-18)
_POST_BET = tuple((bit, b) for bit, b in enumerate(_BUCKETS)
                  if not b.preflop and b.typ == BET and b.units == "pot")
_PRE_BB = tuple((bit, b) for bit, b in enumerate(_BUCKETS)
                if b.preflop and b.typ == RAISE and b.units == "bb")
assert [bit for bit, _ in _POST_BET] == [0, 1, 2, 3, 4, 5]
assert [bit for bit, _ in _PRE_BB] == [15, 16, 17, 18]


def bucket_id(code: int) -> str:
    """The frontend's bucket id of a stored bucket code: a Bet Sizing bucket bit
    (`popup_records._BUCKETS[bit].id`), a re-raise bucket (100-103) or `no_room` (255)."""
    if code == NO_ROOM:
        return "no_room"
    rr = RERAISE_BUCKETS.get(code)
    if rr is not None:
        return rr
    if 0 <= code < len(_BUCKETS):
        return _BUCKETS[code].id
    raise ValueError(f"unknown bucket code {code}")


def _sized(x: float, table) -> tuple[int, bool]:
    """The first raise and postflop bet ranges each cover every legal size once."""
    for bit, b in table:
        if b.stored_range.holds(x):
            return bit, True
    # A first raise below 2 bb is outside Bet Sizing's domain.
    return NO_ROOM, False


def _reraise_code(rr: float) -> int:
    for code, edge in zip((100, 101, 102), RERAISE_EDGES):
        if rr <= edge + _EPS:
            return code
    return 103


def bet_facts(seq: HandSeq, pos_of: Mapping[str, str | None]
              ) -> tuple[dict[str, list[tuple]], dict[str, list[tuple]]]:
    """({bettor name: hp_bets rows}, {answering player's name: hp_bet_answers rows}) of a hand.

    Rows are tuples in `BET_COLUMNS` / `ANSWER_COLUMNS` order, in action order; an answer row
    carries the bettor's name in its `bet_hp_id` slot. `seq`: the hand's sequence (built by the
    import, or decoded from `h2n_seq`); `pos_of`: each player's `h2n_pos` by name (never SBHU /
    BBHU; heads-up is `len(seq.names) == 2`). Raises on a malformed sequence (the writers store
    `h2n_bets = -1` then)."""
    bets_out: dict[str, list[tuple]] = {}
    ans_out: dict[str, list[tuple]] = {}
    names = seq.names
    n = len(names)
    if n < 2:
        return bets_out, ans_out
    heads_up = n == 2
    seq_pos = seq.pos
    pos = [pos_of.get(nm) or seq_pos[p] for p, nm in enumerate(names)]
    streets = seq.streets
    own = seq.own
    bb = seq.bb
    # Postflop acting order: SB first ... the button last (heads-up: BB first, the button last),
    # as the sequence's own relative positions read it (`sequence._postflop_order`). The button is
    # the seat the positions call BTN, else the dealer (heads-up: the dealer, labelled SB).
    btn = next((i for i, x in enumerate(seq_pos) if x == "BTN"), 0)
    order = [(p - btn - 1) % n for p in range(n)]

    pfr = -1                 # the last effective preflop raise's actor (FIELD.md §6.3 "PFR")
    rc01 = 0                 # players whose last preflop action is a raise (row RC01's rule)
    prev_bet = False         # the previous street had a bet
    prev_aggr = -1           # the previous street's last bet / raise: actor
    prev_callers = 0         # players who called it (after it, on that street)
    # Players whose action put their (effective) stack in, carried over the streets: the
    # sequence's own all-in rule (an action adding at least the chips behind it). A player
    # all-in by posting a blind has no action and is not seen (rare).
    allin_mask = 0

    for s in range(4):
        acts = streets[s]
        if not acts:
            prev_bet, prev_aggr, prev_callers = False, -1, 0
            continue
        states = None
        checked = 0          # players who checked earlier on the street
        vpip = 0             # players who put chips in voluntarily earlier on the street
        acted = 0            # players who acted earlier on the street
        aggr = -1            # index of the last effective bet / raise so far
        n_raises = 0         # effective bets / raises so far
        limps = 0            # preflop calls before the first raise
        flat = 0             # preflop calls of the first raise before the second
        had_bet = False
        for i, a in enumerate(acts):
            e = a.eff
            p = a.actor
            pbit = 1 << p
            if e == BET or e == RAISE:
                resp = _responders(acts, i, p)
                if resp:
                    if states is None:
                        states = _street_states(seq, s)
                    st = states[i]
                    spot = _spot(s, e, p, n_raises, limps, flat, pos[p], checked, acted,
                                 pfr, rc01, prev_bet, prev_aggr, prev_callers, seq)
                    allin = a.inc > 0 and almost_allin_after(a)
                    prev_to = in_pos = None
                    if s == 0:
                        ratio = _amount_units(a, st, "bb", None)
                        if n_raises == 0:
                            if allin:
                                bucket, ok = NO_ROOM, False
                            else:
                                bucket, ok = _sized(ratio, _PRE_BB)
                        else:
                            # The last raise-to stays live across any callers.
                            prev = acts[aggr]
                            prev_to = _rd(prev.amt_bb)
                            # He acts after the re-raised player postflop. Not checked
                            # against Hand2Note: chosen (FIELD.md §6.1).
                            in_pos = order[p] > order[prev.actor]
                            ok = False
                            if allin or not prev_to:
                                bucket = NO_ROOM
                            else:
                                bucket = _reraise_code(_rd(ratio / prev_to))
                    else:
                        # In pots: a bet's size, a raise's increment over pot + call. A raise
                        # is put in the bet buckets by the same edges and never counts as the
                        # betsize step's selection (that step sizes raises by another
                        # measure). Not checked against Hand2Note: chosen (FIELD.md §6.2).
                        ratio = _amount_units(a, st, "pot", None)
                        if (allin and e == RAISE) or ratio is None:
                            bucket, ok = NO_ROOM, False
                        else:
                            bucket, ok = _sized(ratio, _POST_BET)
                            ok = ok and e == BET
                    # pot net of what he can't cover, and what the action adds capped at his
                    # effective stack (popup_records.pot_parts_bb)
                    pot = st.eff_pot
                    risk = 0.0
                    if bb:
                        risk = max(0.0, min(a.to / bb, st.eff_stack) - st.own_bet)
                    den = pot + risk
                    required = risk / den if den > 0 else None
                    n_calls = 0
                    outcome = 0
                    name = names[p]
                    raiser = acts[aggr].actor if aggr >= 0 else -1
                    after_call = False
                    for q, answer in resp:
                        qbit = 1 << q
                        # Not checked against Hand2Note: chosen (FIELD.md §6.4): his first
                        # action after the bet; after_call: an earlier answer called it;
                        # checked_first / acted_before: earlier on this street (a blind post is
                        # not acting); was_raiser: he made the bet or raise this one raises.
                        ans_out.setdefault(names[q], []).append((
                            name, s, i, spot, bucket, ratio, answer, after_call,
                            bool(checked & qbit), bool(vpip & qbit), q == raiser,
                        ))
                        if answer == 1:
                            n_calls += 1
                            after_call = True
                            if outcome == 0:
                                outcome = 1
                        elif answer == 2:
                            outcome = 2
                    # Another player all-in (an all-in player never folds) is still in: when
                    # every responder folds, the bettor still shows down with him for the pot
                    # he is in, so the bet did not win the pot at once. Not checked against
                    # Hand2Note: chosen (FIELD.md §6.4).
                    allin_behind = bool(allin_mask & ~pbit)
                    bets_out.setdefault(name, []).append((
                        s, i, 1 if e == BET else 2, spot, bucket, ok, ratio, prev_to, in_pos,
                        pot, risk, required, allin, heads_up, min(len(resp), 255),
                        min(n_calls, 255), outcome, bool(checked & pbit), allin_behind,
                    ))
                # state after a bet / raise
                n_raises += 1
                aggr = i
                had_bet = True
            elif e == CALL:
                if s == 0:
                    if n_raises == 0:
                        limps += 1
                    elif n_raises == 1:
                        flat += 1
            elif e == CHECK:
                checked |= pbit
            if a.raw >= CALL:
                vpip |= pbit
            if a.inc > 0 and a.inc >= a.stack_left - _SEQ_EPS:
                allin_mask |= pbit
            acted |= pbit
        # what the next street's spots read
        if s == 0:
            pfr = acts[aggr].actor if aggr >= 0 else -1
            rc01 = 0
            for q in range(n):
                mine = own[q][0]
                if mine and acts[mine[-1]].eff == RAISE:
                    rc01 |= 1 << q
        prev_bet = had_bet
        prev_aggr = acts[aggr].actor if aggr >= 0 else -1
        prev_callers = 0
        if aggr >= 0:
            for j in range(aggr + 1, len(acts)):
                if acts[j].eff == CALL:
                    prev_callers |= 1 << acts[j].actor
    return bets_out, ans_out


def _responders(acts, i: int, bettor: int) -> list[tuple[int, int]]:
    """(player index, answer) of everyone who answers the bet at `i`, in action order: each
    player's first action after it (0 fold, 1 call, 2 raise), up to and including the first
    raise (whoever acts after that answers the raise). Checks are no answer (nothing to call);
    the bettor's own later actions are none. Not checked against Hand2Note: chosen (FIELD.md
    §6.4)."""
    out: list[tuple[int, int]] = []
    seen = 1 << bettor
    for k in range(i + 1, len(acts)):
        b = acts[k]
        q = b.actor
        if seen >> q & 1:
            continue
        e = b.eff
        if e == CHECK:
            continue
        seen |= 1 << q
        if e == FOLD:
            out.append((q, 0))
        elif e == CALL:
            out.append((q, 1))
        else:
            out.append((q, 2))
            break
    return out


def _spot(s: int, e: int, p: int, n_raises: int, limps: int, flat: int, pos: str | None,
          checked: int, acted: int, pfr: int, rc01: int, prev_bet: bool, prev_aggr: int,
          prev_callers: int, seq: HandSeq) -> int:
    """BET_SPOT code of the bet / raise by player `p` on street `s` (FIELD.md §6.3), from the
    street's state before it. First rule that holds. Not checked against Hand2Note: chosen (the
    Reports rows' own rules excepted: spot 10 is row RC01's, spots 20 / 30 row RC02's `[last]`
    rule)."""
    pbit = 1 << p
    if s == 0:
        if n_raises == 0:
            if limps:
                return 3                      # iso
            if pos in ("EP", "MP"):
                return 1                      # open
            # CO, BTN, SB (heads-up SB included). A first raise from the BB with nobody in
            # (only with a straddle) is counted as a steal too: no row reads it by position.
            # Not checked against Hand2Note: chosen.
            return 2
        if n_raises == 1:
            return 5 if flat else 4           # squeeze / three-bet
        return 6                              # four-bet or more
    if e == RAISE:
        return 40 if checked & pbit else 41   # check-raise / any other raise
    if s == 1:
        if rc01 & pbit:
            return 10                         # RC01: his last preflop action was a raise
        if pfr < 0:
            return 13                         # no preflop raise
        if pfr != p:
            if checked & (1 << pfr):
                return 12                     # after the PFR checked
            if not acted & (1 << pfr) and seq.has_seq[pfr][1]:
                return 11                     # before the PFR acted (he still can)
        return 14
    # turn (20-24) / river (30-33)
    mine = seq.own[p][s - 1]
    if mine and seq.streets[s - 1][mine[-1]].eff in (BET, RAISE):
        return 20 if s == 2 else 30           # RC02: his last action there a bet or raise
    if not prev_bet:
        if s == 3:
            return 31                         # the turn went without a bet
        if pfr == p:
            return 21                         # delayed c-bet
        if pfr >= 0:
            fs = seq.fold_street[pfr]
            if fs < 0 or fs >= s:
                return 22                     # probe: the PFR still in
        return 24
    if prev_aggr >= 0 and prev_aggr != p and prev_callers & pbit:
        return 23 if s == 2 else 32           # lead after calling the last bet / raise
    return 24 if s == 2 else 33
