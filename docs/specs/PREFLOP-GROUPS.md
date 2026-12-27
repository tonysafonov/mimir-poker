# Preflop groups in Mimir Poker

Results and Spots use the same breakdown of the 13 × 13 Hold’em range.
The question is how a player did with similar starting hands. Each known
holding contributes to exactly one row. The order describes hand shapes
and carries no recommendation about which hands to play.

## Rules and order

Use the first matching rule. Read the higher rank first, with ace high.
For unpaired hands, show the suited row followed by the offsuit row.
A gap counts the ranks strictly between the two cards.

| Match | Caption or captions | Classes per row | Boundary |
| --- | --- | ---: | --- |
| Pair of tens or higher | `TT-AA` | 5 | TT goes here |
| Lower pair | `22-99` | 8 | 99 goes here |
| Both ranks at least ten | Suited broadways, Offsuit broadways | 10 | AK, JT and QT all qualify |
| Ace with a lower kicker | `A2s-A9s`, `A2o-A9o` | 8 | A9 goes here, AT is broadway |
| No gap | `32s-T9s`, `32o-T9o` | 8 | 32 and T9 are connectors |
| One gap | `42s-J9s`, `42o-J9o` | 8 | J9 skips T |
| Remaining hands | Other suited, Other offsuit | 44 | Q9 skips both J and T |

Ten is the same cutoff for pairs and broadway cards. Separating aces
before counting gaps keeps the lower kickers together, including A2.
Separating adjacent ranks and one-gappers makes it possible to compare
connected hands by suit without counting a hand like JTs twice.
The 13 pairs and 78 unpaired rank combinations in each suit category
cover all 169 classes. Each pair represents six deals, each suited class
four and each offsuit class twelve, for 1,326 possible two-card deals.

## Counts and filters

`POST /api/reports/split` with `type: "preflop_category"` counts the same
case hands as `/api/reports/preflop-range`. Missing hole cards contribute
to no row. Rows with no cases are omitted. With multiple rows the summary
hand count equals the range grid total. The page’s `total_hands` can be
larger because it can include unknown cards or opportunities where the
player chose another action. The hand group view counts small samples
before hiding them. Its display threshold does not change the split.

The row key and caption identify the group. Its `cells` filter contains
the group’s classes intersected with every existing range in the chain.
For example, a saved selection of AA, TT, 99 and 88 yields two pair rows
if both have hands. Clicking the first selects AA and TT only, even when
the interface replaces the previous range chip. A stored selection is
always read from its explicit class list. Its label has no effect on
membership.

The classifier runs when a report is requested. It changes no imported
facts, range cells or definitions of the 102 Stats measures. No database
rebuild or saved filter migration is required.

The partition, SQL and decoded hand paths, range totals and click-through
counts are covered in `backend/tests/test_reports_split_calendar.py`.
The display names and translated range chips are covered in
`frontend/tests/hand-groups.test.ts`.
