"""Test the complete approved projection with the same fixture as the local Study."""
import json
import re
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db as app_db, study, study_sample
from app.study import StudyScope
from app.api import platform
from app.main import app
from app.platform import projection
from app.platform.contracts import manifest
from app.platform.errors import Denied
from app.platform.grants import Grants
from app.platform.registry import BUILTINS, FIELD, FLOP
from tests.test_storage_format import _app_db

BASE = '/api/platform/v1/'
CHANNEL = 'a' * 32
BROKER = {'X-Mimir-Broker': 'test-only'}


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setenv('MIMIR_BROKER_TOKEN', 'test-only')
    monkeypatch.setattr(app_db, '_conn', db)
    monkeypatch.setattr(platform, 'grants', Grants())
    return TestClient(app)


@pytest.fixture
def scope(client):
    return client.post('/api/study/v1/sample?workspace_id=1').json()['scope']


def connect(client, channel=CHANNEL):
    return client.post(BASE + 'connect', json={'channel': channel}, headers=BROKER).json()


def call(client, method='describe_study', params=None, channel=CHANNEL):
    return client.post(BASE + 'call', headers=BROKER, json=dict(
        channel=channel, method=method, params=params or {})).json()


def preview(client, scope, **extra):
    return client.post(BASE + 'preview', json=dict(scope=scope, **extra)).json()


def test_manifest_matches_models():
    path = Path(platform.__file__).parent.parent / 'platform' / 'tools.json'
    assert json.loads(path.read_text()) == manifest()


def test_demo_end_to_end(client, db, scope):
    version = client.get('/api/data-version').json()['version']
    code = connect(client)['result']['code']
    assert call(client)['error']['code'] == 'approval_required'
    shown = preview(client, scope, metrics=list(BUILTINS))['result']
    assert len(shown['studies']) == 3
    approve = dict(preview=shown['preview'], code=code, workspace_id=1)
    assert 'result' in client.post(BASE + 'approve', json=approve).json()
    studies = call(client, 'list_studies')['result']['studies']
    assert all(study['demo'] for study in studies)
    desc = call(client)['result']
    assert desc == studies[0]
    assert desc['revision'] != version
    study = desc['study']
    body = dict(study=study, metric='bb_vs_steal.fold', group_by='opener')
    comparison = call(client, 'compare_stat', body)['result']
    assert comparison == shown['studies'][0]['reports'][0]
    assert 'mix_explains_gap' in comparison['warnings']
    assert [(r['A']['hits'], r['B']['hits'], r['delta_pp']) for r in comparison['rows']] == [
        (30, 90, 0), (60, 20, 0), (90, 110, 10)]
    assert call(client, 'compare_stat', {**body, 'group_by': 'all'})['result']['rows'] == comparison['rows'][-1:]
    sessions = call(client, 'list_sessions', dict(study=study))['result']['sessions']
    assert [r['hands'] for r in sessions] == [200, 90, 60] * 2
    spots = call(client, 'list_spots', dict(study=study))['result']['spots']
    assert spots[0]['ref'] == comparison['rows'][0]['ref']
    cell = dict(study=study, ref=spots[0]['ref'])
    assert call(client, 'explain_cell', cell)['result']['row'] == comparison['rows'][0]
    draft = call(client, 'prepare_exercise', dict(**cell, count=3))['result']
    assert draft['assignment']['opener'] == 'BTN'
    reports = call(client, 'compare_breakdowns', dict(studies=[s['study'] for s in studies]))['result']['reports']
    assert reports == [r for s in shown['studies'] for r in s['reports']]
    assert reports[3]['metric'] == FLOP and reports[3]['rows'][0]['A']['hits'] == 30
    assert reports[4]['metric'] == FIELD and reports[4]['rows'][0]['A']['hits'] == 50
    for private in ['MIMIR', 'SampleHero', '2025-', 'PokerStars', 'workspace_id', 'stakes', version]:
        assert private not in json.dumps([studies, reports, draft, sessions, spots])
    assert client.get('/api/data-version').json()['version'] == version


