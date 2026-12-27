"""Reports stat sets: which stats a page's Stats tab and a split row show, and their values.

Report contracts in REPORT-COLUMNS.md and H2N-COMPATIBLE-STATS.md section 10
- the page context of a chain (kinds, action types at the hit, bet level, squeeze
  possible; the bet level rule: test_next_step_bet_level_walks_the_spot_line);
- the page recipe of each page;
- the split columns (each row's page = chain + row filter, shared by all non-fold rows).
  Mimir Poker uses a fixed column order for mixed recipes.
- the per-hand values (Went to Showdown only for hands that saw the flop, Won Hand over
  every case, Won Without Showdown in bb over all cases, the alternative profits without the
  case gate, Action Profit Weak with a preflop hit reading the flop, the pot size at an
  action), Dispersion's population variance.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest

from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE, build_sequence
from app.parsers.ggpoker import parse_hand_history
from app.popup_records import pot_at_bb
from app.reports import chain as chain_mod
from app.reports import split as split_mod
from app.reports import stat_sets as ss
from app.reports import views
from app.reports.stat_sets import Category, recipe, recipe_ids, spot_kind, split_columns
from tests.test_h2n_matcher import SIX, hh

HEAD = ["hands", "opps", "stat_value"]
POT = ["avg_pot", "won_hand", "ev_bb100"]
DETAIL = ["hits1000", "wwsf", "wtsd", "wsd", "dispersion", "won_ev_bb", "won", "won_ev"]


def _hero(*types, street=0, level=None) -> Category:
    return Category(side="hero", types=frozenset(types), street=street, level=level,
                    at_start=False)


def _villain(*types, street=0) -> Category:
    return Category(side="villain", types=frozenset(types), street=street, at_start=False)


# ── recipes ──────────────────────────────


def test_hero_bet_or_raise_preflop_level_3_and_4():
    """Hero bet / raise recipe (H2N-COMPATIBLE-STATS.md §10.2): Villain Open 4-Bet at preflop
    bet level 3, 4Bet Range at 4; preflop: C-Bet, 2nd and 3rd barrel; a raise gets Call
    Profit."""
    r3 = recipe_ids(_hero(RAISE, level=3))
    assert r3 == [*HEAD, *POT, "ap_bbh", "call_profit", "faced:preflop:all_fold",
                  "faced:preflop:one_call", "faced:preflop:villain_raise",
                  "faced:preflop:villain_open_4bet", "next:preflop:fold_vs_raise",
                  "next:preflop:call_vs_raise", "next:preflop:raise_vs_raise",
                  "next:flop:check_vs_call", "next:flop:bet_vs_call", "cbet_flop",
                  "barrel2_turn", "barrel3", "ap_vs_user", "ap_bbs", *DETAIL]
    r4 = recipe_ids(_hero(RAISE, level=4))
    assert "four_bet_range" in r4 and "faced:preflop:villain_open_4bet" not in r4
    assert "four_bet_range" not in recipe_ids(_hero(RAISE, level=2))
    groups = dict(recipe(_hero(RAISE, level=2)))
    assert [groups[i] for i in ("stat_value", "avg_pot", "ap_bbh")] == ["headline1", "headline2",
                                                                      "headline3"]


def test_hero_bet_flop_and_river():
    """A bet gets Check Profit; flop: 2nd and 3rd barrel only; river: no next street."""
    flop = recipe_ids(_hero(BET, street=1))
    assert "check_profit" in flop and "call_profit" not in flop
    assert "cbet_flop" not in flop and {"barrel2_turn", "barrel3"} <= set(flop)
    assert "next:turn:bet_vs_call" in flop
    river = recipe_ids(_hero(BET, street=3))
    assert not [i for i in river if i.startswith("next:") and ":river:" not in i]
    assert not {"barrel2_turn", "barrel3", "cbet_flop"} & set(river)
    # bet + raise together is a bet-or-raise report, not a bet report: Call Profit
    assert "call_profit" in recipe_ids(_hero(BET, RAISE, street=1))


def test_hero_call_squeeze_postflop_river():
    """A squeeze is a preflop response, before any flop action."""
    sq = recipe(_hero(CALL, level=2))
    assert [i for i, g in sq if g == "grid"][:3] == [
        "faced:preflop:villain_squeeze", "faced:flop:villain_bet", "faced:flop:villains_check"]
    assert "faced:preflop:villain_squeeze" not in recipe_ids(_hero(CALL, level=3))
    # a limp: level 1 (the Limp quick filter) or 0 (a limp as a next step); only level 2 counts
    assert "faced:preflop:villain_squeeze" not in recipe_ids(_hero(CALL, level=1))
    assert "faced:preflop:villain_squeeze" not in recipe_ids(_hero(CALL, level=0))
    flop = recipe_ids(_hero(CALL, street=1))
    assert {"faced:turn:villain_bet", "faced:turn:villains_check"} <= set(flop)
    assert {"next:turn:fold_vs_bet", "next:turn:call_vs_bet", "next:turn:raise_vs_bet",
            "next:turn:bet", "next:turn:check", "raise_profit"} <= set(flop)
    river = recipe(_hero(CALL, street=3))
    assert [i for i, g in river if g == "headline3"] == ["ap_bbh", "raise_profit"]
    assert not [i for i, _g in river if ss.parse_next(i)]


def test_hero_check():
    """Hero check recipe (H2N-COMPATIBLE-STATS.md §10.2): next street rows except on the
    river; Bet Profit."""
    flop = recipe_ids(_hero(CHECK, street=1))
    assert {"faced:flop:villain_bet", "faced:flop:villains_check"} <= set(flop)
    assert {"faced:turn:villain_bet", "faced:turn:villains_check", "next:turn:check",
            "next:turn:bet", "bet_profit"} <= set(flop)
    river = recipe_ids(_hero(CHECK, street=3))
    assert not [i for i in river if ":river:" not in i and ss.parse_next(i)]


def test_hero_fold_compares_both_alternatives():
    assert recipe_ids(_hero(FOLD)) == [*HEAD, "avg_pot", "won_bb", "bb100", "ap_bbh",
                                       "call_profit", "raise_profit", "ap_bbs", "hits1000",
                                       "dispersion", "won"]


def test_hero_mixed_preflop_and_postflop():
    """Mixed-actions report stats: no Stat Value;
    vs. Raise rows, postflop also vs. Bet and Check / Bet on the hit street."""
    pre = _hero(CALL, RAISE)
    assert spot_kind(pre) == "hero_mixed"
    ids = recipe_ids(pre)
    assert "stat_value" not in ids and ids[:6] == ["hands", "opps", *POT, "ap_bbh"]
    assert not [i for i in ids if i.startswith("next:preflop:") and "vs_raise" not in i]
    post = recipe_ids(_hero(CALL, FOLD, street=2))
    assert {"next:turn:fold_vs_bet", "next:turn:check", "next:turn:bet"} <= set(post)
    # hero and villain hit actions together: mixed too
    assert spot_kind(Category(side="mixed", types=frozenset((BET,)), at_start=False)) == "hero_mixed"


def test_villain_recipes():
    """Villain recipes by the villain's action (H2N-COMPATIBLE-STATS.md §10.2): the player's
    answers to a bet or raise as the third headline; next-street rows after a check or call;
    a fold has none."""
    bet = recipe(_villain(BET, street=1))
    assert [i for i, g in bet if g == "headline3"] == ["next:flop:fold", "next:flop:call",
                                                     "next:flop:raise"]
    assert recipe_ids(_villain(RAISE))[:6] == [*HEAD, *POT]
    chk = recipe_ids(_villain(CHECK, street=1))
    assert chk[6:10] == ["next:flop:check", "next:flop:bet", "next:turn:check", "next:turn:bet"]
    assert not [i for i in recipe_ids(_villain(CHECK, street=3)) if ":turn:" in i]
    assert recipe_ids(_villain(CALL, street=1))[6:8] == ["next:turn:check", "next:turn:bet"]
    assert recipe_ids(_villain(FOLD)) == [*HEAD, *POT, *DETAIL]
    # a villain hit of several types gets the default recipe (with Average Pot Size)
    mixed = _villain(BET, RAISE, street=1)
    assert spot_kind(mixed) == "plain" and recipe_ids(mixed)[-1] == "avg_pot"


def test_default_hand_value_session_table_opponent():
    """Game type and hand value report stats."""
    plain = recipe(ss.START)
    assert [i for i, _g in plain] == [
        "hands", "bb100", "ev_bb100", "vpip", "pfr", "threebet", "won", "won_ev", "ag", "wwsf",
        "wtsd", "wsd", "won_nsd_bb100", "dispersion", "hands_h", "ev_h", "rake_bb100", "rake",
        "rakeback", "bonus"]
    assert "bonus" not in recipe_ids(ss.START, "positions")
    multi = recipe_ids(Category(multi=True))
    assert multi[:6] == ["hands", "bb100", "ev_bb100", "vpip", "pfr", "threebet"]
    assert "ev_h" not in multi and "hands_h" not in multi
    # tournaments: no Rakeback (the fee is unknown), Bonus on the Stats tab
    tour = recipe_ids(Category(session="tournament", scope="hand_winnings"))
    assert "rakeback" not in tour and "bonus" in tour
    assert "avg_pot" not in recipe_ids(ss.START)            # only when not at the hand start
    hv = Category(kind="hand_value", street=1, at_start=False)
    assert recipe_ids(hv)[:3] == ["hands", "opps", "stat_value"]
    sess = recipe_ids(Category(kind="session"))
    assert sess == ["hands", "duration", "hands_h", "avg_tables", "won_bb", "ev_bb100",
                    "won", "won_ev", "vpip", "pfr", "threebet", "ag", "wwsf", "wtsd", "wsd",
                    "rake_bb100", "rake"]
    assert recipe_ids(Category(kind="table")) == sess
    assert "avg_tables" not in recipe_ids(Category(kind="table"), "tables")
    opp = recipe(Category(kind="opponent"))
    assert [i for i, g in opp if g == "headline1"] == ["hands", "won_from_user"]
    assert ("ev_diff", "grid") in opp


# ── page context ────────────────────────────


def _cat(chain: list[dict]) -> Category:
    return split_mod.chain_category(chain_mod.CHAIN.validate_python(chain))


SESSION = {"k": "session", "start": "2026-01-01T00:00:00", "end": "2026-01-02T00:00:00"}


def test_category_from_the_chain():
    assert _cat([]) == ss.START
    assert _cat([SESSION]).kind == "session"
    assert _cat([SESSION, {"k": "table", "v": ["T"]}]).kind == "table"
    assert _cat([SESSION, {"k": "with", "player_id": 1}]).kind == "opponent"
    # a later hand filter with another kind: back to the default kind
    assert _cat([SESSION, {"k": "pos", "v": ["BTN"]}]).kind == "default"
    # the Results row filter (game type entry) keeps the category
    assert _cat([SESSION, {"k": "game", "stakes": "NL2", "mode": "fast", "tsize": 6}]).kind == \
        "session"
    # so does a Bet Sizing row, on a table or an opponent view too
    size = {"k": "betsize", "bucket": "pre_raise_2_25x"}
    assert _cat([{"k": "table", "v": ["T"]}, size]).kind == "table"
    assert _cat([{"k": "with", "player_id": 1}, size]).kind == "opponent"
    # table / player rows after the hand start keep the spot
    p01 = [{"k": "row", "key": "P01"}]
    assert spot_kind(_cat([*p01, {"k": "table", "v": ["T"]}])) == "hero_raise"
    # hand value: a postflop street start later than the hit
    hv = {"k": "hv", "street": "flop", "cats": ["high_card"]}
    assert _cat([hv]).kind == "hand_value"
    assert _cat([*p01, hv]).kind == "hand_value"
    assert _cat([*p01, hv, {"k": "pos", "v": ["BTN"]}]).kind == "hand_value"
    c01 = [{"k": "row", "key": "C01"}]
    assert _cat([*c01, hv]).kind == "default"        # the flop action is later than the street start
    # a next step after a hand value drills into its action, on any street
    assert spot_kind(_cat([hv, {"k": "next", "street": "preflop", "a": "raise"}])) == "hero_raise"
    assert spot_kind(_cat([hv, {"k": "next", "street": "flop", "a": "bet"}])) == "hero_bet"
    # VPIP (call or raise) is a mixed hero report; the squeeze is possible after Call Open Raise
    assert spot_kind(_cat([{"k": "row", "key": "V01"}])) == "hero_mixed"
    c = _cat([{"k": "row", "key": "P06"}])
    assert spot_kind(c) == "hero_call" and c.level == 2


def test_default_report_only_for_the_default_kind_at_hand_start():
    """The default report is used only for a hand-start category of the kind
    `default` (the session type plays no part on a page). Hand2Note shows the other stats on a
    session page, a table row and a session's Players row (side-by-side comparison,
    H2N-COMPATIBLE-STATS.md 10.4 Ag.). A lower report row uses the default report only for
    cash."""
    assert ss.uses_default_stats(ss.START)
    assert ss.uses_default_stats(_cat([{"k": "pos", "v": ["BTN"]}]))
    assert ss.uses_default_stats(_cat([SESSION, {"k": "pos", "v": ["BTN"]}]))   # back to Default
    # a session's Tournaments row: the session plus a hand-start filter = default
    assert ss.uses_default_stats(_cat([SESSION, {"k": "tourn", "v": [7]}]))
    for chain in ([SESSION], [{"k": "table", "v": ["T"]}], [SESSION, {"k": "table", "v": ["T"]}],
                  [SESSION, {"k": "with", "player_id": 1}], [{"k": "with", "player_id": 1}]):
        assert not ss.uses_default_stats(_cat(chain)), chain
    # not at the hand start: a spot, a hand value, an all-in comparison, a hand-result filter
    for c in (_hero(RAISE), Category(kind="hand_value", street=1, at_start=False),
              Category(kind="allin", side="hero", at_start=False),
              _cat([{"k": "result", "v": "went_to_showdown"}])):
        assert not ss.uses_default_stats(c), c
    # lower report rows: cash only
    tour = Category(session="tournament")
    assert ss.uses_default_stats(tour) and not ss.split_uses_default_stats(tour)
    assert ss.split_uses_default_stats(ss.START)
    assert not ss.split_uses_default_stats(Category(kind="session"))


def test_ag_of_bets_without_calls_is_infinity():
    """Our two Ag. paths divide in floating point: the default report's value (bets and raises /
    calls; sample = hands with either) and the expression. x / 0 is +infinity, shown as "∞",
    0 / 0 NaN, shown as "--". Both match the Players rows in Hand2Note. JSON has no
    infinity, so the largest double travels on the wire and displays as "∞" too."""
    import json
    import sys
    assert split_mod.WIRE_INF == sys.float_info.max
    acc = split_mod.Acc()
    assert split_mod.stat_values(acc)["ag"] is None
    assert split_mod.stat_values(acc, default_stats=False)["ag"] is None
    acc.ag_br, acc.ag_o = 2, 1                     # one hand: a preflop raise and a flop bet
    acc.agx_br = 1                                # the flop bet
    for default in (True, False):
        v = split_mod.stat_values(acc, default_stats=default)
        assert v["ag"] == split_mod.WIRE_INF, default
        assert v["ag_opps"] == 1
        assert json.loads(json.dumps(v["ag"], allow_nan=False)) == split_mod.WIRE_INF
    acc.ag_c, acc.agx_c = 1, 1
    assert split_mod.stat_values(acc)["ag"] == 2.0
    assert split_mod.stat_values(acc, default_stats=False)["ag"] == 1.0
    assert split_mod.stat_values(acc, default_stats=False)["ag_opps"] == 2


def test_four_bet_range_uses_the_smaller_sample_in_both_reports():
    acc = split_mod.Acc()
    acc.p01_c, acc.p01_o = 100, 400
    for default in (True, False):
        acc.p13_c, acc.p13_o = 0, 0
        v = split_mod.stat_values(acc, default_stats=default)
        assert (v["four_bet_range"], v["four_bet_range_opps"]) == (None, 0)
        acc.p13_c, acc.p13_o = 1, 5
        v = split_mod.stat_values(acc, default_stats=default)
        assert (v["four_bet_range"], v["four_bet_range_opps"]) == (5.0, 5)


def test_bb_amounts_divide_by_the_float_main_blind():
    """A side-by-side check (one Players row with 4 hands, $0, $0, $0.03, $-0.02 at
    $0.01/$0.02; exact Win Rate 12.5 "12", Hand2Note "13"). Our bb amounts divide by the
    main blind rounded to a 32-bit float, which gives the numbers Hand2Note shows:
    0.03 / 0.019999999552965164 = 1.5000000335."""
    import duckdb
    con = duckdb.connect()
    expr = chain_mod.h2n_bb("w")
    got = [r[0] for r in con.execute(
        f"SELECT {expr} FROM (VALUES (0.000::DECIMAL(18,3), 0.020::DECIMAL(18,3)), "
        "(0.000, 0.020), (0.030, 0.020), (-0.020, 0.020), (0.030, 0.000)) h(w, bb_amount)"
    ).fetchall()]
    assert got == [0.0, 0.0, 1.5000000335276134, -1.0000000223517422, 0.0]
    total = 0.0
    for x in got[:4]:
        total += x
    assert total / 4 * 100 == pytest.approx(12.5000003, abs=1e-7) and total / 4 * 100 > 12.5


def test_stacked_spot_steps_take_the_evaluated_hit():
    """Stacked row steps: the category describes the hit the values are computed on
    (evaluate_spot / chain_ctx: each row replaces the hit). Hand2Note shows
    the stats of the latest step (the code orders them by street, then round and bet level);
    for two rows on one street the later row is the later moment, so both agree there."""
    def row(key):
        return {"k": "row", "key": key}

    # VPIP then 3-Bet: the 3-bet raise, not VPIP's call-or-raise
    c = _cat([row("V01"), row("P07")])
    assert spot_kind(c) == "hero_raise" and c.level == 3
    assert spot_kind(_cat([row("V02"), row("P03")])) == "hero_fold"
    assert spot_kind(_cat([row("P06"), row("P03")])) == "hero_fold"
    assert spot_kind(_cat([row("P07"), row("V01")])) == "hero_mixed"
    # a row on an earlier street after a later one: our evaluation's hit is the last row
    # (Hand2Note would keep the flop c-bet; see stat_sets.category)
    c = _cat([row("C01"), row("P01")])
    assert spot_kind(c) == "hero_raise" and c.street == 0
    # the category's hit is chain_ctx's for every stacked chain
    # (the level: preflop the context's level, postflop its raise level `plevel`)
    for keys in (("V01", "P07"), ("V02", "P03"), ("P06", "P03"), ("C01", "P01"),
                 ("P01", "C01")):
        chain = chain_mod.CHAIN.validate_python([row(k) for k in keys])
        ctx = chain_mod.chain_ctx(chain)
        c = split_mod.chain_category(chain)
        level = ctx.level if ctx.street == 0 else ctx.plevel
        assert (c.street, c.level, c.side) == (ctx.street, level, ctx.side), keys
    # a line after a hit-moving step only filters: the hit stays the row's
    line = {"k": "line", "dsl": "pre: H:R"}
    nxt = {"k": "next", "street": "flop", "a": "bet_vs_call"}
    assert _cat([row("P01"), nxt, line]) == _cat([row("P01"), nxt])


def _nx(street, key, which="next"):
    return {"k": which, "street": street, "a": key}


def test_next_step_bet_level_walks_the_spot_line():
    """The bet level of a page is read off its spot line: a quick-filter row sets the level it
    stands at (Raise 1st In: 2); a Next / Faced step on the same street adds its bets (+ 2 for
    Raise vs. Raise / Raise vs. Bet, + 1 for any other bet or raise, villain answers included,
    + 0 for a call, fold or check); a step on a later street starts that street afresh (2 for a
    raise, 0 for a check, else 1). The recipe reads it on preflop hero pages: Villain Squeeze after
    a preflop call at level 2, Villain Open 4-Bet at 3, 4Bet Range at 4. The levels the module gave
    before its rewrite; not checked against Hand2Note's output."""
    p01 = {"k": "row", "key": "P01"}
    sq, o4b = "faced:preflop:villain_squeeze", "faced:preflop:villain_open_4bet"
    # Raise 1st In (2), Call vs. Raise (+0): level 2 exposes the squeeze in the grid
    c = _cat([p01, _nx("preflop", "call_vs_raise")])
    assert (spot_kind(c), c.level) == ("hero_call", 2)
    assert (sq, "grid") in recipe(c)
    # Call Open Raise: level 2, the squeeze too
    c = _cat([{"k": "row", "key": "P06"}])
    assert (spot_kind(c), c.level) == ("hero_call", 2) and sq in recipe_ids(c)
    # page-0 Raise (0 + 1), then Raise vs. Raise (+2): level 3, Villain Open 4-Bet, no 4Bet Range
    c = _cat([_nx("preflop", "raise"), _nx("preflop", "raise_vs_raise")])
    assert (spot_kind(c), c.level) == ("hero_raise", 3)
    assert o4b in recipe_ids(c) and "four_bet_range" not in recipe_ids(c)
    # A cold 4-bet sits next to the more general re-raise rate.
    c = _cat([{"k": "row", "key": "P07"}])
    assert (spot_kind(c), c.level) == ("hero_raise", 3)
    grid = [i for i, g in recipe(c) if g == "grid"]
    assert grid.index(o4b) == grid.index("faced:preflop:villain_raise") + 1
    # a limp (0 + 0), then Limp Call (+0): level 0, no squeeze
    c = _cat([_nx("preflop", "call"), _nx("preflop", "limp_call")])
    assert (spot_kind(c), c.level) == ("hero_call", 0)
    assert sq not in recipe_ids(c)
    # Raise 1st In (2), Raise vs. Raise (+2): level 4, 4Bet Range
    c = _cat([p01, _nx("preflop", "raise_vs_raise")])
    assert c.level == 4 and "four_bet_range" in recipe_ids(c) and o4b not in recipe_ids(c)
    # a villain raise is + 1 too: 2 -> 3, then Raise vs. Raise 3 -> 5 (no level-3/4 extra)
    c = _cat([p01, _nx("preflop", "villain_raise", "faced"), _nx("preflop", "raise_vs_raise")])
    assert c.level == 5 and not {o4b, "four_bet_range"} & set(recipe_ids(c))
    # a later street: 2 for a raise, 0 for a check, else 1 (whatever the previous level)
    assert _cat([p01, _nx("flop", "bet_vs_call")]).level == 1
    assert _cat([p01, _nx("flop", "check_vs_call")]).level == 0
    assert _cat([p01, _nx("flop", "villain_raise", "faced")]).level == 2
    # a same-street step after a later-street one adds to that street's level
    assert _cat([p01, _nx("flop", "bet_vs_call"), _nx("flop", "raise_vs_raise")]).level == 3
    # a hand value sets no street of its own: a flop bet after it opens the flop at 1
    hv = {"k": "hv", "street": "flop", "cats": ["high_card"]}
    assert _cat([hv, _nx("flop", "bet")]).level == 1


