"""Stage a backup on the database volume. Clean interrupted uploads on the next open."""

import logging
import re
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path

log = logging.getLogger(__name__)
_lock = threading.Lock()
_active: set[Path] = set()


def _remove(folder: Path, upload: Path) -> None:
    try:
        if folder.is_symlink() or folder.is_junction():
            return
        if not upload.is_symlink() and upload.is_file():
            upload.unlink()
        folder.rmdir()  # never recursively delete other files
    except OSError:
        log.warning("Could not remove an unfinished restore upload", exc_info=True)


@contextmanager
def stage(db_path: Path):
    token = uuid.uuid4().hex
    folder = db_path.parent / f".{db_path.name}.restore-{token}"
    upload = folder / f"restore-{token}.duckdb"
    with _lock:
        folder.mkdir(mode=0o700)
        _active.add(folder)
    try:
        yield upload
    finally:
        with _lock:
            _active.discard(folder)
            _remove(folder, upload)


def clean_abandoned(db_path: Path) -> None:
    # Only our private directory and matching file. A user can have their own
    # restore-*.duckdb backups next to the database.
    pattern = re.compile(rf"\.{re.escape(db_path.name)}\.restore-([0-9a-f]{{32}})")
    with _lock:
        for folder in db_path.parent.iterdir():
            match = pattern.fullmatch(folder.name)
            if match and folder not in _active:
                _remove(folder, folder / f"restore-{match[1]}.duckdb")
