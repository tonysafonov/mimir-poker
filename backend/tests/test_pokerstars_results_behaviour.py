"""Behaviour of the PokerStars tournament result lines (pokerstars._read_result and the
tournament results parse_hand_history returns).

Example-based: each test gives the text of a result line after the player's name (or a whole
hand) and the result it records. A result record holds place (int) and won / bounty_won /
rebuy / addon (Decimal, kept with the digits as written); the function returns True when the
line is a result line and False when it is not.
"""
from decimal import Decimal
from pathlib import Path

import pytest

from app.parsers import pokerstars
from app.parsers.pokerstars import _read_result

D = Decimal
FIXTURE = Path(__file__).parent / "fixtures" / "pokerstars" / "tournament_basic.txt"


def read(rest, res=None, *, has_bounty=False, seat_bounty=None):
    """(return value, record after) for one line applied to a copy of `res`."""
    res = dict(res or {})
    ok = _read_result(rest, res, has_bounty=has_bounty, seat_bounty=dict(seat_bounty or {}))
    return ok, res


def same(a: dict, b: dict) -> bool:
    """Equal records, Decimal exponents included ("30.00" is not "30")."""
    return {k: str(v) for k, v in a.items()} == {k: str(v) for k, v in b.items()}


# ── Finished in a place ───────────────────────────────────────────────


def test_finished_without_a_prize_records_the_place_and_zero_won():
    ok, res = read(" finished the tournament in 4th place")
    assert ok and same(res, {"place": 4, "won": D(0)})
    assert isinstance(res["place"], int)


def test_finished_with_a_dollar_prize_keeps_the_written_digits():
    ok, res = read(" finished the tournament in 2nd place and received $30.00.")
    assert ok and same(res, {"place": 2, "won": D("30.00")})


@pytest.mark.parametrize("prize, won", [
    ("€1.20", "1.20"), ("£5", "5"), ("C$12.34", "12.34"), ("$ 7.25", "7.25"),
    ("1,250.50 FPP", "1250.50"), ("$1,234,567.8", "1234567.8"), ("$0.00", "0.00"),
])
def test_finished_prize_in_any_currency_or_none(prize, won):
    """A prize may carry $, €, £ or C$, a space after the sign, or no sign at all;
    thousands commas are dropped."""
    ok, res = read(f" finished the tournament in 3rd place and received {prize}")
    assert ok and same(res, {"place": 3, "won": D(won)})


@pytest.mark.parametrize("tail", [
    " and received T$5", " and received  $5", "  and received $5", " and received $.50",
    " and received", " with $5",
])
def test_finished_with_an_unreadable_prize_records_zero_won(tail):
    """T$ is no currency sign, the spacing must be exact and a number starts with a digit."""
    ok, res = read(" finished the tournament in 4th place" + tail)
    assert ok and same(res, {"place": 4, "won": D(0)})


def test_finished_prize_number_stops_where_the_pattern_stops():
    assert same(read(" finished the tournament in 4th place and received $5.5.5")[1],
                {"place": 4, "won": D("5.5")})
    assert same(read(" finished the tournament in 4th place and received $1,23")[1],
                {"place": 4, "won": D("1")})


def test_finished_place_suffix_and_spacing():
    """Any word suffix after the digits, any whitespace before "place"; no suffix is fine,
    leading zeros are read as a number."""
    assert read(" finished the tournament in 12 place")[1]["place"] == 12
    assert read(" finished the tournament in 12th\tplace")[1]["place"] == 12
    assert read(" finished the tournament in 007th place")[1]["place"] == 7
    assert read(" finished the tournament in 4th placement")[1]["place"] == 4


@pytest.mark.parametrize("rest", [
    " finished the tournament in 12thplace", " finished the tournament in place",
    " finished the tournament in 1,000th place", "  finished the tournament in 4th place",
    "finished the tournament in 4th place", " Finished the tournament in 4th place",
    " finished in 4th place",
])
def test_malformed_finished_lines_are_no_result_lines(rest):
    assert read(rest) == (False, {})


