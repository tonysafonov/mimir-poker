# Live demo

The website runs the tracker on 20,000 synthetic cash hands. For a local copy run
`make setup` first. In two terminals at the repository root run:

```sh
cd backend
OHM_DATA_DIR="$(mktemp -d)" .venv/bin/python -m uvicorn demo:app --app-dir ../frontend/api --host 127.0.0.1 --port 5191
```

```sh
cd frontend
MIMIR_DEMO_TARGET=http://127.0.0.1:5191 npm run dev:landing -- --host 127.0.0.1 --port 5192 --strictPort
```

Visit `http://127.0.0.1:5192/ru#tour` or `http://127.0.0.1:5192/demo.html?screen=/review`.
Use a trusted loopback URL for MIMIR_DEMO_TARGET. Never point the site at the desktop server.

## Verification

From backend run `.venv/bin/python -m tools.check_web_demo` to compare report counts with hand lists
across filter families, read all sessions and action cells, and check isolated marks and restricted routes.
From the repository root run `node scripts/live-demo-smoke.mjs http://127.0.0.1:5192` with Chrome installed.
The optional argument is the site origin. The script uses fresh browser contexts and in-memory edits only.

## Architecture and limits

- Vercel project root is frontend. The build needs access to the parent directory.
  The staging script copies the Python package into demo-runtime for the website build.
  The Python function at /api/demo uses only a fixed list of analytics routes. It starts no
  desktop lifecycle, background importer, migration, SQL broker or filesystem management routes.
- Each instance opens a read-only DuckDB with external file access disabled. Requests have
  individual cursors. Only synthetic identifiers for changed marks travel in X-Demo-Marks.
  Temporary tables on the request cursor apply those marks to lists and filters.
  Up to 100 changed marks per tab, subject to a 7 KB header limit. The sample has no tournaments.
- Notes, saved spots, tags and practice progress use tab memory. Reloading discards edits.
  No import, MCP access or persistent workspace administration. The website sends filters,
  searches and practice parameters to Vercel. Never type personal data into a public demo.
- Without the API switch, `make landing` and `npm run build:landing` retain the offline
  recorded tour. The live client never substitutes a wider recorded sample on query failure.
  For a static rollback use the frontend-only build with MIMIR_LIVE_DEMO=0.
- Regenerate the deployment asset only with `cd backend && .venv/bin/python -m tools.build_demo_snapshot`.
  The tool verifies the fixture against the seeded generator and imports it into an empty temporary directory.
  Never substitute a user's database. Rebuild for schema, statistic-version or fixture changes.
  Check the database size, API checks and live walkthrough before committing the archive.
