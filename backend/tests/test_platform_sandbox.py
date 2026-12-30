"""Check DuckDB's own parser, isolation settings and JSON limits on invented data."""
import json

import duckdb
import pyarrow as pa
import pytest

from app.platform import action_cache, sandbox, workspace
from app.platform.connections import Snapshot
from app.platform.contracts import MAX_BYTES, MAX_ROWS
from app.platform.errors import Denied


def test_stream_load_preserves_rows_nulls_and_empty_schema():
    class Pipe:
        def __init__(self, batches):
            self.messages = iter([*map(workspace._encode, batches), b''])

        def recv_bytes(self):
            return next(self.messages)

    schema = pa.schema([('idx', pa.int64()), ('label', pa.string())])
    batches = [pa.record_batch([[i, None], [None, 'пример']], schema=schema) for i in range(50)]
    empty = pa.record_batch([[], []], schema=schema)
    with sandbox.isolated_db() as db:
        sandbox._load(db, Pipe([*batches, empty]), 'events')
        sandbox._load(db, Pipe([empty]), 'no_events')
        assert db.execute("SELECT count(*), sum(idx), countif(label='пример') FROM events").fetchall() == [(100, 1225, 50)]
        assert db.execute('SELECT idx, label FROM no_events').fetchall() == []


def test_replay_cache_budgets_compressed_bytes_and_only_reuses_complete_exports(monkeypatch, tmp_path, db):
    batch = pa.record_batch([['check'] * 10_000], names=['action'])
    encoded = workspace._encode(batch)
    chunks = [encoded] * 3
    budget = sum(map(len, chunks))
    assert budget < batch.nbytes
    builds = []

    def generate(db, workspace_id, session_type, deadline, added):
        builds.append((workspace_id, session_type))
        yield from chunks

    def read(revision, workspace_id=1, game='cash'):
        monkeypatch.setattr(workspace, 'revision', lambda db: revision)
        snapshot = Snapshot(revision, dict(workspace_id=workspace_id, session_type=game),
                            'sample', action_cache.epoch())
        assert list(workspace._actions(db, snapshot, 0)) == chunks

    monkeypatch.setattr(workspace, '_action_batches', generate)
    monkeypatch.setattr(action_cache, '_entry', None)
    monkeypatch.setattr(action_cache, 'path', lambda: tmp_path / 'actions')
    monkeypatch.setattr(action_cache, 'LIMIT', budget)
    read('a')
    read('a')
    assert builds == [(1, 'cash')]
    read('b')  # A revision change alone need not touch action data.
    read('b', 2)
    read('b', 2, 'tournament')
    assert builds[1:] == [(2, 'cash'), (2, 'tournament')]
    monkeypatch.setattr(action_cache, 'LIMIT', budget - 1)
    read('c')
    read('c')
    assert len(builds) == 5


