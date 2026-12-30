"""A single private, replaceable cache of compressed replay events, never SQL results.

Only restore an exact data revision from disk. In-process appends can extend
the snapshot using the import log. Revoking access invalidates outstanding
writers as well as the cached copy.
"""
from dataclasses import dataclass
import hashlib
import json
import logging
import os
import struct
import tempfile
from pathlib import Path
from threading import Lock

from app import data_generation, data_version, db as app_db

log = logging.getLogger(__name__)
# Bump for changes to action columns or replay semantics independent of STAT_VERSION.
_FORMAT = 1
LIMIT = 96 * 1024**2
_LENGTH = struct.Struct('>I')
_lock = Lock()
_epoch = 0
_entry = None
_startup = None


@dataclass(frozen=True)
class Entry:
    scope: tuple
    revision: str
    generation: int
    hands: int
    blocks: tuple


def path():
    return app_db.DB_PATH.with_suffix('.mcp-actions.arrow.zst')


def epoch():
    return _epoch


def _remove():
    try:
        path().unlink(missing_ok=True)
    except OSError:
        log.warning('Could not remove the local MCP action cache.')


@data_generation.on_reset
def clear():
    global _entry, _epoch, _startup
    with _lock:
        _epoch += 1
        _startup = None
        _entry = None
        _remove()


def remember_startup():
    """Anchor the disk revision before auto-import, without reading any replay blocks."""
    global _startup
    try:
        if not path().is_file():
            return
        generation = data_generation.current()
        with app_db.get_db().cursor() as db:
            fp = data_version.fingerprint(db)
        if fp:
            with _lock:
                _startup = (fp['version'], generation)
    except Exception:
        # A cache miss must never prevent the desktop from starting.
        log.warning('MCP cache will require an exact revision match.')


def _write(entry):
    # Length framing preserves the independent Arrow streams used by the pipe.
    target = path()
    header = json.dumps([_FORMAT, app_db.STAT_VERSION, entry.scope, entry.revision, entry.hands]).encode() + b'\n'
    digest = hashlib.sha256(header)
    tmp = tempfile.NamedTemporaryFile(dir=target.parent, prefix=target.name + '.', delete=False)
    try:
        with tmp:
            tmp.write(header)
            for block in entry.blocks:
                length = _LENGTH.pack(len(block))
                tmp.write(length)
                tmp.write(block)
                digest.update(length)
                digest.update(block)
            tmp.write(digest.digest())
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, target)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def _restore(scope, revision, generation):
    # No pickle or Arrow decoding in the application process. Bound reads even
    # on a damaged file and verify the full payload before yielding any bytes.
    with path().open('rb') as src:
        header = src.readline(4096)
        digest = hashlib.sha256(header)
        meta = json.loads(header)
        if (not isinstance(meta, list) or len(meta) != 5
                or meta[:3] != [_FORMAT, app_db.STAT_VERSION, list(scope)]
                or type(meta[4]) is not int or meta[4] < 0):
            return None
        if meta[3] != revision:
            if not _startup or _startup[0] != meta[3]:
                return None
            revision, generation = _startup
        remaining = os.fstat(src.fileno()).st_size - len(header) - digest.digest_size
        if remaining <= 0 or remaining > LIMIT + 1024 * 1024:
            return None
        blocks = []
        total = 0
        while remaining:
            length = src.read(_LENGTH.size)
            size, = _LENGTH.unpack(length)
            total += size
            remaining -= _LENGTH.size + size
            if size < 8 or remaining < 0 or total > LIMIT or len(blocks) >= 65536:
                return None
            block = src.read(size)
            if len(block) != size:
                return None
            digest.update(length)
            digest.update(block)
            blocks.append(block)
        if digest.digest() != src.read(digest.digest_size):
            return None
        return Entry(scope, revision, generation, meta[4], tuple(blocks))


def lookup(scope, revision, generation, token):
    global _entry
    with _lock:
        if token != _epoch:
            return None
        if _entry is None:
            try:
                _entry = _restore(scope, revision, generation)
            except (OSError, ValueError, RecursionError, struct.error):
                return None
        if _entry and _entry.scope == scope:
            return _entry
        return None


def publish(entry, token):
    global _entry
    with _lock:
        if _epoch != token or data_generation.current() != entry.generation:
            return
        _entry = entry
        try:
            _write(entry)
        except OSError:
            # A query still works with a read-only or full data folder.
            log.warning('Could not persist the MCP action cache. Using memory only.')
