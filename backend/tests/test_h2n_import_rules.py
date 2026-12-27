"""Which GG hands Hand2Note 4.1.261 refuses, and which amounts it repairs.

docs/specs/H2N-COMPATIBLE-STATS.md 2.1. Small synthetic GG cash hands, one rule
each. Every verdict here was checked against Hand2Note 4.1.261 itself (each hand
imported into Hand2Note and then checked in its stats and in each player's actions as
it shows them), and
against 4.1.226 where the two differ (noted per test).
"""

from __future__ import annotations

import dataclasses
import re
from decimal import Decimal

import pytest

from app.h2n import compute_h2n, hand_rejection
from app.h2n.sequence import CALL, RAISE, build_sequence
from app.money import compute_hand_money, h2n_blinds_rejection, big_blind_unit
from app.parsers.ggpoker import parse_hand_history

# Seat 1 button A, seat 2 small blind B, seat 3 big blind C, seat 4 Hero (first to act)
SEATS = ("A", "B", "C", "Hero")


def gg(header: str, posts: tuple[str, str], body: str, winner: str, pot: str,
       stacks: tuple[str, ...] = ("10", "10", "10", "10")) -> str:
    """A GG cash hand: header blinds ("$0.01/$0.02"), the SB / BB posts, the action
    lines (streets and "Uncalled bet" lines included), the player who collects `pot`."""
    seats = "\n".join(f"Seat {i + 1}: {n} (${s} in chips)"
                      for i, (n, s) in enumerate(zip(SEATS, stacks)))
    dealt = "\n".join(f"Dealt to {n} [Ac Kd]" if n == "Hero" else f"Dealt to {n} " for n in SEATS)
    board = re.findall(r"\[([2-9TJQKA][cdhs](?: [2-9TJQKA][cdhs])*)\]$", body, re.M)
    board_line = f"Board [{' '.join(board)}]\n" if board else ""
    labels = {"A": " (button)", "B": " (small blind)", "C": " (big blind)", "Hero": ""}
    summary = "\n".join(
        f"Seat {i + 1}: {n}{labels[n]} " + (f"collected (${pot})" if n == winner else "folded")
        for i, n in enumerate(SEATS))
    return f"""Poker Hand #RC9000000001: Hold'em No Limit ({header}) - 2026/02/23 01:48:59
Table 'RushAndCash1' 6-max Seat #1 is the button
{seats}
B: posts small blind ${posts[0]}
C: posts big blind ${posts[1]}
*** HOLE CARDS ***
{dealt}
{body.strip()}
*** SHOWDOWN ***
{winner} collected ${pot} from pot
*** SUMMARY ***
Total pot ${pot} | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
{board_line}{summary}
"""


def _hand(*args, **kw):
    return parse_hand_history(gg(*args, **kw))


def _won(parsed) -> dict[str, Decimal]:
    return {u: pm.won for u, pm in compute_hand_money(parsed, with_ev=False).players.items()}


def _act(parsed, name: str):
    return next(a for a in build_sequence(parsed).streets[0] if a.name == name)


def _folds_to_bb(sb: str, bb: str) -> str:
    return f"""Hero: folds
A: folds
B: folds
Uncalled bet (${Decimal(bb) - Decimal(sb)}) returned to C"""


# ── 1. blinds: header pair and the regular posts ─────────────────────────


@pytest.mark.parametrize("header, posts, why", [
    ("$0.15/$0.1", ("0.05", "0.1"), "header"),      # header SB above its BB
    ("$005/$0.1", ("0.05", "0.1"), "header"),       # "$005" reads as 5
    ("$0.05/$0.0", ("0.05", "0.1"), "header"),      # no big blind
    # a valid header, but the BB post (0.10) drops the BB below the header SB (0.15)
    ("$0.15/$0.2", ("0.05", "0.1"), "big blind post"),
    # SB post 0.15 first raises the BB to 0.30, then the BB post (0.10) sets it below the SB
    ("$0.05/$0.2", ("0.15", "0.1"), "big blind post"),
])
def test_invalid_blinds_refuse_the_hand(header, posts, why):
    # Hand2Note 4.1.226 and 4.1.261 alike
    parsed = _hand(header, posts, _folds_to_bb("0.05", "0.1"), "C", "0.1")
    reason = hand_rejection(parsed)
    assert reason is not None and reason.startswith(why)
    assert compute_h2n(parsed, use_cache=False)["Hero"]["h2n_valid"] is False


