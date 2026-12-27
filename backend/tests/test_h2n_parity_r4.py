"""Three-way preflop all-ins with synthetic GG stacks and cards.

Winnings and rake follow the printed pots. Reference EV enumerates every
five-card board independently for each pot, splitting ties equally among
winners. The main pot has three contenders and the side pot has two.
"""

from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path

import pytest

from app.equity import MULTIWAY_PREFLOP_SAMPLES
from app.money import compute_hand_money, stored_rake
from app.parsers.ggpoker import parse_hand_history

FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r4.txt"


def _hands() -> dict[str, str]:
    out = {}
    for chunk in re.split(r"\n(?=Poker Hand #)", FIXTURE.read_text(encoding="utf-8")):
        chunk = chunk.strip()
        m = re.match(r"Poker Hand #(\w+)", chunk)
        if m:
            out[m.group(1)] = chunk
    return out


HANDS = _hands()

# Hero won, stored rake, enumerated EV and main pot after fees.
# For example, the second row pays 10.23 * 0.67570135 + 8.77 * 0.80749067 - 8.
EXPECTED = {
    "RC9600000303": ("-6", 0.0, 0.748243, 17.52),
    "HD9600000402": ("11", 0.50, 5.994118, 10.23),
    "HD9600000403": ("-5", 0.0, -1.926594, 4.44),
    "RC9600000404": ("-5.1", 0.10, -2.160466, 20.70),
    "RC9600000301": ("-2.1", 0.10, -0.506509, 14.80),
    "RC9600000406": ("-9", 0.0, -4.850250, 18.75),
}


def test_fixture_has_every_hand():
    assert set(HANDS) == set(EXPECTED)


@pytest.mark.parametrize("hand_id", sorted(EXPECTED))
def test_three_way_preflop_allin_money(hand_id):
    won, rake, ev, main_pot = EXPECTED[hand_id]
    hm = compute_hand_money(parse_hand_history(HANDS[hand_id]))
    assert hm.ev_state == "done"
    hero = hm.players["Hero"]
    assert hero.won == Decimal(won)
    assert stored_rake(hero.rake) == rake
    assert hero.ev_results > 0
    # Only the main pot is sampled. A share in [0, 1] has variance at most 1/4.
    tolerance = 3 * main_pot / (2 * MULTIWAY_PREFLOP_SAMPLES ** 0.5)
    assert hero.won_ev == pytest.approx(ev, abs=tolerance)