def upload(client, texts):
    # Reuse the fictional decisions through the real file path, including the parser.
    hands = '\n\n'.join(raw.replace('MIMIR', '80753').replace('SampleHero', 'FictionalHero')
                       for raw in texts)
    result = client.post('/api/import/files', files={'files': ('sample.txt', hands, 'text/plain')})
    assert result.json()['imported'] == len(texts)
    players = client.get('/api/study/v1/options?workspace_id=1').json()['options']
    player = next(p for p in players if p['stakes'] == study_sample.STAKES)
    return dict(workspace_id=1, player_id=player['player_id'], site_id=2,
                stakes=player['stakes'], **study_sample.PERIODS)


def test_personal_study_requires_upload_and_consent(client, db):
    report = upload(client, [raw for _, raw in study_sample.sample_hands()])
    code = connect(client)['result']['code']
    assert preview(client, report, metrics=[FIELD])['error']['code'] == 'scope_denied'
    shown = preview(client, report, metrics=['bb_vs_steal.fold', FLOP])['result']
    assert not shown['studies'][0]['description']['demo']
    approval = dict(preview=shown['preview'], code=code, workspace_id=1)
    assert client.post(BASE + 'approve', json=approval).json()['error']['code'] == 'scope_denied'
    assert call(client)['error']['code'] == 'approval_required'
    assert client.post(BASE + 'approve', json={**approval, 'personal_rights_confirmed': True}).json()['result']
    desc = call(client)['result']
    assert not desc['demo']
    assert call(client, 'list_sessions', dict(study=desc['study']))['result']['sessions'] == []
    data = call(client, 'compare_breakdowns', dict(studies=[desc['study']]))['result']
    assert data['reports'][0]['rows'][-1]['delta_pp'] == 10
    for private in ('FictionalHero', '2025-', 'PokerStars', 'stakes', 'hand_id', 'workspace_id', 'raw_text'):
        assert private not in json.dumps([data, desc])
    client.post(BASE + 'stop')
    for sql in (
        "UPDATE hands SET import_source=NULL WHERE id='80753114001'",
        "UPDATE hands SET import_source='h2n'",
        "UPDATE hands SET import_source='auto'",
        "UPDATE hands SET raw_text=replace(raw_text, 'Dealt to FictionalHero', 'Dealt to Other')",
        "UPDATE hero_accounts SET source='manual' WHERE site_id=2",
        "UPDATE hand_players SET card2=NULL WHERE player_id=" + str(report['player_id']),
    ):
        db.execute('BEGIN')
        try:
            db.execute(sql)
            from app.platform.projection import guard_scope
            with pytest.raises(Denied):
                guard_scope(db, StudyScope.model_validate(report))
        finally:
            db.execute('ROLLBACK')


@pytest.mark.parametrize('source', ['upload', 'study_sample'])
def test_backup_ends_access_and_cannot_be_reapproved(monkeypatch, tmp_path, source):
    _app_db(monkeypatch, tmp_path / 'poker.duckdb')
    monkeypatch.setenv('MIMIR_BROKER_TOKEN', 'test-only')
    monkeypatch.setattr(platform, 'grants', Grants())
    client = TestClient(app)
    try:
        report = (upload(client, [raw for _, raw in study_sample.sample_hands()]) if source == 'upload'
                  else client.post('/api/study/v1/sample?workspace_id=1').json()['scope'])
        code = connect(client)['result']['code']
        before = preview(client, report)['result']
        approval = dict(preview=before['preview'], code=code, workspace_id=1, personal_rights_confirmed=True)
        assert client.post(BASE + 'approve', json=approval).json()['result']
        assert call(client)['result']['demo'] is (source == 'study_sample')
        backup = client.get('/api/import/export')
        assert backup.status_code == 200
        app_db.close_db()
        restored = client.post('/api/import/database', files={'file': ('backup.duckdb', backup.content)})
        assert restored.status_code == 200
        app_db.close_db()
        assert call(client)['error']['code'] == 'study_changed'
        assert call(client)['error']['code'] == 'access_ended'
        new_code = connect(client)['result']['code']
        assert preview(client, report)['error']['code'] == 'scope_denied'
        assert 'error' in client.post(BASE + 'approve', json={**approval, 'code': new_code}).json()
        assert call(client)['error']['code'] == 'approval_required'
        local = client.post('/api/study/v1/compare', json=dict(scope=report, metric='bb_vs_steal.fold'))
        assert local.json()['rows'][-1]['B']['hits'] == 110
    finally:
        app_db.close_db()


