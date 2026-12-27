"""Hands list / hand view of tournament hands: chip amounts without a currency sign.

GGPoker and PokerStars tournament hands write chips with no `$` ("posts the ante 100",
"raises 15,100 to 15,900", "Uncalled bet (3,500) returned to Hero", "(16,000 in chips)"), GG
with thousands commas. The shared raw-text parser read only `$` amounts, so a tournament hand
showed its folds and nothing else (no posts, bets or calls, every pot 0). Cash amounts are read
as before; PokerStars euro tables ("raises €2 to €3") are read too.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.action_parser import parse_actions_from_raw
from app.api.import_hands import insert_parsed_hand
from app.parsers import ggpoker

FIX = Path(__file__).parent / "fixtures"


def _hands(path: Path) -> list[str]:
    text = path.read_text(encoding="utf-8-sig").replace("\r", "")
    return [h.strip() + "\n" for h in text.split("\n\n\n") if h.strip()]


GG_ALLIN = _hands(FIX / "ggpoker" / "tournament_allin_ev.txt")[0]      # TM2000000201, 400/800 (100)
GG_BASIC = _hands(FIX / "ggpoker" / "tournament_basic.txt")[0]         # TM2000000001, 125/250 (35)
PS_BASIC = _hands(FIX / "pokerstars" / "tournament_basic.txt")[0]      # 230000000001, 20/40 ante 5
PS_EURO = (FIX / "pokerstars" / "euro_table.txt").read_text(encoding="utf-8-sig").replace("\r", "")


def _acts(s: dict, street: str) -> list[tuple]:
    return [(a.p, a.a, a.v, a.f, a.ai) for a in s[street]["actions"]]


def _pots(s: dict) -> tuple:
    return tuple(s[k]["pot"] for k in ("preflop", "flop", "turn", "river"))


def test_gg_tournament_all_in_with_commas_antes_and_a_returned_bet():
    s = parse_actions_from_raw(GG_ALLIN, "Hero", 800)
    assert s["preflop"]["posts"] == [
        {"p": "Hero", "kind": "ante", "v": 0.12}, {"p": "vill", "kind": "ante", "v": 0.12},
        {"p": "other", "kind": "ante", "v": 0.12},
        {"p": "Hero", "kind": "sb", "v": 0.5}, {"p": "vill", "kind": "bb", "v": 1.0}]
    # Hero's 15,900 shove shows as vill's 12,400 (11,600 behind + 800 in) in the list, whole in `f`
    assert _acts(s, "preflop") == [
        ("other", "F", None, None, False),
        ("Hero", "R", 15.5, 19.88, True),
        ("vill", "C", 14.5, 14.5, True)]
    assert s["preflop"]["returns"] == [{"p": "Hero", "v": 4.38}]
    # Antes 300 + blinds 1,200 in before the cards; the run-out pot is the total pot 25,100
    assert _pots(s) == (1.88, 31.38, 31.38, 31.38)
    assert _pots(parse_actions_from_raw(GG_ALLIN, "Hero", 800, net_runout_pot=True)) == (1.88, 31.38, 31.38, 31.38)


def test_gg_tournament_raise_and_uncalled_bet():
    s = parse_actions_from_raw(GG_BASIC, "Hero", 250)
    assert [(p, a, f) for p, a, _, f, _ in _acts(s, "preflop")] == [
        ("p6ff", "F", None), ("p1aa", "R", 2.5), ("Hero", "R", 8.0),
        ("p3cc", "F", None), ("p4dd", "F", None), ("p5ee", "F", None), ("p1aa", "F", None)]
    assert s["preflop"]["returns"] == [{"p": "Hero", "v": 5.5}]
    assert s["preflop"]["pot"] == 2.34   # 6 antes of 35 + 125 + 250


def test_pokerstars_tournament_all_in():
    s = parse_actions_from_raw(PS_BASIC, "Hero", 40)
    assert [p["kind"] for p in s["preflop"]["posts"]] == ["ante"] * 4 + ["sb", "bb"]
    assert _acts(s, "preflop") == [
        ("Delta", "R", 12.38, 12.38, True),
        ("Alpha", "F", None, None, False),
        ("Bravo", "F", None, None, False),
        ("Hero", "C", 11.38, 11.38, False)]
    assert _pots(s)[1:] == (25.75, 25.75, 25.75)   # total pot 1030


def test_pokerstars_euro_cash_amounts():
    s = parse_actions_from_raw(PS_EURO, "Player4", 1.0)
    assert [(p, a, f) for p, a, _, f, _ in _acts(s, "flop")] == [
        ("Player4", "X", None), ("Player2", "B", 2.5), ("Player4", "R", 9.0),
        ("Player2", "F", None)]
    assert s["flop"]["returns"] == [{"p": "Player4", "v": 6.5}]


@pytest.fixture
def client(db, monkeypatch):
    from fastapi.testclient import TestClient

    from app import db as app_db
    from app.main import app
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def test_hand_view_of_a_tournament_hand(client, db):
    hid = insert_parsed_hand(db, ggpoker.parse_hand_history(GG_ALLIN))
    r = client.get(f"/api/hands/{hid}")
    assert r.status_code == 200, r.text
    acts = [(a["player"], a["action"], a["amount_bb"], a["is_all_in"]) for a in r.json()["actions"]]
    assert acts == [
        ("Hero", "post_ante", 0.12, False), ("vill", "post_ante", 0.12, False),
        ("other", "post_ante", 0.12, False),
        ("Hero", "post_sb", 0.5, False), ("vill", "post_bb", 1.0, False),
        ("other", "fold", None, False),
        ("Hero", "raise", 19.88, True), ("vill", "call", 14.5, True),
        ("Hero", "uncalled", 4.38, False)]


def test_hands_list_of_a_tournament_hand(client, db):
    hid = insert_parsed_hand(db, ggpoker.parse_hand_history(GG_ALLIN))
    r = client.get("/api/hands", params={"session_type": "tournament"})
    assert r.status_code == 200, r.text
    row = next(h for h in r.json()["hands"] if h["id"] == hid)
    assert [(a["a"], a["v"], a["ai"]) for a in row["preflop_actions"]] == [
        ("F", None, False), ("R", 15.5, True), ("C", 14.5, True)]
    assert (row["flop_pot"], row["turn_pot"], row["river_pot"]) == (31.38, 31.38, 31.38)
