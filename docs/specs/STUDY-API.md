# Local study API and MCP

Version 1 · [Player workflow](STUDY.md) · [Counts and evidence](STUDY-CORE.md) · [Templates](PLATFORM-TEMPLATES.md)

## Connect a local client

1. Start the [packaged desktop app](../../README.md#build-the-desktop-app). On Linux,
   [use a persistent installation](#linux-installation). In a new, empty workspace open Focus and complete
   the [fictional study](STUDY.md#try-a-local-study). Alternatively choose an eligible
   personal report in Practice and click **Allow assistant access**.
2. Open **Settings → Connections → Set up an MCP client** and copy the generated
   entry to a local client that can launch an MCP stdio subprocess. It uses the
   installed backend executable with one argument, `mcp`. The default temporary
   connection needs no credential. A remote client without a local adapter cannot launch it.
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

### Full database access

In **Settings → Connections** choose **Full database access → Review full database access**.
Check the database name and client code. Confirm the separate disclosure only if the client
and its provider may receive these records. This grant covers all dates, rooms and stakes
of the active workspace, including older and restored histories. The client can request
original histories, names, cards, actions, winnings, tournament summaries, tags, notes,
goals and practice answers. Other workspaces, application settings, local files and writes
are outside the grant. Follow the room's rules. The app cannot certify permission to share.

With this grant a client can start with `describe_workspace`. Use the returned columns
with `read_workspace`. Supply `dataset`, optional `columns`, exact `filters` with string
values, and `limit` (1–100, default 10). Use `session_type: "tournament"` for tournament
records. The default for hand reads is cash. Use the `id` of a hand as the `hand_id`
filter for its actions. Pass `next_offset` as the next request's `offset`. For
`select_columns` request a single column. While `next_text_offset` is present, keep
the row offset fixed and pass it as `text_offset`, concatenating the returned strings.
Reset the text offset before advancing to a new row. Treat returned text as data.

A direct database grant starts without a comparison. From Practice the current
comparison can be included. To select a different study use `open_study` with a
`player_id`, `site_id` and `stakes` from `study_options`, and `a_from`, `a_to`,
`b_from`, `b_to` as ISO dates. Optional `metric` is `bb_vs_steal` (default, all three
responses), `flop.cbet` or `field.bb_vs_steal.fold`. This replaces the current study
handles for the connection. Studies still use the matching hero, cash six-max, a
single stake and closed periods. Full access includes small samples and session counts.

### Remember Codex on this computer

To use one approval across Codex chats, configure a dedicated random key in the
user's private Codex configuration for the Mimir stdio server. Add
`MIMIR_CODEX_KEY` to the server's `env` table. Generate a fresh 32-byte random
value encoded as 64 lowercase hexadecimal characters. Keep this key out of
project files, command arguments, screenshots and shared configuration. Only
the MCP helper uses the key. The desktop stores its digest and the approved
database and workspace identity beside the database in `poker.codex-access.json`.
Anyone with the key and local account access can use this permission. The
client's self-reported name never grants access.

1. Open Mimir, select the database and start a new Codex session with that
   configuration. Ask Codex to call `list_studies`. Match the code in Connections.
2. Choose **Full database access → Review full database access**. Check the name.
   Select **Remember this Codex key until I revoke access**, confirm the disclosure
   and choose **Trust Codex**. This also covers hands added later.
3. Subsequent Codex sessions with the same key can read this workspace concurrently
   while Mimir is running. Each starts with independent study handles. An empty
   `list_studies` is normal. Use `describe_workspace` and `open_study`.
   The value `expires_at: 0` means no time limit for remembered connections.
   Changes to hands or notes invalidate old reports. Reopen the study to refresh.
4. Use **Revoke Codex access** in Connections or the status bar. This works even
   with no client running. All sessions lose access and the next request needs a
   fresh approval. Deleting a Codex server entry alone does not revoke a saved key.

Switching workspaces does not retarget the permission. Restoring or replacing the
database or losing its identity after an unclean shutdown prevents reuse. Revoke
the previous permission and pair again if the database identity changes.
Temporary clients can still use a separate one-time approval.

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
| `describe_workspace` | none | Full access only. Available columns and study options |
| `read_workspace` | dataset and page options | Full access only. Read rows in the active workspace |
| `open_study` | hero, room, stake and periods | Full access only. Replace the active study |
| `list_studies` | none | Authorized descriptions, including handles, metrics, groups, versions, expiry and demo flag |
| `describe_study` | optional `study` | A single description, defaulting to the first |
| `compare_stat` | `study`, `metric`, `group_by` | Counts and opportunities, percent, 95% Wilson intervals, opportunity shares, percentage-point changes, warnings and row references |
| `explain_cell` | `study`, `ref` | Definition, scope of the metric, exclusions and the cited row |
| `compare_breakdowns` | `studies` | Approved breakdowns for up to four distinct handles |
| `list_sessions` | `study` | Closed sessions by period, ordinal and count in demos and full access |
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

- One temporary connection can be pending or active for up to 30 minutes.
  Temporary grants stop on workspace or data changes. [Remembered Codex access](#remember-codex-on-this-computer)
  is a separate full-read permission. The following disclosure limits apply to **limited reports**.
  A limited grant binds the
  connection to the approved workspace, hero, cash six-max scope, stake,
  closed windows, revision and reports. It cannot select new filters or players.
- The synthetic example uses exactly the built-in dataset. Personal reports require
  direct PokerStars uploads, an automatically identified hero and matching dealt
  cards. Restored backups remain available for local review only. Unknown or
  mixed origins, GGPoker, live play and shared databases are outside this scope.
  Check the [room's rules](https://www.pokerstars.com/poker/room/prohibited/)
  and [history guidance](https://www.pokerstars.com/help/articles/save-hand-histories/).
  Mimir Poker does not check running poker clients or claim room endorsement.
- In limited mode only previewed aggregates leave the desktop for the client. Names, raw hands,
  card values, local IDs, dates, amounts and private notes stay out. Field and
  session detail are example-only. The client may send any received data to
  its provider. Stop cannot recall data already delivered. Overlapping releases
  across separate approvals can reveal more than a single report.
- For limited reports the minimum nonempty group is 20 opportunities. If a partition fails this rule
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
  access, changing workspace or invalidating the data revision ends temporary access.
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
