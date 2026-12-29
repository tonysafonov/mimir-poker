"""Pair each local MCP registration independently. The desktop still owns all queries and grants."""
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
from .client_config import CLIENTS, register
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
            if (isinstance(value.codex_id, str) and re.fullmatch('[a-f0-9]{64}', value.codex_id)
                    and value.analytics_version == 2 and value.session_type in ('cash', 'tournament')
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
        self.paths = {client: self.path if client == 'codex' else self.path.with_suffix('.' + client + '.json')
                      for client in CLIENTS}
        self.saved = {k: p for k, path in self.paths.items() if (p := Permission.load(path))}
        self.lock = Lock()
        self.temporary = Grants()
        self.pending_key = None
        self.sessions = {}

    def install(self, client, workspace_id, session_type, version, command, trust):
        db = app_db.get_read_cursor()
        name, db_id = _identity(db, workspace_id)
        with self.lock:
            if revision(db) != version:
                raise Denied('data_changed')
            saved = self.saved.get(client)
            if saved and (saved.workspace_id != workspace_id or saved.db_id != db_id or saved.session_type != session_type):
                raise Denied('revoke_first')
            try:
                digest = register(client, command, trust, saved.codex_id if saved else None)
                if trust and (not saved or saved.codex_id != digest):
                    permission = Permission(digest, db_id, workspace_id, name, session_type, analytics_version=2)
                    permission.save(self.paths[client])
                    self._drop(client)
                    self.saved[client] = permission
            except (OSError, KeyError):
                raise Denied('storage_error') from None
            return dict(trusted=bool(digest))

    def connect(self, channel, codex_id, client_id=None):
        with self.lock:
            client = next((k for k, p in self.saved.items()
                           if hmac.compare_digest(p.codex_id, (codex_id if k == 'codex' else client_id) or '')), None)
            saved = self.saved.get(client)
            if channel in self.sessions or channel == self.temporary.channel:
                raise Denied('busy')
            if not saved:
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
            if self.saved.get(client) is not saved:
                raise Denied('access_ended')
            grant = Grants()
            grant.resume(channel, preview)
            self.sessions[channel] = (client, grant)
            return {'remembered': True}

    def approve(self, body, version):
        with self.lock:
            grant = self.temporary
            if body.remember_codex:
                if ('codex' in self.saved or not self.pending_key or not body.analytics_confirmed
                        or not grant.preview or not grant.preview.database):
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
            self.saved['codex'] = permission
            grant.resume(grant.channel, grant.preview)
            self.sessions[grant.channel] = ('codex', grant)
            self.temporary = Grants()
            self.pending_key = None
            return {'remembered': True}

    def stop_temporary(self):
        with self.lock:
            return self.temporary.stop()

    def disconnect(self, channel):
        with self.lock:
            return self.sessions.pop(channel, (None, self.temporary))[1].stop(channel)

    def _drop(self, client):
        self.saved.pop(client, None)
        for channel, (owner, grant) in list(self.sessions.items()):
            if owner == client:
                grant.stop()
                del self.sessions[channel]

    def revoke(self, client='codex'):
        with self.lock:
            try:
                self.paths[client].unlink(missing_ok=True)
            except OSError:
                raise Denied('storage_error') from None
            self._drop(client)
            return {}

    def call(self, channel, method, params, fingerprint):
        with self.lock:
            client, grant = self.sessions.get(channel, (None, self.temporary))
            saved = self.saved.get(client)

        def checked():
            db = app_db.get_read_cursor()
            if _identity(db, saved.workspace_id)[1] != saved.db_id:
                raise Denied('access_ended')
            return revision(db)

        result = grant.call(channel, method, params, checked if saved else fingerprint)
        if saved:
            with self.lock:
                if self.sessions.get(channel) != (client, grant):
                    raise Denied('access_ended')
                # Keep the most recently used session's activity in the desktop panel.
                self.sessions[channel] = self.sessions.pop(channel)
        return result

    def status(self, workspace_id, fingerprint):
        with self.lock:
            version = fingerprint() if self.temporary.active or self.sessions else None
            result = self.temporary.status(workspace_id, version)
            if result['state'] == 'waiting' and self.pending_key and 'codex' not in self.saved:
                result['can_remember'] = True
            if result['state'] == 'closed':
                for owner, latest in reversed(self.sessions.values()):
                    if self.saved[owner].workspace_id == workspace_id and latest.preview.revision == version:
                        result = latest.status(workspace_id, version)
                        result.update(remembered=True, client=owner)
                        break
            for client, saved in self.saved.items():
                result[client] = dict(name=saved.name, workspace_id=saved.workspace_id, session_type=saved.session_type,
                                      sessions=sum(k == client for k, _ in self.sessions.values()))
            return result
