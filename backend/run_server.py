"""Entry point for the packaged backend server (used by PyInstaller).

multiprocessing.freeze_support() runs first, before any heavy import: the import pool
(app/import_pool.py) spawns workers by re-running this executable, and in a frozen build
freeze_support() is where such a child turns into a worker and never returns. Everything above
it runs in every worker, so FastAPI, uvicorn and app.main are imported inside main() only.
"""
import multiprocessing
import os
import sys
import time

if __name__ == "__main__":
    multiprocessing.freeze_support()  # in a spawned import worker: runs the worker, never returns

import argparse  # noqa: E402


def self_check():
    """Check the packaged equity engine, DuckDB and time zones."""
    from app.equity import calculate_headsup_equity
    from app.tournament_summaries import _reader_modules

    # Rebuilds resolve summary parsers dynamically, including on restored databases.
    _reader_modules()

    equity = calculate_headsup_equity(("Ah", "Ad"), ("Kh", "Kd"), ["2c", "7d", "9s"])
    if not 0.85 < equity < 0.95:
        raise SystemExit(f"self-check failed: AA vs KK equity {equity}")
    duck = _duckdb_check()
    tz = _zone_check()
    print(f"self-check ok (AA vs KK on 2c7d9s: {equity:.3f}; {duck}; {tz})")


def _zone_check() -> str:
    """The bundled tzdata loads and a PokerStars ET time converts (app/clock.py)."""
    from datetime import datetime
    import tzdata  # noqa: F401  (raises ImportError -> non-zero exit)
    from zoneinfo import ZoneInfo
    from app import clock

    ZoneInfo("America/New_York")
    utc = clock.pokerstars_to_utc(datetime(2014, 1, 6, 1, 42, 52), "ET")
    if utc != datetime(2014, 1, 6, 6, 42, 52):
        raise SystemExit(f"self-check failed: ET -> UTC gave {utc}")
    return f"tzdata {tzdata.IANA_VERSION}"


def _duckdb_check() -> str:
    """DuckDB's Arrow output and, on 2.0, the 1.x -> 2.0 file conversion on a scratch file."""
    import tempfile
    from pathlib import Path

    import duckdb
    from app import storage_format
    from app.duck import fetch_arrow

    con = duckdb.connect()
    try:
        if fetch_arrow(con, "SELECT 42 AS x").column(0).to_pylist() != [42]:
            raise SystemExit("self-check failed: DuckDB Arrow fetch")
        if storage_format.RUNTIME_MAJOR < 2:
            return f"duckdb {duckdb.__version__}"
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "poker.duckdb"
            con.execute("CREATE TABLE t AS SELECT range AS i FROM range(1000)")
            con.execute(f"ATTACH '{p}' AS old (STORAGE_VERSION 'v1.0.0')")
            con.execute("COPY FROM DATABASE memory TO old")
            con.execute("DETACH old")
            if not (storage_format.convert_if_needed(p)
                    and storage_format.storage_version(p).startswith("v2.")
                    and len(storage_format.list_backups(p)) == 1):
                raise SystemExit(f"self-check failed: storage conversion ({storage_format.skipped()})")
    finally:
        con.close()
    return f"duckdb {duckdb.__version__}, storage conversion ok"


def pool_check(path: str, workers: int, limit: int = 2000, batch: int = 250):
    """Run the import pool of this build on the hands of `path` (the first `limit`): workers
    spawned the way the app spawns them, the real worker code (parse, flags, money with all-in
    EV, Arrow columns). Exit non-zero unless every batch ran on the pool, on `workers` worker
    processes, and gave exactly the tables of an in-process run."""
    from app.import_pool import BatchRunner
    from app.import_worker import Task, process
    from app.parsers import detect_parser

    text = open(path, encoding="utf-8").read()
    parser = detect_parser(text[:500])
    if parser is None:
        raise SystemExit(f"pool-check failed: no parser for {path}")
    hands = [h.strip() for h in parser.split_hands(text) if h.strip()][:limit]
    name = parser.__name__.rsplit(".", 1)[-1]
    tasks = [Task(i, hands[s:s + batch], name, 1, True) for i, s in enumerate(range(0, len(hands), batch))]

    runner = BatchRunner(workers)
    t = time.perf_counter()
    pooled = [res for _, res in runner.run(((None, task) for task in tasks))]
    dt = time.perf_counter() - t
    pids = {res.pid for res in pooled}
    if runner.used_workers != workers or runner.fell_back:
        raise SystemExit(f"pool-check failed: pool of {runner.used_workers} workers (wanted {workers}), "
                         f"fell back in-process: {runner.fell_back}")
    if len(pids) < min(workers, len(tasks)) or os.getpid() in pids:
        raise SystemExit(f"pool-check failed: batches ran in processes {sorted(pids)}")
    for task, res in zip(tasks, pooled):
        ref = process(task)
        for table in ("hands", "hp", "board", "facts"):
            x, y = getattr(ref, table), getattr(res, table)
            if (x is None) != (y is None) or (x is not None and not x.equals(y)):
                raise SystemExit(f"pool-check failed: batch {task.seq} {table} differs from in-process")
        if res.errors or res.hand_count != len(task.texts):
            raise SystemExit(f"pool-check failed: batch {task.seq}: {res.errors} errors {res.error_details[:3]}")
    rows = sum(res.hp.num_rows for res in pooled)
    print(f"pool-check ok: frozen={getattr(sys, 'frozen', False)}, {workers} workers, "
          f"{len(hands)} hands, {rows} hand_players rows "
          f"in {dt:.2f}s by {len(pids)} worker processes, identical to in-process")


def main():
    if sys.argv[1:2] and sys.argv[1] in ("mcp", "api", "study"):
        from app.platform.helper import main as helper
        helper(sys.argv[1:])
        return
    parser = argparse.ArgumentParser(description="Mimir Poker backend server")
    parser.add_argument("--port", type=int, default=4243)
    parser.add_argument("--host", type=str, default="127.0.0.1")
    parser.add_argument(
        "--self-check", action="store_true",
        help="Check that optional native deps work in this build, then exit",
    )
    parser.add_argument(
        "--pool-check", metavar="HANDS_TXT",
        help="Run the import worker pool of this build on a hand history file, then exit",
    )
    parser.add_argument("--workers", type=int, default=2, help="workers for --pool-check")
    args = parser.parse_args()

    if args.self_check:
        self_check()
        return
    if args.pool_check:
        pool_check(args.pool_check, args.workers)
        return

    if args.host != "127.0.0.1" or not os.environ.get("OHM_SESSION_TOKEN"):
        parser.error("Launch the desktop backend through Mimir Poker on loopback")
    os.environ["OHM_DESKTOP_PORT"] = str(args.port)
    import uvicorn
    from app.main import app

    config = uvicorn.Config(
        app, host=args.host, port=args.port, log_level="info",
        # Don't let an open request (e.g. an import stream) hold up quitting;
        # Electron kills the process after ~15s anyway.
        timeout_graceful_shutdown=5,
    )
    server = uvicorn.Server(config)
    # POST /api/shutdown sets server.should_exit for a clean exit
    app.state.server = server
    server.run()


if __name__ == "__main__":
    main()
