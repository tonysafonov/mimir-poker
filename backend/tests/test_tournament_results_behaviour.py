"""Behaviour of the tournament record helpers in app/tournament_results.py: a player's
tournament result (Result), the tournament type a hand's head implies (header_type), the
tournament a summary file describes (summary_tournament) and the merge of two descriptions of
one tournament (merge). Example-based; public functions only."""

from __future__ import annotations

import dataclasses

import pytest

from app import tournament_results as tr
from app.tournament_results import Result, Tournament, header_type, merge, summary_tournament

NO_FLAGS = dict(is_spin=False, is_freeroll=False, is_shootout=False, is_knockout=False,
                is_double_or_nothing=False, is_blast=False)


def _summary(**kw) -> Tournament:
    args = dict(buy_in=1.0, rake=0.1, currency="USD", knockout_bounty=0.0, total_players=100,
                prize_pool=100.0)
    args.update(kw)
    return summary_tournament(1, 42, **args)


# ── Result ──────────────────────────────────────────────────────────────


def test_result_fields_in_order_with_their_defaults():
    """A result has exactly these fields, in this order, each with a default."""
    assert [(f.name, f.default) for f in dataclasses.fields(Result)] == [
        ("place", 0), ("won", 0.0), ("bounty_won", None), ("reentries", 0), ("rebuy", 0.0),
        ("addon", 0.0), ("hands", 0), ("bust_outs", 0), ("has_summary", False),
        ("has_hand_result", False), ("rebuys", 0), ("reentries_stated", False),
        ("resumed_after_bust", None)]


def test_result_can_be_built_from_positional_values():
    r = Result(3, 12.5, 4.0, 2, 1.5, 0.5, 40, 3, True, True)
    assert (r.place, r.won, r.bounty_won, r.reentries, r.rebuy, r.addon, r.hands,
            r.bust_outs, r.has_summary, r.has_hand_result) == (
        3, 12.5, 4.0, 2, 1.5, 0.5, 40, 3, True, True)


def test_result_is_immutable_and_compared_by_value():
    r = Result(place=2, won=1.0)
    with pytest.raises(dataclasses.FrozenInstanceError):
        r.place = 1  # type: ignore[misc]
    assert r == Result(place=2, won=1.0) and r != Result(place=3, won=1.0)
    assert hash(r) == hash(Result(place=2, won=1.0))


def test_counted_reentries_are_the_stated_count_else_the_bust_outs_after_the_first():
    """A stated count wins, also when it is below the bust-outs; without one, every bust-out
    but the last is a re-entry, except those a rebuy answered."""
    assert Result().counted_reentries == 0
    assert Result(bust_outs=1).counted_reentries == 0
    assert Result(bust_outs=3).counted_reentries == 2
    assert Result(reentries=4, bust_outs=3).counted_reentries == 4
    assert Result(reentries=1, bust_outs=3).counted_reentries == 1
    assert Result(bust_outs=3, rebuys=1).counted_reentries == 1
    assert Result(bust_outs=1, rebuys=2).counted_reentries == 0
    assert Result(reentries=0, bust_outs=0).counted_reentries == 0
    assert Result(reentries_stated=True, bust_outs=3).counted_reentries == 0


def test_total_prizes_counts_an_unknown_bounty_as_zero():
    assert Result(won=12.5).total_prizes == 12.5
    assert Result(won=12.5, bounty_won=4.0).total_prizes == 16.5
    assert Result(won=0.0, bounty_won=0.0).total_prizes == 0.0


def test_invested_counts_every_reentry_rebuy_and_addon():
    """Two bust-outs = one re-entry: two entries at 3.20 plus a 2.00 rebuy and a 1.00 add-on."""
    t = Tournament(1, 1, entry_cost=3.2, rake=0.2)
    r = Result(bust_outs=2, rebuy=2.0, addon=1.0)
    assert tr.invested(r, t) == pytest.approx(3.2 * 2 + 3.0)


# ── header_type ─────────────────────────────────────────────────────────


