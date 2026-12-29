"""Local training on generated hands. The original result never grades the student's choice."""
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import study_journal
from app.main import app

BASE = "/api/study/"
JOURNAL = BASE + "journal?workspace_id=1"
START = BASE + "start?workspace_id=1"
SPOTS = "/api/spots/saved?workspace_id=1"


@pytest.fixture
def session(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    client = TestClient(app)
    return client, client.post(BASE + "v1/sample?workspace_id=1").json()["scope"]


def candidates(session, **params):
    client, scope = session
    body = dict(scope=scope, period="B", position="BB", opener="BTN", spot="vs_open", limit=500)
    return client.post(BASE + "practice", json={**body, **params})


def test_direct_replies_and_unopened(session):
    page = candidates(session).json()
    assert page["total"] == 150
    assert sum(d["action"] == "fold" for d in page["decisions"]) == 90
    assert all(d["open_bb"] == 2.5 and d["effective_stack_bb"] == 100 for d in page["decisions"])
    assert candidates(session, offset=12, limit=2).json()["decisions"] == page["decisions"][12:14]
    assert candidates(session, opener="SB").json()["total"] == 50
    assert candidates(session, position="SB", opener="SB").status_code == 422
    assert candidates(session, opener=None, spot="rfi").status_code == 422
    rfi = candidates(session, position="BTN", opener=None, spot="rfi").json()
    assert rfi["total"] == 90
    assert {d["action"] for d in rfi["decisions"]} == {"raise"}
    early = candidates(session, position="EP", opener=None, spot="rfi").json()
    assert early["total"] == 60
    assert {d["action"] for d in early["decisions"]} == {"fold"}


def make_exercise(session):
    client, scope = session
    page = candidates(session, limit=2).json()
    queue = [{k: d[k] for k in ("hand_id", "action_index")} for d in page["decisions"]]
    when = "2025-03-01T12:00:00"
    return dict(
        exercise=dict(
            id="a", spot_id=None, assignment=dict(kind="mimir-assignment", version=1, position="BB",
                opener="BTN", spot="vs_open", count=2, question="What changes against a larger size?"),
            chart=None, created_at=when,
            scope=dict(**scope, revision=page["revision"], period="B", stat_version=app_db.STAT_VERSION,
                       checkpoint_id=None, checkpoint_date=when, queue=queue),
        ),
        revision=0, spot_name="BB vs BTN", attach=True, target="Review two hands",
        spot_steps=[{"k":"tsize","v":[6]}, {"k":"pos","v":["BB"]}, {"k":"raiser","v":["BTN"]}],
    )


def test_journal_and_goal(session):
    client, _ = session
    start = make_exercise(session)
    saved = client.post(START, json=start)
    assert saved.status_code == 200, saved.text
    journal = saved.json()
    spot, = client.get(SPOTS).json()["spots"]
    exercise, = journal["exercises"]
    assert exercise["spot_id"] == spot["id"]
    assert spot["hand_ids"] == [d["hand_id"] for d in exercise["scope"]["queue"]]
    assert client.post(START, json=start).status_code == 409
    answer = dict(**exercise["scope"]["queue"][0], exercise_id="a", choice="unsure",
                  repeat=True, note="Compare stack depths", answered_at=exercise["created_at"])
    journal["attempts"] = [answer]
    assert client.put(JOURNAL, json=journal).status_code == 200
    assert client.put(JOURNAL, json=journal).status_code == 409
    assert client.get(JOURNAL).json()["attempts"] == [answer]
    assert client.put(JOURNAL, json={**journal, "attempts": [{**answer, "action_index": 999}]}).status_code == 422
    assert client.put(JOURNAL, json={**journal, "revision": 2, "exercises": [], "attempts": []}).status_code == 200
    assert client.get(JOURNAL).json()["exercises"] == []


def test_wrong_action_index_never_writes_a_spot(session):
    client, _ = session
    start = make_exercise(session)
    start["exercise"]["scope"]["queue"][0]["action_index"] += 1
    assert client.post(START, json=start).status_code == 409
    assert client.get(SPOTS).json()["spots"] == []


def test_stale_start_never_writes_a_spot(session):
    client, _ = session
    start = make_exercise(session)
    start["exercise"]["scope"]["revision"] = "stale"
    assert client.post(START, json=start).status_code == 409
    assert client.get(SPOTS).json()["spots"] == []
    assert client.get(JOURNAL).json()["revision"] == 0


def test_rollback_on_storage_limit(session, monkeypatch):
    client, _ = session
    start = make_exercise(session)
    monkeypatch.setattr(study_journal, "MAX_BYTES", 64)
    assert client.post(START, json=start).status_code == 413
    assert client.get(SPOTS).json()["spots"] == []
    assert client.get(JOURNAL).json()["revision"] == 0


def test_put_cannot_rewrite_an_exercise_or_prior_answers(session):
    from copy import deepcopy

    client, _ = session
    start = make_exercise(session)
    assert client.put(JOURNAL, json=dict(version=1, revision=0, exercises=[start["exercise"]], attempts=[])).status_code == 422
    journal = client.post(START, json=make_exercise(session)).json()
    original = deepcopy(journal)
    journal["exercises"][0]["scope"]["queue"][0]["action_index"] += 1
    assert client.put(JOURNAL, json=journal).status_code == 422
    assert client.get(JOURNAL).json() == original
    attempt = dict(**original["exercises"][0]["scope"]["queue"][0], exercise_id="a", choice="call",
                   repeat=False, note="saved", answered_at=start["exercise"]["created_at"])
    saved = client.put(JOURNAL, json={**original, "attempts": [attempt]}).json()
    saved["attempts"][0]["choice"] = "raise"
    assert client.put(JOURNAL, json=saved).status_code == 422
    assert client.get(JOURNAL).json()["attempts"] == [attempt]


def test_reused_spot_number_gets_distinct_identity(session):
    client, _ = session
    first = client.post(START, json=make_exercise(session)).json()["exercises"][0]
    assert client.put(SPOTS, json={"spots": []}).status_code == 200
    second = make_exercise(session)
    second["revision"] = 1
    second["exercise"]["id"] = "b"
    current = client.post(START, json=second).json()["exercises"][1]
    assert first["spot_id"] == current["spot_id"]
    assert first["spot_instance_id"] != current["spot_instance_id"]
    assert current["spot_instance_id"] == client.get(SPOTS).json()["spots"][0]["instance_id"]


def test_draw_counts_without_sending_the_entire_period(session):
    client, scope = session
    body = dict(scope=scope, period="B", spot="vs_open", position="BB", opener="BTN", chart=None)
    result = client.post(BASE + "draw", json=body).json()
    assert result["total"] == result["eligible"] == 150
    assert len(set(d["hand_id"] for d in result["decisions"])) == 30
    queue = [{k: d[k] for k in ("hand_id", "action_index")} for d in result["decisions"][:3]]
    queue[-1]["action_index"] += 1
    page = candidates(session, queue=queue).json()
    assert {d["hand_id"] for d in page["decisions"]} == {d["hand_id"] for d in queue[:2]}
    chart = dict(kind="mimir-chart", version=1, format="cash_6max", revision="sample",
                 spot="vs_open", position="BB", opener="BTN", min_stack_bb=100, max_stack_bb=100,
                 open_bb=2.4999999999999996, cells={"88": {"fold": 0, "call": 0.8, "raise": 0.2}})
    with_chart = client.post(BASE + "draw", json={**body, "chart": chart}).json()
    assert 0 < with_chart["eligible"] < 30
    assert with_chart["eligible"] + with_chart["reasons"]["Missing chart cell"] == 150
    assert all(d["cards"][0][0] == d["cards"][1][0] == "8" for d in with_chart["decisions"])
    chart["cells"]["88"]["call"] = 0.9
    assert client.post(BASE + "draw", json={**body, "chart": chart}).status_code == 422


def test_old_sequences_replay_original_text_in_practice(session, db):
    gold = candidates(session).json()
    db.execute("UPDATE hand_players SET h2n_seq=? WHERE h2n_seq IS NOT NULL", [bytes([255])])
    from app import data_generation
    data_generation.bump()
    assert candidates(session).json()["decisions"] == gold["decisions"]


def test_reused_hand_id_never_replaces_a_saved_decision(session, db):
    client, _ = session
    journal = client.post(START, json=make_exercise(session)).json()
    refs = journal["exercises"][0]["scope"]["queue"]
    assert all(len(d["fingerprint"]) == 64 for d in refs)
    assert candidates(session, queue=refs).json()["total"] == 2
    db.execute("UPDATE hands SET raw_text=raw_text || 'different deal' WHERE id=?", [refs[0]["hand_id"]])
    found = candidates(session, queue=refs).json()["decisions"]
    assert [d["hand_id"] for d in found] == [refs[1]["hand_id"]]


def test_reject_blank_question_and_boolean_chart_replacement(session):
    client, _ = session
    start = make_exercise(session)
    start["exercise"]["assignment"]["question"] = " "
    assert client.post(START, json=start).status_code == 422
    from app.api.study_practice import CLASSES

    draft = make_exercise(session)
    draft["exercise"]["chart"] = dict(kind="mimir-chart", version=1, format="cash_6max",
        revision="example", spot="vs_open", position="BB", opener="BTN", min_stack_bb=80,
        max_stack_bb=120, open_bb=2.5, cells={k: {"fold": 1, "call": 0, "raise": 0}
        for k in sorted(CLASSES)})
    r = client.post(START, json=draft)
    assert r.status_code == 200, r.text
    saved = r.json()
    saved["exercises"][0]["chart"]["cells"]["88"]["fold"] = True
    assert client.put(JOURNAL, json=saved).status_code == 422
