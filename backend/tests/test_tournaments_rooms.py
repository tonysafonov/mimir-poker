"""Tournaments 4: tournament hands and summaries of PokerStars, 888poker, Winamax and
partypoker.

Every fixture (tests/fixtures/<room>/tournament_basic.txt) and every summary text below is
CONSTRUCTED in each room's hand / summary format (hands and tournament
summaries); no real tournament file of these rooms is in the repo.
Expected values follow Hand2Note's rules (named at each test), not our output.
"""

from __future__ import annotations

import io
import json
import zipfile
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import tournament_results as tr
from app.api.import_hands import _process_hands, _run_rebuild_sync, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.money import compute_hand_money
from app.parsers import detect_parser, partypoker, poker888, pokerstars, winamax
from app.parsers import poker888_summary, winamax_summary
from app.parsers.common import SESSION_TOURNAMENT
from app.reports import chain as chain_mod
from app.tournament_summaries import import_texts, is_summary_text, parse

FIX = Path(__file__).parent / "fixtures"
ROOMS = {"pokerstars": pokerstars, "poker888": poker888, "winamax": winamax,
         "partypoker": partypoker}
D = Decimal


def _text(room: str) -> str:
    return (FIX / room / "tournament_basic.txt").read_text(encoding="utf-8")


def _hands(room: str) -> list[str]:
    mod = ROOMS[room]
    return [h.strip() for h in mod.split_hands(_text(room)) if h.strip()]


def _parsed(room: str) -> dict:
    mod = ROOMS[room]
    return {p.hand_id: p for p in (mod.parse_hand_history(h) for h in _hands(room))}


# ── Every room: tournament fields, money ─────────────────────────────────


@pytest.mark.parametrize("room", sorted(ROOMS))
def test_every_fixture_hand_is_a_tournament_hand_with_no_rake(room):
    """Hand2Note: a tournament hand carries no rake (rake 0 whatever the pot line says) and its
    winnings add up to 0 chips."""
    mod = ROOMS[room]
    for h in _hands(room):
        p = mod.parse_hand_history(h)
        assert p.session_type == SESSION_TOURNAMENT and p.tournament is not None
        assert mod.tournament_info(h) == p.tournament       # the stored-head reader agrees
        assert mod.is_tournament_head(h.encode()[:4096])
        m = compute_hand_money(p)
        assert sum(pm.won for pm in m.players.values()) == 0, p.hand_id
        assert m.total_rake == 0 and p.fees == 0


@pytest.mark.parametrize("room", sorted(ROOMS))
def test_cash_fixtures_are_no_tournament_heads(room):
    mod = ROOMS[room]
    for f in sorted((FIX / room).glob("*.txt")):
        if f.name.startswith("tournament_"):
            continue
        text = f.read_text(encoding="utf-8-sig", errors="replace")
        head = text.lstrip("﻿").encode()[:4096]
        assert not mod.is_tournament_head(head), f.name
        for h in mod.split_hands(text):
            if h.strip():
                try:
                    assert mod.tournament_info(h) is None, f.name
                except ValueError:
                    pass   # a hand-written cash fixture the head reader can't read


# ── PokerStars ──────────────────────────────────────────────────────────


_PS_TAIL = "\nTable '{tid} 1' 9-max Seat #1 is the button\nSeat 1: a (1500 in chips)\n"


def _ps_head(middle: str, level="Level I (10/20)", tid=2, table=None):
    line = (f"PokerStars Hand #1: Tournament #{tid}, {middle} - {level}"
            " - 2024/01/01 10:00:00 ET")
    return line + (table if table is not None else _PS_TAIL.format(tid=tid))


@pytest.mark.parametrize("middle,expect", [
    # "Freeroll" in the header marks a freeroll
    ("Freeroll  Hold'em No Limit", dict(buy_in=D(0), rake=None, currency=None, is_freeroll=True)),
    # "$X+$R": BuyIn X, Rake R; the code after the price wins over the symbol
    ("$1.84+$0.16 USD Hold'em No Limit", dict(buy_in=D("1.84"), rake=D("0.16"), currency="USD")),
    ("€9+€1 EUR Hold'em No Limit", dict(buy_in=D(9), rake=D(1), currency="EUR")),
    ("$10+$1 CAD Hold'em No Limit", dict(buy_in=D(10), rake=D(1), currency="CAD")),
    # "$X+$B+$R": the middle part is the knockout bounty
    ("$4.40+$5+$0.60 USD Hold'em No Limit",
     dict(buy_in=D("4.40"), knockout_bounty=D(5), rake=D("0.60"), is_knockout=True)),
    # FPP / SC: points currency
    ("100FPP Hold'em No Limit", dict(buy_in=D(100), currency="FPP")),
    ("0.25 SC Hold'em No Limit", dict(buy_in=D("0.25"), currency="FPP")),
])
def test_pokerstars_header_prices(middle, expect):
    info = pokerstars.tournament_info(_ps_head(middle))
    for k, v in expect.items():
        assert getattr(info, k) == v, k
    assert info.tournament_id == 2 and info.name == ""


