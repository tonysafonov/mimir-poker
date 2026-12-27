"""Benchmark: import, endpoint inventory (cold and warm), stat rebuild, backend start time.

    .venv/bin/python -m bench.run [--hands 100000] [--out results.json] [--md results.md]

Everything runs on a temp data dir (OHM_DATA_DIR), never the user's. The import goes through
POST /api/import/files/stream, the endpoint the app uses (one job, one transaction, real equity).
Endpoints are timed through FastAPI's TestClient on the imported DB: cold = after
data_generation.bump() (no cached response), warm = the repeat call. The rebuild is the
STAT_VERSION auto-rebuild (_run_rebuild_sync) of the imported DB. Import and rebuild sample the
resident memory of the backend and its import pool workers (`ps`, POSIX). Startup spawns
run_server.py on a copy of the DB and times process start -> first /api/health 200.
"""
import argparse
import http.client
import json
import os
import platform
import secrets
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import warnings
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
COLD_RUNS = 2
P01 = [{"k": "row", "key": "P01"}]
# Two custom action lines and a depth-2 chain.
LINE_3BET = [{"k": "line", "dsl": "pre: H:R[3b]"}]
LINE_FLOP = [{"k": "line", "dsl": "pre: H:C; flop: V:B > H:R"}]
LINE_3BET_FOLD = LINE_3BET + [{"k": "next", "street": "preflop", "a": "fold_vs_raise"}]


def _rp(path, chain, **kw):
    return ("post", path, {"json": {"workspace_id": 1, "chain": chain, **kw}})


def _get(path, **params):
    return ("get", path, {"params": {"workspace_id": 1, **params}})


# (name, method, path, request kwargs). Reports page 0, P01, custom lines, General, popups,
# sessions, Extras.
INVENTORY = [
    ("R0 spot", *_rp("/api/reports/spot", [])),
    ("R0 split results", *_rp("/api/reports/split", [], type="results")),
    ("R0 split positions", *_rp("/api/reports/split", [], type="positions")),
    ("R0 split next_actions", *_rp("/api/reports/split", [], type="next_actions")),
    ("R0 graph", "get", "/api/reports/graph", {"params": {"chain": "[]"}}),
    ("R0 hands page", "get", "/api/hands", {"params": {"chain": "[]", "per_page": 50}}),
    ("R P01 spot", *_rp("/api/reports/spot", P01)),
    ("R P01 next_actions", *_rp("/api/reports/split", P01, type="next_actions")),
    ("R line 3-bet spot", *_rp("/api/reports/spot", LINE_3BET)),
    ("R line call/flop raise spot", *_rp("/api/reports/spot", LINE_FLOP)),
    ("R line 3-bet > fold spot", *_rp("/api/reports/spot", LINE_3BET_FOLD)),
    ("G general", *_get("/api/general")),
    ("G popup open_raise Total", *_get("/api/general/cell/preflop.open_raise.Total/detail")),
    ("G popup cbet Flop", *_get("/api/general/cell/postflop.cbet.Flop/detail")),
    ("G popup VPIP", *_get("/api/general/cell/summary.vpip.Total/detail")),
    ("G popup PFR", *_get("/api/general/cell/summary.pfr.Total/detail")),
    ("G popup cbet hands board", *_get("/api/general/cell/postflop.cbet.Flop/hands",
                                       board="paired")),
    ("S sessions list", *_get("/api/sessions")),
    ("X stats hero", *_get("/api/stats/hero")),
]


class RssSampler:
    """Peak resident memory (MB) of this process and of its child processes (the import pool's
    workers), sampled with `ps` every 0.2 s. No-op where `ps` is missing (Windows)."""

    def __init__(self):
        self.peak = {"main_mb": 0, "worker_mb": 0, "total_mb": 0}
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _sample(self) -> None:
        me = os.getpid()
        out = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,rss="], capture_output=True, text=True).stdout
        main, workers = 0, []
        for line in out.splitlines():
            pid, ppid, rss = (int(x) for x in line.split())
            if pid == me:
                main = rss // 1024
            elif ppid == me:
                workers.append(rss // 1024)
        p = self.peak
        p["main_mb"] = max(p["main_mb"], main)
        p["worker_mb"] = max(p["worker_mb"], max(workers, default=0))
        p["total_mb"] = max(p["total_mb"], main + sum(workers))

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self._sample()
            except Exception:
                return
            self._stop.wait(0.2)

    def __enter__(self):
        if shutil.which("ps"):
            self._thread.start()
        return self.peak

    def __exit__(self, *exc):
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join()


def import_phase(path: Path) -> dict:
    """Upload `path` to the real streaming import endpoint; returns the done line + wall time."""
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app, raise_server_exceptions=False)
    t = time.perf_counter()
    with RssSampler() as rss, path.open("rb") as f:
        r = client.post("/api/import/files/stream", files=[("files", (path.name, f, "text/plain"))])
    wall = time.perf_counter() - t
    lines = [json.loads(x) for x in r.text.splitlines() if x.strip()]
    done = next((x for x in lines if x.get("type") == "done"), None)
    if r.status_code != 200 or done is None:
        raise SystemExit(f"import failed: {r.status_code} {r.text[-300:]}")
    imported = done["imported"]
    phases = {k: done[f"{k}_ms"] / 1000 for k in ("parse", "stats", "equity", "facts", "db")}
    workers = done.get("workers", 0)
    # Worker timings are summed across batches. Estimate the remaining time by
    # spreading compute evenly across workers and subtracting database inserts.
    compute = sum(phases.values()) - phases["db"]
    return {
        "imported": imported, "duplicates": done["duplicates"], "errors": done["errors"],
        "workers": workers, "wall_s": wall, "hands_per_s": imported / wall if wall else 0,
        "phases_s": phases,
        "finalize_and_other_s": max(0.0, wall - phases["db"] - compute / max(1, workers)),
        "rss": rss,
    }