def test_finished_overwrites_an_earlier_place_and_prize():
    prior = {"place": 3, "won": D("7.00"), "bounty_won": D("2")}
    ok, res = read(" finished the tournament in 4th place", prior)
    assert ok and same(res, {"place": 4, "won": D(0), "bounty_won": D("2")})


# ── Wins the tournament ───────────────────────────────────────────────


def test_winner_of_a_knockout_gets_no_bounty_from_the_seat_bounties():
    """The win line never writes bounty_won, in a knockout or not: a player's bounty is only
    what the knockout lines state for that player (not checked against Hand2Note's output)."""
    ok, res = read(" wins the tournament and receives $50.00 - congratulations!",
                   has_bounty=True, seat_bounty={"Hero": D("12.50"), "Villain": D("7.50")})
    assert ok and same(res, {"place": 1, "won": D("50.00")})
    assert "bounty_won" not in res


def test_winner_of_a_knockout_keeps_the_bounty_lines_read_before():
    ok, res = read(" wins the tournament", {"bounty_won": D("4")}, has_bounty=True)
    assert ok and same(res, {"place": 1, "bounty_won": D("4")})
    ok, res = read(" wins the tournament", {"bounty_won": D("2")}, has_bounty=True,
                   seat_bounty={"A": D("5"), "B": D("5"), "C": D("2.25")})
    assert ok and same(res, {"place": 1, "bounty_won": D("2")})


def test_winner_of_a_tournament_without_bounty_keeps_the_bounty_lines():
    ok, res = read(" wins the tournament", {"bounty_won": D("1.25")},
                   seat_bounty={"Hero": D("12.50")})
    assert ok and same(res, {"place": 1, "bounty_won": D("1.25")})


@pytest.mark.parametrize("rest", [
    " wins the tournament", " wins the tournament and receives T$5",
    " wins the tournament #3100000001 and receives $5", " wins the tournament  and receives $5",
])
def test_winner_without_a_readable_prize_keeps_the_earlier_won(rest):
    ok, res = read(rest, {"won": D("3.30"), "place": 2})
    assert ok and same(res, {"place": 1, "won": D("3.30")})


@pytest.mark.parametrize("prize, won", [("€12", "12"), ("C$3", "3"), ("500", "500"),
                                        ("1,500 FPP", "1500"), ("$ 9", "9"), ("$0", "0")])
def test_winner_prize_forms(prize, won):
    ok, res = read(" wins the tournament and receives " + prize)
    assert ok and same(res, {"place": 1, "won": D(won)})


def test_wins_the_tournament_needs_the_exact_lowercase_words():
    """"wins the tournament" followed by anything is a win; other spellings are no result
    lines."""
    assert read(" wins the tournament bounty $5") == (True, {"place": 1})
    assert read(" wins the tournamentX") == (True, {"place": 1})
    assert read(" wins the tournaments") == (True, {"place": 1})
    assert read(" wins the Tournament #123") == (False, {})
    assert read(" wins the tournamen") == (False, {})


def test_winner_prize_must_follow_the_words_directly():
    for rest in (" wins the tournament, receives $5", " wins the tournament and receives\t$5",
                 " wins the tournament receives $5"):
        assert read(rest) == (True, {"place": 1})
    assert same(read(" wins the tournament and receives $5 - and wins a $7 ticket")[1],
                {"place": 1, "won": D("5")})
    assert same(read(" wins the tournament and receives 1,000 chips and $5")[1],
                {"place": 1, "won": D("1000")})


# ── Wins an entry / a ticket ──────────────────────────────────────────


def test_entry_without_an_amount_is_a_result_line_without_a_prize():
    assert read(" wins an entry to tournament #3999") == (True, {})
    assert read(" wins an entry to tournament #3999.", {"won": D("1")}) == (True, {"won": D("1")})


