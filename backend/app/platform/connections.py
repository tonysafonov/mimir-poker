"""One persistent, workspace-bound switch for the private desktop broker."""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import tempfile
from threading import Lock
from secrets import token_urlsafe
import time

from pydantic import ValidationError

from app import data_version, db as app_db
from app.study import revision
from . import action_cache
from .contracts import MAX_BYTES, TOOLS, Model
from .errors import Denied


class Selection(Model):
    db_id: str
    workspace_id: int


@dataclass
class Session:
    session_type: str = 'cash'
    busy: bool = False
    pending: tuple[str, 'Snapshot', Model] | None = None


@dataclass(frozen=True)
class Snapshot:
    revision: str
    scope: dict
    db_id: str
    cache_epoch: int


def operation(snapshot, method, req):
    if method == 'show':
        from .replay import project
        value = project(snapshot.scope, req)
    elif method == 'connect':
        value = dict(connected=True, **snapshot.scope, expires_at=0)
    else:
        from .workspace import read
        value = read(snapshot, req)
    timeline = value.pop('_inline', None) if method == 'show' else None
    output = TOOLS[method][1].model_validate(value)
    result = output.model_dump()
    size = len(output.model_dump_json().encode())
    if timeline:
        result['_inline'] = timeline
        # Reserve room for the envelope and the session-bound quiz token.
        size += len(json.dumps(timeline, ensure_ascii=False, separators=(',', ':')).encode()) + 128
    if size > MAX_BYTES:
        raise Denied('result_too_large')
    return result


def _identity(db, workspace_id):
    return db.execute("""SELECT w.name, s.value FROM workspaces w, settings s
                         WHERE w.id=? AND s.key=?""", [workspace_id, data_version.DB_ID_KEY]).fetchone()


class Connections:
    def __init__(self, path=None):
        # Never inherit a grant from an exported database or an old client registration.
        self.path = path or app_db.DB_PATH.with_suffix('.mcp-access.json')
        try:
            self.selection = Selection.model_validate_json(self.path.read_bytes())
        except (OSError, ValidationError):
            self.selection = None
        self.lock = Lock()
        self.sessions = {}
        self.pending_replay = None
        self.activity = []

    def _clear(self):
        action_cache.clear()
        self.selection = None
        self.sessions.clear()
        self.pending_replay = None
        self.activity.clear()

    def _current(self, db):
        selection = self.selection
        if selection:
            row = _identity(db, selection.workspace_id)
            if row and row[1] and row[1] == selection.db_id:
                return row[0]
            self._clear()
        return None

    def toggle(self, enabled, workspace_id):
        with self.lock:
            try:
                if not enabled:
                    self._clear()
                    self.path.unlink(missing_ok=True)
                    return {'enabled': False}
                db = app_db.get_read_cursor()
                if self._current(db) is not None:
                    if self.selection.workspace_id != workspace_id:
                        raise Denied('scope_denied')
                    return {'enabled': True}
                row = _identity(db, workspace_id)
                if not row or not row[1]:
                    raise Denied('data_changed')
                selection = Selection(db_id=row[1], workspace_id=workspace_id)
                f = tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False)
                try:
                    with f:
                        f.write(selection.model_dump_json().encode())
                        f.flush()
                        os.fsync(f.fileno())
                    os.replace(f.name, self.path)
                finally:
                    Path(f.name).unlink(missing_ok=True)
                self.selection = selection
                return {'enabled': True}
            except OSError:
                raise Denied('storage_error') from None

    def status(self):
        with self.lock:
            name = self._current(app_db.get_read_cursor()) if self.selection else None
            return dict(enabled=self.selection is not None, name=name,
                        workspace_id=self.selection.workspace_id if self.selection else None,
                        sessions=len(self.sessions), activity=self.activity[:])

    def connect(self, channel):
        with self.lock:
            if not self.selection or self._current(app_db.get_read_cursor()) is None:
                raise Denied('mcp_disabled')
            if channel in self.sessions:
                raise Denied('busy')
            self.sessions[channel] = Session()
            return {'connected': True}

    def disconnect(self, channel):
        with self.lock:
            self.sessions.pop(channel, None)
            return {}

    def replay(self, token, workspace_id, reveal):
        from .replay import project
        db = app_db.get_read_cursor()
        with self.lock:
            current = self.pending_replay
            if not current or current[0] != token or self._current(db) is None:
                raise Denied('access_ended')
            _, snapshot, request = current
        if workspace_id != snapshot.scope['workspace_id'] or revision(db) != snapshot.revision:
            raise Denied('data_changed')
        result = project(snapshot.scope, request, desktop=True, reveal=reveal)
        with self.lock:
            if current is not self.pending_replay or self._current(db) is None or revision(db) != snapshot.revision:
                raise Denied('access_ended')
        return result

    def call(self, channel, method, params):
        if method not in TOOLS:
            raise Denied('invalid_request')
        try:
            req = TOOLS[method][0].model_validate(params)
        except ValidationError:
            raise Denied('invalid_request') from None
        db = app_db.get_read_cursor()
        with self.lock:
            session = self.sessions.get(channel)
            if not session or self._current(db) is None:
                raise Denied('access_ended')
            if session.busy:
                raise Denied('busy')
            game = req.session_type if method == 'connect' else session.session_type
            scope = dict(workspace_id=self.selection.workspace_id, session_type=game)
            db_id, token = self.selection.db_id, action_cache.epoch()
            session.busy = True
        status = 'query_error'
        try:
            snapshot = Snapshot(revision(db), scope, db_id, token)
            if method == 'show' and req.reveal_token:
                pending = session.pending
                if not pending or pending[0] != req.reveal_token or pending[1] != snapshot:
                    raise Denied('replay_unavailable')
                req = pending[2].model_copy(update={'mode': 'replay'})
            result = operation(snapshot, method, req)
            if revision(db) != snapshot.revision:
                raise Denied('data_changed')
            status = 'ok'
            return result
        except Denied as exc:
            status = exc.code
            raise
        finally:
            # Off, disconnect or a database replacement also discards in-flight answers.
            # Identity matters even if the same channel was opened again.
            with self.lock:
                session.busy = False
                if self.sessions.get(channel) is not session or self._current(db) is None:
                    raise Denied('access_ended')
                if status == 'ok':
                    session.session_type = game
                    if method == 'connect':
                        session.pending = None
                    if method == 'show' and req.surface == 'inline' and req.mode == 'quiz':
                        token = token_urlsafe(24)
                        session.pending = (token, snapshot, req)
                        result['_inline']['token'] = token
                    if method == 'show' and req.surface == 'desktop':
                        # Only the Electron broker gets the one active desktop reference.
                        token = token_urlsafe(24)
                        self.pending_replay = (token, snapshot, req)
                        result['_desktop'] = dict(token=token, workspace_id=scope['workspace_id'])
                self.activity = [dict(method=method, time=int(time.time()), status=status),
                                 *self.activity[:19]]
