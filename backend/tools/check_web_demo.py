"""Run in its own process from backend/. Never imports a desktop database."""
import json
import tempfile
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

def main():
    with tempfile.TemporaryDirectory() as tmp:
        os.environ['OHM_DATA_DIR'] = tmp
        from app.demo import create_app
        from app.reports.chain import CHAIN
        from fastapi.testclient import TestClient
        api = create_app(Path(__file__).resolve().parents[2] / 'frontend/demo-data/sample.gz')
        with TestClient(api) as client:
            check(client, CHAIN.json_schema()['items']['discriminator']['mapping'])


def check(client, kinds):
    def get(route, **params):
        response = client.get('/api/demo', params={'route': '/api/' + route, 'workspace_id': 1, **params})
        assert response.status_code == 200, (route, response.text[:300])
        return response.json()

    def report(chain, session_type='cash'):
        response = client.post('/api/demo?route=/api/reports/spot', json={
            'workspace_id': 1, 'chain': chain, 'session_type': session_type,
        })
        assert response.status_code == 200, (chain, response.text[:300])
        return response.json()['hands']

    sessions = get('sessions')['sessions']
    assert len(sessions) == 100
    assert get('health')['hands'] == get('general')['hands'] == report([]) == 20_000
    for session in sessions:
        assert get('hands', chain=json.dumps([session['filter']]), per_page=1)['total'] == 200
    for key in ['RCSIM04253','HDSIM05465','RCSIM05010','RCSIM07214','RCSIM18631','RCSIM16361']:
        hand = get('hands/' + key, player_id=1)
        assert hand['id'] == key and hand['actions']
    table = hand['table_name']
    steps = [
        dict(k='pos',v=['BTN']), dict(k='stakes',v=['$0.05/$0.10']), dict(k='mode',v='fast'),
        dict(k='tsize',v=[6]),dict(k='date',**{'from':'2026-02-01','to':'2026-02-28'}),
        dict(k='hour',v=[21]), dict(k='dow',v=[1]),dict(k='month',v=[2]),dict(k='year',v=[2026]),
        dict(k='room',v=[1]),dict(k='stack',lo=90,hi=125),dict(k='game',stakes='$0.05/$0.10',mode='regular',tsize=6),
        dict(k='cells',v=['AKs','QQ']), dict(k='known'),dict(k='reached',street='turn'),
        dict(k='lastact',street='flop'), dict(k='wonbb',lo=5,hi=40),dict(k='result',v='won_hand'),
        dict(k='hv',street='flop',cats=['high_card']),dict(k='allin',street='preflop'),sessions[-1]['filter'],
        dict(k='table',v=[table]),dict(k='with',player_id=2),dict(k='raiser',v=['CO']),
        dict(k='covering',v='covers'),dict(k='pot',v=['three_bet']),dict(k='noallin'),dict(k='nohu'),
        dict(k='vs',v='fish'),dict(k='sline',street='flop',v=['X']),dict(k='row',key='P01'),
        dict(k='line',dsl='pre: H:C; flop: V:B > H:R'),dict(k='next',street='flop',a='bet_vs_call'),
        dict(k='faced',street='preflop',a='open_raise'),dict(k='betsize',bucket='bet_25_40'),
        dict(k='bounty',v='bounty'),dict(k='tourn',v=[1]),
    ]
    assert set(kinds) == {step['k'] for step in steps}, set(kinds).symmetric_difference(s['k'] for s in steps)
    for step in steps:
        mode = 'tournament' if step['k'] in ('bounty','tourn') else 'cash'
        chain = [step]
        if step['k'] == 'betsize':
            chain.insert(0, dict(k='row',key='C01'))
        total = report(chain,mode)
        rows = get('hands', chain=json.dumps(chain), session_type=mode, per_page=1)
        assert rows['total'] == total, (step,total,rows['total'])
        print(step['k'],total)
    assert report(steps[:2]) < report(steps[:1])
    assert report([steps[1],dict(k='stakes',v=['$0.02/$0.05'])]) == 0
    for route in ['import/export','import/files','system/info','shutdown','debug/memory',
                  'platform/v1/connect','platform/v1/status','study/v1/sample','hands/RCSIM04253/mark']:
        for method in ['GET','POST','PUT','DELETE']:
            assert client.request(method,'/api/demo?route=/api/'+route, json={}).status_code in (403,404,405)
    assert get('health')['hands'] == 20000
    from app.general_cells import GENERAL_CELLS, ActionCell
    count = 0
    for cell, spec in GENERAL_CELLS.items():
        if isinstance(spec, ActionCell):
            get('general/cell/' + cell + '/detail')
            get('general/cell/' + cell + '/hands', limit=10, offset=0, sort='date', order='desc')
            count += 1
    print('Action cells with detail and hands:', count)
    scope = dict(workspace_id=1, player_id=1, site_id=1, stakes='$0.05/$0.10',
                 A=dict(date_from='2026-02-01', date_to='2026-02-28'),
                 B=dict(date_from='2026-03-01', date_to='2026-03-31'))
    for action, payload in [
        ('v1/compare', dict(scope=scope, metric='bb_vs_steal.fold')),
        ('draw', dict(scope=scope, period='B', spot='vs_open', position='BB', opener='BTN', chart=None)),
    ]:
        r = client.post('/api/demo?route=/api/study/' + action, json=payload)
        assert r.is_success, (action,r.text[:300])
        if action == 'draw':
            decisions = r.json()['decisions']
            assert decisions
            payload.pop('chart')
            payload['queue'] = [{k: d[k] for k in ['hand_id','action_index']} for d in decisions[:3]]
            verify = client.post('/api/demo?route=/api/study/verify', json=payload)
            assert verify.is_success and len(verify.json()) == 3 and all(d['fingerprint'] for d in verify.json())
            payload['queue'] = verify.json()
            assert client.post('/api/demo?route=/api/study/practice', json=payload).json()['total'] == 3
    def marked(edits):
        headers = {'x-demo-marks': json.dumps(edits)} if edits else {}
        r = client.get('/api/demo?route=/api/hands&marked=true&player_id=1',headers=headers)
        assert r.is_success, r.text[:180]
        return r.json()['total']
    initial = marked([])
    assert marked([dict(hand='RCSIM20000',player=1,tags=[1])]) == initial+1
    assert marked([]) == initial
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = [pool.submit(marked, [dict(hand='RCSIM20000', player=1, tags=[])] if i%2 else []) for i in range(12)]
        assert [t.result() for t in tasks] == [initial, initial+1]*6
    print('All filter families, sessions, study, isolation and public API boundaries OK')


if __name__ == '__main__':
    main()
