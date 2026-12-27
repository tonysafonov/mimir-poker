"""GET /api/names/seat-facts (docs/specs/FIELD.md §15.1, §19): the asked order, unknown ids
dropped, 1..SEAT_FACTS_MAX_IDS ids (422 otherwise), cash numbers "as of now" with the marker,
the stored colour tag and the note summary; no numbers without a classification row."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import player_markers as pm
from app import player_notes as pn
from app.api.import_hands import _process_hands, insert_parsed_hand
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.player_classification import batch_update_player_types
from tests.test_h2n_matcher import hh

GG = Path(__file__).parent / "fixtures" / "ggpoker"


@pytest.fixture
def client(db, monkeypatch):
    pm.ensure_schema(db)
    pn.ensure_schema(db)
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    yield TestClient(app)
    invalidate_hero_cache()


def _hands(db, n: int) -> None:
    for i in range(n):
        insert_parsed_hand(db, parse_hand_history(
            hh(["Hero", "V"], "V R2.5, Hero F", max_seats=2, hand_no=1 + i, collected={"V": 2})))
    batch_update_player_types(db)


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _facts(client, ids, **params):
    r = client.get("/api/names/seat-facts",
                   params={"workspace_id": 1, "ids": ",".join(str(i) for i in ids), **params})
    assert r.status_code == 200, r.text
    return r.json()


def test_asked_order_and_unknown_ids_dropped(client, db):
    _hands(db, 12)
    v, hero = _pid(db, "V"), _pid(db, "Hero")
    out = _facts(client, [v, 424242, hero])
    assert [p["player_id"] for p in out["players"]] == [v, hero]
    assert [p["player_id"] for p in _facts(client, [hero, v])["players"]] == [hero, v]
    # a repeated id is read once, in its first place
    assert [p["player_id"] for p in _facts(client, [v, hero, v])["players"]] == [v, hero]
    assert _facts(client, [424242])["players"] == []
    dt.datetime.fromisoformat(out["as_of"])


def test_the_facts_of_a_seat(client, db):
    _hands(db, 12)
    v = _pid(db, "V")
    client.post(f"/api/names/{v}/notes", json={"text": "opens every button", "hand_id": "RC000000001"})
    client.patch(f"/api/players/{v}/notes", json={"color_tag": "2"})
    p = _facts(client, [v])["players"][0]
    # the reg rule calls him a fish; set by hand as Reg, his class (and cohort) is Reg
    assert p["username"] == "V" and p["reg"] is False and p["cohort"] == "reg"
    assert p["color_tag"] == "2"
    assert p["marker"] == {"id": 2, "name": "Reg", "color": "chart-reg"}
    assert p["marker_source"] == "manual"
    assert p["notes"]["count"] == 1 and p["notes"]["latest"]["text"] == "opens every button"
    st = p["stats"]
    assert st["hands"] == 12 and st["vpip"]["pct"] == 100 and st["pfr"]["hits"] == 12
    assert st["vpip"]["ci"][0] < 100
    assert set(st) == {"hands", "vpip", "pfr", "three_bet", "limp", "fold_to_steal", "wtsd",
                       "bb100"}
    # the same numbers as the name card
    card = client.get(f"/api/names/{v}/card").json()
    assert card["stats"] == st and card["notes"] == p["notes"] and card["marker"] == p["marker"]
    assert card["cohort"] == p["cohort"] == "reg"


def test_no_numbers_without_cash_hands(client, db):
    _process_hands(db, [(GG / "tournament_basic.txt").read_text()], 1)
    batch_update_player_types(db)
    db.execute("INSERT INTO players (id, site_id, username) VALUES (9001, 1, 'NoRow')")
    t = _pid(db, "p1aa")
    out = _facts(client, [t, 9001])["players"]
    assert [p["player_id"] for p in out] == [t, 9001]
    for p in out:
        assert p["stats"] is None and p["reg"] is None and p["cohort"] == "untyped"
        assert p["marker"] is None and p["marker_source"] is None
        assert p["notes"] == {"count": 0, "latest": None}


@pytest.mark.parametrize("ids", [
    "", ",", "1,2,3,4,5,6,7,8,9,10,11", "a", "1,b", "1.5"])
def test_ids_out_of_range_are_422(client, ids):
    r = client.get("/api/names/seat-facts", params={"workspace_id": 1, "ids": ids})
    assert r.status_code == 422, ids


def test_ten_ids_and_no_ids_param(client, db):
    _hands(db, 1)
    assert client.get("/api/names/seat-facts", params={"workspace_id": 1}).status_code == 422
    ten = list(range(1, pn.SEAT_FACTS_MAX_IDS + 1))
    assert len(_facts(client, ten)["players"]) == 2   # Hero and V exist


def test_parse_ids():
    assert pn.parse_ids(" 3, 1 ,3 ") == [3, 1]
    with pytest.raises(ValueError):
        pn.parse_ids(",".join(["1"] * (pn.SEAT_FACTS_MAX_IDS + 1)))
