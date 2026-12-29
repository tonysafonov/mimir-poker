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


@pytest.fixture
def replies(client, db):
    """Short-handed game on a six-max table. No known cards on these replies."""
    from app.api.import_hands import _process_hands
    from tests.test_h2n_matcher import hh

    # A has one fold and one call. B changes how the BB responds vs BTN.
    scripts = [
        "V R3, S F, Hero F", "V F, S R3, Hero C",
        "V R3, S F, Hero R10, V F", "V F, S R100, Hero C",
        "V R3, S C, Hero F", "V R3, S R10, Hero F, V F",  # not direct
        "V R3, S F, Hero F", "V R3, S F, Hero F",       # outside windows
    ]
    texts = [hh(["V", "S", "Hero"], s, hand_no=i) for i, s in enumerate(scripts, 1)]
    result = _process_hands(db, texts)
    assert result.imported == 8
    assert client.patch("/api/app-settings", json={"day_start_hour": 4}).status_code == 200
    db.executemany("UPDATE hands SET played_at = ? WHERE id = ? AND workspace_id = 1", [
        (f"2025-01-{time}", f"RC{i:09d}") for i, time in enumerate([
            "01 04:00:00", "02 03:59:59", "02 04:00:00", "03 03:59:59",
            "01 11:00:00", "02 10:00:00", "01 03:59:59", "03 04:00:00",
        ], 1)])
    option = client.get(f"{BASE}/options?workspace_id=1").json()["options"][0]
    return dict(workspace_id=1, player_id=option["player_id"], site_id=1, stakes=option["stakes"],
                A={"date_from": "2025-01-01", "date_to": "2025-01-01"},
                B={"date_from": "2025-01-02", "date_to": "2025-01-02"})


def test_real_change_edges_and_unknown_cards(client, db, replies):
    body = dict(scope=replies, metric="bb_vs_steal.fold")
    r = client.post(f"{BASE}/compare", json=body)
    assert r.status_code == 200, r.text
    result = r.json()
    assert [row["delta_pp"] for row in result["rows"]] == [-100, 0, -50]
    assert result["predicted_hits"] == 1 and not result["mix_explains_gap"]
    assert result["rows"][-1]["B"]["pct"] == 0
    assert result["rows"][-1]["B"]["ci"][1] > 0
    for period, ids in (("A", [2, 1]), ("B", [4, 3])):
        req = dict(**body, revision=result["revision"], sample="opps", period=period, key="all", limit=1)
        for offset, expected in enumerate(ids):
            page = client.post(f"{BASE}/decisions", json=dict(req, offset=offset)).json()
            assert page["total"] == 2
            [d] = page["decisions"]
            assert d["hand_id"] == f"RC{expected:09d}" and d["action_index"] == 2
            assert d["cards"] is None
            assert d["can_raise"] == (expected != 4)
    # Missing packed annotation as well as missing card facts uses the raw hand.
    from app import study
    # These two direct fixture edits bypass the application's write notifications.
    db.execute("UPDATE hand_players SET h2n_seq = NULL")
    study._INDEX.clear()
    assert client.post(f"{BASE}/compare", json=body).json() == result
    db.execute("UPDATE hands SET raw_text = '' WHERE id = 'RC000000001'")
    study._INDEX.clear()
    failed = client.post(f"{BASE}/compare", json=body)
    assert failed.status_code == 409 and failed.json()["detail"] == "evidence_unavailable"


def test_empty_period_has_no_rate_or_mix_claim(client, replies):
    scope = dict(replies, A=dict(date_from="2024-12-01", date_to="2024-12-15"))
    report = client.post(f"{BASE}/compare", json=dict(scope=scope, metric="bb_vs_steal.call")).json()
    assert not report["mix_explains_gap"] and report["predicted_hits"] is None
    for row in report["rows"]:
        assert row["A"] == dict(hits=0, opps=0, pct=None, ci=None, share_pct=None)
        assert row["delta_pp"] is None


def test_no_widening_to_other_players_rooms_or_workspaces(client, db, replies):
    other = db.execute("SELECT id FROM players WHERE username='V'").fetchone()[0]
    for changes in [
        dict(player_id=other), dict(workspace_id=2), dict(site_id=2), dict(stakes="$9/$18"),
        dict(B=replies["A"]), dict(A=replies["B"], B=replies["A"]),
        dict(B=dict(date_from="2035-01-01", date_to="2035-01-31")),
        dict(chain=[]), dict(alias_id=1), dict(session_type="tournament"),
    ]:
        r = client.post(f"{BASE}/compare", json={
            "scope": {**replies, **changes}, "metric": "bb_vs_steal.call",
        })
        assert r.status_code == 422, changes


