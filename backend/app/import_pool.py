"""Runs import / rebuild batches (app.import_worker.Task) in order: in-process, or on a pool of
spawned worker processes.

The import job thread keeps everything that touches the database (dedup, player ids, inserts,
the one transaction); workers only parse and compute (app/import_worker.py). Results are handed
back in task order, so the rows, their ids and the progress are the same as in-process.

- Pool only for big jobs: at least `pool_min_hands()` hands left to parse when the first batch
  is ready (auto-import ticks and small imports stay in-process: the pool's start, ~0.2-0.35 s,
  would cost more than it saves). The pool lives for one job: a warm pool would hold ~1.5 GB.
- Workers: `worker_count()`. OHM_IMPORT_WORKERS overrides it (0 = always in-process).
- Window: at most 2 x workers batches in flight (bounded memory: ~2.4 MB of text out and
  ~8 MB of Arrow back per 2,000-hand batch).
- A worker that dies (out of memory, antivirus) breaks the pool: its unfinished batches and the
  rest of the job run in-process, and the job goes on. The wait for a result checks the workers
  every POLL_SECONDS, because CPython's executor alone can hang there forever (see _kill_pool).
- Cancel / failure: closing the result generator cancels what was not started; workers finish
  the batch they are on and exit. A killed backend: each worker exits on its own (parent
  watchdog in import_worker.init_worker).
"""

from __future__ import annotations

import logging
import os
from collections import deque
from typing import Callable, Iterable, Iterator

log = logging.getLogger(__name__)

POOL_MIN_HANDS = 4000
MAX_WORKERS = 8
WORKER_RAM_MB = 250  # peak RSS of one worker on 2,000-hand batches (measured 180-270 MB)
POLL_SECONDS = 0.5  # how often a wait for a result checks that every worker is still alive

# What a task runs (app.import_worker.process when None). Tests replace it to make a worker die
# at a chosen point; it must be a module-level function the spawned workers can import.
_compute = None


def _env_int(name: str) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return None
    try:
        return max(0, int(raw))
    except ValueError:
        log.warning("%s=%r is not a number: ignored", name, raw)
        return None


