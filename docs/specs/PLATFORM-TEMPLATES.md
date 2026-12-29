# Local study templates

With no pending connection, open **Settings → Connections → Install a study
template** and choose [continue.json](../examples/platform/continue.json).
Mimir validates the metric and saves one template in the device profile. Use
**Preview exercise** for a template with a drill. The player chooses the scope
and saves the assignment inside Practice. **Remove template** clears it.
A replacement must be valid JSON of at most 16 KiB. A failed validation
preserves the current template.

Templates are local. They do not authorize a client or change the [MCP
catalog](STUDY-API.md).

## What the measurements mean

Each metric uses percent. The difference between periods is in percentage points.
The 95% Wilson interval describes each frequency separately. No opportunities yield
a null rate and interval. They also make a comparison delta unavailable. A zero count
on a non-empty denominator is a measured zero.

| Metric | Breakdown | Numerator and denominator |
| --- | --- | --- |
| `bb_vs_steal.fold`, `bb_vs_steal.call`, `bb_vs_steal.reraise` | `opener` | The specified action over all direct BB replies to BTN or SB opens. Intervening calls and raises end the opportunity. A covering shove still belongs to the denominator. |
| `flop.cbet` | `formation` | Flop bets over chances to bet first as the preflop raiser in single-raised pots (General C01). IP means acting last among flop survivors. OOP is the remaining sample. A prior bet or an all-in without betting rights excludes the decision. |
| `field.bb_vs_steal.fold` | `all` | Folds over direct BB replies by other players in the selected hero's hands. |

A button open and a small blind fold followed by a big blind call give P26 one call
and one opportunity for all three actions. A small blind cold call instead excludes
the spot. A button open, big blind call, flop check and button bet give the button
one C01 case and one opportunity. A preflop 3-bet excludes that flop.

A custom metric combines two distinct P26 moves, keeping the exact denominator.
Its fixture supplies nonnegative fold, call and reraise counts plus expected hits and
opportunities. Include at least one hit and one miss. The server checks both counts
and assigns the name in fold, call, reraise order, e.g. `bb_vs_steal.call_or_reraise`.
Only the template's recognised values can influence public definitions. Templates
accept no code, HTML, links, user text, SQL, dates, account selectors or identifiers.
A new counting rule needs a reviewed matcher, a registry entry and parity tests.

An optional exercise in an opener template sets `count` from 1 to 30, `opener` to
`BTN` or `SB` and `hide_outcome` to true. The exercise covers all matching replies,
including folds. It never filters practice down to the numerator.
