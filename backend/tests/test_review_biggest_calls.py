"""GET /api/hands/biggest-calls: the hands with the subject's largest single calls, for the Review
tab's "Biggest calls" (frontend/src/lib/review/brief.ts). Read-only, the hand list's filters.

Mimir Poker's own list: nothing here has a Hand2Note number to match. The hands are built so each
call's size is known: Hero raises preflop, Villain bets the flop, Hero calls it.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.hands import largest_call
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod


def _hand(n: int, minute: int, flop_bet: float | None) -> str:
    """A $0.25/$0.50 hand: Hero (button) opens to $1.50, Villain calls; with `flop_bet` Villain bets
    it on the flop and Hero calls, else Villain folds preflop."""
    head = (f"Poker Hand #RC90000000{n}: Hold'em No Limit ($0.25/$0.50) - 2026/01/15 20:{minute:02d}:00\n"
            "Table 'RCTest' 6-max Seat #1 is the button\n"
            "Seat 1: Hero ($100.00 in chips)\n"
            "Seat 2: Villain ($100.00 in chips)\n"
            "Seat 3: Player3 ($100.00 in chips)\n"
            "Villain: posts small blind $0.25\n"
            "Player3: posts big blind $0.50\n"
            "*** HOLE CARDS ***\n"
            "Dealt to Hero [Ah Kd]\n"
            "Hero: raises $1.00 to $1.50\n")
    if flop_bet is None:
        return head + ("Villain: folds\n"
                       "Player3: folds\n"
                       "Uncalled bet ($1.00) returned to Hero\n"
                       "*** SUMMARY ***\n"
                       "Total pot $1.25 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0\n"
                       "Seat 1: Hero (button) collected ($1.25)\n"
                       "Seat 2: Villain (small blind) folded before Flop\n"
                       "Seat 3: Player3 (big blind) folded before Flop\n\n\n")
    pot = 3.5 + 2 * flop_bet
    return head + (f"Villain: calls $1.25\n"
                   "Player3: folds\n"
                   "*** FLOP *** [Ks 7d 2c]\n"
                   f"Villain: bets ${flop_bet:.2f}\n"
                   f"Hero: calls ${flop_bet:.2f}\n"
                   "*** TURN *** [Ks 7d 2c] [Jh]\n"
                   "Villain: checks\n"
                   "Hero: checks\n"
                   "*** RIVER *** [Ks 7d 2c Jh] [3s]\n"
                   "Villain: checks\n"
                   "Hero: checks\n"
                   "*** SHOWDOWN ***\n"
                   "Villain: shows [Qh Qd]\n"
                   "Hero: shows [Ah Kd]\n"
                   "*** SUMMARY ***\n"
                   f"Total pot ${pot:.2f} | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0\n"
                   "Board [Ks 7d 2c Jh 3s]\n"
                   f"Seat 1: Hero (button) showed [Ah Kd] and won (${pot:.2f})\n"
                   "Seat 2: Villain (small blind) showed [Qh Qd] and lost\n"
                   "Seat 3: Player3 (big blind) folded before Flop\n\n\n")


# hand number -> (minute, Villain's flop bet = Hero's call, $)
HANDS = {1: (0, 2.00), 2: (5, 6.00), 3: (10, 4.00), 4: (15, None), 5: (20, 1.00)}


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    _process_hands(db, [_hand(n, m, bet) for n, (m, bet) in HANDS.items()], 1)
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _calls(client, **params):
    r = client.get("/api/hands/biggest-calls", params={"workspace_id": 1, **params})
    assert r.status_code == 200, r.text
    return r.json()


def test_the_largest_calls_first_in_big_blinds(client):
    body = _calls(client, limit=3)
    assert [(h["hand_id"], h["call_bb"], h["street"]) for h in body["hands"]] == [
        ("RC900000002", 12.0, "flop"), ("RC900000003", 8.0, "flop"), ("RC900000001", 4.0, "flop")]
    # every hand with money put in is read (Hero opened them all); hand 4 has no call of his
    assert body["scanned"] == 5 and body["complete"] is True


def test_limit_and_every_row_is_the_subjects(client, db):
    body = _calls(client, limit=10)
    assert [h["hand_id"] for h in body["hands"]] == ["RC900000002", "RC900000003", "RC900000001", "RC900000005"]
    hero = db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    assert {h["player_id"] for h in body["hands"]} == {hero}


def test_the_chain_narrows_the_hands(client):
    # a session over the first two hands only
    chain = json.dumps([{"k": "session", "start": "2026-01-15T20:00:00", "end": "2026-01-15T20:06:00"}])
    body = _calls(client, chain=chain, limit=5)
    assert [h["hand_id"] for h in body["hands"]] == ["RC900000002", "RC900000001"]


def test_another_player_and_another_session_type(client, db):
    villain = db.execute("SELECT id FROM players WHERE username = 'Villain'").fetchone()[0]
    # Villain called preflop ($1.25 in the small blind = 2.5 bb) in every hand that saw a flop
    body = _calls(client, player_id=villain, limit=1)
    assert body["hands"][0]["call_bb"] == 2.5 and body["hands"][0]["street"] == "preflop"
    assert _calls(client, session_type="tournament")["hands"] == []


def test_the_hand_list_is_unchanged(client):
    # The new route sits next to the list: /hands/{hand_id} still answers, the list still lists
    r = client.get("/api/hands", params={"workspace_id": 1, "per_page": 50})
    assert r.status_code == 200 and r.json()["total"] == 5
    assert client.get("/api/hands/RC900000002", params={"workspace_id": 1}).status_code == 200


def test_largest_call_reads_only_the_subjects_calls():
    def act(a, v=None, h=True, f=None):
        return SimpleNamespace(a=a, v=v, h=h, f=f)

    streets = {"preflop": {"actions": [act("C", 2.0), act("R", 9.0)]},
               "flop": {"actions": [act("C", 30.0, h=False), act("C", 6.0, f=6.5)]},
               "turn": {"actions": [act("C", 6.5)]},
               "river": {"actions": [act("F")]}}
    # the uncapped amount when written; among equal amounts the earlier street
    assert largest_call(streets) == (6.5, "flop")
    assert largest_call({s: {"actions": [act("X")]} for s in ("preflop", "flop", "turn", "river")}) is None
