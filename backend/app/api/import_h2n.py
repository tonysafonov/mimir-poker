"""Import hands from a Hand2Note 4 database (see app/parsers/h2n_db.py)."""

import errno
import struct
import sys
from contextlib import ExitStack
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import upload_limits
from app.api.import_hands import _stream_source, import_date_filter, new_upload_dir
from app.parsers import detect_parser
from app.parsers import h2n_db

router = APIRouter()

MAX_SPOOL_BYTES = 8 * 1024**3
MAX_BATCH_BYTES = 4 * 1024**2


class H2NDatabase(BaseModel):
    name: str
    path: str
    version: str
    hands: int


class H2NDatabasesResponse(BaseModel):
    root: str
    databases: list[H2NDatabase]


class H2NImportRequest(BaseModel):
    path: str


@router.get("/import/h2n/databases", response_model=H2NDatabasesResponse)
def list_h2n_databases(root: str | None = None):
    """Hand2Note databases in H2N's default folder (or under root)."""
    root_dir = Path(root).expanduser() if root else h2n_db.default_databases_dir()
    return H2NDatabasesResponse(
        root=str(root_dir),
        databases=[H2NDatabase(**d) for d in h2n_db.list_databases(root_dir)],
    )


def _spool_hands(db_dir: Path, root: Path):
    """Validate before streaming. Group by parser on disk, preserving site and hand order."""
    paths = {}
    total = errors = 0
    details = []
    budget = upload_limits.WriteBudget(root, MAX_SPOOL_BYTES)
    with ExitStack() as stack:
        writers = {}
        for text in h2n_db.iter_hand_texts(db_dir):
            text = text.strip()
            if not text:
                continue
            parser = detect_parser(text[:500])
            if parser is None:
                errors += 1
                if len(details) < 20:
                    details.append(f"Unsupported site: {text[:80].splitlines()[0]}")
                continue
            if parser not in writers:
                path = paths[parser] = root / str(len(paths))
                writers[parser] = stack.enter_context(path.open("wb"))
            raw = text.encode("utf-8")
            budget.add(4 + len(raw))
            writers[parser].write(struct.pack("<I", len(raw)))
            writers[parser].write(raw)
            total += 1
    return paths, total, errors, details


def _batches(paths):
    """The pool also limits hands per task. Bound text memory for unusually long hands."""
    for parser, path in paths.items():
        with path.open("rb") as f:
            batch = []
            size = 0
            while header := f.read(4):
                length, = struct.unpack("<I", header)
                raw = f.read(length)
                if len(raw) != length:
                    raise OSError("Incomplete import spool")
                text = raw.decode("utf-8")
                if size + sys.getsizeof(text) > MAX_BATCH_BYTES and batch:
                    yield batch
                    batch = []
                    size = 0
                batch.append((text, parser))
                size += sys.getsizeof(text)
            if batch:
                yield batch


@router.post("/import/h2n")
def import_h2n_database(
    req: H2NImportRequest,
    workspace_id: int = 1,
    date_from: str | None = None,
    date_to: str | None = None,
):
    """Import original hand histories only. Upload tournament summaries separately as files."""
    db_dir = Path(req.path).expanduser()
    import_date_filter(date_from, date_to)  # 400 on a bad range before reading the DB
    spool = new_upload_dir()
    try:
        paths, total, errors, details = _spool_hands(db_dir, Path(spool.name))
        return _stream_source(
            lambda: _batches(paths), total, 1, workspace_id, pre_errors=details,
            additional_errors=errors - len(details), date_from=date_from, date_to=date_to,
            on_end=spool.cleanup, import_source="h2n",
        )
    except BaseException as exc:
        spool.cleanup()
        if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
            raise upload_limits.no_space() from exc
        if isinstance(exc, (h2n_db.H2NFormatError, OSError)):
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        raise
