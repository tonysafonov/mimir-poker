"""GGPoker tournament summary parser (app/parsers/ggpoker_summary.py).

The texts are CONSTRUCTED in the GG summary format ("Buy-in: a+b+c", "You finished ... place",
"You received a total of", "You made N re-entries and received ...", the Spin prize lines);
no real GG summary file is in the repo yet. Each line is read by its meaning. Expected values
follow those rules, each named at its test; not checked against Hand2Note's output.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.parsers import ggpoker
from app.parsers.ggpoker_summary import is_summary, parse_summary


def _summary(title="Bounty Hunters $3.20, Hold'em No Limit", buy_in="Buy-in: $1.5+$0.2+$1.5",
             players="1,250 Players", pool="Total Prize Pool: $3,750",
             extra=("Tournament started 2024/01/15 20:00:00",),
             finished="You finished the tournament in 15th place.",
             received="You received a total of $12.50.", tid=150000001) -> str:
    lines = [f"Tournament #{tid}, {title}", buy_in, players, pool, *extra, finished]
    if received:
        lines.append(received)
    # Empty lines between the parts are allowed
    return "\n\n".join(lines) + "\n"


def test_buy_in_parts_and_result():
    s = parse_summary(_summary())
    assert s.tournament_id == 150000001 and s.players[0].username == "Hero" and len(s.players) == 1 and s.site_id == ggpoker.SITE_ID
    # buy-in = part 1 + part 3 (the bounty part is inside the buy-in), rake = part 2
    assert (s.buy_in, s.rake, s.currency) == (Decimal("3.0"), Decimal("0.2"), "USD")
    assert s.knockout_bounty == 0 and s.players[0].bounty_won is None      # GG never says
    assert s.total_players == 1250                               # our fix: "1,250" read whole
    assert s.prize_pool == Decimal(3750)
    assert (s.players[0].place, s.players[0].won, s.players[0].reentries) == (15, Decimal("12.50"), 0)
    assert not s.is_spin_title


def test_rake_is_the_printed_fee_whatever_the_title():
    """The fee is the buy-in line's second part; a price in the title does not change it
    (`Daily Main $5.40` with `$2.40+$0.30+$2.40` -> 0.30, not 5.40 - 4.80).
    Not checked against Hand2Note's output."""
    s = parse_summary(_summary(title="Daily Main $5.40, Hold'em No Limit",
                               buy_in="Buy-in: $2.40+$0.30+$2.40"))
    assert (s.buy_in, s.rake) == (Decimal("4.80"), Decimal("0.30"))
    s = parse_summary(_summary(title="Daily Main $5.40, Hold'em No Limit",
                               buy_in="Buy-in: $2.40+$0.60+$2.40"))
    assert s.rake == Decimal("0.60")


def test_digits_in_the_name_do_not_change_the_rake():
    s = parse_summary(_summary(title="Daily 100 $5.40, Hold'em No Limit",
                               buy_in="Buy-in: $2.50+$0.40+$2.50"))
    assert s.rake == Decimal("0.40")


def test_title_with_several_amounts_states_no_price():
    # "$1-$5.25" names no single price: the printed fee stays
    s = parse_summary(_summary(title="Zodiac $1-$5.25, Hold'em No Limit", buy_in="Buy-in: $5+$0.25"))
    assert (s.buy_in, s.rake) == (Decimal(5), Decimal("0.25"))


def test_spin_title_and_the_users_prize_line_sets_the_prize():
    text = _summary(title="Spin & Gold #3, Hold'em No Limit", buy_in="Buy-in: $0.98+$0.02",
                    players="3 Players", pool="Total Prize Pool: $4",
                    extra=("Tournament started 2024/01/15 20:00:00", "1st : Hero, $4",
                           "2nd : p2, $0", "3rd : p3, $0"),
                    finished="You finished the tournament in 1st place.", received=None)
    s = parse_summary(text)
    # The title does not set a game kind: is_spin_title stays False
    assert not s.is_spin_title and (s.buy_in, s.rake) == (Decimal("0.98"), Decimal("0.02"))
    assert (s.players[0].place, s.players[0].won, s.total_players) == (1, Decimal(4), 3)


