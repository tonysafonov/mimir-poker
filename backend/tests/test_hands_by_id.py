"""GET /api/hands with `hand_ids`: the hands attached to a saved spot (frontend/src/lib/spots/api.ts).

Ids only narrow the list: the listed rows stay the subject's, of one session type.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod

GG = Path(__file__).parent / "fixtures" / "ggpoker"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    _process_hands(db, [(GG / f"{n}.txt").read_text() for n in ("sample", "split_pot", "tournament_basic")], 1)
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _ids(client, **params):
    r = client.get("/api/hands", params={"workspace_id": 1, "per_page": 200, **params})
    assert r.status_code == 200, r.text
    return sorted(h["id"] for h in r.json()["hands"])


def _hero(db):
    return db.execute("SELECT id FROM players WHERE username = 'Hero' AND site_id = 1").fetchone()[0]


def test_only_the_ids_asked_for(client):
    every = _ids(client)
    assert len(every) >= 3
    assert _ids(client, hand_ids=every[:2]) == every[:2]
    assert _ids(client, hand_ids=[every[0]]) == [every[0]]


def test_no_ids_means_no_narrowing(client):
    assert _ids(client, hand_ids=[]) == _ids(client)


def test_an_id_the_subject_has_no_row_for_is_left_out(client, db):
    every = _ids(client)
    assert _ids(client, hand_ids=[every[0], "NOT-A-HAND"]) == [every[0]]
    # a hand the asked player was not dealt into
    other, hand = db.execute(
        "SELECT p.player_id, h.hand_id FROM hand_players p, "
        "(SELECT DISTINCT hand_id FROM hand_players WHERE workspace_id = 1 AND NOT is_tournament) h "
        "WHERE p.workspace_id = 1 AND NOT p.is_tournament AND h.hand_id NOT IN "
        "(SELECT hand_id FROM hand_players x WHERE x.player_id = p.player_id AND x.workspace_id = 1) "
        "ORDER BY 1, 2 LIMIT 1").fetchone()
    assert _ids(client, hand_ids=[hand], player_id=other) == []
    assert _ids(client, hand_ids=[hand]) == [hand]


def test_the_session_type_still_applies(client):
    cash = _ids(client)
    tournament = _ids(client, session_type="tournament")
    assert cash and tournament
    assert _ids(client, hand_ids=[cash[0], tournament[0]]) == [cash[0]]
    assert _ids(client, hand_ids=[cash[0], tournament[0]], session_type="tournament") == [tournament[0]]


def test_an_alias_lists_its_rows_of_those_hands(client, db):
    every = _ids(client)
    hero = _hero(db)
    db.execute("INSERT INTO player_identities (id, display_name) VALUES (7, 'Me')")
    db.execute("INSERT INTO player_aliases (id, identity_id, workspace_id, player_id) "
               "VALUES (1, 7, 1, ?)", [hero])
    chain_mod.clear_cache()
    assert _ids(client, alias_id=7, hand_ids=every[:2]) == every[:2]
    assert _ids(client, alias_id=7, hand_ids=["NOT-A-HAND"]) == []