def test_sql_is_checked_before_binding_even_inside_ctes_or_subqueries():
    with sandbox.isolated_db() as db:
        for sql in (
            'DELETE FROM hands', 'SELECT 1; SELECT 2', 'COPY hands TO \'example.csv\'',
            "ATTACH 'example.db'", 'SET enable_external_access=true', 'INSTALL httpfs',
            'LOAD httpfs', 'PRAGMA database_list', 'DESCRIBE hands',
            'SELECT * FROM information_schema.tables', 'SELECT * FROM duckdb_tables()',
            'SELECT * FROM pg_catalog.pg_tables', 'SELECT * FROM settings',
            "SELECT current_setting('secret_directory')", "SELECT getenv('MIMIR_BROKER_TOKEN')",
            "SELECT * FROM query('SELECT 1')", "SELECT * FROM query_table('settings')",
            "SELECT * FROM 'example.csv'", "SELECT * FROM glob('*.txt')",
            "WITH t AS (SELECT 1) SELECT * FROM t UNION ALL SELECT * FROM read_text('example')",
            "SELECT (SELECT count(*) FROM read_parquet('example')) AS n",
            "SELECT (SELECT value FROM settings) FROM hands",
            "SELECT 1 FROM hands ORDER BY (SELECT count(*) FROM duckdb_settings())",
            "WITH s AS (SELECT * FROM duckdb_secrets()) SELECT count(*) FROM s",
            "SELECT 1 FROM hands WHERE EXISTS (SELECT 1 FROM read_csv('https://example.invalid/a'))",
            'SELECT 1\0 FROM settings', 'SELECT range(500000000)',
        ):
            with pytest.raises(Denied) as failure:
                sandbox.plan(db, sql, {'hands'})
            assert failure.value.code in ('invalid_sql', 'unsafe_sql', 'unknown_table'), sql
        sql = """/* ; */ WITH latest AS (
                 SELECT id, row_number() OVER (ORDER BY played_at DESC) AS n FROM hands
                 ) SELECT count(*) FILTER (WHERE latest.n <= 20) FROM latest
                 JOIN actions a ON a.hand_id = latest.id WHERE a.action <> 'DELETE ;'"""
        assert sandbox.plan(db, sql, {'hands', 'actions'}) == {'hands', 'actions'}


def test_engine_enforces_no_external_access_no_config_changes_and_read_only():
    with sandbox.isolated_db() as db:
        for key in ('enable_external_access', 'python_enable_replacements', 'autoload_known_extensions',
                    'autoinstall_known_extensions', 'allow_community_extensions', 'allow_unsigned_extensions',
                    'allow_persistent_secrets'):
            assert db.execute(f"SELECT current_setting('{key}')").fetchall() == [(False,)]
        assert db.execute("SELECT current_setting('temp_directory')").fetchall() == [('',)]
        assert db.execute("SELECT current_setting('threads')").fetchall() == [(1,)]
        with pytest.raises(duckdb.Error):
            db.execute('SET enable_external_access = true')
        db.execute('BEGIN TRANSACTION READ ONLY')
        with pytest.raises(duckdb.Error):
            db.execute('CREATE TABLE unexpected AS SELECT 1')


def test_bounded_json_rows_and_bytes_with_exact_limit():
    for n in (MAX_ROWS - 1, MAX_ROWS, MAX_ROWS + 1):
        with sandbox.isolated_db() as db:
            output = sandbox.execute(db, f'SELECT i FROM range({n}) t(i)')
            assert output['truncated'] is (n > MAX_ROWS)
            assert len(output['rows']) == min(n, MAX_ROWS)
    with sandbox.isolated_db() as db:
        response = sandbox.execute(db, "SELECT '" + 'я' * 500 + "' AS text FROM range(200)")
        assert response['truncated'] and 50 < len(response['rows']) < 60
        assert len(json.dumps(response, ensure_ascii=False).encode()) <= MAX_BYTES
    with sandbox.isolated_db() as db:
        with pytest.raises(Denied, match='result_too_large'):
            sandbox.execute(db, "SELECT string_agg('abcdefghijk', '') AS oversized FROM range(10000)")


def test_large_list_is_rejected_before_expansion(monkeypatch):
    def fail_if_expanded(value):
        pytest.fail("oversized list reached the Python encoder")

    monkeypatch.setattr(sandbox, '_value', fail_if_expanded)
    with sandbox.isolated_db() as db, pytest.raises(Denied, match='result_too_large'):
        sandbox.execute(db, 'SELECT list(i) FROM range(200000) t(i)')


def test_types_preserve_large_ids_and_are_json_safe():
    with sandbox.isolated_db() as db:
        result = sandbox.execute(db, """
            SELECT 9007199254740993::BIGINT AS id, 1.25::DECIMAL(10,2) AS bb,
                   date '2025-01-02' AS day, true AS flag, 'NaN'::DOUBLE AS missing, NULL AS other
        """)
        assert result['rows'] == [['9007199254740993', 1.25, '2025-01-02', True, None, None]]
        json.dumps(result, allow_nan=False)