@pytest.mark.parametrize("header, posts, main_blind", [
    ("$0.05/$0.1", ("0.15", "0.2"), "0.3"),     # BB post 0.20, then 2 x the SB post 0.15
    ("$0.01/$0.02", ("0.05", "0.02"), "0.1"),   # SB post above the BB: BB = 2 x 0.05
    ("$0.02/$0.05", ("0.02", "0.02"), "0.02"),  # SB = BB is a valid pair
])
def test_blinds_overridden_by_posts_are_valid(header, posts, main_blind):
    sb, bb = posts
    pot = str(min(Decimal(sb), Decimal(bb)) * 2)
    returned = abs(Decimal(bb) - Decimal(sb))
    who = "C" if Decimal(bb) > Decimal(sb) else "B"
    body = "Hero: folds\nA: folds\n" + (
        "B: folds\n" if who == "C" else "") + (
        f"Uncalled bet (${returned}) returned to {who}\n" if returned else "B: folds\n")
    parsed = _hand(header, posts, body, who if returned else "C", pot)
    assert h2n_blinds_rejection(parsed) is None
    assert big_blind_unit(parsed) == Decimal(main_blind)


# ── 2. raises ─────────────────────────────────────────────────────────────


# A split raise: a "raises" line that ends exactly at the amount to call (after the preflop
# lift). Hand2Note 4.1.261 counts it as a call where it keeps the hand, and leaves most
# such hands out of its stats
# (rules (a) and (b) in H2N-COMPATIBLE-STATS.md 2.1 rule 4). Every verdict below is
# what Hand2Note shows: the hand imported and checked in its stats (side-by-side comparison
# of 2026-11-01).
# 4.1.226 refused all of them.

# BB post 0.05 at $0.01/$0.02 (main blind 0.05): Hero's "raises to $0.05" is the call
_SPLIT_FIRST_TO_ACT = ("$0.01/$0.02", ("0.01", "0.05"), """Hero: raises $0.03 to $0.05
A: folds
B: raises $0.15 to $0.2
C: folds
Hero: folds
Uncalled bet ($0.15) returned to B""", "B", "0.15")

# SB post 0.05 above the BB post 0.02 (main blind 0.10): A's "raises to $0.04" puts in less
# than the main blind and is lifted to 0.10, the call
_SPLIT_LIFTED = ("$0.01/$0.02", ("0.05", "0.02"), """Hero: folds
A: raises $0.02 to $0.04
B: folds
C: folds
Uncalled bet ($0.02) returned to A""", "A", "0.05")


def _split_bb_closes(flop: str) -> tuple:
    """Main blind 0.10 (SB post 0.05, BB post 0.02): A calls, the BB's "raises to $0.1" is
    the call and ends the preflop betting; `flop` follows."""
    return ("$0.01/$0.02", ("0.05", "0.02"), f"""Hero: folds
A: calls $0.1
B: folds
C: raises $0.08 to $0.1
*** FLOP *** [2c 7d 9h]
{flop}""", "C" if "A: folds" in flop else "A", "0.25")


def _split_after_a_raise(flop: str) -> tuple:
    """Hero opens, A 3-bets to 0.18, the BB's "raises to $0.18" is the call; `flop` follows."""
    return ("$0.01/$0.02", ("0.01", "0.02"), f"""Hero: raises $0.04 to $0.06
A: raises $0.12 to $0.18
B: folds
C: raises $0.16 to $0.18
Hero: folds
*** FLOP *** [2c 7d 9h]
{flop}""", "C" if "A: folds" in flop else "A", "0.43")


