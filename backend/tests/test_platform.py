"""End-to-end analytics on fictional cash and tournament hands only."""
import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db as app_db
from app.api import platform
from app.main import app
from app.platform.contracts import manifest
from app.platform.connections import Connections
from tests.test_storage_format import _app_db

BASE = '/api/platform/v1/'
CHANNEL = 'a' * 32
BROKER = {'X-Mimir-Broker': 'test-only'}


@pytest.fixture
def client(db, monkeypatch, tmp_path):
    monkeypatch.setenv('MIMIR_BROKER_TOKEN', 'test-only')
    monkeypatch.setattr(app_db, '_conn', db)
    monkeypatch.setattr(platform, 'grants', Connections(tmp_path / 'access.json'))
    return TestClient(app)


@pytest.fixture
def scope(client):
    return client.post('/api/study/v1/sample?workspace_id=1').json()['scope']


def connect(client, channel=CHANNEL):
    return client.post(BASE + 'connect', json={'channel': channel}, headers=BROKER).json()


def call(client, method='connect', params=None, channel=CHANNEL):
    return client.post(BASE + 'call', headers=BROKER, json=dict(
        channel=channel, method=method, params=params or {})).json()


def query(client, sql):
    return call(client, 'query', {'sql': sql})


def keyed(client, channel, key='e' * 64):
    return client.post(BASE + 'connect', json={'channel': channel, 'codex_id': key}, headers=BROKER).json()


def preview(client, session='cash'):
    return client.post(BASE + 'preview-database', json=dict(workspace_id=1, session_type=session)).json()['result']


def approve(client, session='cash', keyed_client=False):
    code = (keyed(client, CHANNEL) if keyed_client else connect(client))['result']['code']
    shown = preview(client, session)
    body = dict(workspace_id=1, preview=shown['preview'], code=code, remember_codex=keyed_client)
    assert client.post(BASE + 'approve', json=body).json()['error']['code'] == 'scope_denied'
    return client.post(BASE + 'approve', json={**body, 'analytics_confirmed': True}).json()['result']


def remember(client):
    assert approve(client, keyed_client=True)['remembered']


def test_manifest_matches_models():
    path = Path(platform.__file__).parent.parent / 'platform' / 'tools.json'
    assert json.loads(path.read_text()) == manifest()
    assert [t['name'] for t in manifest()] == ['connect', 'describe', 'query']


def test_cash_catalog_and_queries(client, scope):
    approve(client)
    assert call(client)['result']['session_type'] == 'cash'
    tables = call(client, 'describe')['result']['tables']
    assert {t['name'] for t in tables} == {'players', 'hands', 'sites', 'hand_players', 'board_cards',
                                              'actions', 'decisions'}
    for entry in tables:
        info = call(client, 'describe', {'table': entry['name']})['result']['tables'][0]
        assert info['joins'] and info['columns']
        assert all(c['description'] and c['type'] for c in info['columns'])
        assert not {'workspace_id', 'raw_text', 'notes', 'h2n_seq'} & {c['name'] for c in info['columns']}
    assert call(client, 'describe', {'table': 'tournaments'})['error']['code'] == 'unknown_table'
    result = query(client, """
        WITH rake AS (
          SELECT hp.player_id, h.id, hp.won_bb, h.played_at
          FROM hand_players hp JOIN hands h ON hp.hand_id=h.id JOIN players p ON p.id=hp.player_id
          WHERE p.is_hero
        )
        SELECT player_id, count(*) OVER() AS sample, played_at, won_bb
        FROM rake ORDER BY played_at DESC, id LIMIT 10
    """)
    assert 'result' in result, result
    data = result['result']
    assert data['columns'] == ['player_id', 'sample', 'played_at', 'won_bb']
    assert len(data['rows']) == 10 and not data['truncated'] and data['execution_ms'] >= 0
    assert data['rows'][0][0] == scope['player_id']


def test_action_order_and_decisions(client, scope):
    approve(client)
    result = query(client, """
        SELECT d.hand_id, d.action_index, a.action, d.actor, d.pot_before_bb FROM
          (SELECT *, player_id AS actor FROM decisions WHERE is_hero) d
        JOIN actions a ON a.hand_id = d.hand_id AND a.action_index = d.action_index
        ORDER BY d.hand_id, d.action_index LIMIT 8
    """)
    assert 'result' in result, result
    rows = result['result']['rows']
    assert len(rows) == 8
    assert all(row[3] == scope['player_id'] and row[4] > 0 for row in rows)


