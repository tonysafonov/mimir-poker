# Study a decision in Mimir Poker

[Roadmap](../../ROADMAP.md) · [Desktop layout](MODERN-UI.md) · [Integration design](STUDY-API.md)

## Try a local study

1. Open **Home** or **Focus** in an empty workspace and select **Study a fictional
   example · 700 hands**. Check the database name and choose **Import fictional
   study hands here**. This adds 700 six-max cash hands to that workspace and selects
   January and February 2025. The separate **Use sample data** action loads the
   general 2,000-hand sample. From a populated workspace, open **Study & practice**
   and choose **Create a database for the example**, then confirm the import.
   Reopen the comparison with **Study & practice → Use example periods**.
2. Compare the **Fold** percentages and opportunity shares below. Choose
   **Review decisions** under BTN in B. There are 150 opportunities and 90 folds.
   **Cases only** shows those 90. **Pin and compare** keeps one decision visible
   as you move through the others. Answers here are temporary.
3. Select **Practise all opportunities** to draw from the full BTN sample, even
   if you were inspecting folds. Choose a question, number of decisions and a
   goal. **Save and practise** saves a spot and a separate local exercise together.
   Select **Unsure** to reveal the recorded action and queue this decision for
   review. **Skip** leaves the decision unanswered.
4. Choose **Pause exercise → Review again**, or reopen **Saved exercises** after
   a restart. **Continue** opens the remaining unanswered decisions. Each new
   answer to a decision replaces its review flag. The history retains previous
   attempts and optional reasoning.

For your own imported hands, use **Study & practice** from cash Focus, Stats,
Spots or Spot Review. **Study this** also appears on BB vs Steal stat details
and compatible saved spots. Select a single hero account, room and stake.
Both windows use complete local poker days with the configured start hour.
The study offers the previous equal-length period for a bounded date range,
or the two preceding whole months. If either period falls outside the available
dates, review the suggested windows before applying them. A local report draft
can reuse its original dates with **Use report periods**. Confirm any filters to omit.
A compatible spot carries its position and opener into preflop practice. A postflop
spot links to a separate preflop study. The global filter stays unchanged.
Cash and tournament Focus have separate checklists.
The tournament screen leads to Spot Review and retains its stack selection.

## The first question

> I folded my big blind more often this month. Did I change how I play?

A fictional cash player compares two closed periods at one stake. Each period includes
200 direct responses to a button or small blind open. No hand results enter the calculation.

| Opener | Earlier folds | Recent folds | Change | Share of opportunities |
|---|---:|---:|---:|---:|
| All | 90/200 · 45% | 110/200 · 55% | +10 pp | 100% → 100% |
| Button | 30/50 · 60% | 90/150 · 60% | 0 pp | 25% → 75% |
| Small blind | 60/150 · 40% | 20/50 · 40% | 0 pp | 75% → 25% |

The button opened in three quarters of recent opportunities. It used to be one quarter.
At the earlier rates, the recent mix predicts 150 × 0.60 + 50 × 0.40 = 110 folds.
**The change in mix explains the full observed gap.** Neither sample establishes the
player's true tendency. Different sizes, stacks or hands within those groups can still matter.

That is the product test. A report that flags a ten-point leak, recommends calling wider
or ranks this as lost EV has failed. A useful next question is whether the player can
explain a close decision against a button open. Start there even after a winning session.

## What is counted

The local report uses [the Core comparison](../../backend/app/study.py) and
P26F/C/R. Fold, call and re-raise share a denominator. A direct BB call after a
BTN open and an SB fold counts. If the SB calls or raises first, the BB decision
is outside the comparison. A covering shove contributes to all three denominators,
even when a raise is impossible. A dash means no opportunity. A measured zero is
shown as zero. The Wilson intervals describe individual rates. The mix explanation
requires both groups, unchanged within-group rates and an exact weighted match.

A practice round uses known hole cards and draws without replacement. It can
cover fewer hands than the report. The preparation screen shows coverage and
chart exclusions. The local [practice matcher](../../backend/app/api/study_practice.py)
supports first-in decisions before the BB and direct responses to a single open
on a six-max cash table. RFI practice includes checking whether to enter the pot
by raising, calling or folding. There is no postflop exercise or tournament chart.

## Exchange a coach assignment

