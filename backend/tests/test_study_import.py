"""Exercise real ingestion paths. Uploaded copies of the demo never become trusted."""

from io import BytesIO
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import auto_import, study_sample
from app.api import import_hands
from app.main import app
from app.study import StudyScope, study_sources
from tests.test_auto_import import _enable, _idle
from tests.test_h2n_import import _stream, _write_h2n_db
from tests.test_storage_format import _app_db

BASE = "/api/study/v1"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _scope(client):
    options = client.get(f"{BASE}/options?workspace_id=1").json()
    assert options["sample_scope"] is None
    assert len(options["options"]) == 1
    option = options["options"][0]
    assert option["username"] == study_sample.HERO
    return StudyScope(workspace_id=1, player_id=option["player_id"], site_id=option["site_id"],
                      stakes=option["stakes"], **study_sample.PERIODS)


def _upload(client, name, contents, path="import/files"):
    return client.post(f"/api/{path}", files={"files": (name, contents)})


def test_paths_duplicates_rebuild_and_money(client, db, tmp_path):
    samples = study_sample.sample_hands()
    texts = [samples[i][1] for i in (0, 6, 7, 50, 55)]
    # Real files can have the same content, name, IDs and room as the built-in example.
    assert _upload(client, "study_sample.txt", texts[0]).json()["imported"] == 1
    archive = BytesIO()
    with ZipFile(archive, "w") as z:
        z.writestr("Пример/раздачи.txt", "\n\n".join(texts[:2]))
    result = _stream(_upload(client, "Пример.zip", archive.getvalue(), "import/files/stream"))[-1]
    assert (result["imported"], result["duplicates"]) == (1, 1)

    path = _write_h2n_db(tmp_path / "База с пробелами", texts[1:3])
    result = _stream(client.post("/api/import/h2n", json={"path": str(path)}))[-1]
    assert (result["imported"], result["duplicates"]) == (1, 1)
    assert _upload(client, "пример.txt", texts[3], "marked-hands/import").json()["imported"] == 1

    folder = tmp_path / "Папка с пробелами"
    folder.mkdir()
    file = folder / "стол.txt"
    file.write_text("\n\n\n".join(texts) + "\n\n\n", encoding="utf-8")
    auto_import.reset_state()
    try:
        _enable(db, folder)
        assert auto_import.tick(_idle(file)) == 1
        assert auto_import.tick(_idle(file) + 1) == 0
    finally:
        auto_import.reset_state()

    scope = _scope(client)
    expected = ["upload", "upload", "h2n", "marked", "auto"]
    assert study_sources(db, scope) == set(expected)
    assert _upload(client, "study_sample.txt", "\n\n".join(texts)).json()["duplicates"] == 5
    assert client.post(f"{BASE}/sample?workspace_id=1").status_code == 409

    def snapshot():
        rows = db.execute("""
            SELECT h.id, h.import_source, hp.won, hp.won_bb FROM hands h
            JOIN hand_players hp ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
            WHERE h.workspace_id = 1 AND hp.player_id = ? ORDER BY h.id
        """, [scope.player_id]).fetchall()
        assert [r[1] for r in rows] == expected
        # $1 blind, folding loses one blind, the raise wins the opener and dead SB.
        assert [r[2] for r in rows] == [-1, 3, -2.5, -1, 2.5]
        assert all(won == bb for _, _, won, bb in rows)
        assert db.execute("""
            SELECT SUM(won) FROM hand_players WHERE workspace_id = 1 GROUP BY hand_id
        """).fetchall() == [(0,)] * 5
        return rows

    before = snapshot()
    import_hands._run_rebuild_sync(db)
    assert snapshot() == before
    assert study_sources(db, scope) == set(expected)
    report = client.post(f"{BASE}/compare", json={"scope": scope.model_dump(), "metric": "bb_vs_steal.fold"})
    assert report.json()["rows"][-1]["A"]["opps"] == 5


