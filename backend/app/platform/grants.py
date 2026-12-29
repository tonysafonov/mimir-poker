"""One channel per helper. Recheck the grant after every analytical read."""
from dataclasses import dataclass, replace
from secrets import randbelow, token_urlsafe
from threading import Lock
import time

from pydantic import ValidationError

from .contracts import MAX_BYTES, TOOLS
from .errors import Denied

TTL = 30 * 60


@dataclass(frozen=True)
class Preview:
    token: str
    revision: str
    scope: dict
    expires_at: int
    database: dict

    def desktop(self):
        return dict(preview=self.token, revision=self.revision, scope=self.scope,
                    expires_at=self.expires_at, database=self.database)


def operation(preview, method, params):
    if method not in TOOLS:
        raise Denied('invalid_request')
    request, response, _ = TOOLS[method]
    try:
        req = request.model_validate(params)
    except ValidationError:
        raise Denied('invalid_request') from None
    if method == 'connect':
        value = dict(connected=True, **preview.scope, expires_at=preview.expires_at)
    else:
        from .workspace import read
        value = read(preview, req)
    output = response.model_validate(value)
    if len(output.model_dump_json().encode()) > MAX_BYTES:
        raise Denied('result_too_large')
    return output.model_dump()


class Grants:
    """Never hold the grant lock while a worker processes a query."""

    def __init__(self):
        self.lock = Lock()
        self._clear()

    def _clear(self):
        self.channel = None
        self.code = None
        self.expires = 0
        self.deadline = 0
        self.preview = None
        self.active = False
        self.busy = None
        self.activity = []

    def _expire(self):
        if self.channel and self.expires and (time.monotonic() >= self.deadline or time.time() >= self.expires):
            self._clear()

    def connect(self, channel):
        with self.lock:
            self._expire()
            if self.channel:
                raise Denied('busy')
            self.channel = channel
            self.expires = int(time.time()) + TTL
            self.deadline = time.monotonic() + TTL
            self.code = f'{randbelow(1_000_000):06d}'
            return dict(code=self.code)

    def resume(self, channel, preview):
        with self.lock:
            self.channel = channel
            self.preview = replace(preview, expires_at=0)
            self.expires = self.deadline = 0
            self.active = True

    def stop(self, channel=None):
        with self.lock:
            if channel is None or self.channel == channel:
                self._clear()
            return {}

    def pending(self):
        with self.lock:
            self._expire()
            if self.active:
                raise Denied('busy')
            if not self.channel:
                raise Denied('access_ended')
            return self.channel, self.expires

    def offer(self, channel, version, scope, name):
        with self.lock:
            self._expire()
            if self.active or self.channel != channel:
                raise Denied('access_ended')
            self.preview = Preview(token_urlsafe(12), version, scope, self.expires, {'name': name})
            return self.preview.desktop()

    def approve(self, body, version):
        with self.lock:
            self._expire()
            if not self.channel or self.code != body.code or self.active:
                raise Denied('access_ended')
            if not body.analytics_confirmed:
                raise Denied()
            if (not self.preview or self.preview.token != body.preview or
                    self.preview.scope['workspace_id'] != body.workspace_id or
                    self.preview.revision != version):
                raise Denied('data_changed')
            self.active = True
            return dict(expires_at=self.expires)

    def status(self, workspace_id, revision):
        with self.lock:
            self._expire()
            if self.active and (self.preview.scope['workspace_id'] != workspace_id or
                                self.preview.revision != revision):
                self._clear()
            if not self.channel:
                return dict(state='closed')
            if not self.active:
                return dict(state='waiting', code=self.code, expires_at=self.expires)
            return dict(state='active', activity=self.activity[:], **self.preview.desktop())

    def _check(self, channel):
        self._expire()
        if self.channel != channel:
            raise Denied('access_ended')
        if not self.active:
            raise Denied('approval_required')

    def call(self, channel, method, params, fingerprint):
        task = object()
        with self.lock:
            self._check(channel)
            if self.busy:
                raise Denied('busy')
            self.busy = task
            original = preview = self.preview
        status = 'query_error'
        try:
            current = fingerprint()
            if current != preview.revision:
                if preview.expires_at or current is None:
                    raise Denied('data_changed')
                # The saved grant follows imports in the same database and session type.
                preview = replace(preview, revision=current)
            result = operation(preview, method, params)
            if fingerprint() != preview.revision:
                raise Denied('data_changed')
            status = 'ok'
            return result
        except Denied as error:
            status = error.code
            raise
        finally:
            with self.lock:
                # A disconnect, revocation or new client must also discard a completed result.
                self._check(channel)
                if self.busy is not task or self.preview is not original:
                    raise Denied('access_ended')
                self.busy = None
                if status == 'data_changed' and original.expires_at:
                    self._clear()
                else:
                    self.preview = preview
                    if method in TOOLS:
                        self.activity = [dict(method=method, time=int(time.time()), status=status),
                                         *self.activity[:19]]
