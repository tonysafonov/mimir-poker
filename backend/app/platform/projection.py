"""Build a closed projection in one read transaction. No external call builds a query."""
from datetime import datetime
from fractions import Fraction
from secrets import token_urlsafe

from app.api import saved_spots
from app.app_settings import max_break_seconds
from app.db import STAT_VERSION
from app import study_sample
from app.study import scope_sql, study_counts, study_sources
from app.parsers import pokerstars
from app.h2n.rows import sql_case, sql_opp
from app.reports.spot_tree import frequency
from app.session_scope import H_CASH, HP_CASH, hp_cash
from app.sessions_h2n import is_live, split_sessions

from .contracts import Description, Report, Sessions, Spots
from .errors import Denied
from .registry import DEFAULT, FIELD, FLOP, MetricSpec

FLOOR = 20
PERIODS = ('A', 'B')


def handle():
    return token_urlsafe(12)


_HANDS = 'FROM hands h JOIN hand_players hp ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id'


def guard_scope(db, scope):
    """Return true for the built-in study. Validate every hand before any reporting filter."""
    if scope.site_id != study_sample.SITE_ID:
        raise Denied()
    sources = study_sources(db, scope)
    where, params = scope_sql(db, scope)
    if sources == {'study_sample'}:
        if any(getattr(scope, p).model_dump() != study_sample.PERIODS[p] for p in PERIODS):
            raise Denied()
        n = db.execute(f'SELECT COUNT(DISTINCT h.id) {_HANDS} WHERE {where}', params).fetchone()[0]
        if n != len(study_sample.sample_hands()):
            raise Denied()
        return True
    if sources != {'upload'}:
        raise Denied()
    # Showing cards at showdown is insufficient. Require the selected player's
    # original dealt line in every record as well as automatic account detection.
    player = db.execute("""
        SELECT a.username FROM hero_accounts a
        JOIN workspaces w ON a.workspace_id=w.id
        JOIN players p ON p.site_id=a.site_id AND p.username=a.username
        WHERE w.id=? AND a.site_id=? AND p.id=? AND a.source='auto' AND w.hero_auto_detect
    """, [scope.workspace_id, scope.site_id, scope.player_id]).fetchone()
    if not player:
        raise Denied()
    rows = db.execute(f'SELECT h.id, h.raw_text, hp.card1, hp.card2 {_HANDS} WHERE {where}', params)
    while batch := rows.fetchmany(512):
        for hid, text, c1, c2 in batch:
            header = pokerstars.RE_HEADER.match((text or '').lstrip())
            if not header or header.group(1) != hid or not c1 or not c2:
                raise Denied()
            dealt = [line for line in text.splitlines() if line.startswith('Dealt to ')]
            if dealt != [f'Dealt to {player[0]} [{c1} {c2}]']:
                raise Denied()
    return False


def _rate(hits, opps, total, floor):
    if not 0 <= hits <= opps or 0 < opps < floor:
        raise Denied()
    return {**frequency(hits, opps), 'share_pct': round(100 * opps / total, 4) if total else None,
            'eligible': opps, 'missing': 0}


def _rows(counts, groups, floor=FLOOR):
    """No partial suppression. Each release includes every leaf of a fixed partition."""
    totals = {p: (sum(h for h, _ in counts[p].values()), sum(o for _, o in counts[p].values()))
              for p in PERIODS}
    if not any(o for _, o in totals.values()):
        raise Denied()
    result = []
    for key in (*groups, 'all'):
        values = {p: totals[p] if key == 'all' else counts[p].get(key, (0, 0)) for p in PERIODS}
        (a, ao), (b, bo) = values.values()
        result.append(dict(key=key, ref=handle(),
                           A=_rate(a, ao, totals['A'][1], floor), B=_rate(b, bo, totals['B'][1], floor),
                           delta_pp=round(100 * (b / bo - a / ao), 4) if ao and bo else None))
    return result


def _p26(replies, metric, floor):
    counts = {p: {} for p in PERIODS}
    for period in PERIODS:
        for key in ('BTN', 'SB'):
            hits = sum(replies[period, key, move] for move in metric.actions)
            counts[period][key] = hits, replies[period, key, 'opps']
    return _rows(counts, ('BTN', 'SB'), floor)


def _warnings(rows, group):
    warnings = []
    if group == 'opener' and all(row[p]['opps'] for row in rows for p in PERIODS):
        btn, _, total = rows
        if Fraction(btn['A']['opps'], total['A']['opps']) != Fraction(btn['B']['opps'], total['B']['opps']):
            predicted = sum(Fraction(row['A']['hits'], row['A']['opps']) * row['B']['opps']
                            for row in rows[:-1])
            unchanged = all(r['A']['hits'] * r['B']['opps'] == r['B']['hits'] * r['A']['opps']
                            for r in rows[:-1])
            warnings.append('mix_explains_gap' if unchanged and predicted == total['B']['hits'] and total['delta_pp']
                            else 'check_opener_mix')
    if any(0 < row[p]['opps'] < 100 for row in rows for p in PERIODS):
        warnings.append('small_sample')
    return warnings


