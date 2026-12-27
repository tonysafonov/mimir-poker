"""Individual tournament antes, side pots and returns (§7.1–7.4)."""

from dataclasses import replace
from decimal import Decimal
from itertools import combinations_with_replacement

import pytest

from app.money import compute_hand_money
from app.moneycore.ledger import build_ledger
from app.parsers import ggpoker
from tests.forced_ante import ANTE_ONLY


@pytest.mark.parametrize("receipt", [
    "Uncalled bet (20) returned to Deep",
    "Uncalled bet (99) returned to Deep",
    "",
    "Deep collected 20 from pot",
])
def test_ante_return_computed_from_posts_once(receipt):
    text = ANTE_ONLY.replace("Uncalled bet (20) returned to Deep", receipt)
    parsed = ggpoker.parse_hand_history(text)
    money = compute_hand_money(parsed, with_ev=False)
    assert build_ledger(parsed).forced_ante_allin()
    main, side = money.pots
    assert main.size == main.after == 30
    assert main.paid_in == {"Hero": 10, "Middle": 10, "Deep": 10}
    assert main.eligible == {"Hero", "Middle", "Deep"}
    assert main.collected == {"Hero": 30}
    assert side.size == side.after == 20
    assert side.paid_in == {"Middle": 10, "Deep": 10}
    assert side.eligible == {"Middle", "Deep"}
    assert side.collected == {"Middle": 20}
    assert {n: (p.invested, p.returned, p.collected, p.won) for n, p in money.players.items()} == {
        "Hero": (10, 0, 30, 20), "Middle": (20, 0, 20, 0), "Deep": (40, 20, 0, -20),
    }


def _hand(stacks, antes, actions=(), awards=None, returns=None):
    """Exercise the parsed-action route as well as the GG text route above."""
    base = ggpoker.parse_hand_history(ANTE_ONLY)
    seats = [{"seat": i, "username": n, "stack": Decimal(s)}
             for i, (n, s) in enumerate(stacks.items(), 1)]
    posts = [(n, "ante", a) for n, a in antes.items()]
    preflop = [{"username": n, "action": k, "amount": Decimal(a)} for n, k, a in [*posts, *actions]]
    return replace(base, raw_text="", seats=seats, actions_by_street={"preflop": preflop},
                   hero_cards={}, collected=awards or {}, uncalled_returns=returns or {})


def test_every_ante_chip_is_matched_or_returned():
    # Independently group the chips at each depth by who covered that depth.
    for count in range(2, 10):
        for sizes in combinations_with_replacement((1, 2, 3, 5), count):
            stacks = {str(i): amount for i, amount in enumerate(sizes)}
            pots = {}
            refunds = dict.fromkeys(stacks, 0)
            for depth in range(1, max(sizes) + 1):
                players = frozenset(n for n, amount in stacks.items() if amount >= depth)
                if len(players) == 1:
                    refunds[next(iter(players))] += 1
                else:
                    pots[players] = pots.get(players, 0) + len(players)

            winner = str(count - 1)
            parsed = _hand(stacks, stacks, awards={winner: Decimal(sum(pots.values()))})
            money = compute_hand_money(parsed, with_ev=False)
            assert [(p.eligible, p.size) for p in money.pots] == list(pots.items()), sizes
            assert {n: p.returned for n, p in money.players.items()} == refunds
            assert sum(p.won for p in money.players.values()) == 0
            for n, player in money.players.items():
                assert sum(p.paid_in.get(n, 0) for p in money.pots) + player.returned == stacks[n]


def test_equal_payout_and_refund_are_both_real():
    stacks = {"A": 10, "B": 30}
    parsed = _hand(stacks, stacks, awards={"B": Decimal(20)}, returns={"B": Decimal(20)})
    money = compute_hand_money(parsed, with_ev=False)
    winner = money.players["B"]
    assert (winner.collected, winner.returned, winner.won) == (20, 20, 10)
    assert money.players["A"].won == -10


