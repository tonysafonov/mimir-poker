# Report columns

## Overview and opponents

The first group answers a different question on each page. The cash overview
pairs Hands with the actual and EV-adjusted win rates in bb/100. This makes
stakes and positions comparable before the reader looks at the money won.
The opponent page pairs Hands with Won From User. This isolates results
against the user from the opponent's overall win rate and all-in EV
difference, which cover all opponents in the selected hands.

The second group keeps VPIP, PFR and 3Bet together on both pages. These
describe entry into the pot, raising and re-raising. The overview then pairs
Won with Won EV. The opponent page uses that space for postflop behaviour
instead, from aggression and wins after seeing the flop to showdown frequency
and wins at showdown.

The grid puts rates and dispersion before hourly results and costs. Hands
per hour and EV won per hour disappear for a selection of several players
with separate playing times. Cash costs show rake per 100 hands beside total
rake, followed by rakeback and any page bonus. A split leaves out the bonus
because the account record has no allocation to individual rows.

## Sessions and tables

Keep volume separate from pace. The first group reports hands and elapsed
duration, with the tournament count for tournament sessions. The second
pairs hands per active hour with average simultaneous tables. A long break
can extend the duration without reducing the active rate. The Tables split
omits the average because each row covers one table.

The third group pairs the adjusted win rate with total big blinds won on
cash sessions and table pages, or with ChipEV per tournament on tournament
sessions. The grid begins with table-unit results, then shows the preflop
and postflop measures used in the overview. Cash rows also show rake.

## Tournaments

On a page covering whole tournaments, start with the number of tournaments,
average buy-in and hand count. This distinguishes a long run in one event
from the same number of hands across many entries. The second group keeps
the preflop choices together. The third shows adjusted chips per tournament,
adjusted bb/100 and non-showdown bb/100. These measure play at the table.
Prizes and fees belong in the separate tournament results view.

Each row in the tournament list starts with Hands and buy-in and goes
straight to those three performance measures. The remaining columns cover
3Bet, postflop play and dispersion. A position or action filter can select
only part of a tournament. In that case the page uses the applicable hand
report and displays table amounts in chips.

## Action reports

A player comparing an open raise from two positions needs to see the sample
before judging the result. Mimir Poker keeps the sample and pot in the same
places when the player opens another action. The third group depends on whose
action is selected.

| Question | Columns | Reason |
| --- | --- | --- |
| How often did it happen? | Hands, Opportunities to Hit, Stat Value | A frequency of 50% could mean 2 of 4 or 200 of 400. Keep both counts beside it. |
| How large was the pot and how did the hand end? | Average Pot Size, Won Hand, Win Rate EV | A high share of pots won can still produce a loss. Compare the win frequency with the adjusted rate in bb/100. |
| Which decision can I compare? | For the player's action, Action Profit per hand and the alternatives below. For an opponent's action, the player's first response choices. | Compare decisions at the same point in the hand. Total profit depends on how often the action occurs and stays in the grid. |

A fold uses Won in big blinds and Win Rate alongside the pot size. These
capture money already committed before the fold. Mixed actions have no single
Stat Value or alternative. A preflop 4-bet adds 4Bet Range to the sample
because it estimates how wide the player's 4-betting range is.

| Player action | Other observed decisions | What the grid follows |
| --- | --- | --- |
| Bet or raise | Check after selecting a bet, call after selecting a raise | Opponents' replies, the player's response to a raise, then play after a call and later barrels |
| Check | Bet | Opponents' bets and checks on this street and the next, then the player's choices |
| Call | Raise | A possible preflop squeeze, then the next street's lead and replies |
| Fold | Call and raise | The hand ends for this player |
| Mixed | None | Decisions in an unbet pot, against a bet and against a raise, as applicable |

Alternative profits use hands where the player actually took those actions
among the opportunities. For example, the call profit beside a raise is the
average for hands the player called. The two samples can differ in hand
strength, so the difference does not predict what calling with the raised
hands would have earned.

A cold 4-bet appears beside the re-raise rate after a preflop 3-bet.
[Villain Squeeze](ACTION-CONTINUATIONS.md) appears after making or calling
the first preflop raise. When an opponent
checks, the current street's check and bet choices appear first and the next
street's choices stay in the grid. A river call leaves no later street to show.

After the action sequence, the grid gives available profit breakdowns and
totals, Hits per 1000, postflop outcomes, dispersion and the adjusted and
actual totals. Mixed splits keep shared columns in a fixed order and place
street-specific actions last. The selection and ordering live in
`backend/app/reports/stat_sets.py`. They leave the stat IDs, calculations and
saved filters unchanged.

## Hand strength and all-in reports

Mimir Poker uses the same order for results on both pages. Each split row uses
the columns of the page it opens. The order comes from `_hand_situation_page`
in `backend/app/reports/stat_sets.py`. The values come from `stat_values` in
`backend/app/reports/split.py`.

| Group | Hand strength | All-in |
| --- | --- | --- |
| Sample | Hands, Opportunities to Hit, Stat Value | Hands, Won Hand |
| Big blinds | Won, bb and Won EV, bb | Won, bb and Won EV, bb |
| Cash or chips | Won, Won EV, EV difference | Won, Won EV, EV difference, ChipEV per tournament in tournament sessions |
| Detail | Dispersion, WWSF, WTSD, W%SD, Hits per 1000 | Dispersion, WTSD, W%SD, Hits per 1000 |

### Reading the sample

For hand strength, the question is how often a category occurs among hands
whose strength can be evaluated on that street. If 30 hands match and 120
qualify before applying the category, Stat Value is 25%. A hand with multiple
runouts can contribute to several categories.

For an all-in page, the street filter already selects the hands of interest.
Won Hand shows the share won across that sample. The showdown statistics in
the grid use smaller samples that require a flop decision, so they can miss
preflop all-ins.

Hits per 1000 uses the containing report's hand count. It helps compare split
rows, but can be 1000 for a whole filtered page. That is why it sits in the grid.

### Reading the results

At mixed stakes, compare actual and EV-adjusted results in big blinds first.
The next group gives the same comparison in money or tournament chips. EV
difference is Won minus Won EV. ChipEV per tournament puts the all-in result
in the context of the tournaments played. Dispersion shows the spread of
individual results in big blinds.

These presets use existing stat IDs and stored hand facts. Changing the
columns leaves saved filters and the definition of an all-in unchanged.