Open **Practice → Coach assignment**. Preview the full JSON before saving
or accepting a file. The recipient chooses the player and dates on their own
device. The example asks for up to three decisions.

```json
{
  "kind": "mimir-assignment", "version": 1,
  "spot": "vs_open", "position": "BB", "opener": "BTN",
  "count": 3, "question": "How would a larger open change your choice?"
}
```

Use `"spot": "rfi"` and `"opener": null` for an unopened pot. Positions
follow EP, MP, CO, BTN, SB, BB in that order. The opener must act first.
A question has 1–500 characters. Choose 1–30 decisions. Unknown keys and
versions fail validation. The assignment contains no history, answers, player,
workspace or chart. Check the question for personal details before exporting.
A draft from a local integration follows the same review and save path.

## Supply a strategy chart

**Strategy chart → Download example format** provides a two-cell illustration.
The chart belongs to the player. The illustrative weights below are arbitrary.

```json
{
  "kind": "mimir-chart", "version": 1, "revision": "example-1",
  "format": "cash_6max", "spot": "vs_open", "position": "BB", "opener": "BTN",
  "open_bb": 2.5, "min_stack_bb": 80, "max_stack_bb": 120,
  "cells": {
    "88": {"fold": 0, "call": 0.9, "raise": 0.1},
    "72o": {"fold": 1, "call": 0, "raise": 0}
  }
}
```

Each supplied hand class needs all three weights, each from zero to one,
summing to one. An omitted class means no coverage. The matrix shows raise
weights. Select a cell to see all three. The downloaded BB vs BTN example covers
11 of 150 opportunities in B. An invalid replacement keeps the previous chart
and coverage. Use **Remove chart** to return to unrestricted practice.
Open size and inclusive stack limits tolerate only conversion noise up to
0.00000001 bb. Stack limits apply to the smaller starting stack of player and opener.
For RFI, use a null opener and open size. Limits then apply to the player's
own starting stack. A positive raise weight excludes hands without raise rights.
Both file types have a 128 KB input limit. Old range targets, reference
intervals and saved spot files keep their own formats.

## Local progress and limits

The [journal](../../backend/app/api/study_journal.py) stores fixed windows,
selection, definition version, chart snapshot, the shuffled list of hand IDs
and action indices, and attempts in the workspace database. It travels with
database backups. A workspace can have up to 250 exercises and 5,000 attempts
within 4 MiB. Clear an exercise or the whole history under **Saved exercises**.
This preserves the linked saved spots, goals and any hands attached there.

A saved spot contains position, table size and first raiser or unopened pot.
Opening it in Spots applies the current filters and can show a wider group
than the exercise. Reopen the exercise for its stricter rule and original
dates. **Since checkpoint** uses only complete days after the checkpoint.
For BB against BTN or SB it opens the BB comparison with both openers.
For other situations it opens the same practice setup for the new period.
A changed checkpoint or missing spot prevents that shortcut. Each queued
decision carries a local fingerprint of the original hand text. If a hand ID
is reused for different content or a legacy queue lacks a fingerprint,
create a new exercise to review it. Fingerprints stay out of assignments. Missing saved
decisions are never replaced. A changed database revision, including a
journal write, can trigger a recheck of the saved decision IDs.

**Presentation mode** hides the rail identity, stake, cards, goals and notes,
including unfinished private drafts. **Show cards** applies to that card for
the current presentation. Stop sharing before leaving Study or disabling this
mode. Check questions, chart labels and other free text before showing them.
The recorded play and chart are shown separately after the answer. Neither produces a correctness score.

## Product design and future work

The remaining sections describe the target experience and proposed research
checks. Features beyond the local workflows above depend on separate work,
including the external client and access controls in the [integration plan](STUDY-API.md).

## Decisions from four perspectives

| Perspective | What matters | Design decision | What would make us reconsider |
|---|---|---|---|
| Player | Find something to learn without sorting 100 stats | Start from the stat in context. Show one comparison, its explanation and the decisions | Players cannot find the entry after their first import |
| Coach | Inspect the student's reasoning before seeing the result | Pause immediately before the action. Save a question and a follow-up on comparable hands | Coaches repeatedly need to prepare exercises in a spreadsheet |
| UI and UX | Preserve table context, selections and trust | A study panel in the existing shell. Keep the scope and return path visible. Use the same report for an assistant's cited result | Users confuse a temporary comparison with the global filter |
| Product owner | Deliver a useful review quickly and support integrations without maintaining a second stats engine | One vertical slice, one supported API and an MCP adapter. Require parity and offline use before adding breadth | A second spot needs bespoke clients or a different permission model |

