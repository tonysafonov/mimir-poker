"""Unified tests for all non-GGPoker site parsers.

Tier 1: Parametrized bulk tests across all sites (detect, split, parse, financials).
Tier 2: Per-site detailed assertions on synthetic hand histories.
"""

import pytest
from decimal import Decimal
from pathlib import Path

from app.parsers import (
    detect_parser,
    pokerstars, poker888, wpn, winamax, partypoker,
)
from app.api.import_hands import insert_parsed_hand, _compute_financials
from app.stat_flags import compute_stat_flags

FIXTURES = Path(__file__).parent / "fixtures"

# ─── Site registry for parametrized tests ────────────────────────────────────

SITES = {
    "PS": {
        "module": pokerstars,
        "dir": FIXTURES / "pokerstars",
        "site_id": 2,
        "basic_hand_id": "RC234567890",
        "multi_count": 2,
    },
    "888": {
        "module": poker888,
        "dir": FIXTURES / "poker888",
        "site_id": 3,
        "basic_hand_id": "1234567890",
        "multi_count": 2,
    },
    "WPN": {
        "module": wpn,
        "dir": FIXTURES / "wpn",
        "site_id": 4,
        "basic_hand_id": "987654321",
        "multi_count": 2,
    },
    "WMX": {
        "module": winamax,
        "dir": FIXTURES / "winamax",
        "site_id": 5,
        "basic_hand_id": "1234-5678-9012",
        "multi_count": 2,
    },
    "PP": {
        "module": partypoker,
        "dir": FIXTURES / "partypoker",
        "site_id": 7,
        "basic_hand_id": "111222333",
        "multi_count": 2,
    },
}


# ═══════════════════════════════════════════════════════════════════════════════
# TIER 1: Parametrized tests across all sites
# ═══════════════════════════════════════════════════════════════════════════════

@pytest.mark.parametrize("code", SITES.keys())
class TestDetection:
    def test_detect_own(self, code):
        cfg = SITES[code]
        sample = (cfg["dir"] / "basic.txt").read_text()[:500]
        assert cfg["module"].detect(sample) is True

    def test_detect_parser_routes(self, code):
        cfg = SITES[code]
        sample = (cfg["dir"] / "basic.txt").read_text()[:500]
        parser = detect_parser(sample)
        assert parser is not None
        assert parser.SITE_CODE == code


@pytest.mark.parametrize("code", SITES.keys())
class TestSplitting:
    def test_split_multi_hand(self, code):
        cfg = SITES[code]
        content = (cfg["dir"] / "multi_hand.txt").read_text()
        hands = cfg["module"].split_hands(content)
        assert len(hands) == cfg["multi_count"]

    def test_extract_hand_id(self, code):
        cfg = SITES[code]
        text = (cfg["dir"] / "basic.txt").read_text()
        hid = cfg["module"].extract_hand_id(text)
        assert hid == cfg["basic_hand_id"]


@pytest.mark.parametrize("code", SITES.keys())
class TestBasicParse:
    def test_parse_basic(self, code):
        cfg = SITES[code]
        text = (cfg["dir"] / "basic.txt").read_text()
        parsed = cfg["module"].parse_hand_history(text)
        assert parsed.hand_id == cfg["basic_hand_id"]
        assert parsed.site_id == cfg["site_id"]
        assert len(parsed.seats) >= 2

    def test_financials_balance(self, code):
        cfg = SITES[code]
        text = (cfg["dir"] / "basic.txt").read_text()
        parsed = cfg["module"].parse_hand_history(text)
        _assert_financials_balance(parsed)

    def test_stat_flags(self, code):
        cfg = SITES[code]
        text = (cfg["dir"] / "basic.txt").read_text()
        parsed = cfg["module"].parse_hand_history(text)
        stats = compute_stat_flags(parsed)
        assert len(stats) == len(parsed.seats)

    def test_db_insert(self, db, code):
        cfg = SITES[code]
        text = (cfg["dir"] / "basic.txt").read_text()
        parsed = cfg["module"].parse_hand_history(text)
        hand_id = insert_parsed_hand(db, parsed)
        assert hand_id == cfg["basic_hand_id"]
        row = db.execute("SELECT site_id FROM hands WHERE id = ?", [hand_id]).fetchone()
        assert row[0] == cfg["site_id"]


