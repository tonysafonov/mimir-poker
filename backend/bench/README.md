# Mimir Poker backend benchmarks

Run one benchmark at a time. Compare runs on the same machine, with the same
number of hands and worker settings. From the repository root, use
`make bench-quick` for 20,000 hands or `make bench` for 100,000.

For a short check or a custom run, use the backend virtual environment after
`make setup-backend`.

```bash
cd backend
.venv/bin/python -m bench.run --hands 50
.venv/bin/python -m bench.run --hands 100000 --out results.json --md results.md
.venv/bin/python -m bench.gen --hands 100000 --out hands.txt
```

The runner prints a Markdown report. The optional `--out` and `--md` flags
write JSON and Markdown files. The generator alone writes hand histories.
Choose output file names carefully because these commands replace existing files.

The runner uses a new temporary directory for its databases and removes it
on exit. To inspect the databases afterwards, add `--keep my-run`. The runner
creates that directory and refuses any existing path, even an empty directory.
A relative path is relative to the directory where Python starts.

## What the runner measures

1. **Input.** The generator takes the first N hands from the synthetic
   `tests/fixtures/bench_sample_20k.txt` fixture, repeating it as needed.
   Each repeat gets distinct hand IDs and opponent names. Hero stays the same.
2. **Import.** FastAPI's TestClient uploads the file to
   `POST /api/import/files/stream`. Wall time includes equity calculations,
   finalization and the database checkpoint. The report sums the worker timings
   across batches, so they can add up to more than the wall time.
   `OHM_IMPORT_WORKERS` sets the worker count. Set it to 0 to run in process.
3. **API requests.** The runner times report chains, splits, graph and hand
   queries, the General grid and popups, sessions and legacy hero stats.
   The cold time is the median of two calls, each after invalidating application
   caches with `data_generation.bump()`. The warm time is an immediate repeat.
4. **Startup.** The runner launches the desktop entry point `run_server.py`
   on a copy of the imported database. It measures time to the first HTTP 200
   from `/api/health` on loopback, using a new session token for each launch.
   The file size is measured before the rebuild.
5. **Stat rebuild.** The runner calls `_run_rebuild_sync` on the imported
   database and reports wall time and hands per second.

During import and rebuild, the runner samples resident memory for the backend
and its workers every 200 ms where `ps` is available.
