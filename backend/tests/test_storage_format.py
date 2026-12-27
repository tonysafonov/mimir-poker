"""The one-time conversion of a DuckDB 1.x database file to the 2.0 storage format
(app/storage_format.py), the backups it keeps, and backup/restore on DuckDB 2.0."""

import os
import subprocess
import sys
import textwrap
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.api.import_hands as ih
import app.db as app_db
from app import storage_format as sf
from app.api.import_hands import insert_parsed_hand
from app.db import init_schema
from app.main import app
from app.parsers.ggpoker import parse_hand_history

BACKEND = Path(__file__).resolve().parent.parent
FIXTURES = Path(__file__).parent / "fixtures" / "ggpoker"
V2 = sf.RUNTIME_MAJOR >= 2
needs_v2 = pytest.mark.skipif(not V2, reason="the conversion needs DuckDB 2.0")


def _sample_hands() -> list[str]:
    text = (FIXTURES / "sample.txt").read_text()
    return [h.strip() for h in text.split("\n\n\n") if h.strip()]


def _make_old_db(path: Path) -> None:
    """An app database (schema + the sample hands) in the 1.x storage format (what OHM on
    DuckDB 1.5 wrote; 2.0 can still write it when asked to)."""
    ih.reset_import_cache()
    src = duckdb.connect()
    init_schema(src)
    for hand in _sample_hands():
        insert_parsed_hand(src, parse_hand_history(hand))
    src.execute(f"ATTACH '{path}' AS old (STORAGE_VERSION 'v1.0.0')")
    src.execute("COPY FROM DATABASE memory TO old")
    src.execute("DETACH old")
    src.close()
    ih.reset_import_cache()


def _snapshot(path: Path) -> dict[str, list]:
    """Every row of every table (sorted), opened read-only."""
    con = duckdb.connect(str(path), read_only=True)
    try:
        tables = [r[0] for r in con.execute(
            "SELECT table_name FROM duckdb_tables() ORDER BY 1").fetchall()]
        return {t: _rows(con, t) for t in tables}
    finally:
        con.close()


def _rows(con, table: str) -> list[str]:
    """Rows of `table`, sorted. The data fingerprint's `data_version.*` settings are left out: a
    restore draws a new file identity on purpose (app/data_version.py)."""
    where = " WHERE key NOT LIKE 'data_version.%'" if table == "settings" else ""
    return sorted(map(repr, con.execute(f'SELECT * FROM "{table}"{where}').fetchall()))


def _version(path: Path) -> str:
    return sf.storage_version(path)


def _leftovers(folder: Path) -> list[str]:
    return sorted(p.name for p in folder.iterdir()
                  if p.name.endswith((".v2tmp", ".v2ready", ".wal", ".spill")))


@pytest.fixture
def old_db(tmp_path):
    if not V2:
        pytest.skip("building a 1.x-format file from the tests needs DuckDB 2.0")
    p = tmp_path / "poker.duckdb"
    _make_old_db(p)
    assert _version(p).startswith("v1.")
    return p


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch):
    monkeypatch.setattr(sf, "_skipped", None)
    monkeypatch.setattr(sf, "_step_hook", lambda step: None)
    # `with TestClient(app)` runs the shutdown handler, which sets the app-wide shutdown flag
    import threading
    monkeypatch.setattr(app_db, "_shutdown_event", threading.Event())
    yield
    sf.clear_pending()


# ── conversion ───────────────────────────────────────────────────────

@needs_v2
def test_old_file_is_converted_and_kept_as_backup(old_db):
    before = _snapshot(old_db)
    assert sf.needs_conversion(old_db)

    assert sf.convert_if_needed(old_db) is True

    assert _version(old_db).startswith("v2.")
    assert _snapshot(old_db) == before
    backups = sf.list_backups(old_db)
    assert len(backups) == 1 and backups[0]["name"].startswith("poker.duckdb.v1-")
    bak = old_db.parent / backups[0]["name"]
    assert _version(bak).startswith("v1.")
    assert _snapshot(bak) == before
    assert _leftovers(old_db.parent) == []
    assert not sf.needs_conversion(old_db)
    assert sf.convert_if_needed(old_db) is False   # once
    assert sf.skipped() is None


