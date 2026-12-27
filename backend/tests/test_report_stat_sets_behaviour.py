"""Behaviour of the report stat sets: which stats a Reports page (and a split row) shows for a
page context, how they are grouped, and the bet level a Next Actions / Faced Next step gives
its page.

Example-based, public functions only (`recipe`, `recipe_ids`, `next_level`, `Category`,
`COMMON`). The headline groups are read by position (first, second, third), whatever their
names, so the tests describe the layout and not the spelling of the group names.
"""

from __future__ import annotations

import re
from dataclasses import replace

from app.reports.stat_sets import COMMON, Category, next_level, recipe, recipe_ids

FOLD, CHECK, CALL, BET, RAISE = 0, 1, 2, 3, 4
SAMPLE = ["hands", "opps", "stat_value"]
CONTEXT = ["avg_pot", "won_hand", "ev_bb100"]
RESULTS = ["wwsf", "wtsd", "wsd", "dispersion", "won_ev_bb", "won", "won_ev"]
DETAIL = ["hits1000", *RESULTS]


def hero(*types, street=0, level=None) -> Category:
    return Category(side="hero", types=frozenset(types), street=street, level=level,
                    at_start=False)


def villain(*types, street=0) -> Category:
    return Category(side="villain", types=frozenset(types), street=street, at_start=False)


def layout(cat: Category, report_type=None) -> tuple[list[list[str]], list[str]]:
    """(headline groups in order, grid) of a category's recipe. Headline groups are every
    group but "grid"; their names end in 1, 2, 3 and give the order."""
    items = recipe(cat, report_type)
    names = sorted({g for _i, g in items if g != "grid"}, key=lambda g: g[-1])
    return [[i for i, g in items if g == n] for n in names], [i for i, g in items if g == "grid"]


# ── shape of every recipe ─────────────────────────────────────────────


def test_group_names_are_three_numbered_headlines_and_the_grid():
    """Every stat is in one of three numbered headline groups (one shared name, ending in 1, 2
    or 3) or in the grid; the headline groups come first, the grid last."""
    cats = [Category(), Category(kind="session"), Category(kind="opponent"),
            Category(kind="hand_value", street=1, at_start=False),
            Category(kind="allin", side="hero", street=0, at_start=False),
            hero(RAISE, level=2), hero(CALL), hero(CHECK, street=1), hero(FOLD), hero(CALL, RAISE),
            villain(BET, street=1), villain(CHECK, street=1)]
    prefixes = set()
    for c in cats:
        items = recipe(c)
        groups = [g for _i, g in items]
        for g in groups:
            if g != "grid":
                m = re.fullmatch(r"([a-z]+)([123])", g)
                assert m, g
                prefixes.add(m.group(1))
        first_grid = groups.index("grid")
        assert all(g == "grid" for g in groups[first_grid:]), c
        digits = [g[-1] for g in groups[:first_grid]]
        assert digits == sorted(digits), c
    assert len(prefixes) == 1


def test_recipes_have_no_duplicate_stats_and_fresh_lists():
    """No stat appears twice in a recipe, and each call returns a new list (callers extend it)."""
    c = hero(RAISE, street=1, level=1)
    a = recipe(c)
    assert len(recipe_ids(c)) == len(set(recipe_ids(c)))
    a.append(("x", "grid"))
    assert ("x", "grid") not in recipe(c)


def test_common_row_constant():
    """The shared metrics span both the pot summary and the outcome detail."""
    assert list(COMMON) == CONTEXT + RESULTS


# ── the default (hand start) recipe ──────────────────────────────────


def test_default_recipe_at_hand_start():
    """Compare rates beside sample size, then preflop choices, then monetary totals."""
    heads, grid = layout(Category())
    assert heads == [["hands", "bb100", "ev_bb100"], ["vpip", "pfr", "threebet"], ["won", "won_ev"]]
    assert grid == ["ag", "wwsf", "wtsd", "wsd", "won_nsd_bb100", "dispersion",
                    "hands_h", "ev_h", "rake_bb100", "rake", "rakeback", "bonus"]


def test_default_recipe_in_a_split_has_no_bonus():
    """Any report type (a split row) drops Bonus; nothing else changes."""
    for rt in ("positions", "tables", "players", "tournaments"):
        ids = recipe_ids(Category(), rt)
        assert "bonus" not in ids
        assert ids == [i for i in recipe_ids(Category()) if i != "bonus"]


def test_default_recipe_after_the_hand_start_adds_average_pot():
    """When the hit is not the hand start (e.g. a hand-result step), Average Pot Size ends the
    grid."""
    c = Category(street=4, at_start=False)
    assert recipe_ids(c)[-1] == "avg_pot"
    assert "avg_pot" not in recipe_ids(Category())


