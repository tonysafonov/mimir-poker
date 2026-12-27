"""Behaviour of the GGPoker tournament header reader (ggpoker.parse_tournament_header).

Example-based: each test gives a header line and the values read from it. The function
returns (hand id, TournamentInfo, level, small blind, big blind, header ante, date text)
and raises ValueError on any line or game it can't read.
"""
from decimal import Decimal
from pathlib import Path

import pytest

from app.parsers.ggpoker import (
    is_tournament_head, parse_hand_history, parse_tournament_header, split_hands,
    tournament_info,
)

PREFIX = "Poker Hand #TM1: Tournament #1, "
SUFFIX = " - Level1(25/50) - 2024/01/01 10:00:00"


def info(title: str):
    """The tournament info read from a header with this title part."""
    return parse_tournament_header(PREFIX + title + SUFFIX)[1]


def test_title_then_amount_with_ante_and_bounty_word():
    """A "Title $X" header: the words before the amount are the name, the amount is the
    buy-in in dollars, "Bounty" in the name marks a knockout, and the level, blinds, ante
    and date come from the end of the line."""
    hid, t, level, sb, bb, ante, ts = parse_tournament_header(
        "Poker Hand #TM2000000001: Tournament #150000001, Bounty Hunters $3.20 Hold'em No Limit"
        " - Level5(125/250(35)) - 2024/01/15 20:15:30")
    assert hid == "TM2000000001"
    assert t.tournament_id == 150000001
    assert (t.name, t.buy_in, t.currency) == ("Bounty Hunters", Decimal("3.20"), "USD")
    assert t.is_knockout and not (t.is_spin or t.is_freeroll or t.is_shootout)
    assert t.speed is None
    assert (level, sb, bb, ante, ts) == (5, Decimal(125), Decimal(250), Decimal(35),
                                         "2024/01/15 20:15:30")


def test_blinds_with_thousands_separators_and_no_ante():
    """Commas followed by three digits are thousands separators; no ante part gives None."""
    _, t, level, sb, bb, ante, _ = parse_tournament_header(
        "Poker Hand #TM2000000101: Tournament #150000010, Daily Hyper $10 Hold'em No Limit"
        " - Level12(1,000/2,000) - 2024/02/01 21:00:00")
    assert (level, sb, bb, ante) == (12, Decimal(1000), Decimal(2000), None)
    assert t.name == "Daily Hyper" and t.speed == "hyper"