def total_ram_mb() -> int | None:
    """Physical memory in MB, or None when it can't be read."""
    try:
        if os.name == "nt":
            import ctypes

            class MemoryStatus(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            st = MemoryStatus()
            st.dwLength = ctypes.sizeof(MemoryStatus)
            if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                return None
            return int(st.ullTotalPhys // (1024 * 1024))
        return int(os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") // (1024 * 1024))
    except (AttributeError, OSError, ValueError):
        return None


def worker_count() -> int:
    """Pool size for a big job: OHM_IMPORT_WORKERS when set (0 = in-process), else
    min(8, cores - 2), at least 1, capped by RAM: 4 on machines with <= 8 GB, 2 on <= 4 GB.
    (8 workers measured 2.2-2.6 GB in total with the main process.)"""
    env = _env_int("OHM_IMPORT_WORKERS")
    if env is not None:
        return env
    cores = os.cpu_count() or 1
    if cores < 2:
        return 0
    n = max(1, min(MAX_WORKERS, cores - 2))
    ram = total_ram_mb()
    if ram is not None:
        if ram <= 4 * 1024 + 512:
            n = min(n, 2)
        elif ram <= 8 * 1024 + 512:
            n = min(n, 4)
    return n


def pool_min_hands() -> int:
    """Hands left to parse from which a job uses the pool. OHM_IMPORT_POOL_MIN_HANDS
    overrides it (tests force the pool with 0)."""
    env = _env_int("OHM_IMPORT_POOL_MIN_HANDS")
    return POOL_MIN_HANDS if env is None else env


class BatchRunner:
    """Computes a job's tasks in order. One runner per job.

    run(entries, use_pool) takes (meta, task) pairs, task None = nothing to compute for that
    entry (e.g. every hand was a duplicate), and yields (meta, Result | None) in the same order.
    use_pool() is asked once, when the first real task arrives; the pool starts then.
    """

    def __init__(self, workers: int | None = None):
        self.workers = worker_count() if workers is None else workers
        self.used_workers = 0      # workers of the pool this job actually used (0 = in-process)
        self.fell_back = False     # the pool broke and the job went on in-process
        self._pool = None

    def _start_pool(self):
        import multiprocessing
        from concurrent.futures import ProcessPoolExecutor
        from app import import_worker
        try:
            pool = ProcessPoolExecutor(
                self.workers, mp_context=multiprocessing.get_context("spawn"),
                initializer=import_worker.init_worker,
            )
        except Exception:
            log.exception("Import pool could not start: importing in-process")
            return None
        self.used_workers = self.workers
        log.info("Import pool: %d workers", self.workers)
        return pool

    def _shutdown(self) -> None:
        pool, self._pool = self._pool, None
        if pool is not None:
            pool.shutdown(wait=False, cancel_futures=True)

    def _dead_worker(self) -> bool:
        """A worker of the running pool has exited (workers only exit on shutdown otherwise)."""
        procs = getattr(self._pool, "_processes", None) or {}
        return any(p.exitcode is not None for p in list(procs.values()))

    def _kill_pool(self) -> None:
        """Stop a broken pool for good.

        A worker that dies while it writes a result leaves half a message in the result pipe
        (and holds its write lock). CPython's executor thread then waits in recv() for the rest
        forever: the futures never fail, and interpreter exit would join that thread forever
        too. Killing every worker and closing our own write end of that pipe (the parent never
        writes to it) leaves no writer, so the recv() ends with EOF and the executor marks
        itself broken and stops.
        """
        pool, self._pool = self._pool, None
        if pool is None:
            return
        procs = list((getattr(pool, "_processes", None) or {}).values())
        for p in procs:
            try:
                p.kill()
            except Exception:
                pass
        for p in procs:
            p.join(timeout=5)
        writer = getattr(getattr(pool, "_result_queue", None), "_writer", None)
        if writer is not None:
            try:
                writer.close()
            except OSError:
                pass
        pool.shutdown(wait=False, cancel_futures=True)

    def _result(self, fut):
        """fut.result(), raising BrokenProcessPool as soon as a worker is found dead."""
        from concurrent.futures import TimeoutError as FutureTimeout
        from concurrent.futures.process import BrokenProcessPool
        while True:
            try:
                return fut.result(timeout=POLL_SECONDS)
            except FutureTimeout:
                if self._dead_worker():
                    raise BrokenProcessPool("an import worker exited") from None

    def run(self, entries: Iterable, use_pool: Callable[[], bool] = lambda: True) -> Iterator:
        from concurrent.futures.process import BrokenProcessPool
        from app.import_worker import process
        compute = _compute or process

        it = iter(entries)
        window: deque = deque()  # (meta, task, future or None = compute in-process)
        decided = False
        exhausted = False

        def broken() -> None:
            # A worker died (killed, out of memory): every unfinished future of the pool fails.
            # Their tasks and the rest of the job run in-process, in the same order.
            nonlocal window
            log.exception("An import worker died: the rest of this job runs in-process")
            self.fell_back = True
            self._kill_pool()
            window = deque((m, t, None) for m, t, _ in window)

        try:
            while True:
                limit = 2 * self.workers if self._pool is not None else 1
                while not exhausted and len(window) < limit:
                    item = next(it, None)
                    if item is None:
                        exhausted = True
                        break
                    meta, task = item
                    if task is not None and not decided:
                        decided = True
                        if self.workers > 0 and use_pool():
                            self._pool = self._start_pool()
                            limit = 2 * self.workers if self._pool is not None else 1
                    fut = None
                    if task is not None and self._pool is not None:
                        try:
                            fut = self._pool.submit(compute, task)
                        except BrokenProcessPool:
                            broken()
                            limit = 1
                    window.append((meta, task, fut))
                if not window:
                    return
                meta, task, fut = window.popleft()
                if task is None:
                    yield meta, None
                    continue
                if fut is None:
                    yield meta, compute(task)
                    continue
                try:
                    res = self._result(fut)
                except BrokenProcessPool:
                    broken()
                    res = compute(task)
                yield meta, res
        finally:
            self._shutdown()
