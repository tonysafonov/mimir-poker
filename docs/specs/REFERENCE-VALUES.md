# Mimir Poker Reference Ranges

In cash **Stats**, turn on **Reference values** to compare your numbers with
estimates for six-handed cash games. The preset covers 95 cells, including
five repeated measurements. A new profile starts with highlighting off.
Existing personal selections, including sparse ones, take priority.
Tournaments and mock grids have no comparison.

## Editing ranges

1. Open **Edit reference values** beside the switch. Search by stat or seat.
   Each repeated measurement has one editable row. The same bounds apply
   across workspaces, players and stakes in this profile.
2. Adjust either bound or leave both blank to skip a stat. Percentages
   accept 0–100 with up to one decimal place. AF is a nonnegative ratio
   and can exceed 100. Use a dot or comma. Both bounds are inclusive.
3. **Restore defaults** fills in the entire preset, including rows hidden
   by search. **Clear ranges** empties all rows. Neither changes the saved
   settings until you choose **Save**. **Cancel** discards the draft.
4. Saving a nonempty set enables highlighting. Saving an empty set disables
   it and keeps the fields empty until you add ranges or restore defaults.
   The editor stays available even when no hands match the filter.

An unchanged default shows a reference point and its basis. A different
pair of bounds is personal and has no attributed point. The player’s own
95% interval and sample are unaffected. Hold Alt (Option on Mac) to see
the distance to a crossed bound. A gap suggests a spot to review. It says
nothing about the profitability of the decision.

## Storage and verification

The [editor](../../frontend/src/components/statistics/ReferenceEditor.tsx)
uses the [comparison model](../../frontend/src/lib/statistics/reference-values.ts).
Hands and win rate have no ranges. BB Open Raise, BB Fold to 3-Bet, EP
Call Open Raise and EP 3-Bet lack preset bounds but accept personal ones.
The EP 3-Bet IP repeat uses the EP 3-Bet range. A zero sample has no verdict.

The [preference](../../frontend/src/hooks/useReferenceValues.ts) lives in
localStorage under `ohm.stats.personalRanges.v1`. It holds an on/off
switch plus a preset flag or personal bounds by original cell ID. The old
display switch is read only when this newer preference is absent. The
editor sends nothing to the server. In the website demo, edits only last
while the Stats screen is open. The separate Compare file format is unchanged.

From `frontend/`, run `npx tsx --test tests/reference-values.test.ts` to
check the table against the documented numbers and verify editing and storage.

## Public examples and limitations

The links point to the relevant parts of GreenLine video presentations on
YouTube. These are citations to examples shown on screen. The underlying
hands, exact filters and opportunity counts are unavailable for independent
recalculation. The examples cover several stakes and different populations.
They do not establish a common population average or a recommended strategy.

