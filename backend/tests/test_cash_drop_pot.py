"""The GG "Cash Drop to Pot" amount is in the pot of the action sequence (side-by-side
2026-11-01).

Hand2Note 4.1.261 counts the cash drop, with the dead blinds and antes, in every pot it shows
from the start of the hand: the pot before an action, the preflop total pot at the first
action, the Reports' Average Pot Size ((effective pot before the action + its effective
amount) / main blind) and the bet sizes in % of the pot (amount / effective pot before the
action); H2N-COMPATIBLE-STATS.md 7.2.
"""

from __future__ import annotations

import pytest

from app.api.general_popup import _street_pots
from app.h2n import compute_h2n, hand_rejection
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history
from app.popup_records import _amount_units, _street_states, pot_at_bb

_HEAD = """Poker Hand #RC9600000603: Hold'em No Limit ($0.05/$0.1) - 2024/04/19 12:03:00
Table 'RushAndCashSample603' 6-max Seat #1 is the button
Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
Seat 4: UTGp ($10 in chips)
"""
_BODY = """SBp: posts small blind $0.05
BBp: posts big blind $0.1
*** HOLE CARDS ***
UTGp: raises $0.15 to $0.25
BTNp: calls $0.25
SBp: folds
BBp: calls $0.15
*** FLOP *** [2c 7d Kh]
BBp: checks
UTGp: bets $0.9
BTNp: folds
BBp: folds
Uncalled bet ($0.9) returned to UTGp
*** SHOWDOWN ***
UTGp collected $1.71 from pot
*** SUMMARY ***
Total pot $1.8 | Rake $0.09 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Board [2c 7d Kh]
Seat 1: BTNp (button) folded on the Flop
Seat 2: SBp (small blind) folded before Flop
Seat 3: BBp (big blind) folded on the Flop
Seat 4: UTGp collected ($1.71)
"""
DROP_HAND = _HEAD + "Cash Drop to Pot : total $1\n" + _BODY
# The same hand without the drop (the summary's total and collected amounts follow).
PLAIN_HAND = (_HEAD + _BODY).replace("$1.71", "$0.76").replace("Total pot $1.8", "Total pot $0.8") \
    .replace("Rake $0.09", "Rake $0.04")


def _seq(text: str):
    parsed = parse_hand_history(text)
    return parsed, build_sequence(parsed)


def test_pot_starts_with_the_cash_drop():
    parsed, seq = _seq(DROP_HAND)
    assert float(parsed.cash_drop_received) == 1.0
    utg = seq.streets[0][0]
    assert utg.name == "UTGp"
    # drop + small blind + big blind before the first voluntary action
    assert utg.pot == pytest.approx(1.15)
    # flop: drop + 3 x 0.25 + the small blind of 0.05 = 1.80
    assert seq.streets[1][0].pot == pytest.approx(1.80)
    # everything put in, the uncalled flop bet included
    assert seq.pot_total == pytest.approx(2.70)


def test_no_drop_leaves_the_pot_as_it_was():
    _parsed, seq = _seq(PLAIN_HAND)
    assert seq.streets[0][0].pot == pytest.approx(0.15)
    assert seq.streets[1][0].pot == pytest.approx(0.80)
    assert seq.pot_total == pytest.approx(1.70)


def test_average_pot_size_reads_the_drop():
    # Pot size with a hit action: (effective pot before the action + its effective amount) / main blind.
    parsed, seq = _seq(DROP_HAND)
    assert pot_at_bb(seq, (0, 0)) == pytest.approx((1.15 + 0.25) / 0.1)
    # the stored hand-start fact the Reports' Next Actions rows average
    assert compute_h2n(parsed)["UTGp"]["h2n_first_pot"] == pytest.approx(14.0)
    _p, plain = _seq(PLAIN_HAND)
    assert pot_at_bb(plain, (0, 0)) == pytest.approx(4.0)


def test_bet_size_in_pot_reads_the_drop():
    # UTG bets 0.90 into 1.80 (drop included): half the pot, not 1.125 x the 0.80 without it.
    _parsed, seq = _seq(DROP_HAND)
    bet = seq.streets[1][1]
    assert bet.name == "UTGp"
    st = _street_states(seq, 1, 1)[1]
    assert _amount_units(bet, st, "pot", None) == pytest.approx(0.5)
    _p, plain = _seq(PLAIN_HAND)
    st = _street_states(plain, 1, 1)[1]
    assert _amount_units(plain.streets[1][1], st, "pot", None) == pytest.approx(1.125)


def test_hands_list_street_pot_reads_the_drop():
    # Total pot at the first action of the flop: the bank carried from preflop, drop included.
    parsed, seq = _seq(DROP_HAND)
    assert _street_pots(parsed, seq)[1] == pytest.approx(1.80)


def test_sequence_codec_keeps_the_drop_and_the_hand_is_valid():
    parsed, seq = _seq(DROP_HAND)
    back = decode_sequence(encode_sequence(seq))
    assert back is not None
    assert back.pot_total == pytest.approx(seq.pot_total)
    assert back.streets[0][0].pot == pytest.approx(1.15)
    # the paid-in check counts the drop once: 1.71 collected out of 2.70 - 0.90 returned
    assert hand_rejection(parsed, seq) is None
