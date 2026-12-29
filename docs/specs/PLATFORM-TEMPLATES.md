# Study templates and the v1 metric registry

Open **Settings → Connections → Install a study template** and choose
[continue.json](../examples/platform/continue.json). The app validates the definition
and saves one template in the device profile. Check **Include** and select
**Preview shared data**. On the built-in sample the combined response rate goes
from 110/200 to 90/200. Use **Preview exercise** to review three decisions facing
a button open. The player chooses the scope and saves the assignment inside Practice.
Installing a file never grants access to a client.

Choose **Remove template** to clear the profile copy. To replace it, install another
file, such as [flop.json](../examples/platform/flop.json). The limit is 16 KiB. A
failed validation preserves the old file. Close an active connection before changing
templates or approving a different set of cells.

## What the measurements mean

Each metric uses percent. The difference between periods is in percentage points.
The 95% Wilson interval describes each frequency separately. No opportunities yield
a null rate and interval. They also make a comparison delta unavailable. A zero count
on a non-empty denominator is a measured zero.

| Metric | Breakdown | Numerator and denominator |
| --- | --- | --- |
| `bb_vs_steal.fold`, `bb_vs_steal.call`, `bb_vs_steal.reraise` | `opener` | The specified action over all direct BB replies to BTN or SB opens. Intervening calls and raises end the opportunity. A covering shove still belongs to the denominator. |
| `flop.cbet` | `formation` | Flop bets over chances to bet first as the preflop raiser in single-raised pots (General C01). IP means acting last among flop survivors. OOP is the remaining sample. A prior bet or an all-in without betting rights excludes the decision. |
| `field.bb_vs_steal.fold` | `all` | Folds over direct BB replies by other players in the selected fictional hero's hands. No private Field data is available. |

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

## Scope and disclosure

These limits apply to selected reports. [Full database access](STUDY-API.md#full-database-access)
is an independent permission for the entire workspace, including private records, restored
histories, small samples and all supported rooms. A template cannot grant it.

The limited personal report path accepts an automatically detected PokerStars account,
six-max cash hands uploaded directly and two completed non-overlapping periods at
one stake. Every included header and dealt line must match the account and stored
cards. The player confirms ownership, permission to share and that the poker client
is closed. These checks cannot certify ownership or approval by a poker operator.
Check the [hand history instructions](https://www.pokerstars.com/help/articles/save-hand-histories/)
and [current tool rules](https://www.pokerstars.com/poker/room/prohibited/) before
connecting. Other rooms, watched folders, tracker imports, mixed or unknown sources
and live play are unavailable. Restored backups cannot supply a personal or
fictional report. Field and per-session hand counts are demo only.

Session completion follows the player's cash hands in the same workspace through
the first full break, even across the configured day boundary, table sizes and
stakes. Only hands inside the chosen scope contribute to the counts. For example,
with a 10-minute break and three minutes per hand, a 23:59 start and a 00:05 start
are part of the same session. A 00:12 start with no intervening hand begins a new
one. This check can use only hands already imported into the local database.

Each approved measure exposes its entire fixed partition, including totals. If a
nonempty leaf has fewer than 20 opportunities, the entire preview fails. This keeps a
client from deriving a hidden group by subtracting visible groups from a total. The
threshold is a disclosure limit and says nothing about statistical reliability.
Batches combine only the same previewed periods and fixed groups. Each period
reports eligible opportunities and zero missing outcomes for the supported complete
decisions. No metric depends on an opponent's shown cards. Local BB decision links
open the original practice scope. Supplementary references identify aggregate rows.

The saved spot checkbox is off by default. It adds a yes/no indicator only for
matching six-seat cash BB spots with the precise P26F, P26C or P26R action row
and an optional single BTN or SB raiser. A generic raiser filter alone could
include cold calls and is insufficient. No names, notes, hands, IDs or counts of
other spots are exposed. The indicator is null when disabled or inapplicable.

The tool manifest lives in [tools.json](../../backend/app/platform/tools.json).
After changing the typed definitions, regenerate it from `backend/` with
`.venv/bin/python -m app.platform.contracts`. Exercise the examples through
`tests/test_platform.py` before changing the contract.