| Label in the notes | Presentation and location | Scope |
| --- | --- | --- |
| HUD | [HUD analysis, overall statistics at 1:36](https://youtu.be/Yrt4S7CWdRw?t=96) | NL100–200 regulars. Sample size and room unknown. |
| Position summary | [Preflop overview at 2:21](https://youtu.be/XcObi8jq6D4?t=141) and [higher stakes at 0:20](https://youtu.be/DAOqP64J3m8?t=20) | PokerStars six-handed, NL10–25, NL50–100 and NL200–500. A regulars-only filter is unconfirmed. |
| Matchups | [Preflop by opener at 8:51](https://youtu.be/XcObi8jq6D4?t=531) | PokerStars NL50–100. Individual positions facing a particular opener. |
| Low stakes | [Limps at 4:28](https://youtu.be/K61W6OOSkOw?t=268), [reraises at 8:16](https://youtu.be/K61W6OOSkOw?t=496) and [squeezes at 27:48](https://youtu.be/K61W6OOSkOw?t=1668) | PokerStars NL10–25. |
| IP example | [Flop c-bet in position at 1:04:12](https://youtu.be/jthSzShsAJc?t=3852) | NL60–200, heads-up in single-raised pots. Used only for context. |

The timestamps refer to previously recorded observations. Current video availability has not been verified.
No source publication dates or licenses for reuse of the videos, screens
or underlying research have been verified. No permission to redistribute
those materials is asserted here. Only numerical examples, Mimir Poker's
assumptions and links appear below.

## How to read the table

The [built-in table](../../frontend/src/lib/statistics/reference-points.ts)
uses percentages except for aggression factor (`postflop.af`), a ratio.
The basis describes the point in the middle of the scale.

- **reported** means the point matches a figure recorded from the cited
  example. Definitions and eligible hands may differ from Mimir Poker's.
- **derived** means the arithmetic is reproducible from the indicated inputs.
  All weights are assumptions. Some inputs are estimates themselves.
- **estimate** means the figure is approximate. Missing inputs, different
  populations or uncertain readings prevent a direct comparison.

Mimir Poker chose **every lower and upper bound** as a rough guide. These bounds
are independent of the player's sample. For example, 21 and 27 are both
inside the VPIP range. For frequencies the comparison highlights a value
as clearly outside only if the player's entire 95% Wilson interval lies
beyond an edge. That interval measures uncertainty in the player's observed
frequency. It does not validate the reference.

The Wilson calculation uses the unrounded frequency and its denominator.
This includes the following calculated frequencies.

- AFq counts hands with a bet or raise among hands with an action on the street.
- WTSD counts showdowns and WWSF counts wins among hands with a flop action.
  W$SD counts wins among the showdowns in that sample.
- The combined bet against a missed c-bet uses both the flop IP and turn
  OOP opportunities, as described below.

For example, WTSD of 30/100 is above 29%, but its interval overlaps the
range. It contributes to the uncertain count. Aggression factor and
4-Bet Range have no Wilson interval and require at least 100 observations
for a clear gap. The latter uses the smaller opportunity count of its two
inputs. A missing sample cannot establish a clear gap.

Five cells repeat another stat. Each pair shares a point, both bounds and
the basis. The summary and the next-gap control use the original cell once
when both have a value. In particular, Fold to 3Bet on the BTN in Steal
repeats the full preflop stat, including isolation raises. Both use 58–66.

For weighted 3-bets, multiply each matchup rate by the corresponding
opener's reference rate and divide the sum by the sum of the weights used.
In opener order the weights are EP 18, MP 21, CO 28, BTN 44, SB 45.
Take the first three for BTN, the first four for BB out of position and
all five for BB overall. These weights approximate how often each seat
opens. Actual opportunities also depend on earlier action.

IP and OOP mean in and out of position. SRP means single-raised pot.
Where a formula combines rounded percentages, it describes the reference
point only. For instance, Mimir Poker calculates a player's overall bet against
a missed c-bet from total bets divided by total opportunities across both
spots. The reference gives the two spots equal weight.

### Summary and preflop

| Key | Point | Low | High | Basis | Source or calculation |
| --- | ---: | ---: | ---: | --- | --- |
| `summary.vpip.Total` | 24 | 21 | 27 | reported | HUD overview, VPIP. |
| `summary.pfr.Total` | 20 | 17 | 23 | reported | HUD overview, PFR. |
| `preflop.open_raise.Total` | 28 | 25 | 31 | reported | Position summary, NL50–100 total. |
| `preflop.open_raise.EP` | 18 | 16 | 21 | estimate | Position summaries span 17–19. The chosen point lies between stakes. |
| `preflop.open_raise.MP` | 21 | 19 | 24 | reported | Position summary, NL50–100 MP. |
| `preflop.open_raise.CO` | 28 | 25 | 31 | reported | Position summary, NL50–100 CO. |
| `preflop.open_raise.BTN` | 44 | 40 | 48 | reported | Position summary, NL50–100 BTN. |
| `preflop.open_raise.SB` | 45 | 38 | 50 | reported | Position summary, NL200–500 SB. The NL50–100 example shows 46. |
| `preflop.fold_to_3bet.Total` | 59 | 55 | 62 | estimate | HUD total and position summaries at different stakes. The mix has no documented weights. |
| `preflop.fold_to_3bet.EP` | 56 | 52 | 59 | estimate | Position summaries span 54–57 for EP. |
| `preflop.fold_to_3bet.MP` | 57 | 54 | 60 | estimate | Position summaries span 56–58 for MP. |
| `preflop.fold_to_3bet.CO` | 58 | 55 | 61 | estimate | Position summaries span 56–59 for CO. |
| `preflop.fold_to_3bet.BTN` | 62 | 58 | 66 | estimate | Position summaries span 60–65 for BTN. |
| `preflop.fold_to_3bet.SB` | 58 | 53 | 62 | reported | Position summary, NL50–100 SB. |
| `preflop.call_open_raise.Total` | 11 | 9 | 14 | reported | HUD overview, overall call against an open. |
| `preflop.call_open_raise.MP` | 2 | 1 | 4 | estimate | Matchups show 1.8 against EP. The reference rounds this to a whole point. |
| `preflop.call_open_raise.CO` | 2.5 | 1.5 | 4 | estimate | Matchups against EP and MP span 2.1–2.5. Their relative counts are unknown. |
| `preflop.call_open_raise.BTN` | 5 | 3 | 7 | estimate | Matchups against EP through CO span 3.6–5.1. Their relative counts are unknown. |
| `preflop.call_open_raise.SB` | 2.5 | 1 | 4 | estimate | Matchups against EP through BTN span 1.5–3.0. Their relative counts are unknown. |
| `preflop.call_open_raise.BB` | 28 | 24 | 33 | estimate | Matchups span 23–34. The assumed opening weights give about 28. Actual matchup counts are unknown. |
| `preflop.three_bet.Total` | 9.6 | 8 | 11 | reported | HUD overview, overall 3-bet. |
| `preflop.three_bet.MP` | 7.3 | 6 | 9 | reported | Matchups, MP against EP. |
| `preflop.three_bet.CO` | 8.5 | 7 | 10 | estimate | Matchups against EP and MP span 7.8–9.0. No single CO rate is available. |
| `preflop.three_bet.BTN` | 10.5 | 9 | 12.5 | derived | Opening-rate weighted mean of 7.9, 9.3 and 13 gives 10.47, rounded to tenths. |
| `preflop.three_bet.SB` | 11 | 9 | 13 | estimate | Matchups show a range for EP through CO and 15 against BTN. The assumed opening weights give about 11. Actual matchup counts are unknown. |
| `preflop.three_bet.BB` | 11 | 9 | 13 | derived | Opening-rate weighted mean of 4.4, 5.1, 7.5, 12 and 17 gives 10.83, rounded to units. |
| `preflop.three_bet_ip.Total` | 10 | 8 | 12 | estimate | IP positions include BB against SB. Position weights are unavailable. |
| `preflop.three_bet_ip.MP` | 7.3 | 6 | 9 | reported | Matchups, MP against EP as in the MP 3-bet row. |
| `preflop.three_bet_ip.CO` | 8.5 | 7 | 10 | estimate | Uses the CO 3-bet estimate. |
| `preflop.three_bet_ip.BTN` | 10.5 | 9 | 12.5 | derived | Uses the BTN 3-bet calculation above. |
| `preflop.three_bet_ip.BB` | 17 | 14 | 20 | reported | Matchups, BB against SB. |
| `preflop.three_bet_oop.Total` | 9.5 | 8 | 11 | estimate | No observed overall rate or position weights for OOP. |
| `preflop.three_bet_oop.SB` | 11 | 9 | 13 | estimate | Uses the SB 3-bet estimate. |
| `preflop.three_bet_oop.BB` | 8.3 | 7 | 10 | derived | Opening-rate weighted mean of 4.4, 5.1, 7.5 and 12 gives 8.33, rounded to tenths. |
| `preflop.four_bet.Total` | 14.5 | 12 | 17 | estimate | HUD and position summary rates span 13.9–14.9. No recorded mixing rule. |
| `preflop.four_bet_range.Total` | 4.1 | 3.2 | 5.2 | derived | Open Raise Total × 4-Bet Total / 100 gives 4.06, rounded to tenths. The second input is estimated. |
| `preflop.four_bet_fold.Total` | 48 | 42 | 54 | reported | Position summary, NL50–100 fold to 5-bet after making a 4-bet. |
| `preflop.fold_to_4bet.Total` | 54 | 49 | 60 | estimate | HUD and low-stakes examples show 54 and 55. No recorded mixing rule. |
| `preflop.call_4bet.Total` | 27 | 22 | 32 | estimate | HUD and low-stakes examples show 27 and 26. No recorded mixing rule. |
| `preflop.five_bet.Total` | 20 | 16 | 25 | estimate | HUD and low-stakes examples show 21 and 19. No aggregate sample counts. |
| `preflop.limp.Total` | 0.8 | 0 | 2.5 | estimate | Approximation from the HUD. The low-stakes example at 4:28 covers SB versus BB only. Our Limp excludes SB, so this example is context only. |
| `preflop.limp_fold.Total` | 52 | 40 | 65 | estimate | Ambiguous HUD reading and a different low-stakes sample. Mimir Poker excludes SB completions. |
| `preflop.squeeze.Total` | 7.2 | 5.5 | 9 | estimate | HUD splits by number of callers. Low-stakes squeeze data cannot supply the missing weights. |

### Steals and blind defence

| Key | Point | Low | High | Basis | Source or calculation |
| --- | ---: | ---: | ---: | --- | --- |
| `steal.steal.Total` | 44 | 40 | 49 | estimate | Equal weights on BTN and SB give 44.5. The choice of 44 is approximate. |
| `steal.steal.BTN` | 44 | 40 | 48 | reported | Position summary, NL50–100 BTN open. |
| `steal.steal.SB` | 45 | 40 | 50 | reported | Position summary, NL200–500 SB open. |
| `steal.fold_to_3bet.Total` | 60 | 56 | 65 | estimate | The total covers opens against blinds. The BTN cell also includes isolation raises, so averaging both seats is approximate. |
| `steal.fold_to_3bet.BTN` | 62 | 58 | 66 | estimate | Same definition and estimate as `preflop.fold_to_3bet.BTN`. |
| `steal.fold_to_3bet.SB` | 58 | 53 | 63 | reported | Position summary, NL50–100 SB fold against a 3-bet. |
| `steal.four_bet.Total` | 13.5 | 11 | 16 | derived | Equal weights on 11.5 and 15.5. Both inputs are estimates. |
| `steal.four_bet.BTN` | 11.5 | 9 | 14 | estimate | Position summaries show 10.5–11.8 for BTN. No recorded mixing rule. |
| `steal.four_bet.SB` | 15.5 | 13 | 19 | estimate | Position summaries show 14.2–18.4 for SB. No recorded mixing rule. |
| `steal.four_bet_fold.Total` | 50 | 44 | 56 | derived | Equal weights on 47 and 53. |
| `steal.four_bet_fold.BTN` | 47 | 41 | 53 | reported | Position summary, NL50–100 BTN fold against a 5-bet. |
| `steal.four_bet_fold.SB` | 53 | 47 | 59 | reported | Position summary, NL50–100 SB fold against a 5-bet. |
| `steal.vs_steal_fold.SB` | 84 | 79 | 88 | reported | Matchups, SB fold against BTN. |
| `steal.vs_steal_fold.BB` | 54 | 49 | 60 | derived | Equal weights on BB fold against BTN and SB, 59 and 49. |
| `steal.vs_steal_call.SB` | 1.5 | 0 | 4 | reported | Matchups, SB call against BTN. |
| `steal.vs_steal_call.BB` | 31 | 27 | 36 | estimate | Equal weights on BB calls against BTN and SB give (29 + 34) / 2 = 31.5. |
| `steal.vs_steal_3bet.SB` | 15 | 12 | 18 | reported | Matchups, SB 3-bet against BTN. |
| `steal.vs_steal_3bet.BB` | 14 | 11 | 17 | estimate | Equal weights on BB 3-bets against BTN and SB give (12 + 17) / 2 = 14.5. |

### Postflop and showdown

| Key | Point | Low | High | Basis | Source or calculation |
| --- | ---: | ---: | ---: | --- | --- |
| `postflop.cbet.Flop` | 57 | 51 | 63 | derived | HUD, 0.55 × 66 IP + 0.30 × 48 OOP + 0.15 × 40 multiway = 56.7, rounded to units. |
| `postflop.cbet.Turn` | 51 | 45 | 57 | estimate | HUD, both heads-up positions show 51. The multiway share is unknown. |
| `postflop.cbet.River` | 50 | 44 | 57 | estimate | HUD, heads-up positions show 49 and 52. The multiway share is unknown. |
| `postflop.fold_to_cbet.Flop` | 42 | 37 | 47 | estimate | HUD, (39 + 44) / 2 = 41.5 for heads-up SRPs. The player stat includes reraised pots. |
| `postflop.fold_to_cbet.Turn` | 46 | 40 | 52 | estimate | HUD, (43 + 49) / 2 = 46 for heads-up SRPs. The player stat includes reraised pots. |
| `postflop.fold_to_cbet.River` | 53 | 46 | 60 | estimate | HUD, (49 + 57) / 2 = 53 for heads-up SRPs. The player stat includes reraised pots. |
| `postflop.af.Flop` | 2.2 | 1.8 | 2.7 | reported | HUD, flop aggression factor. |
| `postflop.af.Turn` | 2.4 | 2 | 2.9 | reported | HUD, turn aggression factor. |
| `postflop.af.River` | 2.9 | 2.4 | 3.5 | reported | HUD, river aggression factor. |
| `postflop.afq.Flop` | 34 | 30 | 38 | reported | HUD, flop aggression frequency. |
| `postflop.afq.Turn` | 33 | 29 | 37 | reported | HUD, turn aggression frequency. |
| `postflop.afq.River` | 32 | 28 | 36 | reported | HUD, river aggression frequency. |
| `postflop.donk.Flop` | 2.1 | 0.5 | 4 | reported | HUD, flop donk bet. |
| `postflop.donk.Turn` | 3.7 | 1.5 | 6 | reported | HUD, turn donk bet. |
| `postflop.donk.River` | 7.6 | 4 | 11 | reported | HUD, river donk bet. |
| `postflop.vs_cbet_raised.Fold` | 42 | 37 | 47 | derived | HUD heads-up SRP folds, (39 + 44) / 2 = 41.5, rounded to units. |
| `postflop.vs_cbet_raised.Call` | 47 | 42 | 52 | estimate | HUD heads-up SRP calls average 46. The IP example shows 49. No recorded mix gives 47. |
| `postflop.vs_cbet_raised.Raise` | 11 | 8 | 14 | estimate | HUD heads-up SRP raises average 12.5. The IP example shows 8.4. No recorded mix gives 11. |
| `postflop.vs_cbet_3bet.Fold` | 37.5 | 33 | 42 | derived | HUD heads-up 3-bet pot folds, (37 + 38) / 2 = 37.5. |
| `postflop.vs_cbet_3bet.Call` | 52 | 46 | 57 | derived | Residual 100 − 37.5 fold − 10.5 raise. The raise input is estimated. |
| `postflop.vs_cbet_3bet.Raise` | 10.5 | 7 | 14 | estimate | HUD, one of the two positional raise readings is uncertain. |
| `postflop.missed_cbet.Flop` | 43 | 36 | 50 | derived | 100 − 57 for the combined flop c-bet above. |
| `postflop.missed_cbet_ip.Flop` | 34 | 28 | 40 | derived | HUD, 100 − 66 for the IP heads-up c-bet. |
| `postflop.missed_cbet_ip_fold.Turn` | 50 | 44 | 56 | reported | HUD, fold on the turn after checking back the flop. |
| `postflop.missed_cbet_oop.Flop` | 52 | 45 | 59 | derived | HUD, 100 − 48 for the OOP heads-up c-bet. |
| `postflop.missed_cbet_oop_fold.Flop` | 46 | 40 | 52 | reported | HUD, check and fold on the flop as the raiser. |
| `postflop.vs_missed_cbet.Flop` | 43 | 37 | 49 | derived | Equal weights on flop IP and turn OOP bets, (43 + 42) / 2 = 42.5, rounded to units. |
| `postflop.vs_missed_cbet_bet_ip.Flop` | 43 | 37 | 50 | reported | HUD, flop bet IP after the raiser checks. |
| `postflop.vs_missed_cbet_check_fold_ip.Turn` | 43 | 35 | 50 | estimate | No direct figure for this caller checking back and folding on the turn. |
| `postflop.vs_missed_cbet_bet_oop.Turn` | 42 | 36 | 49 | reported | HUD, turn bet OOP after the flop checks through. |
| `postflop.vs_missed_cbet_check_fold_oop.Turn` | 46 | 38 | 55 | estimate | No direct figure for this caller checking and folding on the turn. |
| `postflop.wtsd.Total` | 26 | 24 | 29 | reported | HUD, went to showdown. |
| `postflop.wsd.Total` | 51 | 48 | 55 | reported | HUD, won at showdown. |
| `postflop.wwsf.Total` | 44 | 42 | 47 | reported | HUD, won when saw flop. |
