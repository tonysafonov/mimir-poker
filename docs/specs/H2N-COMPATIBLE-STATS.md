# Mimir Poker statistics (General screen, stat popup, money)

**Mimir Poker, stat version 41** rebuilds stored hands once from their original text.
[Following an action](ACTION-CONTINUATIONS.md), [hand strength](HAND-STRENGTH.md), [bet sizing](BET-SIZING.md) and the
[hand strength and all-in report columns](REPORT-COLUMNS.md) are Mimir Poker's own
definitions. Hand2Note 4.1 served as a reference for earlier versions. The comparisons
below apply to specific builds and samples. The changes to samples, flop replies and
hand strength in version 38 and the changes in versions 39 through 41 have not been checked
against Hand2Note's output.

This document describes what every number counts and how it is displayed, so the code in
`backend/app/h2n/`,
`backend/app/general_cells.py`, `backend/app/hand_value.py`, `backend/app/money.py`,
`backend/app/api/general.py`, `backend/app/api/general_popup.py` and the frontend
`components/general/*` (the grid and the stat popup of the Stats tab,
`views/modern/stats/StatsScreen.tsx`), `lib/h2n-*.ts` can be checked against it.

[Section 9](#9-comparing-results) describes regression checks and records one historical
comparison. Other versions, rooms, filters and samples require separate checks.
The [General grid](STATS-GRID.md) presents the results. Optional
[cash reference ranges](REFERENCE-VALUES.md) affect highlighting only.

Notation used throughout:

- **H** = the player the stat is computed for (the hero on his own stats), **V** = any other
  player, **V#1** = one particular villain who must be the same person everywhere the tag
  appears (across streets).
- Action letters: **R** raise, **B** bet, **C** call, **X** check, **F** fold. Flags are in
  brackets, e.g. `H:R[first raise]`.
- `A → B` = action B is the next relevant action after A: only folds and checks may sit in
  between (section 2.7).
- `pre ...; flop ...` = one part per street; every listed street must match.
- **Case** = the hand where the measured action happened. **Opportunity** (opp) = the hand
  that belongs in the denominator. Each row counts a hand at most once per player as a case
  and once as an opp. A reply distribution counts every reply in all three denominators (§§4.4–4.5).
- Row keys such as `P01` or `C04` are Mimir Poker's own names for the rows (`backend/app/h2n/rows.py`).

---

## 1. Scope

- The General screen: the top line (hands, bb/100, VPIP, PFR), the PRE-FLOP table, the Steal /
  vs. Steal table and the POSTFLOP table, 102 values in total.
- The stat popup opened by clicking a cell: stat value, hand-strength bar, Won Hand / WTSD /
  W%SD, the hero's next decision, the Range / Boards / Bet Sizes / Hands tabs and the hand list.
- Money covers winnings, rake, all-in EV and bb/100.
- Which stats the Reports Stats tab and the Reports / Sessions split reports show, and what the
  Reports-only stats count (section 10).
- Hand times: which clock each room's header is read on and which clock each screen reads
  (section 11).

Other screens can use separate definitions.

---

## 2. Building blocks

### 2.1 Which hands count

- Every hand in which the selected player has a seat, inside the selected date range and
  filters. Walks and hands the player folded without investing count.
- Players who are sitting out are not part of the hand: marked as sitting out by the site, or
  posted nothing and had no action, or had no chips left after posting but still show actions.
  Mimir Poker drops such seats when it reads the hand (no row, no hand count, no position): a seat
  with no post and no action, and a seat the site marks as sitting out that posted nothing
  and made no preflop action but a fold. It keeps the other two kinds (a marked seat that
  posted, a seat all-in from its posts that still acts), because removing a player whose
  money is in the pot breaks the hand's winnings.
- **Rejected hands** (`hand_players.h2n_valid = FALSE`) are left out of the hand count,
  bb/100 and every General cell. The imported text remains available. The following
  validation rules for GGPoker cash hands draw on observations of Hand2Note 4.1.261
  (`app.money.h2n_blinds_rejection`, `app.h2n.sequence._gg_cash_reading`, the pot check in
  `app.h2n.hand_rejection`).
  1. **Invalid blinds.** The small and big blind form a pair that must stay valid at
     every step: both above zero, the big blind not below the small blind (equal is fine).
     The pair starts as the header's and the regular blind posts then override it as in
     section 2.2 (largest post first; a BB post other than the header BB sets the BB; an SB
     post other than the header SB first raises the BB to twice the post when it is below
     that, then sets the SB). The first step that leaves an invalid pair refuses the hand:
     "($0.15/$0.1)", "($005/$0.1)" (read as 5), "($0.05/$0.0)", or "($0.15/$0.2)" with posts
     $0.05 / $0.10 (the BB post drops the BB below the header SB).
  2. **How amounts are read.** "raises $X to $Y" is a raise to Y, except when X equals Y:
     then X chips are put in on top of what the player already has in (a blind poster's
     "raises $0.8 to $0.8" is a raise to $0.85). The chips an action puts in are capped by
     the stack. Preflop,
     a call or raise that puts in more than zero but less than the main blind is lifted to the
     main blind minus what the player already has in (capped by the stack) when that is more.
     A raise when every other player left is all-in puts in the amount to call. Hand2Note's
     winnings follow these amounts, so Mimir Poker's winnings use them too.
  3. A call or raise that puts in nothing is refused.
  4. A raise that ends exactly at the amount to call is a call (it counts as a call in every
     stat); one that ends below it is refused. Such a "split raise" (written as a raise, worth
     only a call) also refuses the hand in these cases (`app.h2n.sequence.build_sequence`):
     a. the split raise is the street's first raise line and a later action on the street
        could raise;
     b. the player making it could have raised, and a player whose last non-fold action came
        before it, with no other effective raise in between, next checks or bets (answers the
        written raise with a check or a bet).
     A split raise that ends the street, with the earlier actors folding to the next bet, or
     one nobody can raise after (all-in), is kept. In practice almost every split raise is
     refused: the four of the February 2026 set inside the licence cap are in no report of
     Hand2Note 4.1.261 (side-by-side comparison of 2026-11-01).
  5. A raise when only a call is possible (no chips behind the call, or the player already
     has the full bet in and nobody raised in full since) is refused. A raise below the
     minimum raise that is not all-in is refused when an effective raise was possible, and
     read as the minimum raise otherwise. The minimum raise is the last full bet plus the
     last full raise (each at least the main blind); preflop the posted blinds count as bets,
     postflop it is counted from the highest bet.
  6. A call of anything but the amount to call (the rest of the stack when that is less) is
     refused.
  7. A bet below the main blind that is not all-in is refused.
  8. A pot that pays out more than was put into it (negative pot rake, section 7.5).
  9. An action line Hand2Note does not accept (e.g. "Bet & Muck").
  GGPoker tournament hands are not checked against Hand2Note yet (chosen: not in the
  comparison): they keep the text's amounts and only the earlier checks apply (a raise that
  does not go above the current bet, a call that is not the amount to call, rules 8 and 9).
  Hand2Note 4.1.226 also refused a raise that ends exactly at the amount to call (rule 4),
  a lifted one included. The other refusal checks agreed in the sample tested. Not every refused hand
  is missing from Hand2Note's database: a hand refused by rules 1, 3 or 9 is not imported at
  all; one refused by the other rules is imported and can be opened, but it is in no report
  number. Hand2Note's licence also skips cash hands whose main blind is above the licence's
  limit when importing; that is not a property of the hand and Mimir Poker does not copy it (compare
  with a capped licence only below the cap).
  In an earlier comparison on 102,567 GG hands, Hand2Note 4.1.261 and OHM refused
  the same 58 by these rules. A further 12 exceeded the licence cap. Section 9.2
  describes a separate comparison on 75,865 hands.

  **Repairing refused GG hands (off by default).** The parser can detect an
  inconsistent amount. See [room restrictions](../../README.md#using-mimir-poker-with-ggpoker)
  before using any hand histories. Mimir Poker handles inconsistencies in two ways.
  - an import that brings a copy of a stored refused hand that is not refused replaces the stored
    copy (`app.api.import_hands._clean_copy`; always on, it only picks the undamaged text);
  - the setting Databases › Damaged hands › "Repair damaged GG hands" (config section `hand_repair`,
    `app/hand_repair.py`) reads a refused GG cash hand repaired when the damage can be undone:
    a "Bet & Muck folds" line is read as a fold, and one damaged amount is read back from
    another record of it in the hand (header blinds and blind posts, a raise's size and total,
    a call and the amount to call, a bet and its call, a "collected" line and the summary). A
    repair counts only if exactly one such edit leaves the hand not refused, its money adding up
    three ways (chips put in = Total pot, collected + fees = Total pot, summary = collected) and
    its blind posts equal to the header's; a hand whose blind post sets a big blind other than
    the table's is tried the same way. `hands.raw_text` keeps the download and
    `hands.text_repair` says what was read differently. With it on, these hands count where
    Hand2Note leaves them out; every parity number in this document is with it off.
  Data › Damaged hands (`GET /api/damaged-hands`) lists the affected dates,
  refusals with reasons and repaired hands. Changing `hand_repair` triggers a rebuild.

### 2.2 The big blind behind "in bb" values

Every amount in big blinds (the chips a call adds, bet sizes, stacks, winnings in bb) uses the
hand's **main blind**:

1. start from the blinds in the header;
2. look at the regular blind posters only (the first "posts small blind" and the first "posts
   big blind" line; later blind lines, missed blinds, antes and straddles are never regular),
   largest post first, skipping a poster who is all-in by posting;
3. a regular big-blind post that differs from the header big blind replaces it; a regular
   small-blind post that differs from the header small blind raises the big blind to twice
   that post when the big blind is below it.

Action amounts are never looked at, so a deep all-in cannot move the big blind. Straddles are
ignored. Every room with standard blinds works this way (checked on GGPoker). The winnings,
rake and EV in bb divide by it, and the hand's stored big blind (`hands.bb_amount`) is it.
Hand2Note also replaces the small blind with a differing regular small-blind post; Mimir Poker keeps
the header's small blind (stored small blind, dead small blinds).

**The table's stakes.** Since stat version 32 the label, filter and Results row
use the table's big blind from the room parser (`hands.limit_bb`). If a damaged
blind post changes the main blind, values in bb still use that main blind and
the hand stays in the table's stakes row. See `tests/test_table_limit.py`.
This rule has not been checked against Hand2Note's output.

### 2.3 Positions and column groups

Seats are labelled from the button backwards: BTN, CO, MP (exactly one seat, the hijack), EP,
and further seats as UTG+1 ... UTG+4. The blinds are SB and BB. The regular blinds are the
**first** small-blind and big-blind posts, so a player posting a big blind out of turn keeps the
ordinary position of his seat. Heads-up, the button (who posts the small blind) is the
heads-up SB and the other player the heads-up BB. With no small-blind poster, positions count
back from the big blind (the seat right before the big blind is BTN).

| Column | Positions in it |
|---|---|
| EP | EP and UTG+1 ... UTG+4 |
| MP | MP |
| CO | CO |
| BTN | BTN only (never the heads-up button) |
| SB | SB and the heads-up button |
| BB | BB and the heads-up BB |

At 6-max the columns are UTG, HJ, CO, BTN, SB, BB. The Steal table's hero filter is BTN + SB
(heads-up button included); CO is **not** a steal position. Positional variants of a cell share
one row; the hero's column is applied as a filter (`hand_players.h2n_pos`).

### 2.4 Action sequence and effective action types

Our model: for each street, our matcher lists every voluntary action in order (blind, ante
and straddle posts are not actions). The hero's list stops after his fold. Seats with no action,
no post and no known cards are treated as sitting out.

Every action has its written type and an **effective type**. Only raises can change:

- a written raise is an effective **raise** when an effective raise was possible: the actor's
  effective stack (the smaller of his stack and the largest stack of the other players still
  in, minus what he already has in on this street) is larger than the amount to call. An
  incomplete all-in raise that adds chips beyond the call counts as a raise;
- otherwise it is an effective **call** when there was something to call (e.g. shoving over a
  bet when every opponent is already covered by the call);
- otherwise an effective **check** (e.g. the BB "raising" when every limper is already all-in
  for the big blind).

Our matcher also keeps what was possible at each decision: raise, bet, check, call, limp,
opening, first raise, and the possible amount ranges.

Effective amounts, in big blinds: for a **call**, the chips the call adds now (not the "to"
amount); for a **bet**, the bet capped at the largest other stack; for a
**raise**, the raise-to amount capped at the largest other stack plus that player's bet.

A player all-in from his posts has no preflop decisions, and a player who is all-in before a
street has no decisions on it.

### 2.5 Action flags

| Flag | Meaning |
|---|---|
| first raise | the first effective raise of the street; limps before it are fine (so an isolation raise is a first raise) |
| opening | preflop: the action is itself voluntary (call, bet or raise) and nobody limped or raised before it. Postflop: no non-fold action earlier on the street (a check counts as an action, so a bet after a check is not opening) and the action is not a fold |
| first of player | the actor had no earlier non-fold action on this street (posting a blind does not count) |
| last of player | the actor has no later action on this street |
| limp | a preflop call before any raise, while a raise was possible, by a player with nothing posted. An SB completion (and the heads-up button's completion) is **not** a limp |
| 3-bet type | a preflop raise facing exactly one earlier raise (squeezes and limp-reraises included) |
| IP / OOP to players left | section 2.6 |
| IP / OOP to VPIP players | section 2.6, reduced to players who put money in voluntarily |
| amount ≥ X bb, amount in [X, Y] bb | the effective amount (section 2.4), inclusive, with a 1e-6 bb tolerance |
| villain position | the acting villain sits in the listed positions |

### 2.6 Relative position (in position / out of position)

Relative position is **three-valued**: in position, out of position, or undefined. Out of
position is never just "not in position".

- **To players left**: compare the actor with every other seat that is still active at that
  moment: not folded, not all-in (or effectively all-in) and not sitting out. He is in position
  if he acts after all of them in postflop order, out of position if he acts before all of them,
  and undefined if he sits between them or if nobody else is active.
- **To VPIP players**: the same, but only against active players who have put money in
  voluntarily at any point of the hand so far.
- **Preflop only**: both are undefined when calling would commit the actor's whole effective
  stack.

Example: hero opens CO, BTN calls all-in, BB calls; on the flop BB checks and hero checks. BTN is
all-in and left out of the comparison, so hero's check is in position (to BB).

### 2.7 Row matching (cases)

The action-line rules in §§2.7–2.9 apply to rows such as `V:R[first raise] → H:R`.
Limp-Fold, Squeeze and the C, M and N rows have their own decision rules in §§4.3–4.6.

1. The matcher tries each possible start, up to and including the player's fold.
2. Between steps it can skip other players' folds and checks. A player step requires
   the player's next action. A call, bet or raise breaks an ordinary line. Saved lines
   can explicitly allow intervening calls or more actions.
3. The first matching `V#1` binds that opponent across streets. When a later street starts
   with the bound opponent, an earlier check by someone else blocks the match. This
   restriction on saved lines does not apply to Bet Flop IP (§4.6).

Alternative rows on one street are combined with OR. Every listed street must match.
A call between the open and the 3-bet therefore excludes the opener's Fold to 3Bet,
and an overcall does not count as Call Open Raise.

### 2.8 Opportunities

Earlier streets must match as cases. For a standalone action stat, the last decision
must allow the measured action. Reply distributions instead use the full sample of
replies (§§4.4–4.5). The matcher keeps the actor, position and earlier steps, then checks
the actual choice against the alternatives below.

| Measured action | Choices in the sample, including the measured action |
|---|---|
| raise | raise, call or fold with an effective raise available, plus a preflop check if the line has no earlier bet or raise |
| bet | bet or check with a bet available |
| call or fold | call, raise or fold facing a call |
| check | check or bet postflop, check or raise preflop, with a check available |

For flags such as opening, first raise and limp, the alternative must allow that kind of
action. A measured call's amount filter applies to the price faced, capped by the player's
stack. A free fold supplies no bet or check opportunity. A raise requires the betting to
be open to this player. Short increases accumulate from that player's previous decision.
With several rows a hand needs only one matching opportunity (§4.1).

Consequences: 4-Bet and 5-Bet are not opportunities when the 3-bet or 4-bet left no effective
raise; Fold-to and Call stats have no such requirement, so Fold to 4-Bet + Call 4-Bet + 5-Bet
need not add up to 100.

### 2.9 The measured action ("hit")

The stat popup measures the **earliest** action that completes a case across all matching
rows. Example: VPIP (raise OR call) on "hero cold-calls, then raises over a 3-bet" measures the
call, so the popup's next decision is the raise. For a hand that is only an opportunity, the
decision is the earliest action that fits any alternative row. Case rows are tried first.

### 2.10 Expression cells and their samples

Expression cells combine counts over the filtered hands. The API evaluates the formulas
in §4 in double precision and returns the counts used. Each formula defines its sample.
Expression cells do not open a popup.

The `E_<street>_<kind>` rows count each legal action type once per hand on that street.
Bet (`B`), Raise (`R`) and Call (`C`) can overlap. Bet or Raise (`BR`) counts the union
once. Any Action (`ANY`) includes checks and folds facing a bet. A fold with a free
check is excluded. A player already all-in can see a flop without contributing to
any of these rows (§4.7).

### 2.11 Row list

A single-raised pot (SRP) has exactly one effective preflop raise, including an isolation
raise. A 3-bet pot has exactly two. A cold call adds no raise.

| Key | Row | Used by |
|---|---|---|
| V01 | pre `H:R` OR `H:C` | VPIP |
| V02 | pre `H:R` | PFR |
| V03 | pre `H:R` OR `H:C` OR `H:X` | Preflop action flag, retained separately from W$SD |
| P01 | `H:R[first raise]` | Open Raise |
| P02 | `H:R[opening]` | Steal |
| P03 | `H:R[first raise] → V:R → H:F` | Fold to 3Bet (preflop table, Steal BTN) |
| P04 | `H:R[opening] → V:R → H:F` | Steal Fold to 3Bet SB |
| P05 | `H:R[opening] → V:R[villain SB/BB] → H:F` | Steal Fold to 3Bet Total |
| P06 | `V:R[first raise] → H:C[first of player]` | Call Open Raise |
| P07 | `H:R[3-bet type]` | 3-Bet Total |
| P08 | `V:R[first raise] → H:R` | 3-Bet by position |
| P09 / P10 | `V:R[first raise] → H:R[IP / OOP to VPIP players]` | 3-Bet In / Out of Position Total |
| P11 | `V:R[first raise, villain SB] → H:R` | 3-Bet In Position BB |
| P12 | `V:R[first raise, villain BTN/CO/MP/EP] → H:R` | 3-Bet Out of Position BB |
| P13 | `H:R[first raise] → V:R → H:R` | 4-Bet |
| P14 | `H:R[opening] → V:R → H:R` | Steal 4-Bet BTN / SB |
| P15 | `H:R[opening] → V:R[villain SB/BB] → H:R` | Steal 4-Bet Total |
| P16 | `H:R[first raise] → V:R → H:R → V:R → H:F` | 4-Bet-Fold |
| P17 | `H:R[opening] → V:R → H:R → V:R → H:F` | Steal 4-Bet-Fold BTN / SB |
| P18 | `H:R[opening] → V:R[villain SB/BB] → H:R → V:R → H:F` | Steal 4-Bet-Fold Total |
| P19 | `V:R[first raise] → H:R → V:R → H:F` | Fold to 4-Bet |
| P20 | `H:R[3-bet type] → V:R → H:C` | Call 4-Bet |
| P21 | `V:R[first raise] → H:R → V:R → H:R` | 5-Bet |
| P22 | `H:C[limp]` | Limp |
| P23 | Limp outside the blinds, including overlimps, then fold to the first raise. Intervening calls are allowed. | Limp-Fold |
| P24 | First decision after one raise and one or more calls, with a legal reraise. | Squeeze |
| P25F/C/R | `V:R[opening, villain BTN] → H:F / H:C / H:R` | vs. Steal SB |
| P26F/C/R | `V:R[opening, villain BTN or SB] → H:F / H:C / H:R` | vs. Steal BB |
| C01–C03 | Single-raised pot, preflop raiser bets. Each earlier barrel must have been called without a raise. | C-Bet |
| C04–C06 | Any size call of the final preflop raise. Fold to that aggressor’s barrel after calling each previous one. | Fold to C-Bet |
| C15 / C07 / C08 | Fold, call or raise the flop c-bet after calling the only preflop raise. | vs. C-Bet Flop, SRP |
| C09–C11 | Fold, call or raise the 3-bettor’s flop c-bet after calling the 3-bet. | 3-bet pot |
| C12–C14 | Call the last aggression on the preceding street and lead before that player acts. | Donk Bet |
| M01–M05 | Raiser checks when able to bet, in a single-raised pot. Position and subsequent folds in §4.6. | Missed C-Bet |
| N01–N04 | Single-raised pot. Caller acts after the raiser checks, or checks before the raiser and acts on the turn. | vs Missed C-Bet |
| N05–N06 | Same betting opportunities as N01 and N03, including reraised pots. | Retained rows outside the General total |
| E rows | per street: Bet, Raise, Call, Bet or Raise, Any Action (section 2.10) | Aggression, Aggression Frequency |

---

## 3. Display rules

### 3.1 Percent cells

All action stats, Aggression and 4-Bet Range use these rules for a value `v`:

1. sample 0 → `--`;
2. `v` is NaN (0/0) → `--`; +infinity → `∞`; −infinity → `-∞`;
3. |v| > 100 (only Aggression can get there) → integer part, truncated toward zero, then
   shortened like counts (`1.2k`);
4. A complete sample such as 5/5 shows 100.
5. Inside the configured decimal threshold use one decimal, otherwise a whole number.
   For exact ratios calculate the percentage from integer counts before rounding half to even.
   Thus 23/40 shows 58 and 109/200 shows 54. Remove trailing decimal zeros.

### 3.2 bb/100

1. infinite → `∞` / `-∞`; NaN (no hands) → `--`;
2. −1 < v < 1 → two decimals (0.456 → `0.46`);
3. −10 < v < 10 → one decimal (9.83 → `9.8`);
4. otherwise round to an integer (half to even), then shorten: below 100 as is; 1,000-9,999
   becomes `x.yk` only when the integer is a multiple of 100 (1200 → `1.2k`, 1234 → `1234`);
   10,000-99,999 → one-decimal thousands (`12.3k`); larger values as thousands or millions.

### 3.3 Hand counts

Below 1,000 as is; 1,000-9,999 → one-decimal thousands (`1.2k`); 10,000-999,999 → whole
thousands (`44k`; 44,500 → `44k`, 45,500 → `46k`, half to even); then `x.ym` and `Nm`.

### 3.4 Small samples and dimming

- An action stat uses its opportunity count. Expression samples follow §§4.3 and 4.5–4.7.
  The sample for bb/100 is the hand count. The hand count itself has no sample.
- By default the grid shows the sample next to the value for `0 < sample < 15`.
  The grid dims values below 10 observations, including `--` at sample 0. The hand count
  dims below 10 hands. Stat Appearance controls both thresholds and the dimming switch.
- Reports split cells show no sample. The Reports Stats tab shows small samples.
- Blank cells in the layout are empty text cells, not zero-sample stats: render nothing, never
  `--`.

### 3.5 Vs-hero values for opponents

The headline always describes the full selection. For an opponent, the separate vs-hero
sample is restricted to decisions against the hero. The hero must still be active and be
the only remaining opponent or already have voluntarily invested on that street.

### 3.6 Layout

Our grid is data: `frontend/src/lib/h2n-layout.ts` (`GENERAL_LAYOUT`) lists its blocks
(PRE-FLOP with its right-hand list, Steal / vs. Steal, POSTFLOP) under a one-line summary, each
block a list of rows of cells (a label, a stat id or an empty spacer), drawn by
`frontend/src/components/general/GeneralGrid.tsx`. Text colour is fixed per column (one per
position and per street), not set by the value; the win rate takes the colour of its sign.

---

## 4. General-screen cells

### 4.1 Top line

| Cell | What it counts |
|---|---|
| Player name | the selected player |
| hands | hands in the filtered set (section 2.1) |
| bb/100 | sum over hands of (winnings rounded to cents / big blind), divided by the hand count, times 100 (section 7.7) |
| VPIP | case: a preflop call or raise (effective types). Opportunity: any preflop call, raise or fold, plus a preflop check when a raise was possible. Walks have no decision and are not opportunities |
| PFR | case: a preflop raise. Opportunity: any preflop decision **where an effective raise was possible**. A player facing a covering all-in (only call or fold) is a VPIP opportunity but not a PFR opportunity, so PFR's denominator can be smaller |

### 4.2 PRE-FLOP table (Total, EP, MP, CO, BTN, SB, BB)

| Row | What it counts |
|---|---|
| Open Raise | the hero makes the first raise preflop: raise-first-in **or an isolation raise over limpers**. Opportunity: the hero acted before any raise with a raise available. Column = hero position. The BB cell uses `preflop.open_raise.BB` (BB iso-raises), and the Total includes them |
| Fold to 3Bet | the first raiser (isolation raisers included) faces a 3-bet from anyone and folds. Excluded: squeezes (someone called the open before the 3-bet) and spots where someone called the 3-bet before the hero acts. Opportunity: the same spot answered with a call or raise. The BB cell uses `preflop.fold_to_3bet.BB` |
| Call Open Raise | the hero flat-calls the first raise as his first voluntary action. Overcalls (someone called before him) and limp-calls are excluded, so at 6-max EP has no opportunities (`--`) |
| 3-Bet, Total | a raise facing exactly one raise, **squeezes included**. Opportunity: facing exactly one raise with a re-raise possible |
| 3-Bet, by position | `V:R[first raise] → H:R` with the hero in that position: **squeezes excluded**, no position test despite the names, and no first-action requirement, so limp → face a raise → re-raise is a case. The positional cells therefore do not add up to the Total |
| 3-Bet In Position, Total | as the positional 3-bet, with the hero in position to every active VPIP player at the moment of his raise. If that is undefined, the hand is in neither IP nor OOP but still in the 3-Bet Total |
| 3-Bet In Position, EP-BTN | the same numbers as the 3-Bet row (same stats). SB is blank |
| 3-Bet In Position, BB | hero BB re-raising a first raise made from the SB |
| 3-Bet Out of Position, Total | as above with the hero out of position to the VPIP players |
| 3-Bet Out of Position, SB / BB | SB: the same stat as 3-Bet SB. BB: hero BB re-raising a first raise from BTN, CO, MP or EP. EP-BTN are blank |

### 4.3 PRE-FLOP right list

| Row | What it counts |
|---|---|
| 4-Bet | the first raiser (iso included) re-raises a 3-bet. Excluded when anyone calls between the open and the 3-bet, or between the 3-bet and the hero. Opportunity needs an effective raise to be possible |
| 4-Bet Range | `cases(Open Raise) * cases(4-Bet) / opps(Open Raise) / opps(4-Bet) * 100`, in that order (Open Raise % × 4-Bet % / 100). Sample = the smaller of the two opportunity counts. With either sample 0 the result is 0/0 → `--` |
| 4-Bet-Fold | the first raiser 4-bets and folds to a 5-bet |
| Fold to 4-Bet | the hero 3-bet the first raiser directly (no squeeze) and folds to a 4-bet from anyone (cold 4-bets included); excluded when someone calls the 4-bet before the hero acts |
| Call 4-Bet | after any 3-bet (**squeezes included**) the hero calls a 4-bet |
| 5-Bet | the hero 3-bet the first raiser directly and re-raises the 4-bet. Opportunity needs an effective raise to be possible, so a 4-bet all-in that covers the hero is not an opportunity |
| Limp | a non-blind hero calls before any raise (open-limp or over-limp). SB completions and the heads-up button are never limps. Opportunity needs a limp to be possible |
| Limp-Fold | Folds among replies by a limper to the first raise. A reraise before the reply ends the spot. Other players may call or complete the small blind. The player completing the blind has no Limp-Fold opportunity. |
| Squeeze | Reraises among first decisions facing exactly one raise followed by one or more calls, with a legal reraise available. A limp-reraise is excluded. |

### 4.4 Steal and vs. Steal

| Row | Total (hero BTN or SB) | BTN | SB |
|---|---|---|---|
| Steal | raise into an unopened pot (limped pots are not opportunities) | same, hero BTN | same, hero SB or heads-up button |
| Fold to 3Bet | open, a 3-bet **from the blinds**, fold | the preflop Fold to 3Bet / BTN (iso-raises and any 3-bettor count) | open into an unopened pot, any 3-bettor, fold (differs from the preflop SB cell, which counts iso-raises) |
| 4-Bet | open, 3-bet from the blinds, hero re-raises | open, any 3-bet, re-raise | same, hero SB |
| 4-Bet-Fold | open, 3-bet from the blinds, 4-bet, fold to a 5-bet | open, any 3-bet, 4-bet, fold | same, hero SB |

| vs. Steal | SB (steal from the BTN) | BB (steal from the BTN or SB) |
|---|---|---|
| Fold / Call / 3-Bet | the hero answers an opening raise from the BTN | the hero answers an opening raise from the BTN or the SB |

For each blind, **Fold, Call and 3-Bet share one sample** of direct replies (P25F/C/R
for SB, P26F/C/R for BB). The SB can fold before the BB acts. An intervening call or
reraise ends the spot. A fold or call against a covering open, including a shove,
enters all three samples. Only a legal reraise counts as a 3-Bet case.
The SB can still reraise a short BTN shove when the BB has chips to call.

For example, five folds, seven calls and one reraise give 5/13, 7/13 and 1/13 in
the grid, popup and linked report. If three calls faced covering shoves and a
reraise was possible on every other hand, the standalone preflop 3-Bet is 1/10.

### 4.5 POSTFLOP table

An opening decision is a player's first check or bet on a street with a bet available.
A donk bet before the raiser acts removes the c-bet opportunity. A direct reply is a
fold, call or effective raise to the opening bet. Other players may call first. A raise
before the player answers ends the spot.

| Row | What it counts |
|---|---|
| C-Bet · SRP, Flop (C01) | Bets among the sole preflop raiser's opening decisions on the flop. Multiway pots count. |
| C-Bet · SRP, Turn / River (C02–03) | Bets among opening decisions after the same player bet each earlier postflop street and got at least one call and no raise on each. A missed barrel or a raise breaks the series. |
| Fold to C-Bet · All Raised Pots, Flop (C04) | Folds among direct replies to the final preflop raiser's bet after calling that raise at any price. Includes 3-bet and 4-bet pots. |
| Fold to C-Bet · All Raised Pots, Turn / River (C05–06) | Folds among direct replies to the same raiser's next barrel. The player must have called each previous barrel with no raise on that street. |
| vs. C-Bet Flop, SRP (C15 / C07 / C08) | Fold / Call / Raise among direct replies as in C04, restricted to exactly one preflop raise. |
| vs. C-Bet Flop, 3-Bet Pot (C09 / C10 / C11) | Fold / Call / Raise among direct replies after calling the 3-bet, including cold calls. A 4-bet excludes the hand. |
| Aggression (AF), per street | `(Bet hands + Raise hands) / Call hands`. Sample = Bet hands + Raise hands + Call hands. A bet followed by a raise contributes two. Aggression with no calls gives `∞`, checks alone give `--`. |
| Aggression Frequency (AFq), per street | `100 × Bet or Raise hands / Any Action hands`. Sample = Any Action hands, including checks and folds. A bet followed by a raise contributes one. |
| Donk Bet, Flop (C12) | Bets among opening decisions by a caller of the final preflop raise, at any price, before that raiser acts. The raiser must still be able to act. Other players may check first. |
| Donk Bet, Turn / River (C13–14) | Same rule for a caller of the preceding street's final bet or raise. A checked-through street leaves no aggressor. |

In each vs. C-Bet Flop row, **all three cells use the same replies**. A heads-up reply
to a shove counts in the Raise sample even when the player can only call or fold.
An effective raise into a side pot counts as a raise. With 40 folds, 50 calls and 10
raises in 100 replies, including 20 replies to covering shoves, Raise is 10/100.
The three shares sum to 100% before rounding. Each caller in a multiway hand can
contribute one reply to their own stats.

### 4.6 Missed continuation bet and vs. missed continuation bet

Both blocks cover only SRPs. A checked-through flop requires a completed round without
a bet. A third player can fold. Fold percentages use the direct replies defined in §4.5.

| Cell | What it counts |
|---|---|
| Missed C-Bet (M01) | Checks among the same opening decisions as C01. The two percentages sum to 100% before rounding when there are decisions. |
| In Position / Out of Position (M02–03) | Same ratio restricted to the raiser's position among active players (§2.6). A raiser between two active opponents contributes only to M01. |
| In Position → Fold (M04) | After checking behind on a checked-through flop, folds among replies to any opponent's opening turn bet. |
| Out of Position → Fold (M05) | After checking out of position, folds among replies to any opponent's opening bet on the same flop. |
| vs. Missed C-Bet | `100 × (bets N01 + bets N03) / (opps N01 + opps N03)`. Sample = the sum of those two opportunity counts. For example, 9/30 on the flop and 5/10 on the turn give 14/40 = 35%. |
| Bet Flop IP (N01) | The preflop caller acts last after the raiser checks. Count bets among that caller's opening decisions. Other players may check before or after the raiser. |
| Check \| Fold IP (N02) | The caller checks behind in N01 and folds to the original raiser's opening turn bet, among replies to that bet. |
| Bet Turn OOP (N03) | The caller checked before the raiser on a checked-through flop. Count bets among that caller's opening turn decisions. A third player can check first. |
| Check-Fold OOP (N04) | The caller checks the turn in N03 and folds to the original raiser's opening bet, among replies to that bet. |

### 4.7 Showdown cells

These rates measure postflop play. A hand qualifies once per player when that player
took a legal action on the flop (`E_FLOP_ANY` in `hand_players.h2n_post_case`). A check,
fold, call, bet or raise counts, including an all-in on the flop. The same rule applies
to cash and tournaments. This choice has not been checked against Hand2Note's output.

| Cell | Numerator | Denominator and displayed sample |
|---|---|---|
| Went to Showdown (WTSD) | Qualifying hands that reached showdown | Qualifying hands |
| Won at Showdown (W$SD) | Qualifying showdowns won | Qualifying hands that reached showdown |
| Won When Saw Flop (WWSF) | Qualifying wins with or without showdown | Qualifying hands |

A split pot counts as one win for each winner. With no denominator the cell shows
`--` and N is zero. For example, 100 hands with a flop action, 30 showdowns, 16 wins
at showdown and 24 wins without showdown give WTSD 30% (N=100), W$SD 53.33% (N=30)
and WWSF 40% (N=100) before display rounding.

A covered opponent's preflop shove can also end the betting for a player who has
chips left. That player is excluded if the board runs out without a decision. If two
other players can still play a side pot, their own flop actions count. Filters for
seeing the flop or reaching showdown, hand results, winnings and all-in EV retain
the original outcomes. Stats and Reports could read this sample from version 38 data.
Version 39 also applies it when rebuilding the cash WTSD counts for player classification.

---

## 5. Hand results

- **Saw flop** (`hand_players.saw_flop`) means a flop was dealt and the player had not
  folded preflop. An all-in runout counts even when nobody acted on the flop. A preflop
  win without a flop contributes nothing. Each player counts once per hand across boards.
- **Went to showdown**: at the end of the hand at least two players have not folded and the
  player is one of them.
- **Winner** (a yes/no flag per hand, not "net won > 0" and not per pot):
  - without a showdown: the player did not fold;
  - with a showdown: among the non-folded players whose cards are known, the ones with the best
    hand on the full board. With several boards (run it twice), a winner on any board is a
    winner. If no non-folded player has known cards, or the board is incomplete, whoever
    collected.
  - So a split pot is a win even when the player lost money, and a player who wins only a side
    pot (a shorter all-in had the best hand) is **not** a winner.
- **Won at showdown** = winner and went to showdown. Mimir Poker's older `won_at_showdown` column
  (collected anything) is not used here.

---

## 6. Stat popup

### 6.1 Header, stat value and strength bar

- The title is the stat's full name with `->` shown as `→`.
- Stat value: `cases / opps * 100`, formatted as in section 3.1, with the same sample and
  dimming rules.
- The postflop strength bar shows one segment per hand-value category on the stat street
  (§6.4). Clicking a segment selects it. Weak = 100 × weak cases / cases with a known
  hand value, including Board plays in the denominator. Round half to even to an integer
  (23 of 40 gives 58%). Unknown hands are excluded. This percentage describes the
  known hands and cannot establish a bluff rate for the whole range.
- Vs-User: the stat over the player's hands against the user's own accounts (the active hero),
  the same counts as the General screen's vs-user value; "--" on the hero's own stats. Postflop
  stats add the same hand-value bar over those cases (the player's stat-street hand value; an
  empty bar on the hero's own stats). Display only: Hand2Note's segments also select a category
  for the Hands tab (vs-user hands of it), which is not built.

### 6.1a Action Profit

A case's Action Profit, in bb = 0 when the measured action is a fold, else the player's all-in
EV result (section 7) + his investment in the hand before the action: everything he posted before
the deal (antes and every blind, dead blinds and a second small-blind post included) plus his
earlier bets. The header shows Action Profit in bb/hand over all cases. Postflop it also
shows Action Profit Weak, the mean over weak cases only. Action Profit appears in Boards and
Bet Sizes, and in the Range tab when some category has a nonzero sum. The Reports range tabs use
the same number for their page's hit action (0 on a hand-start page; a villain-action hit is
scored by the player's next own action after it).

### 6.2 Won Hand, WTSD, W%SD

Start with the selected stat’s cases. For the two showdown rates, apply §4.7 to
the player in each case. An open raise that wins the blinds contributes to Won Hand
only. The original stat and its list of hands keep their own filters.

| Item | Numerator | Denominator |
|---|---|---|
| Won Hand | Winning cases | All cases |
| WTSD | Cases with flop action and showdown | Cases with flop action |
| W%SD | Wins among those showdowns | Cases with flop action and showdown |

### 6.3 The hero's next decision (Fold, Call, Raise, Bet, Check)

The popup selects an answer to the measured action and then the hero's first
decision after that answer. [Following an action](ACTION-CONTINUATIONS.md)
explains which checks and folds count and how to follow a call across streets.
A printed action without a choice adds no decision. A written response that
was unavailable blocks the following decision.

The decision's effective type gets a case and an opportunity. Each available
alternative gets an opportunity. Postflop, bet and check are alternatives.
Against a wager, the choices are fold, call and raise when available.
The big blind with nothing to call can check or raise. A free check adds
no fold opportunity, except when the hand actually records a fold.

Fold / Call / Raise appear when there is at least one fold opportunity.
Bet / Check appear when there is at least one bet opportunity. The next
Raise requires an effective raise, so these percentages can sum to more
than 100%. The common denominator in §4.5 applies to the measured flop
reply itself.

In Boards and Bet Sizes, start directly from the measured action and take
the hero's first subsequent decision.

### 6.4 Hand value categories (Range tab)

[Following an action](ACTION-CONTINUATIONS.md), [hand strength](HAND-STRENGTH.md) defines the categories, keys and priority rules.
One player gets one category per street and board. The flop and turn have 15
categories each, the river 14. The nine made hands come first. For example, K♥ 9♦
and A♥ K♦ on K♣ 7♣ 2♠ both make Top pair. On K♥ 4♥ 2♣, 9♥ 8♥ has a Flush draw.
A turn of 3♦ and river of 7♠ leave it with a Missed draw.

**Weak** and **Action Profit Weak** include Low pair and all unpaired hands except
Board plays. A pair with a draw stays in its pair category. For example, on a street
with 10 low pairs, 12 unpaired hands that improve the board, 16 stronger made hands
and two hands playing the board, Weak is 22/40 or 55%.

- A valid deal with known hole cards supplies values through the player's last action,
  including a fold. A contested runout with a complete board continues through the river
  even if the last action was preflop. A partial runout stops at the player's last
  action. Unknown or conflicting cards leave the affected value empty.
- The popup's main bar, the Range histogram and Reports' Hand Strength use the first
  board (`hand_players.hv_<street>`). A preflop action has no postflop bar. A Range
  row shows its share of known cases as a whole percent, rounded half to even. The
  longest bar represents the largest count. Empty categories are dimmed and disabled.
- A Flop / Turn / River Hand split counts each distinct category once per hand. A hand
  with two different runouts can count in two rows, so their sum can exceed the hand
  count. An `hv` filter matches any selected category on any board, using
  `hand_players.hvm_<street>`. Board plays is a named river category.
- Version 40 recomputes the stored indices and masks. Filters store keys. Selecting
  both former top pair kicker bands converts to `top_pair`. A single band needs a
  new selection, because applying Top pair would include additional hands.

### 6.5 Board categories (Boards tab)

Not exclusive: a board can be in several rows or none.

| Street | Rows |
|---|---|
| Flop | Rainbow (three suits), Suited (monotone), Ace High (an ace on the flop), Paired (exactly one pair; trips are not "paired") |
| Turn | Rainbow (four suits), Ace High, Third Card to Flush (the turn is the third card of a suit that appeared exactly twice on the flop) |
| River | Ace High, Over Card (higher than every earlier card), Third Card to Flush, Busted Flush Draw (the largest suit count on the turn was two and the river completes no three-card suit) |

Per row: opportunities and cases of the stat on such boards, the frequency, a mini strength bar
over the cases and the next-decision split. With several boards, each board's category adds
to its own textures' bars. Rows with no opportunities are hidden; rows with no cases are
dimmed.

### 6.6 Bet-size buckets (Bet Sizes tab)

The popup and Reports share the [bet sizing rules](BET-SIZING.md). Show the
measured action's size bands in increasing order. For each price, show Call before
Fold when both apply. The upper limit belongs to the smaller size.

| Decision | Measure | Bands |
| --- | --- | --- |
| First raise preflop, including over limpers | Street total in big blinds | 2, >2–2.5, >2.5–3, >3 |
| Preflop re-raise | Multiple of the previous raise-to | 1–2×, >2–3×, >3–3.5×, >3.5–4×, >4× |
| Postflop bet | Effective bet divided by the pot the bettor could win | ≤35%, >35–50%, >50–70%, >70–100%, >100–150%, >150% |
| Postflop raise | Multiple of the live bet or raise-to | 1–2×, >2–3×, >3–4×, >4× |
| Postflop call or fold | Last bet or raise in pot units when made, unchanged by intervening calls | Same six bands as bets |

Each case counts toward its sample. Checks have no size of their own but supply
opportunities for available bets. A short stack limits which sizes were reachable.
An all-in bet counts at its size. A raise leaving at most 1.5 effective bb contributes
only reachable opportunities. Bet and raise rows need a case to appear. Call and fold
rows need a sample, including raises against that price. Earlier saved size filters
keep their boundaries, payment reference and stack checks, outside the current menu.

### 6.7 Hands list

- The stat's cases matching the selection (category, board row, bet size or bar segment);
  newest first, loaded in pages.
- Columns: hand value on the stat street, hole cards (high card first; pairs in the suit order
  hearts, diamonds, clubs, spades), preflop actions, then per street the board cards in dealt
  order, the pot and the actions.
- Pot cell: the street's starting pot in big blinds (under 5 → one decimal, else an integer),
  net of the rake taken by then. Rooms that take rake only at the end of the hand (GGPoker,
  888, Winamax) show the gross pot. PokerStars takes rake per street: the rake at a
  street is `min(gross pot × share, cap)` (truncated to 4 decimals, then cents half to even)
  from PokerStars' table by stakes, currency (USD / EUR / GBP; others use the USD table), date (tables change on 2016-03-28)
  and players dealt (caps for 2, 3–4, 5+); the stakes row is the hand's main blind (2.2). E.g. $0.02/$0.05 (4.15%, cap $1.00 at 6 players):
  a 15 bb turn pot is $0.75, rake $0.03, shown as 14 (14.4 bb). Hand2Note can instead take the
  rake rule from the user's own PokerStars summaries; Mimir Poker uses the table.
  The starting pot is everything put in on the earlier streets less the returned uncalled bet,
  with the Cash Drop (7.2); a GG straddle counts once, as the straddler's total post (7.1). A
  street dealt after an all-in with no action on it shows the hand's collected amount (the
  pot net of rake and jackpot). In the two synthetic cases in
  `backend/tests/test_hand_pots_returns.py`, the straddled pot starts the flop at
  60 bb and the remaining streets at 369 bb after the return and fees. The Cash Drop
  preflop all-in shows 167 bb on each street. These values apply to Reports and the
  stat popup.
- Actions: one token per action, a letter plus the amount in big blinds (under 5 → one
  decimal). B and C show the chips added, R the raise-to total; X and F have no amount; an
  all-in adds an apostrophe. Preflop shows non-fold actions (the hero's fold ends the list);
  postflop shows every action up to the hero's fold. At most three tokens per street, then a
  `+N` that expands the street. Tokens are coloured by the actor's position; the hero's are
  underlined. A straddler's tokens have the straddle colour; full-ring seats before EP
  (UTG1–UTG4, counted back from the EP seat, a straddler not counted) have the early colour and
  1–4 dots; seats past UTG4 (11+ players) are in the plain text colour.

---

## 7. Money

### 7.1 Investment and blind posts

A player's investment = antes + every blind posted + every chip put in by an action (the call
amount, the bet, or the chips the raise adds = raise-to − what he already had in on the street).
Uncalled money is included here and given back as the returned bet (7.3).

GGPoker blind lines:

| Line | Meaning |
|---|---|
| first "posts small blind" | the regular small blind (live) |
| a later "posts small blind", "posts missed blind" | a dead small blind of the table's small blind |
| first "posts big blind" | the regular big blind (live) |
| a later "posts big blind" | an out-of-turn live big blind |
| "posts small & big blinds $a" | a live big blind of a − SB plus a dead small blind |
| "straddle $X" / "posts straddle $X" | a live straddle; $X is the player's total for the round |
| "posts the ante" | dead money |

A player has one regular (live) blind: a later regular post of the same player replaces his
earlier one instead of adding to it (a big-blind poster's "straddle $0.2" then "straddle $0.4"
has put in $0.40, not $0.70). Out-of-turn and dead posts are kept apart and add up.

PokerStars lines are read the same way ("posts small & big blinds", a second small blind,
"straddle"). Other rooms: the first small and big blind posts are the regular blinds, a later
big blind post is an out-of-turn live big blind. Winamax with three or more players: a
small-blind poster whose next seat neither posted the big blind nor has its whole stack in its
ante posted a dead small blind (no small-blind position).

Antes and dead blinds contribute to the pot outside the street bet. Live blinds count
toward the bet. 888poker and Winamax accept all-in markers on antes and both blinds.
A post that uses the last chip also puts the player all-in without a marker.

When payouts and returns exceed the recorded investment by exactly one small blind
per out-of-turn big-blind poster, each such poster who has no dead small blind yet
adds one to the investment and the main pot.

### 7.2 Pots

Rebuild the pots from the posts and actions. The room's totals help check the payouts (§7.3).

- The main pot starts with dead blinds, ordinary antes and any **Cash Drop**. The drop
  has no investor. It also counts in the pot before an action, percentage bet sizes,
  the hands list's street pots and Reports' Average Pot Size.
- **Individual tournament antes** form a separate round before the blinds when at
  least two players post unequal antes and every smaller ante exhausts a non-folded
  player's stack. Split them at each all-in level. Equal antes and unequal antes
  without this evidence stay in the main pot.
- **One table ante** stays in the main pot. Every non-folded player who invested
  can win it, even if the poster was all-in and a live blind came back in full.
- For each round of matched contributions (layered antes or one street of live bets),
  cut the amounts at the all-in levels of players still in the hand. Folded players'
  chips stay in the layers they funded. Only non-folded contributors can win their
  layer, subject to the table ante rule. The first layer joins the previous pot
  unless an all-in contender there cannot contribute to this round. Each further
  layer starts a side pot. Unmatched amounts come back to the poster (§7.3).

A **forced ante all-in** (`hands.forced_ante_all_in`) requires at least two tournament
ante posters. Every positive starting stack must go entirely into antes, with no
other money posted and no voluntary action, even a check or fold. Zero blind posts
are harmless. The flag applies to the whole hand. A short ante followed by ordinary
betting can create side pots without qualifying for the flag.

For example, three players post their entire stacks of 10, 20 and 40. The main pot
is 30, the side pot is 20 and the deepest stack gets 20 back. If the shortest stack
wins the main pot and the middle stack wins the side pot, net results are +20, 0
and −20. Only the matched chips enter the equity calculation (§7.6).

### 7.3 Returned bet and collected amounts

**Returned** is the excess of the largest contribution over the second largest
(zero if nobody else contributed), calculated separately for layered antes and
the final betting street. Add both returns. Against a 3-chip all-in ante, a player
who posts 10 in antes and the only live blind of 10 gets 7 + 10 = 17 back.
An "Uncalled bet" line helps interpret a payout. The posts and actions determine
the amount returned even when the line is missing or disagrees.

**Collected** covers pot awards only. PokerStars and Winamax match summary awards
and cards to the seat number, preserving names that contain spaces, action words
or position labels. PokerStars also reads mucked cards and accepts both £ and GBP.

| Room | Reading the award |
|---|---|
| GGPoker | Sum each player's body "collected" lines across all boards. Use the parsed summary only when there are no body awards. |
| PokerStars | Sum summary awards per seat. Printed "main pot", "side pot" and "side pot-N" parts go to pots 1, 2 and N + 1 respectively. Allocate a plain "from pot" total under §7.5. |
| partypoker | Use the printed "wins" amounts. "From the side pot N" goes to pot N + 1, other wins to pot 1. A line for a nonexistent side pot drops out. This often represents the unmatched bet already returned. |
| 888poker, WPN, Winamax | Start from the player's reported awards and check for overlap with returns as below. |

When awards exceed a reported total pot by at most one cent per board, deduct
the excess from the lowest seated winner, starting with the earliest pot. For
refund checks, GGPoker reads cash rake plus jackpot (or the CC amount), Winamax
reads rake and PokerStars supplies only the total pot. Tournament GG rake is zero.

- Remove a return already included in a player's award only if the award covers it.
  With a reported pot, check whether awards plus the fees read above account for
  all investment plus the drop. Without one, check whether awards exceed the
  matched pool. GGPoker, 888poker, WPN, Winamax and partypoker can also include
  returns without a separate receipt. Deduct a duplicate from the highest-numbered
  pot first, counting an unmatched side-pot line only once.
- A walk or forced showdown can pay equal amounts for two reasons. With blinds
  $0.01/$0.03 and all others folding, the BB collects $0.02 and gets $0.02 back,
  winning $0.01. Keep both when funded. If a separate return equals the only
  award, the funds disagree, nobody took a voluntary action other than folding
  and nobody cashed out, treat that award as a duplicate return.
- **888poker** normally reports awards separately from refunds. When rake can
  hide an overlap, an award exactly equal to the return is removed only if valid,
  fully known cards on one complete board prove that the player lost every
  contested pot. A tie or hidden hand leaves the ambiguous award intact.
- **WPN** can include matched winnings in the top bettor's return. Add the excess
  over the computed return only if all awards still fit the matched funds and,
  when printed, both the stated pot and matched funds less rake. A $0.60 receipt
  for a $0.50 return can fill a $0.10 gap. It adds nothing to an already paid pot.

An earlier comparison with Hand2Note recorded duplicate returns on 888poker and
iPoker when fees masked a refund in the award. Version 39 applies the 888poker
check above. Mimir Poker no longer imports iPoker hands.

### 7.4 Winnings

```
won = collected + returned bet − investment
```

- In Run It Twice and Run It Three Times, sum each player's awards across all
  boards, including their share of split pots. A Cash Drop goes to the winners
  of the main pot.
- **GGPoker EV cash-out** uses the body lines once per player across all streets.
  With any "Pays Cashout Risk" lines, use body pot awards minus the sum of those
  charges, even when the player also received a payment. Otherwise add all positive
  cash-out and insurance receipts to body pot awards. For example, $27.46 collected
  less $1.75 and $3.71 in risk gives $22.00. The summary can repeat the total.
- **PokerStars** uses the amount on "cashed out the hand for".
- Only a nonzero cash-out balance, including a negative one, replaces collected in
  the winnings formula. Choosing cash-out alone or receiving zero does not qualify.
  The GGPoker badge follows this rule. Pot awards still determine rake and EV.
- Reports round each hand's winnings to cents (half to even) before summing.

### 7.5 Rake

**Allocate awards before calculating rake.** Keep the room's explicit per-pot
parts after the corrections in §7.3. To distribute a total, estimate gross shares
in each pot among eligible collectors and cash-out players. If there are none,
use all eligible players. These shares are separate from the hand winner flag (§5).

- A sole claimant takes the whole pot. With complete cards, divide the pot among
  the runs, evaluate each board and divide that run's share among its winners.
  Odd units go to earlier runs, then clockwise starting after the button on ties.
  A later board inherits any streets it shares with the first.
- With missing cards, split equally unless the award identifies an outright
  winner. In a single-board hand with side pots and no cash-out, one claimant
  can take the pot if their award exceeds the largest possible half but fits
  the pot, they won no earlier share and cannot win a later pot. For example,
  a short stack paid 29 from a main pot of 30 cannot have tied.
- In a fully paid single-board tournament with side pots and no cash-out, work
  from the deepest side pot back to the main pot. Split whole chips where possible,
  giving odd chips to winners still owed the most, then in clockwise order.
  Use this split only when every player's printed total matches. For example,
  with antes of 1/2/2 and payouts of 2/3/0, the middle stack takes the 2-chip
  side pot and 1 chip of the main pot. The short stack gets the other 2 chips.
- Otherwise divide each player's total in proportion to their gross shares.
  Allocate whole cents first, then remaining cents by largest fractional remainder,
  earlier pot first on a tie. Preserve smaller units when the room pays them.
  For example, $5.99 over two equal shares gives $3.00 and $2.99. With no gross
  share, assign the award to the player's first eligible pot or, failing that, pot 1.

**Settle the pots.** Cash rake includes jackpot and other fees. Each pot keeps
`max(0, pot size − awards)`. Tournament pots and pots with no recorded collector
use the full pot as the amount after rake and charge zero. If overpayments across
pots exactly cover shortfalls, the difference is money allocated to another pot
and the hand has zero rake. See §2.1 for GGPoker validation.

- Each ordinary collector pays `pot rake × collected from pot / pot after rake`,
  rounded independently to cents, half to even. A three-way split of $0.05 rake
  charges $0.02 each, so rounded shares can differ from the rake.
- A cash-out player pays once across all eligible pots. Multiply their combined
  rake by the cash-out balance divided by their combined amount after rake,
  rounding once to cents, half to even. A nonpositive balance or zero payout
  incurs no charge. A winner on the runout can still pay the pot's full rake.
- The stored player amounts separate jackpot from the rest of rake. Reports'
  Rake Paid and Rake Paid bb/100 add them together. On a balanced hand, total
  winnings equal the Cash Drop minus fees plus each cash-out balance's difference
  from that player's pot awards.

Earlier Hand2Note comparisons recorded four-decimal cash-out shares and rounding
consistent with 7 decimals, truncation to 4 and half-even cents for ordinary shares.
The historical large-rake example ($20.01 shown as $20.02) was consistent with
an 11-bit significand. Mimir Poker uses the cent rules above.

### 7.6 All-in EV

The following rules determine all-in EV adjusted winnings (`won_ev`).

- **When to adjust.** Cards ran out after the last action, or an all-in player still
  in the hand could no longer act on the river. With no voluntary actions, the board
  must reach the river. A river shove and call alone get no adjustment. Every live
  all-in player and every pot contender needs two valid, distinct cards. Missing
  cards, repeated hole cards or overlap with the first board prevent an adjustment
  in every pot.
- **Per pot.** Use each pot after rake (§7.5) and its eligible players at the end
  of the hand. A player folding after the all-in leaves their chips as dead money.
  The equity street is the earliest street where a contender went all-in.
  `EV(pot) = equity × pot after rake − what the player put in that pot`.
  - A single pot needs two or more contenders and an all-in before the river.
  - With side pots, each player gets EV only in the pots they contest. A lone
    contender gets 100%. A pot decided on the river uses the actual showdown
    shares, split on ties and averaged over boards. A zero share costs the
    player the amount they put in that pot. Returned chips are never at risk.
  - With several boards, equity is computed once on the board shared up to the all-in.
  - Cash Drop is in pot 1, so its contenders get their equity share of it.
  - Cash-outs leave these pot rules unchanged. A separate pot decided on the
    river still uses the river board.
- **Forced ante all-ins** (§7.2) use exact preflop equity across all pots. Remove
  every live player's cards from one shared deck and split ties separately in each
  pot on every possible board. In the 10/20/40 example, both pots use all
  1,370,754 possible boards from 46 remaining cards. The short stack cannot win
  the side pot, but its two cards still cannot come out on the board.
- **Other all-ins** use only the contenders' cards for each pot. Heads-up preflop
  equity is exact, using a table or full enumeration. For three or more preflop
  contenders, Mimir Poker takes a reproducible 100,000-board sample. Flop and turn
  equity are exact. Ties divide the share equally.
- **Result.** Let S be the player's sum of pot EVs. With at least one pot EV,
  `won_ev = won rounded to cents − (won − S)`. With none, keep `won_ev = won`
  except that a cash-out player gets zero when the EV calculation finished without
  a result for them. When EV is disabled or the calculation fails, everyone keeps
  their actual result.

### 7.7 bb/100 and the hand count

- Hand count = the hands in section 2.1.
- bb/100 = `sum(won rounded to cents / big blind) / hands * 100`, with the big blind of
  section 2.2. General sums in 64-bit floating point.
- Reports and Sessions divide each hand's amount by the main blind rounded to a 24-bit
  significand ($0.03 at $0.02 is 1.5000000335 bb) and sum in hand order.
  The money sums (Won EV) add each hand's amount in hand order too. Only a sum that is exactly a rounding midpoint shows it (e.g. a
  Players row's Win Rate 12.5000003 -> "13"; the Mar 1 session's Won EV -1.9249999999999998 ->
  "$-1.92").

### 7.8 Offline money audit

From the repository root, supply one or more UTF-8 hand history files, one room
per file. The audit supports Hold’em. WPN histories identifying Omaha instead
are reported as unsupported before money is computed. To audit a bundled fixture, run

```sh
cd backend
.venv/bin/python -m tools.audit_money tests/fixtures/ggpoker/ante_table.txt
```

The audit reads the files without importing them. It shares the action reader and
derives contribution limits independently of the pot builder. It checks returns,
pot funding, awards, eligibility, fees, cash-out adjustments, net results, EV limits
and balances. For each pot it checks paid amounts against its size less fees.
For WPN, printed rake is a lower bound because a separate jackpot can also apply.
888poker and partypoker fees are inferred from payouts. The audit cannot verify
those fees independently, validate card rankings or prove an equity percentage.

Findings identify file and hand by one-based position, plus seat and pot where
applicable. A malformed hand does not stop scanning. Missing cash-out data,
unavailable EV and failed computations are reported as incomplete coverage.
The summary counts checked and failed hands, players with EV and skipped inputs
by reason. Exit 0 means full coverage with no findings. Exit 1 means at least
one finding, even with skipped inputs. Exit 2 means incomplete coverage or no
checked hands and no findings.

---

## 8. Worked examples

Assume 6-max, blinds 0.5/1 bb and 100 bb stacks unless stated. Unmentioned seats fold.
Related tests in `backend/tests/` include `test_h2n_matcher.py`, `test_limp_rules.py`,
`test_continuation_rules.py`, `test_missed_rules.py`, `test_donk_rules.py`,
`test_saw_flop_stats.py` and `test_general_api.py`.

1. **Squeeze.** UTG raises 2.5, MP calls, hero CO raises to 11, all fold. Hero: 3-Bet Total and
   Squeeze case; 3-Bet CO, 3-Bet IP/OOP and Call Open Raise nothing (the call breaks the rows).
   UTG: no Fold to 3Bet or 4-Bet opportunity. MP: Call Open Raise case.
2. **3-bet called before the opener acts.** UTG raises, hero CO 3-bets, BTN calls, UTG folds.
   UTG: no Fold to 3Bet (BTN's call sits in between).
3. **4-bet all-in leaves no 5-bet.** Hero CO opens, BTN 3-bets to 8, hero shoves 100, BTN folds.
   BTN: Fold to 4-Bet case, Call 4-Bet opportunity, 5-Bet nothing. Hero: 4-Bet case, 4-Bet-Fold
   nothing. If hero 4-bets to 20 and BTN shoves, BTN has a 5-Bet case and hero a 4-Bet-Fold
   case when he folds.
4. **Heads-up button steal.** Hero is the button (posts the small blind) and raises; BB folds.
   Hero sits in the SB column: Steal Total, Steal SB and Open Raise SB cases, nothing in BTN.
   BB has a vs. Steal BB Fold case. A button completion is outside both Limp and Limp-Fold.
5. **Minimum open.** CO opens to 2, BB calls for 1 more, checks and folds to CO's flop bet.
   BB's check declines a Donk Flop opportunity. The fold counts in C04 and C15. The same
   reply is in the Call and Raise samples (C07, C08). An open to 3 gives the same result.
6. **Multiway middle seat.** UTG opens, CO and BB call. BB, UTG and CO check the flop.
   UTG has a Missed C-Bet case in neither position. CO closes the action, so the check
   declines a Bet Flop IP opportunity despite BB's earlier check. If BB leads on the
   turn it counts as Bet Turn OOP.
7. **Undefined 3-bet position.** UTG limps, SB raises to 4, hero BB re-raises to 12. Hero: 3-Bet
   Total, 3-Bet BB and 3-Bet IP BB cases; neither the IP nor the OOP Total (UTG acts after the
   BB postflop, SB before). SB: Open Raise case (iso-raise).
8. **Limp vs. complete.** BTN limps, hero SB completes, BB raises to 4, BTN folds, hero folds.
   SB has neither Limp nor Limp-Fold. BTN has both, even with the intervening completion.
9. **C-bet in a 3-bet pot.** UTG opens, hero BTN 3-bets to 8, UTG calls; UTG checks, hero bets,
   UTG folds. Reports RC01 counts the bet. General C01 is restricted to SRPs.
   UTG has Fold cases in C04 and C09, outside the SRP breakdown (C15, C07, C08).
10. **Delayed barrels.** Hero BTN opens, BB calls; flop checked through; turn BB checks, hero
    bets, BB calls; river BB checks, hero bets, BB folds. Hero: no CBet Turn/River; Missed CBet
    and Missed CBet IP cases. BB declines Bet Turn OOP and Check-Fold opportunities.
11. **Check behind, then fold.** CO opens, BTN calls. Both check the flop. CO bets the
    turn and BTN folds. BTN has a Check | Fold IP case (N02). Check-Fold OOP (N04)
    requires checking before the raiser on both streets.
12. **Donk vs. in-position stab.** CO opens 3, hero BTN calls; CO checks, hero bets. Hero: no
    Donk Flop (in position), Bet Flop IP case. From the BB (+2) leading first: Donk Flop case.
13. **Call 4-Bet counts squeezes.** UTG opens, MP calls, hero CO 3-bets, UTG 4-bets, MP folds,
    hero calls. Hero: Call 4-Bet case; Fold to 4-Bet and 5-Bet nothing.
14. **Effective raise typing.** Hero UTG opens 2.5, CO shoves 6 bb total, hero calls. CO's shove
    is a raise; hero: Fold to 3Bet opportunity, no 4-Bet opportunity (no effective raise left).
15. **VPIP vs. PFR opportunity.** Hero BB, SB shoves covering him, hero calls: VPIP case, no PFR
    opportunity. Hero BB checks behind limpers: VPIP and PFR opportunities, no case.
16. **Preflop all-in showdown.** Hero shoves, gets called and wins on the runout.
    The win counts toward money and Won Hand. No player had a flop decision, so the
    hand contributes to none of WTSD, WWSF or W$SD. The same applies when a forced
    ante uses the whole stack. If Hero checks and calls a shove on the flop instead,
    that showdown counts toward all three samples.
17. **4-Bet Range.** Open Raise 100/400 and 4-Bet 1/5 give 5% with sample 5.
18. **Bet and reraise.** Hero bets, faces a raise and reraises on the same flop. In this
    hand alone, flop AF is 2/0 (`∞`, sample 2) and AFq is 1/1 (100%, sample 1).

---

## 9. Comparing results

### 9.1 Check changes between Mimir Poker versions

1. Start from two copies of the same data. Finish any rebuild in each version. Verify
   the hand keys and raw texts, the player or alias, workspace, cash or tournament
   mode, filters, room shifts and display settings. Matching hand counts alone cannot
   establish matching samples.
2. Save the same `GET /api/general` request's response from each version locally.
   In each version's `frontend/`, run the capture command with its response. For the
   second version use `after` in both filenames. Compare in the newer checkout.

   ```sh
   npx tsx scripts/stats-drift.ts capture before-response.json > before.json
   npx tsx scripts/stats-drift.ts compare before.json after.json > changes.json
   ```

3. Inspect cases, opportunities, expression inputs and sample separately from rounded
   text. A changed expression input name or row key can leave the number unchanged.
   For a changed rate, match the underlying decisions by hand and player to find which
   examples entered or left the sample. Check that the three response counts sum to
   the shared opportunity count independently in SRP and 3-bet pots.
4. The comparator covers Stats cells with default formatting. Verify report filters,
   hand strength, tournament ROI and money totals separately. Keep raw responses
   local because they may contain player identities.

### 9.2 Historical comparison with Hand2Note

An earlier version of Mimir Poker (then Open Holdem Manager, or OHM) was compared with
Hand2Note 4.1 on **75,865 GGPoker Rush & Cash hands**. The findings below
apply only to that run. They do not establish how the current version compares.

- Both trackers excluded the same 16 hands with corrupted amounts.
- On the remaining **75,849 hands**, all **102 of 102** General-screen values matched, including
  displayed text, sample, case and opportunity counts, the per-hand case/opportunity state of
  every action cell, and all 20 inputs of the expression cells.
- Per hand, the position column, went to showdown, winner flag, hand value per street,
  winnings, winnings in bb and rake matched on every hand. The popup's measured action and next
  decision matched on 97,502 hits over 84 cells.
- All-in EV differed by more than $0.01 on **5 hands**, all three-way preflop all-ins.
  Across repeated runs, Hand2Note showed different values for these all-ins
  (a standard deviation of $0.04–$0.10 per hand). The hands crossing the $0.01
  threshold also varied between runs. OHM's results fell within that variation.

The public [regression scenarios](../../backend/tests/fixtures/ggpoker/) use fictional
hands. The `backend/tests/test_h2n_parity_r*.py` tests exercise individual rules
locally without a Hand2Note installation. They do not repeat the historical comparison.
Keep original hands and matching tracker output local.

---

## 10. Reports stat sets

Code: `backend/app/reports/stat_sets.py` (which stats), `backend/app/reports/split.py`
(`stat_values`: the numbers), contract `frontend/src/lib/reports/types.ts`.

Mimir Poker chooses the stats on a page by report category, kind, hit point (hit moment,
hit action), bet level and recipe. Some Reports stats have different samples from General,
even where they share a caption (§10.4).

### 10.1 Report category

A page's stats depend on its **report category**, worked out from the whole filter chain, one
page filter at a time:

- A hand-level filter (position, stakes, game mode, table size, date, hour, stack, cards, hand
  value, session, and the action filters: quick filters and lines) sets the category when it is
  the first page; a later one is combined in: the later hit point wins, and when the two kinds
  differ the result is the default kind. A hand-value kind stays when its street start is the
  later (or the same) moment.
- A session filter gives the session kind, a hand-value filter on a postflop street the
  hand-value kind (its hit point is that street's start), everything else the default kind.
- A Tables row gives the table kind, a Players row the opponent kind, but only while the hit is
  still the hand start.
- A Next Actions / Faced Next row moves the hit to that action and resets the kind to default (a
  hand-value kind stays when the action is on an earlier street). Its bet level (our term: how
  far the betting has gone, which picks the recipe's sub-stats) is counted from the previous
  page: on the same street the previous level (0 at the hand start and
  at a hand value's street start) + 2 for Raise vs. Raise / Raise vs. Bet, + 1 for any other bet
  or raise (villain answers too), + 0 for a call, fold or check; on a later street 2 for a raise,
  0 for a check, else 1; on an earlier street the level stays. A quick filter's level: Raise
  1st In / Steal / Call Open Raise 2, 3-Bet / Squeeze 3, 4-Bet 4, Limp 1.
  Only the recipe reads the level.
- Results and Bet Sizing rows keep the category.

### 10.2 Recipes

The first match wins: hand value; hero bet / raise; hero call; hero check; hero fold; hero mixed
(the possible hit actions are not all bets / raises, calls, checks or folds, e.g. VPIP, or hero
and villain actions together); villain bet, raise, call, check, fold; then the default of the
kind. Each recipe is anchor groups (a main stat with sub-stats), then the grid.

- **Actions** use the [action report columns](REPORT-COLUMNS.md#action-reports).
  Mimir Poker groups the sample, the pot and outcome, and the player's decision.
  The grid follows play by street. A villain hit of several types uses the default page.
- **Hand value** uses the [hand-strength columns](REPORT-COLUMNS.md) in Mimir Poker.
  Opp-s = the case hands of the chain without the (last) hand-value filter that have a hand value
  on that street (as in Hand2Note, a hand that saw the street with known cards counts at least
  as an opportunity of the filter; a hand that is only an opportunity of an earlier step is not
  counted). Split rows whose page
  has this kind count it the same way.
- **Sessions and tables** group volume, pace and results separately.
  See [session columns](REPORT-COLUMNS.md#sessions-and-tables) and
  [whole-tournament columns](REPORT-COLUMNS.md#tournaments).
- **Time stats** (every hand covers its start + 180 s): Duration = one span from the first hand
  start to the last hand end (no break removal); Hands / h and EV Won / h = per played hour, where
  a hand marks the 90 s slot of its start and the next one and played time = distinct slots x
  90 s; Avg. Tables = over the slots with a hand start, the distinct tables started there, summed
  and integer-divided by the slot count. A split Summary joins the rows: overlapping spans merge,
  and a slot (or a table in a slot) that several rows share counts once.
  A sample containing a fast-fold hand shows "--" for Avg. Tables. In fast-fold
  formats a table name can change every hand, so distinct names cannot reliably
  measure simultaneous tables. The tooltip explains the missing value.
- **Overview and opponents** use [different first groups](REPORT-COLUMNS.md#overview-and-opponents)
  for win rates and winnings against the user. The grid includes Average Pot Size when
  the hit is past the hand start.
- **Won From User** (the reported player against the user: per hand, the first seat in seat
  order taken by any hero account of the workspace, as Hand2Note takes the first seat of any of
  the database's user accounts; not only the active hero): per hand, the other investors'
  amounts in the pots the player collected (a split pot: the non-winners at the share he
  collected, unless his own investment covers it), then, when the user collected a pot the
  player invested in, minus the player's investment in the user's pots instead; 0 when no hero
  account is in the hand or the player is the user; a cash-out player wins from nobody.
- **All-in comparison** uses the [all-in columns](REPORT-COLUMNS.md) when the other steps
  are hand-start filters. The `allin` step selects the street of the player's first action
  that left at most 1.5 bb of the effective stack behind, regardless of action type.
  A post that already leaves that little counts as preflop.
  Next Actions has no rows under an all-in step. With an action, hand-value, session,
  table or player step in the chain the all-in step only filters (our chain has no page boundaries; in Hand2Note such a step on a later page
  shows that page the default stat set).
- **Flop / Turn / River Hand** splits have one row per populated category in
  street order (§6.4). Each row adds its hand-value step to the chain. Its
  opportunities are the chain's hands with a value on that street. When the
  street start is the latest hit, the row uses the hand strength columns.
- **Rakeback** (cash default recipe): Σ over the target's accounts of rake paid ×
  the account's percent / 100 from Configuration › Rakeback (the percent as entered; an account
  without a percent: 0). The Stats tab hides it while no account has a percent, as Hand2Note's
  does. Split rows: Rake Paid × the percent when every account
  of the target has the same one; an alias whose accounts differ gets no value in split rows (the
  rows keep no rake per account). Cash only: Hand2Note's tournament rakeback is the tournament fee ×
  the percent once per tournament, and most tournament heads don't print the fee.
- **Bonus** (default and tournament summary recipes, Stats tab only, as in Hand2Note): the
  Configuration › Bonuses records of the target's accounts dated from the first to the last case
  hand's day (both included), amounts summed as entered. Where we differ on purpose: Hand2Note's
  Bonus stat counts every bonus of the report player's accounts whatever its date, each bonus once,
  whatever the report's date range. We don't follow it: a report of last month would show every
  bonus ever entered; ours keeps the days the page's hands cover, and a page without hands has no
  bonus. Hidden while no bonus is entered. The graph's "won with rakeback and bonuses" line uses the
  same days (Hand2Note's graph adds the bonuses in date order: the earliest one, and any other dated
  at or before that hand's start, goes on the first hand that started at or after it, so one older
  than every hand lands on the first hand; each later one on the hand before the first hand that
  started after it; nothing goes on the last hand, so bonuses dated on or after its start are
  dropped, and all of them when every hand started before the earliest bonus. Example: hands 1..5,
  the earliest bonus dated between the starts of hands 3 and 4: Hand2Note puts it on hand 4, not
  hand 3); ours puts each bonus of those days on the day's last hand, so the line ends at Won +
  Rakeback + Bonus. A bonus is saved only when Hand2Note's bonus form would accept it: an amount
  above 0, a non-blank description, a nickname and a room (a PUT that breaks it is a 422; the form
  says what is missing).
- **Unnamed multi-select** (the player dialog's Multiple Players tab) keeps the overview
  headlines and omits the hourly rates. Duration and average tables have no value for the
  combined sample. The tab has
  Hand2Note's player-base filter (no Badge, no Tournament ROI) and its Apply rules (one ticked
  player = that player, several = an unnamed alias, none = every filtered player minus the ignored
  ones, up to 1,000 ids here); the "Additional Stats" expression is left out, and the tab adds a
  search box of our own (matching names as Hand2Note's player search does). Offered in Reports
  (both layouts; the modern shared filter also carries it to its other screens) but not in Statistics, whose stored dashboards name one
  player or alias (Hand2Note offers it there too; Sessions has no such tab in Hand2Note).
- Not shown on these screens: the tournament stats that need a place, a prize or the fee (Won =
  net won, ROI, ITM, Buy-Ins Won, Bounty, Expected Profit, Tournament Rake Paid). Net won, ROI and
  Buy-Ins Won are in the modern tournament Focus, with results it doesn't know counted apart
  (docs/specs/MODERN-UI.md).

A next-action stat's cell caption is the action's bare name ("Villain Bet"), its hover title
"<name> Next"; two stats are the same only when action and street match.

### 10.3 Split columns

Each row uses the recipe of its own page. A column must be common to all non-fold rows.
In a report containing only folds, the available columns are combined. Identical recipes
keep their order. Mixed reports lead with the sample and pot summary, then action profit,
shared results and street-specific actions. A row leaves unsupported cells empty. Summary only includes
columns available in every row.

### 10.4 What the Reports-only stats count

Over the page's case hands unless said otherwise:

| Stat | Value |
|---|---|
| Opp-s to hit / Hits Per 1000 Hands | opportunity hands / cases x 1000 / every hand of the player |
| WTSD, WWSF% | Showdowns or wins among cases with a flop action (§4.7). Sample = those cases. Clicking WTSD opens `postflop_showdown`. Saved `went_to_showdown` filters still show all showdowns. |
| W%SD | Wins among case showdowns with a flop action (§4.7). Sample = those showdowns. |
| Won Hand | winners over the cases |
| Won Without Showdown, bb/100 | won bb of the hands without showdown, divided by every case, x 100 |
| EV Won / h, Hands / h | Won EV and hands per played hour (90-second slots, as Sessions) |
| Rake Paid, bb/100 | rake in bb per 100 cases |
| Dispersion, bbs | population standard deviation of won bb (divides by N: one case = 0) |
| Average Pot Size, bb | the pot at the hit action: the pot before it net of what the actor can't cover, plus the chips the action puts in (capped at his effective stack). The pot includes a GG Cash Drop (section 7.2) |
| EV diff. | Won - Won EV |
| Ag. on the hand-start default page and its cash split rows | (Bets + raises) / calls over all streets, preflop included. Count every voluntary investment where a bet or raise was possible. Sample = hands with at least one such action. |
| Ag. elsewhere, including spots, sessions and tournament split rows | Sum the Bet or Raise hand counts across the three postflop streets and divide by the sum of the Call hand counts. Count each hand once per row per street (§2.10). Sample = the sum of both sides. Both Ag. formulas show `∞` for aggression with no calls and `--` for 0/0. |
| Action Profit Weak | Mean Action Profit among cases in weak categories (§6.4) on the hit street. A preflop hit reads the flop. Missing hand values are excluded. |
| Action Profit vs. User | Action Profit over the cases whose hit action is vs. the user (section 3.5's rule): never on the user's own pages |
| Call / Raise / Check / Bet Profit | Action Profit over every opportunity hand (not only cases) whose hit action is a call / raise / check / bet |
| Continuation Bet Flop (RC01), Missed (RM01) | After a raise as the player's last preflop action, bet or check the flop. Reraised pots count. |
| 2nd Barrel Turn (RC02), 3rd Barrel (RC03) | The player's final flop action was a bet or raise, then the player bets the turn. RC03 also requires the bet to be the player's last turn action, followed by a river bet. Neither requires a preflop raise. |
| Call / Raise Continuation Bet Flop (RC07 / RC08) | After a call as the player's last preflop action, call or raise the last aggressor's flop bet. The action-line rules apply (§§2.7–2.8). RC08 requires a legal raise. A heads-up reply to a covering shove counts in General C08 or C11 for the corresponding pot type but falls outside RC08. |
| Action Profit (every Reports Action Profit stat) | per hit action: the profit in money (all-in EV won + the chips put in before it) kept to the cent (whole chips in a tournament; half to even), then / the main blind rounded to a 24-bit significand (as section 7.7). Its caption on the Stats tab is "Action Profit, bb" (the stat's abbreviation; name "Action Profit, bbs") |
| 4Bet Range | As in General (§4.3), over the cases. Sample = the smaller of the two opportunity counts. |
| next-action stats | % of the opportunities where that action followed |

In an earlier comparison, the six Reports quick filters RC01–03, RM01, RC07 and RC08
selected the same hands as their Hand2Note counterparts across 102,507 hero hands.

### 10.5 Tournament Focus

Depth shows **Without all-in antes** alongside **All hands** when the selected
sample includes a hand where everyone was all-in from the ante (§7.2). The first
row recomputes hands, bb/100 and EV bb/100 after removing just those hands
(`depth.without_forced_antes`). Walks, voluntary all-ins and ordinary side pots
stay in the sample. With no hands left, the count is zero and both rates show `--`.
With no forced hands, the comparison is absent.

The graph, stack and position breakdowns, actual chip results, prizes and ROI keep
the full sample. The tournament list counts `forced_ante_hands` over each whole
entry and labels it **All-in antes only** when every recorded hand qualifies and
there is at least one. A $1 entry with one such hand and a $4 prize still contributes
$3 net won and has a 300% ROI.

Within one currency, **ROI** = `100 × sum(net won) / sum(invested)` over the same
tournaments with known results and complete, positive investment. Investment includes
the full entry price with fees for each entry and counted reentry, plus rebuys and
add-ons. A free entry with a paid add-on qualifies. A prize with zero investment counts
toward total net won but stays outside both ROI sums and the ROI sample. Without
qualifying tournaments there is no ROI. Buy-Ins Won requires a positive entry price.

The missing-result share for ROI uses only tournaments with complete, positive costs.
The separate assume-losses view treats missing finishes as having no further payout.
It still requires complete costs. See `backend/app/tournament_results.py` and
`backend/app/reports/tournament_focus.py`.

## 11. Hand times

Mimir Poker converts each hand's header time to UTC using the room rule
(`hands.played_at_utc`), adds the room shift (`played_at_shifted_utc`) and converts
that instant to the computer's local time (`played_at`). The calendar uses this local
time. The Hand2Note columns below record observations from 4.1.261 on 2026-11-01.

See `backend/app/clock.py`, `backend/app/clock_db.py`, `backend/app/date_filters.py`,
`backend/app/reports/{chain,split}.py` and `frontend/src/lib/reports/steps.ts`.

### 11.1 Reading the header

| Room | Hand2Note 4.1.261 | Mimir Poker |
| --- | --- | --- |
| GGPoker | no zone in the header; read as **UTC** | UTC (since STAT_VERSION 23; was the computer's clock) |
| PokerStars | the named zone is converted (bracketed ET time preferred); an unknown name reads as UTC | same |
| Winamax | states UTC | same |
| partypoker | the zone abbreviation is a fixed offset | same (unknown abbreviation: UTC; Hand2Note does not import the hand) |
| 888poker | no zone; the **computer's local time** | same |
| iPoker | no zone; the **computer's local time** | not read (iPoker support was removed; stored hands are kept out of the stats, `app/unsupported_hands.py`) |
| WPN | imports only the "Game Hand #" format; its time zone handling is not checked against Hand2Note | our parser reads the older "Game started at:" format, which Hand2Note does not import; not observable in Hand2Note: chosen the computer's local time |

The room shift: whole hours per room, added to the hand's start (and end). A changed shift
reaches the screens only after the statistics are rebuilt. Ours: the same, applied by the
rebuild (`clock_db.relocalize`).

### 11.2 What each screen reads

For calendar splits and date filters, subtract the configured day start in local
wall hours from `played_at`, then take its date. Day D runs from that hour on D
(inclusive) to that hour the next day (exclusive). Explicit timestamps are inclusive
and receive no extra shift. The hour of day always follows the local clock.

| Screen | Hand2Note 4.1.261 | Mimir Poker |
| --- | --- | --- |
| Hands list Date column | local (macOS: the local date and time; Windows: relative to now, "3 hours ago"); the tooltip shows the shifted UTC start as is | local (`played_at`) |
| Hour of Day split | local hour | local |
| Time of day filter (Session tab, Hour of Day row) | local | local (`hour` step) |
| Day of Week, Month of Year | UTC date of the shifted start | Local playing date for both grouping and filtering (`dow`, `month`) |
| Month, Year | Rows grouped by UTC date, row filters used local ranges | Local playing date for rows and their filters (`month` with `year`, `year`) |
| Date range (picker) | Local midnight to midnight after the last day, both included | Local playing dates, including the first and last date |
| Today, This Week, This Month, This Year | UTC calendar with the day start on the UTC clock | Local playing dates, weeks from Monday through Sunday. The client sends dates and the server applies the day start once. |
| Previous Year | 1 January last year through 1 January this year in UTC, no day start | Not offered |
| Last 24 Hours, Last Week, Last Month, Last Year, Last N units | Rolling intervals on the UTC clock | Rolling start sent as local time to the minute. Days are 24 hours, weeks are seven days. Months and years move the UTC date, clamping to the final day if necessary. The day start has no effect. |
| Last Session | the player's last session's range | the same session's first to last hand (`played_at`) |
| Sessions (building, break) | the hands' UTC ranges (shift included): a hand joins when its start minus the max break is before the session's end; the day start hour plays no part | on `played_at` (local): the same sessions except across the hour the clocks change (once a year) |
| Sessions (start shown, the session split's caption, live header) | local | local |
| Winnings graph | x axis = hand number, hands in shifted-UTC-start order; no date axis | hands in `played_at` order (the same order except the repeated hour when clocks go back) |
| Date-valued stats | local | none |
| Hand export folders (year / month / day) | the header's UTC time, **unshifted**, in local time | `played_at` (shifted local; differs only with a room shift; not changed) |
| Import date range | the same presets and ranges as the date filter | the same presets; not observed: whether Hand2Note compares the hand's shifted or unshifted start; chosen: `played_at` (shifted local) |

For example, 31 March 2026 at 23:30 UTC with no room shift is 1 April at 02:30 in
UTC+3. Hour of Day is 2. With a midnight start, the hand belongs to Wednesday, 1 April.
With a 05:00 start, it belongs to Tuesday, 31 March, including when opening the March
row. A hand exactly at 05:00 belongs to the new day. See
`backend/tests/test_hand_times_utc.py` and `frontend/tests/date-presets-utc.test.ts`.
