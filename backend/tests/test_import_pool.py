"""Import / rebuild on the worker pool: the pool writes exactly
the rows of the in-process path, player ids are deterministic, and the pool goes away on
cancel, on a dead worker and with a killed backend."""

import json
import os
import signal
import subprocess
import sys
import textwrap
import threading
import time
from decimal import Decimal
from pathlib import Path

import duckdb
import pytest

import app.api.import_hands as ih
import app.db as app_db
from app import import_pool
from app.db import init_schema
from app.heroes import invalidate_hero_cache
from app.parsers import ggpoker

BACKEND = Path(__file__).resolve().parent.parent
FIXTURE_20K = BACKEND / "tests" / "fixtures" / "bench_sample_20k.txt"
needs_fixture = pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")

pytestmark = pytest.mark.slow   # process pools and subprocesses


def _first_hands(n: int) -> list[str]:
    with open(FIXTURE_20K, encoding="utf-8") as f:
        head = f.read(n * 1600)
    return [h.strip() for h in ggpoker.split_hands(head) if h.strip()][:n]


def _fresh_db():
    ih.reset_import_cache()
    invalidate_hero_cache()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Two')")
    return conn


def _snapshot(conn):
    """Every stored row, ids included (strict: the pool must not change any id)."""
    q = {
        "hands": "SELECT * EXCLUDE (imported_at) FROM hands ORDER BY workspace_id, id",
        "hand_players": "SELECT * FROM hand_players ORDER BY id",
        "players": "SELECT id, site_id, username, first_seen, last_seen FROM players ORDER BY id",
        "board_cards": "SELECT * FROM board_cards ORDER BY workspace_id, hand_id, board_number, street, card_order",
        "player_classifications": "SELECT * FROM player_classifications ORDER BY player_id, workspace_id",
        "hero_accounts": "SELECT workspace_id, site_id, username, source FROM hero_accounts ORDER BY ALL",
        "tournaments": "SELECT * FROM tournaments ORDER BY ALL",
    }
    return {k: conn.execute(v).fetchall() for k, v in q.items()}


@pytest.fixture
def pool_env(monkeypatch):
    """set(workers, min_hands): the pool settings of the next imports. Records pool starts."""
    starts = []
    pools = []
    real = import_pool.BatchRunner._start_pool

    def recording(self):
        pool = real(self)
        starts.append(self.workers if pool is not None else 0)
        pools.append(pool)
        return pool

    monkeypatch.setattr(import_pool.BatchRunner, "_start_pool", recording)

    def set_(workers: int, min_hands: int = 0):
        monkeypatch.setenv("OHM_IMPORT_WORKERS", str(workers))
        monkeypatch.setenv("OHM_IMPORT_POOL_MIN_HANDS", str(min_hands))

    set_.starts = starts
    set_.pools = pools
    return set_


def _import_files(conn, texts: list[str], ws: int = 1):
    return ih._process_hands(conn, ["\n\n\n".join(texts)], workspace_id=ws)


# ── Same rows on the pool as in-process: import and rebuild ──

