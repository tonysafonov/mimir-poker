"""Rules of the tournament summary readers (GG, PokerStars, 888, Winamax) on forms the other
summary tests don't pin: the GG fee from the buy-in line alone, the Spin prize by place, detection,
currencies, the PokerStars user on a place-less finish, free 888 entries and the shared price
layout.

The texts are constructed in each room's summary format (the forms the project's tests use);
no real summary file is in the repo yet. None of these readings has been checked against
Hand2Note's output.
"""

from __future__ import annotations

from decimal import Decimal as D

import pytest

from app.parsers import ggpoker_summary as gg
from app.parsers import poker888_summary as p888
from app.parsers import pokerstars_summary as ps
from app.parsers import winamax_summary as wmx
from app.parsers.summary_text import FREE, Price, standard_price


def _gg(title="Bounty Hunters $3.20", buy_in="$1.5+$0.2+$1.5", players="1,250 Players",
        pool="Total Prize Pool: $3,750", prizes=(),
        result=("You finished the tournament in 15th place.",
                "You received a total of $12.50.")) -> str:
    lines = [f"Tournament #150000001, {title}, Hold'em No Limit"]
    if buy_in is not None:
        lines.append(f"Buy-in: {buy_in}")
    lines += [players, pool, "Tournament started 2024/01/15 20:00:00", *prizes, *result]
    return "\n\n".join(lines) + "\n"


SPIN_RESULT = ("You finished the tournament in 1st place.",)


def _spin(pool: str, *prizes: str) -> str:
    return _gg(title="Spin & Gold #3", buy_in="$0.98+$0.02", players="3 Players",
               pool=f"Total Prize Pool: {pool}", prizes=prizes, result=SPIN_RESULT)


PS = """PokerStars Tournament #3100000002, No Limit Hold'em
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

P888 = """***** Cassava Tournament Summary *****

Tournament ID: 120837346
Buy-In: $1 + $0.10
Rebuy: $1
Add-On: $1
Prize pool: $150
Hero performed 2 rebuys
Hero performed 1 add-ons
Hero finished 12/150 and won $2.50
"""

WINAMAX_KO = """Winamax Poker - Tournament summary : KO Hunter(556677889)
Player : Hero
Buy-In : 2€ + 2€ + 0.50€
Registered players : 120
Prizepool : 480€
Tournament started 2021/06/02 18:00:00 UTC
You played 1h 02min
You finished in 12th place
You won 3€ + Bounty 4.50€
"""


# --- GG: the fee is the buy-in line's second part ----------------------------------------------

# buy_in = prize share + bounty share, rake = the printed fee part (0 for a one-part line);
# no amount in the title changes either.
@pytest.mark.parametrize("title, buy_in, expect", [
    ("Bounty Hunters $3.20", "$1.5+$0.2+$1.5", (D("3"), D("0.2"))),
    ("Daily 100 $5.40", "$2.50+$0.40+$2.50", (D("5"), D("0.40"))),
    ("Daily Main $5.40", "$2.40+$0.30+$2.40", (D("4.8"), D("0.30"))),
    ("Daily Main $5.40", "$2.40+$0.60+$2.40", (D("4.8"), D("0.6"))),
    ("Satellite T$11", "T$10+T$1", (D("10"), D("1"))),
    ("Zodiac $1-$5.25", "$5+$0.25", (D("5"), D("0.25"))),
    ("Zodiac Bounty ¥11", "¥5.12+¥0.88+¥5", (D("10.12"), D("0.88"))),
    ("#Thanks Freeroll", "$0+$0+$0", (D("0"), D("0"))),
    ("Spin & Gold #3", "$0.98+$0.02", (D("0.98"), D("0.02"))),
    ("Daily", "$9+$1", (D("9"), D("1"))),
    ("Daily", "$5", (D("5"), D("0"))),                                # one part: no fee
    ("Daily", "$3+$0+$3", (D("6"), D("0"))),
    ("Daily", "100+10", (D("100"), D("10"))),                         # chips: no currency
])
def test_gg_rake_is_the_printed_fee(title, buy_in, expect):
    s = gg.parse_summary(_gg(title=title, buy_in=buy_in))
    assert (s.buy_in, s.rake) == expect
    assert s.knockout_bounty == 0


HEAD = "Tournament #1, {}, Hold'em No Limit\nBuy-in: {}\nYou finished in 3rd place.\n"


def test_gg_title_amounts_never_change_the_rake():
    """Not checked against Hand2Note's output."""
    def rake(title: str, buy_in: str = "$2+$0.2+$2") -> D:
        return gg.parse_summary(HEAD.format(title, buy_in)).rake
    for title in ("Sunday $4.50", "Sunday $100K GTD", "Sunday T$4.50", "Sunday $3",
                  "Sunday $4.10"):
        assert rake(title) == D("0.2"), title
    assert rake("Freeroll $5", "$0+$0+$0") == D("0")


