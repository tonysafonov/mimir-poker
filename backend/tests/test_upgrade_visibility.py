"""Old category numbers must not leak into reports during a version change."""
import pytest
from fastapi.testclient import TestClient

from app import db as app_db
from app.main import app


@pytest.mark.parametrize("active", [True, False])
def test_old_buckets_inaccessible_until_successful_rebuild(db, monkeypatch, active):
    monkeypatch.setattr(app_db, "_conn", db)
    monkeypatch.setitem(app_db._rebuild_status, "incompatible", True)
    monkeypatch.setitem(app_db._rebuild_status, "active", active)
    monkeypatch.setitem(app_db._rebuild_status, "error", None if active else "Upgrade failed")
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/general").status_code == 503
    assert client.post("/api/reports/spot", json={}).status_code == 503
    assert client.get("/api/opponents/field").status_code == 503
    monkeypatch.setitem(app_db._rebuild_status, "incompatible", False)
    monkeypatch.setitem(app_db._rebuild_status, "active", False)
    assert client.get("/api/general").status_code == 200
