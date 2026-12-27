"""POST /api/import/files/stream spools uploads to disk and reads them file by file
with the same progress lines, order, dedup and limits as reading every
upload into memory first, and the spool directory is always removed."""

import io
import json
import os
import zipfile

import pytest
from fastapi.testclient import TestClient

import app.api.import_hands as ih
import app.db as app_db
from app.main import app
from app.parsers import ggpoker
from bench.gen import generate


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _spool_dirs() -> list[str]:
    root = str(app_db.DB_PATH.parent)
    return [d for d in os.listdir(root) if d.startswith(ih.UPLOAD_TMP_PREFIX)] if os.path.isdir(root) else []


def _lines(r):
    return [json.loads(x) for x in r.text.splitlines() if x.strip()]


def _txt(hands: list[str]) -> bytes:
    return ("\n\n\n".join(hands) + "\n").encode()


def test_large_multi_file_and_zip_upload_matches_flat_import(db, client, monkeypatch):
    hands = generate(1800)
    parts = [hands[:700], hands[700:1000], hands[1000:1500], hands[1500:]]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("a/one.txt", _txt(parts[2]))
        zf.writestr("__MACOSX/._one.txt", "junk")
        zf.writestr("readme.md", "junk")
        zf.writestr("two.TXT", _txt(parts[3]))
    monkeypatch.setattr(ih, "UPLOAD_CHUNK_BYTES", 4096)  # many chunks per file
    before = set(_spool_dirs())
    r = client.post("/api/import/files/stream", files=[
        ("files", ("a.txt", _txt(parts[0]), "text/plain")),
        ("files", ("ignored.pdf", b"%PDF", "application/pdf")),
        ("files", ("b.txt", _txt(parts[1]), "text/plain")),
        ("files", ("c.zip", buf.getvalue(), "application/zip")),
        ("files", ("bad.zip", b"PK not a zip", "application/zip")),
    ])
    msgs = _lines(r)
    assert msgs[0]["type"] == "start" and msgs[0]["total"] == 1800 and msgs[0]["files"] == 4
    progress = [m for m in msgs if m["type"] == "progress"]
    assert progress and progress[-1]["processed"] == 1800
    done = msgs[-1]
    assert done["type"] == "done" and done["imported"] == 1800 and done["errors"] == 0
    # Hands went in in upload order
    order = [r[0] for r in db.execute(
        "SELECT hand_id FROM hand_players GROUP BY hand_id ORDER BY MIN(id)").fetchall()]
    assert order == [ggpoker.extract_hand_id(h) for h in hands]
    assert set(_spool_dirs()) == before  # spool directory removed

    # Uploading it again: all duplicates, still removes the spool
    r = client.post("/api/import/files/stream", files=[("files", ("a.txt", _txt(parts[0]), "text/plain"))])
    done = _lines(r)[-1]
    assert done["imported"] == 0 and done["duplicates"] == 700
    assert set(_spool_dirs()) == before


def test_spool_removed_on_413_bad_dates_and_empty_upload(client, monkeypatch):
    before = set(_spool_dirs())
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", 100)
    r = client.post("/api/import/files/stream", files=[
        ("files", ("a.txt", b"x" * 60, "text/plain")), ("files", ("b.txt", b"y" * 60, "text/plain"))])
    assert r.status_code == 413
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("a.txt", b"z" * 90)
        zf.writestr("b.txt", b"z" * 90)
    r = client.post("/api/import/files/stream", files=[("files", ("c.zip", buf.getvalue(), "application/zip"))])
    assert r.status_code == 413
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", 500 * 1024 * 1024)
    r = client.post("/api/import/files/stream", params={"date_to": "nope"},
                    files=[("files", ("a.txt", _txt(generate(3)), "text/plain"))])
    assert r.status_code == 400
    msgs = _lines(client.post("/api/import/files/stream", files=[("files", ("e.txt", b"", "text/plain"))]))
    assert msgs[0]["total"] == 0 and msgs[0]["files"] == 1 and msgs[-1]["type"] == "done"
    assert set(_spool_dirs()) == before


def test_date_range_applies_to_spooled_upload(client, db):
    hands = generate(30)
    r = client.post("/api/import/files/stream", params={"date_from": "2999-01-01"},
                    files=[("files", ("a.txt", _txt(hands), "text/plain"))])
    done = _lines(r)[-1]
    assert done["imported"] == 0 and done["out_of_range"] == 30


