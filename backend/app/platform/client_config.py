"""Install a stdio registration in one local user config. No client-supplied paths."""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import tomllib
from typing import Literal

from .errors import Denied

Client = Literal['codex', 'claude-desktop', 'claude-code']
CLIENTS = ('codex', 'claude-desktop', 'claude-code')


def config_path(client: Client) -> Path:
    home = Path.home()
    if client == 'codex':
        return Path(os.environ.get('CODEX_HOME') or home / '.codex') / 'config.toml'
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


def _toml(source, entry, existed, old_key):
    # Preserve comments and every unrelated setting. Reparse and compare the
    # entire document before replacing it. Never guess at nonstandard tables.
    key = entry['env']['MIMIR_CODEX_KEY']
    env = 'env = { MIMIR_CODEX_KEY = "' + key + '" }\n'
    if not existed:
        return (source.rstrip() + '\n\n[mcp_servers.mimir]\ncommand = '
                + json.dumps(entry['command'], ensure_ascii=False) + '\nargs = ["mcp"]\n' + env)
    if old_key:
        if source.count(old_key) != 1:
            raise Denied('config_conflict')
        return source.replace(old_key, key)
    match = re.search(r'(?m)^\s*\[mcp_servers\.mimir\][ \t]*(?:#[^\n]*)?\n', source)
    if not match:
        raise Denied('config_conflict')
    return source[:match.end()] + env + source[match.end():]


def register(client: Client, command: str, trust: bool, known_digest: str | None):
    """Return only a digest. Without trust never add a key or grant access."""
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
        env_key = 'MIMIR_CODEX_KEY' if codex else 'MIMIR_CLIENT_KEY'
        env = entry.get('env', {})
        if not isinstance(env, dict) or any(k != env_key and k in ('MIMIR_CLIENT_KEY', 'MIMIR_CODEX_KEY') for k in env):
            raise Denied('config_conflict')
        old_key = env.get(env_key)
        if old_key is not None and not re.fullmatch('[a-f0-9]{64}', old_key):
            raise Denied('config_conflict')
        if old_key and known_digest and hashlib.sha256(old_key.encode()).hexdigest() == known_digest:
            return known_digest
        if existed and not trust:
            return None
        digest = None
        if trust:
            key = secrets.token_hex(32)
            entry.setdefault('env', {})[env_key] = key
            digest = hashlib.sha256(key.encode()).hexdigest()
        if codex:
            if trust:
                out = _toml(source, entry, existed, old_key)
            else:
                out = source.rstrip() + '\n\n[mcp_servers.mimir]\ncommand = ' + json.dumps(command, ensure_ascii=False) + '\nargs = ["mcp"]\n'
            if tomllib.loads(out) != doc:
                raise Denied('config_conflict')
        else:
            out = json.dumps(doc, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        content = out.encode('utf-8')
    except (AttributeError, TypeError, ValueError, RecursionError):
        raise Denied('config_conflict') from None
    _write(path, original, content)
    return digest