def test_no_flag_is_a_default_tournament():
    assert header_type(**NO_FLAGS) == tr.TYPE_DEFAULT == "default"


@pytest.mark.parametrize("flag,expected", [
    ("is_spin", "spin"), ("is_freeroll", "freeroll"), ("is_shootout", "shootout"),
    ("is_knockout", "knockout"), ("is_double_or_nothing", "double_or_nothing"),
    ("is_blast", "blast"),
])
def test_one_flag_names_its_type(flag, expected):
    assert header_type(**{**NO_FLAGS, flag: True}) == expected


def test_spin_and_blast_together_are_a_spin():
    # Older rows may still carry both flags until rebuilt.
    assert header_type(**{**NO_FLAGS, "is_spin": True, "is_blast": True}) == "spin"


# Every other combination of several marks: not checked against Hand2Note's output (no real
# head carries one). Pinned here: a format mark (spin, blast, double or nothing, shootout) beats a
# money mark (freeroll, knockout); between formats the one with the fewest players per table
# wins; between money marks freeroll wins.

def test_every_flag_raised_is_a_spin():
    assert header_type(**{k: True for k in NO_FLAGS}) == "spin"


@pytest.mark.parametrize("fmt", ["is_blast", "is_double_or_nothing", "is_shootout"])
@pytest.mark.parametrize("money", ["is_freeroll", "is_knockout"])
def test_a_format_flag_wins_over_a_money_flag(fmt, money):
    assert header_type(**{**NO_FLAGS, fmt: True, money: True}) == fmt[3:]


def test_between_formats_the_fewest_players_per_table_wins():
    assert header_type(**{**NO_FLAGS, "is_blast": True, "is_double_or_nothing": True,
                          "is_shootout": True}) == "blast"
    assert header_type(**{**NO_FLAGS, "is_double_or_nothing": True,
                          "is_shootout": True}) == "double_or_nothing"


def test_freeroll_wins_over_knockout():
    assert header_type(**{**NO_FLAGS, "is_freeroll": True, "is_knockout": True}) == "freeroll"


def test_the_last_two_flags_are_optional_and_every_flag_is_keyword_only():
    assert header_type(is_spin=False, is_freeroll=False, is_shootout=False,
                       is_knockout=True) == "knockout"
    with pytest.raises(TypeError):
        header_type(True, False, False, False)  # type: ignore[misc]


# ── summary_tournament ──────────────────────────────────────────────────


def test_summary_price_is_buy_in_plus_rake_and_keeps_the_given_fields():
    t = _summary(buy_in=3.0, rake=0.2, currency="EUR", total_players=1250, prize_pool=3750.0)
    assert t == Tournament(1, 42, entry_cost=pytest.approx(3.2), rake=0.2, currency="EUR",
                           knockout_bounty=0.0, total_players=1250, type="default",
                           spin_multiplier=0)


def test_summary_without_rake_or_player_count_reads_them_as_zero():
    t = _summary(buy_in=5.0, rake=None, total_players=None)
    assert (t.entry_cost, t.rake, t.total_players, t.type) == (5.0, 0.0, 0, "default")


def test_summary_with_a_knockout_bounty_is_a_knockout_tournament():
    """The separately printed bounty is part of the cost of each entry."""
    t = _summary(buy_in=4.4, rake=0.6, knockout_bounty=5.0, total_players=6)
    assert (t.type, t.knockout_bounty, t.entry_cost, t.spin_multiplier) == (
        "knockout", 5.0, pytest.approx(10.0), 0)


def test_three_entrants_do_not_make_a_spin():
    """Three entrants also describe a 3-max sit-and-go: the entrant count sets no type."""
    t = _summary(buy_in=0.98, rake=0.02, total_players=3, prize_pool=10.0)
    assert (t.type, t.spin_multiplier, t.entry_cost) == ("default", 0, 1.0)


def test_three_entrants_with_a_bounty_part_are_a_knockout():
    t = _summary(buy_in=1.5, rake=0.2, knockout_bounty=1.5, total_players=3, prize_pool=32.0)
    assert (t.type, t.spin_multiplier, t.knockout_bounty) == ("knockout", 0, 1.5)


