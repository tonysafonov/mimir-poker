"""Read the poker data of one explicitly approved workspace. No client SQL or paths."""
import json
from typing import get_args

from app.api import saved_spots, study_journal
from app.api.hands import get_hand
from app.models import HandAction
from app.concurrency import try_heavy_slot
from app.db import get_read_cursor
from app.session_scope import hands_scope, hp_scope
from app.study import StudyScope, study_options

from .contracts import ReadWorkspace
from .errors import Denied
from .projection import build
from .registry import BUILTINS, DEFAULT

# Stable order within a data revision. Every identifier here is server-owned.
_HAND_TABLES = {
    'board_cards': 'hand_id, board_number, card_order, street, card',
    'hand_tags': 'hand_id, tag',
    'hand_notes': 'hand_id',
}
_TOURNAMENTS = {'tournaments', 'tournament_results', 'tournament_summaries'}
_DOCUMENTS = {'journal': study_journal.journal_key, 'saved_spots': saved_spots.settings_key}


def _source(dataset, session, workspace):
    args = [workspace]
    if dataset == 'hands':
        return f'SELECT h.* FROM hands h WHERE h.workspace_id=? AND {hands_scope(session)}', args, 'played_at DESC, id'
    if dataset == 'hand_players':
        return f"""SELECT hp.*, p.username FROM hand_players hp JOIN players p ON p.id=hp.player_id
                   WHERE hp.workspace_id=? AND {hp_scope(session)}""", args, 'hand_id, seat, id'
    if dataset in _HAND_TABLES:
        return f"""SELECT t.* FROM {dataset} t JOIN hands h
                   ON h.id=t.hand_id AND h.workspace_id=t.workspace_id
                   WHERE t.workspace_id=? AND {hands_scope(session)}""", args, _HAND_TABLES[dataset]
    if dataset in _TOURNAMENTS:
        fields = '* EXCLUDE (source_name)' if dataset == 'tournament_summaries' else '*'
        order = 'site_id, tournament_id' + (', username' if dataset == 'tournament_results' else '')
        return f'SELECT {fields} FROM {dataset} WHERE workspace_id=?', args, order
    if dataset in _DOCUMENTS:
        return 'SELECT value FROM settings WHERE key=?', [_DOCUMENTS[dataset](workspace)], 'value'
    if dataset == 'hero_accounts':
        return 'SELECT * FROM hero_accounts WHERE workspace_id=?', args, 'site_id, username, source'
    if dataset == 'player_notes':
        return '''SELECT n.*, p.username FROM player_notes n JOIN players p ON p.id=n.player_id
                  WHERE n.workspace_id=?''', args, 'id'
    if dataset == 'checkpoints':
        return 'SELECT * FROM checkpoints WHERE workspace_id=?', args, 'id'
    raise Denied('invalid_request')


def _columns(db, source):
    sql, args, _ = source
    return [name for name, typ, *_ in db.execute(sql + ' LIMIT 0', args).description
            if name != 'workspace_id' and str(typ) != 'BLOB']


def _actions(db, workspace, req):
    # Imports keep actions in the history. Use the replay parser, not the empty actions table.
    if set(req.filters) != {'hand_id'} or req.text_offset:
        raise Denied('invalid_request')
    hid = req.filters['hand_id']
    exists = db.execute(f'SELECT 1 FROM hands h WHERE h.workspace_id=? AND h.id=? AND {hands_scope(req.session_type)}',
                        [workspace, hid]).fetchone()
    columns = req.columns or list(HandAction.model_fields)
    if not set(columns).issubset(HandAction.model_fields):
        raise Denied('invalid_request')
    actions = get_hand(hid, workspace, None).actions if exists else []
    end = req.offset + req.limit
    rows = [{k: None if v is None else str(v) for k, v in action.model_dump(include=set(columns)).items()}
            for action in actions[req.offset:end]]
    return dict(rows=rows, next_offset=end if end < len(actions) else None, next_text_offset=None)


def _page(db, workspace, req):
    if req.dataset == 'actions':
        return _actions(db, workspace, req)
    if req.dataset in _TOURNAMENTS and req.session_type != 'tournament':
        raise Denied('invalid_request')
    source = _source(req.dataset, req.session_type, workspace)
    sql, args, order = source
    fields = _columns(db, source)
    columns = req.columns or fields
    if (not set(columns).union(req.filters).issubset(fields) or len(set(columns)) != len(columns)
            or (req.text_offset and len(columns) != 1)):
        raise Denied('invalid_request')

    def ident(name):
        return '"' + name.replace('"', '""') + '"'

    selected = ', '.join(map(ident, columns))
    conditions = ' AND '.join(f'CAST({ident(name)} AS VARCHAR)=?' for name in req.filters) or 'TRUE'
    # Single-column reads support even a multi-megabyte journal in bounded chunks.
    size = 8000
    if len(columns) == 1:
        selected = f'substr(CAST({selected} AS VARCHAR), {req.text_offset + 1}, {size + 1})'
    query = f'SELECT {selected} FROM ({sql}) WHERE {conditions} ORDER BY {order} LIMIT ? OFFSET ?'
    cursor = db.execute(query, [*args, *req.filters.values(), req.limit + 1, req.offset])
    rows, used, next_row, next_text = [], 0, None, None
    for i in range(req.limit + 1):
        record = cursor.fetchone()
        if record is None:
            break
        if i == req.limit:
            next_row = req.offset + i
            break
        row = {k: None if v is None else str(v) for k, v in zip(columns, record)}
        if len(columns) == 1 and len(row[columns[0]] or '') > size:
            if rows:
                next_row = req.offset + i
                break
            row[columns[0]] = row[columns[0]][:size]
            next_text = req.text_offset + size
            rows.append(row)
            break
        used += len(json.dumps(row, ensure_ascii=False).encode())
        if used > 60000:
            if not rows:
                raise Denied('select_columns')
            next_row = req.offset + i
            break
        rows.append(row)
        if req.text_offset:
            next_row = req.offset + 1 if cursor.fetchone() else None
            break
    return dict(rows=rows, next_offset=next_row, next_text_offset=next_text)


def read(preview, method, req):
    workspace = preview.scope['workspace_id']
    with try_heavy_slot() as available:
        if not available:
            raise Denied('busy')
        db = get_read_cursor()
        db.execute('BEGIN')
        try:
            if method == 'describe_workspace':
                datasets = get_args(ReadWorkspace.model_fields['dataset'].annotation)
                return dict(columns={k: list(HandAction.model_fields) if k == 'actions'
                                     else _columns(db, _source(k, 'cash', workspace)) for k in datasets},
                            study_options=study_options(db, workspace))
            if method == 'read_workspace':
                return _page(db, workspace, req)
            if method != 'open_study':
                raise Denied('invalid_request')
            scope = StudyScope(workspace_id=workspace, player_id=req.player_id, site_id=req.site_id,
                               stakes=req.stakes, A=dict(date_from=req.a_from, date_to=req.a_to),
                               B=dict(date_from=req.b_from, date_to=req.b_to))
            keys = DEFAULT if req.metric == 'bb_vs_steal' else [req.metric]
            studies = build(db, scope, [BUILTINS[k] for k in keys], preview.expires_at,
                            include_saved=True, full_read=True)
            preview.scope = scope.model_dump()
            preview.studies = studies
            return dict(studies=[s['description'] for s in studies])
        finally:
            db.execute('ROLLBACK')
