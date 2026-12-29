"""Internal UI and broker endpoints. Every route also goes through LocalAccess."""
from __future__ import annotations

import hmac
import os
import sys
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import Field, ValidationError

from app.study import revision
from app.db import get_read_cursor
from app.platform.contracts import Handle, Model, Session
from app.platform.errors import Denied
from app.platform.connections import Connections
from app.platform.client_config import Client
from app.platform.registry import Template

router = APIRouter(prefix='/platform/v1')
grants = Connections()


def _broker(x_mimir_broker: Annotated[str | None, Header()] = None):
    secret = os.getenv('MIMIR_BROKER_TOKEN')
    if (not secret or not x_mimir_broker or
            not hmac.compare_digest(secret.encode(), x_mimir_broker.encode())):
        raise HTTPException(status_code=403, detail='Forbidden')


class Channel(Model):
    channel: str = Field(pattern=r'^[a-f0-9]{32}$')


class Connect(Channel):
    client_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')
    codex_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')


class Call(Channel):
    method: str = Field(max_length=64)
    params: dict


class Approval(Model):
    preview: Handle
    code: str = Field(pattern=r'^[0-9]{6}$')
    workspace_id: int
    analytics_confirmed: bool = False
    remember_codex: bool = False


class DatabaseRequest(Model):
    workspace_id: int = Field(ge=1, le=2**31 - 1)
    session_type: Session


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
        return Denied('data_changed').envelope()


@router.post('/connect', dependencies=[Depends(_broker)])
def connect(body: Connect):
    return _reply(grants.connect, body.channel, body.codex_id, body.client_id)


@router.post('/disconnect', dependencies=[Depends(_broker)])
def disconnect(body: Channel):
    return _reply(grants.disconnect, body.channel)


@router.post('/call', dependencies=[Depends(_broker)])
def call(body: Call):
    if len(body.model_dump_json().encode()) > 16384:
        return Denied('invalid_request').envelope()
    return _reply(grants.call, body.channel, body.method, body.params, lambda: _revision(get_read_cursor()))


@router.post('/preview-database')
def preview_database(body: DatabaseRequest):
    def prepare():
        channel, _ = grants.temporary.pending()
        db = get_read_cursor()
        version = _revision(db)
        row = db.execute('SELECT name FROM workspaces WHERE id=?', [body.workspace_id]).fetchone()
        if not row or not version:
            raise Denied()
        return grants.temporary.offer(channel, version, body.model_dump(), row[0])
    return _reply(prepare)


@router.post('/approve')
def approve(body: Approval):
    return _reply(lambda: grants.approve(body, _revision(get_read_cursor())))


@router.post('/stop')
def stop():
    return _reply(grants.stop_temporary)


class ClientRequest(Model):
    client: Client


class InstallClient(ClientRequest):
    workspace_id: int = Field(ge=1, le=2**31 - 1)
    session_type: Session
    revision: str
    trust: bool


@router.post('/setup-info', dependencies=[Depends(_broker)])
def setup_info(body: DatabaseRequest):
    def info():
        db = get_read_cursor()
        version = revision(db)
        row = db.execute('SELECT name FROM workspaces WHERE id=?', [body.workspace_id]).fetchone()
        if not row:
            raise Denied()
        return dict(name=row[0], revision=version)
    return _reply(info)


@router.post('/setup-client', dependencies=[Depends(_broker)])
def setup_client(body: InstallClient):
    if not getattr(sys, 'frozen', False) or os.environ.get('APPIMAGE'):
        raise HTTPException(403, 'Desktop installation required')
    return _reply(grants.install, body.client, body.workspace_id, body.session_type, body.revision, sys.executable, body.trust)


@router.post('/revoke-client')
def revoke_client(body: ClientRequest):
    return _reply(grants.revoke, body.client)


@router.post('/revoke-codex')
def revoke_codex():
    return _reply(grants.revoke)


@router.get('/status')
def status(workspace_id: int):
    return _reply(grants.status, workspace_id, lambda: _revision(get_read_cursor()))


@router.post('/validate-template')
def validate_template(body: Template):
    return dict(result=dict(template=body.model_dump(exclude_none=True), metric=body.spec().public()))
