"""One fictional PokerStars session. Three currencies at the same nominal blind."""

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import study_sample
from app.main import app


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def upload(client, *, separate=False):
    sample = study_sample.sample_hands()
    usd, eur, gbp = [sample[i][1] for i in (0, 6, 7)]
    eur = eur.replace("$", "€").replace("USD", "EUR")
    gbp = gbp.replace("$", "£").replace("USD", "GBP").replace("£0.50/£1", "GBP0.50/GBP1")
    if separate:
        eur = eur.replace("12:03:00", "13:03:00")
        gbp = gbp.replace("12:03:30", "14:03:30")
    data = "\n\n".join([usd, eur, gbp])
    r = client.post("/api/import/files", files={"files": ("limits.txt", data)})
    assert r.json()["imported"] == 3


def test_same_session(client, db):
    upload(client)
    # Non-zero rake tests both money suppression and the bb/100 denominator.
    db.execute("UPDATE hand_players SET rake = 0.1, rake_bb = 0.1")
    row, = client.get("/api/sessions").json()["sessions"]
    assert row["currency"] is row["won"] is row["won_ev"] is None
    assert row["hands"] == 3 and row["won_bb"] == row["won_ev_bb"] == -0.5
    graph = client.get("/api/reports/graph?chain=[]&max_points=2").json()
    assert graph["hands"] == graph["variance"]["n"] == 3 and graph["currency"] is None
    assert all(v is None for p in graph["points"] for k, v in p.items() if k.endswith("_usd"))
    end = graph["points"][-1]
    assert end["cumulative_bb"] == end["cumulative_ev_bb"] == -0.5
    assert end["cumulative_rake_bb"] == 0.3
    query = {"workspace_id": 1, "chain": []}
    for extra in ({}, {"recipe": "session"}):
        resp = client.post("/api/reports/spot", json={**query, **extra}).json()
        stats = {s["id"]: s for s in resp["stats"]}
        assert resp["currency"] is None and resp["hands"] == 3
        assert stats["won"]["value"] is stats["rake"]["value"] is None
        assert stats["rake_bb100"]["value"] == pytest.approx(10)
        assert stats["rake_bb100"]["sample"] == 3
    for split in ("results", "positions", "month"):
        report = client.post("/api/reports/split", json={**query, "type": split}).json()
        assert report["currency"] is None
        assert sum(r["values"]["hands"] for r in report["rows"]) == 3
        for r in report["rows"]:
            assert r["values"]["won"] is r["values"]["won_ev"] is r["money"]["rake"] is None
            assert r["money"]["rake_bb"] == pytest.approx(r["values"]["hands"] * 0.1)
        if report["summary"]:
            assert report["summary"]["won"] is report["summary"]["rake"] is None

    for symbol, currency, won in [("$", "USD", -1), ("€", "EUR", 3), ("£", "GBP", -2.5)]:
        query["chain"] = [{"k": "stakes", "v": [f"{symbol}0.50/{symbol}1"]}]
        graph = client.get("/api/reports/graph", params={"chain": json.dumps(query["chain"])}).json()
        assert graph["currency"] == currency and graph["hands"] == 1
        p, = graph["points"]
        assert p["cumulative_usd"] == p["cumulative_ev_usd"] == won
        assert p["cumulative_rake_usd"] == 0.1
        report = client.post("/api/reports/split", json={**query, "type": "results"}).json()
        assert report["currency"] == currency
        r, = report["rows"]
        assert symbol in r["caption"] and r["values"]["won"] == won
        assert r["money"]["rake"] == 0.1


def test_separate_sessions(client):
    upload(client, separate=True)
    resp = client.get("/api/sessions").json()
    assert [(r["currency"], r["won"]) for r in resp["sessions"]] == [
        ("GBP", -2.5), ("EUR", 3), ("USD", -1)]
    summary = resp["summary"]
    assert summary["currency"] is summary["won"] is summary["won_ev"] is None
    assert summary["hands"] == 3 and summary["won_bb"] == summary["won_ev_bb"] == -0.5
    last = client.get("/api/reports/graph?last_n=1").json()
    assert last["currency"] == "GBP" and last["points"][-1]["cumulative_usd"] == -2.5


def test_player_and_legacy_totals(client):
    upload(client)
    players = client.get("/api/players?min_hands=1").json()["players"]
    player = next(p for p in players if p["username"] == "Button")
    assert player["currency"] is player["won_ev"] is player["won_from_hero"] is None
    card = client.get(f"/api/names/{player['id']}/card").json()
    assert card["hands_with_you"] == 3
    assert card["won_from_you"] is card["won_from_you_ci"] is None
    breakdown = client.get("/api/reports/breakdown").json()
    for name in ("by_position", "by_month", "by_stakes"):
        assert {r["currency"]: r["won_usd"] for r in breakdown[name]} == {
            "USD": -1, "EUR": 3, "GBP": -2.5}
    drops = client.get("/api/reports/cash-drop").json()["summary"]
    assert drops["currency"] is drops["total_paid_usd"] is drops["net_usd"] is None