@pytest.mark.parametrize("rest, won", [
    (" wins an entry to tournament #3999 ($215)", "215"),
    (" wins a ticket worth €2.50", "2.50"),
    (" wins a ticket worth $5", "5"),
    (" wins a $5 ticket", "5"),
    (" wins a $5.00 ticket.", "5.00"),
    (" wins a C$ 7.25 ticket", "7.25"),
])
def test_entry_or_ticket_with_a_signed_amount_sets_won(rest, won):
    ok, res = read(rest, {"won": D("1")})
    assert ok and same(res, {"won": D(won)})


@pytest.mark.parametrize("rest", [
    " wins a T$5 voucher", " wins a $10 ticket and $5 more", " wins anything 5", " wins an",
    " wins an entry", " wins a ticket", " wins a Step 3 ticket", " wins a 5 ticket",
    " wins a $5.00 ticket!", " wins a ticket worth $5 and €6", " wins an entry to tournament $5",
])
def test_text_that_only_resembles_a_ticket_or_entry_is_no_result_line(rest):
    """Ticket and entry lines are whole-line patterns (not checked against Hand2Note's
    output); anything else starting with " wins a" is not a result line."""
    assert read(rest, {"won": D("1")}) == (False, {"won": D("1")})


# ── Bounty lines ──────────────────────────────────────────────────────


def test_bounty_line_reads_the_amount_right_after_wins():
    ok, res = read(" wins $7.50 for eliminating Villain and their own bounty increases by "
                   "$7.50 to $20")
    assert ok and same(res, {"bounty_won": D("7.50")})
    ok, res = read(" wins $5.00 for eliminating Villain", {"bounty_won": D("2"), "place": 3})
    assert ok and same(res, {"bounty_won": D("7.00"), "place": 3})
    ok, res = read(" wins $2 for eliminating X", {"bounty_won": D("12.25"), "place": "1"})
    assert ok and same(res, {"bounty_won": D("14.25"), "place": "1"})


@pytest.mark.parametrize("rest, amount", [
    (" wins 2,500 for eliminating X", "2500"), (" wins $1,250.50 for eliminating Villain", "1250.50"),
    (" wins $ 5 for eliminating Villain", "5"), (" wins 5 for eliminating Villain", "5"),
    (" wins €0.94 for splitting the elimination of A and B", "0.94"),
    (" wins $5.00 for eliminating Villain.", "5.00"),
])
def test_bounty_line_forms(rest, amount):
    ok, res = read(rest)
    assert ok and same(res, {"bounty_won": D(amount)})


@pytest.mark.parametrize("rest", [
    " wins nothing", " wins ", " wins 0", " wins 5", " wins $0", " wins the pot (500)",
    " wins the bounty", " wins for eliminating Player123", " wins $.75 for eliminating R",
    " wins T$5 for eliminating Villain", " wins 1,000FPP for eliminating Villain",
    " wins $5.5.5 for eliminating Villain", " wins the $5 bounty for eliminating Other",
    " wins $1.25 bounty for eliminating A and B", " wins €0.50 bounty",
])
def test_other_wins_lines_are_no_result_lines(rest):
    """A bounty is read only from "wins <amount> for eliminating <name>" (or "for splitting
    the elimination of"), not checked against Hand2Note's output."""
    prior = {"bounty_won": D("1.25")}
    assert read(rest, prior) == (False, {"bounty_won": D("1.25")})


def test_bounty_sums_keep_decimal_exponents():
    res = {}
    for rest in (" wins 1.5 for eliminating A", " wins 1.50 for eliminating B"):
        _read_result(rest, res, has_bounty=False, seat_bounty={})
    assert same(res, {"bounty_won": D("3.00")})