@needs_v2
def test_converted_db_opens_in_the_app(old_db, monkeypatch):
    before = _snapshot(old_db)
    monkeypatch.setattr(app_db, "DB_PATH", old_db)
    monkeypatch.setattr(app_db, "_conn", None)
    try:
        db = app_db.get_db()
        assert db.execute("SELECT count(*) FROM hands").fetchone()[0] == len(before["hands"])
        # sequences continue after the copied rows (init_schema re-syncs them)
        n = db.execute("SELECT max(id) FROM hand_players").fetchone()[0]
        assert db.execute("SELECT nextval('seq_hand_players')").fetchone()[0] > n
    finally:
        app_db.close_db()
    assert _version(old_db).startswith("v2.")


@needs_v2
def test_pending_wal_is_replayed_into_both_files(old_db):
    # Rows only in the WAL (no checkpoint), as after a crash of a 1.x OHM
    script = textwrap.dedent("""
        import duckdb, os, sys
        c = duckdb.connect(sys.argv[1])
        c.execute("SET checkpoint_threshold = '10GB'")
        c.execute("INSERT INTO settings VALUES ('wal_only', 'yes')")
        c.execute("DELETE FROM board_cards WHERE board_number = 1 AND street = 'river'")
        os._exit(0)
    """)
    subprocess.run([sys.executable, "-c", script, str(old_db)], check=True)
    wal = old_db.with_name(old_db.name + ".wal")
    assert wal.exists()

    assert sf.convert_if_needed(old_db) is True

    after = _snapshot(old_db)
    assert "('wal_only', 'yes')" in after["settings"]
    assert not any("'river'" in r for r in after["board_cards"])
    bak = old_db.parent / sf.list_backups(old_db)[0]["name"]
    assert _snapshot(bak) == after          # the backup is self-contained: no WAL next to it
    assert not bak.with_name(bak.name + ".wal").exists()
    assert not wal.exists()
    assert _leftovers(old_db.parent) == []


@needs_v2
def test_not_enough_disk_skips_and_retries_next_start(old_db, monkeypatch):
    before = _snapshot(old_db)
    monkeypatch.setattr(sf, "_free_bytes", lambda folder: 1000)

    assert sf.convert_if_needed(old_db) is False

    skipped = sf.skipped()
    assert skipped["reason"] == "disk" and skipped["needed_bytes"] > skipped["free_bytes"]
    assert _version(old_db).startswith("v1.")
    assert _snapshot(old_db) == before
    assert sf.list_backups(old_db) == [] and _leftovers(old_db.parent) == []
    assert sf.needs_conversion(old_db)        # tried again on the next start

    monkeypatch.setattr(sf, "_free_bytes", lambda folder: 1 << 50)
    assert sf.convert_if_needed(old_db) is True
    assert sf.skipped() is None


@needs_v2
def test_health_reports_a_skipped_conversion(old_db, monkeypatch):
    monkeypatch.setattr(sf, "_free_bytes", lambda folder: 0)
    monkeypatch.setattr(app_db, "DB_PATH", old_db)
    monkeypatch.setattr(app_db, "_conn", None)
    try:
        with TestClient(app) as client:
            for _ in range(200):
                h = client.get("/api/health").json()
                if not h.get("upgrading_storage"):
                    break
            assert h["hands"] > 0
            assert h["storage_upgrade_skipped"]["reason"] == "disk"
    finally:
        app_db.close_db()
    assert _version(old_db).startswith("v1.")


@needs_v2
def test_a_failed_copy_keeps_the_old_file(old_db, monkeypatch):
    before = _snapshot(old_db)

    def boom(con):
        raise sf.ConversionError("row count of x differs")
    monkeypatch.setattr(sf, "_verify", boom)

    assert sf.convert_if_needed(old_db) is False
    assert sf.skipped()["reason"] == "error"
    assert _snapshot(old_db) == before and _version(old_db).startswith("v1.")
    assert _leftovers(old_db.parent) == [] and sf.list_backups(old_db) == []