def test_hands_are_read_file_by_file(tmp_path, monkeypatch):
    """The first hand is handed out after reading only the first file: the import (and its
    pool) starts while the rest of the upload is still on disk."""
    hands = generate(60)
    paths = []
    for i in range(3):
        p = tmp_path / f"{i}.txt"
        p.write_bytes(_txt(hands[i * 20:(i + 1) * 20]))
        paths.append(str(p))
    items = [ih._UploadText(p, None, ggpoker, 20) for p in paths]
    reads: list[str] = []
    real = ih._read_spooled_text
    monkeypatch.setattr(ih, "_read_spooled_text", lambda item: (reads.append(item.path), real(item))[1])
    gen = ih._spooled_hands(items)
    first, parser = next(gen)
    assert reads == paths[:1] and parser is ggpoker and first == hands[0]
    rest = [h for h, _ in gen]
    assert [first] + rest == hands and reads == paths


def test_stale_spool_dirs_are_swept(tmp_path):
    old = tmp_path / (ih.UPLOAD_TMP_PREFIX + "old")
    new = tmp_path / (ih.UPLOAD_TMP_PREFIX + "new")
    other = tmp_path / "keep"
    for d in (old, new, other):
        d.mkdir()
    past = os.stat(old).st_mtime - ih.UPLOAD_TMP_MAX_AGE - 10
    os.utime(old, (past, past))
    os.utime(other, (past, past))
    ih._sweep_upload_tmp(str(tmp_path))
    assert not old.exists() and new.exists() and other.exists()


FILE_ENDPOINTS = ("/api/import/files", "/api/import/files/stream", "/api/marked-hands/import")


