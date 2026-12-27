"""GET/PUT /api/spots/saved (app/api/saved_spots.py). Contract: frontend/src/lib/spots/types.ts."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.saved_spots import MAX_NAME, MAX_NOTE, MAX_SPOTS, MAX_TARGET, settings_key
from app.main import app

URL = "/api/spots/saved"
STARTED = "2026-10-27T23:05:00"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def work(**kw):
    return {"checkpoint_id": None, "started_at": STARTED, "status": "active", "target": None,
            "target_date": None, **kw}


def spot(i=1, **kw):
    return {"id": i, "name": "BTN vs 3-bet", "steps": [{"k": "pos", "v": ["BTN"]}],
            "session_type": "cash", "note": None, "created_at": STARTED, "work": None,
            "hand_ids": [], **kw}


def put(client, spots, ws=1):
    return client.put(URL, params={"workspace_id": ws}, json={"spots": spots})


def get(client, ws=1):
    return client.get(URL, params={"workspace_id": ws}).json()["spots"]


def store(db, value, ws=1):
    db.execute("INSERT INTO settings (key, value) VALUES (?, ?)", [settings_key(ws), value])


def test_empty_when_nothing_is_saved(client):
    assert get(client) == []


def test_roundtrip_is_stored_under_the_workspace_key(client, db):
    s = spot(steps=[{"k": "row", "key": "P01", "label": "Open"},
                    {"k": "next", "street": "flop", "a": "fold"}],
             session_type="tournament", note="my note",
             work=work(checkpoint_id=7, target="fold less", target_date="by December"),
             hand_ids=["RC1", "RC2"])
    r = put(client, [s])
    assert r.status_code == 200, r.text
    assert r.json() == {"spots": [s]}
    assert get(client) == [s]
    stored = db.execute("SELECT value FROM settings WHERE key = 'saved_spots.1'").fetchone()[0]
    assert json.loads(stored) == {"spots": [s]}


def test_put_replaces_the_document(client):
    put(client, [spot(1), spot(2)])
    assert put(client, [spot(2)]).status_code == 200
    assert [s["id"] for s in get(client)] == [2]
    assert put(client, []).status_code == 200
    assert get(client) == []


def test_steps_are_stored_as_sent(client):
    """The chain validator regroups quick-filter rows for a query; storage keeps the steps."""
    steps = [{"k": "row", "key": "P01", "grp": 9}]
    put(client, [spot(steps=steps)])
    assert get(client)[0]["steps"] == steps


def test_unknown_workspace_is_404(client):
    assert client.get(URL, params={"workspace_id": 99}).status_code == 404
    assert put(client, [], ws=99).status_code == 404


def test_workspaces_are_separate_and_deleted_with_the_workspace(client, db):
    db.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Two')")
    assert put(client, [spot(1, name="one")]).status_code == 200
    assert put(client, [spot(1, name="two")], ws=2).status_code == 200
    assert get(client)[0]["name"] == "one"
    assert get(client, ws=2)[0]["name"] == "two"
    # a dashboards row left by the removed classic Statistics screen goes with its workspace
    db.execute("INSERT INTO settings (key, value) VALUES ('statistics_dashboards.2', '{}')")

    assert client.delete("/api/workspaces/2").status_code == 200
    assert db.execute("SELECT 1 FROM settings WHERE key = 'saved_spots.2'").fetchone() is None
    assert db.execute("SELECT 1 FROM settings WHERE key = 'statistics_dashboards.2'").fetchone() is None
    assert get(client)[0]["name"] == "one"


@pytest.mark.parametrize("step", [
    {"k": "date", "from": "2026-01-01"},
    {"k": "stakes", "v": ["$0.50/$1"]},
    {"k": "mode", "v": "fast"},
    {"k": "session", "start": "2026-01-01T10:00:00", "end": "2026-01-01T11:00:00"},
])
def test_scope_steps_are_refused(client, step):
    assert put(client, [spot(steps=[{"k": "pos", "v": ["BTN"]}, step])]).status_code == 422


@pytest.mark.parametrize("steps", [
    [],
    [{"k": "nope"}],
    [{"k": ["pos"]}],
    [{"k": "row", "key": "no such row"}],
    [{"k": "pos", "v": ["BTN"], "extra": 1}],
    [{"k": "line", "dsl": "not a line"}],
])
def test_invalid_steps_are_refused(client, steps):
    assert put(client, [spot(steps=steps)]).status_code == 422
    assert get(client) == []


@pytest.mark.parametrize("steps", [
    [{"k": "with", "player_id": 3}],
    [{"k": "table", "v": ["Alpha"]}],
    [{"k": "tourn", "v": [12]}],
    [{"k": "room", "v": [1]}],
    [{"k": "line", "dsl": "pre: H:R"}],
    [{"k": "pot", "v": ["three_bet"], "role": "caller", "place": "ip"}],
    [{"k": "raiser", "v": ["CO"]}, {"k": "covering", "v": "covers"}],
])
def test_situation_steps_are_kept(client, steps):
    """Steps naming local data stay in the database; only a file or link leaves them out."""
    assert put(client, [spot(steps=steps)]).status_code == 200
    assert get(client)[0]["steps"] == steps


@pytest.mark.parametrize("change", [
    {"sample": 1200},
    {"before": {"value": 62.9}},
    {"work": work(baseline=62.9)},
])
def test_numbers_can_not_be_stored(client, change):
    assert put(client, [spot(**change)]).status_code == 422


def test_duplicate_ids_are_refused(client):
    assert put(client, [spot(1), spot(1)]).status_code == 422


def test_too_many_spots_are_refused(client):
    assert put(client, [spot(i) for i in range(MAX_SPOTS + 1)]).status_code == 422


def test_session_type_is_required_and_checked(client):
    assert put(client, [spot(session_type="sng")]).status_code == 422
    s = spot()
    del s["session_type"]
    assert put(client, [s]).status_code == 422


def test_name_is_trimmed_and_required(client):
    assert put(client, [spot(name="  x  ")]).json()["spots"][0]["name"] == "x"
    assert put(client, [spot(name="   ")]).status_code == 422
    assert put(client, [spot(name="x" * (MAX_NAME + 1))]).status_code == 422


def test_blank_texts_come_back_null(client):
    r = put(client, [spot(note="  ", work=work(target=" ", target_date=""))])
    s = r.json()["spots"][0]
    assert s["note"] is None
    assert s["work"]["target"] is None and s["work"]["target_date"] is None


def test_long_texts_are_refused(client):
    assert put(client, [spot(note="x" * (MAX_NOTE + 1))]).status_code == 422
    assert put(client, [spot(work=work(target="x" * (MAX_TARGET + 1)))]).status_code == 422


def test_several_active_items_are_allowed(client):
    """One active item is the screen's default, not a rule of the document."""
    assert put(client, [spot(1, work=work()), spot(2, work=work())]).status_code == 200
    assert [s["work"]["status"] for s in get(client)] == ["active", "active"]


