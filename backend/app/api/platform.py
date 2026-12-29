"""Internal UI and broker endpoints. Every route also goes through LocalAccess."""
from __future__ import annotations

import hmac
import os
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import Field, ValidationError

from app.concurrency import try_heavy_slot
from app.study import StudyScope, revision
from app.db import get_read_cursor
from app.platform.contracts import Handle, Model
from app.platform.errors import Denied
from app.platform.grants import Grants, Preview
from app.platform.projection import build, handle
from app.platform.registry import BUILTINS, DEFAULT, Template

router = APIRouter(prefix='/platform/v1')
grants = Grants()


def _broker(x_mimir_broker: Annotated[str | None, Header()] = None):
    secret = os.getenv('MIMIR_BROKER_TOKEN')
    if (not secret or not x_mimir_broker or
            not hmac.compare_digest(secret.encode(), x_mimir_broker.encode())):
        raise HTTPException(status_code=403, detail='Forbidden')


class Channel(Model):
    channel: str = Field(pattern=r'^[a-f0-9]{32}$')


class Call(Channel):
    method: str = Field(max_length=64)
    params: dict


class Approval(Model):
    preview: Handle
    code: str = Field(pattern=r'^[0-9]{6}$')
    workspace_id: int
    personal_rights_confirmed: bool = False
    full_read_confirmed: bool = False


class Request(Model):
    scope: StudyScope
    metrics: list[str] = Field(default_factory=lambda: list(DEFAULT), max_length=len(BUILTINS))
    template: Template | None = None
    include_saved: bool = False
    revision: str | None = None


def _revision(db):
    try:
        return revision(db)
    except HTTPException:
        return None


def _reply(fn, *args):
    try:
        return dict(result=fn(*args))
    except Denied as error:
        return error.envelope()
    except (ValidationError, ValueError, HTTPException):
        return Denied().envelope()
    except Exception:
        # A closed connection or restore must never pass database details to a helper.
        return Denied('study_changed').envelope()


@router.post('/connect', dependencies=[Depends(_broker)])
def connect(body: Channel):
    return _reply(grants.connect, body.channel)


@router.post('/disconnect', dependencies=[Depends(_broker)])
def disconnect(body: Channel):
    return _reply(grants.stop, body.channel)


@router.post('/call', dependencies=[Depends(_broker)])
def call(body: Call):
    if len(body.model_dump_json().encode()) > 16384:
        return Denied('invalid_request').envelope()
    return _reply(grants.call, body.channel, body.method, body.params, lambda: _revision(get_read_cursor()))


def _prepare(body):
    scope = body.scope
    channel, expires = grants.pending()
    if any(name not in BUILTINS for name in body.metrics):
        raise Denied('unsupported_filter')
    specs = {name: BUILTINS[name] for name in body.metrics}
    if body.template:
        spec = body.template.spec()
        specs[spec.name] = spec
    if not specs:
        raise Denied('unsupported_filter')
    with try_heavy_slot() as available:
        if not available:
            raise Denied('busy')
        db = get_read_cursor()
        db.execute('BEGIN')
        try:
            revision = _revision(db)
            if not revision or body.revision and body.revision != revision:
                raise Denied('study_changed')
            studies = build(db, scope, list(specs.values()), expires, body.include_saved)
        finally:
            db.execute('ROLLBACK')
        if _revision(db) != revision:
            raise Denied('study_changed')
    return grants.offer(channel, Preview(handle(), revision, scope.model_dump(mode='json'), studies, expires))


@router.post('/preview')
def preview(body: Request):
    return _reply(_prepare, body)


class DatabaseRequest(Model):
    workspace_id: int = Field(ge=1, le=2**31 - 1)
    scope: StudyScope | None = None


@router.post('/preview-database')
def preview_database(body: DatabaseRequest):
    def prepare():
        channel, expires = grants.pending()
        db = get_read_cursor()
        version = _revision(db)
        row = db.execute('SELECT name FROM workspaces WHERE id=?', [body.workspace_id]).fetchone()
        if not row or not version:
            raise Denied()
        scope = {'workspace_id': body.workspace_id}
        studies = []
        if body.scope:
            if body.scope.workspace_id != body.workspace_id:
                raise Denied()
            scope = body.scope.model_dump()
            with try_heavy_slot() as available:
                if not available:
                    raise Denied('busy')
                studies = build(db, body.scope, [BUILTINS[k] for k in DEFAULT], expires, full_read=True)
            if version != _revision(db):
                raise Denied('study_changed')
        return grants.offer(channel, Preview(handle(), version, scope, studies, expires, database={'name': row[0]}))
    return _reply(prepare)


@router.post('/approve')
def approve(body: Approval):
    return _reply(lambda: grants.approve(body.preview, body.code, body.workspace_id, _revision(get_read_cursor()),
                                         body.personal_rights_confirmed, body.full_read_confirmed))


@router.post('/stop')
def stop():
    return _reply(grants.stop)


@router.get('/status')
def status(workspace_id: int):
    return _reply(lambda: grants.status(workspace_id, _revision(get_read_cursor()) if grants.active else None))


@router.post('/validate-template')
def validate_template(body: Template):
    return dict(result=dict(template=body.model_dump(exclude_none=True), metric=body.spec().public()))
