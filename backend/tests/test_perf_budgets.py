"""Opt-in performance budgets: `cd backend && .venv/bin/python -m pytest -m perf -n0 tests/test_perf_budgets.py -s`.

Runs the bench harness at 20k hands in a subprocess (its own temp data dir) and checks loose
limits of about 3x the measured baseline so only a real
regression trips them. Deselected by default (pytest.ini), so it never runs in the normal suite.
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.perf

BACKEND = Path(__file__).resolve().parent.parent
HANDS = 20_000

MIN_IMPORT_HANDS_PER_S = 600      # baseline ~1,800 (PLAN target 10,000)
MAX_COLD_MS = 2_000               # PLAN: first visit <= 300 ms at 214k; today up to 5.5 s at 214k
MAX_WARM_MS = 250                 # PLAN: repeat visit <= 50 ms
MAX_STARTUP_HEALTH_MS = 3_000     # PLAN: window after launch <= 0.3 s; backend alone ~0.6 s


@pytest.fixture(scope="module")
def bench(tmp_path_factory):
    out = tmp_path_factory.mktemp("bench") / "results.json"
    subprocess.run([sys.executable, "-m", "bench.run", "--hands", str(HANDS), "--out", str(out)],
                   cwd=BACKEND, check=True, timeout=1800)
    return json.loads(out.read_text())


def test_import_throughput(bench):
    imp = bench["import"]
    assert imp["imported"] == HANDS and imp["errors"] == 0
    assert imp["hands_per_s"] >= MIN_IMPORT_HANDS_PER_S


def test_endpoints_within_budget(bench):
    bad = [r for r in bench["endpoints"]
           if r["status"] != 200 or r["cold_ms"] > MAX_COLD_MS or r["warm_ms"] > MAX_WARM_MS]
    assert not bad, bad


def test_backend_startup(bench):
    assert bench["startup"]["health_ms"] <= MAX_STARTUP_HEALTH_MS
