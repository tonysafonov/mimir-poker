# Local study API and MCP

Version 1 · [Player workflow](STUDY.md) · [Counts and evidence](STUDY-CORE.md) · [Templates](PLATFORM-TEMPLATES.md)

## Connect a local client

1. Start the [packaged desktop app](../../README.md#build-the-desktop-app). On Linux,
   [use a persistent installation](#linux-installation). In a new, empty workspace open Focus and complete
   the [fictional study](STUDY.md#try-a-local-study). Alternatively choose an eligible
   personal report in Practice and click **Allow assistant access**.
2. Open **Settings → Connections → Set up an MCP client** and copy the generated
   entry to a local client that can launch an MCP stdio subprocess. It uses the
   installed backend executable with one argument, `mcp`. No credential goes into
   the configuration. A remote client without a local adapter cannot launch it.
3. Ask the client to list studies. Discovery works offline. The first data request
   opens a channel and reports `approval_required` with a six-digit code. Match that
   code in the desktop app. Reject an unexpected connection.
4. Select the reports. Check **Preview shared data** before approving. Changing the
   selection requires a fresh preview. For a personal study confirm ownership, that
   sharing these aggregates is permitted and that the poker client is closed.
5. Ask the client to list studies again on the **same process**. Try “Explain the
   change in BB folds between A and B. Check the opener mix, show the counts and cite
   each row.” Use the activity list to open the evidence in the app.
6. Click **Stop access** in Connections or in the status bar above the study.
   It stays visible during presentations and with the sidebar collapsed.
   Another read must fail. Reconnect and approve anew to
   change the report. Remove the client entry to uninstall the integration.

This is optional. The tracker and local training work without a client, key or network.
Browser previews can demonstrate the disclosure but cannot issue an executable path.
After updating the desktop app, recopy the entry if the installation path changes.

### Linux installation

The mounted AppImage uses a temporary path. Local studies, practice and the
sharing preview remain available, but client connections are disabled. To connect
a client, use the unpacked desktop build in `release/linux-unpacked/`
or [extract the AppImage](https://docs.appimage.org/user-guide/troubleshooting/fuse.html#extract-and-run-type-2-appimages)
once in a permanent, user-owned directory. Close any running copy first.

```sh
./Mimir-Poker.AppImage --appimage-extract
./squashfs-root/AppRun
```

Start the desktop with `./squashfs-root/AppRun` on subsequent launches. Keep the
whole directory in place, including `resources/backend/`. Copy the configuration
from this installation. After restarting both the app and client, check the new
pairing code and approve the report again.

## Supported interface

The same executable supports three mutually exclusive modes. Run a single process
per connection. The desktop app owns the database. The helper never opens it.

| Argument | Client |
|---|---|
| `mcp` | [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with initialization, tool discovery and calls. Preferred revision 2025-11-25. Also negotiates 2025-06-18, 2025-03-26 and 2024-11-05 |
| `api` | UTF-8 JSON Lines over stdin and stdout. One object per line, one outstanding request. See below |
| `study` | Interactive CLI. Enter `list_studies`, approve in the app, repeat, then enter a method followed by its JSON arguments. Type `quit` to close |

The [machine-readable manifest](../../backend/app/platform/tools.json) contains input and
output schemas, operation descriptions and annotations. Each successful MCP tool call
returns JSON as text, plus structured content on versions that support it. An MCP tool
error has `isError: true`. Invalid protocol requests receive JSON-RPC errors.
The local FastAPI developer UI, Electron session header and internal endpoints are
private to the app. Do not publish the development server.

| Tool | Arguments | Output |
|---|---|---|
| `list_studies` | none | Authorized descriptions, including handles, metrics, groups, versions, expiry and demo flag |
| `describe_study` | optional `study` | A single description, defaulting to the first |
| `compare_stat` | `study`, `metric`, `group_by` | Counts and opportunities, percent, 95% Wilson intervals, opportunity shares, percentage-point changes, warnings and row references |
| `explain_cell` | `study`, `ref` | Definition, scope of the metric, exclusions and the cited row |
| `compare_breakdowns` | `studies` | Approved breakdowns for up to four distinct handles |
| `list_sessions` | `study` | Completed example sessions by period, ordinal and count. Empty on personal data |
| `list_spots` | `study` | Available row references. An optional saved-spot match requires explicit preview |
| `prepare_exercise` | `study`, `ref`, `count` | Draft for an eligible BTN or SB response row, 1–30 decisions. Only the player can choose to save it |

### JSON Lines

Start with a read. Use a unique nonempty request ID for correlation. The same
arguments are accepted by the MCP tool. Replace example handles with those from
the current approved connection. IDs are opaque and expire.

```json
{"v":1,"id":"first","method":"list_studies","params":{}}
```

```json
{"v":1,"id":"folds","method":"compare_stat","params":{"study":"EXAMPLE_ONLY","metric":"bb_vs_steal.fold","group_by":"opener"}}
```

A successful reply echoes `v` and `id` with a `result` matching the tool's output
schema. A failed reply uses `error` instead.

```json
{"v":1,"id":"first","error":{"code":"app_closed","message":"Open Mimir Poker and check Settings → Connections."}}
```

Do not retry automatically. Open the app for `app_closed`. Match the code for
`approval_required`. For `access_ended`, `study_changed` or `reference_expired`,
reopen the report and obtain a fresh grant. For `scope_denied` review locally.
For `invalid_request`, `unsupported_version` or `unsupported_filter` check the schema.
For `busy` or `timeout` finish the previous task or try a smaller report.

### Python

Install the local [package](../../sdk/python/pyproject.toml) with
`python -m pip install ./sdk/python` or run the [example](../../sdk/python/example.py)
directly from this checkout with Python 3.10 or newer. Pass the full path shown
in Settings as its sole argument. The SDK uses only the standard library at runtime.

```python
from mimir_poker import Client, StudyError

with Client(helper_path) as client:
    try:
        studies = client.list_studies()
    except StudyError as error:
        if error.code != "approval_required":
            raise
        print(error)
        input("Check the preview and approve in Mimir Poker, then press Enter.")
        studies = client.list_studies()
    first = studies[0]
    report = client.compare_stat(first["study"], first["metrics"][0])
    print(report["rows"])
```

## Access and data boundaries

- One pending or active connection for up to 30 minutes. A grant binds the
  connection to the approved workspace, hero, cash six-max scope, stake,
  closed windows, revision and reports. It cannot select new filters or players.
- The synthetic example uses exactly the built-in dataset. Personal reports require
  direct PokerStars uploads, an automatically identified hero and matching dealt
  cards. Restored backups remain available for local review only. Unknown or
  mixed origins, GGPoker, live play and shared databases are outside this scope.
  Check the [room's rules](https://www.pokerstars.com/poker/room/prohibited/)
  and [history guidance](https://www.pokerstars.com/help/articles/save-hand-histories/).
  Mimir Poker does not check running poker clients or claim room endorsement.
- Only previewed aggregates leave the desktop for the client. Names, raw hands,
  card values, local IDs, dates, amounts and private notes stay out. Field and
  session detail are example-only. The client may send any received data to
  its provider. Stop cannot recall data already delivered. Overlapping releases
  across separate approvals can reveal more than a single report.
- The minimum nonempty group is 20 opportunities. If a partition fails this rule
  the report is withheld, including totals. This disclosure rule does not imply
  statistical reliability. The user can always inspect unsupported studies locally.
- The desktop broker uses a local socket or Windows named pipe. The rendezvous
  file under the user's home directory has a process-specific secret. Never share
  this file. Treat the OS account as trusted. Software running as the same user
  may already have access to local data. No remote listener is added by the helper.
- The internal broker has dedicated credentials and only three operations to
  connect, call and disconnect. The renderer cannot supply those credentials.
  A connection cannot navigate the desktop, edit goals, run SQL or execute plugins.
  A draft can only be opened and saved by the player. Closing the process, stopping
  access, changing workspace or invalidating the data revision ends access.
- Keep input under 16 KiB, including framing and metadata. Approved tool results
  are limited to 64 KiB before transport encoding. Older study handles remain
  invalid after reconnection. Extensions use [validated templates](PLATFORM-TEMPLATES.md).
  New wire requirements need a new major version. A changed counting definition
  needs a new stat version even if the response shape is unchanged.

## Developer checks

Run `node scripts/review-smoke.mjs` for the browser flow. Then run
`node scripts/study-broker-smoke.mjs` for a real subprocess, native broker and
isolated database. After building the backend, pass the path of the packaged
executable to the second command to test its bundled resources. Neither test
uses the user's database or existing connections. The packaged check runs the
SDK with `python` on PATH when `backend/.venv` is absent. To regenerate the manifest
run `.venv/bin/python -m app.platform.contracts` in backend. The corresponding
test compares the generated schemas with the committed file.