def _require_closed_session(db, scope, gap):
    """Follow the last included hand to the first real break, across dates and stakes.

    Both reporting windows end before now. If any included hand is still in a
    live session, the latest included hand must belong to that session too.
    Only timestamps outside the selection are needed, never their outcomes.
    """
    where, params = scope_sql(db, scope)
    last = db.execute(f'SELECT MAX(h.played_at) {_HANDS} WHERE {where}', params).fetchone()[0]
    if last is None:
        raise Denied()
    rows = db.execute(f"""
        SELECT 1, h.played_at {_HANDS}
        WHERE h.workspace_id = ? AND hp.player_id = ? AND {H_CASH} AND {HP_CASH}
          AND h.played_at > ?
        ORDER BY h.played_at
    """, [scope.workspace_id, scope.player_id, last])
    # All hands have the same duration. Keep only the last start across batches.
    while True:
        batch = rows.fetchmany(512)
        sessions = split_sessions([(0, last), *batch], gap)
        if not batch or len(sessions) > 1:
            break
        last = sessions[0].last_start
    if is_live(sessions[0].end, datetime.now(), gap):
        raise Denied()


def _supplement(db, scope, metrics, demo, full_read):
    sessions, flop, field = [], {}, {}
    gap = max_break_seconds(db)
    _require_closed_session(db, scope, gap)
    if not (demo or full_read) and FLOP not in metrics:
        return sessions, {}
    for period in PERIODS:
        where, params = scope_sql(db, scope, period)
        if demo or full_read:
            hands = db.execute(f'SELECT h.id, h.played_at {_HANDS} WHERE {where}', params).fetchall()
            for i, session in enumerate(split_sessions(hands, gap), 1):
                if not full_read and len(session.members) < FLOOR:
                    raise Denied()
                sessions.append(dict(period=period, number=i, hands=len(session.members)))
        if FLOP in metrics:
            data = db.execute(f"""
                SELECT hp.postflop_ip, SUM({sql_case('C01')}), COUNT(*) {_HANDS}
                WHERE {where} AND COALESCE(hp.h2n_valid, TRUE) AND {sql_opp('C01')} = 1
                GROUP BY hp.postflop_ip
            """, params).fetchall()
            if any(ip is None for ip, _, _ in data):
                raise Denied()
            flop[period] = {'IP' if ip else 'OOP': (hits, opps) for ip, hits, opps in data}
        if FIELD in metrics:
            hits, opps = db.execute(f"""
                SELECT COALESCE(SUM({sql_case('P26F', 'v')}), 0), COUNT(*) {_HANDS}
                JOIN hand_players v ON v.hand_id=h.id AND v.workspace_id=h.workspace_id
                WHERE {where} AND {hp_cash('v')} AND v.player_id <> hp.player_id
                    AND COALESCE(v.h2n_valid, TRUE) AND v.h2n_pos='BB' AND {sql_opp('P26F', 'v')} = 1
            """, params).fetchone()
            field[period] = {'all': (hits, opps)}
    return sessions, {FLOP: flop, FIELD: field}


def _saved(db, workspace_id):
    """A generic BB vs raiser spot may include cold calls. Match the exact P26 row only."""
    metrics = dict(zip(('P26F', 'P26C', 'P26R'), DEFAULT, strict=True))
    matches = set()
    for spot in saved_spots._load(db, workspace_id).spots:
        if spot.session_type != 'cash':
            continue
        steps = {step['k']: step for step in spot.steps}
        if len(steps) != len(spot.steps) or steps.keys() - {'tsize', 'pos', 'raiser', 'row'}:
            continue
        if (steps.get('tsize', {}).get('v') != [6] or steps.get('pos', {}).get('v') != ['BB']
                or steps.get('row', {}).get('key') not in metrics):
            continue
        raiser = steps.get('raiser', {}).get('v')
        if raiser is None or raiser in (['BTN'], ['SB']):
            matches.add((metrics[steps['row']['key']], raiser[0] if raiser else 'all'))
    return matches


def build(db, scope, specs: list[MetricSpec], expires_at: int, include_saved: bool = False, *, full_read=False):
    # Full access already covers every hand. scope_sql still checks workspace,
    # hero, room, stake, session type and complete periods.
    demo = False if full_read else guard_scope(db, scope)
    floor = 0 if full_read else FLOOR
    metrics = {spec.name for spec in specs}
    if not (demo or full_read) and FIELD in metrics:
        raise Denied()
    sessions, supplementary = _supplement(db, scope, metrics, demo, full_read)
    replies = study_counts(db, scope) if any(spec.actions for spec in specs) else None
    matches = _saved(db, scope.workspace_id) if include_saved else None
    studies = []
    revision = handle()
    for group in dict.fromkeys(spec.group for spec in specs):
        selected = [spec for spec in specs if spec.group == group]
        study = handle()
        shared = dict(study=study, revision=revision, stat_version=STAT_VERSION,
                      scope=dict(format='cash_6max', seat='raiser' if group == 'formation' else 'BB',
                                 periods=list(PERIODS)))
        description = Description(**shared, metrics=[spec.name for spec in selected],
                                  definitions=[spec.public() for spec in selected],
                                  group_by=list(dict.fromkeys(('all', group))),
                                  expires_at=expires_at, demo=demo)
        results = []
        for spec in selected:
            rows = (_p26(replies, spec, floor) if spec.actions else
                    _rows(supplementary[spec.name], ('IP', 'OOP') if group == 'formation' else (), floor))
            results.append(Report(**shared, metric=spec.name, definition=spec.definition,
                                  group_by=group, rows=rows, warnings=_warnings(rows, group),
                                  interval='wilson_95_pct').model_dump())
        spots = [dict(metric=r['metric'], key=row['key'], ref=row['ref'],
                      saved=(r['metric'], row['key']) in matches
                      if matches is not None and r['metric'] in DEFAULT else None)
                 for r in results for row in r['rows']]
        studies.append(dict(description=description.model_dump(), reports=results,
                            spots=Spots(study=study, spots=spots).model_dump()['spots'],
                            sessions=Sessions(study=study, sessions=sessions).model_dump()["sessions"]))
    return studies
