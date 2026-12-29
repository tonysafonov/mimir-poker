# Desktop study comparison

The [internal routes](../../backend/app/api/study.py) run behind the normal desktop
session check. Scripts and MCP clients must use a separate, consented projection.
The desktop response contains private fields. Never send it directly to a client.

## Reproduce the example

With a new, empty workspace and hero detection enabled, send
`POST /api/study/v1/sample?workspace_id=1` using the actual workspace ID.
The app generates [700 fictional histories](../../backend/app/study_sample.py)
and imports them in one transaction. No filename, text or source is accepted as
an input. The result gives `imported` and a `scope`. Reopening
`GET /api/study/v1/options?workspace_id=1` lists eligible hero accounts, stakes
and available dates. Its `sample_scope` is null unless the demo is available.

For `POST /api/study/v1/compare`, use the returned scope, including the actual
player ID. The following example assumes player 3.

```json
{
  "scope": {
    "workspace_id": 1, "player_id": 3, "site_id": 2, "stakes": "$0.50/$1",
    "A": {"date_from": "2025-01-01", "date_to": "2025-01-31"},
    "B": {"date_from": "2025-02-01", "date_to": "2025-02-28"}
  },
  "metric": "bb_vs_steal.fold"
}
```

Each date is inclusive in the app's calendar. Internally the upper bound is
the next day at the configured day-start hour, excluded. The windows must be
complete, disjoint and ordered. Only six-max cash tables for one enabled hero
account, site and stake qualify. Unknown filters fail validation. The response
includes the scope, metric, data revision, stat version, warnings and three rows
(BTN, SB, all). Each period shows hits, opportunities, percentage, Wilson 95%
interval and share of the period's opportunities. A zero denominator gives null
for the rate, interval and corresponding change. Deltas use unrounded rates.

The sample contains 400 BB replies. Folds against BTN are 30/50 and 90/150,
against SB 60/150 and 20/50. The aggregate rises from 90/200 to 110/200.
`predicted_hits` applies A's rates to B's group sizes. `mix_explains_gap`
requires a nonzero gap, both groups in both periods, identical within-group
rates and an exact match between predicted and observed hits. A frequency
change alone says nothing about the quality of a decision.

## Read local evidence

Send the same comparison fields to `POST /api/study/v1/decisions` and add
`revision` from the report, `key` (BTN, SB or all), `period` (A or B) and
`sample` (opps or hits). Optional offset starts at 0. Limit defaults to 100 and
cannot exceed 500. The result gives the revision, total count and decisions in
descending hand time, then ascending hand ID. The index is zero-based among
preflop decisions, excluding posts. Review can include unknown cards. Practice
should check for cards and legal actions separately. Keep the recorded action
hidden until the player answers. A 409 response requires a fresh comparison or
a check of the underlying evidence. Never silently substitute a looser query.

Fold, call and reraise share the denominator of General's P26F/C/R rows.
Use `bb_vs_steal.call` or `bb_vs_steal.reraise` for the other numerators.
An intervening call or reraise ends the spot. A covering shove still gives the
BB a response even if a reraise is impossible. The [resolver](../../backend/app/study.py)
checks the stored action bits against the original sequence, replaying the hand
when the sequence is unavailable. Counts are unchanged from stat version 41.
They have not been checked against Hand2Note's output.

## Provenance and recovery

The additive nullable column `hands.import_source` records the ingestion path
when a hand is written. Existing rows stay unknown and need no rebuild. Uploads
(TXT and ZIP), watched folders, Hand2Note and marked imports use `upload`,
`auto`, `h2n` and `marked`. Reimporting a duplicate preserves the original path.
Rebuilds leave the column intact. Only the built-in generator sets `study_sample`.
A database restore replaces both `study_sample` and `upload` with `restored`
and changes the data identity. Restored histories remain available for local
study. A backup cannot establish ownership or grant access to an external client.
A player may separately approve full read access to the restored workspace.

The local service indexes direct decisions once per data revision and scope.
It retains at most one index of up to 50,000 direct decisions. Larger
comparisons keep only the counters and stream evidence on demand.

For integrations check `study_sources(db, scope)` before computing any report,
including non-BB and rejected hands within the selected windows. Only a set
containing exactly `study_sample` may qualify for demo access. The function
checks the hero, site, stake, IDs and stored text against the generator.
A source label on its own grants no permission. Check the live revision and the
user's grant before and after the computation. See [the integration design](STUDY-API.md).
