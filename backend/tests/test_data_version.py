"""Durable data fingerprint (app/data_version.py, GET /api/data-version): every kind of change
moves it, reads don't, it survives a clean restart and changes after an unclean one."""

import re
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.api.import_hands as ih
import app.db as app_db
from app import data_generation, data_version
from app.api.import_hands import finalize_import, insert_parsed_hand, light_finalize
from app.main import app
from app.parsers import ggpoker

FIXTURES = Path(__file__).parent / "fixtures"
R1 = FIXTURES / "ggpoker" / "h2n_parity_r1.txt"


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _hands() -> list[str]:
    return [h.strip() for h in ggpoker.split_hands(R1.read_text()) if h.strip()]


def _insert(db, n=5, workspace_id=1):
    for h in _hands()[:n]:
        insert_parsed_hand(db, ggpoker.parse_hand_history(h), workspace_id=workspace_id)


def _v(client) -> str:
    r = client.get("/api/data-version")
    assert r.status_code == 200, r.text
    v = r.json()["version"]
    assert isinstance(v, str) and v
    return v


# ── reads ────────────────────────────────────────────────────────────────────────────────────

READS = [
    ("GET", "/api/health", None),
    ("GET", "/api/data-version", None),
    ("GET", "/api/workspaces", None),
    ("GET", "/api/general?workspace_id=1", None),
    ("GET", "/api/hands?workspace_id=1&page=1&per_page=50", None),
    ("GET", "/api/sessions?workspace_id=1", None),
    ("GET", "/api/stats/hero?workspace_id=1", None),
    ("GET", "/api/players?workspace_id=1", None),
    ("GET", "/api/app-settings", None),
    ("GET", "/api/config/game_types", None),
    ("GET", "/api/workspaces/1/heroes", None),
    ("GET", "/api/tag-defs", None),
    ("GET", "/api/identities?workspace_id=1", None),
    ("POST", "/api/reports/spot", {"workspace_id": 1, "chain": []}),
    ("POST", "/api/reports/split", {"workspace_id": 1, "chain": [], "type": "positions"}),
    ("POST", "/api/reports/preflop-range", {"workspace_id": 1, "chain": []}),
]


def test_reads_do_not_move_the_version(client, db):
    _insert(db, 20)
    finalize_import(db, workspace_id=1)
    before = _v(client)
    for method, url, body in READS:
        r = client.request(method, url, json=body)
        assert r.status_code < 500, (url, r.status_code, r.text)
    assert _v(client) == before


def _routes() -> list[tuple[str, str]]:
    """(METHOD, path) of every API route (from the OpenAPI schema: included routers are not
    plain APIRoute entries in app.routes)."""
    return sorted((m.upper(), path) for path, ops in app.openapi()["paths"].items() for m in ops)


def test_read_only_posts_are_real_post_routes():
    routes = set(_routes())
    assert {("POST", p) for p in data_version.READ_ONLY_POSTS} <= routes
    assert {("GET", p) for p in data_version.WRITING_GETS} <= routes


# ── writes ───────────────────────────────────────────────────────────────────────────────────

# Write routes the generic test below does not call: they start background work on the shared
# connection or need a real upload (each is covered by its own test)
_GENERIC_SKIP = {"/api/import/rebuild", "/api/shutdown", "/api/import/database"}


def _write_routes():
    return [(m, p) for m, p in _routes() if m not in ("GET", "HEAD", "OPTIONS")
            and p not in data_version.READ_ONLY_POSTS and p not in _GENERIC_SKIP]


def test_every_write_route_moves_the_version(client, db):
    """Any non-GET request moves it, whatever its status (a failed request may have written
    part of a change): the middleware covers routes added later without a per-route call."""
    routes = _write_routes()
    assert len(routes) > 30
    for method, path in routes:
        url = re.sub(r"\{[^}]+\}", "999999", path)
        before = _v(client)
        client.request(method, url, json={})
        assert _v(client) != before, (method, path)