def test_spin_prize_is_the_prize_line_of_the_users_place():
    # The 1st place line names another player; the user finished 1st and gets its $10
    text = _summary(title="Spin & Gold #3, Hold'em No Limit", buy_in="Buy-in: $0.98+$0.02",
                    players="3 Players", pool="Total Prize Pool: $10",
                    extra=("Tournament started 2024/01/15 20:00:00", "1st : p2, $10"),
                    finished="You finished the tournament in 1st place.", received=None)
    assert parse_summary(text).players[0].won == Decimal(10)


def test_no_prize_line_is_zero():
    s = parse_summary(_summary(finished="You finished the tournament in 2nd place.",
                               received=None))
    assert (s.players[0].place, s.players[0].won) == (2, 0)


def test_finished_in_short_form():
    s = parse_summary(_summary(finished="You finished in 7th place."))
    assert s.players[0].place == 7


def test_reentries_and_prize():
    s = parse_summary(_summary(received="You made 2 re-entries and received a total of $40."))
    assert (s.players[0].reentries, s.players[0].won) == (2, Decimal(40))


def test_tournament_dollar_prize():
    s = parse_summary(_summary(received="You received a total of T$11."))
    assert s.players[0].won == Decimal(11)


def test_tournament_dollar_buy_in():
    s = parse_summary(_summary(title="Satellite T$11, Hold'em No Limit", buy_in="Buy-in: T$10+T$1"))
    assert (s.currency, s.buy_in, s.rake) == ("T$", Decimal(10), Decimal(1))


def test_you_have_line_is_skipped():
    s = parse_summary(_summary(finished="You finished the tournament in 3rd place.",
                               received="You have been eliminated."))
    assert (s.players[0].place, s.players[0].won) == (3, 0)


def test_thanks_freeroll():
    s = parse_summary(_summary(title="#Thanks Freeroll, Hold'em No Limit", buy_in="Buy-in: $0+$0+$0"))
    assert (s.buy_in, s.rake) == (0, 0)


def test_no_buy_in_line():
    s = parse_summary(_summary(buy_in="1,250 Players", players="Total Prize Pool: $3,750",
                               pool="Tournament started 2024/01/15 20:00:00", extra=()))
    assert (s.buy_in, s.rake, s.currency) == (0, None, None)
    # The player count and the prize pool are read by their meaning, wherever they stand
    assert (s.total_players, s.prize_pool) == (1250, Decimal(3750))
    assert (s.players[0].place, s.players[0].won) == (15, Decimal("12.5"))
    # Without the buy-in line as its second line the text is not recognised by content
    assert not is_summary(_summary(buy_in="1,250 Players", players="Total Prize Pool: $3,750",
                                   pool="Tournament started 2024/01/15 20:00:00", extra=()))


def test_missing_you_finished_line_fails():
    with pytest.raises(ValueError):
        parse_summary(_summary(finished="Tournament is still running", received=None))


def test_other_you_line_before_you_finished_fails():
    """The first "You" line after the header must be the "You finished" line."""
    text = _summary(tid=777, finished="Running", received="You received a total of $12.50.")
    with pytest.raises(ValueError, match='Tournament 777 summary has no "You finished" line'):
        parse_summary(text)


def test_yuan_summary():
    """GG uses ¥ for CNY here. This interpretation has not been checked against Hand2Note."""
    s = parse_summary(_summary(title="Sample Bounty ¥11, Hold'em No Limit",
                               buy_in="Buy-in: ¥5.12+¥0.88+¥5", players="1200 Players",
                               pool="Total Prize Pool: ¥12,144.00",
                               finished="You finished the tournament in 1004th place.",
                               received="You received a total of ¥0.", tid=150000008))
    assert s.currency == "CNY"
    assert (s.buy_in, s.rake) == (Decimal("10.12"), Decimal("0.88"))


def test_unknown_currency_fails():
    with pytest.raises(ValueError):
        parse_summary(_summary(buy_in="Buy-in: €1.5+€0.2"))


def test_detection():
    text = _summary()
    # Detection is by content only (title + buy-in line); the file name is not used
    assert is_summary(text, "GG20240115 - Tournament #150000001.txt")
    # Zip members and renamed files
    assert is_summary(text, "summaries/150000001.txt")
    assert is_summary(text)
    # A hand history file (even one named GG...) is not a summary
    hand = ("Poker Hand #TM2000000001: Tournament #150000001, Bounty Hunters $3.20 Hold'em "
            "No Limit - Level5(125/250(35)) - 2024/01/15 20:15:30\n")
    assert not is_summary(hand, "GG20240115.txt")
    assert not is_summary("Something else\nBuy-in: $1", "notes.txt")