def test_multi_player_target_has_no_per_hour_stats():
    """No shared clock across players. The headline comparisons still apply."""
    heads, grid = layout(Category())
    multi_heads, multi_grid = layout(Category(multi=True))
    assert multi_heads == heads
    assert multi_grid == [key for key in grid if key not in ("hands_h", "ev_h")]


def test_opponent_recipe():
    """Keep winnings from the user apart from all-in adjustments over the full sample."""
    heads, grid = layout(Category(kind="opponent"))
    assert heads == [["hands", "won_from_user"], ["vpip", "pfr", "threebet"],
                     ["ag", "wwsf", "wtsd", "wsd"]]
    assert grid == ["bb100", "won_nsd_bb100", "ev_diff", "dispersion",
                    "rake_bb100", "rake", "rakeback", "bonus"]
    assert layout(Category(kind="opponent", multi=True)) == (heads, grid)


def test_villain_hit_of_several_types_gets_the_default_recipe():
    """A villain hit that can be more than one kind of action has no recipe of its own: it gets
    the default recipe of a hit after the hand start."""
    assert recipe(villain(FOLD, CALL)) == recipe(Category(street=0, at_start=False))


# ── session and table ─────────────────────────────────────────────────


def test_session_recipe():
    """Compare session volume and pace in separate groups for both game types."""
    heads, grid = layout(Category(kind="session"))
    assert heads == [["hands", "duration"], ["hands_h", "avg_tables"], ["won_bb", "ev_bb100"]]
    play = ["vpip", "pfr", "threebet", "ag", "wwsf", "wtsd", "wsd"]
    assert grid == ["won", "won_ev", *play, "rake_bb100", "rake"]
    heads, grid = layout(Category(kind="session", session="tournament"))
    assert heads == [["tournaments", "duration", "hands"], ["hands_h", "avg_tables"],
                     ["chipev_t", "ev_bb100"]]
    assert grid == ["won", "ev_diff", "won_nsd_bb100", *play]


def test_tournament_overview_and_list_share_performance_measures():
    cat = Category(session="tournament", scope="tournaments")
    rates = ["chipev_t", "ev_bb100", "won_nsd_bb100"]
    detail = ["ag", "wwsf", "wtsd", "wsd", "dispersion"]
    heads, grid = layout(cat)
    assert heads == [["tournaments", "abi", "hands"], ["vpip", "pfr", "threebet"], rates]
    assert grid == [*detail, "bonus"]
    assert layout(cat, "tournaments") == ([], ["hands", "abi", *rates, "threebet", *detail])


def test_table_recipe_in_the_tables_split_drops_average_tables():
    """The table kind shares the session recipe; the Tables split leaves Avg. Tables out."""
    assert recipe(Category(kind="table")) == recipe(Category(kind="session"))
    ids = recipe_ids(Category(kind="table"), "tables")
    assert "avg_tables" not in ids
    assert ids == [i for i in recipe_ids(Category(kind="table")) if i != "avg_tables"]
    assert "avg_tables" in recipe_ids(Category(kind="table"), "players")


# ── hand value and all-in ─────────────────────────────────────────────


def test_situation_recipes_pair_results_by_unit():
    for kind, streets, sample, detail in (
        ("hand_value", (1, 2, 3), ["hands", "opps", "stat_value"], ["wwsf", "wtsd", "wsd"]),
        ("allin", (0, 1, 2, 3), ["hands", "won_hand"], ["wtsd", "wsd"]),
    ):
        for street in streets:
            cat = Category(kind=kind, street=street, at_start=False)
            for session in ("cash", "tournament"):
                heads, grid = layout(replace(cat, session=session))
                results = ["won", "won_ev", "ev_diff"]
                if session == "tournament" and kind == "allin":
                    results.append("chipev_t")
                assert heads == [sample, ["won_bb", "won_ev_bb"], results]
                assert grid == ["dispersion", *detail, "hits1000"]


# ── action pages ─────────────────────────────────────────────────────


def test_every_action_preserves_sample_and_result_groups():
    """The same groups survive changing streets, session type, and the side that acted."""
    for street in range(4):
        for action in (FOLD, CHECK, CALL, BET, RAISE):
            for side in (hero, villain):
                fold = side is hero and action == FOLD
                context = ["avg_pot", "won_bb", "bb100"] if fold else CONTEXT
                for session in ("cash", "tournament"):
                    cat = replace(side(action, street=street), session=session)
                    heads, grid = layout(cat)
                    assert heads[:2] == [SAMPLE, context]
                    tail = ["hits1000", "dispersion", "won"] if fold else DETAIL
                    if session == "tournament" and not fold:
                        tail = [*tail, "chipev_t"]
                    assert grid[-len(tail):] == tail
                    ids = recipe_ids(cat)
                    assert len(ids) == len(set(ids))
                    assert all(":river:" in i for i in ids if street == 3 and ":" in i)


