"""The public hands can be reproduced offline from the simulator alone."""

from collections import Counter
from zipfile import ZipFile

import eval7
import pytest

from app.parsers import ggpoker
from tools import generate_sample as sample


@pytest.mark.slow
def test_benchmark_and_bundled_sample_are_generated():
    hands = sample.generate(20_000)
    assert sample.BENCH.read_text(encoding="ascii") == sample.encode(hands).decode("ascii")
    assert len({ggpoker.extract_hand_id(h) for h in hands}) == 20_000
    with ZipFile(sample.SAMPLE) as archive:
        assert archive.namelist() == ["mimir-poker-sample.txt"]
        assert archive.read(archive.namelist()[0]) == sample.encode(hands[:2_000])


def test_deals_and_payouts():
    coverage = set()
    for text in sample.generate(500):
        hand = ggpoker.parse_hand_history(text)
        assert hand.seats[0]["username"] == "Hero"
        assert "Hero" in hand.hero_cards
        assert ggpoker.hand_complete(text)
        cards = [c for pair in hand.hero_cards.values() for c in pair]
        for board in [hand.board_cards, *hand.extra_boards]:
            cards.extend(c for street in board.values() for c in street)
        assert len(set(cards)) == len(cards), hand.hand_id

        # Reconstruct the ledger from the action text, with raises read as totals.
        stacks = {s["username"]: s["stack"] for s in hand.seats}
        spent = Counter()
        for street, actions in hand.actions_by_street.items():
            bets = Counter()
            for action in actions:
                p = action["username"]
                delta = action["amount"]
                if action["action"] == "raise":
                    delta -= bets[p]
                bets[p] += delta
                spent[p] += delta
                assert delta >= 0 and spent[p] <= stacks[p]
                assert action["is_all_in"] == (spent[p] == stacks[p])
                if action["is_all_in"]:
                    coverage.add(street)
        pot = sum(spent.values()) - sum(hand.uncalled_returns.values()) + hand.cash_drop_received
        assert sum(hand.collected.values()) + hand.fees == pot, hand.hand_id
        if hand.cash_drop_received:
            coverage.add("drop")
        if hand.extra_boards:
            coverage.add("twice")
        if len(stacks) == 2:
            coverage.add("heads-up")

        shown = hand.went_to_showdown_players
        if shown:
            winners = set()
            for extra in [{}] + hand.extra_boards:
                board = [c for street, cards in hand.board_cards.items() for c in extra.get(street) or cards]
                assert len(board) == 5
                scores = {p: eval7.evaluate([eval7.Card(c) for c in [*hand.hero_cards[p], *board]])
                          for p in shown}
                winners.update(p for p in shown if scores[p] == max(scores.values()))
            assert winners == set(hand.collected), hand.hand_id

    assert coverage == {"preflop", "flop", "turn", "river", "drop", "twice", "heads-up"}
