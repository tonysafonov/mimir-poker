"""Mimir Poker decision rules, including the measured action index and stored bits."""

import pytest

from app.h2n import compute_h2n, compute_player_bits, preflop_signature
from app.h2n.definitions import COMPILED
from app.h2n.matcher import compile_def, evaluate_code, gate
from app.h2n.rows import has_bit
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import NO_REOPEN, P_CALL, P_FR, P_RAISE, P_TB, build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh


def hand(script, **stacks):
    order = ["BTN", "SB", "BB"] + (["UTG"] if "UTG" in script else [])
    parsed = parse_hand_history(hh(order, script, stacks=stacks))
    seq = build_sequence(parsed)
    assert seq.reject is None
    return seq


def expect(seq, name, line, code, hit=None):
    d = compile_def(line)
    p = seq.index[name]
    assert evaluate_code(d, seq, p) == (code, hit), line
    if code:
        assert gate(d, seq, p), line


def check_flop_bits(seq, name):
    p = seq.index[name]
    _, _, opp, case = compute_player_bits(seq, p)
    for suffix in ("B", "C", "R", "BR", "ANY"):
        key = f"E_FLOP_{suffix}"
        code, _ = evaluate_code(COMPILED[key], seq, p)
        assert (has_bit(opp, key), has_bit(case, key)) == (code != 0, code == 3), key


def test_short_raise_leaves_only_fold_and_call_for_the_bettor_and_caller():
    seq = hand("BTN C, SB C, BB X | SB B10, BB C, BTN R12, SB C, BB F", BTN=13)
    for s in (seq, decode_sequence(encode_sequence(seq))):
        for i, name in ((3, "SB"), (4, "BB")):
            act = s.streets[1][i]
            assert act.to_call == 2 and act.has(P_CALL) and act.has(NO_REOPEN)
            assert not act.has(P_RAISE | P_FR | P_TB)
            expect(s, name, "flop: H:R[last]", 0)
            expect(s, name, "flop: H:C[last,amt=2-2]", 3 if name == "SB" else 1, (1, i))
            expect(s, name, "flop: H:F[last]", 1 if name == "SB" else 3, (1, i))
            check_flop_bits(s, name)
        expect(s, "SB", "flop: H:R", 0)
        expect(s, "BB", "flop: H:R", 1, (1, 1))


@pytest.mark.parametrize("total,reopens", [(19.99, False), (20, True), (21, True)])
def test_short_raises_add_up_from_each_players_own_last_action(total, reopens):
    # SB last acted at 10, UTG at 14. The full raise size is still 10.
    seq = hand("UTG C, BTN C, SB C, BB X | "
               f"SB B10, BB R14, UTG C, BTN R{total}, SB C, UTG C", BB=15, BTN=total + 1)
    sb, utg = seq.streets[1][-2:]
    assert sb.has(P_RAISE) == reopens
    assert sb.has(NO_REOPEN) != reopens
    assert utg.has(NO_REOPEN) and not utg.has(P_RAISE)
    expect(seq, "SB", "flop: H:R[last]", int(reopens), (1, 4) if reopens else None)
    expect(seq, "UTG", "flop: H:R[last]", 0)
    check_flop_bits(seq, "SB")


def test_short_open_closes_three_bet_only_for_the_limper_and_changes_cache_key():
    signatures = []
    for amount, reopens in ((1.5, False), (2, True)):
        parsed = parse_hand_history(hh(["BTN", "SB", "BB"],
                                        f"BTN C, SB R{amount}, BB C, BTN F", stacks={"SB": amount}))
        seq = build_sequence(parsed)
        signatures.append(preflop_signature(seq))
        expect(seq, "BB", "pre: H:R[3b]", 1, (0, 2))
        expect(seq, "BTN", "pre: H:R[3b]", int(reopens), (0, 3) if reopens else None)
        assert seq.streets[0][-1].has(P_TB) == reopens
        columns = compute_h2n(parsed)
        assert columns == compute_h2n(parsed, use_cache=False)
        assert has_bit(columns["BTN"]["h2n_pre_opp"], "P07") == reopens
    assert signatures[0] != signatures[1]


def test_recorded_raise_cannot_supply_its_own_missing_opportunity():
    seq = hand("BTN C, SB R1.5, BB C, BTN R4, BB F", SB=1.5)
    assert seq.streets[0][3].has(NO_REOPEN)
    expect(seq, "BTN", "pre: H:R[3b]", 0)
    expect(seq, "BTN", "pre: H:R[last]", 0)


def test_free_blind_option_then_check_raise_are_separate_decisions():
    seq = hand("BTN C, SB F, BB X | BB X, BTN B10, BB R20, BTN C")
    expect(seq, "BB", "pre: H:R[fr]", 1, (0, 2))
    expect(seq, "BB", "pre: H:X", 3, (0, 2))
    for action in "FCB":
        expect(seq, "BB", f"pre: H:{action}", 0)
    expect(seq, "BB", "flop: H:B", 1, (1, 0))
    expect(seq, "BB", "flop: H:X > V:B > H:X", 0)
    expect(seq, "BB", "flop: H:X > V:B > H:R[fr]", 3, (1, 2))
    check_flop_bits(seq, "BB")


@pytest.mark.parametrize("street,script", [
    ("pre", "BTN C, SB F, BB F"),
    ("flop", "BTN C, SB F, BB X | BB F"),
])
def test_free_fold_does_not_create_a_decision_or_invalidate_the_hand(street, script):
    seq = hand(script)
    for action in "FXCBR":
        expect(seq, "BB", f"{street}: H:{action}", 0)
    expect(seq, "BTN", "pre: H:C", 3, (0, 0))
    check_flop_bits(seq, "BB")


@pytest.mark.parametrize("left,reply,price", [
    (4, "F", 4), (4, "C", 4), (15, "F", 10), (15, "C", 10), (15, "R15", 10),
])
def test_measured_call_uses_the_effective_price_for_every_response(left, reply, price):
    seq = hand(f"BTN C, SB F, BB X | BB B10, BTN {reply}", BTN=left + 1)
    expect(seq, "BTN", f"flop: H:C[amt={price}-{price}]", 3 if reply == "C" else 1, (1, 1))
    expect(seq, "BTN", f"flop: H:C[amt={price + 1}-]", 0)
    if left == 4:
        expect(seq, "BTN", "flop: H:R", 0)
    check_flop_bits(seq, "BTN")


def test_only_opponent_is_all_in():
    seq = hand("BTN C, SB F, BB X | BB B10, BTN F", BB=11)
    expect(seq, "BTN", "flop: H:R", 0)
    expect(seq, "BTN", "flop: H:C", 1, (1, 1))
    expect(seq, "BTN", "flop: H:F", 3, (1, 1))
    check_flop_bits(seq, "BTN")
