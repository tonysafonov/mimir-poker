"""Hand values on the streets run out after an all-in, as the Reports count them.

Hands are GGPoker histories from `hh()` (blinds $0.5/$1, so money = big blinds).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh

ORDER = ["U", "S", "Hero"]          # U on the button, S small blind, Hero big blind
BOARD = ["2c", "7d", "9s", "3h", "Jc"]


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    yield TestClient(app)


def _insert(db, *texts: str) -> None:
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))


def _strength(client) -> dict:
    r = client.post("/api/reports/hand-strength", json={"workspace_id": 1, "chain": []})
    assert r.status_code == 200, r.text
    return {s["street"]: {"known": s["known"],
                          "rows": {x["key"]: x["hands"] for x in s["rows"] if x["hands"]}}
            for s in r.json()["streets"]}


def _split(client, typ: str) -> dict:
    r = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [], "type": typ})
    assert r.status_code == 200, r.text
    return r.json()


def _preflop_allin(n: int, hero: str, villain: str = "AhQc", board=BOARD) -> str:
    # U shoves, S folds, Hero calls all-in: the board is run out, both show
    return hh(ORDER, "U R100, S F, Hero C", hand_no=n, cards={"Hero": hero, "U": villain},
              shows=("Hero", "U"), board=board, collected={"Hero": 200.5})


def test_preflop_all_in_counts_on_every_street(client, db):
    _insert(db, _preflop_allin(1, "KhKd"))
    hs = _strength(client)
    assert hs["flop"] == {"known": 1, "rows": {"overpair": 1}}
    assert hs["turn"] == {"known": 1, "rows": {"overpair": 1}}
    assert hs["river"] == {"known": 1, "rows": {"overpair": 1}}
    for typ in ("flop_hand", "turn_hand", "river_hand"):
        rows = _split(client, typ)["rows"]
        assert [(r["key"], r["values"]["hands"], r["values"]["opps"]) for r in rows] == [
            ("overpair", 1, 1)]


def test_flop_and_turn_all_ins_count_on_the_later_streets(client, db):
    flop = hh(ORDER, "U R3, S F, Hero C | Hero X, U B97, Hero C", hand_no=1,
              cards={"Hero": "9h9d", "U": "AhAc"}, shows=("Hero", "U"), board=BOARD,
              collected={"Hero": 200.5})
    turn = hh(ORDER, "U R3, S F, Hero C | Hero X, U X | Hero B97, U C", hand_no=2,
              cards={"Hero": "JhTd", "U": "AhAc"}, shows=("Hero", "U"),
              board=["2c", "7d", "9s", "Jd", "4h"], collected={"U": 200.5})
    _insert(db, flop, turn)
    hs = _strength(client)
    assert hs["flop"]["known"] == 2 and hs["turn"]["known"] == 2
    assert hs["river"] == {"known": 2, "rows": {"three_kind": 1, "top_pair": 1}}


def test_a_fold_ends_the_hand_values_while_the_others_run_it_out(client, db):
    # S calls, folds the flop to Hero's shove; U calls it all-in: S has a flop value only
    t = hh(ORDER, "U R3, S C, Hero C | S X, Hero B97, U C, S F", hand_no=1,
           cards={"Hero": "KhKd", "U": "AhAc", "S": "JdTd"}, shows=("Hero", "U"),
           board=BOARD, collected={"U": 203})
    _insert(db, t)
    hv = db.execute("SELECT p.username, hp.hv_flop IS NOT NULL, hp.hv_turn IS NOT NULL, "
                    "hp.hv_river IS NOT NULL FROM hand_players hp JOIN players p "
                    "ON p.id = hp.player_id").fetchall()
    assert set(hv) == {("Hero", True, True, True), ("U", True, True, True),
                       ("S", True, False, False)}


def test_board_plays_is_in_the_sample_after_an_allin(client, db):
    # No river action is needed when all five community cards play.
    quads = _preflop_allin(1, "QhQd", villain="Kd2c", board=["As", "Ah", "Ad", "Ac", "Ks"])
    _insert(db, quads, _preflop_allin(2, "KhKd"))
    hs = _strength(client)
    assert hs["river"] == {"known": 2, "rows": {"overpair": 1, "board_plays": 1}}
    rows = _split(client, "river_hand")["rows"]
    assert [(r["key"], r["values"]["hands"], r["values"]["opps"]) for r in rows] == [
        ("overpair", 1, 2), ("board_plays", 1, 2)]


def test_hand_list_shows_the_last_seen_street(client, db):
    _insert(db, _preflop_allin(1, "4s4d", board=["Qd", "Js", "3d", "Kh", "3s"]),
            hh(ORDER, "U R3, S F, Hero C | Hero X, U B2, Hero F", hand_no=2,
               cards={"Hero": "Jh9d"}, board=BOARD, collected={"U": 8.5}),
            hh(ORDER, "U R3, S F, Hero F", hand_no=3, cards={"Hero": "Jh9d"},
               collected={"U": 4.5}))
    rows = client.get("/api/hands").json()["hands"]
    value = {r["id"]: (r["hand_value"] or {}).get("label") for r in rows}
    # An all-in, a flop fold and a preflop fold.
    assert value == {"RC000000001": "Low pair", "RC000000002": "Top pair",
                     "RC000000003": None}


# ── Run it twice: Flop / Turn / River Hand list a hand under each board's category ──
#
# A split counts each distinct category. Hand Strength reads the first board.

def _r3_hand(hand_id: str) -> str:
    import re
    from pathlib import Path
    text = (Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r3.txt").read_text(
        encoding="utf-8")
    for chunk in re.split(r"\n(?=Poker Hand #)", text):
        if chunk.strip().startswith(f"Poker Hand #{hand_id}"):
            return chunk.strip()
    raise KeyError(hand_id)


def test_run_it_twice_hand_is_in_the_row_of_each_board(client, db):
    # KK starts as an overpair on board one until an ace turns. Board two flops a set.
    _insert(db, _r3_hand("HD9600000305"))
    hs = _strength(client)
    assert hs["river"] == {"known": 1, "rows": {"middle_pair": 1}}
    assert hs["flop"] == {"known": 1, "rows": {"overpair": 1}}
    d = _split(client, "river_hand")
    rows = [(r["key"], r["values"]["hands"], r["values"]["opps"]) for r in d["rows"]]
    assert rows == [("three_kind", 1, 1), ("middle_pair", 1, 1)]
    assert d["summary"]["hands"] == 2            # the sum of the rows
    assert [r["key"] for r in _split(client, "flop_hand")["rows"]] == ["three_kind", "overpair"]
    # the Set row opens a page with that hand (any board)
    page = client.post("/api/reports/spot", json={"workspace_id": 1,
                                                  "chain": [d["rows"][0]["filter"]]}).json()
    assert {s["id"]: s["value"] for s in page["stats"]}["hands"] == 1


def test_board_plays_is_in_the_sample_with_river_action(client, db):
    t = hh(ORDER, "U R3, S F, Hero C | Hero X, U X | Hero X, U X | Hero X, U X", hand_no=1,
           cards={"Hero": "QhQd", "U": "Jh9d"}, shows=("Hero", "U"),
           board=["As", "Ah", "Ad", "Ac", "Ks"], collected={"U": 6.5})
    _insert(db, t, _preflop_allin(2, "KhKd"))
    assert _strength(client)["river"]["rows"] == {"overpair": 1, "board_plays": 1}
    d = _split(client, "river_hand")
    assert [r["key"] for r in d["rows"]] == ["overpair", "board_plays"]
    assert d["rows"][0]["values"]["opps"] == 2


def test_run_it_twice_on_the_decoded_records_path(client, db, monkeypatch):
    # the same split on a spot page that is decoded hand by hand (no stored fact plan)
    from app.reports import fact_plan
    monkeypatch.setattr(fact_plan, "plan", lambda chain: None)
    _insert(db, _r3_hand("HD9600000305"))
    r = client.post("/api/reports/split", json={
        "workspace_id": 1, "chain": [{"k": "row", "key": "P08"}], "type": "river_hand"})
    assert r.status_code == 200, r.text
    assert [(x["key"], x["values"]["hands"]) for x in r.json()["rows"]] == [
        ("three_kind", 1), ("middle_pair", 1)]
