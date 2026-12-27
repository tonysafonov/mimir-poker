"""Loopback alone is insufficient for the desktop database."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.local_access import LocalAccess


def client(desktop=True):
    app = FastAPI()

    @app.api_route("/api/probe", methods=["GET", "POST"])
    async def probe():
        return {"ok": True}

    return TestClient(LocalAccess(app, "4545" if desktop else None, "local-key"),
                      base_url="http://127.0.0.1:4545", client=("127.0.0.1", 50000))


@pytest.mark.parametrize("path", ["/api/probe", "/docs", "/openapi.json", "/api/health", "/"])
def test_session_required_before_routing(path):
    c = client()
    assert c.get(path).status_code == 403
    assert c.post(path, headers={"X-OHM-Session": "wrong"}).status_code == 403


def test_desktop_checks_destination_and_origin():
    c = client()
    key = {"X-OHM-Session": "local-key"}
    assert c.get("/api/probe", headers=key).status_code == 200
    assert c.post("/api/probe", headers={**key, "Origin": "app://ohm"}).status_code == 200
    for extra in ({"Host": "other.invalid"}, {"Origin": "null"}, {"Origin": "http://localhost:4242"}):
        assert c.get("/api/probe", headers={**key, **extra}).status_code == 403
    with pytest.raises(RuntimeError):
        LocalAccess(None, "4545")


def test_development_proxy():
    c = client(False)
    key = {"X-OHM-Session": "local-key"}
    assert c.get("/api/probe").status_code == 403
    assert c.get("/api/probe", headers={**key, "Origin": "http://localhost:4242"}).is_success
    assert c.get("/api/probe", headers={**key, "Origin": "https://other.invalid"}).status_code == 403
    assert c.get("/api/probe", headers={**key, "Host": "other.invalid"}).status_code == 403