def test_a_summary_price_of_zero_is_a_freeroll_and_a_fee_only_price_is_not():
    assert _summary(buy_in=0.0, rake=0.0).is_freeroll
    assert _summary(buy_in=0.0, rake=None).is_freeroll
    fee_only = _summary(buy_in=0.0, rake=0.5)
    assert (fee_only.entry_cost, fee_only.is_freeroll) == (0.5, False)


def test_a_free_or_unpriced_spin_has_multiplier_zero():
    assert _summary(buy_in=0.0, rake=0.0, total_players=3, prize_pool=5.0).spin_multiplier == 0
    assert _summary(buy_in=1.0, rake=0.0, total_players=3,
                    prize_pool=None).spin_multiplier == 0


def test_a_negative_bounty_is_no_knockout_and_other_player_counts_no_spin():
    assert _summary(knockout_bounty=-1.0).type == "default"
    assert _summary(total_players=2, prize_pool=50.0).spin_multiplier == 0
    assert _summary(total_players=4, prize_pool=50.0).type == "default"


# ── merge ───────────────────────────────────────────────────────────────


def test_merge_with_nothing_returns_the_first_record_unchanged():
    a = Tournament(1, 9, entry_cost=2.0, rake=0.1, currency="USD", type="knockout")
    assert merge(a, None) == a


def test_merge_takes_what_the_summary_states_even_below_the_heads():
    """The summary leads for every figure it states, smaller ones included."""
    a = Tournament(1, 9, entry_cost=3.2, rake=0.3, total_players=2000, spin_multiplier=10)
    b = Tournament(1, 9, entry_cost=3.0, rake=0.2, total_players=1250, spin_multiplier=2)
    m = merge(a, b)
    assert (m.entry_cost, m.rake, m.total_players, m.spin_multiplier) == (3.0, 0.2, 1250, 2)


def test_merge_fills_from_the_heads_what_the_summary_leaves_unsaid():
    a = Tournament(1, 9, entry_cost=3.2, rake=0.2, total_players=9, spin_multiplier=10)
    m = merge(a, Tournament(1, 9, entry_cost=None))
    assert (m.entry_cost, m.rake, m.total_players, m.spin_multiplier) == (3.2, 0.2, 9, 10)


def test_a_free_tournament_titled_with_its_prize_pool_costs_nothing():
    """A title like "$10,000 Sample Freeroll" can put the prize pool in the price field.
    The summary gives the actual buy-in of $0, so a player with no winnings breaks even.
    This rule has not been checked against Hand2Note's output."""
    hands = Tournament(1, 150000009, entry_cost=10000.0, rake=0.0, currency="USD",
                       type="knockout")
    s = summary_tournament(1, 150000009, buy_in=0.0, rake=0.0, currency="USD",
                           knockout_bounty=0.0, total_players=2000, prize_pool=10000.0)
    t = merge(hands, s)
    assert t.entry_cost == 0.0
    r = Result(place=875, won=0.0, has_summary=True)
    assert tr.net_won(r, t) == 0.0


def test_merge_keeps_the_first_records_identity():
    m = merge(Tournament(1, 9), Tournament(2, 10, entry_cost=1.0))
    assert (m.site_id, m.tournament_id, m.entry_cost) == (1, 9, 1.0)


def test_merge_takes_the_summarys_currency_when_it_states_one():
    assert merge(Tournament(1, 9, currency=None), Tournament(1, 9, currency="EUR")).currency == "EUR"
    assert merge(Tournament(1, 9, currency="USD"), Tournament(1, 9, currency="EUR")).currency == "EUR"
    assert merge(Tournament(1, 9, currency="USD"), Tournament(1, 9, currency="")).currency == "USD"
    assert merge(Tournament(1, 9, currency="USD"), Tournament(1, 9, currency=None)).currency == "USD"


