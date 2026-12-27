"""Synthetic settlement examples for the Hand2Note-compatible money rules.

The GG vectors cover side pots, chops, cash-outs and conflicting summaries.
Three-way preflop EV uses a tolerance of 1% of the sampled pot. The separate
benchmark checks totals over all generated hands.
"""

import re
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

import pytest

from app.api.import_hands import insert_parsed_hand
from app.equity import _preflop_table, equities
from app.money import compute_hand_money, rake_columns, round_rake_share, stored_rake
from app.parsers import ggpoker, pokerstars

FIXTURES = Path(__file__).parent / "fixtures"
D = Decimal


@lru_cache(maxsize=1)
def _gg_hands() -> dict[str, str]:
    text = (FIXTURES / "money" / "gg_vectors.txt").read_text()
    return {re.match(r"Poker Hand #(\w+)", h.strip()).group(1): h.strip()
            for h in ggpoker.split_hands(text) if h.strip()}


@lru_cache(maxsize=None)
def _money(hand_id: str):
    if hand_id in ("RC345678901", "920000000009"):
        for f in sorted((FIXTURES / "pokerstars").glob("*.txt")):
            for h in pokerstars.split_hands(f.read_text(encoding="utf-8-sig")):
                if f"#{hand_id}:" in h:
                    return compute_hand_money(pokerstars.parse_hand_history(h.strip()))
        raise KeyError(hand_id)
    return compute_hand_money(ggpoker.parse_hand_history(_gg_hands()[hand_id]))