# ── split columns ────────────


def test_next_actions_after_raise_first_in():
    """The rows share head, AP pair, AP Weak / vs. User and the common row
    (H2N-COMPATIBLE-STATS.md 10.3)."""
    base = [{"k": "row", "key": "P01"}]
    rows = []
    for key, street in (("call_vs_raise", "preflop"), ("fold_vs_raise", "preflop"),
                        ("raise_vs_raise", "preflop"), ("check_vs_call", "flop"),
                        ("bet_vs_call", "flop")):
        c = _cat([*base, {"k": "next", "street": street, "a": key}])
        rows.append((recipe_ids(c), ss.is_fold(c)))
    cols, _built = split_columns(rows)
    # no Action Profit Weak: the preflop rows' sets lack it (4.1.261, test below)
    assert cols == [*HEAD, *POT, "ap_bbh", "ap_vs_user", "ap_bbs", *DETAIL]


def test_fold_row_cannot_reorder_a_mixed_split():
    """Only the call row has next actions. Keep them after results in either row order."""
    fold = recipe_ids(_hero(FOLD))
    call = recipe_ids(_hero(CALL, street=1))
    cols, built = split_columns([(fold, True), (call, False)])
    assert split_columns([(call, False), (fold, True)]) == (cols, built[::-1])
    assert set(cols) == set(call)
    assert cols.index("ap_bbs") < cols.index("won") < cols.index("next:turn:bet")
    assert "next:turn:bet" in cols and "next:turn:bet" not in built[0]
    assert "next:turn:bet" in built[1]
    assert split_columns([(call, False)])[0] == call
    assert split_columns([(call, False), (call, False)])[0] == call


