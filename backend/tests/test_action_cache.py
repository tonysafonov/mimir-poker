"""The MCP replay cache is disposable. Only complete, current snapshots may reach a query."""
import os
import time

import pyarrow as pa
import pytest

from app import data_generation, data_version, db as app_db
from app.api.import_hands import _process_hands
from app.platform import action_cache as cache, workspace
from app.platform.connections import Connections, Snapshot
from app.study import revision
from tests.bench_dbs import bench_hands
from tests.test_storage_format import _app_db


@pytest.fixture
def sample(tmp_path, monkeypatch):
    monkeypatch.setattr(cache, '_entry', None)
    monkeypatch.setattr(cache, '_startup', None)
    db = _app_db(monkeypatch, tmp_path / 'sample.duckdb')
    try:
        _process_hands(db, ['\n\n\n'.join(bench_hands()[:4])], 1)
        yield db
    finally:
        app_db.close_db()


def snapshot(db, game='cash'):
    return Snapshot(revision(db), dict(workspace_id=1, session_type=game),
                    data_version.fingerprint(db)['db_id'], cache.epoch())


def events(db, game='cash'):
    blocks = workspace._actions(db, snapshot(db, game), time.monotonic() + 30)
    rows = [row for block in blocks for row in pa.ipc.open_stream(block).read_all().to_pylist()]
    return sorted(rows, key=lambda row: (row['hand_id'], row['action_index']))


def track_replays(monkeypatch):
    called = []
    original = workspace.action_rows

    def record(hand_id, *args):
        called.append(hand_id)
        return original(hand_id, *args)

    monkeypatch.setattr(workspace, 'action_rows', record)
    return called


def test_restart_and_append_only_replay_new_hands(sample, monkeypatch):
    baseline = events(sample)
    assert len({r['hand_id'] for r in baseline}) == 4
    assert os.name == 'nt' or cache.path().stat().st_mode & 0o077 == 0
    app_db.close_db()
    cache._entry = None
    db = app_db.get_db()
    calls = track_replays(monkeypatch)
    assert events(db) == baseline
    assert not calls
    data_version.note_change()
    assert events(db) == baseline
    assert not calls
    _process_hands(db, ['\n\n\n'.join(bench_hands()[3:7])], 1)
    extended = events(db)
    assert len(calls) == len(set(calls)) == 3
    assert len({r['hand_id'] for r in extended}) == 7
    cache._entry = None
    assert events(db) == extended
    assert len(calls) == 3
    cache.clear()
    assert events(db) == extended
    assert len(calls) == 10


def test_switch_and_reset_discard_in_flight_writers(sample):
    hub = Connections()
    hub.toggle(True, 1)
    events(sample)
    pending = cache._entry
    token = cache.epoch()
    hub.toggle(False, 1)
    cache.publish(pending, token)
    assert cache._entry is None and not cache.path().exists()
    hub.toggle(True, 1)
    events(sample)
    data_generation.bump()
    assert cache._entry is None and not cache.path().exists()


@pytest.mark.parametrize('damage', ['truncate', 'payload', 'version', 'database'])
def test_never_reuse_invalid_file(sample, monkeypatch, damage):
    expected = events(sample)
    cache._entry = None
    path = cache.path()
    if damage == 'truncate':
        path.write_bytes(path.read_bytes()[:20])
    elif damage == 'payload':
        buf = bytearray(path.read_bytes())
        buf[-50] ^= 1
        path.write_bytes(buf)
    elif damage == 'version':
        monkeypatch.setattr(cache, '_FORMAT', cache._FORMAT + 1)
    else:
        data_version.new_identity(sample)
    calls = track_replays(monkeypatch)
    assert events(sample) == expected
    assert len(calls) == 4


def test_storage_failure_keeps_in_memory_results_and_separate_formats(sample, monkeypatch):
    def fail(entry):
        raise OSError('no space')

    monkeypatch.setattr(cache, '_write', fail)
    expected = events(sample)
    assert expected and not cache.path().exists()
    calls = track_replays(monkeypatch)
    assert events(sample) == expected and not calls
    assert events(sample, 'tournament') == []
    assert events(sample) == expected


def test_import_before_first_mcp_call_after_restart(sample, monkeypatch):
    events(sample)
    app_db.close_db()
    cache._entry = None
    db = app_db.get_db()
    cache.remember_startup()
    _process_hands(db, [bench_hands()[4]], 1)
    # Receiving the same notification twice must not duplicate a hand.
    data_generation.bump_append(1, data_generation.changes_since(cache._startup[1], 1))
    calls = track_replays(monkeypatch)
    assert len({r['hand_id'] for r in events(db)}) == 5
    assert len(calls) == 1


def test_gap_in_append_log_requires_full_rebuild(sample, monkeypatch):
    events(sample)
    _process_hands(sample, [bench_hands()[4]], 1)
    calls = track_replays(monkeypatch)
    monkeypatch.setattr(data_generation, 'changes_since', lambda *_: None)
    assert len({r['hand_id'] for r in events(sample)}) == 5
    assert len(calls) == 5