def test_order_of_bounty_line_and_win_does_not_matter_in_a_knockout():
    seats = {"A": D("5"), "B": D("5"), "C": D("2.25")}
    before, after = {}, {}
    for rest in (" wins $2 for eliminating X", " wins the tournament"):
        _read_result(rest, before, has_bounty=True, seat_bounty=seats)
    for rest in (" wins the tournament", " wins $2 for eliminating X"):
        _read_result(rest, after, has_bounty=True, seat_bounty=seats)
    assert same(before, {"place": 1, "bounty_won": D("2")})
    assert same(after, {"place": 1, "bounty_won": D("2")})
    assert seats == {"A": D("5"), "B": D("5"), "C": D("2.25")}


# ── Rebuy / add-on ────────────────────────────────────────────────────


@pytest.mark.parametrize("rest, amount", [
    (" re-buys and receives 3000 chips for $2.00", "2.00"),
    (" re-buys and receives 3000 chips for 2 FPP", "2"),
    (" re-buys and receives 3000 chips for C$1.50", "1.50"),
    (" re-buys and receives 3000 chips for T$2", "2"),
    (" re-buys and receives 3000 chips ($2.00)", "2.00"),
    (" re-buys and receives 1,500 chips for $1,000.00", "1000.00"),
    (" re-buys and receives $5 for $6", "6"),
    (" re-buys and receives 1500 chips for 5 and $6", "5"),
    (" re-buys and receives 1500 chips for $5 for $6", "5"),
    (" re-buys and receives for $5", "5"),
])
def test_rebuy_amount(rest, amount):
    ok, res = read(rest)
    assert ok and same(res, {"rebuy": D(amount)})


def test_addon_amount():
    assert same(read(" takes the add-on and receives 5000 chips for $1.00")[1],
                {"addon": D("1.00")})
    assert same(read(" takes the add-on and receives 2000 chips forfeit $3")[1],
                {"addon": D("3")})


def test_rebuy_without_an_amount_is_a_result_line_that_changes_nothing():
    assert read(" re-buys and receives 3000 chips") == (True, {})
    assert read(" takes the add-on and receives 5000 chips for free") == (True, {})
    assert read(" re-buys and receives 1500 chips for -5") == (True, {})
    assert read(" re-buys and receives 1500 chips for $-5") == (True, {})


def test_second_rebuy_line_overwrites():
    res = {}
    for rest in (" re-buys and receives 3000 chips for $2.00",
                 " re-buys and receives 3000 chips for $3.00"):
        _read_result(rest, res, has_bounty=False, seat_bounty={})
    assert same(res, {"rebuy": D("3.00")})


# ── Not result lines ──────────────────────────────────────────────────


@pytest.mark.parametrize("rest", [
    "", " ", " wins", " Wins $2 for eliminating V", " won the tournament", " folds",
    " collected 1030 from pot", " re-buys", " takes the add-on",
    " takes the addon and receives 2000 chips for $1", " rebuys and receives 3000 chips for $2",
    " re-buys and receive 1500 chips for $5", " takes the add on and receives 3000 chips for $5",
    " finished the tournament in x place",
])
def test_other_lines_are_no_result_lines_and_leave_the_record_alone(rest):
    prior = {"place": 3, "won": D("7.00")}
    ok, res = read(rest, prior)
    assert ok is False and same(res, prior)


# ── Whole hands ───────────────────────────────────────────────────────


def _hands():
    return pokerstars.split_hands(FIXTURE.read_text(encoding="utf-8"))


def test_knockout_final_hand_results():
    r = pokerstars.parse_hand_history(_hands()[1]).tournament_results
    assert (r["Hero"].place, r["Hero"].won, r["Hero"].bounty_won) == (1, D("50.00"), D("7.50"))
    assert (r["Villain"].place, r["Villain"].won, r["Villain"].bounty_won) == (2, D("30.00"), 0)


def test_rebuy_line_before_the_seats_and_place_line_after_the_showdown():
    hands = _hands()
    assert pokerstars.parse_hand_history(hands[3]).tournament_results["Hero"].rebuy == D("2.00")
    r = pokerstars.parse_hand_history(hands[0]).tournament_results
    assert {u: (x.place, x.won) for u, x in r.items()} == {"Delta": (4, 0)}


