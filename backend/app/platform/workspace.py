"""Only trusted, fixed projections run on the live cursor. Stream batches to a fresh process."""
from __future__ import annotations

import json
import multiprocessing
from threading import Timer
import time

import pyarrow as pa

from app import data_generation
from app.concurrency import try_heavy_slot
from app.db import get_read_cursor
from app.duck import finish
from app.session_scope import hands_scope, hp_scope
from app.study import revision

from . import action_cache
from .catalog import TOURNAMENTS, catalog, describe
from .contracts import Describe, TIMEOUT_MS
from .decisions import ACTIONS_TYPES, DECISIONS_SQL, action_rows
from .errors import Denied, MESSAGES
from .sandbox import dependencies, worker

_EXPORT_SECONDS = 45
_TYPES = {'VARCHAR': pa.string(), 'DOUBLE': pa.float64(), 'INTEGER': pa.int32(), 'BOOLEAN': pa.bool_()}
_ACTION_SCHEMA = pa.schema([(key, _TYPES[value]) for key, value in ACTIONS_TYPES.items()])


# Keep the wide seat table out of decisions-only queries. If the caller also
# references a dependency directly it still gets the complete public schema.
_DECISION_FIELDS = {
    'hands': ('id', 'played_at', 'stakes', 'site_id', 'session_type'),
    'hand_players': ('hand_id', 'player_id', 'position', 'pot_type', 'card1', 'card2', 'went_to_showdown',
                     'hv_flop', 'hv_turn', 'hv_river', 'line_preflop', 'line_flop', 'line_turn'),
}


def _sources(workspace_id, session_type, direct=None):
    tables = catalog(session_type)

    def fields(name, alias):
        columns = tables[name][2]
        if direct is not None and name not in direct:
            columns = _DECISION_FIELDS.get(name, columns)
        return ', '.join(f'{alias}.{column}' for column in columns)

    scope = f'h.workspace_id=? AND {hands_scope(session_type)}'
    seated = f"""FROM hand_players hp JOIN hands h ON h.workspace_id=hp.workspace_id AND h.id=hp.hand_id
                 WHERE {scope} AND {hp_scope(session_type)}"""
    queries = {
        'hands': (f"SELECT {fields('hands', 'h')} FROM hands h WHERE {scope}", [workspace_id]),
        'hand_players': (f"SELECT {fields('hand_players', 'hp')} {seated}", [workspace_id]),
        'board_cards': (f"""SELECT {fields('board_cards', 'b')} FROM board_cards b JOIN hands h
                            ON h.workspace_id=b.workspace_id AND h.id=b.hand_id WHERE {scope}""", [workspace_id]),
        'players': (f"""SELECT p.id, p.site_id, p.username, EXISTS (
                         SELECT 1 FROM hero_accounts a JOIN workspaces w ON a.workspace_id=w.id
                         WHERE a.workspace_id=? AND a.username=p.username AND a.site_id=p.site_id
                         AND (a.source='manual' OR w.hero_auto_detect)) AS is_hero
                         FROM players p WHERE p.id IN (SELECT hp.player_id {seated})""",
                    [workspace_id, workspace_id]),
        'sites': ('SELECT id, name, code FROM sites', []),
    }
    if session_type == 'tournament':
        for name in TOURNAMENTS:
            queries[name] = (f"SELECT {fields(name, 't')} FROM {name} t WHERE t.workspace_id=?", [workspace_id])
    return queries


def _encode(batch):
    sink = pa.BufferOutputStream()
    # Keep a complete replay in the bounded cache and send fewer bytes per query.
    options = pa.ipc.IpcWriteOptions(compression='zstd')
    with pa.ipc.new_stream(sink, batch.schema, options=options) as writer:
        writer.write_batch(batch)
    return sink.getvalue()


def _batches(db, sql, args):
    finish(db)
    stream = db.sql(sql, params=args or None).to_arrow_reader(16_384)
    with stream:
        # Always send the schema so empty samples are still queryable.
        if (first := next(stream, None)) is None:
            yield _encode(pa.RecordBatch.from_pylist([], schema=stream.schema))
            return
        yield _encode(first)
        for batch in stream:
            yield _encode(batch)


