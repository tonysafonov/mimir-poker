"""Shared fixtures. Also isolates the run from real data before any app module is imported:
app.db reads OHM_DATA_DIR at import, so every pytest process (each xdist worker too) gets its
own empty temp data dir, removed at exit; a test can never open a real poker.duckdb."""
import atexit
import os
import shutil
import tempfile
from pathlib import Path

_WORKER = os.environ.get("PYTEST_XDIST_WORKER")
_DATA_DIR = tempfile.mkdtemp(prefix=f"ohm-tests-{_WORKER or 'main'}-")
os.environ["OHM_DATA_DIR"] = _DATA_DIR
# Hand times are converted to the computer's local zone (app/clock.py): pin it, so expected
# times don't depend on the machine (spawned import workers inherit it). Clock tests set
# other zones themselves.
os.environ["OHM_LOCAL_TZ"] = "UTC"
atexit.register(shutil.rmtree, _DATA_DIR, True)
if _WORKER:
    # A big import starts a process pool of min(8, cores - 2) workers. With one pytest worker per
    # core that is cores x 8 processes: keep the pool path, at 2 workers. Tests that need a
    # given count set OHM_IMPORT_WORKERS themselves.
    os.environ.setdefault("OHM_IMPORT_WORKERS", "2")

import pytest  # noqa: E402
import duckdb  # noqa: E402

from app import data_generation  # noqa: E402
from app.api.import_hands import reset_import_cache  # noqa: E402
from app.db import init_schema  # noqa: E402
from app.heroes import invalidate_hero_cache  # noqa: E402
from tests import bench_dbs  # noqa: E402


@pytest.fixture
def db():
    """In-memory DuckDB with full schema, fresh for each test."""
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()   # a new database: drop the caches keyed by data generation
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    # Synthetic test hands have no dealt cards, so nothing is auto-detected:
    # keep the historical default hero (Hero on GG) as a manual account.
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) VALUES (1, 1, 'Hero', 'manual')")
    yield conn
    conn.close()


def _bench_dbs_dir(config) -> Path:
    """Where the 20k-fixture databases of this run go: one dir for the whole run, shared by
    the xdist workers (their basetemps are subdirs of the controller's)."""
    base = config._tmp_path_factory.getbasetemp()
    return (base.parent if _WORKER else base) / "bench-dbs"


@pytest.fixture(scope="session")
def bench_db_copy(pytestconfig):
    """bench_db_copy(recipe) -> a new in-memory database holding bench_dbs.RECIPES[recipe]
    (the 20k fixture imported one way). Each recipe is built once per run, by the first worker
    that needs it (bench_dbs.template); every call returns a separate copy, so a module (or
    test) that writes gets its own call. Process state is reset as for a new database (import
    player cache, hero cache, data generation). Skips when the fixture file is missing."""
    shared = _bench_dbs_dir(pytestconfig)
    testmon = pytestconfig.pluginmanager.hasplugin("TestmonCollect")

    def copy(recipe: str) -> duckdb.DuckDBPyConnection:
        if not bench_dbs.BENCH.exists():
            pytest.skip("bench_sample_20k.txt not found")
        path = bench_dbs.template(shared, recipe)
        if testmon:   # make the import code part of this test's recorded dependencies
            bench_dbs.exercise(recipe)
        reset_import_cache()
        invalidate_hero_cache()
        data_generation.bump()
        return bench_dbs.copy_to_memory(path)

    return copy


def pytest_sessionfinish(session):
    # The run's databases are big: remove them rather than leave them to pytest's basetemp
    # rotation. Under xdist the controller does it, after every worker is done.
    if not _WORKER:
        shutil.rmtree(_bench_dbs_dir(session.config), ignore_errors=True)


@pytest.hookimpl(tryfirst=True)   # before -m deselects
def pytest_collection_modifyitems(items):
    # Every test on a 20k-fixture database is slow (its module's copy, or the first build of the
    # run); the tests that are slow for other reasons carry the marker themselves.
    for item in items:
        if "bench_db_copy" in getattr(item, "fixturenames", ()):
            item.add_marker(pytest.mark.slow)