## What the player sees

1. **Enter from Stats.** Open Fold to Steal, BB → **Study this**. Show a short definition
   with the two possible openers. Also offer this entry on a compatible saved spot.
   Once Focus ships, its card can open the same view. No new top-level tab.
2. **Check scope.** Show hero, cash, room, stake, table format and both time windows.
   Default to the selected closed range and the preceding equal calendar span in the same
   time basis. With no bounded range, offer the last two complete months and ask the player
   to apply them. Never switch to a different stake to fill a thin sample. Unsupported
   filters appear by name with an explicit edit action. Cancel restores the original view.
3. **Compare.** Lead with counts, rates and the difference in percentage points. Show
   opportunities by opener beside the rates. Expand a row for intervals, exact definitions
   and exclusions. Offer Fold / Call / 3-bet on the same denominator. Use a descriptive
   sentence generated from the counts. Show the mix explanation only when the arithmetic
   actually supports it. A frequency gap alone carries no grade.
4. **Inspect.** Choose a row and period, then **Review decisions**. Default to all
   opportunities in that cell, including folds. Offer the numerator as a separate choice
   with its own count. Show all matching decisions locally, with a short shuffled queue
   for practice. Do not sample by pot size, showdown, mistake label or profit.
5. **Decide.** Show positions, stacks, cards and prior action. Hide the player's action,
   board to come and money won. Ask “What would change your choice?” Record a choice
   or “Unsure”, then reveal the recorded action. Show a difference neutrally. A recorded
   action is no answer key. The full replayer is one deliberate step further.
6. **Follow up.** Save the situation to Spots, attach selected hands, set a target in
   the player's own words and mark a checkpoint. Show exactly what will be saved.
   On return, compare matching decisions since the checkpoint with the original baseline.
   If there are none, let the player revisit marked decisions. Never encourage more play
   just to reach a sample size.

Keep one primary action per state. On a wide screen put decisions beside the comparison.
At narrow widths stack them, keep row labels with both values and return focus to the
trigger on close. Use the existing [shell](MODERN-UI.md), tokens and EN/RU glossary.
Use actual buttons, visible keyboard focus, named column headers and text for every
difference. Announce scope changes and errors. Never rely on hue or hover for uncertainty.
Hide currency and names in presentation mode. Hide cards until the player chooses to reveal
them in that mode. Respect reduced motion.

### When the answer is incomplete

| State | Show | Recovery |
|---|---|---|
| No eligible decisions | “No direct replies in this period” and a blank rate | Edit dates or return to Stats |
| Small sample | Count and 95% interval alongside the rate | Review examples, suppress prioritisation |
| One opener absent in a period | Missing group's count and no rate | Omit the mix explanation |
| Partial or overlapping periods | Exact conflicting bounds | Fix the windows before comparing |
| Filter or reference mismatch | Which constraint differs | Edit explicitly or keep the observed report alone |
| Import, rebuild or definition change | “This comparison needs refreshing” | Rerun both sides. Never combine old and new counts |
| Evidence cannot be reproduced | Exact limitation and original scope | Disable the affected drill-down. Never open a broader set silently |
| Room excluded from integrations | Local explanation before pairing | Try fictional data. No override in an agent prompt |

Use the [Field sample rules](FIELD.md) where applicable. A zero numerator with a positive
denominator is a measured zero. Small samples still open. Rank later Focus candidates by
recurring opportunities and useful comparisons with sufficient evidence. Explain the
ranking and let a player dismiss it. Keep a coach's target, field observation, strategy
chart and measured play as four separately labelled sources.

## How a coach runs the same lesson

**Prepare.** Select “BB facing a button open”, include a question such as “How would a
larger open change your choice?” and set three decisions. Preview the exact matching rule.
An exercise can be completed on the student's device. Offer a fictional example if the
student has no matching hands.

**Discuss.** The student answers before the coach reveals the recorded line. Keep “Unsure”
distinct from a disagreement with the recorded action. Attach a short local rationale and
one follow-up question. Allow skipping a hand. Keep private notes out of integrations.