# ─── Bulk parse: every fixture file for every site ───────────────────────────

def _collect_all_fixtures():
    """Collect (site_code, fixture_path) for every .txt in every site dir."""
    items = []
    for code, cfg in SITES.items():
        site_dir = cfg["dir"]
        for f in sorted(site_dir.glob("*.txt")):
            items.append((code, f))
    return items

ALL_FIXTURES = _collect_all_fixtures()


@pytest.mark.parametrize(
    "code,fpath",
    ALL_FIXTURES,
    ids=[f"{code}-{f.name}" for code, f in ALL_FIXTURES],
)
class TestBulkParse:
    def test_parse_all_hands(self, code, fpath):
        """Every hand in every fixture file should parse without error."""
        cfg = SITES[code]
        content = fpath.read_text(errors="replace")
        hands = cfg["module"].split_hands(content)
        assert len(hands) >= 1, f"split returned 0 hands for {fpath.name}"
        for hand_text in hands:
            parsed = cfg["module"].parse_hand_history(hand_text)
            assert parsed.hand_id is not None
            assert len(parsed.seats) >= 2

    def test_stat_flags_all(self, code, fpath):
        """Every hand should produce valid stat flags."""
        cfg = SITES[code]
        content = fpath.read_text(errors="replace")
        hands = cfg["module"].split_hands(content)
        for hand_text in hands:
            parsed = cfg["module"].parse_hand_history(hand_text)
            stats = compute_stat_flags(parsed)
            assert len(stats) == len(parsed.seats)


# ═══════════════════════════════════════════════════════════════════════════════
# TIER 2: Per-site detailed assertions on synthetic hand histories
# ═══════════════════════════════════════════════════════════════════════════════


# ─── PokerStars ──────────────────────────────────────────────────────────────