def test_pokerstars_header_forms():
    # "(Bounty X)" before "#T" is a knockout bounty
    info = pokerstars.tournament_info(
        "PokerStars Hand #1: Tournament (Bounty $2) #7, $3+$0.30 USD Hold'em No Limit - "
        "Level II (15/30) - 2024/01/01 10:00:00 ET" + _PS_TAIL.format(tid=7))
    assert (info.knockout_bounty, info.is_knockout, info.entry_cost) == (
        D(2), True, D("5.30"))
    # Match Round = shootout; Roman levels; header ante forms
    hid, price, tid, shootout, level, sb, bb, ante, _ = pokerstars.parse_tournament_header(
        "PokerStars Hand #9: Tournament #2, $1+$0.10 USD Hold'em No Limit - Match Round 2, "
        "Level XIV (300/600 - BB Ante 600) - 2024/01/01 10:00:00 ET")
    assert (shootout, level, sb, bb, ante) == (True, 14, 300, 600, 600)
    *_, ante, _ = pokerstars.parse_tournament_header(
        "PokerStars Hand #9: Tournament #2, $1+$0.10 USD Hold'em No Limit - "
        "Level IV (25/50 - Ante 5) - 2024/01/01 10:00:00 ET")
    assert ante == 5
    # Zoom tournaments and a bracketed note before the date
    *_, level, sb, bb, ante, tail = pokerstars.parse_tournament_header(
        "PokerStars Zoom Hand #9: Tournament #2, $1+$0.10 USD Hold'em No Limit - "
        "Level 3 (20/40) [Final Table] - 2024/01/01 10:00:00 ET")
    assert (level, ante, tail) == (3, None, "2024/01/01 10:00:00 ET")
    # ClubId tables and the "(n)" table-number form. Size alone identifies no product.
    for table, spin in (("Table 'ClubId:123,Table:Daily 4' 3-max Seat #1 is the button", False),
                        ("Table 'Spin & Go 1' 3-max Seat #1 is the button", True),
                        ("Table '2 1'(5) 6-max Seat #1 is the button", False)):
        info = pokerstars.tournament_info(
            _ps_head("$1+$0.10 USD Hold'em No Limit", table="\n" + table))
        assert info.is_spin is spin


@pytest.mark.parametrize("middle", [
    "2500+250 Hold'em No Limit",            # no currency: play money (not imported)
    "$1+$0.10 USD Omaha Pot Limit",          # other games: not imported, as for cash
    "$1+$0.10 USD Hold'em Limit",
])
def test_pokerstars_rejected_headers(middle):
    with pytest.raises(ValueError):
        pokerstars.tournament_info(_ps_head(middle))


def test_pokerstars_hand_fields_and_results():
    ps = _parsed("pokerstars")
    p1 = ps["230000000001"]
    assert (p1.stakes, p1.level, p1.ante, float(p1.sb_amount), float(p1.bb_amount)) == (
        "20/40", 3, 5, 20.0, 40.0)
    assert p1.tournament.entry_cost == D(2) and p1.tournament.currency == "USD"
    # "finished the tournament in 4th place" with no prize: place 4, won 0
    assert {u: (r.place, r.won) for u, r in p1.tournament_results.items()} == {"Delta": (4, 0)}
    p2 = ps["230000000002"]
    r = p2.tournament_results
    assert (r["Villain"].place, r["Villain"].won) == (2, D("30.00"))
    # "wins the tournament and receives $50.00": place 1 and won 50.00; the winner's bounty
    # won is only the "wins $7.50 for eliminating" line, nothing from the seats' bounties
    # (not checked against Hand2Note's output)
    assert (r["Hero"].place, r["Hero"].won, r["Hero"].bounty_won) == (1, D("50.00"), D("7.50"))
    # Rebuy line before the seats: "re-buys and receives 3000 chips for $2.00"
    assert ps["230000000004"].tournament_results["Hero"].rebuy == D("2.00")
    # A seat the room marks "is sitting out" that posted stays (Hand2Note's tournament rule)
    assert [s["username"] for s in ps["230000000003"].seats] == ["Hero", "Sleepy", "Charlie"]


def test_pokerstars_bounty_lines_add_up_without_a_win():
    text = _hands("pokerstars")[1].replace(
        "Hero wins the tournament and receives $50.00 - congratulations!\n",
        "Hero wins the $5 bounty for eliminating Other\n")
    r = pokerstars.parse_hand_history(text).tournament_results["Hero"]
    # "wins the $5 bounty for eliminating" is not a knockout line: only the 7.50 counts
    assert (r.place, r.bounty_won) == (0, D("7.50"))


def test_pokerstars_flagged_seat_that_only_folds_stays_in_a_tournament():
    """Hand2Note counts a tournament seat that acted, "is sitting out" or not; the cash
    rule drops a sitting-out seat with no post and no preflop action but a fold."""
    text = _hands("pokerstars")[0].replace(
        "Seat 4: Delta (500 in chips)\n",
        "Seat 4: Delta (500 in chips)\nSeat 5: Echo (1500 in chips) is sitting out\n").replace(
        "Alpha: folds\n", "Alpha: folds\nEcho: folds\n")
    p = pokerstars.parse_hand_history(text)
    assert "Echo" in {s["username"] for s in p.seats}
    m = compute_hand_money(p)
    assert sum(pm.won for pm in m.players.values()) == 0


def test_pokerstars_wins_an_entry_without_an_amount_is_no_prize():
    text = _hands("pokerstars")[0].replace(
        "Delta finished the tournament in 4th place\n",
        "Hero wins an entry to tournament #3999\n")
    assert pokerstars.parse_hand_history(text).tournament_results["Hero"].won == 0


# ── Winamax ─────────────────────────────────────────────────────────────


def _wmx_variant(header: str, table: str | None = None) -> str:
    lines = _hands("winamax")[0].split("\n")
    lines[0] = header
    if table is not None:
        lines[1] = table
    return "\n".join(lines)


def test_winamax_hand_fields_and_results():
    w = _parsed("winamax")
    p1 = w["1234567890-12-1622570400"]
    # "(ante/SB/BB)": three numbers are ante, small blind, big blind
    assert (p1.stakes, p1.level, p1.ante) == ("100/200", 5, 25)
    t = p1.tournament
    assert (t.tournament_id, t.name, t.buy_in, t.rake, t.currency) == (
        456789123, "Freezeout 5€", D("4.50"), D("0.50"), "EUR")
    p2 = w["2234567890-40-1622660000"]
    # "X€ + B€ + R€": B is the bounty part
    assert (p2.tournament.knockout_bounty, p2.tournament.is_knockout) == (D(2), True)
    assert p2.tournament_results["Victim"] == winamax.HandTournamentResult(
        place=25, won=D("1.50"))
    p3 = w["3234567890-7-1622750000"]
    # "Expresso" = Spin & Go, "... Nitro" turbo
    assert (p3.tournament.is_spin, p3.tournament.speed) == (True, "turbo")
    assert (p3.tournament_results["Hero"].place, p3.tournament_results["Hero"].won) == (
        1, D("2.85"))
    assert p3.tournament_results["Last"].place == 2