def test_call_and_check_share_turn_actions_in_fixed_order():
    """Call and check share the next street, with stable columns in either row order."""
    rows = [(ss.split_ids(_hero(action, street=1), "next_actions"), False)
            for action in (CALL, CHECK)]
    cols, built = split_columns(rows)
    assert split_columns(rows[::-1]) == (cols, built[::-1])
    assert cols == [*HEAD, *POT, "ap_bbh", "ap_weak", "ap_vs_user", "ap_bbs", *DETAIL,
                    "next:turn:check", "next:turn:bet",
                    "faced:turn:villain_bet", "faced:turn:villains_check"]


def test_ap_weak_postflop_categories_only():
    """4.1.261 (bet / raise, check, call and mixed reports): Action Profit Weak rate only when the category street is not preflop
    (4.1.226 showed it on every street)."""
    for cat in (_hero(RAISE, level=2), _hero(BET, RAISE), _hero(CHECK), _hero(CALL, level=2),
                _hero(FOLD, CALL, RAISE)):
        assert "ap_weak" not in recipe_ids(cat), cat
    for st in (1, 2, 3):
        for cat in (_hero(BET, street=st), _hero(RAISE, street=st), _hero(CHECK, street=st),
                    _hero(CALL, street=st), _hero(FOLD, CALL, RAISE, street=st)):
            ids = recipe_ids(cat)
            assert ids.index("ap_weak") + 1 == ids.index("ap_vs_user"), cat
    assert "ap_weak" not in recipe_ids(_hero(FOLD, street=2))     # the fold row never had it