def test_gg_buy_in_with_more_parts_than_named_is_rejected():
    t = "Tournament #5, Daily, Hold'em\nBuy-in: $1+$0.1+$1+$1\nYou finished in 3rd place.\n"
    with pytest.raises(ValueError, match="Cannot read the buy-in of tournament 5"):
        gg.parse_summary(t)


def test_gg_unsupported_currency():
    with pytest.raises(ValueError, match="Unsupported currency '€'"):
        gg.parse_summary(_gg(buy_in="€1.5+€0.2"))


# --- GG: Spin prize by place --------------------------------------------------------------------

def test_gg_spin_prize_is_the_prize_line_of_the_users_place():
    own_line = _spin("$4", "1st : Hero, $4", "2nd : p2, $0", "3rd : p3, $0")
    assert gg.parse_summary(own_line).players[0].won == D("4")
    # The line for 1st place names another player; the user finished 1st
    assert gg.parse_summary(_spin("$10", "1st : p2, $10")).players[0].won == D("10")


def test_gg_spin_without_a_prize_line_for_the_place_wins_nothing():
    assert gg.parse_summary(_spin("$10")).players[0].won == D("0")


def test_gg_title_sets_no_spin_flag():
    assert gg.parse_summary(_spin("$10", "1st : p2, $10")).is_spin_title is False
    assert gg.parse_summary(_gg()).is_spin_title is False


# --- detection window -----------------------------------------------------------------------

def test_header_found_below_ten_lines_within_the_character_window():
    filler = "note\n" * 15
    assert ps.is_summary(filler + PS)
    assert p888.is_summary(filler + P888)
    assert wmx.is_summary(filler + WINAMAX_KO)
    assert not ps.is_summary("x" * 4100 + "\n" + PS)


# --- GG: detection by content only --------------------------------------------------------------

def test_gg_detection_ignores_the_file_name():
    assert gg.is_summary(_gg(), "GG20240115 - Tournament #150000001.txt")
    assert gg.is_summary(_gg())
    hand = ("Poker Hand #TM2000000001: Tournament #150000001, Bounty Hunters $3.20 Hold'em "
            "No Limit - Level5(125/250(35)) - 2024/01/15 20:15:30\n")
    assert not gg.is_summary(hand, "GG20240115.txt")
    assert not gg.is_summary(_gg(buy_in=None), "GG20240115.txt")  # no buy-in line


# --- PokerStars ---------------------------------------------------------------------------------

FREEROLL = PS.replace("Buy-In: $4.40/$5/$0.60 USD", "Freeroll").replace(
    "Total Prize Pool: $30.00 USD", "Total Prize Pool: $30.00 CAD")


def test_ps_freeroll_takes_the_prize_pool_currency():
    s = ps.parse_summary(FREEROLL)
    assert (s.currency, s.buy_in, s.rake, s.knockout_bounty) == ("CAD", 0, 0, 0)


def test_ps_no_buy_in_line_takes_the_prize_pool_currency():  # not checked against Hand2Note
    missing = ps.parse_summary(FREEROLL.replace("Freeroll\n", ""))
    assert (missing.currency, missing.rake) == ("CAD", None)
    t = "PokerStars Tournament #9, NL\nTotal Prize Pool: €30.00\n"
    assert ps.parse_summary(t).currency == "EUR"


def test_ps_buy_in_currency_is_not_changed_by_the_prize_pool():
    t = PS.replace("Total Prize Pool: $30.00 USD", "Total Prize Pool: $30.00 CAD")
    assert ps.parse_summary(t).currency == "USD"


def test_ps_currency_from_the_trailing_code():
    assert ps.parse_summary(PS).currency == "USD"
    t = "PokerStars Tournament #9, NL\nBuy-In: $4.40/$0.60 CAD\n"
    assert ps.parse_summary(t).currency == "CAD"
    s = ps.parse_summary("PokerStars Tournament #9, NL\nBuy-In: 100 FPP\n")
    assert (s.currency, s.buy_in) == ("FPP", D("100"))