def _action_batches(db, workspace_id, session_type, deadline, added=None):
    # Only the application process sees the serialized replay and original history.
    # Joining through both workspace and hand prevents duplicate room IDs crossing scopes.
    restriction = 'AND hp.hand_id IN (SELECT unnest(?))' if added is not None else ''
    args = [workspace_id, added, workspace_id] if added is not None else [workspace_id, workspace_id]
    sql = f"""
        WITH seats AS (
            SELECT hp.hand_id, list(p.username) AS names, list(hp.player_id) AS ids,
                   any_value(hp.h2n_seq) AS blob
            FROM hand_players hp JOIN players p ON p.id=hp.player_id
            WHERE hp.workspace_id=? AND {hp_scope(session_type)} {restriction}
            GROUP BY hp.hand_id
        )
        SELECT h.id, h.raw_text, h.site_id, s.names, s.ids, s.blob
        FROM hands h JOIN seats s ON h.id=s.hand_id
        WHERE h.workspace_id=? AND {hands_scope(session_type)}
    """
    finish(db)
    stream = db.sql(sql, params=args).to_arrow_reader(256)
    rows = []

    def encode_rows():
        columns = zip(*rows, strict=True) if rows else [[] for _ in _ACTION_SCHEMA]
        return _encode(pa.RecordBatch.from_arrays(
            [pa.array(values, type=field.type) for field, values in zip(_ACTION_SCHEMA, columns, strict=True)],
            schema=_ACTION_SCHEMA))

    with stream:
        for batch in stream:
            if time.monotonic() > deadline:
                raise Denied('timeout')
            for hand in batch.to_pylist():
                if not hand['raw_text']:
                    continue
                ids = dict(zip(hand['names'], hand['ids'], strict=True))
                try:
                    rows.extend(action_rows(hand['id'], hand['raw_text'], ids, hand['site_id'], hand['blob']))
                except (KeyError, TypeError, ValueError, IndexError, ArithmeticError, AttributeError):
                    # The hand still counts in hands. Do not synthesize a partial line.
                    continue
            if len(rows) >= 16_384:
                yield encode_rows()
                rows.clear()
    if rows or added is None:
        yield encode_rows()


def _actions(db, preview, deadline):
    workspace, game = preview.scope['workspace_id'], preview.scope['session_type']
    scope = (preview.db_id, workspace, game)
    generation = data_generation.current()
    old = action_cache.lookup(scope, preview.revision, generation, preview.cache_epoch)
    if old and old.revision == preview.revision:
        yield from old.blocks
        return

    # Count in the same read transaction as the export. An append notification
    # may race the commit or repeat an ID. Fall back if it cannot explain growth.
    scoped = f'FROM hands h WHERE h.workspace_id=? AND {hands_scope(game)}'
    hands = db.execute('SELECT count(*) ' + scoped, [workspace]).fetchall()[0][0]
    added = None
    saved = []
    if old and hands >= old.hands:
        changes = data_generation.changes_since(old.generation, workspace)
        if changes is not None:
            ids = []
            if changes:
                ids = [r[0] for r in db.execute('SELECT h.id ' + scoped +
                       ' AND h.id IN (SELECT unnest(?))', [workspace, changes]).fetchall()]
            if old.hands + len(ids) == hands:
                added = ids
                saved.extend(old.blocks)
                yield from old.blocks

    size = sum(map(len, saved))
    if added is None or added:
        for block in _action_batches(db, workspace, game, deadline, added):
            size += len(block)
            if size <= action_cache.LIMIT:
                saved.append(block)
            else:
                saved.clear()
            yield block
    if saved and revision(db) == preview.revision:
        entry = action_cache.Entry(scope, preview.revision, generation, hands, tuple(saved))
        action_cache.publish(entry, preview.cache_epoch)


def _export(pipe, preview, tables, deadline):
    if not set(tables) <= catalog(preview.scope['session_type']).keys():
        raise Denied('scope_denied')
    sources = _sources(**preview.scope, direct=tables)
    db = get_read_cursor()
    db.execute('BEGIN TRANSACTION READ ONLY')
    try:
        for name in dependencies(tables):
            batches = _actions(db, preview, deadline) if name == 'actions' else _batches(db, *sources[name])
            for data in batches:
                if time.monotonic() >= deadline:
                    raise Denied('timeout')
                pipe.send_bytes(data)
            pipe.send_bytes(b'')
    finally:
        db.execute('ROLLBACK')


def _receive(pipe, deadline):
    if not pipe.poll(max(0.0, deadline - time.monotonic())):
        raise Denied('timeout')
    message = json.loads(pipe.recv_bytes(65536))
    if 'error' in message:
        code = message['error']
        raise Denied(code if code in MESSAGES else 'query_error')
    return message


def _query(preview, sql):
    # Spawn (including on Linux): never inherit DuckDB buffers or a live database handle.
    context = multiprocessing.get_context('spawn')
    parent, child = context.Pipe()
    known = set(catalog(preview.scope['session_type']))
    process = context.Process(target=worker, args=(child, sql, known, DECISIONS_SQL), daemon=True)
    deadline = time.monotonic() + _EXPORT_SECONDS
    with parent, child:
        process.start()
        child.close()
        # A wedged reader cannot keep the exporting thread blocked on a full pipe.
        watchdog = Timer(_EXPORT_SECONDS + TIMEOUT_MS / 1000, process.kill)
        watchdog.start()
        try:
            tables = _receive(parent, deadline)['tables']
            _export(parent, preview, tables, deadline)
            _receive(parent, deadline)
            return _receive(parent, time.monotonic() + TIMEOUT_MS / 1000)['result']
        except (EOFError, OSError):
            raise Denied('timeout' if time.monotonic() >= deadline else 'resource_limit') from None
        finally:
            watchdog.cancel()
            if process.is_alive():
                process.kill()
            process.join()
            process.close()


def read(preview, req):
    session = preview.scope['session_type']
    if isinstance(req, Describe):
        return describe(get_read_cursor(), session, req.table, _sources(**preview.scope))
    with try_heavy_slot() as available:
        if not available:
            raise Denied('busy')
        return _query(preview, req.sql)
