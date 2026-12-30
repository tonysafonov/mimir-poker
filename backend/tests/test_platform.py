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
    db.execute("INSERT OR REPLACE INTO settings VALUES ('data_version.db_id','test-id')")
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


def switch(client, enabled=True, workspace_id=1):
    return client.post(BASE + 'switch', json=dict(enabled=enabled, workspace_id=workspace_id)).json()


def enable(client):
    assert switch(client)['result']['enabled']
    assert connect(client)['result']['connected']


def test_manifest_matches_models():
    path = Path(platform.__file__).parent.parent / 'platform' / 'tools.json'
    assert json.loads(path.read_text()) == manifest()
    assert [t['name'] for t in manifest()] == ['show', 'connect', 'describe', 'query']


def test_cash_catalog_and_queries(client, scope):
    enable(client)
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
    enable(client)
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


def test_many_clients_one_switch_and_revocation_during_query(client, monkeypatch):
    from app.platform import connections as service
    for endpoint in ('connect', 'disconnect', 'call', 'setup-client'):
        assert client.post(BASE + endpoint, json={'channel': CHANNEL}).status_code == 403
    assert connect(client)['error']['code'] == 'mcp_disabled'
    enable(client)
    assert platform.grants.path.stat().st_mode & 0o077 == 0 or os.name == 'nt'
    other = 'b' * 32
    assert connect(client, other)['result']['connected']
    assert call(client, 'connect', {'session_type': 'tournament'}, channel=other)['result']['session_type'] == 'tournament'
    assert call(client, 'describe')['result']['session_type'] == 'cash'
    assert client.get(BASE + 'status').json()['result']['sessions'] == 2
    assert switch(client, True, 2)['error']['code'] == 'scope_denied'
    original = service.operation

    def disable(*args):
        result = original(*args)
        assert call(client)['error']['code'] == 'busy'
        assert switch(client, False)['result'] == {'enabled': False}
        assert not platform.grants.path.exists()
        assert connect(client)['error']['code'] == 'mcp_disabled'
        enable(client)  # same channel, different session
        return result

    monkeypatch.setattr(service, 'operation', disable)
    assert call(client, 'describe')['error']['code'] == 'access_ended'
    assert call(client, channel=other)['error']['code'] == 'access_ended'


def test_persists_only_for_this_database(monkeypatch, tmp_path):
    _app_db(monkeypatch, tmp_path / 'poker.duckdb')
    monkeypatch.setenv('MIMIR_BROKER_TOKEN', 'test-only')
    monkeypatch.setattr(platform, 'grants', Connections())
    client = TestClient(app)
    try:
        client.post('/api/study/v1/sample?workspace_id=1')
        enable(client)
        client.post(BASE + 'disconnect', headers=BROKER, json={'channel': CHANNEL})
        assert client.get(BASE + 'status').json()['result']['sessions'] == 0
        app_db.close_db()
        app_db.get_db()
        monkeypatch.setattr(platform, 'grants', Connections())
        assert connect(client)['result']['connected']
        assert query(client, 'SELECT count(*) FROM hands')['result']['rows'] == [[700]]
        from app import data_version
        data_version.new_identity(app_db.get_db())
        assert call(client, 'describe')['error']['code'] == 'access_ended'
        assert connect(client)['error']['code'] == 'mcp_disabled'
        assert not client.get(BASE + 'status').json()['result']['enabled']
    finally:
        app_db.close_db()