def test_external_template(client):
    custom = dict(version=1, numerator=['call', 'reraise'], denominator='bb_vs_steal.opportunities',
                  unit='percent', fixture=dict(fold=5, call=2, reraise=3, hits=5, opps=10))
    template = dict(kind='mimir-study-template', version=1, format='cash_6max', metric=custom,
                    group_by='opener', exercise=dict(count=3, opener='BTN', hide_outcome=True))
    response = client.post(BASE + 'validate-template', json=template).json()['result']
    assert response['metric']['metric'] == 'bb_vs_steal.call_or_reraise'
    for change in (
        dict(version=2), dict(sql='untrusted'), dict(url='https://example.invalid/'), dict(metric='<script>'),
        dict(metric={**custom, 'numerator': ['fold', 'fold']}),
        dict(metric={**custom, 'fixture': {**custom['fixture'], 'hits': 9}}),
        dict(metric={**custom, 'fixture': None}), dict(group_by='formation'),
        dict(exercise=dict(count=3, opener='BTN', hide_outcome=False)),
    ):
        assert client.post(BASE + 'validate-template', json={**template, **change}).status_code == 422


def test_remembered_sessions_isolated_until_revoked(client, db, monkeypatch):
    from app.platform import grants as service
    db.execute("INSERT OR REPLACE INTO settings VALUES ('data_version.db_id','test-id')")
    remember(client)
    hub = platform.grants
    assert hub.path.is_file()
    assert hub.path.stat().st_mode & 0o077 == 0 or os.name == 'nt'
    other = 'b' * 32
    assert keyed(client, other)['result']['remembered']
    assert call(client)['result']['expires_at'] == 0
    assert call(client, channel=other)['result']['session_type'] == 'cash'
    # The temporary pairing lane and its timeout remain independent.
    guest = 'c' * 32
    assert 'code' in keyed(client, guest, 'd' * 64)['result']
    assert call(client, channel=guest)['error']['code'] == 'approval_required'
    client.post(BASE + 'stop')
    assert 'code' in connect(client, guest)['result']
    client.post(BASE + 'stop')
    status = client.get(BASE + 'status?workspace_id=2').json()['result']
    assert status['codex']['workspace_id'] == 1 and status['codex']['sessions'] == 2
    assert 'studies' not in status and 'e' * 64 not in json.dumps(status)
    with monkeypatch.context() as patch:
        patch.setattr(service.time, 'time', lambda: 9999999999)
        assert call(client)['result']['connected']
    client.patch('/api/app-settings', json={'day_start_hour': 4})
    assert call(client)['result']['connected']
    assert call(client, 'describe', channel=other)['result']['tables']
    original = service.operation

    def revoke_during_read(*args):
        result = original(*args)
        assert 'result' in client.post(BASE + 'revoke-codex').json()
        return result

    monkeypatch.setattr(service, 'operation', revoke_during_read)
    assert call(client, 'describe')['error']['code'] == 'access_ended'
    assert call(client, 'describe', channel=other)['error']['code'] == 'access_ended'
    assert not hub.path.exists()
    assert 'code' in keyed(client, 'd' * 32)['result']


def test_codex_survives_disconnect_and_desktop_restart(monkeypatch, tmp_path):
    db_path = tmp_path / 'poker.duckdb'
    _app_db(monkeypatch, db_path)
    monkeypatch.setenv('MIMIR_BROKER_TOKEN', 'test-only')
    monkeypatch.setattr(platform, 'grants', Connections())
    client = TestClient(app)
    try:
        client.post('/api/study/v1/sample?workspace_id=1')
        remember(client)
        client.post(BASE + 'disconnect', headers=BROKER, json={'channel': CHANNEL})
        assert client.get(BASE + 'status?workspace_id=1').json()['result']['codex']['sessions'] == 0
        app_db.close_db()
        app_db.get_db()
        monkeypatch.setattr(platform, 'grants', Connections())
        assert keyed(client, CHANNEL)['result']['remembered']
        assert query(client, 'SELECT count(*) FROM hands')['result']['rows'][0][0] > 0
        # A replaced database with the same workspace number must not inherit the grant.
        from app import data_version
        data_version.new_identity(app_db.get_db())
        assert call(client, 'describe')['error']['code'] == 'access_ended'
        assert keyed(client, 'b' * 32)['error']['code'] == 'access_ended'
        client.post(BASE + 'revoke-codex')
        monkeypatch.setattr(platform, 'grants', Connections())
        assert 'code' in keyed(client, CHANNEL)['result']
    finally:
        app_db.close_db()