def test_writing_get_moves_the_version(client, monkeypatch):
    """No GET writes today (the colour marker id counter is retired); one listed in WRITING_GETS
    moves the version like a write, a plain GET does not."""
    before = _v(client)
    assert client.get("/api/config/game_types").status_code == 200
    assert _v(client) == before
    monkeypatch.setattr(data_version, "WRITING_GETS", frozenset({"/api/config/game_types"}))
    assert client.get("/api/config/game_types").status_code == 200
    assert _v(client) != before


@pytest.mark.parametrize("method,url,body", [
    ("PATCH", "/api/app-settings", {"day_start_hour": 5}),
    ("PATCH", "/api/app-settings", {"numeric_date_format": True}),
    ("PUT", "/api/workspaces/1/heroes/manual", {"site": "GG", "usernames": ["Villain"]}),
    ("PATCH", "/api/workspaces/1/heroes", {"auto_detect": False}),
    ("POST", "/api/identities", {"display_name": "Reg"}),
    ("POST", "/api/tag-defs", {"name": "Bluff"}),
    ("POST", "/api/workspaces", {"name": "Second"}),
    ("PATCH", "/api/workspaces/1", {"name": "Main"}),
    ("POST", "/api/workspaces/1/checkpoints", {"name": "cp"}),
])
def test_settings_changes_move_the_version(client, db, method, url, body):
    _insert(db, 5)
    before = _v(client)
    r = client.request(method, url, json=body)
    assert r.status_code < 400, r.text
    assert _v(client) != before


def test_config_section_write_moves_the_version(client):
    cur = client.get("/api/config/game_types").json()["value"]
    before = _v(client)
    assert client.put("/api/config/game_types", json=cur).status_code == 200
    assert _v(client) != before


def test_hand_mark_and_note_move_the_version(client, db):
    _insert(db, 5)
    hand_id = db.execute("SELECT id FROM hands LIMIT 1").fetchone()[0]
    before = _v(client)
    assert client.put(f"/api/hands/{hand_id}/mark?workspace_id=1", json={}).status_code == 200
    mid = _v(client)
    assert mid != before
    assert client.put(f"/api/hands/{hand_id}/note?workspace_id=1", json={"note": "x"}).status_code == 200
    assert _v(client) != mid


def test_import_moves_the_version(client):
    before = _v(client)
    r = client.post("/api/import/files/stream",
                    files=[("files", ("hh.txt", R1.read_text().encode(), "text/plain"))])
    assert r.status_code == 200
    assert _v(client) != before


def test_hands_committed_move_the_version_before_any_bump(client, db):
    """New hands change it at their commit (counts), before the bump that follows."""
    before = _v(client)
    _insert(db, 3)
    assert _v(client) != before


def test_finalize_and_auto_import_tail_move_the_version(client, db):
    _insert(db, 5)
    v1 = _v(client)
    finalize_import(db, workspace_id=1)         # derived data: bump_derived
    v2 = _v(client)
    assert v2 != v1
    light_finalize(db, 1, hand_ids=[])          # heroes, then the append bump
    v3 = _v(client)
    assert v3 != v2
    data_generation.bump()
    assert _v(client) != v3


def test_clear_draws_a_new_identity(client, db):
    _insert(db, 5)
    before = client.get("/api/data-version").json()
    assert client.post("/api/import/clear?workspace_id=1").status_code == 200
    after = client.get("/api/data-version").json()
    assert after["db_id"] != before["db_id"]


def test_stat_version_and_app_version_are_part_of_it(client, monkeypatch):
    before = _v(client)
    monkeypatch.setattr(app_db, "STAT_VERSION", app_db.STAT_VERSION + 1)
    bumped = _v(client)
    assert bumped != before
    monkeypatch.setattr(app_db, "STAT_VERSION", app_db.STAT_VERSION - 1)
    assert _v(client) == before
    monkeypatch.setattr(data_version, "_app_version", "99.0.0")
    assert _v(client) != before


def test_app_version_is_the_root_package_json_version(monkeypatch):
    """One place holds the version (the root package.json); the API's version reads it."""
    import json
    from pathlib import Path
    from app.main import app
    pkg = json.loads((Path(__file__).resolve().parents[2] / "package.json").read_text())["version"]
    monkeypatch.delenv("OHM_APP_VERSION", raising=False)
    monkeypatch.setattr(data_version, "_app_version", None)
    assert data_version.app_version() == pkg
    assert app.version == pkg


