"""Faced Next rows and Action Profit on synthetic hands.

Each case checks which rows exist and where their opportunities and cases resolve.
"""

from __future__ import annotations

import importlib
from functools import lru_cache
from pathlib import Path

import pytest

from app.h2n.matcher import CASE, OPP
from app.h2n.sequence import build_sequence
from app.reports import spots
from tests.spot_scenarios import FOUR_CALLS, scripted

TAKEN = OPP | CASE
CALL_COUNT_KEYS = ("one_call", "two_calls", "three_calls", "four_plus_calls")
FIXTURES = Path(__file__).parent / "fixtures"
PARITY_R1 = "ggpoker/h2n_parity_r1.txt"


@lru_cache(maxsize=None)
def _file_hands(rel: str) -> tuple[str, ...]:
    parser = importlib.import_module(f"app.parsers.{_site(rel)}")
    text = (FIXTURES / rel).read_bytes().decode("utf-8", errors="replace")
    return tuple(h.strip() for h in parser.split_hands(text) if h.strip())


def _site(rel: str) -> str:
    return rel.split("/")[0] if "/" in rel else "ggpoker"


@lru_cache(maxsize=None)
def hand(rel: str, index: int):
    """Build from parsed fields alone. In the first parity hand this uses
    the $0.10 header instead of the damaged $1.50 post in the raw text."""
    parser = importlib.import_module(f"app.parsers.{_site(rel)}")
    parsed = parser.parse_hand_history(_file_hands(rel)[index])
    parsed.raw_text = None
    return build_sequence(parsed)


def faced(seq, name: str, hit, street: int, key: str):
    return spots.eval_faced(seq, seq.index[name], hit, street, key)


def table(seq, name: str, hit) -> dict:
    """{(street, key): (code, point)} of every Faced Next row the player's action at `hit`
    is in (the public rows, street by street from the hit's)."""
    p = seq.index[name]
    out = {}
    for street in range(hit[0], 4):
        for key in spots.FACED_CAPTIONS:
            found = spots.eval_faced(seq, p, hit, street, key)
            if found[0]:
                out[(street, key)] = found
    return out


# ── Action Profit ─────────────────────────────────────────────────────────────────────

def test_action_profit_divides_by_the_single_precision_blind():
    seq = hand(PARITY_R1, 0)
    p = seq.index["Birch"]
    assert seq.bb == 0.1
    assert spots.next_own_ap(seq, p, (0, 0), 0.0, seq.bb) == 0.4999999925494195
    assert spots.next_own_ap(seq, p, (0, 0), 0.37, seq.bb) == 4.199999937415123
    # with the blind as a double the same hand gives 0.5: the cast changes the value
    assert 0.05 / seq.bb == 0.5


def test_action_profit_counts_from_the_next_own_action_on_a_later_street():
    seq = hand(PARITY_R1, 0)
    p = seq.index["Birch"]
    # after the preflop hit 0:6 his next own action is his flop bet (1:0)
    assert [a.idx for a in seq.streets[1] if a.actor == p][0] == 0
    assert spots.next_own_ap(seq, p, (0, 6), 0.0, seq.bb) == 6.9999998956918725


# ── the placement rule and its exception ──────────────────────────────────────────────

def test_fourth_call_settles_all_counts_and_matches_only_four_plus():
    rows = table(scripted(FOUR_CALLS), "UTG", (0, 0))
    for key in ("one_call", "two_calls", "three_calls"):
        assert rows[(0, key)] == (OPP, (0, 4))
    assert rows[(0, "four_plus_calls")] == (TAKEN, (0, 4))