def _start_next_rows(keys):
    rows = []
    for key in keys:
        c = _cat([{"k": "next", "street": "preflop", "a": key}])
        rows.append((recipe_ids(c, "next_actions"), ss.is_fold(c)))
    return rows


# Only the common actions survive the intersection across non-fold rows.
NEXT_ACTIONS_COLUMNS = [*HEAD, *POT, "ap_bbh", "ap_vs_user", "ap_bbs", *DETAIL]
NEXT_ACTIONS_KEYS = ("fold_vs_raise", "call_vs_raise", "raise_vs_raise", "fold_vs_call",
                     "call_vs_call", "raise_vs_call", "check", "fold", "call", "raise")


def test_hand_start_next_actions_columns_and_cells():
    """Columns, a row shows its own set, and the Summary. Hand2Note shows "--" on every fold
    row in Action Profit vs. User, Won EV, Won EV bb, Win Rate EV, Won Hand and the showdown
    columns, and so does the Summary."""
    rows = _start_next_rows(NEXT_ACTIONS_KEYS)
    cols, built = split_columns(rows)
    assert cols == NEXT_ACTIONS_COLUMNS
    assert split_columns(rows[::-1]) == (cols, built[::-1])
    dashes = {"ap_vs_user", "won_ev", "won_ev_bb", "ev_bb100", "won_hand", "wtsd", "wsd", "wwsf"}
    for (ids, fold), b, key in zip(rows, built, NEXT_ACTIONS_KEYS):
        shown = {i for i in cols if i in b}
        assert shown == (set(cols) - dashes if fold else set(cols)), key
    assert ss.summary_columns(cols, built) == [i for i in cols if i not in dashes]