# hand, player, won, rake (in memory), won EV (None = no EV: equals won), EV tolerance
VECTORS = [
    # Cash Drop walk
    ("RC9200000010", "Big", "1.00", "0.05", None, 0),
    ("RC9200000010", "Small", "-0.05", "0", None, 0),
    # Odd cent in a chop
    ("HD9200000011", "Big", "0.02", "0.01", None, 0),
    ("HD9200000011", "Button", "0.01", "0.01", None, 0),
    # Run it three times. Red wins two boards and pays two thirds of the rake.
    ("RC9200000012", "Red", "1.60", "0.40", 4.504560, 1e-5),
    ("RC9200000012", "Blue", "-2.20", "0.20", -5.104560, 1e-5),
    # GG straddle without "posts", run it twice, flop all-in
    ("HD9200000013", "Live", "-5.00", "0", -2.797071, 1e-5),
    ("HD9200000013", "Button", "4.65", "0.50", 2.447071, 1e-5),
    # Second big blind with and without a dead small blind
    ("HD9200000014", "Late", "-0.35", "0", None, 0),
    ("HD9200000014", "Button", "0.45", "0.05", None, 0),
    ("HD9200000015", "Late", "-0.30", "0", None, 0),
    ("HD9200000015", "Button", "0.41", "0.04", None, 0),
    # Risk reduces the $9.50 award by $0.70. Rake = $0.50 × 8.80 / 9.50.
    ("RC9200000005", "Cover", "3.80", "0.46", 2.681134, 1e-5),
    ("RC9200000005", "Caller", "-5.00", "0", -3.181134, 1e-5),
    # Cash-out received. Both players pay rake.
    ("HD9200000006", "Cover", "0.40", "0.13", 0.398990, 1e-5),
    ("HD9200000006", "Draw", "1.80", "0.20", -0.598990, 1e-5),
    # Cash Drop and cash-out. The $1 receipt in the body overrides $3 in the summary.
    ("RC9200000007", "Cover", "-1.00", "0.05", 1.598485, 1e-5),
    ("RC9200000007", "Draw", "3.70", "0.30", 0.101515, 1e-5),
    # Three-way preflop all-in. Exhaustive main pot equities are 40.21%, 41.05%, 18.74%.
    ("RC9200000016", "Short", "3.70", "0.30", 0.292, 0.057),
    ("RC9200000016", "Middle", "-0.20", "0.20", 1.423, 0.057),
    ("RC9200000016", "Deep", "-4.00", "0", -2.215, 0.057),
    # Caller folded on the turn and cannot win either pot.
    ("RC9200000017", "Short", "-1.00", "0", -0.776925, 1e-5),
    ("RC9200000017", "Leader", "3.63", "0.37", 3.406925, 1e-5),
    ("RC9200000017", "Caller", "-3.00", "0", None, 0),
    # Same cards as the preflop vector, now all-in on the turn.
    # Main pot outs are 6/42, 32/42, 4/42. Side pot outs are 40/44, 4/44.
    ("RC9200000018", "Short", "3.70", "0.30", -1.185714, 1e-5),
    ("RC9200000018", "Middle", "-0.20", "0.20", 3.797403, 1e-5),
    ("RC9200000018", "Deep", "-4.00", "0", -3.111688, 1e-5),
    # Actions override an incorrect return. Body awards override the summary.
    ("RC9200000019", "Hero", "0.45", "0.05", None, 0),
    ("RC9200000020", "Hero", "0.45", "0.05", None, 0),
    # Synthetic: side pot, third player folds the river
    ("RC9000000001", "Short", "3.95", "0.20", 0.749763, 1e-5),
    ("RC9000000001", "Big1", "1.90", "0.10", 5.100237, 1e-5),
    ("RC9000000001", "Big2", "-6.00", "0", None, 0),
    # Synthetic: side pot to a river showdown. Big2 loses pot 2 and gets a result
    # for it too (equity 0: minus his part of pot 2); Hand2Note 4.1.261's EV gives
    # every contender of every pot of a multi-pot hand a result (4.1.226 skipped it)
    ("RC9000000002", "Short", "3.95", "0.20", 0.38, 0.06),
    ("RC9000000002", "Big1", "4.90", "0.10", 7.39, 0.06),
    ("RC9000000002", "Big2", "-9.00", "0", -7.87, 0.06),
    # Synthetic: 3-way, two all-ins at different streets
    ("RC9000000003", "Short", "3.95", "0.20", 0.38, 0.06),
    ("RC9000000003", "Big1", "5.85", "0.15", 4.68, 0.06),
    ("RC9000000003", "Big2", "-10.00", "0", -5.26, 0.06),
    # Synthetic: flop all-in with a Cash Drop in the pot
    ("RC9000000004", "Hero", "8.65", "0.45", -7.730909, 1e-5),
    ("RC9000000004", "Vil", "-8.00", "0", 8.380909, 1e-5),
    # Synthetic: the all-in loser never shows: no EV for anyone
    ("RC9000000005", "Hero", "7.65", "0.45", None, 0),
    ("RC9000000005", "Vil", "-8.00", "0", None, 0),
    # Synthetic: 3-way chop, each rake share rounded up to a cent
    ("RC9000000006", "Hero", "-0.01", "0.02", None, 0),
    ("RC9000000006", "Vil", "-0.02", "0.02", None, 0),
    ("RC9000000006", "BBp", "-0.02", "0.02", None, 0),
    # Synthetic: collected a cent above the total pot, taken from seat 1
    ("RC9100000001", "Hero", "-0.02", "0.02", None, 0),
    ("RC9100000001", "Vil", "-0.02", "0.02", None, 0),
    # Synthetic: collected includes the uncalled bet
    ("RC9100000002", "Hero", "0.15", "0", None, 0),
    ("RC9100000003", "Hero", "0.15", "0", None, 0),
    # Synthetic: second big blind with an unprinted dead small blind
    ("RC9100000004", "Late", "0.15", "0", None, 0),
    ("RC9100000005", "Late", "0.15", "0", None, 0),
    # Synthetic: second small blind is dead money
    ("RC9100000006", "Late", "-0.15", "0", None, 0),
    ("RC9100000006", "BBp", "0.19", "0.01", None, 0),
    # Only a printed risk payment counts as a cash-out at zero.
    ("RC9200000001", "Cover", "4.50", "0.50", 2.681134, 1e-5),
    ("RC9200000002", "Cover", "4.50", "0.50", 2.681134, 1e-5),
    ("HD9200000003", "Cover", "-2.00", "0", 0.398990, 1e-5),
    ("HD9200000003", "Draw", "1.80", "0.20", -0.598990, 1e-5),
    # Unknown winner cards leave the cash-out player with EV zero.
    ("HD9200000004", "Cover", "0.40", "0.13", 0.0, 1e-9),
    ("HD9200000004", "Draw", "1.80", "0.20", None, 0),
    # Synthetic: multi-pot cash-out, the cash-out player wins both pots
    ("RC9300000001", "Mid", "5.25", "0.24", 3.44, 0.03),
    ("RC9300000001", "Big", "-5.00", "0", -3.14, 0.03),
    ("RC9300000001", "Short", "-1.00", "0", -0.55, 0.03),
    # Synthetic: multi-pot cash-out, the cash-out player loses
    ("RC9300000002", "Big", "5.75", "0.25", -3.13, 0.03),
    ("RC9300000002", "Mid", "1.50", "0.15", 3.43, 0.03),
    ("RC9300000002", "Short", "-1.00", "0", -0.55, 0.03),
    # Synthetic: cash-out, the side pot without the cash-out player goes to a river
    # showdown on the whole board (Hand2Note 4.1.261's EV uses the whole board, uncut);
    # pot 1 is a 3-way preflop all-in (Hand2Note's number varies between runs)
    ("RC9300000003", "Big", "3.80", "0.20", 2.06, 0.03),
    ("RC9300000003", "Short", "1.40", "0.07", -0.48, 0.03),
    ("RC9300000003", "Mid", "-3.00", "0", -1.77, 0.03),
    # H2N-COMPATIBLE-STATS.md §§7.1, 7.4–7.6. These four examples were
    # calculated by hand and not checked against Hand2Note's output.
    # Hedge gets $7.75 + $1.50. Rake = $0.70 × 9.25 / 15.50.
    # A heart wins outright. The other C(36, 2) = 630 of 990 runouts tie.
    ("RC9400000101", "Hedge", "1.25", "0.42", 2.568182, 1e-5),
    ("RC9400000101", "Hero", "-0.25", "0.35", -3.068182, 1e-5),
    # The last straddle replaces both earlier posts. Live invests
    # $0.80 + $1.60 + $1.50 + $2.60 = $6.50.
    ("HD9400000102", "Live", "5.90", "0.70", None, 0),
    ("HD9400000102", "Button", "-6.50", "0", None, 0),
    ("HD9400000102", "Small", "-0.10", "0", None, 0),
    # The $0.45 risk charge takes priority over the receipt. A negative
    # balance pays no rake. AA vs AQ in four suits has 92.1453% of $10.
    ("RC9400000103", "Cover", "-5.65", "0", 4.01453, 1e-5),
    ("RC9400000103", "Caller", "4.80", "0.50", -4.41453, 1e-5),
    # Short wins the $17.28 main pot on seven rivers (9c, three aces,
    # three sixes) out of 42. Set always gets the $11.52 river side pot.
    # Draw loses $6 in each pot after the $2 return.
    ("HD9400000104", "Draw", "-12.00", "0", -12.0, 1e-6),
    ("HD9400000104", "Set", "16.80", "1.20", 13.92, 1e-5),
    ("HD9400000104", "Short", "-6.00", "0", -3.12, 1e-5),
    # PokerStars: rake is what the site kept, not the summary's Rake field
    ("RC345678901", "Player1", "7.25", "0", None, 0),
    ("920000000009", "Player2", "0.90", "0.30", None, 0),
]