def test_hero_profits_group_only_comparable_units():
    alternatives = {RAISE: ["call_profit"], BET: ["check_profit"], CHECK: ["bet_profit"],
                    CALL: ["raise_profit"], FOLD: ["call_profit", "raise_profit"]}
    for action, other in alternatives.items():
        for street in range(4):
            heads, grid = layout(hero(action, street=street))
            assert heads[2] == ["ap_bbh", *other]
            assert "ap_bbs" in grid
            assert ("ap_weak" in grid) == (street > 0 and action != FOLD)
            assert ("ap_vs_user" in grid) == (action != FOLD)


def test_preflop_aggression_groups_frequency_and_responses():
    heads, grid = layout(hero(RAISE, level=3))
    assert heads == [SAMPLE, CONTEXT, ["ap_bbh", "call_profit"]]
    assert grid == ["faced:preflop:all_fold", "faced:preflop:one_call",
                    "faced:preflop:villain_raise", "faced:preflop:villain_open_4bet",
                    "next:preflop:fold_vs_raise", "next:preflop:call_vs_raise",
                    "next:preflop:raise_vs_raise", "next:flop:check_vs_call",
                    "next:flop:bet_vs_call", "cbet_flop", "barrel2_turn", "barrel3",
                    "ap_vs_user", "ap_bbs", *DETAIL]
    for action in (RAISE, BET):
        for level in (None, 0, 1, 2, 3, 4, 5):
            for street in range(4):
                heads, grid = layout(hero(action, street=street, level=level))
                assert ("four_bet_range" in heads[0]) == (street == 0 and level == 4)
                assert ("faced:preflop:villain_squeeze" in grid) == (street == 0 and level == 2)
                assert ("faced:preflop:villain_open_4bet" in grid) == (street == 0 and level == 3)


def test_bets_follow_remaining_streets():
    heads, grid = layout(hero(BET, street=1))
    assert heads[2] == ["ap_bbh", "check_profit"]
    assert grid == ["faced:flop:all_fold", "faced:flop:one_call", "faced:flop:villain_raise",
                    "next:flop:fold_vs_raise", "next:flop:call_vs_raise", "next:flop:raise_vs_raise",
                    "next:turn:check_vs_call", "next:turn:bet_vs_call", "barrel2_turn", "barrel3",
                    "ap_weak", "ap_vs_user", "ap_bbs", *DETAIL]
    turn = recipe_ids(hero(BET, RAISE, street=2))
    assert "call_profit" in turn and "check_profit" not in turn
    assert not {"cbet_flop", "barrel2_turn", "barrel3"} & set(turn)
    assert "next:river:bet_vs_call" in turn
    river = recipe_ids(hero(BET, street=3))
    assert [i for i in river if i.startswith(("next:", "faced:"))] == [
        "faced:river:all_fold", "faced:river:one_call", "faced:river:villain_raise",
        "next:river:fold_vs_raise", "next:river:call_vs_raise", "next:river:raise_vs_raise"]


def test_checks_show_both_streets_before_profit_breakdowns():
    heads, grid = layout(hero(CHECK, street=1))
    assert heads[2] == ["ap_bbh", "bet_profit"]
    assert grid == ["faced:flop:villain_bet", "faced:flop:villains_check",
                    "faced:turn:villain_bet", "faced:turn:villains_check", "next:turn:check",
                    "next:turn:bet", "ap_weak", "ap_vs_user", "ap_bbs", *DETAIL]
    assert layout(hero(CHECK, street=3))[1] == [
        "faced:river:villain_bet", "faced:river:villains_check",
        "ap_weak", "ap_vs_user", "ap_bbs", *DETAIL]
    assert layout(hero(CHECK))[1][2:6] == [
        "faced:flop:villain_bet", "faced:flop:villains_check", "next:flop:check", "next:flop:bet"]


def test_squeeze_precedes_flop_after_call_of_one_raise():
    heads, grid = layout(hero(CALL, level=2))
    assert heads[2] == ["ap_bbh", "raise_profit"]
    assert grid == ["faced:preflop:villain_squeeze", "faced:flop:villain_bet",
                    "faced:flop:villains_check", "next:flop:fold_vs_bet", "next:flop:call_vs_bet",
                    "next:flop:raise_vs_bet", "next:flop:check", "next:flop:bet", "ap_vs_user",
                    "ap_bbs", *DETAIL]
    for level in (None, 0, 1, 3):
        assert "faced:preflop:villain_squeeze" not in recipe_ids(hero(CALL, level=level))
    assert layout(hero(CALL, street=2))[1][:2] == [
        "faced:river:villain_bet", "faced:river:villains_check"]
    assert layout(hero(CALL, street=3))[1] == ["ap_weak", "ap_vs_user", "ap_bbs", *DETAIL]


