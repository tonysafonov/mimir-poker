"""Street pots and the hand view after an all-in: uncalled bets, GG straddles, GG cash drop.

The synthetic straddle hand returns $4 of the flop shove to Hero. The three players
contribute $13, $13 and $12, leaving $36.90 after fees. The cash drop hand has
two $8 stacks in play plus the folded big blind and a $1 drop, less $0.40 in fees.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.action_parser import parse_actions_from_raw
from app.api.general_popup import _street_pots
from app.api.import_hands import insert_parsed_hand
from app.h2n.sequence import build_sequence
from app.parsers import ggpoker

GG = Path(__file__).parent / "fixtures" / "side_by_side"
STRADDLE = (GG / "gg_straddle_allin_runout.txt").read_text()
CASH_DROP = (GG / "gg_cash_drop_allin_runout.txt").read_text()


def _pots(raw: str, **kw) -> tuple:
    s = parse_actions_from_raw(raw, "Hero", 0.10, **kw)
    return tuple(s[k]["pot"] for k in ("preflop", "flop", "turn", "river"))


def test_hands_list_pots_after_a_flop_all_in_with_straddles():
    # flop 60 (the straddle is SB's total post), turn / river 369 (Hero's $4 back)
    assert _pots(STRADDLE, net_runout_pot=True)[1:] == (60.0, 369.0, 369.0)


def test_hands_list_pots_after_a_preflop_all_in_with_a_cash_drop():
    # the $1 cash drop is in the pot, Hero's $0.60 is not
    assert _pots(CASH_DROP, net_runout_pot=True)[1:] == (167.0, 167.0, 167.0)


def test_preflop_pot_counts_the_straddle_once_and_the_cash_drop():
    # Hand2Note's replayer `Pot: 5` / panel `$0.5` with SB's straddle to $0.4; the drop is in from the start
    assert _pots(STRADDLE)[0] == 5.0
    assert _pots(CASH_DROP)[0] == 11.5


def test_gross_pots_without_the_runout_cut():
    # Without net_runout_pot: everything put in, less the returned bet (38 total pot)
    assert _pots(STRADDLE)[2:] == (380.0, 380.0)
    assert _pots(CASH_DROP)[1:] == (171.0, 171.0, 171.0)


def test_uncalled_bet_back_without_an_all_in_leaves_earlier_pots():
    raw = """Poker Hand #RC9: Hold'em No Limit ($0.05/$0.1) - 2026/01/01 10:00:00
Table 'T' 6-max Seat #1 is the button
Seat 1: Hero ($10 in chips)
Seat 2: Villain ($10 in chips)
Hero: posts small blind $0.05
Villain: posts big blind $0.1
*** HOLE CARDS ***
Hero: raises $0.2 to $0.3
Villain: calls $0.2
*** FLOP *** [2c 7d Kh]
Villain: checks
Hero: bets $0.4
Villain: folds
Uncalled bet ($0.4) returned to Hero
*** SUMMARY ***
Total pot $0.6 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
"""
    s = parse_actions_from_raw(raw, "Hero", 0.10, net_runout_pot=True)
    assert s["flop"]["pot"] == 6.0
    assert s["flop"]["returns"] == [{"p": "Hero", "v": 4.0}]


def test_stat_popup_rows_agree_with_the_hands_list():
    # The stat popup's hand rows use the matcher's pots; same numbers as the list
    for raw, want in ((STRADDLE, (60.0, 369.0, 369.0)), (CASH_DROP, (167.0, 167.0, 167.0))):
        parsed = ggpoker.parse_hand_history(raw)
        pots = _street_pots(parsed, build_sequence(parsed))
        assert tuple(round(p / 0.10, 2) for p in pots[1:]) == want


def test_list_token_stays_capped_detail_amount_is_the_whole_shove():
    # the list shows the shove capped at the biggest stack left (SB's 110.0 bb);
    # the hand view gets the whole $15
    flop = parse_actions_from_raw(STRADDLE, "Hero", 0.10)["flop"]["actions"]
    shove = flop[5]
    assert (shove.p, shove.a, shove.ai) == ("Hero", "R", True)
    assert (shove.v, shove.f) == (110.0, 150.0)
    assert "f" not in shove.model_dump()


@pytest.fixture
def client(db, monkeypatch):
    from fastapi.testclient import TestClient

    from app import db as app_db
    from app.main import app
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _detail(client, db, raw: str) -> dict:
    hid = insert_parsed_hand(db, ggpoker.parse_hand_history(raw))
    r = client.get(f"/api/hands/{hid}")
    assert r.status_code == 200, r.text
    return r.json()


def _replay_stacks(d: dict) -> dict[str, float]:
    """Stacks after every action, as the replayer moves the chips: a straddle is the player's
    total post, a raise its "to" amount, an uncalled bet goes back."""
    stack = {p["username"]: p["stack_bb"] for p in d["players"]}
    street_bet: dict[str, float] = {}
    street = "preflop"
    for a in d["actions"]:
        if a["street"] != street:
            street, street_bet = a["street"], {}
        who, amt, cur = a["player"], a["amount_bb"] or 0.0, street_bet.get(a["player"], 0.0)
        add = {"straddle": max(0.0, amt - cur), "raise": amt - cur, "post_ante": amt,
               "post_sb": amt, "post_bb": amt, "call": amt, "bet": amt, "uncalled": -amt}.get(a["action"], 0.0)
        stack[who] -= add
        if a["action"] != "post_ante":
            street_bet[who] = cur + add
    return {k: round(v, 2) for k, v in stack.items()}


def test_hand_view_has_the_straddles_and_the_whole_shove(client, db):
    d = _detail(client, db, STRADDLE)
    posts = [(a["player"], a["action"], a["amount_bb"]) for a in d["actions"] if a["street"] == "preflop"][:4]
    assert posts == [("Coral", "post_sb", 0.5), ("Reef", "post_bb", 1.0),
                     ("Coral", "straddle", 2.0), ("Coral", "straddle", 4.0)]
    flop = [(a["player"], a["action"], a["amount_bb"], a["is_all_in"]) for a in d["actions"] if a["street"] == "flop"]
    assert flop[-4:] == [("Reef", "raise", 100.0, True), ("Hero", "raise", 150.0, True),
                         ("Coral", "call", 80.0, True), ("Hero", "uncalled", 40.0, False)]
    assert d["cash_drop_bb"] == 0


def test_hand_view_stacks_as_the_replayer_shows_them(client, db):
    d = _detail(client, db, STRADDLE)
    pre = d["actions"][:4]
    st = _replay_stacks({**d, "actions": pre})
    assert st["Coral"] == 126.0 and st["Reef"] == 119.0   # SB 4 in front, BB 1
    end = _replay_stacks(d)
    # Everyone in the hand all-in except the excess back to Hero: 170 - 130 lost = 40.0
    assert end == {**end, "Coral": 0.0, "Reef": 0.0, "Hero": 40.0}


def test_hand_view_cash_drop(client, db):
    d = _detail(client, db, CASH_DROP)
    assert d["cash_drop_bb"] == 10.0
    assert ("Hero", "uncalled", 6.0) in [(a["player"], a["action"], a["amount_bb"]) for a in d["actions"]]
