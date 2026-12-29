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
    assert call(client, 'describe_workspace', channel=other)['error']['code'] == 'access_ended'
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