@needs_v2
def test_a_failed_swap_puts_the_old_file_back(old_db, monkeypatch):
    before = _snapshot(old_db)
    real_replace = os.replace

    def replace(src, dst):
        if str(src).endswith(".v2ready"):
            raise PermissionError("file in use")
        return real_replace(src, dst)
    monkeypatch.setattr(sf.os, "replace", replace)

    assert sf.convert_if_needed(old_db) is False
    assert sf.skipped()["reason"] == "error"
    assert _version(old_db).startswith("v1.") and _snapshot(old_db) == before
    assert sf.list_backups(old_db) == [] and _leftovers(old_db.parent) == []


_KILL_AT = textwrap.dedent("""
    import os, sys
    from pathlib import Path
    from app import storage_format as sf
    step = sys.argv[2]
    def hook(name):
        if name == step:
            os._exit(17)
    sf._step_hook = hook
    sf.convert_if_needed(Path(sys.argv[1]))
    os._exit(0)
""")


@needs_v2
@pytest.mark.parametrize("step,files", [
    ("copied", {"poker.duckdb", "poker.duckdb.v2tmp"}),       # copy written, not verified-renamed
    ("ready", {"poker.duckdb", "poker.duckdb.v2ready"}),      # verified, old file not moved yet
    ("moved", {"bak", "poker.duckdb.v2ready"}),               # old file moved, new not in place
    ("done", {"bak", "poker.duckdb"}),
])
def test_a_kill_at_any_step_loses_nothing(old_db, step, files):
    before = _snapshot(old_db)
    r = subprocess.run([sys.executable, "-c", _KILL_AT, str(old_db), step], cwd=BACKEND)
    assert r.returncode == 17
    present = {"bak" if ".v1-" in p.name else p.name for p in old_db.parent.iterdir()}
    assert present == files
    if "poker.duckdb" in present and "bak" not in present:
        assert _snapshot(old_db) == before      # the old file is untouched

    # The next start finishes (or redoes) the conversion
    sf.convert_if_needed(old_db)
    assert _version(old_db).startswith("v2.")
    assert _snapshot(old_db) == before
    backups = sf.list_backups(old_db)
    assert len(backups) == 1
    assert _snapshot(old_db.parent / backups[0]["name"]) == before
    assert _leftovers(old_db.parent) == []


@needs_v2
def test_startup_converts_on_a_thread_and_health_shows_progress(old_db, monkeypatch):
    import threading
    before = _snapshot(old_db)
    gate = threading.Event()
    seen = threading.Event()

    def hook(step):
        if step == "copied":
            seen.set()
            gate.wait(10)
    import app.api.config as cfg
    monkeypatch.setattr(sf, "_step_hook", hook)
    monkeypatch.setattr(cfg, "DB_PATH", old_db)
    monkeypatch.setattr(app_db, "DB_PATH", old_db)
    monkeypatch.setattr(app_db, "_conn", None)
    try:
        with TestClient(app) as client:
            assert seen.wait(30)
            h = client.get("/api/health").json()
            assert h["upgrading_storage"] is True
            assert h["hands"] == len(before["hands"])
            assert h["storage_upgrade_progress"]["total"] > 0
            gate.set()
            for _ in range(300):
                h = client.get("/api/health").json()
                if not h.get("upgrading_storage"):
                    break
            assert h["hands"] == len(before["hands"]) and "storage_upgrade_skipped" not in h
            info = client.get("/api/system/info").json()
            assert [b["name"] for b in info["storage_backups"]] == [
                b["name"] for b in sf.list_backups(old_db)]
    finally:
        gate.set()
        app_db.close_db()
    assert _version(old_db).startswith("v2.")


# ── backups in Databases ─────────────────────────────────────────────

@needs_v2
def test_storage_backup_list_and_delete(old_db, monkeypatch):
    import app.api.config as cfg
    sf.convert_if_needed(old_db)
    monkeypatch.setattr(cfg, "DB_PATH", old_db)
    client = TestClient(app)
    info = client.get("/api/system/info").json()
    (bak,) = info["storage_backups"]
    assert bak["size_bytes"] > 0

    for bad in ("poker.duckdb", "poker.duckdb.bak", "..%2Fpoker.duckdb", "x.v1-20260101.bak"):
        assert client.delete(f"/api/system/storage-backups/{bad}").status_code == 404
    assert old_db.exists()

    resp = client.delete(f"/api/system/storage-backups/{bak['name']}")
    assert resp.status_code == 200 and resp.json()["storage_backups"] == []
    assert not (old_db.parent / bak["name"]).exists()
    assert client.get("/api/system/info").json()["storage_backups"] == []