class TestPokerStarsZoom:
    def test_zoom_game_mode(self):
        text = (FIXTURES / "pokerstars" / "zoom.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.game_mode == "Fast Fold"
        assert parsed.hand_id == "RC345678901"

    def test_zoom_uncalled_bet(self):
        text = (FIXTURES / "pokerstars" / "zoom.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert "Player1" in parsed.uncalled_returns
        assert parsed.uncalled_returns["Player1"] == Decimal("7.50")


class TestPokerStarsGeneral:
    """PS hand: 6-max ante, no showdown."""

    def test_parse(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.hand_id == "920000000001"
        assert parsed.sb_amount == Decimal("0.05")
        assert parsed.bb_amount == Decimal("0.10")
        assert parsed.table_name == "Test 6, Ante"
        assert parsed.table_size == 6
        assert len(parsed.seats) == 6
        assert parsed.sb_player == "Player5"
        assert parsed.bb_player == "Player6"

    def test_antes(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        antes = [a for a in parsed.actions_by_street["preflop"] if a["action"] == "ante"]
        assert len(antes) == 6
        assert all(a["amount"] == Decimal("0.02") for a in antes)

    def test_board_cards(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.board_cards["flop"] == ["Ts", "9d", "4s"]
        assert parsed.board_cards["turn"] == []

    def test_collected_and_rake(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.collected["Player2"] == Decimal("1.02")
        assert parsed.total_rake == Decimal("0.05")

    def test_no_showdown(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.in_showdown is False

    def test_stat_flags(self):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        stats = compute_stat_flags(parsed)
        assert stats["Player2"]["vpip"] is True
        assert stats["Player2"]["pfr"] is True
        assert stats["Player5"]["vpip"] is False

    def test_db_insert(self, db):
        text = (FIXTURES / "pokerstars" / "general_hand.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        hand_id = insert_parsed_hand(db, parsed)
        assert hand_id == "920000000001"
        count = db.execute("SELECT COUNT(*) FROM hand_players WHERE hand_id = ?", [hand_id]).fetchone()[0]
        assert count == 6


class TestPokerStarsAllin:
    """PS hand: all-in showdown with antes."""

    def test_parse(self):
        text = (FIXTURES / "pokerstars" / "allin_showdown.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.hand_id == "920000000002"
        assert len(parsed.seats) == 5
        assert parsed.in_showdown is True
        assert "Player1" in parsed.went_to_showdown_players

    def test_shown_cards(self):
        text = (FIXTURES / "pokerstars" / "allin_showdown.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.hero_cards["Player1"] == ("7d", "7h")
        assert parsed.hero_cards["Player5"] == ("Jc", "Qc")

    def test_collected_and_rake(self):
        text = (FIXTURES / "pokerstars" / "allin_showdown.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.collected["Player1"] == Decimal("9.65")
        assert parsed.total_rake == Decimal("0.90")


class TestPokerStarsMultiHand:
    """PS: 10-hand file."""

    def test_split_count(self):
        content = (FIXTURES / "pokerstars" / "10_multiple_hands.txt").read_text()
        assert len(pokerstars.split_hands(content)) == 10

    def test_action_and_summary_restore_the_seat_name(self):
        text = (FIXTURES / "pokerstars" / "10_multiple_hands.txt").read_text()
        parsed = pokerstars.parse_hand_history(pokerstars.split_hands(text)[0])
        assert parsed.seats[0]["username"] == "SeatOne"
        assert any(a["username"] == "SeatOne" and a["action"] == "fold"
                   for a in parsed.actions_by_street["preflop"])

    def test_all_hands_parse_and_balance(self):
        content = (FIXTURES / "pokerstars" / "10_multiple_hands.txt").read_text()
        for h in pokerstars.split_hands(content):
            parsed = pokerstars.parse_hand_history(h)
            _assert_financials_balance(parsed)

    def test_all_hands_db_insert(self, db):
        content = (FIXTURES / "pokerstars" / "10_multiple_hands.txt").read_text()
        for h in pokerstars.split_hands(content):
            parsed = pokerstars.parse_hand_history(h)
            insert_parsed_hand(db, parsed)
        count = db.execute("SELECT COUNT(*) FROM hands WHERE site_id = 2").fetchone()[0]
        assert count == 10


class TestPokerStarsSidepotEur:
    """PS: EUR currency with side pots."""

    def test_parse(self):
        text = (FIXTURES / "pokerstars" / "side_pot.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.hand_id == "920000000003"
        assert parsed.sb_amount == Decimal("0.05")
        assert parsed.bb_amount == Decimal("0.10")
        assert parsed.table_size == 9
        assert len(parsed.seats) == 8

    def test_side_pots(self):
        text = (FIXTURES / "pokerstars" / "side_pot.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.collected["Player3"] == Decimal("6.11")
        assert parsed.collected["Player1"] == Decimal("12.89")
        assert parsed.total_rake == Decimal("0.90")

    def test_showdown_players(self):
        text = (FIXTURES / "pokerstars" / "side_pot.txt").read_text()
        parsed = pokerstars.parse_hand_history(text)
        assert parsed.in_showdown is True
        for p in ["Player1", "Player5", "Player4", "Player3"]:
            assert p in parsed.went_to_showdown_players


# ─── 888poker ────────────────────────────────────────────────────────────────

class TestPoker888General:
    """888 hand: heads-up, no showdown."""

    def test_parse(self):
        text = (FIXTURES / "poker888" / "heads_up.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        assert parsed.hand_id == "930000000001"
        assert parsed.site_id == 3
        assert parsed.sb_amount == Decimal("0.05")
        assert parsed.bb_amount == Decimal("0.10")
        assert len(parsed.seats) == 2

    def test_collected_and_rake(self):
        text = (FIXTURES / "poker888" / "heads_up.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        assert parsed.collected["Player1"] == Decimal("0.48")
        assert parsed.total_rake == Decimal("0.02")

    def test_no_showdown(self):
        text = (FIXTURES / "poker888" / "heads_up.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        assert parsed.in_showdown is False


class TestPoker888Allin:
    """888 hand: river all-in showdown."""

    def test_parse(self):
        text = (FIXTURES / "poker888" / "allin_showdown.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        assert parsed.hand_id == "930000000002"
        assert parsed.in_showdown is True
        assert len(parsed.seats) == 5

    def test_collected(self):
        text = (FIXTURES / "poker888" / "allin_showdown.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        assert parsed.collected["Player3"] == Decimal("197.50")

    def test_river_actions(self):
        text = (FIXTURES / "poker888" / "allin_showdown.txt").read_text()
        parsed = poker888.parse_hand_history(text)
        river = parsed.actions_by_street["river"]
        assert [a["action"] for a in river] == ["bet", "raise", "call"]


# ─── WPN ─────────────────────────────────────────────────────────────────────

class TestWpnGeneral:
    """WPN hand: 6-max with showdown."""

    def test_parse(self):
        text = (FIXTURES / "wpn" / "general_hand.txt").read_text()
        parsed = wpn.parse_hand_history(text)
        assert parsed.hand_id == "940000000002"
        assert parsed.hero_cards["Seat (Four)"] == ("9h", "Qh")
        assert parsed.site_id == 4
        assert parsed.sb_amount == Decimal("0.10")
        assert parsed.bb_amount == Decimal("0.25")

    def test_collected(self):
        text = (FIXTURES / "wpn" / "general_hand.txt").read_text()
        parsed = wpn.parse_hand_history(text)
        assert parsed.collected["Player1"] == Decimal("3.66")


class TestWpnStraddle:
    """WPN hand: straddle action."""

    def test_straddle_action(self):
        text = (FIXTURES / "wpn" / "straddle.txt").read_text()
        parsed = wpn.parse_hand_history(text)
        assert parsed.hand_id == "940000000003"
        preflop = parsed.actions_by_street["preflop"]
        straddles = [a for a in preflop if a["action"] == "straddle"]
        assert len(straddles) == 1
        assert straddles[0]["amount"] == Decimal("0.50")

    def test_straddle_financials(self):
        text = (FIXTURES / "wpn" / "straddle.txt").read_text()
        parsed = wpn.parse_hand_history(text)
        _assert_financials_balance(parsed)


class TestWpnAllin:
    """WPN hand: heads-up all-in."""

    def test_parse(self):
        text = (FIXTURES / "wpn" / "allin_showdown.txt").read_text()
        parsed = wpn.parse_hand_history(text)
        assert parsed.hand_id == "940000000004"
        assert parsed.in_showdown is True


# ─── Winamax ─────────────────────────────────────────────────────────────────

class TestWinamaxGeneral:
    """Winamax hand: heads-up, EUR currency."""

    def test_parse(self):
        text = (FIXTURES / "winamax" / "3bet_hand.txt").read_text()
        parsed = winamax.parse_hand_history(text)
        assert parsed.hand_id == "9500000-2-1649167200"
        assert parsed.site_id == 5
        assert parsed.sb_amount == Decimal("0.50")
        assert parsed.bb_amount == Decimal("1")
        assert len(parsed.seats) == 2

    def test_3bet(self):
        text = (FIXTURES / "winamax" / "3bet_hand.txt").read_text()
        parsed = winamax.parse_hand_history(text)
        preflop = parsed.actions_by_street["preflop"]
        raises = [a for a in preflop if a["action"] == "raise"]
        assert len(raises) >= 2  # raise + re-raise

    def test_collected(self):
        text = (FIXTURES / "winamax" / "3bet_hand.txt").read_text()
        parsed = winamax.parse_hand_history(text)
        assert parsed.collected["Player2"] == Decimal("17.10")


class TestWinamaxAllin:
    """Winamax hand: 5-max all-in showdown."""

    def test_parse(self):
        text = (FIXTURES / "winamax" / "allin_showdown.txt").read_text()
        parsed = winamax.parse_hand_history(text)
        assert parsed.hand_id == "9500000-3-1649167200"
        assert parsed.in_showdown is True

    def test_collected(self):
        text = (FIXTURES / "winamax" / "allin_showdown.txt").read_text()
        parsed = winamax.parse_hand_history(text)
        assert parsed.collected["Player3"] == Decimal("28.60")


# ─── PartyPoker ──────────────────────────────────────────────────────────────

def test_partypoker_splits_windows_hand_histories():
    text = (FIXTURES / "partypoker" / "9max.txt").read_text(encoding="utf-8", errors="replace")
    hands = partypoker.split_hands(text)
    windows = partypoker.split_hands(text.replace("\n", "\r\n"))
    assert len(hands) == len({partypoker.extract_hand_id(h) for h in hands}) == 224
    assert [hand.replace("\r\n", "\n") for hand in windows] == hands


class TestPartyPokerGeneral:
    """PP hand: 9-max limped pot, no showdown."""

    def test_parse(self):
        text = (FIXTURES / "partypoker" / "general_hand.txt").read_text()
        parsed = partypoker.parse_hand_history(text)
        assert parsed.hand_id == "970000000001"
        assert parsed.site_id == 7
        assert parsed.sb_amount == Decimal("0.05")
        assert parsed.bb_amount == Decimal("0.10")
        assert parsed.in_showdown is False

    def test_collected(self):
        text = (FIXTURES / "partypoker" / "general_hand.txt").read_text()
        parsed = partypoker.parse_hand_history(text)
        # The $1.26 receipt includes the $0.45 uncalled river bet.
        assert parsed.collected["Player3"] == Decimal("0.81")
        assert parsed.uncalled_returns["Player3"] == Decimal("0.45")

    def test_date_parsing(self):
        text = (FIXTURES / "partypoker" / "general_hand.txt").read_text()
        parsed = partypoker.parse_hand_history(text)
        assert parsed.played_at.year == 2022
        assert parsed.played_at.month == 4
        assert parsed.played_at.day == 5


class TestPartyPokerAllin:
    """PP hand: all-in with an unmatched side pot, BOM in file."""

    def test_parse(self):
        text = (FIXTURES / "partypoker" / "allin_showdown.txt").read_text()
        parsed = partypoker.parse_hand_history(text)
        assert parsed.hand_id == "970000000002"
        assert parsed.in_showdown is True

    def test_side_pot(self):
        text = (FIXTURES / "partypoker" / "allin_showdown.txt").read_text()
        parsed = partypoker.parse_hand_history(text)
        assert parsed.collected["Seat One"] == Decimal("22.50")
        assert parsed.collected_pots["Seat One"] == {1: Decimal("20.50"), 2: Decimal("2")}

    def test_detection_not_888(self):
        """PartyPoker detection must not trigger on 888poker hands."""
        sample_888 = "***** 888poker Hand History for Game 123 *****"
        assert partypoker.detect(sample_888) is False


# ═══════════════════════════════════════════════════════════════════════════════
# Helpers
# ═══════════════════════════════════════════════════════════════════════════════

def _assert_financials_balance(parsed):
    """Assert that invested - uncalled == collected + rake + jackpot."""
    player_invested, _ = _compute_financials(parsed)
    total_invested = sum(player_invested.values())
    total_uncalled = sum(parsed.uncalled_returns.values())
    total_collected = sum(parsed.collected.values())
    balance = total_invested - total_uncalled - total_collected - parsed.total_rake - parsed.total_jackpot
    assert float(balance) == pytest.approx(0.0, abs=0.01), (
        f"Hand {parsed.hand_id} balance off: {float(balance)}"
    )