def test_amount_first_title_in_tournament_dollars():
    """A "T$X Title" header keeps the T$ currency, the amount and the words up to the game."""
    t = info("T$11 Satellite to Main Event Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("Satellite to Main Event", Decimal(11), "T$")


def test_amount_first_title_may_have_an_empty_name():
    t = info("$10 Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("", Decimal(10), "USD")


def test_no_title_is_read_by_its_name():
    """No tournament name changes how a title is read: the amount is the buy-in wherever the
    general rule finds it, and the name sets no spin, freeroll or shootout flag."""
    for title in ("Weekly Tournament", "Resolution Flipout"):
        t = info(f"$100 {title} Hold'em No Limit")
        assert (t.name, t.buy_in, t.currency) == (title, Decimal(100), "USD")
    t = info("Spin & Gold #3 Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency, t.is_spin) == ("Spin & Gold #3", None, None, False)
    t = info("Spinner $5 Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_spin) == ("Spinner", Decimal(5), False)
    t = info("$1,000 #Thanks Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_freeroll) == ("#Thanks", Decimal(1000), False)


def test_words_between_a_title_amount_and_the_game_stay_in_the_name():
    """"Title $X words Hold'em": the hand is read; the amount is the buy-in and, not standing
    next to the game, stays in the name with the words around it (owner requirement: a title
    with extra words is never refused; not checked against Hand2Note's output)."""
    for words in ("#Thanks", "#Thanks Flipout", "Sunday"):
        t = info(f"Daily Freeroll $1,000 {words} Hold'em No Limit")
        assert (t.name, t.buy_in, t.currency) == (f"Daily Freeroll $1,000 {words}",
                                                  Decimal(1000), "USD")
        assert not t.is_freeroll


def test_text_before_the_level_is_skipped():
    """A part ending in ", " between the title and "Level" is skipped; it sets no flag."""
    _, t, level, sb, bb, ante, ts = parse_tournament_header(
        "Poker Hand #TM1: Tournament #1, Shootout $5 Hold'em No Limit - Match Round 2,"
        " Level4(100/200(25)) - 2024/02/01 21:35:00")
    assert not t.is_shootout and t.name == "Shootout" and t.buy_in == Decimal(5)
    assert (level, sb, bb, ante, ts) == (4, 100, 200, 25, "2024/02/01 21:35:00")


def test_extra_part_before_a_comma_joins_the_name():
    """"Title $X xxx, Hold'em": the text before the comma is the name as printed; a price
    between name words stays in it, a price at the start of the text is taken out. Our rule,
    not checked against Hand2Note's output."""
    t = info("Bounty Hunters $3.20 Day 2, Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_knockout) == ("Bounty Hunters $3.20 Day 2", Decimal("3.20"),
                                                 True)
    t = info("Daily Freeroll $1,000 #Thanks Day 2, Hold'em No Limit")
    assert (t.name, t.buy_in) == ("Daily Freeroll $1,000 #Thanks Day 2", Decimal(1000))
    assert info("$100 Weekly Tournament PLO, Hold'em No Limit").name == "Weekly Tournament PLO"


def test_extra_part_keeps_the_amount_as_printed():
    """No rounding and no reformatting of the amount left in the name."""
    assert info("Daily $2.50 Pro, Hold'em No Limit").name == "Daily $2.50 Pro"
    assert info("Daily $1234.56 Pro, Hold'em No Limit").name == "Daily $1234.56 Pro"
    assert info("Daily T$5 Pro, Hold'em No Limit").name == "Daily T$5 Pro"


def test_extra_part_without_an_amount_is_the_text_as_printed():
    t = info("Daily PLO, Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("Daily PLO", None, None)


def test_a_dangling_comma_and_spaces_are_dropped():
    t = info("Daily $5, Hold'em No Limit")
    assert (t.name, t.buy_in) == ("Daily", Decimal(5))


def test_extra_part_is_read_whatever_its_first_letter():
    for word in ("Sunday", "Holiday", "Over", "Night", "Pro"):
        assert info(f"Daily $5 {word}, Hold'em No Limit").name == f"Daily $5 {word}"
    assert info("Daily $5 Turbo, Hold'em No Limit").speed == "turbo"


def test_bounty_game_word_marks_a_knockout():
    t = info("Daily Main $5.40 Hold'em Bounty Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_knockout) == ("Daily Main", Decimal("5.40"), True)
    assert info("Daily $5 Hold'em Bounty No Limit").is_knockout


def test_knockout_words_are_whole_words_in_any_letter_case():
    """Our rule, not checked against Hand2Note's output: "bounty", "bounties", "knockout(s)"
    and "PKO" as whole words, letter case ignored, mark a knockout."""
    assert not info("Bountyful $5 Hold'em No Limit").is_knockout
    for title in ("bounty $5", "PKO $5", "Daily $5 Progressive Knockout", "Daily $5 Bounties"):
        assert info(f"{title} Hold'em No Limit").is_knockout, title


def test_bracket_groups_stay_in_the_name():
    """Our rule, not checked against Hand2Note's output: a bracket group in front of the game
    words stays in the name, in place, with the price before it; a bracket group between
    "Hold'em" and "No Limit" goes with the game words."""
    t = info("Daily $5 [Turbo] Hold'em No Limit")
    assert (t.name, t.buy_in, t.speed) == ("Daily $5 [Turbo]", Decimal(5), "turbo")
    t = info("Daily $5 Hold'em Bounty [x] Hold'em No Limit")
    assert (t.name, t.is_knockout) == ("Daily", True)
    t = info("Daily $5 [x] Hold'em Bounty Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_knockout) == ("Daily $5 [x]", Decimal(5), True)
    t = info("Daily $5 [Turbo Hold'em No Limit")
    assert (t.name, t.buy_in, t.speed) == ("Daily $5 [Turbo", Decimal(5), "turbo")
    t = info("Daily $5 Hold'em No Limit [Hold'em No Limit]")
    assert (t.name, t.buy_in) == ("Daily", Decimal(5))


def test_amount_first_name_keeps_brackets():
    t = info("$10 Daily [Turbo] Hold'em No Limit")
    assert (t.name, t.speed) == ("Daily [Turbo]", "turbo")


def test_hash_title_with_a_bracket():
    """A "#" title is read like any other: the name is the text around the game words."""
    assert info("#Special [Main] Hold'em No Limit").name == "#Special [Main]"
    assert info("#1 Hold'em [x] No Limit").name == "#1"
    t = info("#Special [Main] $5 Hold'em No Limit")
    assert (t.name, t.buy_in) == ("#Special [Main]", Decimal(5))
    t = info("#SpecialHold'em Bounty Hold'em No Limit")
    assert (t.name, t.is_knockout) == ("#Special", True)


def test_currency_signs():
    """Every sign of the shared currency table is a price; other signs are name text."""
    for sign, currency in (("€", "EUR"), ("£", "GBP"), ("C$", "CAD"), ("T$", "T$")):
        t = info(f"Daily {sign}5 Hold'em No Limit")
        assert (t.name, t.buy_in, t.currency) == ("Daily", Decimal(5), currency), sign
    t = info("Daily ¥5 Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("Daily ¥5", None, None)


def test_titles_without_an_amount():
    t = info("Daily Freeroll Hold'em No Limit")
    assert (t.name, t.buy_in, t.is_freeroll) == ("Daily Freeroll", None, False)
    assert info("Hold'em No Limit").name == ""


def test_an_amount_in_thousands_or_millions_is_part_of_the_name():
    """"Sample Freeroll to $100K Weekly": "$100K" is a prize, not the price, so
    the title has no buy-in (its summary says "Buy-in: $0"). The same for an amount-first
    title. Not checked against Hand2Note: chosen (these hands were rejected before)."""
    t = info("Sample Freeroll to $100K Weekly Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency, t.is_freeroll) == (
        "Sample Freeroll to $100K Weekly", None, None, False)
    t = info("$1M Sunday Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("$1M Sunday", None, None)


def test_a_guarantee_first_leaves_the_price_to_the_next_amount():
    """Our rule, not checked against Hand2Note's output: after a guarantee ("$1.5M"), the
    next plain amount is the price; the guarantee stays in the name."""
    t = info("Mega $1.5M Special $20 Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("Mega $1.5M Special", Decimal(20), "USD")


def test_t_dollar_amount_inside_a_word():
    t = info("XT$5 Hold'em No Limit")
    assert (t.name, t.buy_in, t.currency) == ("X", Decimal(5), "T$")


def test_an_amount_glued_to_more_digits_or_letters_is_no_price():
    """The amount is taken whole: one followed by a letter or digit is no price and stays in
    the name; a comma not followed by three digits ends the amount."""
    t = info("$1,0000 Odd Hold'em No Limit")
    assert (t.name, t.buy_in) == ("$1,0000 Odd", None)
    t = info("$1,00 Odd Hold'em No Limit")
    assert (t.name, t.buy_in) == ("00 Odd", Decimal(1))
    t = info("$10Hold'em No Limit")
    assert (t.name, t.buy_in) == ("$10", None)


def test_speed_words():
    """Our rule, not checked against Hand2Note's output: whole words, letter case ignored,
    "hyper" wins over "turbo"."""
    assert info("$10 Super Hyper Turbo Hold'em No Limit").speed == "hyper"
    assert info("Sunday Turbo Special $25 Hold'em No Limit").speed == "turbo"
    assert info("hyper turbo $5 Hold'em No Limit").speed == "hyper"
    assert info("Daily $5 Hyper-Turbo Hold'em No Limit").speed == "hyper"
    assert info("Hypersonic $5 Hold'em No Limit").speed is None
    assert info("Turbocharged $5 Hold'em No Limit").speed is None


@pytest.mark.parametrize("game", [
    "NLH", "Hold'em (No Limit)", "Hold'em  No Limit", "hold'em no limit", "Hold’em No Limit",
])
def test_accepted_no_limit_holdem_spellings(game):
    assert info(f"Daily $5 {game}").name == "Daily"


def test_leftover_parentheses_stay_in_the_name():
    """Parentheses are not bracket groups: around game words they are left in the name."""
    assert info("Daily $5 NLH (Hold'em No Limit)").name == "Daily ( )"
    assert info("Daily $5 Hold'em No Limit)").name == "Daily )"


@pytest.mark.parametrize("title, name, buy_in, currency, knockout", [
    # words after the game join the name; "Bounty" there marks a knockout
    ("Daily $5 Hold'em No Limit Bounty", "Daily Bounty", Decimal(5), "USD", True),
    # the price after the game is dropped from the name
    ("Daily Hold'em No Limit $5", "Daily", Decimal(5), "USD", False),
    # separators left dangling around the game words are dropped
    ("Daily $5 - Hold'em No Limit", "Daily", Decimal(5), "USD", False),
    ("Daily $5 Hold'em No Limit - Special", "Daily Special", Decimal(5), "USD", False),
    # words after the game words join the name
    ("Daily Main $5.40 Hold'em No Limit 6-Max", "Daily Main 6-Max", Decimal("5.40"), "USD",
     False),
    # a price not next to the game stays in the name
    ("Daily $5. Hold'em No Limit", "Daily $5.", Decimal(5), "USD", False),
    # the first price is the buy-in, the second one stays in the name
    ("Daily T$5 T$6 Hold'em No Limit", "Daily T$5 T$6", Decimal(5), "T$", False),
    ("Daily $5 $6 Hold'em No Limit", "Daily $5 $6", Decimal(5), "USD", False),
    # two bounty markers before "No Limit"
    ("Daily $5 Hold'em Bounty Hold'em Bounty No Limit", "Daily", Decimal(5), "USD", True),
    # text glued in front of "Hold'em" stays in the name
    ("Daily $5 NLHold'em No Limit", "Daily $5 NL", Decimal(5), "USD", False),
    # a "$" with no digit after it is no price: a title without a buy-in
    ("$ 5 Daily Hold'em No Limit", "$ 5 Daily", None, None, False),
    ("T$abc Sat Hold'em No Limit", "T$abc Sat", None, None, False),
])
def test_titles_with_extra_words_are_read(title, name, buy_in, currency, knockout):
    """Owner requirement: a title is never refused only for extra words or unusual tokens
    when it names No Limit Hold'em and no other game (not checked against Hand2Note's
    output)."""
    t = info(title)
    assert (t.name, t.buy_in, t.currency, t.is_knockout) == (name, buy_in, currency, knockout)


def test_a_dash_part_that_looks_like_a_level_stays_in_the_title():
    """The title ends at the first " - " after which the rest of the line is a level part and
    a date, so an earlier level-like part stays in the name."""
    _, t, level, sb, bb, ante, ts = parse_tournament_header(
        "Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level1(10/20)"
        " - Level2(20/40) - 2024/01/01 10:00:00")
    assert (t.name, t.buy_in) == ("Daily Level1(10/20)", Decimal(5))
    assert (level, sb, bb, ante, ts) == (2, 20, 40, None, "2024/01/01 10:00:00")


def test_a_buy_in_of_zero_is_a_freeroll():
    """Our rule, not checked against Hand2Note's output: buy-in 0 sets the freeroll flag; no
    price (or a prize in thousands) does not."""
    for title in ("Freeroll $0", "Daily Freeroll $0", "Daily $0.00"):
        t = info(f"{title} Hold'em No Limit")
        assert t.buy_in == 0 and t.is_freeroll, title
    assert not info("Daily Freeroll Hold'em No Limit").is_freeroll
    assert not info("Sample Freeroll to $100K Weekly Hold'em No Limit").is_freeroll
    assert not info("Daily $5 Hold'em No Limit").is_freeroll


@pytest.mark.parametrize("title", [
    "Daily $10 Omaha Pot Limit", "Daily $5 PLO", "Daily $5 ShortDeck Hold'em No Limit",
    "Daily $5 Hold'em Pot Limit", "Daily $5 Hold'em Limit", "Daily $5 Hold'em",
    "Daily $5 No Limit", "Daily $5 (No Limit)", "Daily $5 Day 2, No Limit",
    "$10 Daily PLO Hold'em No Limit", "Daily $5 Hold'em Bounty",
    "Daily $5 Omaha Hold'em No Limit", "Daily $5 PLO5 Hold'em No Limit",
    "Daily $5 OmahaHold'em No Limit", "No Limit", "Weekly Tournament", "", "Daily",
])
def test_other_games_and_titles_without_no_limit_holdem_are_rejected(title):
    line = PREFIX + title + SUFFIX
    with pytest.raises(ValueError) as e:
        parse_tournament_header(line)
    assert str(e.value) == "Not a No Limit Hold'em tournament: " + repr(line)


def test_line_details_level_space_decimals_hour_and_trailing_text():
    """"Level 5" with one space, decimal chips kept as printed, a one-digit hour, leading
    zeros in the tournament id, and text after the seconds ignored."""
    hid, t, level, sb, bb, ante, ts = parse_tournament_header(
        "Poker Hand #TM1: Tournament #0007, Daily $5 Hold'em No Limit - Level 5(10.50/21.00(2.50))"
        " - 2024/02/01 9:00:00 UTC")
    assert t.tournament_id == 7 and level == 5
    assert (str(sb), str(bb), str(ante)) == ("10.50", "21.00", "2.50")
    assert ts == "2024/02/01 9:00:00"


def test_dash_inside_the_title():
    t = info("Daily - Special $5 Hold'em No Limit")
    assert (t.name, t.buy_in) == ("Daily - Special", Decimal(5))


@pytest.mark.parametrize("line", [
    # cash headers, including GG's "Tournament #-" cash form
    "Poker Hand #HD1234567890: Tournament #-, Hold'em No Limit ($0.25/$0.50) - 2026/01/15 20:31:42",
    "Poker Hand #RC1: Hold'em No Limit ($0.01/$0.02) - 2024/01/01 10:00:00",
    # no level part
    "Poker Hand #TM9: Tournament #1, Daily $10 Hold'em No Limit (25/50) - 2024/01/01 10:00:00",
    # leading space, two spaces after Level, ante groups, malformed blinds and date
    " Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level1(10/20) - 2024/01/01 10:00:00",
    "Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level  5(10/20) - 2024/01/01 10:00:00",
    "Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level1(10/20(2)(3)) - 2024/01/01 10:00:00",
    "Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level1(1,00/2,00) - 2024/01/01 10:00:00",
    "Poker Hand #TM1: Tournament #1, Daily $5 Hold'em No Limit - Level1(10/20) - 2024-02-01 09:00:00",
    "Poker Hand #TM1: Tournament #1, Shootout $5 Hold'em No Limit - Match Round 2 Level4(100/200) - 2024/02/01 21:35:00",
    "",
])
def test_malformed_lines_are_rejected(line):
    with pytest.raises(ValueError) as e:
        parse_tournament_header(line)
    assert str(e.value) == "Cannot parse tournament header: " + repr(line)


# ── The other tournament readers: tournament_info, is_tournament_head, parse_hand_history ──

LINE = PREFIX + "Daily $5 Hold'em No Limit" + SUFFIX


def _body() -> str:
    """The first hand of tournament_headers.txt without its header line."""
    text = (Path(__file__).parent / "fixtures" / "ggpoker" / "tournament_headers.txt").read_text()
    return split_hands(text)[0].strip().split("\n", 1)[1]


@pytest.mark.parametrize("text", [
    LINE, "\ufeff" + LINE, "\n\n" + LINE, "  " + LINE + "  ", "\x00" + LINE,
    LINE.replace("Poker", "Po\x00ker"), "\ufeff\n " + LINE, LINE + "\r\nTable 'x'",
    " " + LINE,
])
def test_tournament_info_ignores_nul_bom_and_surrounding_whitespace(text):
    assert tournament_info(text) == parse_tournament_header(LINE)[1]


@pytest.mark.parametrize("text", [
    "", "\n", "\u200b" + LINE,
    "Poker Hand #HD1: Tournament #-, Hold'em No Limit ($0.25/$0.50) - 2024/01/01 10:00:00",
    "Poker Hand #RC1: Hold'em No Limit ($0.01/$0.02) - 2024/01/01 10:00:00",
    "Poker Hand #TM1: Tournament #, Daily $5 Hold'em No Limit" + SUFFIX,
    "Poker Hand #TM1: Tournament #1,Daily $5 Hold'em No Limit" + SUFFIX,
])
def test_tournament_info_of_a_hand_that_is_no_tournament_hand_is_none(text):
    assert tournament_info(text) is None


def test_tournament_info_raises_on_an_unreadable_tournament_header():
    with pytest.raises(ValueError, match="Cannot parse tournament header: "):
        tournament_info("Poker Hand #TM1: Tournament #1, garbage")
    with pytest.raises(ValueError, match="Not a No Limit Hold'em tournament: "):
        tournament_info(PREFIX + "Daily Hold'em Pot Limit" + SUFFIX)


@pytest.mark.parametrize("head, expected", [
    (b"Poker Hand #TM1: Tournament #1", True), (b"Poker Hand #TM", True),
    (b"Poker Hand #TMX", True), (b"Poker Hand #T", False), (b"Poker Hand #HD1", False),
    (b"Poker Hand #RC1", False), (b"", False), (b" Poker Hand #TM1", False),
    (b"\xef\xbb\xbfPoker Hand #TM1", False), (b"\n\nPoker Hand #TM1", False),
    (b"poker hand #TM1", False), (b"Poker Hand #tm1", False), (b"Hand #TM1", False),
])
def test_is_tournament_head(head, expected):
    assert is_tournament_head(head) is expected


def test_a_title_with_extra_words_gives_a_tournament_hand():
    """A hand whose title was refused before is read whole as a tournament hand."""
    p = parse_hand_history(PREFIX + "Daily $5 Hold'em No Limit Bounty"
                           " - Level 5(10.50/21.00(2.50)) - 2024/01/01 10:00:00\n" + _body())
    assert p.session_type == "tournament" and p.is_tournament
    assert (p.tournament.name, p.tournament.buy_in, p.tournament.is_knockout) == (
        "Daily Bounty", Decimal(5), True)
    assert (p.level, p.stakes, p.sb_amount, p.bb_amount) == (
        5, "10.5/21", Decimal("10.50"), Decimal("21.00"))
    assert p.ante == Decimal("2.50") and p.total_rake == 0


def test_a_zero_width_space_before_the_header_still_gives_a_tournament_hand():
    p = parse_hand_history("\u200b" + LINE + "\n" + _body())
    assert p.is_tournament and p.tournament == parse_tournament_header(LINE)[1]


def test_a_refused_tournament_header_is_not_read_as_cash():
    line = PREFIX + "Daily $5 PLO" + SUFFIX
    with pytest.raises(ValueError) as e:
        parse_hand_history(line + "\n" + _body())
    assert str(e.value) == "Not a No Limit Hold'em tournament: " + repr(line)