def _zip_bytes(*entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, text in entries:
            zf.writestr(name, text)
    return buf.getvalue()


@pytest.mark.parametrize("url", FILE_ENDPOINTS)
def test_mixed_upload_limits_and_cleanup(client, monkeypatch, url):
    before = set(_spool_dirs())
    archive = _zip_bytes(("two.txt", b"b" * 60), ("ignored.bin", b"xyz"))
    files = [("files", ("one.txt", b"a" * 40)), ("files", ("hh.zip", archive))]
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", 100)
    monkeypatch.setattr(ih, "MAX_ZIP_ENTRIES", 2)
    monkeypatch.setattr(ih.upload_limits, "MAX_INCOMING_BYTES", len(archive) + 40)
    assert client.post(url, files=files).status_code == 200
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", 99)
    assert client.post(url, files=files).status_code == 413
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", 100)
    monkeypatch.setattr(ih.upload_limits, "MAX_INCOMING_BYTES", len(archive) + 39)
    assert client.post(url, files=files).status_code == 413
    monkeypatch.setattr(ih.upload_limits, "MAX_INCOMING_BYTES", len(archive) * 2)
    assert client.post(url, files=[files[1], files[1]]).status_code == 413
    monkeypatch.setattr(ih, "MAX_ZIP_DIRECTORY", 10)
    assert client.post(url, files=files).status_code == 413
    assert set(_spool_dirs()) == before


@pytest.mark.parametrize("url", FILE_ENDPOINTS)
def test_zip_compression_threshold(client, monkeypatch, url):
    before = set(_spool_dirs())
    # Highly compressible entries are allowed through exactly one MiB.
    for extra, status in [(0, 200), (1, 413)]:
        archive = _zip_bytes(("a.txt", b"0" * (1024 * 1024 + extra)))
        assert client.post(url, files={"files": ("a.zip", archive)}).status_code == status
    # Stored entries have ratio exactly one.
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
        zf.writestr("a.txt", b"0" * (1024 * 1024 + 1))
    monkeypatch.setattr(ih, "MAX_ZIP_RATIO", 1)
    assert client.post(url, files={"files": ("a.zip", buf.getvalue())}).status_code == 200
    assert set(_spool_dirs()) == before


@pytest.mark.parametrize("url", (*FILE_ENDPOINTS, "/api/import/database", "/api/identities/import-csv"))
def test_multipart_limits_before_file_parsing(client, monkeypatch, url):
    # No usable form fields. Reject both declared and actual size before validation.
    monkeypatch.setattr(ih.upload_limits, "MAX_INCOMING_BYTES", 32)
    monkeypatch.setattr(ih.upload_limits, "MAX_BACKUP_BYTES", 32)
    monkeypatch.setattr(ih.upload_limits, "MAX_CSV_BYTES", 32)
    monkeypatch.setattr(ih.upload_limits, "MULTIPART_OVERHEAD", 16)
    headers = {"Content-Type": "multipart/form-data; boundary=boundary"}
    for body in (bytes(49), iter([bytes(24), bytes(25)])):
        assert client.post(url, content=body, headers=headers).status_code == 413


@pytest.mark.parametrize("url", FILE_ENDPOINTS)
def test_insufficient_spool_space(client, monkeypatch, url, tmp_path):
    before = set(_spool_dirs())
    usage = ih.shutil.disk_usage(tmp_path)

    def disk_usage(path):
        return usage._replace(free=0) if ih.UPLOAD_TMP_PREFIX in str(path) else usage

    monkeypatch.setattr(ih.shutil, "disk_usage", disk_usage)
    assert client.post(url, files={"files": ("a.txt", b"x")}).status_code == 507
    assert set(_spool_dirs()) == before


def test_backup_limit_checks_actual_copy_and_removes_partial_file(client, monkeypatch, tmp_path):
    import asyncio
    from fastapi import HTTPException, UploadFile

    monkeypatch.setattr(ih, "DB_PATH", tmp_path / "unused.duckdb")
    monkeypatch.setattr(ih.upload_limits, "MAX_BACKUP_BYTES", 4)
    monkeypatch.setattr(ih, "UPLOAD_CHUNK_BYTES", 4)
    file = UploadFile(io.BytesIO(b"12345"), size=None)
    with pytest.raises(HTTPException) as err:
        asyncio.run(ih.import_database(file))
    assert err.value.status_code == 413
    assert not list(tmp_path.iterdir())


def test_cancel_removes_open_zip_spool(client, monkeypatch):
    before = set(_spool_dirs())
    monkeypatch.setattr(ih, "BATCH_SIZE", 1)
    original = ih._insert_tables

    def cancel_first(*args, **kwargs):
        result = original(*args, **kwargs)
        assert ih.cancel_job(next(iter(ih._jobs)))
        return result

    monkeypatch.setattr(ih, "_insert_tables", cancel_first)
    archive = _zip_bytes(("many.txt", _txt(generate(8))))
    msgs = _lines(client.post("/api/import/files/stream", files={"files": ("hh.zip", archive)}))
    assert msgs[-1]["cancelled"] and msgs[-1]["imported"] == 1
    assert set(_spool_dirs()) == before


def test_disconnect_before_first_line_removes_spool():
    import asyncio
    from fastapi import UploadFile
    from starlette.requests import ClientDisconnect

    async def disconnected(message):
        assert message["type"] == "http.response.start"
        raise OSError("disconnected")

    before = set(_spool_dirs())
    file = UploadFile(io.BytesIO(b""), filename="a.txt")
    response = ih.import_files_stream([file])
    with pytest.raises(ClientDisconnect):
        asyncio.run(response({"type": "http", "asgi": {"spec_version": "2.4"}}, None, disconnected))
    assert set(_spool_dirs()) == before


def test_marked_mixed_json_zip_budget(client, monkeypatch):
    from app.api import marked_hands

    before = set(_spool_dirs())
    url = "/api/marked-hands/import"
    doc = json.dumps({"format": "ohm-marked-hands", "hands": []}).encode()
    archive = _zip_bytes(("small.txt", b"x" * 100))
    files = [("files", ("a.json", doc)), ("files", ("b.zip", archive))]
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", len(doc) + 100)
    assert client.post(url, files=files).status_code == 200
    monkeypatch.setattr(ih, "MAX_UPLOAD_BYTES", len(doc) + 99)
    assert client.post(url, files=files).status_code == 413
    monkeypatch.setattr(marked_hands, "MAX_MARKED_JSON_BYTES", len(doc))
    assert client.post(url, files=[files[0], files[0]]).status_code == 413
    assert set(_spool_dirs()) == before


def test_csv_payload_limit(client, monkeypatch):
    monkeypatch.setattr(ih.upload_limits, "MAX_CSV_BYTES", 4)
    r = client.post("/api/identities/import-csv?workspace_id=1", files={"file": ("a.csv", b"12345")})
    assert r.status_code == 413