def test_work_status_is_checked(client):
    assert put(client, [spot(work=work(status="done"))]).status_code == 200
    assert put(client, [spot(work=work(status="paused"))]).status_code == 422


@pytest.mark.parametrize("value", [
    "2026-10-27T23:05:00Z", "2026-10-27T23:05:00+03:00", "2026-10-27", "yesterday", "",
])
def test_times_are_local_datetimes(client, value):
    assert put(client, [spot(work=work(started_at=value))]).status_code == 422
    assert put(client, [spot(created_at=value)]).status_code == 422


def test_target_date_is_free_text(client):
    r = put(client, [spot(work=work(target_date="after the next 20k hands"))])
    assert r.json()["spots"][0]["work"]["target_date"] == "after the next 20k hands"


def test_a_deleted_checkpoint_stays_referenced(client):
    cp = client.post("/api/workspaces/1/checkpoints", json={"name": "start"}).json()["id"]
    put(client, [spot(work=work(checkpoint_id=cp))])
    assert client.delete(f"/api/workspaces/1/checkpoints/{cp}").status_code == 200
    s = get(client)[0]
    assert s["work"]["checkpoint_id"] == cp and s["work"]["started_at"] == STARTED
    assert put(client, [{**s, "note": "edited"}]).status_code == 200


def test_attached_hands_are_unique_in_order_and_need_not_exist(client):
    r = put(client, [spot(hand_ids=["b", "a", "b"])])
    assert r.json()["spots"][0]["hand_ids"] == ["b", "a"]
    assert put(client, [spot(hand_ids=[""])]).status_code == 422


def test_stored_spot_that_no_longer_validates_is_left_out_alone(client, db):
    store(db, json.dumps({"spots": [spot(1, steps=[{"k": "row", "key": "gone"}]), spot(2)]}))
    assert [s["id"] for s in get(client)] == [2]


def test_an_edit_keeps_the_spots_a_get_could_not_read(client, db):
    gone = spot(1, steps=[{"k": "row", "key": "gone"}], note="my work")
    store(db, json.dumps({"spots": [gone, spot(2)]}))
    r = client.get(URL, params={"workspace_id": 1}).json()
    assert r["unreadable"] == 1 and [s["id"] for s in r["spots"]] == [2]
    edited = {**r["spots"][0], "name": "renamed"}
    answer = client.put(URL, params={"workspace_id": 1},
                        json={"spots": [edited], "unreadable": 1})
    assert answer.status_code == 200 and answer.json()["unreadable"] == 1
    stored = json.loads(db.execute(
        "SELECT value FROM settings WHERE key = 'saved_spots.1'").fetchone()[0])
    assert stored["spots"] == [edited, gone]


def test_a_new_spot_on_a_kept_spots_id_moves_the_kept_one_aside(client, db):
    gone = spot(2, steps=[{"k": "row", "key": "gone"}])
    store(db, json.dumps({"spots": [gone]}))
    assert put(client, [spot(2)]).status_code == 200
    stored = json.loads(db.execute(
        "SELECT value FROM settings WHERE key = 'saved_spots.1'").fetchone()[0])
    assert [s["id"] for s in stored["spots"]] == [2, 3]
    assert stored["spots"][1]["steps"] == gone["steps"]


@pytest.mark.parametrize("value", ["not json", "[]", "{}", '{"spots": 1}'])
def test_unreadable_stored_document_reads_as_empty(client, db, value):
    store(db, value)
    assert get(client) == []