def rebuild_phase(hands: int) -> dict:
    """The STAT_VERSION auto-rebuild of the imported DB, timed."""
    from app import db as app_db
    from app.api.import_hands import _run_rebuild_sync

    conn = app_db.get_db()
    t = time.perf_counter()
    with RssSampler() as rss, app_db.db_lock():
        _run_rebuild_sync(conn)
    wall = time.perf_counter() - t
    return {"wall_s": wall, "hands_per_s": hands / wall if wall else 0, "rss": rss}


def inventory_phase() -> list[dict]:
    from fastapi.testclient import TestClient
    from app import data_generation
    from app.main import app

    client = TestClient(app, raise_server_exceptions=False)
    rows = []
    for name, method, path, kw in INVENTORY:
        call = getattr(client, method)
        cold, status, size = [], None, 0
        for _ in range(COLD_RUNS):
            data_generation.bump()
            t = time.perf_counter()
            r = call(path, **kw)
            cold.append(time.perf_counter() - t)
            status, size = r.status_code, len(r.content)
            if status != 200:
                break
        t = time.perf_counter()
        repeat = call(path, **kw)
        warm = time.perf_counter() - t
        if status == 200:
            status = repeat.status_code
        rows.append({"name": name, "status": status, "cold_ms": statistics.median(cold) * 1000,
                     "warm_ms": warm * 1000, "bytes": size})
        print(f"  {name:28s} {status} cold {rows[-1]['cold_ms']:8.0f} ms  warm {rows[-1]['warm_ms']:7.0f} ms",
              flush=True)
    return rows


def startup_phase(db_file: Path, work: Path) -> dict:
    """Spawn run_server.py on a copy of the DB; time process start -> first /api/health 200."""
    data = work / "startup_data"
    data.mkdir()
    shutil.copy(db_file, data / "poker.duckdb")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    token = secrets.token_hex(32)
    env = {**os.environ, "OHM_DATA_DIR": str(data), "OHM_SESSION_TOKEN": token}
    t0 = time.perf_counter()
    proc = subprocess.Popen([sys.executable, "run_server.py", "--port", str(port)], cwd=BACKEND, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        while True:
            # Connect directly so a proxy or redirect cannot receive the session token.
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                conn.request("GET", "/api/health", headers={"X-OHM-Session": token})
                response = conn.getresponse()
                if response.status != 200:
                    raise SystemExit(f"/api/health returned HTTP {response.status}")
                response.read()
                break
            except OSError:
                if proc.poll() is not None:
                    raise SystemExit(f"server exited: {proc.returncode}")
                if time.perf_counter() - t0 > 300:
                    raise SystemExit("server did not answer /api/health in 300 s")
                time.sleep(0.02)
            finally:
                conn.close()
        return {"health_ms": (time.perf_counter() - t0) * 1000}
    finally:
        proc.terminate()
        proc.wait()


def to_markdown(res: dict) -> str:
    env, imp = res["env"], res["import"]
    out = [
        f"# Mimir Poker benchmark: {res['hands']:,} hands", "",
        f"- Date: {env['date']}; {env['machine']}, {env['cpus']} CPUs; Python {env['python']}; "
        f"DuckDB {env['duckdb']}; git {env['git']}",
        f"- Database file after import: {res['db_mb']:.0f} MB", "",
        "## Import (POST /api/import/files/stream, one transaction, real equity)", "",
        "| Metric | Value |", "|---|---|",
        f"| Hands imported | {imp['imported']:,} (duplicates {imp['duplicates']}, errors {imp['errors']}) |",
        f"| Wall time | {imp['wall_s']:.1f} s |",
        f"| **Hands/s** | **{imp['hands_per_s']:,.0f}** |",
        f"| Import pool workers (0 = in-process) | {imp.get('workers', 0)} |",
    ]
    for k, v in imp["phases_s"].items():
        label = "db insert (job thread)" if k == "db" else f"{k} (summed over batches / workers)"
        out.append(f"| {label} | {v:.1f} s |")
    out += [f"| upload, dedup, finalize, checkpoint (approx) | {imp['finalize_and_other_s']:.1f} s |"]
    out += _rss_rows(imp.get("rss"))
    rb = res.get("rebuild")
    if rb:
        out += ["", "## Stat rebuild (_run_rebuild_sync of the imported DB)", "",
                "| Metric | Value |", "|---|---|",
                f"| Wall time | {rb['wall_s']:.1f} s |",
                f"| **Hands/s** | **{rb['hands_per_s']:,.0f}** |"]
        out += _rss_rows(rb.get("rss"))
    out += ["",
            "## Endpoints", "",
            f"Cold = after `data_generation.bump()`, median of {COLD_RUNS}; warm = repeat call.", "",
            "| Endpoint | Status | Cold ms | Warm ms | KB |", "|---|---|---:|---:|---:|"]
    for r in res["endpoints"]:
        out.append(f"| {r['name']} | {r['status']} | {r['cold_ms']:.0f} | {r['warm_ms']:.0f} | {r['bytes']/1024:.1f} |")
    out += ["", "## Backend startup", "",
            f"Process start to first `/api/health` 200: **{res['startup']['health_ms']:.0f} ms**", ""]
    return "\n".join(out)


def _rss_rows(rss: dict | None) -> list[str]:
    if not rss or not rss.get("main_mb"):
        return []
    return [f"| Peak RSS: backend / largest worker / total | {rss['main_mb']:,} / {rss['worker_mb']:,} / "
            f"{rss['total_mb']:,} MB |"]


def _git_head() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=BACKEND, text=True).strip()
    except Exception:
        return "unknown"


