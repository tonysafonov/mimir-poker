"""Pair a Codex registration once. The desktop still owns all queries and grants."""
from dataclasses import dataclass
import hmac
import json
import os
import re
from secrets import token_urlsafe
from pathlib import Path
import tempfile
from threading import Lock

from app import data_version, db as app_db
from app.study import revision
from .errors import Denied
from .grants import Grants, Preview


@dataclass(frozen=True)
class Permission:
    # Only the digest is kept by the desktop. The key belongs to the client.
    codex_id: str
    db_id: str
    workspace_id: int
    name: str
    session_type: str
    analytics_version: int

    @classmethod
    def load(cls, path):
        try:
            value = cls(**json.loads(path.read_text(encoding='utf-8')))
            if (isinstance(value.codex_id, str) and re.fullmatch("[a-f0-9]{64}", value.codex_id)
                    and value.analytics_version == 2 and value.session_type in ("cash", "tournament")
                    and isinstance(value.db_id, str) and value.db_id
                    and type(value.workspace_id) is int and isinstance(value.name, str)):
                return value
        except (OSError, ValueError, TypeError):
            pass
        return None

    def save(self, path):
        # Sidecar only: exporting or restoring a database must not transfer authority.
        f = tempfile.NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', delete=False)
        try:
            with f:
                json.dump(vars(self), f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def _identity(db, workspace_id):
    row = db.execute("""SELECT w.name, s.value FROM workspaces w, settings s
                        WHERE w.id=? AND s.key=?""", [workspace_id, data_version.DB_ID_KEY]).fetchone()
    if not row or not row[1]:
        raise Denied('access_ended')
    return row


class Connections:
    """One temporary pairing lane plus independent sessions using the saved key."""
    def __init__(self, path=None):
        self.path = path or app_db.DB_PATH.with_suffix('.codex-access.json')
        self.saved = Permission.load(self.path)
        self.lock = Lock()
        self.temporary = Grants()
        self.pending_key = None
        self.sessions = {}

    def connect(self, channel, codex_id):
        with self.lock:
            saved = self.saved
            if channel in self.sessions or channel == self.temporary.channel:
                raise Denied('busy')
            if not saved or not codex_id or not hmac.compare_digest(saved.codex_id, codex_id):
                result = self.temporary.connect(channel)
                self.pending_key = codex_id
                return result

        db = app_db.get_read_cursor()
        name, db_id = _identity(db, saved.workspace_id)
        if saved.db_id != db_id:
            raise Denied('access_ended')
        scope = dict(workspace_id=saved.workspace_id, session_type=saved.session_type)
        preview = Preview(token_urlsafe(12), revision(db), scope, 0, {'name': name})
        with self.lock:
            if self.saved is not saved:
                raise Denied('access_ended')
            grant = Grants()
            grant.resume(channel, preview)
            self.sessions[channel] = grant
            return {'remembered': True}

    def approve(self, body, version):
        with self.lock:
            grant = self.temporary
            if body.remember_codex:
                if (self.saved or not self.pending_key or not body.analytics_confirmed):
                    raise Denied()
                db = app_db.get_read_cursor()
                name, db_id = _identity(db, body.workspace_id)
                if revision(db) != version:
                    raise Denied('data_changed')
            result = grant.approve(body, version)
            if not body.remember_codex:
                return result
            permission = Permission(self.pending_key, db_id, body.workspace_id, name,
                                    grant.preview.scope['session_type'], analytics_version=2)
            try:
                permission.save(self.path)
            except OSError:
                grant.stop()
                raise Denied('storage_error') from None
            self.saved = permission
            grant.resume(grant.channel, grant.preview)
            self.sessions[grant.channel] = grant
            self.temporary = Grants()
            self.pending_key = None
            return {'remembered': True}

    def stop_temporary(self):
        with self.lock:
            return self.temporary.stop()

    def disconnect(self, channel):
        with self.lock:
            return self.sessions.pop(channel, self.temporary).stop(channel)

    def revoke(self):
        with self.lock:
            try:
                self.path.unlink(missing_ok=True)
            except OSError:
                raise Denied('storage_error') from None
            self.saved = None
            for grant in self.sessions.values():
                grant.stop()
            self.sessions.clear()
            return {}

    def call(self, channel, method, params, fingerprint):
        with self.lock:
            grant = self.sessions.get(channel)
            saved = self.saved if grant else None
            if not grant:
                grant = self.temporary

        def checked():
            db = app_db.get_read_cursor()
            if _identity(db, saved.workspace_id)[1] != saved.db_id:
                raise Denied('access_ended')
            return revision(db)

        result = grant.call(channel, method, params, checked if saved else fingerprint)
        if saved:
            with self.lock:
                if self.sessions.get(channel) is not grant:
                    raise Denied('access_ended')
                # Keep the most recently used session's activity in the desktop panel.
                self.sessions[channel] = self.sessions.pop(channel)
        return result

    def status(self, workspace_id, fingerprint):
        with self.lock:
            saved = self.saved
            version = fingerprint() if self.temporary.active or self.sessions else None
            result = self.temporary.status(workspace_id, version)
            if result['state'] == 'waiting' and self.pending_key and not saved:
                result['can_remember'] = True
            if saved:
                meta = dict(name=saved.name, workspace_id=saved.workspace_id, session_type=saved.session_type,
                            sessions=len(self.sessions))
                if self.sessions and workspace_id == saved.workspace_id and result['state'] == 'closed':
                    latest = next(reversed(self.sessions.values()))
                    if latest.preview.revision == version:
                        result = latest.status(workspace_id, version)
                        result['remembered'] = True
                result['codex'] = meta
            return result