def test_summary_cannot_borrow_a_price_in_another_currency():
    head = Tournament(1, 9, currency="USD", entry_cost=10.0, rake=0.5, knockout_bounty=2)
    merged = merge(head, Tournament(1, 9, currency="EUR", entry_cost=None))
    assert (merged.currency, merged.entry_cost, merged.rake, merged.knockout_bounty) == (
        "EUR", None, 0, 0)


def test_merge_takes_the_summarys_bounty_part_when_positive():
    assert merge(Tournament(1, 9, knockout_bounty=5.0),
                 Tournament(1, 9, knockout_bounty=2.0)).knockout_bounty == 2.0
    assert merge(Tournament(1, 9, knockout_bounty=5.0),
                 Tournament(1, 9, knockout_bounty=0.0)).knockout_bounty == 5.0


def test_merge_takes_the_summarys_type_unless_it_is_default():
    spin = Tournament(1, 9, type="spin")
    assert merge(Tournament(1, 9, type="default"), spin).type == "spin"
    assert merge(Tournament(1, 9, type="knockout"), spin).type == "spin"
    assert merge(Tournament(1, 9, type="knockout"), Tournament(1, 9)).type == "knockout"
    assert merge(Tournament(1, 9, type="default"), Tournament(1, 9)).type == "default"


def test_merge_takes_name_and_speed_from_the_heads_and_ors_the_marks():
    a = Tournament(1, 9, name="Daily", speed=None, is_knockout=True)
    b = Tournament(1, 9, name="Daily Big", speed="turbo", bounty_stated=True)
    m = merge(a, b)
    assert (m.name, m.speed, m.is_knockout, m.bounty_stated) == ("Daily", "turbo", True, True)


def test_hands_record_merged_with_its_summary():
    """A Bounty Hunters head ($3.20, no rake printed) and its summary ($3.00 + $0.20,
    1,250 players): the summary's price, rake, players and currency; the heads' type."""
    hands = Tournament(1, 150000001, entry_cost=3.2, rake=0.0, currency=None,
                       knockout_bounty=0.0, type="knockout")
    s = summary_tournament(1, 150000001, buy_in=3.0, rake=0.2, currency="USD",
                           knockout_bounty=0.0, total_players=1250, prize_pool=3750.0)
    m = merge(hands, s)
    assert (m.entry_cost, m.rake, m.currency, m.total_players, m.type) == (
        pytest.approx(3.2), 0.2, "USD", 1250, "knockout")


# ── a player's result lines over the hands (hero_results) ──────────────────────────────


def _lines_db(lines):
    """A workspace with one PokerStars tournament (id 77) and one player, Hero, whose hands
    carry `lines` = (played_at, place, won, bounty, rebuy), stored in the order given."""
    import duckdb

    from app.db import init_schema
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO players (id, site_id, username) VALUES (1, 2, 'Hero')")
    for i, (at, place, won, bounty, rebuy) in enumerate(lines):
        conn.execute(
            "INSERT INTO hands (id, workspace_id, site_id, played_at, game_type, stakes,"
            " sb_amount, bb_amount, table_size, raw_text, session_type, tournament_id)"
            " VALUES (?, 1, 2, ?, 'NLHE', '50/100', 50, 100, 6, '', 'tournament', 77)",
            [f"h{i}", at])
        conn.execute(
            "INSERT INTO hand_players (id, workspace_id, hand_id, player_id, seat, position,"
            " stack, is_tournament, won_chips, t_place, t_won, t_bounty_won, t_rebuy, t_addon)"
            " VALUES (?, 1, ?, 1, 1, 'BTN', 1000, TRUE, 0, ?, ?, ?, ?, 0)",
            [i + 1, f"h{i}", place, won, bounty, rebuy])
    return conn


def test_a_later_place_line_supersedes_an_earlier_one():
    """Not checked against Hand2Note's output. A player busts 120th, re-enters and
    finishes 30th with a prize; the hands are stored out of time order. The place and the
    prize come from the latest hand stating one."""
    conn = _lines_db([("2026-01-01 22:00", 30, 4.5, None, None),
                      ("2026-01-01 20:00", 120, 0.0, None, None)])
    _, r = tr.hero_results(conn, 1, [(2, 77, 1)])[(2, 77, 1)]
    assert (r.place, r.won, r.has_hand_result) == (30, 4.5, True)


