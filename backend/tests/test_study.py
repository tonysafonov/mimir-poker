"""The desktop and integrations share these fictional hands and counts."""

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.main import app
from app.study import StudyScope, study_sources

BASE = "/api/study/v1"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


@pytest.fixture
def scope(client):
    r = client.post(f"{BASE}/sample?workspace_id=1")
    assert r.status_code == 200, r.text
    assert r.json()["imported"] == 700
    return r.json()["scope"]


def test_sample(client, db, scope):
    r = client.get(f"{BASE}/options?workspace_id=1")
    assert r.status_code == 200 and len(r.json()["options"]) == 1, r.text
    assert r.json()["sample_scope"] == scope
    assert study_sources(db, StudyScope.model_validate(scope)) == {"study_sample"}
    body = dict(scope=scope, metric="bb_vs_steal.fold")
    r = client.post(f"{BASE}/compare", json=body)
    assert r.status_code == 200, r.text
    report = r.json()
    assert [row["key"] for row in report["rows"]] == ["BTN", "SB", "all"]
    assert [row["delta_pp"] for row in report["rows"]] == [0, 0, 10]
    for period, results in (("A", [(30, 50), (60, 150), (90, 200)]),
                            ("B", [(90, 150), (20, 50), (110, 200)])):
        for row, (hits, opps) in zip(report["rows"], results):
            assert (row[period]["hits"], row[period]["opps"]) == (hits, opps)
            assert row[period]["share_pct"] == opps / 2
    assert report["rows"][2]["A"]["ci"] == [38.2639, 51.9245]
    assert report["rows"][2]["B"]["ci"] == [48.0755, 61.7361]
    assert report["mix_explains_gap"]
    assert report["predicted_hits"] == 110
    r = client.post(f"{BASE}/decisions", json=dict(
        **body, revision=report["revision"], key="all", period="A", sample="opps"))
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 200


def test_general_and_evidence_are_the_same_hands(client, db, scope):
    version = client.get("/api/data-version").json()["version"]
    for period in ("A", "B"):
        params = dict(player_id=scope["player_id"], workspace_id=1, stakes=scope["stakes"],
                      **scope[period])
        general = client.get("/api/general", params=params).json()["cells"]
        seen = set()
        for metric, column in (("fold", "fold"), ("call", "call"), ("reraise", "3bet")):
            cell = f"steal.vs_steal_{column}.BB"
            req = dict(scope=scope, metric=f"bb_vs_steal.{metric}")
            report = client.post(f"{BASE}/compare", json=req).json()
            counts = report["rows"][-1][period]
            assert (general[cell]["cases"], general[cell]["opps"]) == (counts["hits"], counts["opps"])
            hands = client.get(f"/api/general/cell/{cell}/hands", params={**params, "limit": 500}).json()
            expected = {row["hand_id"] for row in hands["rows"]}
            assert seen.isdisjoint(expected)
            seen.update(expected)
            result = client.post(f"{BASE}/decisions", json={
                **req, "revision": version, "key": "all", "period": period, "sample": "hits", "limit": 500,
            }).json()
            assert len(expected) == counts["hits"] == result["total"]
            assert {(d["hand_id"], d["action_index"]) for d in result["decisions"]} == {
                (hid, 5) for hid in expected}
            for d in result["decisions"]:
                assert d["action"] == metric
                assert d["open_bb"] == 2.5 and d["effective_stack_bb"] == 100
                assert d["cards"] and d["can_raise"]
        assert len(seen) == 200
    assert client.get("/api/data-version").json()["version"] == version


def test_saved_revision_and_provenance(client, db, scope):
    typed = StudyScope.model_validate(scope)
    assert client.post(f"{BASE}/sample?workspace_id=1").status_code == 409
    v = client.get("/api/data-version").json()["version"]
    # A non-BB hand is outside P26 but still part of the allowed study.
    db.execute("UPDATE hands SET import_source = NULL WHERE id = 'MIMIR114001'")
    assert study_sources(db, typed) == {"study_sample", "unknown"}
    db.execute("UPDATE hands SET import_source = 'study_sample', raw_text = 'bad' WHERE id = 'MIMIR114001'")
    assert study_sources(db, typed) == {"unknown"}
    assert client.get(f"{BASE}/options?workspace_id=1").json()["sample_scope"] is None
    client.patch("/api/app-settings", json={"day_start_hour": 5})
    stale = client.post(f"{BASE}/decisions", json=dict(
        scope=scope, metric="bb_vs_steal.fold", revision=v, key="all", period="A", sample="opps"))
    assert stale.status_code == 409 and stale.json()["detail"] == "study_changed"
