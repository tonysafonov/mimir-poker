"""Legacy clients cannot list or import an unsupported tracker database."""

import pytest
from fastapi.testclient import TestClient

from app.main import DataVersionMiddleware, app


@pytest.mark.parametrize("path", ["/api/import/tracker", "/api/import/tracker/databases"])
@pytest.mark.parametrize("software", ["pt4", "hm3"])
def test_tracker_routes_retired(path, software):
    client = TestClient(app)
    response = client.post(path, json={"software": software, "database": "example", "password": "secret"})
    assert response.status_code == 410
    assert ".txt" in response.json()["detail"]
    assert "secret" not in response.text
    assert client.post(path).status_code == 410
    assert path not in app.openapi()["paths"]
    assert not DataVersionMiddleware._writes("POST", path)


def test_access_log_redacts_a_password_query_param():
    import logging
    PASSWORD = "example-password"
    from app.main import RedactSecretsFilter
    rec = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
                            ("127.0.0.1:5", "GET", f"/api/import/tracker/databases?software=pt4&password={PASSWORD}&user=u",
                             "1.1", 405), None)
    assert RedactSecretsFilter().filter(rec)
    line = rec.getMessage()
    assert PASSWORD not in line and "password=***&user=u" in line
    assert logging.getLogger("uvicorn.access").filters  # installed at import