def test_backup_names_never_collide(tmp_path):
    p = tmp_path / "poker.duckdb"
    first = sf._backup_name(p)
    first.write_bytes(b"x")
    second = sf._backup_name(p)
    assert second != first and sf.backup_pattern(p).fullmatch(second.name)


# ── export / restore ─────────────────────────────────────────────────

def _app_db(monkeypatch, path: Path):
    monkeypatch.setattr(app_db, "DB_PATH", path)
    monkeypatch.setattr(ih, "DB_PATH", path)
    monkeypatch.setattr(app_db, "_conn", None)
    ih.reset_import_cache()
    return app_db.get_db()


def test_export_restore_round_trip(tmp_path, monkeypatch):
    db_path = tmp_path / "poker.duckdb"
    db = _app_db(monkeypatch, db_path)
    try:
        for hand in _sample_hands():
            insert_parsed_hand(db, parse_hand_history(hand))
        db.execute("DELETE FROM hands WHERE id = (SELECT min(id) FROM hands)")
        before = _snapshot_conn(db)
        client = TestClient(app)

        resp = client.get("/api/import/export")
        assert resp.status_code == 200
        out = tmp_path / "backup.duckdb"
        out.write_bytes(resp.content)
        assert _snapshot(out) == before
        if V2:
            assert _version(out).startswith("v2.")
            assert app_db._conn is db           # the live connection stayed open

        # change the DB, then restore the backup
        app_db.get_db().execute("DELETE FROM hand_players")
        with open(out, "rb") as f:
            resp = client.post("/api/import/database", files={"file": ("b.duckdb", f)})
        assert resp.status_code == 200, resp.text
        assert _snapshot_conn(app_db.get_db()) == before
        assert sf.list_backups(db_path) == []   # nothing to convert
    finally:
        app_db.close_db()


def _snapshot_conn(con) -> dict[str, list]:
    tables = [r[0] for r in con.execute(
        "SELECT table_name FROM duckdb_tables() WHERE database_name = current_database() "
        "ORDER BY 1").fetchall()]
    return {t: _rows(con, t) for t in tables}


@needs_v2
def test_restoring_an_old_format_backup_converts_it(tmp_path, monkeypatch):
    old = tmp_path / "old-backup.duckdb"
    _make_old_db(old)
    expected = _snapshot(old)
    db_path = tmp_path / "data" / "poker.duckdb"
    db_path.parent.mkdir()
    _app_db(monkeypatch, db_path)
    try:
        with open(old, "rb") as f:
            resp = TestClient(app).post("/api/import/database", files={"file": ("old.duckdb", f)})
        assert resp.status_code == 200, resp.text
        assert resp.json()["hands"] == len(expected["hands"])
        got = _snapshot_conn(app_db.get_db())
        assert {t: got[t] for t in expected} == expected
    finally:
        app_db.close_db()
    assert _version(db_path).startswith("v2.")
    (bak,) = sf.list_backups(db_path)
    assert _version(db_path.parent / bak["name"]).startswith("v1.")


# ── DuckDB 1.x runtime: a no-op ──────────────────────────────────────

@pytest.mark.skipif(V2, reason="DuckDB 1.x only")
def test_no_conversion_on_duckdb_1(tmp_path):
    p = tmp_path / "poker.duckdb"
    duckdb.connect(str(p)).close()
    assert not sf.needs_conversion(p)
    assert sf.convert_if_needed(p) is False
    assert sorted(x.name for x in tmp_path.iterdir()) == ["poker.duckdb"]



