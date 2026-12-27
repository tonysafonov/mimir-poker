"""Functions the import pool's spawned workers run in tests (app.import_pool._compute).

They live in their own module so a worker can import them by name without importing a test
module (and its fixtures)."""
from __future__ import annotations

import os
import struct
import sys

from app.import_worker import process

# Path of a marker file: the first worker that creates it dies, every other call computes
DIE_MARKER_ENV = "OHM_TEST_DIE_MARKER"


def die_mid_send_once(task):
    """Like a worker killed while it writes its result (out of memory, antivirus): take the
    result pipe's write lock, write a message header and part of the body, and exit. Only the
    first call in the whole pool does this (an O_EXCL marker file); the rest compute normally."""
    path = os.environ[DIE_MARKER_ENV]
    try:
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
    except FileExistsError:
        return process(task)
    frame = sys._getframe(1)
    while frame is not None and "result_queue" not in frame.f_locals:
        frame = frame.f_back
    queue = frame.f_locals["result_queue"]  # concurrent.futures.process._process_worker's
    if queue._wlock is not None:
        queue._wlock.acquire()
    # multiprocessing.Connection framing: a 4-byte big-endian length, then the body
    os.write(queue._writer.fileno(), struct.pack("!i", 1 << 20) + b"partial")
    os._exit(1)
