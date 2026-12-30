"""Create only the website's fixed, synthetic read-only database. Run from backend/."""
import gzip
import json
import os
from pathlib import Path
import shutil
import tempfile

from tools.generate_sample import encode, generate
from tools.record_landing_demo import FIXTURE, REPO, mark_hands


def main():
    sample = encode(generate(20_000))
    if sample != FIXTURE.read_bytes():
        raise ValueError("The checked-in fixture must match the generator")
    with tempfile.TemporaryDirectory(prefix="mimir-public-") as temp:
        os.environ.update(OHM_DATA_DIR=temp, OHM_IMPORT_WORKERS="0", OHM_DUCKDB_THREADS="2")
        from fastapi.testclient import TestClient
        from app.main import app
        from app.db import DB_PATH
        if DB_PATH != Path(temp) / "poker.duckdb":
            raise RuntimeError("Run in a fresh process")
        with TestClient(app) as client:
            response = client.post("/api/import/files/stream?workspace_id=1",
                                   files={"files": (FIXTURE.name, sample, "text/plain")})
            response.raise_for_status()
            last = json.loads(response.text.strip().splitlines()[-1])
            if last.get("errors") or last.get("imported") != 20_000:
                raise RuntimeError("Incomplete import")
            mark_hands(client)
        target = REPO / "frontend" / "demo-data" / "sample.gz"
        target.parent.mkdir(exist_ok=True)
        with DB_PATH.open("rb") as source, gzip.open(target, "wb", compresslevel=5) as out:
            shutil.copyfileobj(source, out)
        print(target.name, target.stat().st_size)


if __name__ == "__main__":
    main()
