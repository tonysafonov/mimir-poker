"""Spot key tables of app.reports.spots: the row ranks, the display order inside each key
group, and the rows a split lists after a context."""

from __future__ import annotations

import random

from app.reports import spots
from app.reports import split as split_mod
from app.reports.spotkit import keys


def test_action_ranks_are_fixed():
    # the candidate lists sort by them and hp_row_facts nf / fpot index those lists: never reorder
    assert spots.ACTION_RANK["fold_vs_raise"] == 0
    assert spots.ACTION_RANK["limp_raise"] == 18
    assert spots.ACTION_RANK["all_fold"] == 19
    assert spots.ACTION_RANK["villain_open_call"] == 32
    assert spots.ACTION_RANK["unopened"] == 33
    assert spots.ACTION_RANK["open_complete"] == 43
    assert spots.ACTION_RANK["fold_vs_limp"] == 44
    assert spots.ACTION_RANK["raise_vs_sb_complete"] == 50
    assert sorted(spots.ACTION_RANK.values()) == list(range(51))
    assert list(spots.ACTION_ORDER) == sorted(spots.ACTION_RANK, key=spots.ACTION_RANK.get)


def test_each_group_is_listed_in_its_display_order():
    """The Next Actions / Faced Next splits sort their rows by street, then by `ACTION_RANK`
    (`split._sort_key`): inside each key group that gives the group's display order."""
    rng = random.Random(7)
    assert keys.NEXT_DISPLAY[:3] == ("fold_vs_raise", "call_vs_raise", "raise_vs_raise")
    assert keys.NEXT_DISPLAY[-3:] == ("limp_fold", "limp_call", "limp_raise")
    assert keys.ANSWER_DISPLAY[0] == "all_fold" and keys.ANSWER_DISPLAY[-1] == "villain_open_call"
    assert keys.START_DISPLAY == tuple(spots.FACED_START)
    for group in (keys.NEXT_DISPLAY, keys.ANSWER_DISPLAY, keys.START_DISPLAY):
        rows = [(0, k) for k in group]
        rng.shuffle(rows)
        assert [k for _s, k in sorted(rows, key=split_mod._sort_key)] == list(group)


def test_split_rows_follow_the_action_rank_on_each_street():
    for ctx in (spots.START, spots.row_ctx("P01"), spots.row_ctx("C01"),
                spots.next_spot(spots.row_ctx("P01"), 1, "bet_vs_call")):
        for cands in (spots.next_candidates(ctx), spots.faced_candidates(ctx)):
            assert cands == sorted(cands, key=split_mod._sort_key)


def test_hero_lists_stay_within_the_stored_facts_width():
    # nf holds 2 bits per candidate in a UBIGINT: at most 32 Next + Faced rows
    for street in range(4):
        ctx = spots.SpotCtx(side="hero", street=street)
        assert len(spots.next_candidates(ctx)) + len(spots.faced_candidates(ctx)) <= 32


def test_spot_names_follow_the_betting():
    start = spots.START
    assert spots.next_spot(start, 0, "fold_vs_raise").name == "Fold vs. Raise, Preflop"
    p01 = spots.row_ctx("P01")
    assert p01.name == "Raise 1st In"
    assert spots.next_spot(p01, 0, "fold_vs_raise").name == "Fold to 3-Bet"
    assert spots.faced_spot(p01, 0, "villain_raise").name == "Villain 3-Bet"
    cbet = spots.next_spot(p01, 1, "bet_vs_call")
    assert cbet.name == "Continuation Bet"
    assert spots.next_spot(cbet, 2, "bet_vs_call").name == "2nd Barrel"
    assert spots.faced_spot(cbet, 1, "villain_raise").name == "Raise Continuation Bet"
