"""Bet-size buckets and alternative action types: behaviour examples.

The bucket table (labels, bounds, units, storage bit), what counts as a case or an opportunity
of a bucket, and the alternative action types of a decision (postflop, preflop and a player's
first preflop decision). Hands are small synthetic action sequences in big blinds (bb = 1).
"""

from __future__ import annotations

from dataclasses import replace
from fractions import Fraction

import pytest

from app.h2n.first import START_ALTERNATIVES, group_keys, start_code
from app.h2n.sequence import (
    BET, CALL, CHECK, FOLD, P_BET, P_CALL, P_CHECK, P_RAISE, RAISE, VPIP, Act, HandSeq,
)
from app.popup_flow import alternatives
from app.popup_records import (
    _BUCKET_BY_ID, _BUCKETS, POST_BUCKETS, PRE_BUCKETS, _count_mask, buckets_for,
    FILTER_BUCKETS, _size_hits, hit_sizes, size_masks,
)

DEEP = 1000.0
UNOPENED = P_CHECK | P_BET      # postflop, nothing to call
FACING = P_CALL | P_RAISE       # facing a bet, a raise or the big blind
OPTION = P_CHECK | P_RAISE      # big blind's option preflop


def act(street, idx, actor, typ, flags, inc, to, pot, to_call, behind, raw=None):
    raw = typ if raw is None else raw
    if raw >= CALL:
        flags |= VPIP
    a = Act(street, idx, actor, f"p{actor}", raw, typ, flags, "BTN", inc, to, 1.0, pot,
            to_call, behind, False)
    a.amt_bb = to if typ in (BET, RAISE) else inc
    return a


def sizes(street, acts):
    """Bucket hits of the last action of a one-street sequence: [(id, is case)]."""
    seq = HandSeq([f"p{i}" for i in range(4)], ["BTN"] * 4, 1.0)
    seq.streets[street] = acts
    return list(hit_sizes(seq, (street, len(acts) - 1), street == 0))


def masks(street, acts):
    return size_masks(tuple(sizes(street, acts)))


def bet(x, pot=1.0, behind=DEEP, street=1):
    return [act(street, 0, 0, BET, UNOPENED, x, x, pot, 0.0, behind)]


def facing_bet(b, typ, to=0.0, behind=DEEP):
    inc = {FOLD: 0.0, CALL: b}.get(typ, to)
    return [act(1, 0, 1, BET, UNOPENED, b, b, 1.0, 0.0, DEEP),
            act(1, 1, 0, typ, FACING, inc, inc, 1.0 + b, b, behind)]


def open_raise(to, behind=DEEP):
    return [act(0, 0, 0, RAISE, FACING, to, to, 1.5, 1.0, behind)]


# ── the table ────────────────────────────────────────────────────────────


@pytest.mark.parametrize("include_lo", [True, False])
@pytest.mark.parametrize("include_hi", [True, False])
def test_case_and_reachable_interval_use_the_same_edges(include_lo, include_hi):
    b = replace(_BUCKET_BY_ID["bet_35_50"], lo=0.4, hi=0.6,
                include_lo=include_lo, include_hi=include_hi)
    r = b.exact_range
    lo, hi = Fraction(2, 5), Fraction(3, 5)
    delta = Fraction(1, 10**9)
    assert r.holds(lo) is include_lo
    assert r.holds(hi) is include_hi
    assert r.holds(lo + delta) and r.holds(hi - delta)
    assert not r.holds(lo - delta) and not r.holds(hi + delta)
    assert r.touches((lo - delta, lo)) is include_lo
    assert r.touches((hi, hi + delta)) is include_hi
    assert r.touches((lo, lo)) is include_lo
    assert r.touches((hi, hi)) is include_hi
    assert r.touches((lo, hi))
    assert not r.touches(None) and not r.holds(None)


def cases(street, acts):
    return [k for k, case in sizes(street, acts) if case]


PRICES = ["le_35", "35_50", "50_70", "70_100", "100_150", "gt_150"]


def test_storage_is_independent_of_listing_order():
    assert [b.id for b in _BUCKETS[:6]] == ["bet_" + k for k in reversed(PRICES)]
    assert [b.id for b in _BUCKETS[15:19]] == [
        "pre_open_2bb", "pre_open_2_25bb", "pre_open_25_3bb", "pre_open_gt_3bb"]
    assert len(PRE_BUCKETS) == 9 and len(POST_BUCKETS) == 22
    assert size_masks((("fold_vs_gt_150", True), ("call_vs_gt_150", False))) == (1 << 30, 1 << 24)
    assert size_masks((b.id, True) for b in _BUCKETS) == ((1 << 31) - 1, 0)
    assert [b.id for b in buckets_for(False, {BET})] == ["bet_" + k for k in PRICES]
    assert [b.id for b in buckets_for(False, {CALL, FOLD})] == [
        a + "_vs_" + k for k in PRICES for a in ("call", "fold")]
    assert buckets_for(False, {CHECK}) == ()
    assert buckets_for(True, {BET, CALL, FOLD, CHECK}) == ()
    with pytest.raises(KeyError):
        size_masks((("bet_40_60", True),))  # old filter, no storage bit