def test_no_implicit_grant_or_client_selected_workspace(client, monkeypatch):
    path = platform.grants.path
    path.write_text(json.dumps(dict(codex_id='e' * 64, db_id='test-id', workspace_id=1, name='Example')))
    monkeypatch.setattr(platform, 'grants', Connections(path))
    assert connect(client)['error']['code'] == 'mcp_disabled'
    enable(client)
    for method, params in (
        ('list_studies', {}), ('read_workspace', {'dataset': 'hands'}),
        ('connect', {'workspace_id': 2}), ('describe', {'session_type': 'tournament'}),
        ('query', {'sql': 'SELECT 1', 'workspace_id': 2}), ('query', {'sql': 'x' * 17000}),
    ):
        assert call(client, method, params)['error']['code'] == 'invalid_request'
    assert client.post(BASE + 'approve', json={}).status_code == 404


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
    enable(client)
    cash = query(client, """
        SELECT h.stakes, p.username, b.card, (SELECT count(*) FROM players), (SELECT count(*) FROM actions)
        FROM hands h JOIN hand_players hp ON h.id=hp.hand_id JOIN players p ON p.id=hp.player_id
        JOIN board_cards b ON h.id=b.hand_id
    """)
    assert cash['result']['rows'] == [['A', 'A', 'Ac', 1, 0]], cash
    assert call(client, 'connect', {'session_type': 'tournament'})['result']['session_type'] == 'tournament'
    for table in ('tournaments', 'tournament_results', 'tournament_summaries'):
        assert call(client, 'describe', {'table': table})['result']['tables'][0]['columns']
    tournaments = query(client, """
        SELECT count(DISTINCT h.id), min(h.session_type), count(DISTINCT t.tournament_id), count(a.action)
        FROM hands h JOIN tournaments t USING (site_id, tournament_id) JOIN actions a ON a.hand_id=h.id
    """)
    row = tournaments['result']['rows'][0]
    assert row[:3] == [2, 'tournament', 1] and row[3] > 0


def test_refused_queries_do_not_expose_internal_data_or_interfere_with_live_writes(client, db):
    enable(client)
    for sql, code in (
        ("SELECT raw_text FROM hands", 'invalid_sql'),
        ("SELECT value FROM settings", 'unknown_table'),
        ("SELECT * FROM read_csv('private-file.csv')", 'unsafe_sql'),
        ("WITH s AS (SELECT 1) DELETE FROM hands", 'unsafe_sql'),
    ):
        error = query(client, sql)['error']
        assert error['code'] == code and 'private-file' not in str(error)
    status = client.get(BASE + 'status').json()['result']
    assert all(set(event) == {'method', 'status', 'time'} for event in status['activity'])
    assert 'private-file' not in str(status)
    assert db.execute("SELECT current_setting('enable_external_access')").fetchone()[0] is True
    db.execute("INSERT INTO settings VALUES ('still_writable','1')")


def test_timeout_reaps_the_worker_and_preserves_the_grant(client, monkeypatch):
    from app.platform import workspace
    enable(client)
    monkeypatch.setattr(workspace, 'TIMEOUT_MS', 50)
    err = query(client, "SELECT sum(i*j) FROM range(1000000) a(i) CROSS JOIN range(1000000) b(j)")
    assert err['error']['code'] == 'timeout'
    assert call(client)['result']['connected']


def test_native_setup_is_independent_of_access(client, monkeypatch, tmp_path):
    from types import SimpleNamespace
    from app.platform import client_config
    monkeypatch.setattr(client_config, 'config_path', lambda name: tmp_path / name)
    url = BASE + 'setup-client'
    request = dict(client='cursor')
    assert client.post(url, json=request, headers=BROKER).status_code == 403
    monkeypatch.setattr(platform, 'sys', SimpleNamespace(frozen=True, executable='/local/ohm-backend'))
    monkeypatch.delenv('APPIMAGE', raising=False)
    assert client.post(url, json=request).status_code == 403
    for extra in ({'command': '/other'}, {'trust': True}):
        assert client.post(url, json={**request, **extra}, headers=BROKER).status_code == 422
    assert client.post(url, json=request, headers=BROKER).json()['result']['configured']
    assert connect(client)['error']['code'] == 'mcp_disabled'
    enable(client)
    assert client.post(url, json={'client': 'codex'}, headers=BROKER).json()['result']['configured']
    assert call(client)['result']['connected']