def test_next_actions_after_raise_column_order():
    """A preflop fold shares the pot, total profit and actual winnings with the other rows."""
    base = [{"k": "pos", "v": ["BTN"]}, {"k": "next", "street": "preflop", "a": "raise"}]
    rows = []
    for key, street in (("check_vs_call", "flop"), ("fold_vs_raise", "preflop"),
                        ("call_vs_raise", "preflop"), ("raise_vs_raise", "preflop"),
                        ("bet_vs_call", "flop")):
        c = _cat([*base, {"k": "next", "street": street, "a": key}])
        rows.append((recipe_ids(c, "next_actions"), ss.is_fold(c)))
    cols, built = split_columns(rows)
    assert cols == NEXT_ACTIONS_COLUMNS
    assert "ap_weak" not in cols
    summary = ss.summary_columns(cols, built)
    assert summary == [*HEAD, "avg_pot", "ap_bbh", "ap_bbs", "hits1000", "dispersion", "won"]


def test_split_columns_edge_states():
    """No rows: no columns, no Summary; one row: its own set everywhere (a single fold row
    included: the non-fold intersection is empty, so the union stays)."""
    assert split_columns([]) == ([], [])
    assert ss.summary_columns([], []) == []
    fold = recipe_ids(_hero(FOLD))
    cols, built = split_columns([(fold, True)])
    assert cols == fold and built == [set(fold)]
    assert ss.summary_columns(cols, built) == fold

    other = recipe_ids(_villain(FOLD))
    cols, built = split_columns([(fold, True), (other, True)])
    assert split_columns([(other, True), (fold, True)]) == (cols, built[::-1])
    assert set(cols) == set(fold) | set(other)
    assert set(ss.summary_columns(cols, built)) == set(fold) & set(other)