@pytest.mark.parametrize("pre, kind, units", [
    (False, BET, "pot"), (False, CALL, "pot"), (False, FOLD, "pot"),
    (False, RAISE, "prev"), (True, RAISE, "prev"), (True, RAISE, "bb"),
])
def test_each_shared_edge_has_one_owner(pre, kind, units):
    group = [b for b in buckets_for(pre, [kind]) if b.units == units]
    for left, right in zip(group, group[1:]):
        assert left.hi == right.lo
        assert left.include_hi and not right.include_lo
        edge = Fraction(str(right.lo))
        delta = Fraction(1, 10**6)
        for x, expected in [(edge, left), (edge + delta, right)]:
            assert [b for b in group if b.exact_range.holds(x)] == [expected]
            assert [b for b in group if b.stored_range.holds(float(x))] == [expected]


@pytest.mark.parametrize("price,expected", [
    (.01, "le_35"), (.35, "le_35"), (.350001, "35_50"), (.5, "35_50"),
    (.500001, "50_70"), (.7, "50_70"), (.700001, "70_100"), (1, "70_100"),
    (1.000001, "100_150"), (1.5, "100_150"), (1.500001, "gt_150"),
])
def test_same_price_for_bettor_and_responder(price, expected):
    assert cases(1, bet(100 * price, pot=100)) == ["bet_" + expected]
    assert cases(1, facing_bet(price, CALL)) == ["call_vs_" + expected]
    assert cases(1, facing_bet(price, FOLD)) == ["fold_vs_" + expected]
    assert dict(sizes(1, facing_bet(price, RAISE, to=4)))["call_vs_" + expected] is False
    assert dict(sizes(1, facing_bet(price, RAISE, to=4)))["fold_vs_" + expected] is False


def test_only_reachable_bet_bands_are_opportunities():
    # Pot 10, stack 5, minimum bet 1. Exactly half pot fits. A chip more does not.
    check = [act(1, 0, 0, CHECK, UNOPENED, 0, 0, 10, 0, 5)]
    assert dict(sizes(1, check)) == {"bet_le_35": False, "bet_35_50": False}
    assert dict(sizes(1, bet(5, pot=10, behind=5))) == {"bet_le_35": False, "bet_35_50": True}
    assert sizes(1, [act(1, 0, 0, CHECK, P_CHECK, 0, 0, 10, 0, 5)]) == []
    assert sizes(1, bet(1, pot=0)) == []
    # Only a short all-in is legal.
    assert sizes(1, bet(.5, pot=10, behind=.5)) == [("bet_le_35", True)]


def test_reaching_an_exact_boundary_is_an_opportunity_of_just_its_owner():
    # Pot 1, only a pot-size all-in possible.
    assert masks(1, bet(1, behind=1)) == (1 << 2, 0)
    assert masks(1, bet(1, behind=1.000001)) == (1 << 2, 1 << 1)


@pytest.mark.parametrize("total,bucket", [
    (2, "pre_open_2bb"), (2.000001, "pre_open_2_25bb"), (2.5, "pre_open_2_25bb"),
    (2.500001, "pre_open_25_3bb"), (3, "pre_open_25_3bb"), (3.000001, "pre_open_gt_3bb"),
])
def test_open_and_isolation_raises_use_only_bb(total, bucket):
    assert cases(0, open_raise(total)) == [bucket]
    limp = act(0, 0, 1, CALL, FACING, 1, 1, 1.5, 1, DEEP)
    isolate = act(0, 1, 0, RAISE, FACING, total, total, 2.5, 1, DEEP)
    assert cases(0, [limp, isolate]) == [bucket]


@pytest.mark.parametrize("total,key", [
    (5, "1_2x"), (6, "1_2x"), (6.000001, "2_3x"), (9, "2_3x"),
    (10.5, "3_35x"), (12, "35_4x"), (12.000001, "gt_4x"),
])
def test_squeeze_uses_the_original_raise_to_after_a_discounted_call(total, key):
    # SB has posted half a blind and adds 2.5 to call 3. The price stays 3.
    acts = [act(0, 0, 1, RAISE, FACING, 3, 3, 1.5, 1, DEEP),
            act(0, 1, 2, CALL, FACING, 2.5, 3, 4.5, 2.5, DEEP),
            act(0, 2, 0, RAISE, FACING, total - 1, total, 7, 2, DEEP)]
    assert cases(0, acts) == ["pre_reraise_" + key]


def test_multiway_call_faces_the_bet_before_the_pot_grew():
    acts = [act(1, 0, 1, BET, UNOPENED, 5, 5, 10, 0, DEEP),
            act(1, 1, 2, CALL, FACING, 5, 5, 15, 5, DEEP),
            act(1, 2, 0, CALL, FACING, 5, 5, 20, 5, DEEP)]
    assert cases(1, acts) == ["call_vs_35_50"]


@pytest.mark.parametrize("total,key", [
    (2, "1_2x"), (2.000001, "2_3x"), (3, "2_3x"), (3.000001, "3_4x"),
    (4, "3_4x"), (4.000001, "gt_4x"),
])
def test_postflop_raise_bands(total, key):
    assert cases(1, facing_bet(1, RAISE, to=total)) == ["raise_" + key]