def test_ps_qualified_satellite_seat_is_worth_the_target_buy_in():
    sat = PS.replace("Total Prize Pool: $30.00 USD",
                     "Total Prize Pool: $30.00 USD\n"
                     "Target Tournament #3100000099 Buy-In: $215.00 USD").replace(
        "$50.00 (62.5%)", "(qualified for the target tournament)")
    s = ps.parse_summary(sat)
    assert s.target_buy_in == D("215")
    assert s.players[0].username == "Hero" and s.players[0].won == D("215")


PLACELESS = PS.replace("  4: Sleeper (Germany), still playing\n", "").replace(
    "  1: Hero", "  4: Sleeper (Germany), still playing\n  1: Hero").replace(
    "You finished in 1st place.", "You finished the tournament.")


def test_ps_place_less_finish_matches_the_entry_with_the_received_total():
    hero, villain, charlie = ps.parse_summary(PLACELESS).players
    assert (hero.username, hero.bounty_won, hero.bounty_count, hero.reentries) == \
        ("Hero", D("20"), 2, 1)
    assert villain.bounty_won is None and charlie.reentries == 0


def test_ps_place_less_finish_without_a_unique_match_marks_nobody():  # not checked
    for t in (PLACELESS.replace("received a total of $50.00", "received a total of $7"),
              PLACELESS.replace("You made 1 re-entries and received a total of $50.00.\n", "")):
        players = ps.parse_summary(t).players
        assert all(p.bounty_won is None and p.reentries == 0 for p in players)


def test_ps_header_only():
    s = ps.parse_summary("PokerStars Tournament #9, NL")
    assert (s.tournament_id, s.players, s.currency, s.buy_in, s.rake) == (9, (), None, 0, None)


def test_ps_explicit_zero_reentries():
    hero, villain, _ = ps.parse_summary(PS.replace("1 re-entries", "0 re-entries")).players
    assert hero.reentries == 0 and hero.reentries_stated
    assert villain.reentries == 0 and not villain.reentries_stated


def test_ps_unreadable_buy_in():
    with pytest.raises(ValueError, match="Cannot read the buy-in of tournament 9"):
        ps.parse_summary("PokerStars Tournament #9, NL\nBuy-In: abc\n")


# --- 888 ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("word", ["Free", "Бесплатно", "Freeroll"])
def test_888_explicit_free_entry(word):
    s = p888.parse_summary(P888.replace("Buy-In: $1 + $0.10", f"Buy-In: {word}"))
    assert (s.buy_in, s.rake, s.currency) == (0, 0, None)


def test_888_garbled_price_is_unknown():
    s = p888.parse_summary(P888.replace("Buy-In: $1 + $0.10", "Buy-In: ���"))
    assert (s.buy_in, s.rake, s.currency) == (0, None, None)


def test_888_rebuys_are_separate_from_reentries():
    hero = p888.parse_summary(P888).players[0]
    assert (hero.reentries, hero.rebuys, hero.addons) == (0, 2, 1)


def test_888_unreadable_price_with_digits_raises():
    t = P888.replace("Buy-In: $1 + $0.10", "Buy-In: $1 + x0.10")
    with pytest.raises(ValueError, match=r"Cannot read the buy-in: Buy-In: \$1 \+ x0.10"):
        p888.parse_summary(t)


# --- shared price layout and Winamax ------------------------------------------------------------

def test_standard_price_by_part_count():
    assert standard_price([D(1)]) == Price(D(1), D(0), None)
    assert standard_price([D(1), D("0.1")]) == Price(D(1), D(0), D("0.1"))
    assert standard_price([D(1), D(1), D("0.2")]) == Price(D(1), D(1), D("0.2"))
    assert standard_price([D(1)] * 4) is None
    assert FREE == standard_price([D(0)]) == Price(D(0), D(0), D(0))


def test_winamax_three_part_price():
    s = wmx.parse_summary(WINAMAX_KO)
    assert (s.buy_in, s.knockout_bounty, s.rake, s.currency) == (2, 2, D("0.5"), "EUR")
    assert (s.players[0].won, s.players[0].bounty_won) == (3, D("4.5"))
