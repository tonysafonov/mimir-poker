"""Synthetic GG blind scenarios from the second Hand2Note comparison.

Regular posts override the header. Even a shove above 500 bb leaves the
agreed blind unchanged. The sequence and all stored bb results use it.
"""

from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path

import pytest

from app.api.import_hands import insert_parsed_hand
from app.h2n.sequence import build_sequence
from app.money import big_blind_unit
from app.parsers.ggpoker import parse_hand_history

FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r2.txt"


def _hands() -> dict[str, str]:
    out = {}
    for chunk in re.split(r"\n(?=Poker Hand #)", FIXTURE.read_text(encoding="utf-8")):
        chunk = chunk.strip()
        m = re.match(r"Poker Hand #(\w+)", chunk)
        if m:
            out[m.group(1)] = chunk
    return out


HANDS = _hands()

# hand id -> (H2N bb, hero won_bb, hero won_ev_bb), from the posts and Hero’s folded blinds
EXPECTED = {
    # header and posted BB agree on $0.05; all three shoves exceed 500 bb
    "RC9600000105": ("0.05", -1.0, -1.0),
    "RC9600000202": ("0.05", -1.0, -1.0),
    "RC9600000203": ("0.05", -0.4, -0.4),   # hero is the SB
    # corrupted BB post ($2.1 at $0.05/$0.1): Hand2Note's bb is the post
    "RC9600000204": ("2.1", 0.0, 0.0),
    # SB posts $0.15, BB $0.2 at $0.05/$0.1: BB = post, then 2x SB
    "RC9600000205": ("0.3", 0.0, 0.0),
}


@pytest.mark.parametrize("hand_id", sorted(EXPECTED))
def test_main_blind_matches_h2n(hand_id):
    parsed = parse_hand_history(HANDS[hand_id])
    assert big_blind_unit(parsed) == Decimal(EXPECTED[hand_id][0])


@pytest.mark.parametrize("hand_id", sorted(EXPECTED))
def test_sequence_uses_main_blind(hand_id):
    seq = build_sequence(parse_hand_history(HANDS[hand_id]))
    assert seq.bb == pytest.approx(float(EXPECTED[hand_id][0]))


# The bb money columns divide by the main blind, stored as hands.bb_amount (other
# views turn them back into dollars with it). For the three deep all-in hands the GG
# parser used to drop the agreed header + posted BB; fixed in parity round 3 (see
# test_h2n_parity_r3.py).
@pytest.mark.parametrize("hand_id", sorted(EXPECTED))
def test_won_bb_uses_main_blind(db, hand_id):
    insert_parsed_hand(db, parse_hand_history(HANDS[hand_id]))
    won_bb, ev_bb = db.execute(
        "SELECT CAST(hp.won_bb AS DOUBLE), CAST(hp.all_in_ev_bb AS DOUBLE) "
        "FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username = 'Hero'").fetchone()
    _, exp_won, exp_ev = EXPECTED[hand_id]
    assert won_bb == pytest.approx(exp_won, abs=1e-6)
    assert (ev_bb if ev_bb is not None else won_bb) == pytest.approx(exp_ev, abs=1e-6)


def test_blind_posted_all_in_does_not_override():
    # Both blind posters all-in by posting: the header BB stays.
    text = (HANDS["RC9600000205"]
            .replace("Seat 2: Maple ($15 in chips)", "Seat 2: Maple ($0.15 in chips)")
            .replace("Seat 3: Pine ($15 in chips)", "Seat 3: Pine ($0.2 in chips)"))
    assert big_blind_unit(parse_hand_history(text)) == Decimal("0.1")


def test_sb_post_alone_doubles_into_bb():
    # BB post matches the header, SB post is above half of it: BB = 2x SB.
    text = HANDS["RC9600000205"].replace("Pine: posts big blind $0.2",
                                         "Pine: posts big blind $0.1")
    assert big_blind_unit(parse_hand_history(text)) == Decimal("0.3")


def test_other_rooms_posts_matching_the_header_keep_it():
    # Every room uses the posted blinds (test_money_rooms.py); posts equal to the header
    # leave the parser's big blind
    from app.parsers import pokerstars
    path = Path(__file__).parent / "fixtures" / "pokerstars" / "basic.txt"
    for hand in pokerstars.split_hands(path.read_text(errors="replace")):
        parsed = pokerstars.parse_hand_history(hand)
        assert big_blind_unit(parsed) == parsed.bb_amount


@pytest.mark.parametrize("hand_id", sorted(EXPECTED))
def test_bb_columns_convert_back_to_dollars(db, hand_id):
    # Hands list / graph / sessions compute dollars as won_bb * hands.bb_amount.
    insert_parsed_hand(db, parse_hand_history(HANDS[hand_id]))
    rows = db.execute(
        "SELECT CAST(hp.won AS DOUBLE), CAST(hp.won_bb AS DOUBLE) * h.bb_amount "
        "FROM hand_players hp JOIN hands h ON h.id = hp.hand_id").fetchall()
    for won, back in rows:
        assert back == pytest.approx(won, abs=0.005)
