"""Build the same onedir backend from npm, Make and release CI."""

from pathlib import Path
import subprocess
import sys


if __name__ == "__main__":
    subprocess.run([
        sys.executable, "-m", "PyInstaller", "--name", "ohm-backend", "--onedir",
        "--noconfirm", "--clean",
        "--collect-submodules", "uvicorn", "--collect-submodules", "fastapi",
        "--collect-submodules", "starlette", "--collect-submodules", "pydantic",
        # The pinned DuckDB hook already collects its submodules. We don't use
        # the experimental Spark adapter or the testing helpers of Starlette.
        "--exclude-module", "duckdb.experimental", "--exclude-module", "pytest",
        "--collect-all", "eval7", "--collect-submodules", "pyparsing",
        "--collect-data", "app.platform", "--collect-submodules", "app.parsers",
        "--hidden-import", "multipart", "--collect-data", "tzdata",
        "--hidden-import", "app.import_worker", "--hidden-import", "app.import_pool",
        "run_server.py",
    ], cwd=Path(__file__).resolve().parents[1] / "backend", check=True)
    # Make and CI run these as separate steps. The npm route requests both here.
    if "--check" in sys.argv[1:]:
        backend = Path(__file__).resolve().parents[1] / "backend"
        exe = backend / "dist" / "ohm-backend" / ("ohm-backend.exe" if sys.platform == "win32" else "ohm-backend")
        subprocess.run([exe, "--self-check"], cwd=backend, check=True)
        subprocess.run([exe, "--pool-check", "tests/fixtures/bench_sample_20k.txt",
                        "--workers", "2"], cwd=backend, check=True)