@pytest.mark.parametrize(
    "hand_id, player, won, rake, won_ev, tol", VECTORS,
    ids=[f"{v[0]}-{v[1]}" for v in VECTORS],
)
def test_h2n_money_vectors(hand_id, player, won, rake, won_ev, tol):
    pm = _money(hand_id).players[player]
    assert pm.won == D(won)
    assert pm.rake == D(rake)
    expected_ev = float(D(won)) if won_ev is None else won_ev
    assert pm.won_ev == pytest.approx(expected_ev, abs=tol or 1e-9)


def test_raise_that_is_a_call_is_not_penalised():
    """Hand2Note shows -0.95 on RC9100000007, as if the uncalled part of a final 'raise'
    that GG already returned were subtracted a second time. We don't follow that."""
    m = _money("RC9100000007")
    assert m.players["Big"].won == D("1.05")
    assert m.players["Big"].rake == D("0.05")
    assert m.players["Short"].won == D("-1")


def test_cashout_markers_at_zero():
    assert _money("RC9200000001").is_cashout  # Pays Cashout Risk ($0)
    assert not _money("RC9200000002").is_cashout  # Chooses to EV Cashout alone
    assert not _money("HD9200000003").is_cashout  # Receives Cashout ($0)


def test_pots_and_total_rake():
    m = _money("RC9200000016")
    assert [p.size for p in m.pots] == [D("6"), D("4")]
    assert [p.after for p in m.pots] == [D("5.70"), D("3.80")]
    assert m.total_rake == D("0.50")
    # A single $6.63 award split in proportion to $3 and $4, rounded to cents.
    m = _money("RC9200000017")
    assert [p.after for p in m.pots] == [D("2.84"), D("3.79")]