def test_preview_bound_to_code_database_and_game_type(client):
    for endpoint in ('connect', 'disconnect', 'call'):
        assert client.post(BASE + endpoint, json={'channel': CHANNEL}).status_code == 403
    code = connect(client)['result']['code']
    assert call(client)['error']['code'] == 'approval_required'
    assert connect(client, 'b' * 32)['error']['code'] == 'busy'
    assert client.get(BASE + 'status?workspace_id=1').json()['result']['code'] == code
    old = preview(client, 'tournament')
    current = preview(client)
    args = dict(preview=current['preview'], workspace_id=1, code=code, analytics_confirmed=True)
    for change in (dict(preview=old['preview']), dict(workspace_id=2), dict(code='123456' if code != '123456' else '000000'),
                   dict(remember_codex=True)):
        assert 'error' in client.post(BASE + 'approve', json={**args, **change}).json()
    assert client.post(BASE + 'approve', json={**args, 'full_read_confirmed': True}).status_code == 422
    assert client.post(BASE + 'approve', json=args).json()['result']['expires_at'] == current['expires_at']
    assert call(client)['result']['session_type'] == 'cash'
    for method, params in (
        ('list_studies', {}), ('read_workspace', {'dataset': 'hands'}),
        ('connect', {'workspace_id': 2}), ('describe', {'session_type': 'tournament'}),
        ('query', {'sql': 'SELECT 1', 'workspace_id': 2}), ('query', {'sql': 'x' * 17000}),
    ):
        assert call(client, method, params)['error']['code'] == 'invalid_request'
    assert client.get(BASE + 'status?workspace_id=2').json()['result'] == {'state': 'closed'}
    assert call(client)['error']['code'] == 'access_ended'


def test_data_change_expiry_and_stop_discard_results(client, monkeypatch):
    from app.platform import grants as service
    approve(client)
    client.patch('/api/app-settings', json={'day_start_hour': 5})
    assert call(client)['error']['code'] == 'data_changed'
    assert call(client)['error']['code'] == 'access_ended'
    approve(client)
    platform.grants.temporary.deadline = 0
    assert call(client)['error']['code'] == 'access_ended'
    approve(client)
    original = service.operation

    def stop_during_read(*args):
        result = original(*args)
        assert call(client)['error']['code'] == 'busy'
        client.post(BASE + 'stop')
        return result

    monkeypatch.setattr(service, 'operation', stop_during_read)
    assert call(client, 'describe')['error']['code'] == 'access_ended'


def test_saved_v1_permission_cannot_grant_v2_access(client, monkeypatch):
    path = platform.grants.path
    path.write_text(json.dumps(dict(codex_id='e' * 64, db_id='test-id', workspace_id=1, name='Example')))
    monkeypatch.setattr(platform, 'grants', Connections(path))
    assert 'code' in keyed(client, CHANNEL)['result']
    assert call(client)['error']['code'] == 'approval_required'


def test_workspace_and_game_isolation_including_duplicate_room_ids(client, db):
    fixture = Path(__file__).parent / 'fixtures' / 'ggpoker' / 'tournament_basic.txt'
    imported = client.post('/api/import/files', files={'files': ('example.txt', fixture.read_bytes())})
    assert imported.json()['imported'] == 2
    db.execute("""
        INSERT INTO hands (workspace_id, id, site_id, played_at, game_type, stakes, sb_amount, bb_amount)
            VALUES (1, 'cash-test', 1, now(), 'Holdem', 'A', .5, 1),
                   (2, 'cash-test', 1, now(), 'Holdem', 'B', 1, 2);
        INSERT INTO players (id, site_id, username) VALUES (999001, 1, 'A'), (999002, 1, 'B');
        INSERT INTO hand_players (id, workspace_id, hand_id, player_id, seat, position)
            VALUES (999001, 1, 'cash-test', 999001, 1, 'BTN'), (999002, 2, 'cash-test', 999002, 2, 'BB');
        INSERT INTO board_cards (workspace_id, hand_id, street, card, card_order)
            VALUES (1, 'cash-test', 'turn', 'Ac', 1), (2, 'cash-test', 'turn', '7h', 1)
    """)
    approve(client)
    cash = query(client, """
        SELECT h.stakes, p.username, b.card, (SELECT count(*) FROM players), (SELECT count(*) FROM actions)
        FROM hands h JOIN hand_players hp ON h.id=hp.hand_id JOIN players p ON p.id=hp.player_id
        JOIN board_cards b ON h.id=b.hand_id
    """)
    assert cash['result']['rows'] == [['A', 'A', 'Ac', 1, 0]], cash
    assert client.post(BASE + 'stop').json()['result'] == {}
    approve(client, 'tournament')
    for table in ('tournaments', 'tournament_results', 'tournament_summaries'):
        assert call(client, 'describe', {'table': table})['result']['tables'][0]['columns']
    tournaments = query(client, """
        SELECT count(DISTINCT h.id), min(h.session_type), count(DISTINCT t.tournament_id), count(a.action)
        FROM hands h JOIN tournaments t USING (site_id, tournament_id) JOIN actions a ON a.hand_id=h.id
    """)
    row = tournaments['result']['rows'][0]
    assert row[:3] == [2, 'tournament', 1] and row[3] > 0