# ── values ──────────────────────


class _H:
    """A case hand for Acc.add."""

    def __init__(self, won_bb, sd=False, win=False, flop=True, hv_flop=None, bb=1.0):
        self.won, self.won_bb, self.ev, self.ev_bb = won_bb * bb, won_bb, won_bb * bb, won_bb
        self.rake = self.rake_bb = 0.0
        self.sd, self.win = sd, win
        self.pre_opp = self.pre_case = 0
        self.post_opp = self.post_case = split_mod.ROWS["E_FLOP_ANY"].flag if flop else 0
        self.saw_flop = flop
        self.ag_br = self.ag_c = 0
        self.hv_flop, self.hv_turn, self.hv_river = hv_flop, None, None


def test_dispersion_is_the_population_sigma():
    """Dispersion divides by N: one case gives 0, no case gives None."""
    acc = split_mod.Acc()
    assert split_mod._dispersion(acc) is None
    acc.add(_H(5.0))
    assert split_mod._dispersion(acc) == 0.0
    acc.add(_H(-3.0))
    assert split_mod._dispersion(acc) == pytest.approx(4.0)   # sqrt(((5-1)^2 + (-3-1)^2) / 2)


def test_action_wtsd_counts_flop_hands_only_and_won_hand_every_case():
    """Went to Showdown counts only hands with a flop decision; Won Hand counts every case."""
    acc = split_mod.Acc()
    acc.add(_H(2.0, flop=False, win=True))          # preflop win: no WTSD sample
    acc.add(_H(-1.0, flop=True, sd=True))
    acc.add(_H(3.0, flop=True, win=True))
    v = split_mod.action_values(acc, 100)
    assert (v["wtsd"], v["wtsd_opps"]) == (50.0, 2)
    assert (v["wwsf"], v["wwsf_opps"]) == (50.0, 2)
    assert v["won_hand"] == pytest.approx(200 / 3)
    # Won Without Showdown, bb/100: non-showdown won bb over every case
    assert v["won_nsd_bb100"] == pytest.approx((2.0 + 3.0) / 3 * 100)
    pre = split_mod.Acc()
    pre.add(_H(-1.0, flop=False))
    assert split_mod.action_values(pre, 100)["wtsd"] is None


def test_action_rows_with_a_sample_but_no_case_are_shown_without_money():
    """A split row is shown when it has a sample (hands that hit
    its filter, opportunities included), a hand-value row only with Hands > 0. Hand2Note shows
    Three Villains Call, Preflop: Hands 0, Opp-s 1.5k, Average Pot Size "--", Won "--"
    (the money columns stay empty)."""
    plain = ss.Category(kind="default")
    hv = ss.Category(kind="hand_value")
    acc = split_mod.Acc()
    acc.opps = 1466
    assert split_mod.action_row_visible(acc, plain)
    assert not split_mod.action_row_visible(acc, hv)
    assert not split_mod.action_row_visible(split_mod.Acc(), plain)
    v = split_mod.action_values(acc, 100)
    assert (v["hands"], v["opps"], v["stat_value"]) == (0, 1466, 0.0)
    assert v["avg_pot"] is None and v["won"] is None and v["won_ev"] is None
    assert v["won_ev_bb"] is None and v["ev_bb100"] is None
    acc.add(_H(1.0))
    assert split_mod.action_row_visible(acc, hv)
    assert split_mod.action_values(acc, 100)["won"] is not None


def test_ag_counts_actions_where_a_raise_was_possible():
    """The hand-start default report's Ag. counts a VPIP action only when a raise or a bet was
    possible for the player. Only a call is possible when the player's street bet is
    at or above the street's full bet, so an all-in for less after his own full raise does not
    reopen the betting. Preflop a
    bet equal to the full bet may still raise until he has acted."""
    from app.h2n.first import report_aggression
    # UTG 4-bets to 30, BTN calls, SB shoves 34 (a raise of 4, short of a full raise): the
    # calls of UTG and BTN, whose bets already match the full bet, are no Ag. calls
    seq = build_sequence(parse_hand_history(hh(
        SIX, "UTG R3, MP F, CO F, BTN C, SB R12, BB F, UTG R30, BTN C, SB R34, UTG C, BTN C",
        stacks={"SB": 34.0})))
    assert report_aggression(seq, seq.index["UTG"]) == (2, 0)
    assert report_aggression(seq, seq.index["BTN"]) == (0, 2)
    assert report_aggression(seq, seq.index["SB"]) == (2, 0)
    # CO's all-in to 1.6 is no full raise: the big blind (bet = the full bet, not acted yet)
    # may still raise, so his call counts; the limper's second call does not (he acted)
    seq = build_sequence(parse_hand_history(hh(
        SIX, "UTG C, MP F, CO R1.6, BTN F, SB F, BB C, UTG C", stacks={"CO": 1.6})))
    assert report_aggression(seq, seq.index["BB"]) == (0, 1)
    assert report_aggression(seq, seq.index["UTG"]) == (0, 1)