@pytest.mark.parametrize("value, stored", [
    ("0.1127", 0.11), ("0.2561", 0.26), ("0.2383", 0.24), ("0.1511", 0.15),
    ("0.0216", 0.02), ("0.045", 0.04), ("0.055", 0.06), ("0", 0.0),
    ("0.33", 0.33), ("16.00", 16.0), ("16.01", 16.01), ("35.13", 35.13),
])
def test_stored_rake_is_half_even_cents(value, stored):
    """The stored rake is the exact value rounded half to even to cents, at any size."""
    assert stored_rake(D(value)) == stored


@pytest.mark.parametrize("pot_rake, c, after, expected", [
    ("0.05", "0.64", "1.90", "0.02"),   # 0.016842 -> 0.02
    ("0.05", "0.63", "1.90", "0.02"),   # 0.016578 -> 0.02
    ("0.49", "23.87", "35.73", "0.33"),
    ("0.49", "11.86", "35.73", "0.16"),
    ("0.02", "0.31", "0.61", "0.01"),
    ("0.05", "1", "2", "0.02"),         # 0.025 -> 0.02 (half to even)
])
def test_round_rake(pot_rake, c, after, expected):
    assert round_rake_share(D(pot_rake) * D(c) / D(after)) == D(expected)


def test_rake_columns_split_out_the_jackpot():
    """H2N's rake (everything kept) = OHM's rake + jackpot columns."""
    hand = _gg_hands()["RC9000000004"]  # Rake $0.4 | Jackpot $0.05, all kept
    parsed = ggpoker.parse_hand_history(hand)
    m = compute_hand_money(parsed)
    assert rake_columns(parsed, m.players["Hero"]) == (0.40, 0.05)
    assert rake_columns(parsed, m.players["Vil"]) == (0.0, 0.0)


def test_preflop_table_is_present():
    assert _preflop_table() is not None


@pytest.mark.parametrize("hands, board, expected", [
    ([("Ad", "As"), ("Ac", "Qh")], [], [0.921453, 0.078547]),
    ([("Ac", "Qh"), ("Ad", "As")], [], [0.078547, 0.921453]),
    ([("Ah", "Kh"), ("Qs", "Qd")], [], [0.462145, 0.537855]),
    ([("Ah", "Kd"), ("8d", "8c")], ["Ks", "8h", "3c"], [0.016162, 0.983838]),
    ([("Qs", "Qd"), ("Jc", "Tc")], ["2c", "7d", "9s"], [0.771717, 0.228283]),
    ([("As", "Ks"), ("Ah", "Kh")], [], [0.5, 0.5]),
])
def test_equities(hands, board, expected):
    assert equities(hands, board) == pytest.approx(expected, abs=1e-6)


def test_multiway_preflop_equity_is_reproducible():
    hands = [("Ah", "Kh"), ("Qs", "Qd"), ("Jc", "Tc")]
    a = equities(hands, [], samples=20_000)
    assert a == equities(hands, [], samples=20_000)
    assert sum(a) == pytest.approx(1.0)


def test_cashout_columns_in_db(db):
    insert_parsed_hand(db, ggpoker.parse_hand_history(_gg_hands()["RC9200000005"]))
    rows = dict((r[0], r[1:]) for r in db.execute("""
        SELECT p.username, hp.won, hp.won_bb, hp.rake, hp.jackpot, hp.all_in_ev_bb
        FROM hand_players hp JOIN players p ON p.id = hp.player_id
    """).fetchall())
    won, won_bb, rake, jackpot, ev_bb = (float(x) for x in rows["Cover"])
    assert won == pytest.approx(3.80)
    assert won_bb == pytest.approx(38)
    assert rake == pytest.approx(0.46)
    assert jackpot == 0
    assert ev_bb == pytest.approx(26.81134, abs=1e-3)


@pytest.mark.slow
def test_sample_totals_and_invariant():
    """Every generated hand balances after the Cash Drop and printed fees."""
    total_won = total_rake = total_fees = hero_bb = D(0)
    hands = ggpoker.split_hands((FIXTURES / "bench_sample_20k.txt").read_text())
    assert len(hands) == 20_000
    for text in hands:
        parsed = ggpoker.parse_hand_history(text.strip())
        m = compute_hand_money(parsed, with_ev=False)
        won = sum(pm.won for pm in m.players.values())
        assert m.total_rake == parsed.fees, parsed.hand_id
        assert won == parsed.cash_drop_received - parsed.fees, parsed.hand_id
        total_won += won
        total_fees += parsed.fees
        total_rake += sum(pm.rake for pm in m.players.values())
        hero_bb += m.players["Hero"].won / parsed.bb_amount
    # From the printed awards, returns and bets. Rounding individual shares
    # of split pots leaves the attributed rake ten cents below total fees.
    assert total_won == D("-954.83")
    assert total_fees == D("1324.83")
    assert total_rake == D("1324.73")
    assert hero_bb == D("-2572.1")