def test_collected_line_is_not_taken_for_a_result():
    p = pokerstars.parse_hand_history(_hands()[0])
    assert p.collected == {"Hero": D("1030")}


def test_result_lines_in_the_summary_are_ignored():
    text = _hands()[2].replace("Seat 3: Charlie (big blind) folded before Flop",
                               "Seat 3: Charlie (big blind) folded before Flop\n"
                               "Charlie finished the tournament in 3rd place")
    assert pokerstars.parse_hand_history(text).tournament_results == {}


# ── A hand line and its owner (record_result_line) ────────────────────


def test_a_line_belongs_to_the_longest_seated_name_it_starts_with():
    names = ["Al", "Al Bo", "Al Bo Cy"]
    results: dict = {}
    for line in ("Al Bo Cy finished the tournament in 3rd place and received $2.00",
                 "Al Bo finished the tournament in 2nd place",
                 "Al wins the tournament and receives $9"):
        assert pokerstars.record_result_line(line, names, results, has_bounty=False,
                                             seat_bounty={})
    assert {u: (r["place"], r["won"]) for u, r in results.items()} == {
        "Al Bo Cy": (3, D("2.00")), "Al Bo": (2, D(0)), "Al": (1, D(9))}


def test_a_line_that_is_no_result_leaves_no_empty_record():
    results: dict = {}
    for line in ("Al: folds", "Al has returned", "Zed finished the tournament in 2nd place"):
        assert not pokerstars.record_result_line(line, ["Al"], results, has_bounty=False,
                                                 seat_bounty={})
    assert results == {}


def test_only_the_longest_owner_is_tried():
    results: dict = {}
    assert pokerstars.record_result_line("Alpha wins the tournament", ["Al", "Alpha"], results,
                                         has_bounty=False, seat_bounty={})
    assert not pokerstars.record_result_line("Alphabet wins the tournament", ["Al", "Alpha"],
                                             results, has_bounty=False, seat_bounty={})
    assert not pokerstars.record_result_line("Hero wins 5", ["Hero"], results,
                                             has_bounty=False, seat_bounty={})
    assert results == {"Alpha": {"place": 1}}


def test_the_same_knockout_line_twice_adds_twice():
    results: dict = {}
    for _ in range(2):
        assert pokerstars.record_result_line("Al wins $1.25 for eliminating Al Bo",
                                             ["Al", "Al Bo"], results, has_bounty=True,
                                             seat_bounty={"Al": D("5")})
    assert same(results["Al"], {"bounty_won": D("2.50")})


def test_a_result_line_with_nothing_readable_still_makes_a_record():
    results: dict = {}
    assert pokerstars.record_result_line("Al re-buys and receives 1500 chips", ["Al"], results,
                                         has_bounty=False, seat_bounty={})
    assert results == {"Al": {}}


# ── Tournament heads ──────────────────────────────────────────────────


@pytest.mark.parametrize("start, head", [
    ("PokerStars Hand #230000000001: Tournament #3100000001, ", True),
    ("PokerStars Game #1: Tournament ", True),
    ("PokerStars Zoom Hand #1: Zoom Tournament ", True),
    ("PokerStars Hand #1:  Tournament #5, ", True),
    ("PokerStars Hand #229: Hold'em No Limit ($0.01/$0.02 USD) - ", False),
    ("PokerStars Hand #x: Tournament #5, ", False),
    ("  PokerStars Hand #1: Tournament ", False),
    ("﻿PokerStars Hand #1: Tournament ", False),
    ("pokerstars Hand #1: Tournament ", False),
    ("PokerStars Home Game Hand #229: Tournament ", False),
    ("", False),
])
def test_tournament_head_openings(start, head):
    assert pokerstars.is_tournament_head(start.encode()) is head
    assert pokerstars.is_tournament_header(start) is head