def test_raises_leaving_at_most_one_and_a_half_blinds_only_keep_opportunities():
    assert dict(sizes(0, open_raise(2.5, behind=2.5))) == {
        "pre_open_2bb": False, "pre_open_2_25bb": False}
    for behind in (2, 3.5, 3.500001):
        got = dict(sizes(1, facing_bet(1, RAISE, to=2, behind=behind)))
        assert got["raise_1_2x"] == (behind > 3.5)


def test_big_blind_option_and_action_that_does_not_reopen():
    acts = [act(0, 0, 1, CALL, FACING, 1, 1, 1.5, 1, DEEP),
            act(0, 1, 0, CHECK, OPTION, 0, 1, 2.5, 0, 1)]
    assert sizes(0, acts) == [("pre_open_2bb", False)]
    acts = [act(0, 0, 1, RAISE, FACING, 2, 2, 1.5, 1, DEEP),
            act(0, 1, 0, CALL, P_CALL, 2, 2, 3.5, 2, DEEP)]
    assert sizes(0, acts) == []


def test_saved_filters_keep_their_old_price_and_stack_conditions():
    seq = HandSeq(["p0", "p1"], ["BTN", "BB"], 1.0)
    old = FILTER_BUCKETS["bet_40_60"]
    for price, stack, hit in [(.4, 2, True), (.6, 2, False), (.4, 1, None)]:
        seq.streets[1] = bet(price * 10, pot=10, behind=stack * 10)
        assert dict(_size_hits(seq, (1, 0), (old,))).get(old.id) is hit
    assert len(FILTER_BUCKETS) == len(_BUCKETS) + 21


# ── alternatives ────────────────────────────────────────────────────────


def test_postflop_alternatives():
    """Postflop: bet and check offer each other; fold, call and raise offer the other two."""
    assert {t: alternatives(t, 1) for t in (FOLD, CHECK, CALL, BET, RAISE)} == {
        FOLD: (CALL, RAISE), CHECK: (BET,), CALL: (FOLD, RAISE), BET: (CHECK,),
        RAISE: (FOLD, CALL)}
    assert alternatives(RAISE, 3) == alternatives(RAISE, 2) == (FOLD, CALL)


def test_preflop_alternatives():
    """Preflop a check offers a raise, and a raise also offers a check (big blind option)."""
    assert {t: alternatives(t, 0) for t in (FOLD, CHECK, CALL, BET, RAISE)} == {
        FOLD: (CALL, RAISE), CHECK: (RAISE,), CALL: (FOLD, RAISE), BET: (CHECK,),
        RAISE: (FOLD, CALL, CHECK)}


def test_unknown_type_has_no_alternatives():
    """A type outside fold..raise has none; streets other than preflop read the postflop table."""
    assert alternatives(7, 1) == () and alternatives(-1, 0) == ()
    assert alternatives(CHECK, 4) == (BET,)


def test_first_decision_alternatives_match_preflop():
    """A first preflop decision offers the preflop alternatives, in the same order."""
    assert {t: tuple(v) for t, v in START_ALTERNATIVES.items()} == {
        RAISE: (FOLD, CALL, CHECK), CALL: (FOLD, RAISE), FOLD: (CALL, RAISE),
        CHECK: (RAISE,), BET: (CHECK,)}


def test_first_decision_rows():
    """Hand-start rows of a first raise: raise, then fold, call, check in that order."""
    assert list(group_keys("plain", RAISE).items()) == [
        ("raise", RAISE), ("fold", FOLD), ("call", CALL), ("check", CHECK)]
    assert list(group_keys("plain", CHECK).items()) == [("check", CHECK), ("raise", RAISE)]


def test_first_decision_codes():
    """Own type is a case (3); a possible alternative an opportunity (1); others 0."""
    with_raise = (1 << FOLD) | (1 << CALL) | (1 << RAISE)
    without_raise = (1 << FOLD) | (1 << CALL)
    assert start_code("plain", CALL, with_raise, "call") == 3
    assert start_code("plain", CALL, with_raise, "raise") == 1
    assert start_code("plain", CALL, without_raise, "raise") == 0
    assert start_code("plain", CALL, with_raise, "check") == 0
    assert start_code("plain", FOLD, with_raise, "call") == 1


def test_next_decision_mask_counts_possible_alternatives():
    """The next decision's mask: its own type plus each alternative that was possible."""
    def mask(street, typ, flags):
        return _count_mask(act(street, 0, 0, typ, flags, 0.0, 0.0, 1.0, 0.0, 10.0))
    assert mask(1, CHECK, UNOPENED) == (CHECK, (1 << CHECK) | (1 << BET))
    assert mask(0, CHECK, OPTION) == (CHECK, (1 << CHECK) | (1 << RAISE))
    assert mask(1, FOLD, FACING) == (FOLD, (1 << FOLD) | (1 << CALL) | (1 << RAISE))
    assert mask(0, CALL, P_CALL) == (CALL, (1 << CALL) | (1 << FOLD))
