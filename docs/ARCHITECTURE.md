# Mimir Poker architecture

Mimir Poker runs a React interface and a local FastAPI service. The service owns
one DuckDB file. To follow a change end to end, [start the app](../README.md#run-from-source)
with the fictional sample, open **Stats** and select a cell.

## From a hand history to a stat

1. [Import](../backend/app/api/import_hands.py) accepts files, identifies the
   room and checks for duplicates. [Hand2Note 4 import](specs/H2N-IMPORT.md)
   supplies original hand texts to the same [room parsers](../backend/app/parsers/).
   Each parser produces a `ParsedHand`. [Tournament summaries](../backend/app/tournament_summaries.py)
   provide results separately.
2. The [import worker](../backend/app/import_worker.py) computes [money](../backend/app/money.py)
   and [stat flags](../backend/app/stat_flags.py). The [action matcher](../backend/app/h2n/CONTRACT.md)
   records whether each player had an opportunity and whether the action occurred.
   Workers return Arrow tables. The main process resolves player IDs and writes
   batches in order. Keep database access out of worker code.
3. [DuckDB](../backend/app/db.py) stores the original text in `hands.raw_text`
   and player results in `hand_players`. Scope reads to the workspace and
   [session type](../backend/app/session_scope.py). If a rule changes stored
   values, review `STAT_VERSION`. Raising it triggers a rebuild from stored text
   on older databases. See [backup and recovery](specs/LOCAL-DATA.md).
4. [`GET /api/general`](../backend/app/api/general.py) applies the player and
   hand filters and aggregates the results by position. The [cell registry](../backend/app/general_cells.py)
   defines the measurements. For a rate, check both counts before rounding.
   [Stat details](../backend/app/api/general_popup.py) let you inspect the hands
   behind a cell.
5. [StatsScreen](../frontend/src/views/modern/stats/StatsScreen.tsx) requests the
   grid. [Layout](../frontend/src/lib/h2n-layout.ts) determines where each cell
   appears. [Reference ranges](specs/REFERENCE-VALUES.md) add an optional comparison
   for cash games without changing the underlying counts.

The `h2n` name dates back to comparisons with Hand2Note. The
[counting rules](specs/H2N-COMPATIBLE-STATS.md) describe Mimir Poker.
The [historical comparison](specs/H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
applies to one earlier build and sample.

## Where to make a change

| Task | Start here | Check |
| --- | --- | --- |
| Read a new hand format | [Parsers](../backend/app/parsers/) | Add fictional [fixtures](../backend/tests/fixtures/) and compare single-process and [pooled imports](../backend/tests/test_import_pool.py). |
| Change a calculation | [Counting rules](specs/H2N-COMPATIBLE-STATS.md) and [General API tests](../backend/tests/test_general_api.py) | [Compare both versions](specs/H2N-COMPATIBLE-STATS.md#91-check-changes-between-mimir-poker-versions) on identical hands and filters. |
| Change a tab | [Routes](../frontend/src/App.tsx) and [screens](../frontend/src/views/modern/) | Put calculations in [lib](../frontend/src/lib/) and exercise them in [frontend tests](../frontend/tests/). Check [filter scope](specs/MODERN-UI.md) and both languages. |
| Change a write path | [Data generation](../backend/app/data_generation.py) | Report appends, derived player updates or resets after a successful write. Compare cached results with a fresh read. |

## Running the same code in different places

- **Development.** The [launcher](../scripts/dev.mjs) starts Vite on port 4242
  and the backend on 4243. Use relative `/api` paths. The [Vite proxy](../frontend/vite.config.ts)
  supplies the session header, including for the [local API docs](http://localhost:4242/docs).
- **Desktop.** [Electron](../electron/main.js) serves the packaged interface at
  `app://ohm/` and forwards API calls to a local backend on a free port.
  The [build script](../scripts/build_backend.py) packages the [Python entry point](../backend/run_server.py).
  The root [package.json](../package.json) sets the application version.
- **Website.** The [hosted demo](WEB-DEMO.md) sends read requests to a separate FastAPI app over a fixed
  synthetic snapshot. The no-server build uses [recorded responses](../backend/tools/record_landing_demo.py)
  and may require [recording again](../CONTRIBUTING.md#sample-data) when request shapes change.
  See [Privacy & network](../README.md#privacy--network) for the separate share,
  feedback and update flows.