@pytest.mark.parametrize(('hour', 'other_stake', 'first_minute', 'closed'), [
    (0, False, 5, False),     # Calendar midnight.
    (5, True, 5, False),      # Later hands at a different stake after a shifted day boundary.
    (0, True, 12, True),      # Exactly 3 minutes of play + 10 minutes of break starts a new session.
    (5, False, 13, True),     # Beyond the break.
])
def test_latest_session_follows_extra_hands_across_report_boundaries(
        client, monkeypatch, hour, other_stake, first_minute, closed):
    boundary = datetime(2025, 3, 1, hour)
    now = boundary + timedelta(minutes=16)
    class Clock(datetime):
        @classmethod
        def now(cls):
            return now

    monkeypatch.setattr(projection, 'datetime', Clock)
    monkeypatch.setattr(study, 'datetime', Clock)
    settings = client.patch('/api/app-settings', json={'day_start_hour': hour, 'session_max_break_minutes': 10})
    assert settings.status_code == 200
    hands = [raw for _, raw in study_sample.sample_hands()[:42]]
    times = [boundary - timedelta(minutes=1, seconds=30 * n) for n in range(20)]
    times += [boundary + timedelta(minutes=m) for m in (first_minute, 15)]
    for index, played in enumerate(times, 20):
        raw = re.sub(r'2025/01/10 \d\d:\d\d:\d\d', played.strftime('%Y/%m/%d %H:%M:%S'), hands[index])
        if index >= 40 and other_stake:
            raw = raw.replace('$', '€').replace('USD', 'EUR')
        hands[index] = raw
    report = upload(client, hands)
    if not closed:
        assert preview(client, report)['error']['code'] == 'scope_denied'
        # After a full break, disclosure still uses only the two original windows.
        now = boundary + timedelta(minutes=29)
    shown = preview(client, report)['result']
    totals = shown['studies'][0]['reports'][0]['rows'][-1]
    assert [(totals[p]['hits'], totals[p]['opps']) for p in ('A', 'B')] == [(12, 20), (12, 20)]


def test_preview_decodes_once_for_all_three_replies(client, scope, monkeypatch):
    original = study.decode_sequence
    decoded = 0

    def counted(blob):
        nonlocal decoded
        decoded += 1
        return original(blob)

    monkeypatch.setattr(study, 'decode_sequence', counted)
    reports = preview(client, scope)['result']['studies'][0]['reports']
    assert len(reports) == 3
    assert decoded == 400
    for period in ('A', 'B'):
        values = [report['rows'][-1][period] for report in reports]
        assert {value['opps'] for value in values} == {200}
        assert sum(value['hits'] for value in values) == 200