def test_split_raise_is_read_as_a_call():
    # How the amounts are read stays as before: the call, lifted where it is below the
    # main blind (rule 2); the hand itself is refused (next tests)
    hero = _act(_hand(*_SPLIT_FIRST_TO_ACT), "Hero")
    assert (hero.raw, hero.inc) == (CALL, pytest.approx(0.05))
    a = _act(_hand(*_SPLIT_LIFTED), "A")
    assert (a.raw, a.inc) == (CALL, pytest.approx(0.1))


@pytest.mark.parametrize("hand, reason", [
    # (a) the first raise on this street, with another player able to raise after it
    (_SPLIT_FIRST_TO_ACT, "preflop: Hero raises to 0.05, read as a call; A acts after it"),
    (_SPLIT_LIFTED, "preflop: A raises to 0.04, read as a call; B acts after it"),
    # (b) a player who acted before it bets or checks on the next street (Hand2Note
    # leaves the hand out of its stats)
    (_split_bb_closes("C: checks\nA: bets $0.2\nC: folds\nUncalled bet ($0.2) returned to A"),
     "preflop: C raises to 0.1, read as a call; A bets on the flop after it"),
    (_split_bb_closes("C: checks\nA: checks\n*** TURN *** [2c 7d 9h] [Js]\nC: bets $0.2\n"
                      "A: folds\nUncalled bet ($0.2) returned to C"),
     "preflop: C raises to 0.1, read as a call; A checks on the flop after it"),
    # (b) also when it is not the street's first raise line
    (_split_after_a_raise("C: checks\nA: bets $0.2\nC: folds\nUncalled bet ($0.2) returned to A"),
     "preflop: C raises to 0.18, read as a call; A bets on the flop after it"),
    # postflop too: Hero's "raises to $0.06" is the call of C's flop bet; both rules hold,
    # Hand2Note's verdict is rule (b)
    (("$0.01/$0.02", ("0.01", "0.02"), """Hero: calls $0.02
A: calls $0.02
B: folds
C: checks
*** FLOP *** [2c 7d 9h]
C: bets $0.06
Hero: raises $0 to $0.06
A: folds
*** TURN *** [2c 7d 9h] [Js]
C: bets $0.2
Hero: folds
Uncalled bet ($0.2) returned to C""", "C", "0.19"),
     "flop: Hero raises to 0.06, read as a call; C bets on the turn after it"),
])
def test_split_raise_stops_the_stats_build(hand, reason):
    parsed = _hand(*hand)
    why = hand_rejection(parsed)
    assert why is not None and why.startswith(reason)
    assert compute_h2n(parsed, use_cache=False)["Hero"]["h2n_valid"] is False


@pytest.mark.parametrize("hand", [
    # it ends the street, and the player who acted before it folds to the next bet
    _split_bb_closes("C: bets $0.2\nA: folds\nUncalled bet ($0.2) returned to C"),
    # not the street's first raise line, and the 3-bettor folds to the next bet
    _split_after_a_raise("C: bets $0.2\nA: folds\nUncalled bet ($0.2) returned to C"),
])
def test_split_raise_hand2note_keeps(hand):
    parsed = _hand(*hand)
    assert hand_rejection(parsed) is None
    c = _act(parsed, "C")
    assert c.raw == CALL
    assert compute_h2n(parsed, use_cache=False)["Hero"]["h2n_valid"] is True