def test_other_sites_agree_with_the_site_totals():
    """On every consistent non-GG fixture hand, the table loses what the site
    says it kept: sum(won) == cash drop - fees. Except where the parser's own
    rake is wrong: 888 930000000002 returns $6 of an all-in raise that the
    parser counts as rake ($10); the site kept $4.00."""
    from app.parsers import partypoker, poker888, winamax, wpn
    from tests.test_money_invariant_sites import INCONSISTENT_FIXTURES

    sites = {"pokerstars": pokerstars, "winamax": winamax, "wpn": wpn,
             "partypoker": partypoker, "poker888": poker888}
    bad, checked = [], 0
    for site, module in sites.items():
        for f in sorted((FIXTURES / site).glob("*.txt")):
            text = f.read_text(encoding="utf-8-sig", errors="replace")
            for h in module.split_hands(text):
                if not h.strip():
                    continue
                parsed = module.parse_hand_history(h.strip())
                if (site, parsed.hand_id) in INCONSISTENT_FIXTURES:
                    continue
                m = compute_hand_money(parsed, with_ev=False)
                won = sum((pm.won for pm in m.players.values()), D(0))
                fees = D("4.00") if parsed.hand_id == "930000000002" else parsed.fees
                if abs(won - (parsed.cash_drop_received - fees)) > D("0.011"):
                    bad.append((site, parsed.hand_id, won, parsed.fees))
                checked += 1
    assert checked > 50
    assert bad == []


def test_partypoker_all_in_excess_not_counted_twice():
    """The $2 side pot returns Seat One's unmatched bet and exceeds the $1 rake."""
    text = (FIXTURES / "partypoker" / "allin_showdown.txt").read_text(encoding="utf-8-sig")
    from app.parsers import partypoker
    m = compute_hand_money(partypoker.parse_hand_history(partypoker.split_hands(text)[0].strip()))
    pm = m.players["Seat One"]
    assert pm.returned == D("2")
    assert pm.won == D("10.50")
    assert m.total_rake == D("1.00")


def test_cent_above_total_pot_comes_off_the_first_pot():
    """Collected amounts a cent above the total pot: the cent comes off the first collector's
    first (lowest-numbered: the main pot) per-pot amount (H2N-COMPATIBLE-STATS.md 7.3)."""
    text = """PokerStars Hand #200000000777:  Hold'em No Limit ($0.05/$0.10 USD) - 2020/01/01 12:00:00 ET
Table 'Test' 6-max Seat #1 is the button
Seat 1: Short ($1 in chips)
Seat 2: Big1 ($10 in chips)
Seat 3: Big2 ($10 in chips)
Big1: posts small blind $0.05
Big2: posts big blind $0.10
*** HOLE CARDS ***
Short: raises $0.90 to $1 and is all-in
Big1: raises $1.90 to $2
Big2: calls $1.90
*** FLOP *** [2c 7d 9h]
Big1: checks
Big2: checks
*** TURN *** [2c 7d 9h] [Ts]
Big1: checks
Big2: checks
*** RIVER *** [2c 7d 9h Ts] [Kd]
Big1: checks
Big2: checks
*** SHOW DOWN ***
Big1: shows [Ah Ad] (a pair of Aces)
Big2: shows [3c 4c] (high card King)
Short: shows [5s 6s] (high card King)
Big1 collected $2 from side pot
Big1 collected $3.01 from main pot
*** SUMMARY ***
Total pot $5 Main pot $3. Side pot $2. | Rake $0
Board [2c 7d 9h Ts Kd]
Seat 1: Short (button) showed [5s 6s] and lost with high card King
Seat 2: Big1 (small blind) showed [Ah Ad] and won ($5.01) with a pair of Aces
Seat 3: Big2 (big blind) showed [3c 4c] and lost with high card King
"""
    parsed = pokerstars.parse_hand_history(text)
    assert parsed.collected_pots["Big1"] == {1: Decimal("3.01"), 2: Decimal("2")}
    m = compute_hand_money(parsed, with_ev=False)
    assert m.players["Big1"].collected == Decimal("5")
    assert m.players["Big1"].won == Decimal("3")
    assert [(p.num, p.collected) for p in m.pots] == [
        (1, {"Big1": Decimal("3")}), (2, {"Big1": Decimal("2")})]