def test_connection_guards_and_activity(client, scope):
    assert client.post(BASE + 'connect', json=dict(channel=CHANNEL)).status_code == 403
    assert client.post(BASE + 'connect', json=dict(channel='bad'), headers=BROKER).status_code == 422
    assert client.post(BASE + 'call', json=dict(channel=CHANNEL, method='list_studies', params={})).status_code == 403
    no_client = preview(client, scope)['result']['preview']
    code = connect(client)['result']['code']
    assert connect(client, 'b' * 32)['error']['code'] == 'busy'
    assert client.get(BASE + 'status?workspace_id=1').json()['result']['code'] == code
    approved = dict(workspace_id=1, code=code, preview=no_client)
    assert 'error' in client.post(BASE + 'approve', json=approved).json()
    approved['preview'] = preview(client, scope, metrics=['bb_vs_steal.fold'])['result']['preview']
    assert 'error' in client.post(BASE + 'approve', json={**approved, 'workspace_id': 2}).json()
    assert 'error' in client.post(BASE + 'approve', json={**approved, 'code': str((int(code) + 1) % 1000000).zfill(6)}).json()
    assert 'result' in client.post(BASE + 'approve', json=approved).json()
    assert call(client, channel='b' * 32)['error']['code'] == 'access_ended'
    study = call(client)['result']['study']
    for method, params, reason in (
        ('delete_study', {}, 'invalid_request'),
        ('describe_study', {'sql': 'private'}, 'invalid_request'),
        ('describe_study', {'study': ''}, 'invalid_request'),
        ('describe_study', {'study': 'x' * 16}, 'reference_expired'),
        ('compare_stat', dict(study=study, metric=FIELD, group_by='all'), 'unsupported_filter'),
        ('explain_cell', dict(study=study, ref='z' * 16), 'reference_expired'),
        ('prepare_exercise', dict(study=study, ref='z' * 16, count=True), 'invalid_request'),
        ('compare_breakdowns', {'studies': [study] * 2}, 'invalid_request'),
        ('list_studies', {'input': 'x' * 17000}, 'invalid_request'),
    ):
        error = call(client, method, params)['error']
        assert error['code'] == reason and 'private' not in json.dumps(error)
    active = client.get(BASE + 'status?workspace_id=1').json()['result']
    assert active['state'] == 'active' and 'private' not in json.dumps(active['activity'])
    assert client.get(BASE + 'status?workspace_id=2').json()['result'] == {'state': 'closed'}
    assert call(client)['error']['code'] == 'access_ended'


def test_revoke_during_call_and_reconnect(client, scope, monkeypatch):
    from app.platform import grants as service
    original = service.operation
    def revoke(*args):
        result = original(*args)
        assert call(client)['error']['code'] == 'busy'
        client.post(BASE + 'stop')
        return result

    code = connect(client)['result']['code']
    shown = preview(client, scope)['result']
    approval = dict(preview=shown['preview'], code=code, workspace_id=1)
    assert client.post(BASE + 'approve', json=approval).json()['result']
    with monkeypatch.context() as patch:
        patch.setattr(service, 'operation', revoke)
        assert call(client)['error']['code'] == 'access_ended'
    channel = 'b' * 32
    code = connect(client, channel)['result']['code']
    assert 'error' in client.post(BASE + 'approve', json={**approval, 'code': code}).json()
    fresh = preview(client, scope)['result']
    assert client.post(BASE + 'approve', json=dict(preview=fresh['preview'], code=code, workspace_id=1)).json()['result']
    stale = shown['studies'][0]['description']['study']
    assert call(client, 'describe_study', dict(study=stale), channel)['error']['code'] == 'reference_expired'
    client.post(BASE + 'disconnect', headers=BROKER, json={'channel': CHANNEL})
    assert 'result' in call(client, channel=channel)
    client.patch('/api/app-settings', json={'day_start_hour': 5})
    assert call(client, channel=channel)['error']['code'] == 'study_changed'
    assert call(client, channel=channel)['error']['code'] == 'access_ended'


def test_expiry_and_drift(client, scope):
    code = connect(client)['result']['code']
    shown = preview(client, scope)['result']
    client.patch('/api/app-settings', json={'day_start_hour': 5})
    approval = dict(preview=shown['preview'], code=code, workspace_id=1)
    assert client.post(BASE + 'approve', json=approval).json()['error']['code'] == 'study_changed'
    assert preview(client, scope, revision=shown['revision'])['error']['code'] == 'study_changed'
    platform.grants.deadline = 0
    assert call(client)['error']['code'] == 'access_ended'
    assert connect(client)['result']['code']
    client.post(BASE + 'disconnect', headers=BROKER, json={'channel': CHANNEL})
    assert call(client)['error']['code'] == 'access_ended'