def test_winamax_header_variants():
    base = ('Winamax Poker - Tournament "{name}" buyIn: {price} level: 1 - HandId: '
            '#1-1-1 - Holdem no limit (10/20) - 2021/06/01 18:00:00 UTC')
    info = winamax.tournament_info(_wmx_variant(base.format(name="Double or Nothing",
                                                            price="5€ + 0.50€")))
    assert info.is_double_or_nothing and not info.is_freeroll
    info = winamax.tournament_info(_wmx_variant(base.format(name="Freeroll", price="0€ + 0€")))
    assert info.is_freeroll and info.buy_in == 0          # a buy-in of 0 is a freeroll
    # "(C)" before the id
    info = winamax.tournament_info(_wmx_variant(
        base.format(name="Sat", price="1€ + 0.10€"),
        "Table: 'Sat(C)(123456)#002' 6-max (real money) Seat #1 is the button"))
    assert info.tournament_id == 123456
    # A seat with a bounty marks a knockout
    text = _hands("winamax")[0].replace("Seat 1: Alpha (10000)", "Seat 1: Alpha (10000, 2€ bounty)")
    assert winamax.tournament_info(text).is_knockout
    with pytest.raises(ValueError):    # no "€": play money
        winamax.tournament_info(_wmx_variant(base.format(name="Play", price="100 + 10")))


_WMX_BASE = ('Winamax Poker - Tournament {head} - HandId: #1-1-1 - Holdem no limit (10/20) - '
             '2021/06/01 18:00:00 UTC')


def _wmx_error(text: str) -> str:
    with pytest.raises(ValueError) as exc:
        winamax.tournament_info(text)
    return str(exc.value)


def test_winamax_header_label_forms():
    def info(head):
        return winamax.tournament_info(_wmx_variant(_WMX_BASE.format(head=head)))
    # the fixture's form: a quoted name, then "buyIn:"
    assert info('"F" buyIn: 5€ level: 1').buy_in == D(5)
    # also read (not checked against Hand2Note's output): no name, no label word, another
    # label without digits before the colon
    assert info("buyIn: 5€ level: 1").name == ""
    assert info('"X" : 5€ level: 1').name == "X"
    assert info('"X" Buy-in: 5€ level: 1').buy_in == D(5)
    # a price with no colon before it is a header error
    assert _wmx_error(_wmx_variant(_WMX_BASE.format(head='"X" 5€ level: 1'))).startswith(
        "Cannot parse Winamax tournament header")


# Every flag a tournament name sets: (name, is_spin, speed, is_double_or_nothing). Rows
# marked "chosen" are names no fixture has; not checked against Hand2Note's output.
@pytest.mark.parametrize("name, spin, speed, don", [
    ("Expresso Nitro", True, "turbo", False),       # the fixture's Expresso hand
    ("EXPRESSO NITRO", True, "turbo", False),
    ("Expresso", True, None, False),
    ("Double or Nothing", False, None, True),
    ("Freezeout 5€", False, None, False),
    ("KO Hunter", False, None, False),
    ("Satellite", False, None, False),
    ("", False, None, False),
    ("Nitro 10€", False, "turbo", False),           # chosen: the word sets the speed alone
    ("Super Expresso 2€", True, None, False),       # chosen: a keyword anywhere in the name
    ("Expressos", False, None, False),              # chosen: whole words only
    ("Nitrogen", False, None, False),               # chosen: whole words only
    ("double-or-nothing", False, None, True),       # chosen: punctuation separates words
    ("Double nothing", False, None, False),         # the phrase needs every word in order
])
def test_winamax_flags_from_the_name(name, spin, speed, don):
    head = f'"{name}" buyIn: 5€ level: 1'
    info = winamax.tournament_info(_wmx_variant(_WMX_BASE.format(head=head)))
    assert (info.is_spin, info.speed, info.is_double_or_nothing) == (spin, speed, don)


def _wmx_table(quoted: str) -> str:
    return f"Table: '{quoted}' 6-max (real money) Seat #1 is the button"


@pytest.mark.parametrize("quoted, tournament_id, table_name", [
    ("Freezeout 5€(456789123)#004", 456789123, "Freezeout 5€#004"),
    ("Sat(123456)", 123456, "Sat"),
    # a group label glued before the id is read apart and not shown (chosen, not checked
    # against Hand2Note's output: no real line with such a group is in the fixtures)
    ("Sat(A)(123456)#002", 123456, "Sat#002"),
    ("Sat(D)(123456)#002", 123456, "Sat#002"),
    ("Sat(XY)(123456)", 123456, "Sat"),
    ("(A)(123456)#1", 123456, "#1"),
])
def test_winamax_table_line_forms(quoted, tournament_id, table_name):
    text = _wmx_variant(_WMX_BASE.format(head='"F" buyIn: 5€'), _wmx_table(quoted))
    assert winamax.tournament_info(text).tournament_id == tournament_id
    assert winamax.parse_hand_history(text).table_name == table_name


@pytest.mark.parametrize("bad", [
    _wmx_table("A (b)(123456)#2"),      # a group after a space is name text with "("
    _wmx_table("Sat(A1)(123456)"),      # a digit inside the group
    _wmx_table("Sat(A B)(123456)"),     # a space inside the group
    _wmx_table("Sat(A)(B)(123456)"),    # two groups
    _wmx_table("Sat(A)#2"),             # no tournament id
    _wmx_table("Sat#1"),
    # one space between "-max" and "(", as every fixture table line has
    "Table: 'Sat(123456)#1' 6-max(real money) Seat #1 is the button",
])
def test_winamax_table_line_errors(bad):
    text = _WMX_BASE.format(head='"F" buyIn: 5€')
    assert _wmx_error(_wmx_variant(text, bad)) == f"Cannot parse table line: {bad}"