@pytest.mark.parametrize("failure", ["space", "rename", "init", "identity", "commit"])
def test_restore_failure_keeps_live_data_and_previous_backup(tmp_path, monkeypatch, failure):
    from app import data_version

    path = tmp_path / "poker.duckdb"
    db = _app_db(monkeypatch, path)
    client = TestClient(app)
    try:
        upload = client.get("/api/import/export").content
        db.execute("INSERT INTO settings VALUES ('only_live', 'kept')")
        before = _snapshot_conn(db)
        previous = tmp_path / "poker.duckdb.bak"
        previous.write_bytes(b"previous backup")
        if failure == "space":
            usage = ih.shutil.disk_usage(tmp_path)
            monkeypatch.setattr(ih.shutil, "disk_usage", lambda _: usage._replace(free=0))
        elif failure in ("rename", "commit"):
            replace = os.replace

            def fail_rename(src, dst):
                if ((failure == "rename" and Path(src).name.startswith("restore-"))
                        or (failure == "commit" and Path(dst) == previous)):
                    raise OSError("No space left")
                replace(src, dst)

            monkeypatch.setattr(os, "replace", fail_rename)
        elif failure == "init":
            def fail_init(conn, **kwargs):
                assert app_db._conn is None  # no partial connection available to readers
                if not conn.execute("SELECT 1 FROM settings WHERE key = 'only_live'").fetchone():
                    raise RuntimeError("schema migration failed")
                init_schema(conn, **kwargs)

            monkeypatch.setattr(app_db, "init_schema", fail_init)
        else:
            def fail_identity(conn):
                conn.execute("INSERT INTO settings VALUES ('only_restore', 'discard')")
                raise OSError("No space left")

            monkeypatch.setattr(data_version, "new_identity", fail_identity)
        r = client.post("/api/import/database", files={"file": ("backup.duckdb", upload)})
        assert r.status_code == (507 if failure == "space" else 500), r.text
        assert app_db._conn is not None
        assert _snapshot_conn(app_db.get_db()) == before
        app_db.close_db()
        assert _snapshot_conn(app_db.get_db()) == before
        assert previous.read_bytes() == b"previous backup"
        assert not list(tmp_path.glob("restore-*"))
        assert not app_db._pending_restore().exists()
    finally:
        app_db.close_db()


@pytest.mark.parametrize("installed", [False, True])
def test_interrupted_restore_returns_original_before_open(tmp_path, monkeypatch, installed):
    path = tmp_path / "poker.duckdb"
    db = _app_db(monkeypatch, path)
    db.execute("INSERT INTO settings VALUES ('only_live', 'kept')")
    before = _snapshot_conn(db)
    app_db.close_db()
    path.rename(app_db._pending_restore())
    if installed:
        path.write_bytes(b"partially initialized candidate")
        app_db._wal_path().write_bytes(b"unrelated WAL")
    try:
        assert _snapshot_conn(app_db.get_db()) == before
        assert not app_db._pending_restore().exists()
        assert not list(tmp_path.glob("*.wal.corrupt-*"))
    finally:
        app_db.close_db()


def test_restored_folders_need_review_then_separate_opt_ins(tmp_path, monkeypatch):
    from app import auto_import as ai, config_sections as cs

    path = tmp_path / "poker.duckdb"
    db = _app_db(monkeypatch, path)
    folder = tmp_path / "watched"
    folder.mkdir()
    source = folder / "hands.txt"
    source.write_text(_sample_hands()[0] + "\n\n\n")
    now = source.stat().st_mtime + 86400
    archive = tmp_path / "archive"
    client = TestClient(app)
    url = "/api/config/auto_import"
    ai.reset_state()
    try:
        original = cs.put_value(db, "auto_import", {
            "enabled": True, "archive_enabled": True, "folders": [str(folder)],
            "archive_dir": str(archive),
        })
        upload = client.get("/api/import/export").content
        cs.reset_value(app_db.get_db(), "auto_import")
        before = _snapshot_conn(app_db.get_db())
        r = client.post("/api/import/database", files={"file": ("backup.duckdb", upload)})
        assert r.status_code == 200, r.text
        assert _snapshot(tmp_path / "poker.duckdb.bak") == before
        app_db.close_db()
        restored = client.get(url).json()
        cfg = restored["value"]
        assert cfg == dict(original, enabled=False, archive_enabled=False, restore_id=cfg["restore_id"])
        review = restored["restore_review"]
        assert client.put(url, json=original).status_code == 422
        assert client.put(url, json=dict(cfg, enabled=True, confirm_restore=review)).status_code == 422
        assert client.put(url, json=dict(cfg, confirm_restore="stale")).status_code == 422
        with monkeypatch.context() as patch:
            patch.setattr(ai._scanner, "scan", lambda *a: pytest.fail("read before opt-in"))
            patch.setattr(ai, "_recover_staging", lambda *a: pytest.fail("moved before opt-in"))
            assert ai.tick(now) == 0
            approved = client.put(url, json=dict(cfg, confirm_restore=review))
            assert approved.status_code == 200 and "restore_review" not in approved.json()
            assert ai.tick(now) == 0
        assert client.put(url, json=dict(cfg, enabled=True)).status_code == 200
        assert ai.tick(now) == 1 and source.exists() and not archive.exists()
        assert client.put(url, json=original).status_code == 422  # even after approval
        assert client.put(url, json=dict(cfg, enabled=True, archive_enabled=True)).status_code == 200
        ai.tick(now + ai.ARCHIVE_EVERY_SECONDS)
        assert not source.exists() and list(archive.rglob(source.name))
    finally:
        ai.reset_state()
        app_db.close_db()