def test_quiz_scope_no_spoilers_and_reveal(client, scope):
    enable(client)
    hid, idx = query(client, """SELECT hand_id, action_index FROM decisions
        WHERE street='flop' AND is_hero AND action='check' AND previous_street_line LIKE '%C'
        ORDER BY hand_id LIMIT 1""")['result']['rows'][0]
    args = dict(hand_id=hid, before_action=idx, mode='quiz')
    show = call(client, 'show', args)['result']
    ref = show.pop('_desktop')
    assert show['street'] == 'flop' and len(show['board']) == 3 and len(show['cards']) == 2
    assert len(show['history']) == idx - 1
    assert not any(a['street'] == 'flop' for a in show['history'])
    assert 'SampleHero' not in str(show) and 'won_bb' not in str(show)

    def read(**more):
        return client.post(BASE + 'replay', json={**ref, **more}).json()

    assert 'error' in read(workspace_id=2)
    quiz = read()['result']
    assert quiz['quiz'] and quiz['step'] == idx - 2  # two posts, one street transition
    hand = quiz['hand']
    assert not hand['board']['turn'] and not hand['board']['river']
    assert not hand['raw_text'] and not hand['note'] and not hand['extra_boards']
    assert all(not p['won_bb'] and (p['is_hero'] or not p['card1']) for p in hand['players'])
    assert len(hand['actions']) == idx - 1
    revealed = read(reveal=True)['result']
    assert not revealed['quiz'] and revealed['hand']['actions'][idx - 1]['action'] == 'check'
    inline = call(client, 'show', {**args, 'surface': 'inline'})['result']
    view = inline.pop('_inline')
    assert inline == {**show, 'surface': 'inline'}
    assert view['quiz'] and view['hand'] == {**hand, 'id': ''}
    assert 'SampleHero' not in str(view)
    unlock = dict(surface='inline', reveal_token=view['token'])
    assert 'error' in call(client, 'show', {**unlock, 'hand_id': hid})
    opened = call(client, 'show', unlock)['result']
    full = opened.pop('_inline')
    assert not full['quiz'] and full['hand'] == {**revealed['hand'], 'id': ''}
    assert opened == {**inline, 'mode': 'replay'}
    call(client, 'show', {**args, 'surface': 'inline'})
    assert 'error' in call(client, 'show', unlock)
    assert 'error' in call(client, 'show', {**args, 'hand_id': 'absent'})
    for index in (0, 1, idx + 1, 9000, None):
        assert 'error' in call(client, 'show', {**args, 'before_action': index})
    call(client, 'connect', {'session_type': 'tournament'})
    assert 'error' in call(client, 'show', args)
    switch(client, False)
    assert 'error' in read(reveal=True)


def test_different_answers_give_identical_frames_and_stale_replays_fail(client, scope):
    from app.study_sample import sample_hands
    enable(client)
    # Same BB cards and same BTN open, followed by a fold and a re-raise.
    hands = sample_hands()
    frames = []
    for i in (2, 16):
        args = dict(hand_id=hands[i][0], before_action=8, mode='quiz')
        frame = call(client, 'show', args)['result']
        reference = frame.pop('_desktop')
        assert frame['board'] == [] and frame['to_call_bb'] == 1.5
        frames.append((frame, reference))
    assert frames[0][0] == frames[1][0]
    assert 'error' in client.post(BASE + 'replay', json=frames[0][1]).json()
    client.patch('/api/app-settings', json={'day_start_hour': 5})
    assert 'error' in client.post(BASE + 'replay', json={**reference, 'reveal': True}).json()


def test_show_start_and_first_action_on_turn(client, scope):
    from app.study_sample import sample_hands
    enable(client)
    hid = sample_hands()[202][0]
    frame = call(client, 'show', dict(hand_id=hid))['result']
    assert frame['street'] == 'preflop' and len(frame['history']) == 2
    assert frame['board'] == []
    hid, idx = query(client, """SELECT hand_id, min(action_index) FROM decisions
        WHERE street='turn' GROUP BY hand_id ORDER BY hand_id LIMIT 1""")['result']['rows'][0]
    frame = call(client, 'show', dict(hand_id=hid, before_action=idx))['result']
    assert len(frame['board']) == 4 and frame['history'][-1]['street'] == 'flop'
    full = client.post(BASE + 'replay', json=frame['_desktop']).json()['result']
    assert full['step'] == idx - 1  # two posts excluded, flop and turn added
    assert full['hand']['actions'][idx - 1]['street'] == 'turn'
