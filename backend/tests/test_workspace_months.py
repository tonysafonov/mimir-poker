"""GET /api/workspaces/{id}/months: hands per month of a database, cash and tournament apart
(the Data screen's strip; contract WorkspaceMonths in frontend/src/lib/databases/months.ts)."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import insert_parsed_hand
from app.main import app
from app.parsers.ggpoker import parse_hand_history as parse_gg

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _gg_hands(db, workspace_id=1):
    text = (FIXTURES / "ggpoker" / "sample.txt").read_text()
    for hand in [h.strip() for h in text.split("\n\n\n") if h.strip()]:
        insert_parsed_hand(db, parse_gg(hand), workspace_id=workspace_id)
    return [r[0] for r in db.execute("SELECT id FROM hands WHERE workspace_id = ? ORDER BY id", [workspace_id]).fetchall()]


def test_months_count_cash_and_tournament_apart_and_skip_empty_months(db, client):
    ids = _gg_hands(db)
    assert len(ids) >= 3
    # One hand in January (a tournament), the rest in March; February has none
    db.execute("UPDATE hands SET played_at = TIMESTAMP '2026-03-10 12:00:00' WHERE workspace_id = 1")
    db.execute(
        "UPDATE hands SET played_at = TIMESTAMP '2026-01-31 23:59:00', session_type = 'tournament' WHERE id = ?", [ids[0]]
    )
    # NULL session type reads as cash
    db.execute("UPDATE hands SET session_type = NULL WHERE id = ?", [ids[1]])
    r = client.get("/api/workspaces/1/months")
    assert r.status_code == 200
    assert r.json() == {"months": [
        {"month": "2026-01", "cash": 0, "tournament": 1},
        {"month": "2026-03", "cash": len(ids) - 1, "tournament": 0},
    ]}


def test_months_are_per_database(db, client):
    db.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Other')")
    _gg_hands(db, workspace_id=1)
    assert client.get("/api/workspaces/2/months").json() == {"months": []}


def test_unknown_database_is_404(client):
    assert client.get("/api/workspaces/99/months").status_code == 404
