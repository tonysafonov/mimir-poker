"""All-in EV, §7.6. Forced ante figures below are mathematical checks,
not checked against Hand2Note's output.
"""

from itertools import combinations

import pytest

from app import equity
from app.money import compute_hand_money
from app.moneycore.hand_rank import best_score
from app.parsers.ggpoker import parse_hand_history
from tests.forced_ante import ANTE_ONLY

HANDS = [("Ah", "Ad"), ("Kh", "Kd"), ("Qh", "Qd")]


@pytest.fixture
def six_runouts(monkeypatch):
    # Exactly six boards after removing the exposed hole cards. The straight
    # on 23456 ties every hand. On the other five boards QQ makes a set,
    # losing only to AA's wheel on 2345Q.
    deck = "2c 3d 4h 5s 6c Qs Ah Ad Kh Kd Qh Qd".split()
    monkeypatch.setattr(equity, "_FULL_DECK", [equity.eval7.Card(c) for c in deck])
    equity.clear_memo()
    yield
    equity.clear_memo()


def test_forced_antes_share_the_deck_and_split_ties_per_pot(six_runouts):
    money = compute_hand_money(parse_hand_history(ANTE_ONLY))
    # Main 30, split three ways once. Side 20, split two ways once.
    # Both aces are unavailable in the side pot too. The returned 20 is risk-free.
    assert {u: pm.won_ev for u, pm in money.players.items()} == pytest.approx({
        "Hero": (30 + 10) / 6 - 10,
        "Middle": (10 + 10) / 6 - 20,
        "Deep": (4 * 30 + 10 + 5 * 20 + 10) / 6 - 20,
    })
    assert [money.players[u].ev_results for u in ("Hero", "Middle", "Deep")] == [1, 2, 2]
    assert sum(p.won_ev for p in money.players.values()) == pytest.approx(0)


@pytest.mark.parametrize("cards", [None, ("Ah", "Kd"), ("Kh",), ("??", "Kd")])
def test_bad_or_missing_cards_leave_every_pot_unadjusted(cards):
    parsed = parse_hand_history(ANTE_ONLY)
    if cards is None:
        del parsed.hero_cards["Hero"]  # only in the main pot
    else:
        parsed.hero_cards["Middle"] = cards
    money = compute_hand_money(parsed)
    assert all(p.ev_results == 0 and p.won_ev == float(p.won) for p in money.players.values())


def test_heads_up_table_miss_stays_exact(six_runouts, monkeypatch):
    monkeypatch.setattr(equity, "_preflop_table", lambda: None)
    monkeypatch.setattr(equity, "_FULL_DECK", equity._FULL_DECK[:6])
    assert equity.equities(HANDS[1:], [], samples=1) == pytest.approx([1 / 12, 11 / 12])


@pytest.mark.parametrize("street", [3, 4, 5])
def test_multiway_runouts_against_five_card_scorer(street):
    board = ("2c", "3d", "4h", "5s", "6c")[:street]
    deck = {r + s for r in "23456789TJQKA" for s in "shdc"}
    remaining = deck.difference(board, *HANDS)
    expected = [0.0] * len(HANDS)
    for runout in combinations(remaining, 5 - street):
        scores = [best_score(pair + board + runout) for pair in HANDS]
        best = max(scores)
        for i, score in enumerate(scores):
            if score == best:
                expected[i] += 1 / scores.count(best)
    assert equity.equities(HANDS, list(board)) == pytest.approx([n / sum(expected) for n in expected])