def test_no_version_while_rebuilding(client, monkeypatch):
    monkeypatch.setitem(app_db._rebuild_status, "active", True)
    assert client.get("/api/data-version").json() == {"version": None}


# ── restarts, restore ────────────────────────────────────────────────────────────────────────

@pytest.fixture
def file_db(tmp_path, monkeypatch):
    db_path = tmp_path / "poker.duckdb"
    monkeypatch.setattr(app_db, "DB_PATH", db_path)
    monkeypatch.setattr(ih, "DB_PATH", db_path)
    monkeypatch.setattr(app_db, "_conn", None)
    ih.reset_import_cache()
    yield db_path
    app_db.close_db()


def _fp():
    return data_version.fingerprint(app_db.get_read_cursor())


def test_clean_restart_keeps_the_version(file_db):
    db = app_db.get_db()
    _insert(db, 5)
    data_version.note_change()
    data_version.note_change()
    before = _fp()
    app_db.close_db()
    app_db.get_db()
    assert _fp() == before
    # Unchanged across a second clean restart too
    app_db.close_db()
    app_db.get_db()
    assert _fp() == before
    data_version.note_change()
    assert _fp()["version"] != before["version"]


def test_unclean_restart_draws_a_new_identity(file_db):
    db = app_db.get_db()
    _insert(db, 5)
    before = _fp()
    # Crash: the connection goes away without close_db
    conn = app_db._conn
    app_db._conn = None
    conn.close()
    app_db.get_db()
    after = _fp()
    assert after["db_id"] != before["db_id"]
    assert after["version"] != before["version"]


def test_a_file_copied_back_never_matches(file_db, tmp_path):
    """A backup copied over the file between runs (sidecar of a later run) gets a new identity:
    two different states never share a fingerprint."""
    import shutil
    app_db.get_db()
    app_db.close_db()
    copy = tmp_path / "copy.duckdb"
    shutil.copy2(file_db, copy)
    app_db.get_db()
    before = _fp()
    data_version.note_change()
    app_db.close_db()
    shutil.copy2(copy, file_db)
    app_db.get_db()
    after = _fp()
    assert after["db_id"] != before["db_id"]


def test_same_base_two_runs_never_share_a_revision():
    """The per-run nonce: the same number of changes from the same base differs between runs."""
    revs = []
    for _ in range(2):
        with data_version._lock:
            data_version._base_counter, data_version._base_token = 5, "abc"
            data_version._nonce, data_version._changes = data_version._new_token(), 1
            revs.append(data_version._revision_locked())
    assert revs[0].split("-")[0] == revs[1].split("-")[0] == "6"
    assert revs[0] != revs[1]


def test_close_writes_nothing_to_the_database(file_db):
    """close_db's CHECKPOINT must keep working with read cursors open (the export copies the
    file right after it)."""
    db = app_db.get_db()
    _insert(db, 3)
    db.execute("CHECKPOINT")
    cur = db.cursor()
    cur.execute("SELECT COUNT(*) FROM hands").fetchone()
    data_version.note_change()
    data_version.on_close(db)
    db.execute("CHECKPOINT")   # raises if on_close wrote: a write transaction since the cursor's
    cur.close()


def test_restore_draws_a_new_identity(file_db, tmp_path):
    db = app_db.get_db()
    _insert(db, 5)
    before = _fp()
    client = TestClient(app)
    backup = client.get("/api/import/export")
    assert backup.status_code == 200
    assert _fp() == before   # export closes and reopens: nothing changed
    r = client.post("/api/import/database",
                    files=[("file", ("b.duckdb", backup.content, "application/octet-stream"))])
    assert r.status_code == 200, r.text
    after = _fp()
    assert after["hands"] == before["hands"]
    assert after["db_id"] != before["db_id"]


def test_fingerprint_is_cheap(client, db):
    _insert(db, 50)
    cur = app_db.get_read_cursor()
    data_version.fingerprint(cur)
    t0 = time.perf_counter()
    for _ in range(20):
        data_version.fingerprint(cur)
    assert (time.perf_counter() - t0) / 20 < 0.02