def test_weak_action_profit_reads_the_flop_for_a_preflop_hit():
    """Action Profit Weak: a preflop hit (or none) reads the flop's hand value."""
    weak = min(split_mod._WEAK[1])
    strong = next(i for i in range(len(split_mod.STREET_CATEGORIES["flop"]))
                  if i not in split_mod._WEAK[1])
    acc = split_mod.Acc()
    acc.add(_H(1.0, hv_flop=weak), ap=2.0, street=0)
    acc.add(_H(1.0, hv_flop=strong), ap=4.0, street=0)
    acc.add(_H(1.0, hv_flop=None), ap=8.0, street=0)          # no flop seen: not weak
    v = split_mod.action_values(acc, 10)
    assert (v["ap_weak"], v["ap_weak_n"]) == (2.0, 1)
    assert v["ap_bbh"] == pytest.approx(14 / 3)


def test_four_bet_range_formula():
    """4Bet Range: P01 cases x P13 cases / P01 opps / P13 opps x 100."""
    acc = split_mod.Acc()
    acc.p01_c, acc.p01_o, acc.p13_c, acc.p13_o = 3, 10, 1, 4
    assert split_mod.stat_values(acc)["four_bet_range"] == pytest.approx(7.5)


def test_pot_at_an_action():
    """Pot size with a hit action: the effective pot before it plus the effective amount
    (blinds $0.5 / $1, amounts in bb)."""
    seq = build_sequence(parse_hand_history(hh(
        SIX, "UTG F, MP F, CO R2.5, BTN F, SB F, BB C | BB X, CO B3, BB C")))
    co = seq.index["CO"]
    assert pot_at_bb(seq, (0, seq.own[co][0][0])) == pytest.approx(1.5 + 2.5)
    assert pot_at_bb(seq, (1, seq.own[co][1][0])) == pytest.approx(5.5 + 3)
    bb = seq.index["BB"]
    assert pot_at_bb(seq, (1, seq.own[bb][1][0])) == pytest.approx(5.5)      # a check adds 0


# ── on the 20k bench sample ──────────────────────────────────────────────


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()


@pytest.fixture(scope="module")
def hero_id(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def _res(db, player, chain):
    return chain_mod._compute(db, 1, player, chain_mod.CHAIN.validate_python(chain), 0)


def test_rows_equal_the_pages_they_open(bench_db, hero_id):
    """Every split column of every row = that stat on the page the row opens, including the
    next-action % columns that need the row page's own tables. Except Hits per 1000 Hands: a
    row divides its hits by the hands of the page it sits on, the opened page by its own
    (Hand2Note's spot frequency sample = each report's total hands)."""
    chain_mod.clear_cache()
    seen = 0
    hv = {"k": "hv", "street": "flop", "cats": ["high_card"]}
    hv_opps = 0
    for chain, typ in (([{"k": "row", "key": "P20"}], "next_actions"),
                       ([{"k": "row", "key": "C04"}], "faced_next"),
                       ([{"k": "row", "key": "P01"}], "positions"),
                       ([{"k": "row", "key": "C01"}], "bet_sizing"),
                       # hand-value pages: Opp-s = the hands of the chain without the hv
                       # step that have a hand value on the flop, on the page and on its row
                       ([hv], "positions"),
                       ([{"k": "row", "key": "P01"}, hv], "positions"),
                       ([hv], "next_actions")):
        steps = chain_mod.CHAIN.validate_python(chain)
        res = chain_mod.resolve(bench_db.cursor(), 1, hero_id, steps)
        d = split_mod.split(bench_db.cursor(), res, typ)
        assert d["rows"]
        for r in d["rows"]:
            child = chain_mod.resolve(bench_db.cursor(), 1, hero_id,
                                      [*steps, *chain_mod.CHAIN.validate_python([r["filter"]])])
            stats = {s["id"]: s["value"] for s in views.spot(bench_db.cursor(), child)["stats"]}
            for c in d["columns"]:
                v = r["values"][c["id"]]
                if c["id"] in stats and v is not None and c["id"] != "hits1000":
                    assert v == pytest.approx(stats[c["id"]], rel=1e-12, abs=1e-12), (
                        chain, typ, r["key"], c["id"])
                    seen += ss.parse_next(c["id"]) is not None
            kind = views.spot(bench_db.cursor(), child)["kind"]
            if chain[-1] is hv and typ == "positions":
                assert kind == "hand_value", (chain, typ, r["key"])
                assert r["values"]["opps"] == stats["opps"] > 0, (chain, typ, r["key"])
                hv_opps += 1
            elif typ == "next_actions" and chain == [hv]:
                # a Next Actions row drills into its action, whatever the hand value's street
                assert kind != "hand_value", (chain, typ, r["key"])
    assert seen > 20
    assert hv_opps > 8


def test_alternative_profits_and_played_time(bench_db, hero_id):
    """Call Profit etc. over every opportunity hand whose hit is that type (no case gate);
    EV Won / h = summed EV / played hours (90 s slots, as sessions_h2n.time_stats)."""
    db = bench_db.cursor()
    res = _res(db, hero_id, [{"k": "row", "key": "P03"}])     # Fold to 3-Bet: fold / call / raise
    with patch.object(chain_mod.fact_plan, "plan", lambda chain: None):
        dec = _res(db, hero_id, [{"k": "row", "key": "P03"}])
    want: dict = {}
    for h in dec.hands:
        if h.hit_hero and h.hit_eff in (CALL, RAISE):
            ent = want.setdefault(h.hit_eff, [0.0, 0])
            ent[0] += h.ap
            ent[1] += 1
    got = split_mod.alt_profits(db, res)
    assert res.facts is not None and dec.facts is None
    assert {t: n for t, (_s, n) in got.items()} == {t: n for t, (_s, n) in want.items()}
    # over the opportunity hands, not the cases (the cases are folds)
    assert got[CALL][1] > 0 and got[CALL][0] == pytest.approx(want[CALL][0])
    assert split_mod.alt_profits(db, dec) == got
    plain = _res(db, hero_id, [])
    played = split_mod.group_played(db, plain)[None]
    from app.sessions_h2n import time_stats
    starts = [r[0] for r in db.execute("SELECT h.played_at FROM hand_players hp JOIN hands h ON "
                                       "h.id = hp.hand_id WHERE hp.player_id = ? AND "
                                       "COALESCE(hp.h2n_valid, TRUE)", [hero_id]).fetchall()]
    ref = time_stats(starts, None)
    assert (played.hands, played.played_slots) == (ref.hands, ref.played_slots)
    # a split Summary's played time is the union of the rows' slots (hands of different
    # positions overlap in time when multi-tabling), not their sum
    pos = split_mod.split(db, plain, "positions")
    assert pos["summary"]["hands_h"] == pytest.approx(ref.hands_per_hour)
    rows_h = [r["values"]["hands"] / r["values"]["hands_h"] for r in pos["rows"]]
    assert sum(rows_h) > ref.played_s / 3600.0
    v = {s["id"]: s["value"] for s in views._spot(db, plain)["stats"]}
    won_ev = v["won_ev"]
    assert v["ev_h"] == pytest.approx(won_ev / (ref.played_s / 3600.0))
    assert v["hands_h"] == pytest.approx(ref.hands_per_hour)


def test_vs_user_action_profit(bench_db, hero_id):
    """A vs-user action never has the user as its actor: the hero's own pages have no
    sample; an opponent's page counts his hit actions vs. the hero."""
    db = bench_db.cursor()
    v = {s["id"]: s for s in views._spot(db, _res(db, hero_id, [{"k": "row", "key": "C01"}]))[
        "stats"]}
    assert v["ap_vs_user"]["value"] is None and v["ap_vs_user"]["sample"] == 0
    opp = db.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN hand_players x ON x.hand_id = hp.hand_id "
        "AND x.player_id = ? WHERE hp.player_id <> ? GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1",
        [hero_id, hero_id]).fetchone()[0]
    found = 0
    for key in ("C01", "P01", "M01"):
        res = _res(db, opp, [{"k": "row", "key": key}])
        assert res.user == "Hero" and res.facts is None
        st = {s["id"]: s for s in views._spot(db, res)["stats"]}
        n = st["ap_vs_user"]["sample"]
        assert n <= st["hands"]["value"]
        found += n
    assert found > 0