@needs_fixture
def test_pool_import_and_rebuild_match_in_process(pool_env, monkeypatch):
    monkeypatch.setattr(ih, "BATCH_SIZE", 300)  # 8 batches per import: more than the window (4)
    hands = _first_hands(2400)
    # GGPoker tournament hands in the middle of a batch (constructed fixtures)
    tour = [h.strip() for name in ("tournament_basic", "tournament_headers")
            for h in ggpoker.split_hands((BACKEND / "tests" / "fixtures" / "ggpoker" /
                                          f"{name}.txt").read_text()) if h.strip()]
    hands = hands[:1500] + tour + hands[1500:]

    def run(workers: int):
        pool_env(workers)
        conn = _fresh_db()
        # Two workspaces, imported out of played_at order: the rebuild chunks interleave them
        _import_files(conn, hands[1200:], 1)
        _import_files(conn, hands[:1200:2], 2)
        _import_files(conn, hands[1:1200:2], 1)
        imported = _snapshot(conn)
        ih._run_rebuild_sync(conn)
        # the workers fill every H2N column, the street lines (STAT_VERSION 33) included
        assert conn.execute("SELECT count(*) - count(line_preflop) - count(line_river) "
                            "+ count(*) FROM hand_players").fetchone()[0] == 0
        return imported, _snapshot(conn)

    ref_import, ref_rebuild = run(0)
    assert pool_env.starts == []
    pool_import, pool_rebuild = run(2)
    assert pool_env.starts == [2, 2, 2, 2]  # three imports and the rebuild
    assert pool_import == ref_import
    assert pool_rebuild == ref_rebuild
    assert len(ref_import["hand_players"]) > 2400 * 5
    assert len(ref_import["tournaments"]) == 11


def test_main_blind_per_workspace_copy(pool_env):
    """HD9600000501 is stored twice: a download whose big blind post reads $0.8 at the table's
    $0.05/$0.1 (workspace 2) and a clean one posting $0.1 (workspace 1). Each row's
    hands.bb_amount is the main blind of its own text (money.big_blind_unit), after the import
    and after a rebuild, in-process and on the pool. The rebuild used to write its re-parsed
    hands columns by hand id alone, so one copy's main blind landed on both rows."""
    from app.money import big_blind_unit
    path = BACKEND / "tests" / "fixtures" / "ggpoker" / "bb_post_two_copies.txt"
    damaged, clean = [h.strip() for h in ggpoker.split_hands(path.read_text()) if h.strip()]
    want = {1: big_blind_unit(ggpoker.parse_hand_history(clean)),
            2: big_blind_unit(ggpoker.parse_hand_history(damaged))}
    assert want == {1: Decimal("0.1"), 2: Decimal("0.8")}

    def stored(conn):
        return dict(conn.execute("SELECT workspace_id, bb_amount FROM hands "
                                 "WHERE id = 'HD9600000501' ORDER BY 1").fetchall())

    def run(workers: int):
        pool_env(workers)
        conn = _fresh_db()
        _import_files(conn, [clean], 1)
        _import_files(conn, [damaged], 2)
        imported = stored(conn)
        ih._run_rebuild_sync(conn)
        return imported, stored(conn)

    in_process = run(0)
    pooled = run(2)
    assert pool_env.starts == [2, 2, 2]  # two imports and the rebuild
    assert in_process == pooled == (want, want)