def test_concurrent_restore_refused_while_receiving_multipart(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    path = tmp_path / "poker.duckdb"
    db = _app_db(monkeypatch, path)
    client = TestClient(app)
    url = "/api/import/database"
    receiving, release = Event(), Event()
    try:
        upload = client.get("/api/import/export").content
        db.execute("INSERT INTO settings VALUES ('only_live', 'keep')")
        before = _snapshot_conn(db)
        add = ih.upload_limits.WriteBudget.add

        def pause_first_body(budget, n):
            if not receiving.is_set():
                receiving.set()
                assert release.wait(10)
            add(budget, n)

        monkeypatch.setattr(ih.upload_limits.WriteBudget, "add", pause_first_body)
        with ThreadPoolExecutor(1) as pool:
            first = pool.submit(client.post, url, files={"file": ("a.duckdb", upload)})
            try:
                assert receiving.wait(10)
                second = TestClient(app).post(url, files={"file": ("b.duckdb", upload)})
                assert second.status_code == 409, second.text
                assert TestClient(app).post("/api/import/rebuild").status_code == 409
            finally:
                release.set()
            assert first.result().status_code == 200
        assert _snapshot(tmp_path / "poker.duckdb.bak") == before
        assert not ih.upload_limits.restoring()
        assert client.post(url, files={"file": ("bad.duckdb", b"invalid")}).status_code == 422
        assert not ih.upload_limits.restoring()
    finally:
        app_db.close_db()


def test_restore_without_folders_rejects_delayed_auto_import_writes(tmp_path, monkeypatch):
    _app_db(monkeypatch, tmp_path / "poker.duckdb")
    client = TestClient(app)
    url = "/api/config/auto_import"
    try:
        upload = client.get("/api/import/export").content
        stale = dict(client.get(url).json()["value"], enabled=True, archive_enabled=True,
                     folders=[str(tmp_path / "watch")], archive_dir=str(tmp_path / "archive"))
        assert client.put(url, json=stale).status_code == 200
        assert client.post("/api/import/database", files={"file": ("a.duckdb", upload)}).status_code == 200
        app_db.close_db()
        assert client.put(url, json=stale).status_code == 422
        fresh = client.delete(url).json()
        assert "restore_review" not in fresh and fresh["is_default"]
        assert client.put(url, json=stale).status_code == 422
        assert client.put(url, json=dict(fresh["value"], folders=[str(tmp_path)])).status_code == 200
    finally:
        app_db.close_db()


def test_open_cleans_only_our_abandoned_uploads(tmp_path, monkeypatch):
    from app import restore_upload

    path = tmp_path / "poker.duckdb"
    token = "a" * 32
    folder = tmp_path / f".poker.duckdb.restore-{token}"
    folder.mkdir()
    partial = folder / f"restore-{token}.duckdb"
    partial.write_bytes(b"interrupted")
    own_file = tmp_path / partial.name
    own_file.write_bytes(b"user backup")
    mismatch = tmp_path / (".poker.duckdb.restore-" + "b" * 32)
    mismatch.mkdir()
    other = mismatch / partial.name
    other.write_bytes(b"unrelated")
    try:
        with restore_upload.stage(path) as current:
            current.write_bytes(b"active")
            _app_db(monkeypatch, path)
            assert not folder.exists()
            assert current.read_bytes() == b"active"
            assert own_file.read_bytes() == b"user backup"
            assert other.read_bytes() == b"unrelated"
        assert not current.parent.exists()
    finally:
        app_db.close_db()