def test_fold_compares_call_and_raise_and_ends_the_action():
    for street in range(4):
        heads, grid = layout(hero(FOLD, street=street))
        assert heads == [SAMPLE, ["avg_pot", "won_bb", "bb100"],
                         ["ap_bbh", "call_profit", "raise_profit"]]
        assert grid == ["ap_bbs", "hits1000", "dispersion", "won"]


def test_mixed_actions_have_no_single_frequency_or_alternative():
    heads, grid = layout(hero(CALL, RAISE))
    assert heads == [["hands", "opps"], CONTEXT, ["ap_bbh"]]
    assert grid == ["next:preflop:fold_vs_raise", "next:preflop:call_vs_raise",
                    "next:preflop:raise_vs_raise", "ap_vs_user", "ap_bbs", *DETAIL]
    mixed = Category(side="mixed", types=frozenset((BET,)), street=1, at_start=False)
    assert layout(mixed)[1] == [
        "next:flop:check", "next:flop:bet", "next:flop:fold_vs_bet",
        "next:flop:call_vs_bet", "next:flop:raise_vs_bet", "next:flop:fold_vs_raise",
        "next:flop:call_vs_raise", "next:flop:raise_vs_raise",
        "ap_weak", "ap_vs_user", "ap_bbs", *DETAIL]


def test_first_reply_to_an_opponent_is_a_headline():
    for action in (BET, RAISE):
        heads, grid = layout(villain(action, street=1))
        assert heads == [SAMPLE, CONTEXT, ["next:flop:fold", "next:flop:call", "next:flop:raise"]]
        assert grid == DETAIL
    flop = ["next:flop:check", "next:flop:bet"]
    turn = ["next:turn:check", "next:turn:bet"]
    assert layout(villain(CHECK, street=1)) == ([SAMPLE, CONTEXT, flop], turn + DETAIL)
    assert layout(villain(CHECK, street=3)) == (
        [SAMPLE, CONTEXT, ["next:river:check", "next:river:bet"]], DETAIL)
    assert layout(villain(CALL)) == ([SAMPLE, CONTEXT, flop], DETAIL)
    for cat in (villain(CALL, street=3), villain(FOLD)):
        assert layout(cat) == ([SAMPLE, CONTEXT], DETAIL)


def test_action_recipes_ignore_report_type_and_multi():
    """The action, hand-value and all-in recipes are the same in a split and for a multi-player
    target."""
    for c in (hero(RAISE, level=3), hero(CHECK, street=2), villain(CALL, street=1),
              Category(kind="hand_value", street=1, at_start=False),
              Category(kind="allin", street=1, at_start=False)):
        multi = replace(c, multi=True)
        assert recipe(c, "positions") == recipe(c) == recipe(multi, "players")


def test_tournament_action_recipe_drops_rake_and_ends_with_chipev():
    """A tournament target's action recipe is the cash one plus ChipEV per tournament at the
    end (the cash action recipes have no rake to drop)."""
    cash = hero(RAISE, street=1, level=1)
    t = replace(cash, session="tournament", scope="hand_winnings")
    assert recipe(t) == [*recipe(cash), ("chipev_t", "grid")]


# ── bet level of a next / faced step ──────────────────────────────────


def test_next_level_hand_start_situations_have_their_own_level():
    """A hand-start faced situation always has its own level, whatever comes before."""
    expected = {"unopened": 1, "one_limp": 1, "two_plus_limps": 1, "posted_blind": 1,
                "open_raise": 2, "open_raise_3bet": 3, "raise_and_call": 2,
                "raise_and_calls": 2, "open_raise_allin": 2, "limp_and_raise": 2,
                "open_complete": 1}
    for key, level in expected.items():
        for prev, ps, s in ((Category(), 0, 0), (hero(BET, street=2, level=None), 2, 0),
                            (hero(RAISE, level=4), 0, 3)):
            assert next_level(prev, ps, s, key) == level, key


def test_next_level_of_any_other_key_is_unknown():
    """The step key alone names no level for any other action (the page reads it from the spot
    context instead): unknown, whatever the previous page, street or key."""
    for prev, ps, s in ((Category(), 0, 0), (hero(RAISE, level=2), 0, 0),
                        (hero(BET, street=1, level=1), 1, 2),
                        (Category(kind="hand_value", street=1, at_start=False), 1, 1)):
        for key in ("raise_vs_raise", "raise", "call_vs_raise", "villain_3bet", "check",
                    "fold", "all_fold", "not_a_key"):
            assert next_level(prev, ps, s, key) is None, key
