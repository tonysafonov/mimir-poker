"""Internal UI and broker endpoints. Every route also goes through LocalAccess."""
from __future__ import annotations

import hmac
import os
import sys
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import Field, ValidationError

from app.platform.contracts import Model
from app.platform.errors import Denied
from app.platform.connections import Connections
from app.platform.client_config import Client, register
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


class Call(Channel):
    method: str = Field(max_length=64)
    params: dict


class Switch(Model):
    workspace_id: int = Field(ge=1, le=2**31 - 1)
    enabled: bool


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
def connect(body: Channel):
    return _reply(grants.connect, body.channel)


@router.post('/disconnect', dependencies=[Depends(_broker)])
def disconnect(body: Channel):
    return _reply(grants.disconnect, body.channel)


@router.post('/call', dependencies=[Depends(_broker)])
def call(body: Call):
    if len(body.model_dump_json().encode()) > 16384:
        return Denied('invalid_request').envelope()
    return _reply(grants.call, body.channel, body.method, body.params)


class Replay(Model):
    token: str = Field(pattern=r'^[a-zA-Z0-9_-]{32}$')
    workspace_id: int
    reveal: bool = False


@router.post('/replay')
def replay(body: Replay):
    return _reply(grants.replay, body.token, body.workspace_id, body.reveal)


@router.post('/switch')
def switch(body: Switch):
    return _reply(grants.toggle, body.enabled, body.workspace_id)


class ClientRequest(Model):
    client: Client


@router.post('/setup-client', dependencies=[Depends(_broker)])
def setup_client(body: ClientRequest):
    if not getattr(sys, 'frozen', False) or os.environ.get('APPIMAGE'):
        raise HTTPException(403, 'Desktop installation required')

    def install():
        try:
            register(body.client, sys.executable)
        except (OSError, KeyError):
            raise Denied('storage_error') from None
        return dict(configured=True)
    return _reply(install)


@router.get('/status')
def status():
    return _reply(grants.status)


@router.post('/validate-template')
def validate_template(body: Template):
    return dict(result=dict(template=body.model_dump(exclude_none=True), metric=body.spec().public()))