def test_split_raise_all_in_with_nobody_able_to_raise_is_valid():
    # B's "raises to $0.05" is his whole stack and the call of the BB: nobody can raise
    # after it (and it is no effective raise), so both rules give the same verdict
    parsed = _hand("$0.01/$0.05", ("0.01", "0.05"), """Hero: folds
A: folds
B: raises $0.04 to $0.05 and is all-in
*** FLOP *** [2c 7d 9h]
*** TURN *** [2c 7d 9h] [Js]
*** RIVER *** [2c 7d 9h Js] [3d]""", "C", "0.1", stacks=("10", "0.05", "10", "10"))
    assert hand_rejection(parsed) is None
    assert _act(parsed, "B").raw == CALL


def test_raise_below_the_current_bet_is_refused():
    # Facing a raise to 0.30, "raises to $0.2" (above the main blind, so nothing lifts it)
    parsed = _hand("$0.05/$0.1", ("0.05", "0.1"), """Hero: raises $0.2 to $0.3
A: raises $0.1 to $0.2
B: folds
C: folds
Hero: folds
Uncalled bet ($0.1) returned to A""", "A", "0.55")
    reason = hand_rejection(parsed)
    assert reason is not None and "not above the bet of 0.3" in reason


def test_raise_below_the_minimum_raise_is_refused():
    # BB 0.05: "raises to $0.06" is above the bet but below the minimum raise to 0.10
    parsed = _hand("$0.01/$0.05", ("0.01", "0.05"), """Hero: raises $0.01 to $0.06
A: folds
B: folds
C: folds
Uncalled bet ($0.01) returned to Hero""", "Hero", "0.11")
    reason = hand_rejection(parsed)
    assert reason is not None and "minimum raise" in reason


def test_short_all_in_raise_is_valid():
    # The same kind of short raise is fine when it is the player's whole stack
    parsed = _hand("$0.01/$0.05", ("0.01", "0.05"), """Hero: raises $0.03 to $0.08 and is all-in
A: folds
B: folds
C: folds
Uncalled bet ($0.03) returned to Hero""", "Hero", "0.11", stacks=("10", "10", "10", "0.08"))
    assert hand_rejection(parsed) is None
    assert _act(parsed, "Hero").raw == RAISE


def test_raise_to_the_same_amount_puts_it_in_on_top():
    # "raises $0.8 to $0.8" by the SB (0.05 in): Hand2Note counts 0.80 put in, a raise to
    # 0.85, so Hero's "calls $0.55" is the exact call (read as a raise to 0.80 it would not be)
    parsed = _hand("$0.05/$0.1", ("0.05", "0.1"), """Hero: raises $0.2 to $0.3
A: folds
B: raises $0.8 to $0.8
C: folds
Hero: calls $0.55
*** FLOP *** [2c 7d 9h]
B: bets $1
Hero: folds
Uncalled bet ($1) returned to B""", "B", "1.8")
    assert hand_rejection(parsed) is None
    assert _act(parsed, "B").to == pytest.approx(0.85)
    won = _won(parsed)
    assert (won["B"], won["Hero"]) == (Decimal("0.95"), Decimal("-0.85"))


def test_raise_putting_in_nothing_is_refused():
    # The BB "raises to $0.02" with 0.02 already in
    parsed = _hand("$0.01/$0.02", ("0.01", "0.02"), """Hero: calls $0.02
A: folds
B: folds
C: raises $0 to $0.02
*** FLOP *** [2c 7d 9h]
C: checks
Hero: bets $0.04
C: folds
Uncalled bet ($0.04) returned to Hero""", "Hero", "0.05")
    reason = hand_rejection(parsed)
    assert reason is not None and "puts nothing in" in reason


# ── 3. calls and bets ─────────────────────────────────────────────────────


def test_call_of_more_than_the_amount_to_call_is_refused():
    parsed = _hand("$0.05/$0.1", ("0.05", "0.1"), """Hero: raises $0.2 to $0.3
A: calls $0.5
B: folds
C: folds
*** FLOP *** [2c 7d 9h]
Hero: bets $0.5
A: folds
Uncalled bet ($0.5) returned to Hero""", "Hero", "0.95")
    reason = hand_rejection(parsed)
    assert reason is not None and "calls 0.5 with 0.3 to call" in reason