def test_sample_requires_empty_workspace_and_rolls_back_on_error(client, db, monkeypatch):
    from app import study_sample

    assert client.post(f"{BASE}/sample?workspace_id=88").status_code == 404
    db.execute("UPDATE workspaces SET hero_auto_detect = false WHERE id = 1")
    r = client.post(f"{BASE}/sample?workspace_id=1")
    assert r.status_code == 409 and r.json()["detail"] == "hero_detection_disabled"
    db.execute("UPDATE workspaces SET hero_auto_detect = true WHERE id = 1")
    # One bad item cannot leave behind a partially trusted example.
    good = study_sample.sample_hands()[0]
    monkeypatch.setattr(study_sample, "sample_hands", lambda: (good, ("bad", "not a hand")))
    r = client.post(f"{BASE}/sample?workspace_id=1")
    assert r.status_code == 409 and r.json()["detail"] == "sample_import_failed"
    for table in ("hands", "hand_players", "players"):
        assert db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 0


def test_legacy_database_never_infers_demo_provenance(client, db):
    from app.study_sample import sample_hands, PERIODS

    r = client.post("/api/import/files", files={"files": ("study_sample.txt", sample_hands()[0][1])})
    assert r.json()["imported"] == 1
    db.execute("DROP INDEX uq_hands_workspace_id")
    db.execute("ALTER TABLE hands DROP COLUMN import_source")
    app_db.init_schema(db)
    option = client.get(f"{BASE}/options?workspace_id=1").json()["options"][0]
    scope = StudyScope(workspace_id=1, player_id=option["player_id"], site_id=2,
                       stakes=option["stakes"], **PERIODS)
    assert study_sources(db, scope) == {"unknown"}
    r = client.post(f"{BASE}/compare", json={"scope": scope.model_dump(), "metric": "bb_vs_steal.fold"})
    assert r.json()["rows"][-1]["A"]["hits"] == 1


def test_revision_drift_discards_pending_result(client, replies, monkeypatch):
    from app import data_version, study

    original = study._opportunities

    def concurrent_change(*args, **kwargs):
        yield from original(*args, **kwargs)
        data_version.note_change()

    monkeypatch.setattr(study, "_opportunities", concurrent_change)
    body = dict(scope=replies, metric="bb_vs_steal.call")
    compare = client.post(f"{BASE}/compare", json=body)
    assert compare.status_code == 409 and compare.json() == {"detail": "study_changed"}
    v = client.get("/api/data-version").json()["version"]
    decisions = client.post(f"{BASE}/decisions", json=dict(
        **body, revision=v, key="BTN", period="A", sample="opps"))
    assert decisions.status_code == 409 and decisions.json() == {"detail": "study_changed"}


def test_one_opener_absent_is_not_a_measured_zero(client, db, replies):
    db.execute("UPDATE hand_players SET h2n_valid = false WHERE hand_id = 'RC000000004'")
    r = client.post(f"{BASE}/compare", json=dict(scope=replies, metric="bb_vs_steal.call")).json()
    assert r["rows"][0]["B"]["pct"] == 0
    assert r["rows"][1]["B"] == dict(hits=0, opps=0, pct=None, ci=None, share_pct=0)
    assert r["rows"][1]["delta_pp"] is None
    assert not r["mix_explains_gap"] and r["predicted_hits"] is None


def test_report_and_pages_share_one_pass_per_revision(client, scope, monkeypatch):
    from app import study, data_version

    calls = 0
    read = study._opportunities

    def traced(*args, **kwargs):
        nonlocal calls
        calls += 1
        yield from read(*args, **kwargs)

    monkeypatch.setattr(study, "_opportunities", traced)
    body = dict(scope=scope, metric="bb_vs_steal.fold")
    version = client.post(f"{BASE}/compare", json=body).json()["revision"]
    for metric in ("call", "reraise"):
        assert client.post(f"{BASE}/compare", json=dict(scope=scope, metric=f"bb_vs_steal.{metric}")).status_code == 200
    req = dict(**body, period="B", key="BTN", sample="opps", revision=version, limit=50)
    hands = []
    for offset in (0, 50, 100):
        page = client.post(f"{BASE}/decisions", json=dict(**req, offset=offset)).json()
        hands.extend(d["hand_id"] for d in page["decisions"])
    assert len(set(hands)) == 150 and calls == 1
    data_version.note_change()
    assert client.post(f"{BASE}/decisions", json=req).status_code == 409
    assert client.post(f"{BASE}/compare", json=body).status_code == 200
    assert calls == 2


def test_bounded_index_fallback_preserves_paging(client, scope, monkeypatch):
    from app import study

    monkeypatch.setattr(study, "_MAX_INDEX", 5)
    body = dict(scope=scope, metric="bb_vs_steal.fold")
    version = client.post(f"{BASE}/compare", json=body).json()["revision"]
    req = dict(**body, period="B", key="BTN", sample="hits", revision=version, limit=50, offset=75)
    page = client.post(f"{BASE}/decisions", json=req).json()
    assert page["total"] == 90 and len(page["decisions"]) == 15
    assert all(d["opener"] == "BTN" and d["action"] == "fold" for d in page["decisions"])