def test_winamax_knockout_signs():
    # a three-part price alone, or a seat bounty alone, marks a knockout; the name does not
    def info(head, seat_bounty=False):
        text = _wmx_variant(_WMX_BASE.format(head=head))
        if seat_bounty:
            text = text.replace("Seat 1: Alpha (10000)", "Seat 1: Alpha (10000, 2€ bounty)")
        return winamax.tournament_info(text)
    assert info('"F" buyIn: 2€ + 2€ + 0.50€').is_knockout
    assert info('"F" buyIn: 4.50€ + 0.50€', seat_bounty=True).is_knockout
    assert info('"F" buyIn: 5€', seat_bounty=True).is_knockout
    assert not info('"KO Hunter" buyIn: 4.50€ + 0.50€').is_knockout


def test_winamax_level_is_stored_as_read():
    text = _hands("winamax")[0]
    head = text.split("\n", 1)[0]
    assert "level: 5 " in head
    p = winamax.parse_hand_history(text.replace("level: 5 ", "level: 300 ", 1))
    assert p.level == 300


@pytest.mark.parametrize("printed, level", [
    ("0", 0), ("32767", 32767), ("007", 7), ("32768", None), ("99999", None)])
def test_winamax_level_outside_the_stored_range_is_unknown(printed, level):
    # The level column is a 16-bit integer: a level it cannot hold is read as unknown and
    # the hand still imports (our rule; not checked against Hand2Note's output).
    text = _hands("winamax")[0].replace("level: 5 ", f"level: {printed} ", 1)
    p = winamax.parse_hand_history(text)
    assert p.level == level
    assert p.tournament == winamax.tournament_info(text)


def test_winamax_result_lines():
    text = _hands("winamax")[0]
    body, summary = text.split("*** SUMMARY ***", 1)

    def results(*lines):
        return winamax.parse_hand_history(
            body + "\n".join(lines) + "\n*** SUMMARY ***" + summary).tournament_results

    R = winamax.HandTournamentResult
    assert results("Bravo finished the tournament in 3rd place") == {"Bravo": R(place=3)}
    assert results("Bravo finished the tournament in 1st place and received 1,250.5€") == {
        "Bravo": R(place=1, won=D("1250.5"))}
    assert results("Hero wins the tournament and receives 100") == {
        "Hero": R(place=1, won=D(100))}
    assert results("Hero re-buys and receives 5000 chips for 5€") == {"Hero": R(rebuy=D(5))}
    # the last place line wins; a line that fits no phrase gives nothing
    assert results("Bravo finished the tournament in 3rd place",
                   "Bravo finished the tournament in 2nd place") == {"Bravo": R(place=2)}
    assert results("Bravo finished the tournament in place") == {}
    # a name that is not seated gets no entry
    assert results("Nobody finished the tournament in 4th place") == {}


def test_winamax_summary_is_not_a_hand_file():
    text = ("Winamax Poker - Tournament summary : KO Hunter(556677889)\nPlayer : Hero\n"
            "Buy-In : 2€ + 2€ + 0.50€\nRegistered players : 120\nPrizepool : 480€\n"
            "Tournament started 2021/06/02 18:00:00 UTC\nYou played 1h 02min\n"
            "You finished in 12th place\nYou won 3€ + Bounty 4.50€\n")
    assert detect_parser(text[:500]) is None and is_summary_text(text)
    s = parse(text)
    assert (s.site_id, s.tournament_id, s.buy_in, s.knockout_bounty, s.rake) == (
        winamax.SITE_ID, 556677889, D(2), D(2), D("0.50"))
    assert (s.total_players, s.prize_pool) == (120, D(480))
    assert s.players == (winamax_summary.SummaryPlayer("Hero", 12, D(3), D("4.50")),)
    only_bounty = parse(text.replace("You won 3€ + Bounty 4.50€", "You won Bounty 1€"))
    assert (only_bounty.players[0].won, only_bounty.players[0].bounty_won) == (0, D(1))


# ── 888poker ────────────────────────────────────────────────────────────


def test_888_hand_fields():
    p = _parsed("poker888")
    p1 = p["1062523416"]
    assert (p1.stakes, p1.level, p1.ante, p1.table_name) == ("50/100", None, 10, "Table #1")
    assert (p1.tournament.buy_in, p1.tournament.rake, p1.tournament.currency) == (
        D(1), D("0.10"), "USD")
    assert p1.seats[0]["stack"] == 1500                 # "( 1,500 )": thousands separator
    p2 = p["1062523999"]
    # "X$ + R$" (amount first), "BLAST" in the first line
    assert (p2.tournament.buy_in, p2.tournament.rake) == (D(5), D("0.25"))
    assert not p2.tournament.is_spin and p2.tournament.is_blast
    plain = poker888.tournament_info(_hands("poker888")[1].replace("BLAST ", ""))
    assert not plain.is_spin and not plain.is_blast


@pytest.mark.parametrize("price,expect", [
    # A freeroll: "Freeroll" in the head (any case) or a buy-in of 0 (our rule, not checked
    # against Hand2Note's output)
    ("Freeroll", dict(is_freeroll=True, buy_in=D(0), currency=None)),
    ("FREEROLL", dict(is_freeroll=True, buy_in=D(0), currency=None)),
    ("$0 + $0", dict(is_freeroll=True, buy_in=D(0), currency="USD")),
    ("€2 + €0.20", dict(buy_in=D(2), rake=D("0.20"), currency="EUR", is_freeroll=False)),
    ("Freeroll $5", dict(is_freeroll=True, buy_in=D(0), rake=None, currency=None)),
    ("$0", dict(is_freeroll=True, buy_in=D(0), rake=None, currency="USD")),
    ("1£ + 0.10£", dict(buy_in=D(1), rake=D("0.10"), currency="GBP", is_freeroll=False)),
    ("$1,000 + $80", dict(buy_in=D(1000), rake=D(80), currency="USD")),
    ("$1.5+$0.15", dict(buy_in=D("1.5"), rake=D("0.15"), currency="USD")),
    ("5$", dict(buy_in=D(5), rake=None, currency="USD", entry_cost=D(5))),
])
def test_888_prices(price, expect):
    text = _hands("poker888")[0].replace("$1 + $0.10", price)
    info = poker888.tournament_info(text)
    for k, v in expect.items():
        assert getattr(info, k) == v, k


