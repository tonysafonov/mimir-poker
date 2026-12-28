# Study API and MCP implementation plan

Proposed v1 · [Experience](STUDY.md) · [Roadmap](../../ROADMAP.md)

**Release unit:** a working desktop study, a documented API callable from a script and
a local MCP server. Ship them together for one question before widening coverage.
Nothing here documents an already available external endpoint.

## System boundary

```text
Stats or Spots ── desktop session ──────────────────────────────┐
                                                               ↓
MCP host ── stdio ── mimir-study mcp ──┐                FastAPI study service
                                      ├─ local broker ── restricted operations
Script ──── JSON ─── mimir-study api ──┘                       ↓
                                                existing matcher and DuckDB
```

Use one backend process that already owns the database. Keep the current
[desktop session check](../../backend/app/local_access.py) on every internal route.
Electron main brokers a small allowlist over a per-user local pipe (Unix socket with
owner-only permissions, Windows named pipe restricted to the current user). The broker
owns the internal credential. Neither the helper nor an extension gets it. Reject unknown
verbs before forwarding and validate the grant again in the service. Do not forward
arbitrary URLs, headers, paths or queries. No listening network service for integrations.

Expose the public v1 JSON API through a persistent child process. A script starts
`mimir-study api` and writes one request per line on stdin, one response per line on
stdout. Diagnostics go to stderr. The companion `mimir-study mcp` uses the official
[MCP stdio binding](https://modelcontextprotocol.io/specification/latest/basic/transports)
and [tool conventions](https://modelcontextprotocol.io/specification/latest/server/tools).
Generate both adapters from the same operation definitions. Publish the schemas,
examples, version matrix and a small Python example with the release. Select a supported
SDK and pin the tested protocol revisions during the compatibility spike. Smoke-test two
local hosts. A remote assistant without a local connector cannot use this transport.

REST remains internal initially. Use typed POST handlers under `/api/study/v1/` for
structured reads, with separate desktop-only paths for preparing a study, approval,
revocation and local decision retrieval. Keep development Swagger and the unversioned
UI endpoints separate from the supported API. A future HTTP adapter must enforce the
same grant and conformance suite. No direct DuckDB connection from plugins.

## Access and data boundaries

1. **Start closed.** Install does not start a server. The helper gets a new channel bound
   to its process connection. Show a pairing code on both ends and require the user to
   match it in Settings. Client names are self-reported. A local OS account is a trust
   boundary. This does not isolate a malicious program already able to read the user's files.
2. **Choose the report inside the app.** Bind a grant to one channel, workspace, hero,
   eligible room, format, stake, two fixed completed windows, supported filters, data
   revision, stat version and allowed breakdowns. Use the canonical applied scope.
   No “latest”, live sessions, directory watching, cross-workspace lookup or changing
   players from the client. An import can invalidate a grant. It never adds new hands to it.
3. **Check source before computing or revealing data.** Start with fictional data.
   Maintain an explicit allowlist reviewed per room, source and operation. Deny unknown
   provenance, mixed sources with any disallowed hands and GGPoker, including through
   aliases or third-party imports. Check the [room notice](../../README.md#using-mimir-poker-with-ggpoker)
   and [operator guidance](https://help.ggpoker.com/article/Can-I-share-my-results-or-data-online-1717473484875).
   Do not assume redaction or running locally grants permission. No live client access.
4. **Preview the whole disclosure.** Show every accessible aggregate, period labels,
   format, position and approved dimensions. Default to anonymous period A/B and no
   room, dates, stake amounts or exact timestamps in the external output. Show their
   actual values locally. No histories, individual actions, cards, IDs, aliases, notes,
   results, filenames, balances, saved titles or user-authored text. Arbitrarily narrow
   queries can reconstruct records. Restrict v1 to the previewed cells. Proposed privacy
   floor of 20 opportunities per nonempty opener × period is separate from statistical
   reliability. If any cell is below it, deny the whole external report, including totals
   that could reveal the hidden cell. Keep the local review usable.
5. **Approve once per study connection.** Expire after 30 minutes or earlier on Stop,
   channel close, workspace or permission change, revision drift or app exit. Issue opaque
   in-memory handles scoped to this channel. Never persist them in client configuration.
   Check before and after work, drop pending responses and invalidate all handles on revoke.
   Keep only a session-local activity list with operation, time, reference and status.
   Do not log payloads. State that the client may send results elsewhere and revoking
   cannot recall earlier disclosures. Update both privacy notices before distribution.
6. **Bound work.** Initial limits are product choices. Allow one in-flight operation per
   connection, 16 KiB input, 64 KiB output and five seconds per read. Apply overall
   concurrency limits via the backend scheduler. Cancel on disconnect. No auto-retries,
   free-form SQL, imports, mutable tools, arbitrary code, remote callbacks or model keys.

## Public contract

The first release has three read-only tools. Every tool acts on the one approved study.
Discovery of tool schemas can happen before pairing. Data access always requires a grant.
MCP arguments are the `params` object below. The helper supplies the channel context.

| Public method and MCP tool | Required arguments | Result |
|---|---|---|
| `describe_study` | Empty object | Study handle, scope labels, period order, stat version, allowed metric and group IDs, counting definition, exclusions and expiry |
| `compare_stat` | `study`, `metric`, `group_by` | Rows for A and B, total, counts, rates, Wilson intervals, opportunity shares, percentage-point changes and evidence references |
| `explain_cell` | `study`, `ref` | One row's definition, numerator, denominator, exclusions, uncertainty and the local review reference. No hand data |

Use `bb_vs_steal.fold`, `bb_vs_steal.call` and `bb_vs_steal.reraise` with `group_by` equal to `all` or
`opener`. Return the total only for `all`. For `opener` return BTN and SB in that order,
then the total. A row represents a pair of periods. In the app the reference opens the
row with separate A/B and cases/opportunities choices. An external read cannot navigate
the desktop. References are opaque, short-lived and meaningless outside the grant.

Example script request and full success response for the [fictional comparison](STUDY.md#the-first-question).
Each object occupies one line on the wire. Pretty-printed here for review.

```json
{"v":1,"id":"q1","method":"compare_stat","params":{"study":"s7","metric":"bb_vs_steal.fold","group_by":"all"}}
```

```json
{
  "v": 1, "id": "q1",
  "result": {
    "study": "s7", "revision": "r9", "stat_version": 41,
    "scope": {"format":"cash_6max","seat":"BB","periods":["A","B"]},
    "metric":"bb_vs_steal.fold", "group_by":"all",
    "definition":"Folds among direct BB replies to BTN or SB opens",
    "interval":"wilson_95_pct",
    "rows":[{
      "key":"all","ref":"D4",
      "A":{"hits":90,"opps":200,"pct":45,"ci":[38.2639,51.9245],"share_pct":100},
      "B":{"hits":110,"opps":200,"pct":55,"ci":[48.0755,61.7361],"share_pct":100},
      "delta_pp":10
    }],
    "warnings":["check_opener_mix"]
  }
}
```

Reject unknown input keys. Echo a bounded request ID on valid envelopes. A failure
replaces the result with an error. Map domain errors to MCP tool errors with the same code
and a safe message. Use protocol errors for malformed MCP requests. Return structured
content plus a short equivalent text summary for clients. No stack traces or raw input.

```json
{"v":1,"id":"q1","error":{"code":"study_changed","message":"Refresh both periods in Mimir Poker."}}
```

| Code | Client action |
|---|---|
| `app_closed`, `approval_required`, `access_ended` | Open the app or request a new pairing. Never fall back to development routes |
| `scope_denied` | Return to local review. No hints about excluded data |
| `unsupported_version`, `invalid_request`, `unsupported_filter` | Read supported schemas and edit the request |
| `study_changed`, `reference_expired` | Reopen the study and recompute both sides |
| `busy`, `timeout` | Let the user retry or narrow the study in the app |

Use a versioned registry with public ID, internal mapping, definition, allowed
dimensions, units, inclusion rules, output schema, sensitivity and fixture for each metric.
Require additive outputs within v1. Breaking contract changes require a new major version.
A counting change must bump the stat version and invalidate old comparisons even when
the wire schema is unchanged. Never let a model resolve an ambiguous metric silently.

## Counting and persistence

- Resolve the same player, filters and eligibility as [General](../../backend/app/api/general.py).
  Limit the first slice to one hero and a single six-max cash scope. Resolve local times
  to two nonoverlapping half-open intervals using the app's date handling. Reject unsupported
  steps. Return an explicit distinction between unknown and empty.
- Use [BB General cells](../../backend/app/general_cells.py) P26F/C/R and the
  [direct reply matcher](../../backend/app/h2n/steal.py). Retain the opener associated
  with the matched decision, adding a fact or deriving it in the shared resolver if needed.
  The BB cell includes both BTN and SB opens. An intervening call or raise ends the spot.
  A covering shove still contributes to the shared response denominator. Standalone
  3-bet opportunities differ. Never filter to cases before counting opportunities.
- Resolve both periods from one consistent read. Reuse [frequency and Wilson](../../backend/app/reports/spot_tree.py).
  Compute deltas from unrounded ratios, round output to four decimals and display fewer.
  No opportunities means null rate, interval and delta. Opportunity share uses the
  period total. No mix calculation if a required group is absent. Check the exact
  weighted equality before explaining the full gap. Intervals describe individual
  rates and cannot establish significance of a change.
- Local evidence binds workspace, hero, hand and action index to the resolved cell and
  revision. Use [the reports chain](../../backend/app/reports/chain.py) where exact.
  Compare the selected decision set with the aggregate, including excluded hands and
  duplicates. If opener cannot round-trip as a step, add a validated step before enabling
  save. Preserve [Field's limits](FIELD.md) on opening cohorts.
- Keep [saved spots](../../frontend/src/lib/spots/types.ts) compatible. Store a reusable
  situation without period, stake or session steps. Persist its fixed comparison scope
  separately in a versioned workspace study record keyed by spot ID. Include baseline
  bounds, checkpoint, definition version and optional reference version. Store practice
  answers locally by study, decision and attempt. No cached rates, grants or external
  handles in either document. Detect stale saves, deleted spots, missing hands and
  changed checkpoints. Include study data in backup, restore and workspace deletion tests.
  Reruns use the recorded scope with an explicit prompt to change it.

## Implementation sequence

Estimates are engineering days for one developer, to revisit after the first spike.
They exclude external approvals, release-wide QA and unrelated alpha work. Finish current
alpha correctness checks first. Do not wait for a HUD or built-in chat.

| Order | Work and owner | Estimate | Exit criterion |
|---|---|---:|---|
| 0 | Product + backend. Fictional two-period fixture, wire schemas, policy matrix, local transport spike | 2–3 | Pair a dummy client, reject a second connection and prove counts on paper |
| 1 | Backend. Shared resolver, opener split, evidence, validated spot step, internal study routes | 4–7 | General total, partitions and exact decision IDs agree. Cover folds, calls, raises, cold calls, shoves and date edges |
| 2 | Desktop + integrations. Broker, CLI, MCP, consent preview, activity and revoke, fictional mode | 5–8 | A script and two MCP hosts reproduce the fixture. Denial and revocation leave no accessible data |
| 3 | Frontend. Stats entry, comparison, hidden-result queue, local references, save and revisit | 5–8 | Complete the [player test](STUDY.md#how-to-decide-whether-to-ship) with and without an assistant in EN and RU |
| 4 | Release. Permissions, privacy copy, compatibility matrix, performance and installer tests | 3–5 | All gates below pass per platform and permitted source. Keep unapproved sources disabled |
| 5 | Study follow-up. Coach recipe preview, assignment import, local answers and fresh-hand follow-up | 4–7 | Two coaches reproduce the same task without exchanging private hands |

First integrated slice through step 4 totals **19–31 engineering days**. Steps 2 and 3
can proceed independently once step 1 fixes the contract. Keep the feature disabled in
production until both work. Removing the helper must leave normal application startup,
local studies and old saved spots usable.

### Release gates

- Run a shared golden fixture through the UI service, script and MCP. Test exact counts,
  interval units, no-opportunity nulls, split reconciliation, case vs opportunity selection
  and equal rates under a changed mix. Include one counterexample where rates change too.
- Deny unapproved rooms, mixed imports, unknown sources, tiny groups, unsupported filters,
  cross-client handles, writes and stale requests. Test cancellation during revoke,
  workspace change, backup restore and app restart. Check stdout, errors and logs for
  disclosure. Verify no network traffic from the helper.
- Test without a developer environment on macOS Intel and Apple Silicon, Windows and
  Linux. Cover paths with spaces, launch before app, old client, upgrade and uninstall.
  Compare first and warm reads on synthetic 20k and 1M hands. Target warm aggregate
  reads under one second at p95 and record hardware. Publish actual results before claims.
- Document a minimal external client, example exercise, operation limits and compatibility
  policy. Run the repository frontend, Electron and backend suites and relevant performance
  tests. Recheck [privacy operations](PRIVACY-OPERATIONS.md) and keyboard/screen-reader flows.

### Extension sequence after parity

1. Add a second report (flop c-bet by formation) through the registry. Reuse the
   transport. Require a new preview and approval for each expansion of scope.
2. Publish a declarative study template schema and validator. Allowlisted metrics, filters,
   chart requirements and presentation hints only. Reject scripts, HTML, URLs, SQL and
   unknown fields. A third party should ship a drill without a fork.
3. Add Field and strategy reference adapters. Require source, version, game, stack, size,
   positions and action matching. Keep solver data and observed frequencies distinct.
4. Consider an explicit one-time preview of selected redacted decisions, independently
   gated by room and consent. Separately evaluate opt-in local study-complete events and
   parser plugins in isolated workers. Keep arbitrary database access, live events and
   third-party executable UI code outside the study grant.

### How a developer adds a study

For the second report, test a recipe like this against the registry. This example
describes a future template and cannot be sent to the v1 tools.

```json
{
  "kind": "mimir-study-template",
  "version": 1,
  "format": "cash_6max",
  "metric": "flop.cbet",
  "filters": {"pot": "three_bet", "role": "preflop_raiser", "position": "IP"},
  "group_by": "formation",
  "exercise": {"count": 3, "hide_outcome": true}
}
```

The author runs a validator on a fictional database and bundles expected counts and
failure cases. The player previews the resolved filters and maps local periods. Reject
unsupported combinations before executing. A template has no authority to expand access.
Adding an existing metric to another template needs no backend changes. A new metric
requires a reviewed registry entry, a shared matcher, an evidence resolver, translated
labels, parity fixtures and an explicit coverage rule.

For exploratory research, allow the player to approve a **set of studies**. Extend
discovery with `list_studies` returning only the granted handles and definitions.
Add `compare_breakdowns` to retrieve a bounded matrix in one call, with a per-cell
reference, eligible count and missing count. Preview the union of all results and
test for hidden values recoverable across overlapping totals before approval. If the
union cannot be validated, keep single-study access. A later `prepare_exercise`
may return a declarative draft. Only the desktop user can inspect it and choose Save.