def run(hands: int, keep: Path | None = None) -> dict:
    if hands <= 0:
        raise SystemExit("--hands must be positive")
    if keep is None:
        with tempfile.TemporaryDirectory(prefix="ohm-bench-") as tmp:
            return _run(hands, Path(tmp))
    try:
        keep.mkdir(mode=0o700, parents=True)
    except FileExistsError:
        raise SystemExit(f"--keep requires a new directory: {keep} already exists") from None
    return _run(hands, keep.resolve())


def _run(hands: int, work: Path) -> dict:
    data = work / "data"
    # The in-process TestClient must not inherit a running desktop session.
    for name in ("OHM_DESKTOP_PORT", "OHM_SESSION_TOKEN", "OHM_SHUTDOWN_TOKEN"):
        os.environ.pop(name, None)
    # app.db reads OHM_DATA_DIR at import time.
    os.environ["OHM_DATA_DIR"] = str(data)
    sys.path.insert(0, str(BACKEND))
    warnings.filterwarnings("ignore")
    import logging
    logging.disable(logging.WARNING)

    from app import db as app_db
    if app_db.DB_PATH != data / "poker.duckdb":
        raise SystemExit("benchmark database is outside the work directory: app.db was imported too early")
    try:
        return _measure(hands, work)
    finally:
        app_db.close_db()


def _measure(hands: int, work: Path) -> dict:
    import duckdb
    from app import db as app_db
    from bench import gen

    src = work / "hands.txt"
    print(f"generating {hands:,} hands ...", flush=True)
    gen.write(hands, src)
    print("importing ...", flush=True)
    imp = import_phase(src)
    print(f"  {imp['imported']:,} hands in {imp['wall_s']:.1f} s = {imp['hands_per_s']:,.0f} hands/s", flush=True)
    src.unlink()
    print("endpoints ...", flush=True)
    endpoints = inventory_phase()
    app_db.close_db()
    db_file = app_db.DB_PATH
    db_mb = db_file.stat().st_size / 1e6  # as imported (a rebuild leaves free blocks behind)
    print("startup ...", flush=True)
    startup = startup_phase(db_file, work)
    print(f"  health after {startup['health_ms']:.0f} ms", flush=True)
    print("rebuild ...", flush=True)
    rebuild = rebuild_phase(imp["imported"])
    print(f"  {imp['imported']:,} hands in {rebuild['wall_s']:.1f} s = {rebuild['hands_per_s']:,.0f} hands/s",
          flush=True)
    return {
        "hands": hands,
        "env": {"date": time.strftime("%Y-%m-%d"), "machine": platform.platform(), "cpus": os.cpu_count(),
                "python": platform.python_version(), "duckdb": duckdb.__version__, "git": _git_head()},
        "db_mb": db_mb,
        "import": imp, "endpoints": endpoints, "rebuild": rebuild, "startup": startup,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--hands", type=int, default=100_000)
    ap.add_argument("--out", type=Path, help="write results as JSON")
    ap.add_argument("--md", type=Path, help="write results as a markdown table")
    ap.add_argument("--keep", type=Path, help="create and retain this new work directory (must not exist)")
    a = ap.parse_args()
    res = run(a.hands, a.keep)
    md = to_markdown(res)
    if a.out:
        a.out.write_text(json.dumps(res, indent=1), encoding="utf-8")
    if a.md:
        a.md.write_text(md, encoding="utf-8")
    print("\n" + md)


if __name__ == "__main__":
    main()