def test_hand_value_page(bench_db, hero_id):
    """The frequency is conditional on having a known hand value on the selected street."""
    db = bench_db.cursor()
    chain = [{"k": "row", "key": "P01"}, {"k": "hv", "street": "flop", "cats": ["high_card"]}]
    d = views._spot(db, _res(db, hero_id, chain))
    assert d["kind"] == "hand_value"
    assert [s["id"] for s in d["stats"]] == recipe_ids(_cat(chain))
    p01 = _res(db, hero_id, chain[:1])
    known = db.execute(f"SELECT COUNT(*) {p01.from_sql} WHERE {p01.where} AND "
                       "hp.hv_flop IS NOT NULL", p01.params).fetchone()[0]
    values = {s["id"]: s["value"] for s in d["stats"]}
    assert values["opps"] == known > d["hands"] > 0
    assert values["stat_value"] == pytest.approx(100 * d["hands"] / known)


def test_stats_tab_captions_and_hover():
    """Next-action stats: the bare name in the cell, "<name> Next" on hover system stats: the abbreviation, the name on hover."""
    d = ss.stat_def("faced:flop:all_fold")
    assert (d.caption, d.name) == ("All Villains Fold", "All Villains Fold Next")
    assert [ss.stat_def(i).caption for i in ("cbet_flop", "barrel2_turn", "barrel3")] == [
        "Cbet Flop", "2BTurn", "3BRiver"]  # R30
    assert ss.stat_def("wtsd").caption == "WTSD" and ss.stat_def("ev_bb100").abbrev is None
    cols = split_mod.columns(["faced:flop:all_fold", "won_bb"])
    assert cols[0]["abbrev"] == "All Villains Fold" and cols[0]["caption"] == "All Villains Fold Next"
    assert cols[1]["caption"] == "Won, bb" and "abbrev" not in cols[1]


def test_resolution_cache_follows_the_active_hero(bench_db, hero_id):
    """An opponent's resolution reads the active hero (Action Profit vs. User): a hero change
    (api/heroes.py, no data change) must not serve the resolution or response of the old
    hero."""
    from app.reports import responses

    db = bench_db.cursor()
    opp = db.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN hand_players x ON x.hand_id = hp.hand_id "
        "AND x.player_id = ? WHERE hp.player_id <> ? GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1",
        [hero_id, hero_id]).fetchone()[0]
    other = db.execute("SELECT id FROM players WHERE id NOT IN (?, ?) ORDER BY id LIMIT 1",
                       [hero_id, opp]).fetchone()[0]
    other_name = db.execute("SELECT username FROM players WHERE id = ?", [other]).fetchone()[0]
    chain = chain_mod.CHAIN.validate_python([{"k": "row", "key": "C01"}])
    chain_mod.clear_cache()
    responses.clear_cache()
    q = chain_mod.ReportQuery(workspace_id=1, player_id=opp, chain=chain)
    calls = []

    def compute(res):
        calls.append(res.user)
        return {"user": res.user}

    with patch.object(chain_mod, "get_hero_player_id", lambda _db, _ws: hero_id):
        assert chain_mod.user_key(db, 1, opp) == hero_id
        assert chain_mod.user_key(db, 1, hero_id) is None
        assert chain_mod.resolve(db, 1, opp, chain).user == "Hero"
        assert responses.cached_response(db, q, ("t",), compute) == {"user": "Hero"}
    with patch.object(chain_mod, "get_hero_player_id", lambda _db, _ws: other):
        assert chain_mod.resolve(db, 1, opp, chain).user == other_name
        assert responses.cached_response(db, q, ("t",), compute) == {"user": other_name}
    with patch.object(chain_mod, "get_hero_player_id", lambda _db, _ws: hero_id):
        assert responses.cached_response(db, q, ("t",), compute) == {"user": "Hero"}
    assert calls == ["Hero", other_name]       # the first hero's response is still cached
    chain_mod.clear_cache()
    responses.clear_cache()
