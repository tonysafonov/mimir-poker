# Stats / General

The grid answers six questions about the hands in the active filter. Each number
opens the same detail wherever it appears in the reading order.

| Question | What to read |
| --- | --- |
| How much play is behind this result? | Hands and Win Rate (bb/100) open the summary line. VPIP and PFR show participation and raising side by side. |
| How do decisions change by seat? | Read across Total and EP through BB. Read down from the first raise to calling, 3-betting and folding to a 3-bet. |
| Who contests the blinds? | Steal attempts and the opener’s follow-up sit beside the blinds’ replies. |
| Which streets see action? | Follow bets and aggression from flop to river. The adjacent Fold, Call and Raise columns compare replies to a flop c-bet across pot types. |
| What happens after a missed c-bet? | Compare the player who skipped the bet with the opponent who could bet. The rows line up by position. Follow-up actions have their own street colours. |
| How do hands end? | Read wins after seeing the flop, trips to showdown and wins at showdown on the closing line. |

The right side of Preflop holds totals without a seat split. Follow Limp to
Limp-Fold, or look across for Squeeze after a raise and a call. Below, the
first raiser’s 4-Bet and subsequent fold sit above the estimated 4-Bet Range.
The adjacent column shows what the 3-bettor does facing a 4-bet. Fold, call
and 5-bet have different opportunity counts. For instance, a covering shove
leaves no chance to 5-bet. The three numbers can sum to more or less than 100%.

## Changing the layout

In `frontend/src/lib/h2n-layout.ts`, the registry defines 102 cell IDs in API
order. `GENERAL_LAYOUT` places each ID once in reading order. A repeated
measurement keeps its own ID and `sameAs` link. Move the layout entry to
change the display. Leave registry order, units, formulas, samples and
[stat definitions](H2N-COMPATIBLE-STATS.md#4-general-screen-cells) intact.

Each table sizes its columns independently. The nearest label before a number
supplies its row tooltip. Search and deviation navigation visit cells in table
order, then row order. Arrow keys use the rendered cell centres. Selection,
comparison and [reference values](REFERENCE-VALUES.md) follow the cell ID.

## How a number gets its text

These examples describe the existing Mimir Poker display. They have not been
checked against Hand2Note's output. The formatter in
`frontend/src/lib/format/h2n.ts` keeps these decisions separate.

- **Value and sample.** For an action use 100 × cases / opportunities.
  Expressions supply a value. An explicit sample wins, including a null
  sample. When omitted, the sample defaults to opportunities. Zero
  opportunities give `--` for an action. A count of zero displays `0`.
  Against-Hero figures stay in the tooltip and detail.
- **Exceptional values.** Missing values and NaN display `--`. With a
  nonzero or unknown sample, infinite ratios display `∞` or `-∞`.
- **Percentages.** Correct only floating-point noise within machine precision
  of a hundredth. This keeps 23 out of 40 at 57.5 before rounding. At whole
  precision it reads `58`. Ties go to even, so 12.5 reads `12` and 99.5
  reads `100`. Above 100 in magnitude, ratios lose the fractional part
  before optional shortening. With shortening off, 1250.7 reads `1250`.
- **Precision.** By default, absolute values below 10 get one decimal.
  Leading zero applies only when rounding to a whole number gives a single
  digit. With it enabled, 5.4 reads `05` and 0.5 stays `0.5`. At 9.5 the
  whole result has two digits, so the decimal setting applies. With a
  threshold of 10 the text is `9.5`, with a threshold of zero it is `10`.
- **Other units.** Win rate uses up to two decimals below 1 in magnitude,
  one below 10 and whole amounts above. Counts truncate before shortening.
  Sample marks and dimming use the original sample, independent of rounding.
