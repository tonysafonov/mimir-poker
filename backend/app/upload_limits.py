"""Limits for the multipart request and the temporary files created by imports."""

import errno
import os
import shutil
import tempfile
import threading

from fastapi import HTTPException, Request
from fastapi.routing import APIRoute


def _backup_limit() -> int:
    try:
        gib = int(os.environ.get("OHM_MAX_BACKUP_GIB", "64"))
    except ValueError:
        gib = 0
    return (gib if gib > 0 else 64) * 1024**3


MAX_BACKUP_BYTES = _backup_limit()
MAX_INCOMING_BYTES = 512 * 1024**2
MAX_CSV_BYTES = 32 * 1024**2
MULTIPART_OVERHEAD = 1024**2
DISK_RESERVE = 128 * 1024**2
DISK_CHECK_INTERVAL = 8 * 1024**2
_restore = threading.Lock()


def restoring() -> bool:
    return _restore.locked()


def no_space() -> HTTPException:
    return HTTPException(status_code=507, detail="Not enough free space for this import")


def check_space(path, size: int) -> None:
    if shutil.disk_usage(path).free < size + DISK_RESERVE:
        raise no_space()


def check_size(size: int, limit: int) -> None:
    if size > limit:
        raise HTTPException(status_code=413, detail="Import exceeds the upload size limit")


class WriteBudget:
    """Count bytes before each write. Recheck disk space as the upload progresses."""

    def __init__(self, path, limit: int):
        self.path = path
        self.limit = limit
        self.used = 0
        self.checked_to = 0

    def add(self, n: int) -> None:
        self.used += n
        check_size(self.used, self.limit)
        if self.used > self.checked_to:
            free = shutil.disk_usage(self.path).free - DISK_RESERVE
            if free < n:
                raise no_space()
            self.checked_to = self.used + min(free - n, DISK_CHECK_INTERVAL)


class UploadRoute(APIRoute):
    """Enforce limits before Starlette spools multipart files, including chunked bodies."""

    def get_route_handler(self):
        handler = super().get_route_handler()
        if self.name not in {"import_database", "import_files", "import_files_stream",
                             "import_marked", "import_identities_csv"}:
            return handler

        async def limited(request: Request):
            if self.name == "import_database":
                limit = MAX_BACKUP_BYTES
            elif self.name == "import_identities_csv":
                limit = MAX_CSV_BYTES
            else:
                limit = MAX_INCOMING_BYTES
            budget = WriteBudget(tempfile.gettempdir(), limit + MULTIPART_OVERHEAD)
            try:
                size = int(request.headers.get("content-length", "0"))
            except ValueError:
                raise HTTPException(status_code=400, detail="Invalid Content-Length") from None
            check_size(size, budget.limit)
            check_space(budget.path, size)

            async def receive():
                message = await request.receive()
                if message["type"] == "http.request":
                    budget.add(len(message.get("body", b"")))
                return message

            try:
                return await handler(Request(request.scope, receive))
            except OSError as exc:
                if exc.errno == errno.ENOSPC:
                    raise no_space() from exc
                raise

        if self.name != "import_database":
            return limited

        async def exclusive_restore(request: Request):
            # Claim before reading the first multipart byte. Queuing the second
            # request would overwrite the original .bak with the first restore.
            if not _restore.acquire(blocking=False):
                raise HTTPException(status_code=409, detail="A restore is already running")
            try:
                return await limited(request)
            finally:
                _restore.release()

        return exclusive_restore