def test_whole_scope_and_difference_guards(client, scope, db):
    from app.platform.projection import _rows, _warnings
    assert preview(client, {**scope, 'site_id': 1})['error']['code'] == 'scope_denied'
    shortened = {**scope, 'A': {**scope['A'], 'date_from': '2025-01-02'}}
    assert preview(client, shortened)['error']['code'] == 'scope_denied'
    db.execute("UPDATE hands SET import_source='unknown' WHERE id='MIMIR114001'")
    assert preview(client, scope)['error']['code'] == 'scope_denied'
    counts = {'A': {'BTN': (10, 19), 'SB': (20, 100)}, 'B': {'BTN': (30, 50), 'SB': (20, 50)}}
    # Withholding BTN alone would still reveal its size via the total minus SB.
    with pytest.raises(Denied):
        _rows(counts, ('BTN', 'SB'))
    counts['A']['BTN'] = (0, 0)
    rows = _rows(counts, ('BTN', 'SB'))
    assert rows[0]['A']['pct'] is None and rows[0]['delta_pp'] is None
    assert 'mix_explains_gap' not in _warnings(rows, 'opener')
    counts['A'] = {'BTN': (40, 50), 'SB': (60, 150)}
    rows = _rows(counts, ('BTN', 'SB'))
    assert 'mix_explains_gap' not in _warnings(rows, 'opener')


def test_external_template(client, scope):
    custom = dict(version=1, numerator=['call', 'reraise'], denominator='bb_vs_steal.opportunities',
                  unit='percent', fixture=dict(fold=5, call=2, reraise=3, hits=5, opps=10))
    template = dict(kind='mimir-study-template', version=1, format='cash_6max', metric=custom,
                    group_by='opener', exercise=dict(count=3, opener='BTN', hide_outcome=True))
    response = client.post(BASE + 'validate-template', json=template).json()['result']
    assert response['metric']['metric'] == 'bb_vs_steal.call_or_reraise'
    outcome = preview(client, scope, metrics=[], template=template)['result']
    assert outcome['studies'][0]['reports'][0]['rows'][-1]['A']['hits'] == 110
    for change in (
        dict(version=2), dict(sql='untrusted'), dict(url='https://example.invalid/'), dict(metric='<script>'),
        dict(metric={**custom, 'numerator': ['fold', 'fold']}),
        dict(metric={**custom, 'fixture': {**custom['fixture'], 'hits': 9}}),
        dict(metric={**custom, 'fixture': None}), dict(group_by='formation'),
        dict(exercise=dict(count=3, opener='BTN', hide_outcome=False)),
    ):
        assert client.post(BASE + 'validate-template', json={**template, **change}).status_code == 422


def test_saved_matches_are_opt_in_without_private_text(client, scope):
    steps = [dict(k='tsize', v=[6]), dict(k='pos', v=['BB']), dict(k='raiser', v=['BTN'])]
    def spot(i, steps):
        return dict(id=i, name='PRIVATE TITLE', note='SECRET', session_type='cash',
                    created_at='2026-01-01T00:00:00', steps=steps)
    spots = [spot(1, steps + [dict(k='row', key='P26F')]), spot(2, steps)]
    response = client.put('/api/spots/saved?workspace_id=1', json=dict(spots=spots))
    assert response.status_code == 200
    code = connect(client)['result']['code']
    hidden = preview(client, scope)['result']['studies'][0]['spots']
    assert all(s['saved'] is None for s in hidden)
    shown = preview(client, scope, include_saved=True)['result']
    assert client.post(BASE + 'approve', json=dict(preview=shown['preview'], code=code, workspace_id=1)).json()['result']
    result = call(client, 'list_spots', dict(study=shown['studies'][0]['description']['study']))['result']
    assert result['spots'] == shown['studies'][0]['spots']
    assert [(s['key'], s['metric']) for s in result['spots'] if s['saved']] == [('BTN', 'bb_vs_steal.fold')]
    assert not any(key in json.dumps(result) for key in ['PRIVATE TITLE', 'SECRET', 'spot_id'])