def test_backup_preserves_local_review_but_cannot_grant_access(monkeypatch, tmp_path):
    db = _app_db(monkeypatch, tmp_path / "poker.duckdb")
    client = TestClient(app)
    try:
        r = client.post(f"{BASE}/sample?workspace_id=1")
        assert r.status_code == 200, r.text
        scope = StudyScope.model_validate(r.json()["scope"])
        before = client.get("/api/data-version").json()
        assert study_sources(db, scope) == {"study_sample"}
        backup = client.get("/api/import/export")
        assert backup.status_code == 200
        app_db.close_db()
        assert client.get(f"{BASE}/options?workspace_id=1").json()["sample_scope"] == scope.model_dump()
        r = client.post("/api/import/database", files={"file": ("backup.duckdb", backup.content)})
        assert r.status_code == 200, r.text
        assert client.get("/api/data-version").json()["db_id"] != before["db_id"]
        assert study_sources(app_db.get_db(), scope) == {"restored"}
        assert _scope(client) == scope
        report = client.post(f"{BASE}/compare", json={"scope": scope.model_dump(), "metric": "bb_vs_steal.fold"})
        assert report.json()["rows"][-1]["B"]["hits"] == 110
    finally:
        app_db.close_db()


def test_same_pokerstars_limit_is_separate_by_currency(client, db):
    usd, eur, gbp = [study_sample.sample_hands()[i][1] for i in (0, 6, 7)]
    eur = eur.replace("$", "€").replace("USD", "EUR")
    gbp = gbp.replace("$", "£").replace("USD", "GBP").replace("£0.50/£1", "GBP0.50/GBP1")
    assert _upload(client, "limits.txt", "\n\n".join([usd, eur, gbp])).json()["imported"] == 3
    expected = {"$0.50/$1", "€0.50/€1", "£0.50/£1"}

    def verify():
        options = client.get(f"{BASE}/options?workspace_id=1").json()["options"]
        assert {o["stakes"] for o in options} == expected
        rows = client.get("/api/money/hero?workspace_id=1").json()["rows"]
        assert {r["currency"]: (r["hands"], r["won"]) for r in rows} == {
            "USD": (1, -1), "EUR": (1, 3), "GBP": (1, -2.5)}
        for o in options:
            scope = StudyScope(workspace_id=1, player_id=o["player_id"], site_id=o["site_id"],
                               stakes=o["stakes"], **study_sample.PERIODS)
            result = client.post(f"{BASE}/compare", json={
                "scope": scope.model_dump(), "metric": "bb_vs_steal.fold",
            })
            assert result.json()["rows"][-1]["A"]["opps"] == 1

    verify()
    # Simulate the previous normalized cash stake, even on untouched databases.
    db.execute("UPDATE hands SET stakes = '$0.50/$1'")
    db.execute("DELETE FROM settings WHERE key = 'ps_cash_stakes_currency_v1'")
    db.execute("INSERT OR REPLACE INTO settings VALUES ('data_version.session', 'old')")
    app_db.init_schema(db)
    assert not db.execute("SELECT 1 FROM settings WHERE key = 'data_version.session'").fetchone()
    assert db.execute("SELECT COUNT(*) FROM hands WHERE stakes = '$0.50/$1'").fetchone() == (1,)
    assert {s for s, in db.execute("SELECT stakes FROM hands").fetchall()} == expected
    app_db.init_schema(db)
    import_hands._run_rebuild_sync(db)
    verify()


def test_restore_revokes_direct_upload_status(monkeypatch, tmp_path):
    db = _app_db(monkeypatch, tmp_path / "poker.duckdb")
    client = TestClient(app)
    try:
        body = "\n\n".join(t for _, t in study_sample.sample_hands()[:30])
        assert _upload(client, "own.txt", body).json()["imported"] == 30
        scope = _scope(client)
        assert study_sources(db, scope) == {"upload"}
        archive = client.get("/api/import/export")
        archive.raise_for_status()
        restored = client.post("/api/import/database", files={"file": ("copy.duckdb", archive.content)})
        restored.raise_for_status()
        assert study_sources(app_db.get_db(), scope) == {"restored"}
        assert _scope(client) == scope
    finally:
        app_db.close_db()