@pytest.mark.parametrize("price", [
    "Free", "Free Roll", "Бесплатно", "�", "$ 1 + $0.10", "$1 + $0.10 + $0.05", "T$10",
    "C$5 + C$0.50", "$1,00 + $0.10", "",
])
def test_888_unreadable_price_is_an_unknown_buy_in(price):
    """A price that is neither an amount price nor the word "Freeroll" does not refuse the
    hand: the tournament is read with an unknown buy-in (not a freeroll), and the hand parses
    as it does with a readable price."""
    base = _hands("poker888")[0]
    text = base.replace("$1 + $0.10", price)
    info = poker888.tournament_info(text)
    assert (info.tournament_id, info.buy_in, info.rake, info.currency, info.entry_cost,
            info.is_freeroll) == (120837346, None, None, None, None, False)
    p, ref = poker888.parse_hand_history(text), poker888.parse_hand_history(base)
    assert p.is_tournament and p.tournament == info
    assert (p.stakes, p.table_name, p.table_size, p.ante, p.seats, p.actions_by_street) == (
        ref.stakes, ref.table_name, ref.table_size, ref.ante, ref.seats, ref.actions_by_street)


def test_888_play_money_is_rejected():
    with pytest.raises(ValueError):
        poker888.tournament_info(_hands("poker888")[0].replace("$1 + $0.10", "1000 + 100"))


@pytest.mark.parametrize("line", [
    "Tournament #abc $1 + $0.10 - Table #1 9 Max (Real Money)",
    "Tournament #10146 $1 + $0.10",
    "Tournament # $1 + $0.10 - Table #1 9 Max (Real Money)",
])
def test_888_tournament_line_shape_is_refused(line):
    text = _hands("poker888")[0].replace(
        "Tournament #120837346 $1 + $0.10 - Table #1 9 Max (Real Money)", line)
    for read in (poker888.tournament_info, poker888.parse_hand_history):
        with pytest.raises(ValueError, match="Cannot parse tournament line"):
            read(text)
    # The file-head probe checks only the "Tournament #" start of the third line
    assert poker888.is_tournament_head(text.encode()[:512])


def test_888_summary():
    text = ("***** Cassava Tournament Summary *****\n\nTournament ID: 120837346\n"
            "Buy-In: $1 + $0.10\nRebuy: $1\nAdd-On: $1\nPrize pool: $150\n"
            "Hero performed 2 rebuys\nHero performed 1 add-ons\n"
            "Hero finished 12/150 and won $2.50\n")
    assert detect_parser(text[:500]) is None and is_summary_text(text)
    s = parse(text)
    assert (s.site_id, s.tournament_id, s.buy_in, s.rake, s.currency) == (
        poker888.SITE_ID, 120837346, D(1), D("0.10"), "USD")
    assert (s.rebuy_price, s.addon_price, s.prize_pool, s.total_players) == (
        D(1), D(1), D(150), 150)
    assert s.players == (poker888_summary.SummaryPlayer("Hero", 12, D("2.50"), addons=1, rebuys=2),)
    free = parse(text.replace("Buy-In: $1 + $0.10", "Buy-In: Free").replace(
        "***** Cassava Tournament Summary *****", "***** Tournament Summary *****"))
    assert (free.buy_in, free.rake, free.currency) == (0, 0, None)
    ko = parse(text.replace("Buy-In: $1 + $0.10", "Buy-In: $1 + $1 + $0.20"))
    assert (ko.buy_in, ko.knockout_bounty, ko.rake) == (D(1), D(1), D("0.20"))


# ── partypoker ──────────────────────────────────────────────────────────


def test_partypoker_hand_fields_and_results():
    pp = _parsed("partypoker")
    p1 = pp["22000000001"]
    t = p1.tournament
    # Line 2 "<limit> <game> $10 ...": the buy-in; the table line's name: "Turbo" = turbo
    assert (t.tournament_id, t.name, t.buy_in, t.currency, t.speed) == (
        123456789, "Daily Turbo $10", D(10), "USD", "turbo")
    # "Blinds-Antes(20/40 -5)" before the deal
    assert (p1.stakes, p1.ante, p1.level, p1.table_size) == ("20/40", 5, None, 9)
    # "has knocked out X and won a $2.50 bounty"; "Player X finished in N ... received $1.00":
    assert p1.tournament_results["Hero"].bounty_won == D("2.50")
    assert (p1.tournament_results["Bravo"].place, p1.tournament_results["Bravo"].won) == (
        3, D("1.00"))
    p2 = pp["22000000002"]
    # thousands commas in the blinds line; "-0" is no ante
    assert (p2.stakes, p2.ante) == ("1000/2000", None)
    # Double or Nothing's last hand ("The ..."): no prize is stated, so none is read
    assert p2.tournament.is_double_or_nothing
    assert (p2.tournament_results["Last"].place, p2.tournament_results["Last"].won) == (3, 0)


@pytest.mark.parametrize("text,place", [("2nd place", 2), ("0", 0), ("3/9", 0),
                                        ("4.5", 0), ("32768", 0), ("unknown", 0)])
def test_party_finish_place_is_independent_of_the_prize(text, place):
    hand = _hands("partypoker")[0].replace("finished in 3", f"finished in {text}")
    result = partypoker.parse_hand_history(hand).tournament_results["Bravo"]
    assert (result.place, result.won) == (place, D("1.00"))


# Whole words of the table line's name only (not checked against Hand2Note's output)
@pytest.mark.parametrize("name,expect", [
    ("Hyper Sunday", dict(speed="hyper")),
    ("Hyper-Turbo $5", dict(speed="hyper")),
    ("Hyperturbo Daily", dict(speed=None)),
    ("Fast Forward", dict(speed=None)),
    ("SPINS $5", dict(is_spin=True, speed=None)),
    ("Spinster", dict(is_spin=False)),
    ("Double or Nothing $5", dict(is_double_or_nothing=True)),
    ("Double Up", dict(is_double_or_nothing=False)),
    ("Daily Freeroll", dict(is_freeroll=True, buy_in=10)),
    ("Daily Turbo $10 (Bounty)", dict(name="Daily Turbo $10 (Bounty)", tournament_id=123456789)),
])
def test_partypoker_name_words(name, expect):
    text = _hands("partypoker")[0].replace("Table Daily Turbo $10 (", f"Table {name} (")
    info = partypoker.tournament_info(text)
    for k, v in expect.items():
        assert getattr(info, k) == v, k


