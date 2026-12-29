"""Install a stdio registration in one local user config. No client-supplied paths."""
import json
import os
from pathlib import Path
import sys
import tempfile
import tomllib
from typing import Literal

from .errors import Denied

Client = Literal['codex', 'claude-desktop', 'claude-code', 'cursor']
CLIENTS = ('codex', 'claude-desktop', 'claude-code', 'cursor')


def config_path(client: Client) -> Path:
    home = Path.home()
    if client == 'codex':
        return Path(os.environ.get('CODEX_HOME') or home / '.codex') / 'config.toml'
    if client == 'cursor':
        return home / '.cursor/mcp.json'
    if client == 'claude-code':
        return Path(os.environ.get('CLAUDE_CONFIG_DIR') or home) / '.claude.json'
    if client != 'claude-desktop':
        raise Denied('invalid_request')
    if sys.platform == 'darwin':
        root = home / 'Library/Application Support'
    elif sys.platform == 'win32':
        root = Path(os.environ['APPDATA'])
    else:
        root = Path(os.environ.get('XDG_CONFIG_HOME') or home / '.config')
    return root / 'Claude/claude_desktop_config.json'


def _unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError('Duplicate key')
    return dict(pairs)


def _read(path):
    if not path.is_absolute() or path.is_symlink() or path.parent.is_symlink():
        raise Denied('config_conflict')
    if not path.exists():
        return None
    if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise Denied('config_conflict')
    return path.read_bytes()


def _write(path, original, content):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        if _read(path) != original:
            raise Denied('config_conflict')
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def register(client: Client, command: str):
    """Install the local command only. Leave matching entries and unrelated settings intact."""
    path = config_path(client)
    original = _read(path)
    codex = client == 'codex'
    try:
        source = (original or b'').decode('utf-8-sig')
        doc = tomllib.loads(source) if codex else json.loads(source if original is not None else '{}', object_pairs_hook=_unique)
        servers = doc.setdefault('mcp_servers' if codex else 'mcpServers', {})
        existed = 'mimir' in servers
        entry = servers.setdefault('mimir', dict(command=command, args=['mcp']))
        if not codex and not existed and client == 'claude-code':
            entry['type'] = 'stdio'
        if (entry.get('command') != command or entry.get('args') != ['mcp']
                or entry.get('type', 'stdio') != 'stdio' or entry.get('enabled') is False
                or entry.get('disabled') or 'url' in entry):
            raise Denied('config_conflict')
        if existed:
            return
        if codex:
            out = source.rstrip() + '\n\n[mcp_servers.mimir]\ncommand = ' + json.dumps(command, ensure_ascii=False) + '\nargs = ["mcp"]\n'
            if tomllib.loads(out) != doc:
                raise Denied('config_conflict')
        else:
            out = json.dumps(doc, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        content = out.encode('utf-8')
    except (AttributeError, TypeError, ValueError, RecursionError):
        raise Denied('config_conflict') from None
    _write(path, original, content)
