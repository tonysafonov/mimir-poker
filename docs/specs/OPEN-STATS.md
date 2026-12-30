# Mimir Open Stats

Open **Stats → Open Stats**. Search for a stat, choose a column and check the
formula under the same filters as the matrix. You can read examples in an empty
workspace. A selection of players, a single account and a chain of decisions can produce
very different samples. Start by checking the active player, cash or tournament
format, position, dates, stakes and the list of filters the matrix ignores.

## Check a number

Try the unfiltered 2,000-hand sample in the app. Use the same player and cash
format for both rows. Under **Flop C-Bet**, select **Compare counting rules**.

| Rule | Bets | Other decisions | Opportunities | Outside the rule | Rate |
|---|---:|---:|---:|---:|---:|
| [C01, single-raised pots](https://mimirpoker.com/stats/cbet-flop) | 30 | 31 | 61 | 1,939 | 49.18% |
| [RC01, Reports](https://mimirpoker.com/stats/reports-cbet-flop) | 45 | 46 | 91 | 1,909 | 49.45% |

With the default precision both cells display 49%. C01 requires the only
preflop raise. RC01 uses a raise as the player's last preflop action and
includes reraised pots. Look for a 3-bet pot in **Excluded**. Check its hand ID
in the second row and replay the decision. A 3-bet alone does not guarantee
a betting opportunity on the flop.

- **Numerator** lists actions that count. **Denominator** includes the other
  decisions in which this action was available. Their difference is
  **Denominator only**. A zero rate requires at least one opportunity.
- **Excluded** starts from eligible player-hand rows under the current matrix
  filters. The reason is the first applicable explanation available in the
  stored facts. Several conditions can fail. The fallback indicates that
  the available facts cannot isolate the reason. Absence from the filtered
  base is different from exclusion by a stat rule.
- Click a formula input to see its contributors. AF counts a bet and a raise
  in one hand separately. A 4-bet range multiplies two rates with different
  denominators. A hand can contribute to both. Never sum the input samples
  to count distinct hands.
- A hand search narrows only the list. A replay may show information revealed
  later in the hand. The decision itself uses the action sequence on the
  measured street.

## Coverage

Both localizations use [one catalog](../../frontend/src/lib/open-stats/catalog.ts).
There are 257 entries per language, including different columns of the same
measurement and related definitions in different reports.

| Section | Entries | Verification |
|---|---:|---|
| Stats | 102 | Actual matrix inputs and player-hand rows for every cell |
| Reports | 54 | Seven additional quick filters and eight matrix equivalents support the same breakdown on the current Stats sample |
| Next Actions and Faced Next | 51 | One rule per action key, interpreted on the requested street and at the selected decision |
| Field | 30 | Pool, response, price, showdown, sample and tournament definitions |
| Money and other results | 8 | Ledger, fees, all-in EV and uncertainty calculations |
| Stat detail | 12 | Conditional samples, alternatives, sizing, board and strength rules |

For the remaining 140 reference entries, inspect the original report to check
actual totals. These may depend on a cohort, a split, an account setting,
a payout or a decision in a report chain. The secondary **vs. user** number
has its own selection and is documented separately. The breakdown in Open Stats
always checks the main number. A link from a report carries the current global
filters. Its local report path does not become a matrix filter automatically.

The website uses static pages and fictional examples. Search runs in the
browser. The app's link opens a public stat slug without local identifiers.
Copying an MCP prompt only copies text. A connected assistant may send
query results to its provider. Check the [MCP data boundary](STUDY-API.md).
The public SQL schema does not expose every internal matcher flag. A query
with a different denominator is a separate comparison.

## Implementation and verification

The internal read-only route is
`GET /api/general/cell/{cell_id}/audit`. It uses the same player, workspace,
format, date, game, stake and chain inputs as General. The allowed extra
[report keys](../../backend/app/api/general_audit.py) use the stored matcher
rows. The other eight Reports links use their General IDs.

| List parameter | Meaning |
|---|---|
| `group` | `all`, `cases`, `opps`, `misses`, `included` or `excluded` |
| `reason` | One exclusion reason returned in the summary |
| `component` | A key in the formula inputs, restricted to nonzero contributions |
| `hand_id` | Exact hand ID within the selection |
| `offset`, `limit` | Zero-based offset and 1–100 rows per page, default 25 |

The response includes the headline, counts, inputs, reason totals and selected
rows. An alias or multi-player selection can include more than one seat per
hand. Only visible rows are replayed to identify their decision. The route
uses current stored columns. This feature adds no migration, no new stored
flags and no change to stat version 41.

When a rule changes, check [the counting specification](H2N-COMPATIBLE-STATS.md),
[Field](FIELD.md) and [continuations](ACTION-CONTINUATIONS.md). Update definitions
and examples together. To refresh the checked-in registry, from the repository root run

```sh
(cd backend && .venv/bin/python -m tests.test_open_stats_catalog)
make test-file file=tests/test_open_stats_catalog.py ARGS="-n0"
make test-file file=tests/test_general_audit.py ARGS="-n0"
make test-frontend
(cd frontend && npm run build:landing)
```

Review the generated diff. Each of the 89 action cells and seven additional
quick filters has a hit, a missed opportunity and an excluded hand. The
[registry check](../../backend/tests/test_open_stats_catalog.py) parses those
288 synthetic decision sequences and evaluates the same matcher used for
import. Arithmetic examples for derived statistics are labelled separately.
The [coverage test](../../frontend/tests/open-stats-catalog.test.ts) checks
the General, Reports, Next and Faced inventories, locale parity, audit IDs
and source links.