def test_partypoker_freeroll_and_blinds_line():
    text = _hands("partypoker")[0].replace("$10 USD Buy-in Trny:123456789", "Trny:123456789") \
        .replace("Blinds-Antes(20/40 -5)", "Blinds-Antes(1,500/3,000 -500)")
    p = partypoker.parse_hand_history(text)
    assert not p.tournament.is_freeroll and p.tournament.buy_in is None
    free = partypoker.tournament_info(text.replace(" Trny:", " FREEROLL Trny:"))
    assert free.is_freeroll and free.entry_cost == 0
    assert p.tournament.currency is None
    assert (p.sb_amount, p.bb_amount) == (1500, 3000)
    assert p.ante == 5    # the largest posted ante wins over the header's 500
    # a blinds line that is not plain chip amounts is not read: the posts give the blinds
    suffixed = partypoker.parse_hand_history(_hands("partypoker")[0].replace(
        "Blinds-Antes(20/40 -5)", "Blinds-Antes(1.5K/3K -0.5K)"))
    assert (suffixed.sb_amount, suffixed.bb_amount) == (20, 40)
    # a game line without a Trny:<number> token is not a tournament head
    assert partypoker.tournament_info(text.replace(" Trny:123456789", "")) is None
    with pytest.raises(ValueError):    # other games are not imported
        partypoker.tournament_info(text.replace("NL Texas Hold'em", "PL Omaha"))


# ── PokerStars summaries ────────────────────────────────────────────────


PS_SUMMARY = """PokerStars Tournament #3100000002, No Limit Hold'em
Buy-In: $4.40/$5/$0.60 USD
6 players
Total Prize Pool: $30.00 USD
Tournament started 2021/06/02 20:00:00 ET
Tournament finished 2021/06/02 21:31:00 ET

  1: Hero (Russia), $50.00 (62.5%)
  2: Villain (Canada), $30.00 (37.5%)
  3: Charlie (Brazil),
  4: Sleeper (Germany), still playing
You finished in 1st place.
You made 1 re-entries and received a total of $50.00.
You collected 2 bounties for $20.00
"""


def test_pokerstars_summary_players_and_user():
    assert detect_parser(PS_SUMMARY[:500]) is None and is_summary_text(PS_SUMMARY)
    s = parse(PS_SUMMARY)
    assert (s.site_id, s.tournament_id, s.currency) == (pokerstars.SITE_ID, 3100000002, "USD")
    # "X/B/R": buy-in, knockout bounty, rake
    assert (s.buy_in, s.knockout_bounty, s.rake, s.total_players, s.prize_pool) == (
        D("4.40"), D(5), D("0.60"), 6, D(30))
    assert s.finished_at_utc is not None and s.started_at_utc is None
    # Every listed player; "still playing" ones left out; only the user's bounty is known
    assert [(p.username, p.place, p.won, p.bounty_won) for p in s.players] == [
        ("Hero", 1, D(50), D(20)), ("Villain", 2, D(30), None), ("Charlie", 3, 0, None)]
    assert (s.players[0].reentries, s.players[0].bounty_count) == (1, 2)


def test_pokerstars_summary_forms():
    free = parse(PS_SUMMARY.replace("Buy-In: $4.40/$5/$0.60 USD", "Freeroll").replace(
        "Total Prize Pool: $30.00 USD", "Total Prize Pool: $30.00 CAD"))
    assert (free.buy_in, free.rake, free.currency) == (0, 0, "CAD")
    sat = parse(PS_SUMMARY.replace(
        "Total Prize Pool: $30.00 USD",
        "Total Prize Pool: $30.00 USD\nTarget Tournament #3100000099 Buy-In: $215.00 USD").replace(
        "$50.00 (62.5%)", "(qualified for the target tournament)"))
    # A satellite seat is worth the target tournament's buy-in
    assert sat.target_buy_in == D(215) and sat.players[0].won == D(215)
    playing = parse(PS_SUMMARY.split("You finished")[0] + "You are still playing.\n")
    assert all(p.bounty_won is None for p in playing.players)
    # "You finished" with no place: the first listed player not still playing is the user
    # (as Hand2Note counts it); the still-playing one listed first is skipped
    sleeper = "  4: Sleeper (Germany), still playing\n"
    noplace = parse(PS_SUMMARY.replace(sleeper, "").replace("  1: Hero", sleeper + "  1: Hero")
                    .replace("You finished in 1st place.", "You finished the tournament."))
    assert [(p.username, p.reentries, p.bounty_won) for p in noplace.players][:2] == [
        ("Hero", 1, D(20)), ("Villain", 0, None)]


def test_hand_files_are_no_summaries():
    for room in ROOMS:
        assert not is_summary_text(_text(room)), room


# ── Storage, results model, rebuild ─────────────────────────────────────