**Repeat.** Reopen the same definition after a checkpoint. Compare sample, mix and
frequencies on fresh decisions, and show the student's previously marked questions.
Changed frequency alone does not prove improvement or causality. A missing checkpoint,
changed reference or deleted hand gets a visible warning. Never silently replace a cohort.

**Take home.** A later assignment file contains a versioned recipe, a question, a decision
count and optional reference requirements. Preview every field, including free text, on
export and import. Exclude identities, room history, answers, notes, local keys, hand IDs
and results. A student maps it to their own scope and approves locally. No remote access,
student directory or automatic upload. Reuse the existing spot file when it can express the
whole task. Preserve old readers by using a separate format for richer assignments.

## The assistant experience

**Settings → Connections** starts with a fictional study. Show the install command and
a copyable client configuration generated for the local executable. Never include a
credential. The connection test checks discovery, reads the example and opens the
matching local comparison. “App closed”, “Client waiting”, “Version unsupported” and
“Access ended” each have a specific next step.

From the report, choose **Allow assistant access**. Preview exactly the aggregate cells
available and the expiry. State that the connected client may send answers to a remote
provider. Keep access off until the player approves this study. Show a persistent indicator,
recent operations and **Stop access**. No user needs to create an API key for a model in
Mimir Poker. See [the access contract](STUDY-API.md#access-and-data-boundaries).

Offer three starting questions in context.

- **Explain the change** — compare both periods and check opener mix.
- **Check the sample** — show how often each decision arose and where evidence is thin.
- **Prepare a review** — select an evidence reference and suggest a question. The player
  opens the decisions inside Mimir Poker and approves any saved work.

Each result includes a short reference. Selecting it in the local activity list reproduces
the exact row. A client that cannot display links can quote the reference. No agent output
executes code or changes filters, notes or saved work. Show the computed report separately
from assistant prose. The external client controls what its model says.

## Next studies and extension boundaries

**Start with a marked hand.** From Hands, pick the decision to study. Show which
conditions were inferred, then let the player widen one at a time. Pin a second
example alongside the first. Highlight changes in position, stack, opening size,
board and prior action before revealing either result. If other variables differ,
list them so a coach can explain why the pair cannot isolate a single cause.

**Select the right measure.** “How often did I call with this hand class?” divides
by opportunities holding the class. “What was in my calling range?” divides by calls
with known cards. Show both labels, known-card coverage and the missing count. For
opponents, explain that shown cards can be a selected subset. For a future Focus
sort, let coaches choose opportunity count or total pot size at the decision in bb.
Keep cash and tournament results separate. Explain that pot volume measures exposure.

| Question | Additional capability | Guardrail |
|---|---|---|
| “Am I defending differently against 2.5 bb opens at 100 bb?” | Exact sizing and effective-stack filters | State units, boundaries, all-in handling and dropped cases |
| “Where did I check back more in 3-bet pots?” | Formation, initiative, texture and street opportunities | Count eligible decisions before showing a board breakdown |
| “How does my field respond to river bets?” | Field report by size, against me and against everyone | Preserve separate denominators. Never infer a bluff rate from unshown cards or identify a bot |
| “Which hands differ from my chart?” | User-supplied weighted actions matched by format, position, stack and size | Show coverage and unsupported cells. Mixed strategies allow multiple actions |
| “Can my coach reuse this across students?” | Portable exercises and local progress | Keep private answers on the student's device |

## How to decide whether to ship

Use fictional data in moderated tests. Proposed gates, with no automatic analytics.

- At least four of five new players independently find the mix change and open a matching
  decision within three minutes. Ask them what the ten points mean before prompting.
- Two coaches can prepare and repeat an exercise without seeing outcomes early. Ask them
  to identify exactly which data would travel in the assignment.
- A developer unfamiliar with the backend reproduces the table using the documented API
  and one MCP client. Every count and evidence selection agrees.
- Every participant can identify the external recipient, stop access and explain what a
  client may retain. Any accidental disclosure, silent scope change or mismatched count
  blocks that release. Collect feedback by consent only.

For a follow-up study, ask returning players whether they reopened their saved question
and could explain one decision differently. Do not use hands played, winnings or assistant
message count as success metrics.
