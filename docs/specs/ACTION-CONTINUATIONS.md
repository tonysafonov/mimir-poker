# Following an action

Suppose UTG opens to 3 bb, MP calls, CO raises to 12, BTN raises to 26,
the blinds fold, UTG folds and MP calls. From UTG's seat there are three
questions with different answers.

| Question | Answer | Where to find it |
| --- | --- | --- |
| Who first continued against the open? | MP called. | Villain Call in the stat popup |
| Did anyone squeeze before UTG acted again? | CO squeezed to 12. | Villain Squeeze in Faced Next |
| What did UTG do after MP called? | UTG folded to the 4-bet. | The following decision in the popup |

Using the next player to put money in for the last question would skip
UTG's fold and reach MP's second call. Using the last raise for the middle
question would lose the squeeze.

## Stat popup

A turn requires a choice. The player can call or fold against a wager, bet
or check when checked to, or raise or check with the big blind option.
A printed check with no available wager and nothing to call adds no decision.
Forced bets and a board dealt after everyone is all-in add none either.

The popup counts a fold opportunity when the player owes chips. After
the small blind completes, a big blind check or raise contributes to the
Check and Raise rows only. If the big blind raises, the small blind can
now fold, call or reraise if the stacks allow it. Postflop, checking behind
or betting into an unbet pot likewise adds no fold opportunity. An actual
fold recorded with a free check available still counts as a fold case
and one opportunity in that hand.

The popup selects one answer to the measured action.

- A fold ends play for that player.
- A bet or raise asks whether anyone continues at this price. Use the first
  non-fold on the same street. If everyone folds, use the first fold to
  represent the group. With no recorded reply, leave the answer empty.
- A check asks whether someone bets before the street ends. Use the first
  such bet. Otherwise keep the next decision, which can open the next street
  when the measured check closed the round.
- A call can leave action open. Keep the first non-fold on that street,
  including the big blind checking behind a small blind complete. Whether
  the flop is bet or checked through cannot change that preflop answer.
- If a call closes the betting, follow play to the next live decision. A
  lead bet is the answer. After an opening check, follow the check rule
  above. When measuring an opponent's call and the player opens with a
  check, retain the player's check as their first decision. With only folds
  left after the call, keep the first one.

For example, the big blind calls a button open, checks the flop, then folds
to the button's bet. The popup records a missed lead for the big blind,
the button's bet and the big blind's fold. Measuring the opening raise
instead gives the call followed by the button's flop bet.

After the answer, the summary and Next Actions use the player's first
subsequent choice, including checks and folds in multiway pots. An answer
recorded as an unavailable action, such as a raise against a lone player
already all-in, gives no following decision. Boards and Bet Sizes measure
directly from the selected action. See [the popup statistics](H2N-COMPATIBLE-STATS.md#63-the-heros-next-decision-fold-call-raise-bet-check)
for the alternatives counted at that decision.

## Reports

Faced Next follows other players until the selected player acts again.
Villain Raise asks whether the first opponent to continue raised. Villain
Squeeze asks whether any opponent took a squeeze opportunity in that
preflop interval. These rows have separate denominators.

Use the Stats Squeeze rule (P24) from each opponent's seat. At their first
preflop decision they must face exactly one raise followed by at least one
call and have a legal reraise. Count one opportunity per hand at the first
eligible turn. If an eligible opponent raises, place the case at that raise.
An opponent who can only call all-in or fold cannot establish an opportunity.

- Four callers still leave the big blind a squeeze if a raise is available.
  The fourth call settles the 4+ caller count only.
- UTG limps, MP isolates, CO calls and BTN reraises. BTN squeezed. The
  initial limp alone would have been insufficient since it preceded the raise.
  If BTN folds and UTG reraises instead, UTG made a limp-reraise.
- A later cold 4-bet leaves the earlier squeeze intact. A bet on the flop
  cannot create or remove a preflop opportunity.

The [action report](REPORT-COLUMNS.md#action-reports) groups immediate
responses before decisions on later streets. A single preflop raise leaves
room for a squeeze, so both the raiser and caller pages at that level show it.
After a 3-bet the comparable question is whether another player cold 4-bet.
The remaining columns follow replies to a raise and play after a single
call, then the separate continuation and barrel rates. The Reports
Fold / Call / Raise vs. Raise rows isolate a direct response to one raise.
The example above has several intervening actions and belongs to none of
those three rows.

Version 41 rebuilds the stored popup decisions and Faced Next results.
The 102 Stats definitions and saved action IDs stay unchanged. The examples
are synthetic. The new rules have not been checked against Hand2Note's output.

Regression examples live in `backend/tests/test_action_continuations.py`,
`test_answer_points.py`, `test_next_faced_actions_behaviour.py` and
`test_popup_crafted.py`.

### One limper before the first decision

Open Spots with no action selected. Under **Split by → Next Actions**,
**How often** compares the decisions in each of the following groups.
The filters above the report apply before counting. These are separate from
the 102 cells on the Stats screen.

| Group | Decision | Rows |
| --- | --- | --- |
| Facing Limp | One player called and the player being studied still owes chips, including a small blind facing a limp. | Fold, Call (including a completion), Raise |
| BB vs Limp | A single player limped, the small blind folded and the big blind can check or raise. | Check, Raise |
| BB vs SB Complete | The small blind alone completed and the big blind can check or raise. Includes heads-up tables. | Check, Raise |

The group is determined before the player's first action. Folded seats
between a limp and the decision do not matter. A second voluntary entry,
an intervening raise or a forced check with no raise available does not
belong to these groups. The paid group follows the existing one-call
definition, including decisions facing a live straddle. A recorded fold
when checking was free remains in the hand history, outside the two
check-or-raise groups.

Each action's numerator is the number of hands taking that action. Its
denominator is the number of decisions in that group, including a short
call when the player could only call or fold. This describes the mix of
choices, so all rows use the same denominator even when a particular
alternative was unavailable. A group with no decisions is absent. Within
a nonempty group the percentages total 100%. The split table distributes
remaining hundredths to the largest fractional remainders, preserving the
original numbers for sorting, comparisons and drill-down.

For example, four folds, a call and a raise while facing a limp make six
paid decisions. Two free big blind checks after a small blind completion
make a separate sample of two. The paid group displays 66.67%, 16.67%
and 16.66% in row order. The completion group shows 100% checks and 0%
raises.

The three old preflop filters `fold_vs_call`, `call_vs_call` and
`raise_vs_call` still open their original selections. In particular, the
old raise filter spans both paid and free decisions. New rows store the
specific choice and situation. They read existing version 41 facts
(`h2n_first` and `h2n_start`), so no new database rebuild is required.
These group definitions have not been checked against Hand2Note's output.