def test_call_count_settles_at_the_raise_or_the_last_reply():
    # a raise first (the small blind's 3-bet at 0:4 after an open and three folds): no count,
    # every row settled against at the raise
    rows = table(hand(PARITY_R1, 1), "Hero", (0, 3))
    for key in CALL_COUNT_KEYS:
        assert rows[(0, key)] == (OPP, (0, 4))
    # one call (0:4), the last reply: one_call is the case there, the rest settled against
    # there; the span has three replies, so no four_plus_calls row
    rows = table(hand(PARITY_R1, 5), "Hero", (0, 2))
    assert rows[(0, "one_call")] == (TAKEN, (0, 4))
    assert rows[(0, "two_calls")] == rows[(0, "three_calls")] == (OPP, (0, 4))
    assert (0, "four_plus_calls") not in rows
    # everybody folds: count 0, settled against at the last fold
    rows = table(hand(PARITY_R1, 2), "Gale", (0, 0))
    for key in CALL_COUNT_KEYS:
        assert rows[(0, key)] == (OPP, (0, 4))


def test_limp_raise_not_taken_sits_at_the_first_limper_reply():
    seq = scripted("UTG C, MP C, CO F, BTN R6, SB F, BB F, UTG F, MP C")
    assert faced(seq, "BTN", (0, 3), 0, "villain_limp_raise") == (OPP, (0, 6))
    assert faced(seq, "BTN", (0, 3), 0, "villain_limp_call") == (TAKEN, (0, 7))

    # The limper can only call all-in, but the row still exists at the reply.
    short = scripted("UTG C, MP F, CO F, BTN R6, SB F, BB F, UTG C", UTG=4)
    assert faced(short, "BTN", (0, 3), 0, "villain_limp_raise") == (OPP, (0, 6))


def test_squeeze_opportunity_starts_with_the_first_player_who_can_reraise():
    seq = scripted("UTG R3, MP C, CO C, BTN F, SB F, BB F", CO=3)
    for name, i in (("UTG", 0), ("MP", 1)):
        assert faced(seq, name, (0, i), 0, "villain_squeeze") == (OPP, (0, 3))


def test_calling_all_in_and_limp_reraising_are_not_squeeze_opportunities():
    short = scripted("UTG F, MP F, CO F, BTN R3, SB C, BB C", BB=3)
    assert faced(short, "BTN", (0, 3), 0, "villain_squeeze") == (0, None)
    limp = scripted("UTG C, MP F, CO F, BTN F, SB R4, BB C, UTG R15, SB F, BB F")
    assert faced(limp, "SB", (0, 4), 0, "villain_squeeze") == (0, None)
    assert faced(limp, "SB", (0, 4), 0, "villain_limp_raise") == (TAKEN, (0, 6))


def test_first_check_on_a_later_street_opens_the_span():
    seq = hand(PARITY_R1, 3)
    rows = table(seq, "Hero", (0, 5))
    assert rows[(1, "villain_bet")] == (TAKEN, (1, 1))
    assert rows[(1, "villains_check")] == (OPP, (1, 1))


# ── conditions that leave a row out ─────────────────────────────────────

LEFT_OUT = [
    # (what leaves the row out, hand, player, hit, the row left out)
    ("first answer had nothing to call: no call counts", (PARITY_R1, 0), "Birch", (0, 4),
     (0, "two_calls")),
    ("fewer answers in all than the row's calls", (PARITY_R1, 5), "Hero", (0, 2),
     (0, "four_plus_calls")),
    ("the caller could not raise", (PARITY_R1, 4), "Bluff", (0, 4),
     (0, "villain_raise")),
    ("preflop, an answer up to the first one that is not a check owed chips",
     (PARITY_R1, 0), "Delta", (0, 3), (0, "villains_check")),
    ("postflop, the first answer had nothing to call (a bet after his check)",
     (PARITY_R1, 8), "Wren", (1, 0), (1, "villain_raise")),
]


@pytest.mark.parametrize("why, src, name, hit, row", LEFT_OUT, ids=[g[0] for g in LEFT_OUT])
def test_condition_leaves_a_row_out(why, src, name, hit, row):
    seq = hand(*src)
    rows = table(seq, name, hit)
    assert rows, "the hit has Faced Next rows"
    assert row not in rows