def test_short_call_below_the_main_blind_is_lifted():
    # BB post 0.08 (main blind 0.08): A's "calls $0.02" is lifted to the 0.08 call
    parsed = _hand("$0.01/$0.02", ("0.01", "0.08"), """Hero: folds
A: calls $0.02
B: folds
C: checks
*** FLOP *** [2c 7d 9h]
C: bets $0.1
A: folds
Uncalled bet ($0.1) returned to C""", "C", "0.17")
    assert hand_rejection(parsed) is None
    assert _act(parsed, "A").inc == pytest.approx(0.08)
    assert _won(parsed)["A"] == Decimal("-0.08")


_LIFTED_CALL = ("$0.01/$0.02", ("0.01", "0.08"), """Hero: folds
A: calls $0.02
B: folds
C: checks
*** FLOP *** [2c 7d 9h]
C: bets $0.1
A: folds
Uncalled bet ($0.1) returned to C""", "C", "0.17")


def test_lift_survives_an_unseated_name_acting_first():
    # Not checked against Hand2Note's output. The money's repair keys count every voluntary
    # action, like the money's event list, so an action by a name without a seat does not
    # shift them
    parsed = _hand(*_LIFTED_CALL)
    pre = parsed.actions_by_street["preflop"]
    i = next(i for i, a in enumerate(pre) if a["username"] == "Hero")
    pre.insert(i + 1, {**pre[i], "username": "Ghost"})
    assert _won(parsed)["A"] == Decimal("-0.08")


def test_tournament_hands_keep_the_text_amounts():
    # Not checked against Hand2Note: on a GG tournament hand the sequence and the money
    # both keep the text's amounts (no lift), and the earlier call check refuses it
    parsed = dataclasses.replace(_hand(*_LIFTED_CALL), session_type="tournament")
    assert h2n_blinds_rejection(parsed) is None
    assert _act(parsed, "A").inc == pytest.approx(0.02)
    assert _won(parsed)["A"] == Decimal("-0.02")
    reason = hand_rejection(parsed)
    assert reason is not None and "calls 0.02 with 0.08 to call" in reason


def test_bet_below_the_main_blind_is_refused():
    # BB post 0.8 (main blind 0.80): a flop bet of 0.10 is below the minimum bet
    parsed = _hand("$0.05/$0.1", ("0.05", "0.8"), """Hero: calls $0.8
A: folds
B: folds
C: checks
*** FLOP *** [2c 7d 9h]
C: bets $0.1
Hero: folds
Uncalled bet ($0.1) returned to C""", "C", "1.65")
    reason = hand_rejection(parsed)
    assert reason is not None and "below the main blind" in reason


# ── 4. rules kept from 4.1.226 ───────────────────────────────────────────


def test_pot_paying_out_more_than_it_holds_is_refused():
    parsed = _hand("$0.01/$0.02", ("0.01", "0.02"), _folds_to_bb("0.01", "0.02"), "C", "0.25")
    reason = hand_rejection(parsed)
    assert reason is not None and reason.startswith("pot 1 pays")


def test_unknown_action_line_is_refused():
    parsed = _hand("$0.01/$0.02", ("0.01", "0.02"), """Hero: folds
A: Bet & Muck folds
B: folds
Uncalled bet ($0.01) returned to C""", "C", "0.02")
    assert hand_rejection(parsed) == "unknown GG action line (Bet & Muck)"


def test_ordinary_hand_is_valid():
    parsed = _hand("$0.01/$0.02", ("0.01", "0.02"), """Hero: raises $0.04 to $0.06
A: folds
B: folds
C: calls $0.04
*** FLOP *** [2c 7d 9h]
C: checks
Hero: bets $0.06
C: folds
Uncalled bet ($0.06) returned to Hero""", "Hero", "0.13")
    assert hand_rejection(parsed) is None
    assert _act(parsed, "Hero").raw == RAISE