def test_bounty_and_rebuy_lines_add_up_per_hand():
    """Two rebuy lines of 2.00 count 4.0 and two rebuys (as Hero in the PokerStars rebuy
    tournament 3100000001 of the fixtures); bounties add up the same way (not checked against
    Hand2Note's output)."""
    conn = _lines_db([("2026-01-01 20:00", 0, 0.0, 2.5, 2.0),
                      ("2026-01-01 21:00", 0, 0.0, 1.25, 2.0)])
    _, r = tr.hero_results(conn, 1, [(2, 77, 1)])[(2, 77, 1)]
    assert (r.bounty_won, r.rebuy, r.rebuys, r.place) == (3.75, 4.0, 2, 0)
    assert not r.result_known


def test_a_bust_followed_by_more_play_is_a_reentry_and_the_finish_is_pending():
    conn = _lines_db([("2026-01-01 20:00", 18, 0.0, None, None),
                      ("2026-01-01 20:30", None, None, None, None)])
    conn.execute("UPDATE hand_players SET won_chips = -1000 WHERE hand_id = 'h0'")
    _, r = tr.hero_results(conn, 1, [(2, 77, 1)])[(2, 77, 1)]
    assert (r.bust_outs, r.counted_reentries, r.result_known) == (1, 1, False)


# ── the summary's price as stored (hero_results) ───────────────────────────────────────


def _summaries_db(rows):
    """A workspace with one player (id 1, GGPoker) and stored summaries `rows` =
    (tournament id, buy_in, rake, prize_pool, is_spin_title); no hands, no result rows."""
    import duckdb

    from app.db import init_schema
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO players (id, site_id, username) VALUES (1, 1, 'Hero')")
    for tid, buy_in, rake, pool, spin in rows:
        conn.execute(
            "INSERT INTO tournament_summaries (workspace_id, site_id, tournament_id, raw_text,"
            " currency, buy_in, rake, prize_pool, is_spin_title)"
            " VALUES (1, 1, ?, '', 'USD', ?, ?, ?, ?)", [tid, buy_in, rake, pool, spin])
    return conn


def test_a_stored_summary_without_a_buy_in_line_states_no_price():
    """A zero buy-in stored without a fee is a price line that was not read (a freeroll's
    summary prints its zero fee); a zero buy-in with a zero fee is a freeroll."""
    conn = _summaries_db([(1, 0, None, None, False), (2, 0, 0, None, False),
                          (3, 5, None, None, False)])
    res = tr.hero_results(conn, 1, [(1, 1, 1), (1, 2, 1), (1, 3, 1)])
    assert res[(1, 1, 1)][0].entry_cost is None and not res[(1, 1, 1)][0].is_freeroll
    assert res[(1, 2, 1)][0].entry_cost == 0.0 and res[(1, 2, 1)][0].is_freeroll
    assert res[(1, 3, 1)][0].entry_cost == 5.0


def test_a_spin_titled_summary_takes_its_multiplier_from_the_prize_pool():
    """Prize pool / full price, to the nearest whole number; no pool leaves it unknown."""
    conn = _summaries_db([(1, 0.98, 0.02, 9.99, True), (2, 1, 0, None, True),
                          (3, 1, 0, 10, False)])
    res = tr.hero_results(conn, 1, [(1, 1, 1), (1, 2, 1), (1, 3, 1)])
    assert (res[(1, 1, 1)][0].type, res[(1, 1, 1)][0].spin_multiplier) == ("spin", 10)
    assert (res[(1, 2, 1)][0].type, res[(1, 2, 1)][0].spin_multiplier) == ("spin", 0)
    assert (res[(1, 3, 1)][0].type, res[(1, 3, 1)][0].spin_multiplier) == ("default", 0)
