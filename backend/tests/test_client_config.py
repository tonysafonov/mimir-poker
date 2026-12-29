import hashlib
import json
import os
import sys
import tomllib
from pathlib import Path

import pytest

from app.platform import client_config as cc
from app.platform.errors import Denied

COMMAND = '/Applications/Mimir Poker.app/Contents/Resources/backend/ohm-backend'


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    for key in ('HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME'):
        monkeypatch.setenv(key, str(tmp_path))
    for key in ('CODEX_HOME', 'CLAUDE_CONFIG_DIR'):
        monkeypatch.delenv(key, raising=False)


def entry(client, path):
    if client == 'codex':
        return tomllib.loads(path.read_text())['mcp_servers']['mimir']
    return json.loads(path.read_text())['mcpServers']['mimir']


@pytest.mark.parametrize('client', cc.CLIENTS)
def test_install_upgrade_repeat_and_rotate(client, tmp_path):
    path = cc.config_path(client)
    assert path.is_relative_to(tmp_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    previous = '# keep\n[mcp_servers.other]\ncommand="existing"\n' if client == 'codex' else '{"mcpServers":{"other":{"args":[]}},"private":"keep"}'
    path.write_text(previous)
    assert cc.register(client, COMMAND, False, None) is None
    assert 'env' not in entry(client, path)
    digest = cc.register(client, COMMAND, True, None)
    server = entry(client, path)
    assert server['command'] == COMMAND and server['args'] == ['mcp']
    key = next(iter(server['env'].values()))
    assert len(key) == 64 and hashlib.sha256(key.encode()).hexdigest() == digest
    if os.name != 'nt':
        assert path.stat().st_mode & 0o077 == 0
    if client == 'codex':
        assert previous in path.read_text()
    else:
        doc = json.loads(path.read_text())
        assert doc['private'] == 'keep' and doc['mcpServers']['other'] == {'args': []}
    before = path.read_bytes()
    assert cc.register(client, COMMAND, True, digest) == digest
    assert path.read_bytes() == before
    assert cc.register(client, COMMAND, True, None) != digest


@pytest.mark.parametrize('client', cc.CLIENTS)
def test_new_config_and_conflicts(client):
    path = cc.config_path(client)
    cmd = r'C:\Program Files\Тест\backend.exe'
    assert cc.register(client, cmd, True, None)
    assert entry(client, path)['command'] == cmd
    original = path.read_bytes()
    with pytest.raises(Denied):
        cc.register(client, COMMAND, True, None)
    assert path.read_bytes() == original
    path.write_text('not valid [')
    with pytest.raises(Denied):
        cc.register(client, COMMAND, False, None)
    assert path.read_text() == 'not valid ['


def test_concurrent_edit_and_symlink_are_not_overwritten(tmp_path):
    path = tmp_path / 'config.toml'
    path.write_bytes(b'changed')
    with pytest.raises(Denied):
        cc._write(path, b'original', b'new')
    if sys.platform != 'win32':
        link = tmp_path / 'link'
        link.symlink_to(path)
        with pytest.raises(Denied):
            cc._read(link)
    assert path.read_bytes() == b'changed'