@needs_fixture
def test_date_range_is_applied_by_the_workers(pool_env, monkeypatch, db):
    monkeypatch.setattr(ih, "BATCH_SIZE", 200)
    monkeypatch.setattr(ih, "StreamingResponse", lambda gen, media_type: gen)
    monkeypatch.setattr(app_db, "_conn", db)
    hands = _first_hands(1000)
    days = sorted({ggpoker.parse_hand_history(h).played_at.date() for h in hands})
    lo, hi = str(days[len(days) // 3]), str(days[2 * len(days) // 3])

    def run(workers: int):
        pool_env(workers)
        for table in ("board_cards", "hand_players", "hands"):
            db.execute(f"DELETE FROM {table}")
        ih.reset_import_cache()
        lines = [json.loads(x) for x in ih._stream_import(hands, [ggpoker] * len(hands), 1, 1,
                                                          date_from=lo, date_to=hi)]
        done = lines[-1]
        return done["imported"], done["out_of_range"], done["workers"]

    in_process = run(0)
    pooled = run(2)
    assert in_process[2] == 0 and pooled[2] == 2
    assert pooled[:2] == in_process[:2]
    assert 0 < in_process[0] < len(hands) and in_process[0] + in_process[1] == len(hands)


# ── The pool only for big jobs ──

@needs_fixture
def test_small_imports_stay_in_process(pool_env, db):
    pool_env(2, min_hands=4000)
    hands = _first_hands(300)
    _import_files(db, hands)
    assert pool_env.starts == []
    # A big source that is all duplicates but for a few hands: no pool either
    pool_env(2, min_hands=100)
    _import_files(db, hands + _first_hands(320)[300:])
    assert pool_env.starts == []
    assert db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == 320
    # Auto-import ticks never use it
    pool_env(2, min_hands=0)
    ih.import_hand_texts(db, [(h, ggpoker) for h in _first_hands(330)[320:]], 1)
    assert pool_env.starts == []


def test_worker_count(monkeypatch):
    monkeypatch.delenv("OHM_IMPORT_WORKERS", raising=False)
    ram = {"mb": 16384}
    monkeypatch.setattr(import_pool, "total_ram_mb", lambda: ram["mb"])
    for cores, want in [(1, 0), (2, 1), (3, 1), (4, 2), (8, 6), (10, 8), (16, 8)]:
        monkeypatch.setattr(os, "cpu_count", lambda c=cores: c)
        assert import_pool.worker_count() == want, cores
    monkeypatch.setattr(os, "cpu_count", lambda: 10)
    ram["mb"] = 8192
    assert import_pool.worker_count() == 4
    ram["mb"] = 4096
    assert import_pool.worker_count() == 2
    ram["mb"] = None
    assert import_pool.worker_count() == 8
    monkeypatch.setenv("OHM_IMPORT_WORKERS", "0")
    assert import_pool.worker_count() == 0
    monkeypatch.setenv("OHM_IMPORT_WORKERS", "3")
    assert import_pool.worker_count() == 3
    monkeypatch.setenv("OHM_IMPORT_WORKERS", "lots")
    assert import_pool.worker_count() == 8
    monkeypatch.undo()
    assert import_pool.total_ram_mb() is None or import_pool.total_ram_mb() > 512


# ── Player ids: first appearance, the same in every process ──

_IDS_SCRIPT = textwrap.dedent("""
    import json, sys
    import duckdb
    sys.path.insert(0, sys.argv[1])
    import app.api.import_hands as ih
    from app.db import init_schema
    ih.BATCH_SIZE = int(sys.argv[3])
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    ih._process_hands(conn, [open(sys.argv[2], encoding="utf-8").read()])
    print(json.dumps(conn.execute("SELECT id, username FROM players ORDER BY id").fetchall()))
""")


@needs_fixture
def test_new_player_ids_are_deterministic(tmp_path):
    """Before the pool, new players got ids in set order (string hash): every process gave
    different ids. Now: first appearance in the import, whatever the hash seed, batch size or
    worker count."""
    hands = _first_hands(400)
    src = tmp_path / "hands.txt"
    src.write_text("\n\n\n".join(hands), encoding="utf-8")
    script = tmp_path / "ids.py"
    script.write_text(_IDS_SCRIPT)

    def run(seed: str, batch: int, workers: str):
        env = {**os.environ, "PYTHONHASHSEED": seed, "OHM_IMPORT_WORKERS": workers,
               "OHM_IMPORT_POOL_MIN_HANDS": "0"}
        out = subprocess.run([sys.executable, str(script), str(BACKEND), str(src), str(batch)],
                             env=env, capture_output=True, text=True, timeout=300, check=True)
        return json.loads(out.stdout.strip().splitlines()[-1])

    first = run("1", 2000, "0")
    assert run("2", 150, "0") == first
    assert run("3", 100, "2") == first
    seats = [s["username"] for h in hands for s in ggpoker.parse_hand_history(h).seats]
    assert [u for _, u in first] == list(dict.fromkeys(seats))
    assert [i for i, _ in first] == list(range(1, len(first) + 1))


def test_resolve_players_with_several_sites_in_one_batch(db):
    import pyarrow as pa
    db.execute("INSERT INTO sites (id, name) VALUES (2, 'Other') ON CONFLICT DO NOTHING")
    db.execute("INSERT INTO players (id, site_id, username) VALUES (10, 2, 'b'), (11, 1, 'c')")
    ih.reset_import_cache()
    ih._init_counters(db)
    hp = pa.table({"id": [0, 1, 2, 3, 4, 5], "site_id": [1, 2, 1, 2, 1, 1],
                   "username": ["a", "b", "b", "a", "c", "a"]})
    out = ih._resolve_players(db, hp)
    assert out.column_names == ["id", "player_id"]
    assert out.column("id").to_pylist() == [1, 2, 3, 4, 5, 6]
    # (1,a) 12, (2,b) 10 existing, (1,b) 13, (2,a) 14, (1,c) 11 existing: new ids in order
    assert out.column("player_id").to_pylist() == [12, 10, 13, 14, 11, 12]


# ── Failure, cancel, killed backend ──

@needs_fixture
def test_dead_worker_falls_back_in_process(pool_env, monkeypatch, caplog):
    monkeypatch.setattr(ih, "BATCH_SIZE", 200)
    hands = _first_hands(1600)
    pool_env(0)
    ref_conn = _fresh_db()
    _import_files(ref_conn, hands)
    reference = _snapshot(ref_conn)

    import multiprocessing
    pool_env(2)
    real = ih._insert_tables
    killed = []

    def kill_workers_after_first_batch(*a, **k):
        out = real(*a, **k)
        if not killed:
            # Kill only idle workers: one killed while it writes a result to the pipe leaves half
            # a message there, and CPython's executor then waits for the rest forever (its
            # result reader blocks in recv, the job hangs; seen ~1 run in 10 under load). Every
            # submitted task finishing first keeps the case: the pool dies after its first batch.
            pending = pool_env.pools[-1]._pending_work_items
            deadline = time.monotonic() + 60
            while pending and time.monotonic() < deadline:
                time.sleep(0.01)
            for p in multiprocessing.active_children():
                p.kill()
                killed.append(p.pid)
        return out

    monkeypatch.setattr(ih, "_insert_tables", kill_workers_after_first_batch)
    conn = _fresh_db()
    result = _import_files(conn, hands)
    assert killed and pool_env.starts == [2]
    assert "An import worker died" in caplog.text
    assert result.imported == len(hands) and result.errors == 0
    assert _snapshot(conn) == reference


@needs_fixture
def test_worker_dying_mid_result_does_not_hang_the_import(pool_env, monkeypatch, caplog, tmp_path):
    """A worker that dies while it writes a result to the pipe: CPython's executor alone waits
    for the rest of that message forever. The runner notices the dead worker, stops the pool and
    finishes in-process; the import completes with the same rows as in-process."""
    from tests import pool_helpers

    monkeypatch.setattr(ih, "BATCH_SIZE", 200)
    hands = _first_hands(1600)
    pool_env(0)
    ref_conn = _fresh_db()
    _import_files(ref_conn, hands)
    reference = _snapshot(ref_conn)

    pool_env(2)
    monkeypatch.setenv(pool_helpers.DIE_MARKER_ENV, str(tmp_path / "died"))
    monkeypatch.setattr(import_pool, "_compute", pool_helpers.die_mid_send_once)
    monkeypatch.setattr(import_pool, "POLL_SECONDS", 0.2)
    conn = _fresh_db()
    out: dict = {}

    def run():
        try:
            out["result"] = _import_files(conn, hands)
        except BaseException as e:  # surfaced by the asserts below
            out["error"] = e

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(120)
    assert not t.is_alive(), "the import hung after a worker died mid-result"
    assert "error" not in out, out.get("error")
    assert (tmp_path / "died").exists(), "no worker died: the test did not exercise the case"
    assert "An import worker died" in caplog.text
    assert out["result"].imported == len(hands) and out["result"].errors == 0
    assert _snapshot(conn) == reference
    # The executor's own thread must end too, or interpreter exit would join it forever
    pool = pool_env.pools[-1]
    thread = getattr(pool, "_executor_manager_thread", None)
    if thread is not None:
        thread.join(10)
        assert not thread.is_alive()


def _wait_gone(pids, timeout=5.0) -> list[int]:
    deadline = time.monotonic() + timeout
    alive = list(pids)
    while alive and time.monotonic() < deadline:
        time.sleep(0.05)
        alive = [p for p in alive if _alive(p)]
    return alive


def _alive(pid: int) -> bool:
    """A process that is not our child (POSIX)."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


@needs_fixture
def test_cancel_stops_the_pool(pool_env, monkeypatch, db):
    import multiprocessing
    monkeypatch.setattr(ih, "BATCH_SIZE", 100)
    monkeypatch.setattr(ih, "StreamingResponse", lambda gen, media_type: gen)
    monkeypatch.setattr(app_db, "_conn", db)
    pool_env(2)
    go, inside = threading.Event(), threading.Event()
    real = ih._insert_tables
    workers = []

    def gated(*a, **k):
        out = real(*a, **k)
        if not inside.is_set():
            workers.extend(multiprocessing.active_children())
            inside.set()
            go.wait(5)
        return out

    monkeypatch.setattr(ih, "_insert_tables", gated)
    hands = _first_hands(1500)
    gen = ih._stream_import(hands, [ggpoker] * len(hands), 1, 1)
    start = json.loads(next(gen))
    assert inside.wait(30)
    assert ih.cancel_job(start["job_id"])
    go.set()
    lines = [json.loads(x) for x in gen]
    done = lines[-1]
    assert done["cancelled"] is True and done["workers"] == 2
    assert done["imported"] == 100 == db.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    deadline = time.monotonic() + 10
    while any(p.is_alive() for p in workers) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert workers and not any(p.is_alive() for p in workers)


_KILL_SCRIPT = textwrap.dedent("""
    import sys, time
    sys.path.insert(0, sys.argv[1])
    if __name__ == "__main__":
        from app.import_pool import BatchRunner
        from app.import_worker import Task
        from app.parsers import ggpoker
        text = open(sys.argv[2], encoding="utf-8").read(400_000)
        hands = [h.strip() for h in ggpoker.split_hands(text) if h.strip()][:100]
        tasks = ((None, Task(i, hands[i::4], "ggpoker", 1, False)) for i in range(4))
        results = BatchRunner(2).run(tasks)
        next(results)  # the workers are up; the rest stays in flight / idle
        import multiprocessing
        print(" ".join(str(p.pid) for p in multiprocessing.active_children()), flush=True)
        time.sleep(120)
""")


@needs_fixture
@pytest.mark.skipif(os.name == "nt", reason="kill -9 / process groups: POSIX")
def test_killed_backend_leaves_no_workers(tmp_path):
    """kill -9 of the backend (Electron does it when a shutdown hangs): the workers exit on
    their own (parent watchdog) instead of living on, blocked on the task queue."""
    script = tmp_path / "parent.py"
    script.write_text(_KILL_SCRIPT)
    proc = subprocess.Popen([sys.executable, str(script), str(BACKEND), str(FIXTURE_20K)],
                            stdout=subprocess.PIPE, text=True)
    try:
        line = proc.stdout.readline()
        workers = [int(x) for x in line.split()]
        assert len(workers) == 2, line
        children = subprocess.run(["pgrep", "-P", str(proc.pid)], capture_output=True, text=True).stdout
        everything = set(workers) | {int(x) for x in children.split()}
        os.kill(proc.pid, signal.SIGKILL)
        proc.wait(10)
        assert not _wait_gone(everything, 3.0), "processes left after the parent was killed"
    finally:
        if proc.poll() is None:
            proc.kill()