def test_short_antes_before_blinds_and_folded_money():
    parsed = _hand(
        {"A": 3, "B": 8, "C": 15, "D": 100, "E": 50},
        {"A": 3, "B": 8, "C": 10, "D": 10, "E": 10},
        [("C", "sb", 5), ("D", "bb", 10), ("E", "fold", 0)],
        awards={"D": Decimal(51)},
    )
    money = compute_hand_money(parsed, with_ev=False)
    assert not build_ledger(parsed).forced_ante_allin()
    assert [(p.size, p.eligible) for p in money.pots] == [
        (15, {"A", "B", "C", "D"}), (20, {"B", "C", "D"}), (16, {"C", "D"}),
    ]
    assert money.pots[-1].paid_in == {"C": 7, "D": 7, "E": 2}
    assert money.players["D"].returned == 5
    assert sum(p.won for p in money.players.values()) == 0


def test_covering_stack_gets_excess_ante_and_lone_blind_back():
    parsed = _hand({"A": 3, "B": 100}, {"A": 3, "B": 10}, [("B", "bb", 10)],
                   awards={"A": Decimal(6)})
    money = compute_hand_money(parsed, with_ev=False)
    assert [p.size for p in money.pots] == [6]
    assert money.players["B"].returned == 17
    assert money.players["B"].won == -3
    assert not build_ledger(parsed).forced_ante_allin()


def test_table_ante_is_dead_and_a_short_blind_caps_only_the_live_bet():
    parsed = _hand({"A": 5, "B": 100, "C": 100}, {"B": 12},
                   [("A", "sb", 5), ("B", "bb", 10), ("C", "call", 10)])
    money = compute_hand_money(parsed, with_ev=False)
    assert [(p.size, p.paid_in) for p in money.pots] == [
        (27, {"A": 5, "B": 17, "C": 5}), (10, {"B": 5, "C": 5}),
    ]
    assert all(not p.returned for p in money.players.values())
    assert not build_ledger(parsed).forced_ante_allin()


def test_all_in_table_ante_can_be_won_by_a_live_bettor():
    parsed = _hand({"A": 5, "B": 100, "C": 100, "D": 100}, {"A": 5},
                   [("B", "sb", 5), ("C", "call", 10), ("D", "fold", 0), ("B", "call", 5)],
                   awards={"C": Decimal(25)})
    money = compute_hand_money(parsed, with_ev=False)
    main, side = money.pots
    assert main.paid_in == {"A": 5}
    assert main.eligible == {"A", "B", "C"}
    assert main.collected == {"C": 5}
    assert side.paid_in == {"B": 10, "C": 10}
    assert side.eligible == {"B", "C"}
    assert side.collected == {"C": 20}


def test_returned_blind_keeps_a_claim_on_the_table_ante():
    parsed = _hand({"A": 5, "B": 100}, {"A": 5}, [("B", "sb", 5)],
                   awards={"B": Decimal(5)}, returns={"B": Decimal(5)})
    money = compute_hand_money(parsed, with_ev=False)
    main, = money.pots
    assert main.paid_in == {"A": 5}
    assert main.eligible == {"A", "B"}
    assert money.players["B"].returned == money.players["B"].won == 5


def test_only_full_stack_tournament_antes_without_actions_qualify():
    parsed = ggpoker.parse_hand_history(ANTE_ONLY)
    zeros = ANTE_ONLY.replace("*** HOLE", "Hero: posts small blind 0\nDeep: posts big blind 0\n*** HOLE")
    assert build_ledger(ggpoker.parse_hand_history(zeros)).forced_ante_allin()
    assert not build_ledger(replace(parsed, session_type="cash", raw_text="")).forced_ante_allin()
    assert not build_ledger(_hand({"A": 5, "B": 8}, {"A": 5, "B": 5})).forced_ante_allin()
    assert not build_ledger(_hand({"A": 5, "B": 5}, {"A": 5, "B": 5},
                                  [("B", "check", 0)])).forced_ante_allin()
