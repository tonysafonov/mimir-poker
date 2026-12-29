"""Short-lived capabilities for previewed reports or one explicitly approved workspace."""
from dataclasses import dataclass, replace
from secrets import randbelow
from threading import Lock
import time

from pydantic import ValidationError

from .contracts import TOOLS, WORKSPACE_TOOLS
from .errors import Denied
from .projection import handle
from .registry import DEFAULT

TTL = 30 * 60


@dataclass
class Preview:
    token: str
    revision: str
    scope: dict
    studies: list
    expires_at: int
    database: dict | None = None

    def desktop(self):
        return dict(preview=self.token, revision=self.revision, scope=self.scope,
                    studies=self.studies, expires_at=self.expires_at, database=self.database)


def draft(key, count):
    if key not in ('BTN', 'SB'):
        raise Denied('unsupported_filter')
    return dict(kind='mimir-assignment', version=1, spot='vs_open', position='BB', opener=key,
                count=count, question=f'How would you respond to a larger open from {key}?')


def _find(studies, token):
    for item in studies:
        if item['description']['study'] == token:
            return item
    raise Denied('reference_expired')


def _select(preview, method, req):
    studies = preview.studies
    if method == 'list_studies':
        return dict(studies=[s['description'] for s in studies])
    if method == 'compare_breakdowns':
        if len(set(req.studies)) != len(req.studies):
            raise Denied('invalid_request')
        return dict(reports=[r for token in req.studies for r in _find(studies, token)['reports']])
    if not studies:
        raise Denied('reference_expired')
    study = _find(studies, req.study) if req.study else studies[0]
    if method == 'describe_study':
        return study['description']
    if method == 'list_sessions':
        return dict(study=req.study, sessions=study['sessions'])
    if method == 'list_spots':
        return dict(study=req.study, spots=study['spots'])
    if method == 'compare_stat':
        for report in study['reports']:
            if req.metric != report['metric']:
                continue
            if req.group_by == report['group_by']:
                return report
            if req.group_by == 'all':
                return {**report, 'group_by': 'all', 'rows': [report['rows'][-1]]}
        raise Denied('unsupported_filter')
    for report, definition in zip(study['reports'], study['description']['definitions'], strict=True):
        for row in report['rows']:
            if req.ref != row['ref']:
                continue
            cell = dict(study=req.study, ref=req.ref)
            if method == 'explain_cell':
                return {**cell, 'row': row, 'definition': definition, 'interval': report['interval']}
            if method == 'prepare_exercise' and report['metric'] in DEFAULT:
                return {**cell, 'assignment': draft(row['key'], req.count)}
            raise Denied('unsupported_filter')
    raise Denied('reference_expired')


def operation(preview, method, params):
    if method not in TOOLS:
        raise Denied('invalid_request')
    request, response, _ = TOOLS[method]
    try:
        req = request.model_validate(params)
    except ValidationError:
        raise Denied('invalid_request') from None
    if method in WORKSPACE_TOOLS:
        if preview.database is None:
            raise Denied()
        from .workspace import read
        value = read(preview, method, req)
    else:
        value = _select(preview, method, req)
    output = response.model_validate(value)
    if len(output.model_dump_json().encode()) > 65536:
        raise Denied()
    return output.model_dump()


class Grants:
    """One channel. Never hold the lock during a read or a tool call."""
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
            self._clear()
            self.channel = channel
            self.expires = int(time.time()) + TTL
            self.deadline = time.monotonic() + TTL
            self.code = f'{randbelow(1_000_000):06d}'
            return dict(code=self.code)

    def resume(self, channel, preview):
        """Give one authenticated client its own report handles and activity."""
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
            return self.channel, self.expires or int(time.time()) + TTL

    def offer(self, channel, preview):
        with self.lock:
            self._expire()
            if self.active or self.channel != channel:
                raise Denied('access_ended')
            # A disconnected demo preview must never be approved by a later client.
            if channel:
                self.preview = preview
            return preview.desktop()

    def approve(self, token, code, workspace_id, revision, personal_rights_confirmed=False, full_read_confirmed=False):
        with self.lock:
            self._expire()
            if not self.channel or self.code != code or self.active:
                raise Denied('access_ended')
            if (not self.preview or self.preview.token != token or
                    self.preview.scope['workspace_id'] != workspace_id or
                    self.preview.revision != revision):
                raise Denied('study_changed')
            if self.preview.database is not None:
                if not full_read_confirmed:
                    raise Denied()
            elif not personal_rights_confirmed and not self.preview.studies[0]['description']['demo']:
                raise Denied()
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
        start = time.monotonic()
        task = handle()
        with self.lock:
            self._check(channel)
            if self.busy:
                raise Denied('busy')
            self.busy = task
            original = self.preview
            # Construct the replacement off-lock. Publish it only after rechecking the grant.
            preview = replace(original) if method == 'open_study' else original
        status = 'access_ended'
        ref = None
        try:
            current = fingerprint()
            if current != preview.revision:
                if preview.expires_at or current is None:
                    raise Denied('study_changed')
                # An import or note invalidates the old comparison, not the grant.
                preview = replace(preview, revision=current, studies=[],
                                  scope={'workspace_id': preview.scope['workspace_id']})
            result = operation(preview, method, params)
            if fingerprint() != preview.revision:
                raise Denied('study_changed')
            if time.monotonic() - start > 5:
                raise Denied('timeout')
            status, ref = 'ok', result.get('ref')
            return result
        except Denied as error:
            status = error.code
            raise
        finally:
            with self.lock:
                # A Stop, disconnect or new client must also discard a completed response.
                self._check(channel)
                if self.busy != task or self.preview is not original:
                    raise Denied('access_ended')
                self.busy = None
                if status == 'study_changed':
                    if original.expires_at:
                        self._clear()
                    else:
                        self.preview = replace(original, studies=[])
                elif status == 'ok' and preview is not original:
                    self.preview = preview
                if status != 'study_changed' and method in TOOLS:
                    self.activity = [dict(method=method, time=int(time.time()), status=status, ref=ref,
                                          count=params['count'] if ref and method == 'prepare_exercise' else None),
                                     *self.activity[:19]]