@pytest.fixture
def ws(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield db
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _import_rooms(db, rooms=tuple(ROOMS)):
    return _process_hands(db, [_text(r) for r in rooms], workspace_id=1)


def _pid(db, site: int, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE site_id = ? AND username = ?",
                      [site, name]).fetchone()[0]


def test_import_stores_tournaments_and_hand_results(ws):
    db = ws
    r = _import_rooms(db)
    assert r.errors == 0 and r.imported == 11 and r.tournament_hands == 11
    rows = {(site, tid): rest for site, tid, *rest in db.execute(
        "SELECT site_id, tournament_id, buy_in, rake, knockout_bounty, currency, is_knockout, "
        "is_spin, is_blast, speed FROM tournaments").fetchall()}
    # tournaments.buy_in is the full price: buy-in + rake + bounty part
    assert rows[(2, 3100000001)][:4] == [D(2), D("0.16"), None, "USD"]
    assert rows[(2, 3100000002)][:5] == [D("10.00"), D("0.60"), D(5), "USD", True]
    assert rows[(2, 3100000003)][5] is False                      # unlabelled 3-max
    assert rows[(3, 120837400)][5:7] == [False, True]          # BLAST
    assert rows[(5, 778899001)][7] == "turbo"
    t = db.execute(
        "SELECT p.username, hp.t_place, hp.t_won, hp.t_bounty_won, hp.t_rebuy FROM hand_players hp "
        "JOIN players p ON p.id = hp.player_id WHERE hp.hand_id = '230000000002' "
        "ORDER BY p.username").fetchall()
    assert t == [("Hero", 1, D("50.00"), D("7.50"), D(0)),
                 ("Villain", 2, D("30.00"), D(0), D(0))]
    # A player the hand says nothing about: NULL
    assert db.execute("SELECT COUNT(*) FROM hand_players WHERE hand_id = '230000000003' "
                      "AND t_place IS NOT NULL").fetchone()[0] == 0


def test_tournament_merge_keeps_the_larger_price_and_the_first_set_values(ws):
    """Tournament merge: the larger full price (incl. rake) and rake, the first currency / bounty /
    name that is set, a type once any head set it."""
    db = ws
    _import_rooms(db, ("pokerstars",))
    variant = _hands("pokerstars")[3].replace("230000000004", "230000000005").replace(
        "$1.84+$0.16 USD", "$1.84+$0.30 USD")
    _process_hands(db, [variant], workspace_id=1)
    assert db.execute("SELECT buy_in, rake FROM tournaments WHERE tournament_id = 3100000001"
                      ).fetchone() == (D("2.14"), D("0.30"))


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("same_batch", [False, True])
def test_tournament_headers_do_not_invent_a_price_fee_pair(ws, reverse, same_batch, caplog):
    a = _hands("pokerstars")[0]
    b = _hands("pokerstars")[3].replace("$1.84+$0.16 USD", "$2.10+$0.10 USD")
    hands = [b, a] if reverse else [a, b]
    for batch in ([hands] if same_batch else [[hand] for hand in hands]):
        _process_hands(ws, batch, workspace_id=1)
    assert ws.execute("SELECT buy_in, rake, currency FROM tournaments").fetchall() == [
        (D("2.20"), D("0.10"), "USD")]
    assert "Conflicting price headers" in caplog.text


def test_conflicting_player_lines_do_not_store_a_partial_summary(ws):
    conflict = PS_SUMMARY.replace("3: Charlie", "3: Villain")
    out = import_texts(ws, 1, [conflict])
    assert out["summaries"] == out["summary_duplicates"] == 0 and len(out["errors"]) == 1
    assert not ws.execute("SELECT * FROM tournament_summaries").fetchall()
    assert not ws.execute("SELECT * FROM tournament_results").fetchall()


def test_rebuild_fills_tournaments_again(ws):
    db = ws
    _import_rooms(db)
    q = "SELECT * EXCLUDE (first_hand_at, last_hand_at) FROM tournaments ORDER BY ALL"
    hp = ("SELECT hand_id, player_id, t_place, t_won, t_bounty_won, t_rebuy, t_addon "
          "FROM hand_players ORDER BY ALL")
    before, before_hp = db.execute(q).fetchall(), db.execute(hp).fetchall()
    db.execute("UPDATE tournaments SET rake = NULL, spin_multiplier = 0")   # an older version
    _run_rebuild_sync(db)
    assert db.execute(q).fetchall() == before
    assert db.execute(hp).fetchall() == before_hp


def test_hero_result_merges_hands_and_summary(ws):
    """The hands' result (place / prize of the latest finish line, summed bounty) merged with
    the summary's, which leads where it states a value; bounty: the summary's when it states one (Hand2Note adds the
    two, counting a knockout twice; we don't)."""
    db = ws
    _import_rooms(db, ("pokerstars",))
    hero = _pid(db, 2, "Hero")
    t, r = tr.hero_results(db, 1, [(2, 3100000002, hero)])[(2, 3100000002, hero)]
    assert (t.entry_cost, t.rake, t.knockout_bounty, t.type) == (
        10.0, 0.6, 5.0, tr.TYPE_KNOCKOUT)
    assert (r.has_summary, r.has_hand_result, r.place, r.won, r.bounty_won) == (
        False, True, 1, 50.0, 7.5)
    assert tr.net_won(r, t) == pytest.approx(50 + 7.5 - 10)
    import_texts(db, 1, [PS_SUMMARY.replace("You collected 2 bounties for $20.00",
                                            "You collected 2 bounties for $15.00")])
    t, r = tr.hero_results(db, 1, [(2, 3100000002, hero)])[(2, 3100000002, hero)]
    assert (r.has_summary, r.place, r.won, r.bounty_won, r.reentries) == (
        True, 1, 50.0, 15.0, 1)
    assert tr.invested(r, t) == pytest.approx(20.0)
    # Every listed player has a result row
    assert db.execute("SELECT COUNT(*) FROM tournament_results WHERE site_id = 2"
                      ).fetchone()[0] == 3
    # A rebuy states a payment. The player can still be in the tournament.
    t, r = tr.hero_results(db, 1, [(2, 3100000001, hero)])[(2, 3100000001, hero)]
    assert (r.rebuy, r.place, r.has_hand_result, r.result_known) == (2.0, 0, True, False)
    assert tr.invested(r, t) == pytest.approx(2 + 2)


def test_spin_multiplier_from_the_first_place_prize(ws):
    """Spin & Go multiplier: the 1st place's prize / the buy-in with rake."""
    db = ws
    text = _hands("winamax")[2].replace("receives 2.85€", "receives 10€")
    _process_hands(db, [text], workspace_id=1)
    hero = _pid(db, 5, "Hero")
    t, r = tr.hero_results(db, 1, [(5, 778899001, hero)])[(5, 778899001, hero)]
    assert (t.type, t.spin_multiplier, r.place, r.won) == (tr.TYPE_SPIN, 10, 1, 10.0)


def test_summaries_of_every_room_are_stored_with_their_file_name(ws):
    db = ws
    texts = [(PS_SUMMARY, "TS20210602 T3100000002 No Limit Hold'em $10.txt"),
             ("Winamax Poker - Tournament summary : KO(556677889)\nPlayer : Hero\n"
              "Buy-In : 2€ + 2€ + 0.50€\nRegistered players : 120\nPrizepool : 480€\n"
              "You finished in 12th place\nYou won Bounty 1€\n", "wmx.txt"),
             ("***** Tournament Summary *****\nTournament ID: 120837346\nBuy-In: $1 + $0.10\n"
              "Hero finished 12/150\n", "")]
    out = import_texts(db, 1, texts)
    assert out == {"summaries": 3, "summary_duplicates": 0, "errors": []}
    rows = db.execute("SELECT site_id, source_name FROM tournament_summaries ORDER BY site_id"
                      ).fetchall()
    assert rows == [(2, texts[0][1]), (3, None), (5, "wmx.txt")]
    from app.tournament_summaries import reparse_all
    assert reparse_all(db) == 3


# ── Import paths ────────────────────────────────────────────────────────


def _lines(r) -> list[dict]:
    assert r.status_code == 200, r.text
    return [json.loads(x) for x in r.text.splitlines() if x.strip()]


def test_upload_zip_members_and_no_xml(ws):
    """A zip's .txt members are read; .xml files (iPoker sessions, no longer read) are not,
    neither uploaded alone nor as zip members."""
    client = TestClient(app)
    xml = b'<session sessioncode="1"><general></general></session>'
    done = _lines(client.post("/api/import/files/stream",
                              files=[("files", ("session.xml", xml, "text/xml"))]))[-1]
    assert done["imported"] == 0
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("hh/winamax.txt", _text("winamax"))
        zf.writestr("hh/session2.xml", xml)
        zf.writestr("sum/ps.txt", PS_SUMMARY)
    done = _lines(client.post("/api/import/files/stream",
                              files=[("files", ("all.zip", buf.getvalue(), "application/zip"))]))[-1]
    assert done["imported"] == 3 and done["summaries"] == 1 and done["errors"] == 0
    assert ws.execute("SELECT source_name FROM tournament_summaries").fetchone()[0] == "sum/ps.txt"


@pytest.mark.parametrize("room", ["pokerstars", "poker888", "winamax", "partypoker"])
def test_auto_import_rescans_other_rooms_tournament_files(ws, tmp_path, room):
    """Files an older version read (positions past their hands, none stored) are read again
    once: the second rescan covers the rooms whose tournament hands Tournaments 4 added."""
    from app import auto_import
    from app.config_sections import put_value
    db = ws
    folder = tmp_path / "hh"
    folder.mkdir()
    f = folder / "HH20210601 T3100000001.txt"
    f.write_text(_text(room), encoding="utf-8")
    st = f.stat()
    db.execute('INSERT INTO auto_import_files (workspace_id, path, size, mtime, "offset", '
               "updated_at) VALUES (1, ?, ?, ?, ?, now())",
               [str(f), st.st_size, st.st_mtime, st.st_size])
    # The GG rescan already ran in an earlier version
    db.execute("INSERT INTO settings VALUES (?, '1')", [auto_import.TOURNAMENT_RESCAN_KEY + "1"])
    put_value(db, "auto_import", {"enabled": True, "workspace_id": 1, "folders": [str(folder)],
                                  "archive_enabled": False, "archive_dir": None})
    auto_import.reset_state()
    try:
        assert auto_import.tick(now=st.st_mtime + 3600) == len(_hands(room))
        assert db.execute("SELECT 1 FROM settings WHERE key = ?",
                          [auto_import.TOURNAMENT_RESCAN2_KEY + "1"]).fetchone()
        auto_import.reset_state()
        assert auto_import.tick(now=st.st_mtime + 7200) == 0
    finally:
        auto_import.stop()
        auto_import.reset_state()


# ── Import pool: the same rows (t_* columns, tournaments) as in-process ──


from tests.test_import_pool import _fresh_db, _snapshot, pool_env  # noqa: E402,F401


@pytest.mark.slow
def test_pool_writes_the_same_tournament_rows(pool_env):  # noqa: F811
    def run(workers: int):
        pool_env(workers)
        conn = _fresh_db()
        _process_hands(conn, [_text(r) for r in ROOMS], workspace_id=1)
        imported = _snapshot(conn)
        _run_rebuild_sync(conn)
        return imported, _snapshot(conn)

    ref = run(0)
    assert pool_env.starts == []
    got = run(2)
    assert pool_env.starts and got == ref
    assert any(r for r in ref[0]["tournaments"])


# ── Isolation: the other rooms' tournament hands change no cash screen ──


def test_other_rooms_tournament_hands_change_no_cash_screen(ws):
    from tests.test_tournaments import CASH_FILES, _snapshot as screens, _texts
    db = ws
    client = TestClient(app)
    _process_hands(db, _texts(CASH_FILES), 1)
    chain_mod.clear_cache()
    before = screens(client)
    assert sum(code == 200 for code, _ in before.values()) >= len(before) - 2
    r = _import_rooms(db)
    assert r.tournament_hands == 11
    chain_mod.clear_cache()
    after = screens(client)
    changed = [k for k in before if before[k] != after[k]]
    # The hero accounts count every session type (Tournaments 2); the active hero stays
    assert changed in ([], ["/api/workspaces/1/heroes"])
    if changed:
        hb, ha = json.loads(before[changed[0]][1]), json.loads(after[changed[0]][1])
        assert (ha["active"]["site"], ha["active"]["username"]) == (
            hb["active"]["site"], hb["active"]["username"])


def test_tournament_caption_currency_signs():
    from app.reports.split import _tournament_caption
    assert _tournament_caption(1, "KO Hunter", Decimal("4.5"), "EUR") == "1 KO Hunter €4.50"
    assert _tournament_caption(2, "", Decimal(10), "CAD") == "2 C$10"
    assert _tournament_caption(3, None, Decimal(100), "FPP") == "3 100 FPP"