def test_refused_queries_do_not_expose_internal_data_or_interfere_with_live_writes(client, db):
    approve(client)
    for sql, code in (
        ("SELECT raw_text FROM hands", 'invalid_sql'),
        ("SELECT value FROM settings", 'unknown_table'),
        ("SELECT * FROM read_csv('private-file.csv')", 'unsafe_sql'),
        ("WITH s AS (SELECT 1) DELETE FROM hands", 'unsafe_sql'),
    ):
        error = query(client, sql)['error']
        assert error['code'] == code and 'private-file' not in str(error)
    status = client.get(BASE + 'status?workspace_id=1').json()['result']
    assert all(set(event) == {'method', 'status', 'time'} for event in status['activity'])
    assert 'private-file' not in str(status)
    assert db.execute("SELECT current_setting('enable_external_access')").fetchone()[0] is True
    db.execute("INSERT INTO settings VALUES ('still_writable','1')")


def test_timeout_reaps_the_worker_and_preserves_the_grant(client, monkeypatch):
    from app.platform import workspace
    approve(client)
    monkeypatch.setattr(workspace, 'TIMEOUT_MS', 50)
    err = query(client, "SELECT sum(i*j) FROM range(1000000) a(i) CROSS JOIN range(1000000) b(j)")
    assert err['error']['code'] == 'timeout'
    assert call(client)['result']['connected']


def test_native_setup_requires_desktop_and_has_independent_revocation(client, db, monkeypatch, tmp_path):
    import hashlib
    import tomllib
    from types import SimpleNamespace
    from app.platform import client_config

    db.execute("INSERT OR REPLACE INTO settings VALUES ('data_version.db_id','test-id')")
    paths = {name: tmp_path / name for name in client_config.CLIENTS}
    monkeypatch.setattr(client_config, 'config_path', paths.__getitem__)
    info = client.post(BASE + 'setup-info', json={'workspace_id': 1, 'session_type':'cash'}, headers=BROKER).json()['result']
    request = dict(workspace_id=1, session_type='cash', client='codex', revision=info['revision'], trust=True)
    setup = BASE + 'setup-client'
    assert client.post(setup, json=request, headers=BROKER).status_code == 403
    monkeypatch.setattr(platform, 'sys', SimpleNamespace(frozen=True, executable='/local/ohm-backend'))
    monkeypatch.delenv('APPIMAGE', raising=False)
    assert client.post(setup, json=request).status_code == 403
    assert client.post(setup, json={**request, 'command': '/other'}, headers=BROKER).status_code == 422
    assert client.post(setup, json={**request, 'revision': 'stale'}, headers=BROKER).json()['error']['code'] == 'data_changed'
    assert not paths['codex'].exists()
    assert client.post(setup, json={**request, 'trust': False}, headers=BROKER).json()['result'] == {'trusted': False}
    assert not platform.grants.saved
    for i, (name, path) in enumerate(paths.items(), 1):
        session = 'tournament' if name == 'claude-code' else 'cash'
        answer = client.post(setup, json={**request, 'client': name, 'session_type': session}, headers=BROKER)
        assert answer.json() == {'result': {'trusted': True}}
        if name == 'codex':
            key = tomllib.loads(path.read_text())['mcp_servers']['mimir']['env']['MIMIR_CODEX_KEY']
        else:
            key = json.loads(path.read_text())['mcpServers']['mimir']['env']['MIMIR_CLIENT_KEY']
        channel = str(i) * 32
        digest = hashlib.sha256(key.encode()).hexdigest()
        payload = {'channel': channel, ('codex_id' if name == 'codex' else 'client_id'): digest}
        assert client.post(BASE + 'connect', json=payload, headers=BROKER).json()['result']['remembered']
        assert call(client, 'connect', channel=channel)['result']['session_type'] == session
        status = client.get(BASE + 'status?workspace_id=1').json()['result']
        assert status[name]['sessions'] == 1 and key not in json.dumps(status) and digest not in json.dumps(status)
    assert 'result' in client.post(BASE + 'revoke-client', json={'client': 'claude-desktop'}).json()
    assert call(client, 'connect', channel='2' * 32)['error']['code'] == 'access_ended'
    for channel in ['1' * 32, '3' * 32]:
        assert call(client, 'connect', channel=channel)['result']['session_type'] == ("cash" if channel.startswith("1") else "tournament")
    assert set(Connections(platform.grants.path).saved) == {'codex', 'claude-code'}
