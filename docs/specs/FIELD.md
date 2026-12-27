# Field tab

The full version of the Opponents tab, presented as **Field** (Russian "Поле") with two parts:
**Field** (the default) and **Names**. Contract: `frontend/src/lib/opponents/types.ts` (every
request and response below, field by field); block props: `frontend/src/lib/opponents/blocks.ts`;
request plumbing: `frontend/src/lib/opponents/params.ts`. This spec replaces the "Opponents"
section of `MODERN-UI.md`, which keeps a short pointer here.

Mimir Poker defines the Field groups and thresholds (§16.2). General cells use the
same definitions as [Stats](H2N-COMPATIBLE-STATS.md), applied to other players'
seats. Field shares [postflop price bands and preflop opening sizes](BET-SIZING.md)
with the stat popup. Section 6.2 describes how Field measures raises.

## 0. Purpose and principles

How players and coaches read a player pool, done from the user's own database:

1. **His own field, no shipped norms.** Every baseline is counted from the user's hands. Nothing
   ships a "good" number, a grade or a region label. A coach's numbers come in only as a loaded
   reference file (`lib/reference-file.ts`, the bar's comparison), named as such.
2. **Required next to actual.** For a bet size, the fold share it needs (risk / (pot + risk), plain
   arithmetic) stands next to what the field actually folded; for a call, the share of bluffs it
   needs stands next to what was shown.
3. **Every number with its sample and a 95% interval, and its source named.** A frequency is drawn
   as value + interval + sample (the interval may sit in the tooltip where samples are huge, §4.2);
   a number under its sample threshold is faint or replaced by its count (§16).
4. **The field works without stable names; names don't.** GGPoker hashes names: a name lasts a
   session or two. Seats add up regardless. Each part says so once (§2.3, §14.1).
5. **"Worth a look", never a verdict.** No sentence states what the field does wrong ("the field
   under-bluffs"), no colour marks a field number good or bad, no "exploit" wording. Differences are
   shown in a neutral colour with numbers and "worth a look".
6. **"Against everyone" and "against me" are always apart** (§1.2, §1.3), each labelled.

What it does not do: no norms, no verdict words about the field, no in-play advice (nothing reads
live tables), no extension of the legacy Extras Population page (`api/population.py`,
`stats_engine.py`). Everything is built on the H2N engine's stored columns, the stored facts and
the new stored bet facts (§6).

## 1. Words

### 1.1 Target and field

- **Target**: who the screen reports on, the rail's player: the hero (default), another player, an
  alias, or a multi-select (`lib/players/types.ts` `PlayerTarget`). `FieldTargetKind` in
  `blocks.ts`.
- **Hero target**: every target id is a hero account of the workspace (`heroes.hero_account_ids`).
- **The target's hands**: the hands the Stats tab counts for the target under the filter's matrix
  steps (`matrixChain`, the same request as GET /api/general). Every Field number lives inside these
  hands.
- **Field seat**: a `hand_players` row of those hands that is H2N-valid (`COALESCE(h2n_valid,
  TRUE)`), in the request's session type (`Target.hp_scope()`), and not left out:
  - hero target: every hero account is left out (a second hero account never counts as an
    opponent);
  - otherwise only the target's ids are left out (an alias: all its players). The hero is part of
    an opponent's field, so "against <name>" includes the hero's answers to him.
  Not checked against Hand2Note: chosen. The v1 field cells (§4) follow the same rule from this
  version on. One helper owns it: `app/field_cohorts.excluded_ids(db, ws, target)`.
- Field numbers are sums over seats, not averages of players: a player with many hands weighs more.
  The intervals are over seats (or bets, or answers), not over players. The screen says so in the
  "How these are counted" tooltip (§2.3), and every cohort number shows "from N players" (§4.2).

### 1.2 Against everyone

A number "against everyone" counts the field's decisions where the target was **not** the player
they answered: bets by field seats made when the target was no longer in the hand (he had folded
earlier, or was not dealt in). Every bet the target was still in the hand for is left out, whether
he answered it or not: a target who folds to a 3-bet made before he acted was in the hand when the
open was made, so that open is on neither side (leaving out only the bets he answered would keep
exactly the opens re-raised before him and tilt the preflop rows towards raises). In the hero's own
database this is "how they play against each other", the pool without the hero's own influence.
Labelled **"Against everyone"** (Russian "Против всех").

Read from stored columns per target hand (`field_bets._Ctx.in_cte`): the target is in for every bet
when he never folded (`went_to_showdown`, or `is_winner` without a showdown), for every bet of a
street before one he saw (`saw_flop` / `saw_turn` / `saw_river`), and on his last street for every
bet at or before his last action there (his own `hp_bets` row, or an `hp_bet_answers` row keyed by
the bet it answers: a fold answers the street's last bet before it). Not checked against Hand2Note:
chosen.
The field table's All column is the one exception: it counts every decision of the field, the
target's included, and says so in its sub-caption (§4.2).

### 1.3 Against me

A number "against me" counts the field's decisions answering the target: the field's answers to the
target's bets (§7-§8), the field seats whose stored vs-user bits name the target's seat (§4.3), the
bets the target called (§9). Labelled **"Against you"** for the hero, **"Against <name>"** for
another target. Two definitions are used, each named where it is used:

- **Answers** (§6-§9, §13): from the stored bet facts, which record who answered which bet. Works
  for any target.
- **Vs-user bits** (§4.3, General cells only): stored per seat against the hand history's hero
  (`h2n_vs_seat`), counted as the Stats tab counts its vs-you values. Readable only for a hero
  target; otherwise `FieldResponse.vs_me = 'not_hero'` and the column says "Counted against your
  accounts only".

## 2. Screen

### 2.1 Route, rail, parts

- Rail label **Field** (`t('Field')`, Russian "Поле", the existing entry), icon unchanged (Users).
  Path **`/field`**. The tab id stays `opponents` (`ModernTabId`), and the files stay in
  `views/modern/opponents/`, `components/opponents/`, `lib/opponents/`.
- `/opponents` redirects to `/field` (`OLD_SCREEN_REDIRECTS`), keeping its query string. A stored
  last route `/opponents` resolves to `/field`.
- Two parts, switched by a `Tabs` control at the top of the screen (not a route): **Field** (default)
  and **Names**. The part is the URL's `view` query parameter: absent = Field, `view=names` = Names.
  `player=<id>` opens the Names part with that player's panel open; `note=add` additionally opens
  the note editor in add mode. The switch replaces the query string (`replace: true`).

### 2.2 Layout of the Field part

Top to bottom, one column on narrow windows, two columns at `xl` where noted:

1. **Header strip** (§2.3): the cohort switch, its counts, the GG line, the mixed-scope line (§4.5),
   the comparison picker (§12).
2. **Who sits with you** (§5): composition now and over time. Full width.
3. **Response to your bets** (§7): the main block. Full width.
4. Two columns at `xl`: left **How the field plays** (§4.2) and **Where you differ** (§4.4); right
   **What they show down** (§9) and under it **How you do against them** (§10). The two columns are
   of about the same height, so neither leaves a void beside the other: both stretch to the taller
   one and each column's last panel (Where you differ, How you do against them) grows to its foot.
   Not checked against Hand2Note: chosen.
5. **How they fight back** (§8), full width: its size and position tables need the room.
6. **Worth a look** (§11): the hero audits, a row of cards.

Every block is a `Panel` with its `PanelHeader` title (Who sits with you and Calling all-ins
included). A table that may run wider than its panel (the response grid, the field table, the
fight-back tables) pins its first column (the row names: `components/opponents/table-pin.ts`,
opaque only while the table overflows) and keeps its horizontal scrollbar visible
(`scrollbar-visible`), so hidden columns are evident.

Blocks 3 to 6 are wrapped in `components/opponents/LazyBlock.tsx` (owned by the frame): a block
mounts, and so sends its requests, only when it scrolls within one viewport of the screen; until
then it holds its skeleton's height. This keeps the arrival at three requests (field, composition,
You), plus the response grid's own when it is already within a viewport, instead of eight. The
grid's placeholder and its loading skeleton are about the grid's height (`h-[100rem]`, twenty
skeleton rows), so the blocks below it stay out of reach until the user scrolls.

Tournaments (`session_type = tournament`): the cohort switch is replaced by one line (§3.3); blocks
2, 4, 5 and 6 show with their tournament states; a **Calling all-ins** block (§13) is added after
block 3.

The Names part (§14): the name list on the left, the panel on the right (`Sheet` on narrow
windows).

### 2.3 Header strip

- **Cohort switch** (`ToggleGroup`, §3.1): All opponents / Fish / Regs / No type. Under the switch
  the chosen cohort's counts from `FieldResponse.groups`: "80,000 seats · 500 names · 20,000
  hands" (`grouped`). Each choice's tooltip says who is in it (§3.2: set by hand, a rule of the
  user's, the reg rule with its minimum hands).
- **The GG line** (the Field part's one statement of it, under the switch) when any room of
  `FieldResponse.scope.rooms` hides names (`UNSTABLE_NAME_ROOMS`, `unstableRooms`): "GG Network
  changes names every session or two. The field adds up by seats and stays readable; a name's
  numbers describe that name only. Your reg rule types a name from N hands, so most GG Network names
  are under No type. A Fish or Reg rule of your own (Settings › Regular) can type them from fewer
  hands." With several rooms, the line names those that hide names.
- **How these are counted** (a `Tooltip` on an info icon next to the switch): "Opponents' seats in
  your hands of this filter, all added up: a player with more hands counts more. Intervals are 95%,
  over seats, bets or answers; with few players they are narrower than the spread between players.
  No number here is a norm."
- **Mixed-scope line** (§4.5) and the **source line** (§12) under the strip.

### 2.4 Requests

Every Field block reads with the **Stats tab's request** for the same target:
`matrixParams(ws, target, matrixChain)` plus the session type (`FieldParams`), from
`useModernFilter()` (`matrixChain`, never `toQuery(new Date())` again), narrowed by the compare
picker when it picked a pair (§12). The parameters go through `lib/opponents/params.ts`
`fieldSearch` / `getFieldJson`, and the cache keys are `queryKeys.field(part, params)`
(`['general','field',part,params]`: heavy, refreshed after imports, refetched after alias edits)
except the v1 groups (`queryKeys.opponentsField(params)`, kept). The cohort travels as the `cohort`
parameter (§7-§9) and is part of the key.

- The Field part reads **matrix steps only**. The filter's other steps (spot steps, `covering`,
  `pot`, `raiser`, card steps) are not applied; one line says so: "Situation steps are not applied
  to the field: it reads whole hands. The Names part applies them." (the scope strip says the same
  for this part, §17.5).
- The Names part reads the **whole chain** (the players split), as v1.
- The screen is no longer gated on `POST /api/reports/spot`: the Field part's empty state comes
  from `FieldResponse.hands`, the Names part's from the split.

### 2.5 Block contract

Each block of the Field part is a component that takes a `FieldBlockContext` (`blocks.ts`) and owns
its own requests, skeleton, error and empty states. Blocks never read the global filter. The frame
builds the context once per render: `params` (A side), `compare` (B side or null, §12), `cohort`,
`sessionType`, `targetKind`, `targetName`, `rooms`, `openSteps`, `canOpen`.

### 2.6 Click-through

A clickable number opens the target's own hands it was counted from, in Hands (`/explore/hands`) or
Results (`/explore/results`; a small menu on the cell: Open hands / Open in Results). The frame's
`openSteps(steps, to)` builds the new filter with the pure op `withCellSteps(filter, steps)`
(`lib/opponents/open.ts`), then navigates. The Field counted only scope and matrix steps, so the
opened hands must not be narrower or wider than the count:

1. Keep the filter's scope steps (date, stakes, mode, session) and its plain steps whose kind is in
   `MATRIX_KINDS`; drop every other step (spot steps, `pot`, `raiser`, `covering`, card steps,
   `result`, ...).
2. For each step of `steps`, in order: a `pos` step is **intersected** with the filter's `pos` step
   (empty intersection → `withCellSteps` returns null: nothing opens); a `date` step is **clipped**
   to the filter's date range (empty → null); another plain step replaces the filter's step of the
   same kind (as `pushStep`); spot steps (`row`, `line`, `betsize`, `faced`, ...) are appended in
   order.
3. `canOpen(steps)` = `withCellSteps(filter, steps) !== null`; a number whose steps can't open is
   drawn as not clickable.

Only numbers with non-null `steps` are clickable. The field side of a cell ("against everyone") is
never clickable: no step selects other players' bets; its tooltip says "Other players' bets after
you folded: no filter opens them" ("after <name> folded" for another target, §1.2). A cohort other than All is not carried into the opened hands (no step says "this
answer came from a fish"); the action then reads "Open all N of your bets of this size" with N =
`ResponseCell.open_bets`, and its tooltip "Not only those answered by <cohort>".

**Open counts.** Every clickable number says how many hands it opens, from the backend: N =
`ResponseCell.open_bets` (§7), `AuditCard.open_hands` / `AuditRow.open_hands` (§11.1). Where the
counts differ, show both ("12 bets answered by a fish · opens all 40 such river bets").

**Pill labels.** The opened filter shows each step as a pill. Every `row`, `betsize`, `line`, `hv`
and `faced` step a Field endpoint returns carries `label`, never an internal code (no `P02`,
`RC01`, `pre_open_2_25bb`, `bet_35_50`, line notation or category keys). Row names
come from Stats ("Raise 1st In", "Continuation Bet Flop", "2nd Barrel Turn").
Bet Sizing supplies "Raise >2–2.5bb" and ">35–50% pot". An `hv` step joins the
Reports category names ("Nut flush blocker, Missed draw, Ace high, High card").
The open-shove `faced` step takes the Spots tree's name ("Open Raise All-in").
The table lists the labels for line steps.

| Where | Line | Label |
|---|---|---|
| §7.2 `river_barrel` | `turn: H:B[last] \| H:R[last]; river: H:B` | River bet after a turn bet or raise |
| §9.1 vs-me bettors total | `<street>: V:B > H:C[skipc]` | Called a turn bet / Called a river bet |
| §9.1 vs-me callers total | `<street>: H:B > V:C` | Turn bet, called / River bet, called |
| §11.1 fish card | `river: H:B` | River bet |
| §11.1 calls card | `river: V:B > H:C[skipc]` | Called a river bet |
| §11.1 delayed `ip` | N02 widened | Faced a delayed c-bet on the turn, in position |
| §11.1 delayed `oop` | N04 widened | Faced a delayed c-bet on the turn |
| §11.3 check-back | `river: V:X > H:X[ipl]` | River checked behind |

`pos`, `pot`, `stack`, `covering`, `bounty`, `date` and `result` steps come without a label: the
frontend's `stepLabel` captions them in the interface language. The labels are English; the pill
draws row, betsize, line, `hv` and `faced` labels through `st()` (`stepLabel`,
`lib/reports/steps.ts`): the line labels' and Bet Sizing buckets' Russian entries are in the
Field's area files (`ru/field-showdowns.ts`, `ru/field-bets.ts`), the hand-value categories' and
the Faced rows' in `ru/server.ts`. A joined `hv` label is translated name by name.

### 2.7 States (every block)

- **Loading**: the block's skeleton in its shape (rows, columns); the header's counts as
  `Skeleton` lines. A refresh keeps the old numbers as they are and shows "Updating…" in
  `text-subtle-foreground` in the block header (as the Stats tab does; no lowered opacity).
- **Error**: the block says what failed in words (`loadErrorWords`: the server is older, did not
  answer, could not read the filter, failed while counting) with **Try again**; other blocks stay.
- **No hands at all**: the shared `EmptyState` (import call). **No hands for the filter**
  (`FieldResponse.hands === 0`): `EmptyState` no-match with Clear filters (`clearEverything`).
- **Thin sample**: per §16: under the hide threshold only the count shows ("7 bets"), under the
  thin threshold the value is faint (`text-subtle-foreground`, never opacity) and keeps its
  interval.
- **Bet facts being filled in** (`unstored > 0` on a bet-facts response, §6.6): one line in the
  block: "Bet numbers are being filled in: N of your hands are not counted yet." The numbers shown
  are the counted ones. While its answer has `unstored > 0` the block re-asks every 15 s
  (`FILL_POLL_MS`, `pollWhileUnstored` in `lib/opponents/params.ts`; paused while the window is
  hidden), so its numbers and the line follow the fill and the line goes once it is done. Not
  checked against Hand2Note: chosen.
- **Tournaments**: §3.3 and each block's own tournament line.
- **Alias target**: the field leaves out all the alias's players. Vs-user General counts (§4.3) are
  read only for a hero target.
- **Opponent as target**: every heading and label takes the name (§2.8); the hero is part of the
  field; vs-user General counts are absent with the line "Against <name>: counted against your
  accounts only."
- **Comparison active**: §12.
- **Player gone** (the rail's player deleted): "This player is no longer in the database" with Back
  to the hero (v1).

### 2.8 Headings when the target is not the hero

With `targetName` set (an opponent, an alias, a selection named by the rail), every heading and
label that says "you" takes the name. Each block owns the words of its own headings (an i18n key
with a `{name}` placeholder, never a built string), following this table:

| Hero | Other target |
|---|---|
| Who sits with you | Who sits with <name> |
| Response to your bets | Response to <name>'s bets |
| Against you | Against <name> |
| How you do against them | How <name> does against them |
| When you called (§9) | When <name> called |
| What they called you with (§9) | What they called <name> with |
| Where you differ from the field | Where <name> differs from the field |
| You (column) | <name> |
| Worth a look (cards about your play) | Worth a look: <name>'s hands |
| By your depth / Against your all-ins (§13) | By <name>'s depth / Against <name>'s all-ins |
| Open your N bets | Open <name>'s N bets |

## 3. Cohorts

### 3.1 The switch

Four choices, in this order: **All opponents** (`all`), **Fish** (`fish`), **Regs** (`reg`), **No
type** (`untyped`). The switch is the screen's state, kept per workspace in `localStorage`
(`ohm.field.cohort.<ws>`), not in the global filter: a cohort says who answered, which no filter step
expresses (the `vs` step is about who was dealt in). A stored `marker:<id>` of the retired By marker
choice reads as `all` (the backend refuses it with a 422).

What the cohort changes:

| Block | Cohort applies to |
|---|---|
| Composition (§5) | not applied: it shows every type |
| Response to your bets (§7) | the players still to answer the bet (§6.4): a bet counts when every one of them is in the cohort |
| How they fight back (§8) | the answering player |
| What they show down (§9) | the bettor (bettors' mix), the caller (callers' mix) |
| How the field plays (§4.2) | the columns shown next to All |
| How you do against them (§10) | not applied (hand-level `vs` rows) |
| Worth a look (§11) | not applied |

### 3.2 Definitions

Not checked against Hand2Note: chosen. A cohort is the player's **class** (§14.5), one resolution in
`app/player_markers.py` read by every place that shows or counts a class (the Field's cohorts, the
Names list and its filter, the name panel, the replayer's seats, the player dialog, the Extras player
page, the players split rows, the hand-level `vs` step and the spot tree's regulars baseline and
`vs` level):

1. **Set by hand**: `players.color_tag` is `'1'` (Fish) or `'2'` (Reg).
2. Else **the user's rules** (Settings › Regular, `config.player_class_rules`, §14.5): the Reg rule,
   then the Fish rule; a player both rules match is a Reg.
3. Else **the reg rule's verdict** (`player_classifications.is_reg` in the workspace, the user's reg
   rule in Settings › Regular) when he has at least the reg rule's `min_hands` valid cash hands
   (`player_classifications.hands >= min_hands`). With the range profile, a player below the
   minimum stays untyped even if the volume override says Reg.

   The **6-max cash profile** is the default for new installations. On creation of the database
   file, `settings.six_max_default` records that choice before the first rebuild fingerprint.
   Existing files keep their saved profile, or ranges if no profile was saved, even when
   `config.game_types` is absent. Reset restores the file's original default across workspaces.
   Switching profiles preserves saved ranges and requires a rebuild only for existing hands.

   The 6-max profile replaces only this third step. It uses valid cash hands at six-seat
   tables, including hands played short-handed.
   The general marker counters still cover all valid cash hands. Thresholds are Mimir Poker
   choices, not checked against Hand2Note's output.
   - Require at least 10 hands and 8 opportunities each for VPIP and PFR. The VPIP-only
     rule needs no PFR sample. Gap = VPIP minus PFR in percentage points, before rounding.
   - Fish from 10 hands with VPIP ≥ 55% and gap ≥ 25, or at least 3 limps and Limp ≥ 30%.
   - From 20 hands also count VPIP ≥ 40% with gap ≥ 15, or at least 3 limps and Limp ≥ 20%.
   - From 30 hands also count VPIP ≥ 30% with gap ≥ 20, or VPIP ≥ 55% regardless of PFR.
   - Reg from 20 hands with VPIP ≤ 32%, PFR ≥ 10%, gap between 0 and 10 inclusive,
     and Limp ≤ 10% across at least 8 limp opportunities. Volume alone never sets Reg.
   - A player matching neither class has a NULL verdict at any sample size.
   - On the player card, show a separate sample-size guide for an automatic 6-max
     verdict only. Low below 50 hands, medium at 50–99, high from 100. This is a
     prompt to check the sample size. No probability of correctness is implied.
4. Else **No type** (`untyped`): no verdict, fewer than `min_hands` valid cash hands and nothing set by hand or
   matched by a rule, or no classification row (no valid cash hand: every tournament-only player).

- **Fish** (`fish`) / **Regs** (`reg`): the players whose class is Fish / Reg. The switch's tooltips
  say it: "Fish: players you set as Fish, players your Fish rule matches, and players your reg rule
  calls fish with at least N hands. Other names with fewer hands are under No type." and "Regs:
  players you set as Reg, players your Reg rule matches, and players your reg rule calls regs
  (Settings › Regular)."
- reg + fish + untyped = all, for seats and players; hands overlap (a hand has many seats).
- The classification is **as of now**: a player's class is read at query time, not as of the hand.
  The composition block (§5) says so under its chart: "Types as your rule reads the players today."
- The hand-level `vs` step (§10's "Tables with a Fish" / "Only regs") reads each opponent's class
  the same way: `fish` = at least one opponent is Fish, `regs` = every opponent is Reg. A name with
  too few hands for the reg rule and nothing set by hand or matched by a rule is No type: no fish,
  and he keeps a table out of "Only regs". Its wording names the class: "Tables with a Fish", "at
  least one opponent is Fish", the chip "Table with a Fish". A mark set by hand shows at once in
  every cache that reads classes (the mark counter and the rules' hash are in their keys).

SQL (`app/field_cohorts.py`): one CTE / subquery `pt(player_id, t)` per request gives each player of
the workspace his class (`'reg' | 'fish' | 'untyped'`, from `app.player_markers.class_sql`), built
from `players p` LEFT JOIN `player_classifications pc`; a cohort is a semi-join on it. Validated
integers and the rules' bounds (validated floats) are inlined as v1 does, so no `?` parameter order
runs across the group expression and the WHERE.

### 3.3 Tournaments

The classification reads cash hands only, so in tournaments every seat of a tournament-only player
is No type and Fish / Regs are close to empty. The switch is replaced by the line "Tournaments: the
field is not split by type (your reg rule reads cash hands)." and every request sends `cohort =
all`. Classes still show in the Names part: set by hand, and by a rule or the reg rule from the
player's cash hands (the Names list says "Fish and Reg from cash hands." once in tournaments).

### 3.4 Switch states

- **A cohort with 0 seats** (`groups[k].seats === 0`): its choice is disabled with the tooltip "No
  seats of this type in these hands."
- **The stored cohort is disabled** (or a retired `marker:<id>`): the frame falls back to `all`
  before requesting and drops the stored value.
- **A cohort too thin to read by size** (§7.3): the response grid says so once instead of a grid of
  counts.

## 4. The field (GET /api/opponents/field, v2)

### 4.1 Backend

Module `app/opponents_field.py` (extended), router `app/api/opponents.py`, cohort SQL in the new
`app/field_cohorts.py`. Pydantic models `FieldVsCell`, `FieldGroup`, `FieldScope`, `RoomRef`,
`FieldResponse` mirror the contract field by field. Parameters: GET /api/general's; no new ones.

- Field rows (`field_where`): as v1, with the left-out ids of §1.1 (`excluded_ids`).
- `groups`: `all`, `reg`, `fish`, `untyped` (always, in that order).
- Counting, three passes in total:
  1. **One** General aggregate pass grouped by the cohort `pt.t` (the cohorts partition the seats):
     `_aggregate_query(where, hands_join=False, group=<key expr>, joins=<the pt join>)`. `all` is
     the sum of the cohorts (`_merged` adds Counts).
  2. One distinct-count pass: `COUNT(*)` seats, `COUNT(DISTINCT player_id)`, `COUNT(DISTINCT
     hand_id)` with `GROUPING SETS ((t), ())`; plus the per-group top-five seat share
     (`top5_share`: seats of the five players with most seats in the group / group seats).
  3. The vs-me pass (§4.3), grouped by the same key.
- `type_rule.min_hands` from `get_reg_rule(db)`.
- `scope` (§4.5): rooms / stakes / table sizes of the target's hands (from the target subquery,
  joined to `hands`), and the same three over every hand of the target of this session type (no
  chain), each by hands descending.
- `app/api/general.py` gains two optional parameters, its SQL unchanged without them:
  `_aggregate_query(..., joins: str = '')` (extra JOIN text after `hand_players hp`) and
  `_stored_vs_user` accepting a list of hero ids (joined on the seat, §4.3).
- Cache: as v1 (LRU of 32, cleared by `data_generation.on_bump`, not stored when the generation
  moved), key extended with the hero account ids, the class rules' hash and the manual class
  counter (§17.2). Target: < 1.5 s cold on 225k hands, the three passes together.

### 4.2 How the field plays (table)

Rows `FIELD_ROWS` (v1: VPIP, PFR, 3-Bet, Fold to 3-Bet, Steal, Fold to Steal SB / BB; C-Bet, Fold
to C-Bet, AFq per street; WTSD, W$SD, WWSF). Columns:

| Column | When | Number |
|---|---|---|
| All opponents | always | the `all` group's cell: value + sample; the interval in the tooltip (over a million seats it is ±0.1). Sub-caption "all their decisions, those against you included" ("those against <name> included", §2.8) |
| <Cohort> | the switch is not All, cash | that group's cell, value + interval + sample, "from N players" in the header |
| Against others | `vs_me = 'ok'` | the shown cohort's (or all's) cell minus its `vs_me` (action cells only): their decisions not against the target |
| Against you | `vs_me = 'ok'` | the shown cohort's (or all's) `vs_me` cell |
| <B side> | §12 on | the B side's cell for the same cohort |
| <Reference> | the bar's Reference comparison | the file's value by General cell id (`referenceCompareCells`) |
| You | always | the target's own cell from GET /api/general (Stats tab cache) |

- Interval: Wilson 95% on `cases / opps` (`wilsonBand`), drawn as "23.8 [23.1–24.5]", the sample in
  the tooltip and as the small grey count under the thin threshold. Expression cells WTSD, W$SD,
  WWSF and AFq are proportions: their interval is Wilson on the count over the denominator read
  from the cell's `inputs` (the pair whose ratio is the value; W$SD: `won_at_showdown` /
  `went_to_showdown` among hands with a flop action, as in Stats §4.7), and that denominator
  is the figure's sample (level, gaps, §14.7). Only when the inputs are not such a pair: Wilson on
  `round(value × sample / 100)` of `sample` (not checked against Hand2Note: chosen).
- A cohort column whose group has `top5_share > TOP5_WARN_SHARE` gets a note under the header:
  "Five players hold most of these seats: the interval is narrower than the spread between
  players."
- No colour on any field number. The You column uses the Stats tab's Stat Appearance as before.
- The Against you header's tooltip: "Their decisions where you were the one they answered, counted
  as the Stats tab counts its vs-you values (General rows only)."
- `vs_me = 'not_hero'`: both Against columns are absent and the header line says "Against <name>:
  counted against your accounts only."

### 4.3 Against me on General cells

For each group and each action cell id: the field rows' stored vs-user bits where
`hp.h2n_vs_seat` = the target's seat in the same hand, counted as `api.general._stored_vs_user`
does over the field `where` with `hands_join=False`. Several hero accounts: join `hu ON
hu.workspace_id = hp.workspace_id AND hu.hand_id = hp.hand_id AND hu.seat = hp.h2n_vs_seat AND
hu.player_id IN (ids)` (on the seat, so two hero accounts in one hand never double a row). Rows
whose bits are not against the target are counted in `vs_me_unstored` and not replayed (a replay of
a whole field is too slow). Grouped by the combined cohort key as the cells.

### 4.4 Where you differ

v1's rule (`fieldGaps`: `FOCUS_MIN_GAP_POINTS`, `FOCUS_MIN_DECISIONS`, Wilson bands apart, widest
first, `FIELD_GAPS_SHOWN`), now against the shown cohort column (All when the switch is All). Text
names the cohort: "You 27 · Fish 17 · +10 points" (or "All opponents"), neutral colour, heading
"Where you differ from the field — worth a look". None: "No clear difference."

### 4.5 Mixed scope

When `scope` has more than one stake, table size or room, one line under the header strip: "These
hands mix 3 stakes and 2 table sizes; field numbers add them up." followed by small buttons, one
per value (at most `SCOPE_BUTTONS_SHOWN` per kind, by hands), that narrow the filter to it (the
frame pushes a `stakes` / `tsize` / `room` step). Nothing when the filter already fixes each kind.
In tournaments the stakes kind is left out (a tournament hand's stakes are its blind level, which
every tournament climbs through: not a field to split by); table sizes and rooms stay. The same
holds for §12's picker: no Stakes pair in tournaments. Not checked against Hand2Note: chosen.

## 5. Who sits with you (composition)

### 5.1 Now

From `FieldResponse` (cash): opponents per hand per type (`groups[t].seats / hands`, with "over N
hands" as the sample), names per type, a stacked bar of the three types' shares of seats with No
type as a segment of its own, and the counts. Colours: new neutral chart tokens `--chart-reg`,
`--chart-fish`, `--chart-untyped` (`index.css`, `DESIGN-TOKENS.md`, `lib/chart-theme.ts`); never
the brand blue or the highlight, never the tag colours (those draw the Fish / Reg classes). Tournaments:
one line "N opponent seats · M names · K per hand".

### 5.2 Over time (GET /api/opponents/composition)

Module `app/field_composition.py`, route in `app/api/opponents.py`. Models `TypeCounts`,
`CompositionBucket`, `CompositionResponse` (contract). Parameter `by` = `week` | `month` (required;
422 otherwise). The day start hour (`app_settings`) is read as `api/opponents.py` reads it.

- Rows: the field rows of §4.1 joined with the target's hand rows (carry `h.played_at` and the
  target's `won_bb`, `all_in_ev_bb`, `RAKE_BB` from the target subquery).
- Buckets, local time shifted by the day start hour (`played_at - INTERVAL (day_start) HOUR`), so a
  bucket and its date step select the same hands. A plain `YYYY-MM-DD` date step reads
  midnight-to-midnight local days, so the steps are plain dates only with the day start hour at 0;
  otherwise their bounds are exact local datetimes (`{from:'2026-03-02T06:00:00',
  to:'2026-03-09T05:59:59.999999'}`, `to` inclusive). The frontend's date clipping
  (`withCellSteps`) accepts both.
  - `week`: `date_trunc('week', shifted)` (Monday). Step `{k:'date', from:'YYYY-MM-DD',
    to:'YYYY-MM-DD'}` (Monday..Sunday).

  - `month`: year + month of the shifted time (local, not the UTC start the Month split uses).
    Step `{k:'date', from: first day, to: last day}`.
  - When the filter has a date step, each bucket's step is clipped to it (a datetime bound where it
    cuts inside a day).
  - Empty buckets are not sent. `from` / `to` = first / last hand start in the bucket.
- Per bucket: `hands`, `seats` / `players` per type (§3.2 type expression), `hands_with_fish`
  (hands with ≥ 1 `fish` seat), `hands_regs_only` (hands with ≥ 1 field seat, all `reg`), the
  target's won bb/100 with its interval, EV bb/100 with its interval (cash), Rake Paid bb/100 with
  its interval (cash;
  null in tournaments). Per-hand counts come from one GROUP BY hand first (fish_n, reg_n, seats),
  then per bucket. Intervals: 1.96 × SD per hand / √hands × 100.
- `total`: the same over every hand of the filter. `capped`: more buckets than
  `COMPOSITION_MAX_BUCKETS[by]` (week 104, month 60); the newest are kept.
- Cache: LRU of 32 keyed by (ws, target ids, session, fsql, fparams, by, day_start, hero ids),
  on_bump. Target < 1.5 s cold.

Frontend (`components/opponents/CompositionBlock.tsx`, model `lib/opponents/composition.ts`):

- A `ToggleGroup` By month / By week (default month; stored in `localStorage`
  `ohm.field.composition.by`).
- A Recharts stacked bar chart: x = bucket, y = opponents per hand by type (reg, fish, untyped),
  with the target's bb/100 as a line on a right axis (and rake bb/100 in the tooltip, cash). The
  axis is even in time: the months (weeks) without hands between the first and the last bucket are
  drawn in as empty slots (no bar, a break in the line), so a five-month gap never reads as one
  month (`compositionChartRows(points, by)`). A bucket's bb/100 is on the line only when its 95%
  interval is at most `COMPOSITION_RATE_MAX_HALF_WIDTH` (100) bb/100 either side (`rateDrawn`):
  a month of 93 hands at -124 [-389 to +140] would otherwise set the axis and flatten every
  readable month; its tooltip still gives the number with "interval too wide to draw", and the
  legend says "No point where the bb/100 interval is wider than ±100". Not checked against
  Hand2Note: chosen.
  Tooltip (compact, above the next panel, `zIndex`): the bucket's dates and hands on one line,
  per-type seats per hand and names, hands with a fish and hands with only regs on one line (each
  share with its Wilson interval, computed on the frontend from the counts), bb/100 with its
  interval, EV bb/100 with its interval (`ev_bb100_ci`) and rake bb/100 with its interval, rake
  unsigned (a cost: "6.21 [5.94 to 6.49]", `costText`). A bucket under `COMPOSITION_THIN_HANDS`
  (50) hands is drawn with the faint fill.
- Click a bucket: `openSteps(bucket.steps, 'results')` (the date step clips the filter's date
  scope).
- Under the chart: "Types as your rule reads the players today." (no GG sentence: the header has
  it).
- `capped`: "Showing the newest N months." / "…weeks."
- One bucket only: no chart, the numbers as a line.
- Tournaments: the chart shows opponents per hand (all types together) and hands per bucket, no type
  split, with the line "Tournaments: the field is not split by type."

### 5.3 This session in Review ("Who was at the tables")

Component `components/review/TableMates.tsx`, model `lib/review/table-mates.ts`, placed in Review's
figures column (`views/modern/review/ReviewPanels.tsx`) under the session's figures, for a picked
session (cash and tournaments).

- Two requests of GET /api/opponents/field: the session (Review's `stats.session` params) and the
  usual game (Review's `stats.usual` params), the same `matrixParams` Review already builds.
- Cash text: "Regs per hand 2.9 (usual 1.2) · Fish 1.7 (usual 0.6) · No type 0.4 (usual 3.1) ·
  41 names", then the samples "This session: 400 hands · usual: 19,600 hands". A pair whose
  difference is under `TABLE_MATES_MIN_DIFF` (0.3 per hand) drops its "(usual …)" part.
  Tournaments: "41 names at your tables · 312 hands".
- "usual" carries a tooltip: "Usual: your hands of this filter outside this session."
- **See the names**: a link to `/field?view=names` with router state `SESSION_LINK`, so the Names
  part opens with the session kept (the names list then lists that session's names with their
  numbers in it: on GG the closest thing to "what the name did at this table").
- Loading: a one-line skeleton; error or no field seats: nothing renders (also in the landing demo
  when a request is not recorded).
- Not built: a per-name "type within this session" guess. A name's numbers in one session are
  shown as they are in the Names list (with the session kept), sample first.

## 6. Stored bet facts

Popup size masks cover players with known cards. Field also needs the answers from
players whose cards stayed hidden. It stores bets and answers separately, so the
reader can group them in SQL. Imports and rebuilds write both tables. A background
fill handles missing facts (§6.6).

### 6.1 Tables

Schema owned by `app/bet_facts_schema.py` (`ensure_schema(conn)`, called from `db.py` init), rows
built by the pure module `app/bet_facts.py` (no FastAPI / DuckDB / app.db imports: the import
workers load it). Both tables are workspace-scoped, keyed by `hand_players.id`, written with the
hand_players rows and deleted with them (rebuild, clear, workspace delete, single-hand delete),
exactly as `hp_row_facts`.

```sql
CREATE TABLE IF NOT EXISTS hp_bets (
    hp_id BIGINT NOT NULL,          -- the bettor's hand_players row
    workspace_id INTEGER NOT NULL,
    street UTINYINT NOT NULL,       -- 0 preflop, 1 flop, 2 turn, 3 river
    idx USMALLINT NOT NULL,         -- index of the action in the street (HandSeq.streets[street])
    kind UTINYINT NOT NULL,         -- 1 bet, 2 raise (the matcher's effective type)
    spot UTINYINT NOT NULL,         -- BET_SPOT code (§6.3), append-only
    bucket UTINYINT NOT NULL,       -- size bucket code (§6.2), 255 = no_room (sized under no bucket by the betsize step)
    betsize_ok BOOLEAN NOT NULL,    -- the betsize step selects this action under `bucket`
    ratio REAL,                     -- postflop: size in pots (bet / pot; raise: (to - to_call) / (pot + to_call)); preflop: raise-to in bb
    prev_to_bb REAL,                -- preflop re-raise: the raise-to (bb) of the raise it re-raises; NULL otherwise
    in_position BOOLEAN,            -- preflop re-raise: he acts after the re-raised player postflop; NULL otherwise
    pot_bb REAL,                    -- the pot before the action net of what the bettor can't cover (pot_parts_bb[0])
    risk_bb REAL,                   -- chips the action adds, capped at his effective stack (pot_parts_bb[1])
    required REAL,                  -- risk / (pot + risk), 0-1; NULL when both are 0
    allin BOOLEAN NOT NULL,         -- (almost) all-in by the Bet Sizing rule
    heads_up BOOLEAN NOT NULL,      -- the hand was dealt to two players (SBHU / BBHU positions)
    n_resp UTINYINT NOT NULL,       -- players who answered it (§6.4), >= 1
    n_calls UTINYINT NOT NULL,
    outcome UTINYINT NOT NULL,      -- 0 everyone folded, 1 called (no raise), 2 raised
    checked_first BOOLEAN NOT NULL, -- the bettor checked earlier on this street (a check-raise for kind 2)
    allin_behind BOOLEAN NOT NULL   -- another player is all-in (and so still in) when he bets (§6.4)
);
CREATE TABLE IF NOT EXISTS hp_bet_answers (
    hp_id BIGINT NOT NULL,          -- the answering player's hand_players row
    workspace_id INTEGER NOT NULL,
    bet_hp_id BIGINT NOT NULL,      -- the bettor's row (hp_bets.hp_id)
    street UTINYINT NOT NULL,       -- the bet's street and index (hp_bets.street / idx)
    idx USMALLINT NOT NULL,
    spot UTINYINT NOT NULL,         -- copied from the bet
    bucket UTINYINT NOT NULL,       -- copied from the bet
    ratio REAL,                     -- copied from the bet
    answer UTINYINT NOT NULL,       -- 0 fold, 1 call, 2 raise (his first action after the bet)
    after_call BOOLEAN NOT NULL,    -- someone called this bet before he acted
    checked_first BOOLEAN NOT NULL, -- he checked earlier on this street
    acted_before BOOLEAN NOT NULL,  -- he put chips in voluntarily earlier on this street (a limper facing an iso, a caller facing a squeeze)
    was_raiser BOOLEAN NOT NULL     -- he made the bet or raise this action raises (preflop: the opener facing a 3-bet)
);
```

Plus one column on `hand_players` (H2N layer, `h2n/columns.py`): **`h2n_bets SMALLINT`** = the
number of `hp_bets` rows of this seat (0 = computed, none), **-1 = computed, failed** (the
sequence could not be built or decoded), **NULL = not filled in yet**. Readers count the target's
H2N-valid rows with `h2n_bets IS NULL` as `unstored` (hands) and skip them.

`hp_bets` has no `hand_id`: join `hand_players` on `id = hp_id`. Index: none beyond what DuckDB
zonemaps give (the rows are written in hand order); readers filter both tables by `workspace_id`
and join by id.

The [storage contract](../../backend/app/h2n/CONTRACT.md) specifies the columns
and the shared mask positions. The General row IDs in `FACT_ROWS` are independent
of the size codes.

### 6.2 Sizes

The [bet sizing rules](BET-SIZING.md) define prices and boundaries. Each upper
limit is inclusive. `bet_facts.bucket_id` maps a stored code to the filter or
display key. Codes 0–5 and 15–18 are positions in `popup_records._BUCKETS`
for stat version 40. The table shows them in **display order**.

| Action | Codes | Keys | `betsize_ok` |
| --- | --- | --- | --- |
| Postflop bet, in pots | 5, 4, 3, 2, 1, 0 | `bet_le_35`, `bet_35_50`, `bet_50_70`, `bet_70_100`, `bet_100_150`, `bet_gt_150` | true |
| Postflop raise, in pots | 5, 4, 3, 2, 1, 0 | Same as postflop bets | false |
| First preflop raise, in bb (spots 1–3) | 15, 16, 17, 18 | `pre_open_2bb`, `pre_open_2_25bb`, `pre_open_25_3bb`, `pre_open_gt_3bb` | true |
| Preflop re-raise, multiple of last raise-to (spots 4–6) | 100, 101, 102, 103 | `rr_le_3x`, `rr_3_35x`, `rr_35_4x`, `rr_gt_4x` | false |
| All-in / short | 255 | `no_room` | false |

- A short all-in **bet** keeps its size. For example, shoving 5 into 10 gives
  `bet_35_50`. A **raise** leaving at most 1.5 effective bb goes to `no_room`,
  as does an action outside the measurable range, such as a first raise under 2 bb.
- Field groups a postflop raise by (raise-to − call) / (pot + call). The Reports
  raise step uses a multiple of the live wager. Preflop, Field combines re-raises
  through 3×, then splits at 3.5× and 4×. These rows have no direct size step.
- `pot_bb` and `risk_bb` come from `popup_records.pot_parts_bb`.
  `required = risk / (pot + risk)` includes sized all-in bets. Stored ratios
  are floating point. Reports uses the original amounts, so extremely close
  sizes can differ at a boundary.

### 6.3 Spots (`BET_SPOT`, append-only codes)

"PFR" = the player who made the last effective preflop raise. Evaluated per bet, first rule that
holds. Where a Reports row says the same thing, the rule is that row's flag rule, so the row step
selects the same bets (named in brackets). Not checked against Hand2Note: chosen (the rows' own
definitions excepted). Positions read heads-up seats as SB / BB (`h2n_pos` never holds SBHU /
BBHU); `heads_up` says the rest (in the worker: `len(seq.names) == 2`).

| Code | Key | Street | Rule |
|---|---|---|---|
| 1 | `open` | pre | the first raise, no limp before it, from EP or MP |
| 2 | `steal` | pre | the first raise, no limp before it, from CO, BTN or SB (heads-up SB included) |
| 3 | `iso` | pre | the first raise, one or more limps (calls of the big blind, the SB's completion included) before it |
| 4 | `three_bet` | pre | the second raise, nobody called the first raise before it |
| 5 | `squeeze` | pre | the second raise after at least one call of the first raise |
| 6 | `four_bet_plus` | pre | the third raise or later |
| 10 | `flop_cbet` | flop | a bet by the PFR (row RC01's rule) |
| 11 | `flop_donk` | flop | a bet by a non-PFR before the PFR acted on the flop |
| 12 | `flop_bet_vs_check` | flop | a bet by a non-PFR after the PFR checked |
| 13 | `flop_bet_limped` | flop | a bet in a pot with no preflop raise |
| 14 | `flop_other` | flop | any other flop bet |
| 20 | `turn_barrel` | turn | a bet by the player whose last flop action was a bet or raise (row RC02's `[last]` rule) |
| 21 | `turn_delayed` | turn | the flop went without a bet; a bet by the PFR |
| 22 | `turn_probe` | turn | the flop went without a bet; a bet by a non-PFR, the PFR still in |
| 23 | `turn_lead` | turn | someone else made the flop's last bet or raise; a bet by a player who called it |
| 24 | `turn_other` | turn | any other turn bet |
| 30 | `river_barrel` | river | a bet by the player whose last turn action was a bet or raise (RC02's rule one street later) |
| 31 | `river_after_check` | river | the turn went without a bet |
| 32 | `river_lead` | river | someone else made the turn's last bet or raise; a bet by a player who called it |
| 33 | `river_other` | river | any other river bet |
| 40 | `check_raise` | post | a raise by a player who checked earlier on the street |
| 41 | `bet_raise` | post | any other postflop raise (raises of raises included) |

"A bet" postflop = the action whose effective type is BET (the street's first bet); every later
aggressive action on the street is a raise (`kind` 2). An action that can't be called for more
(the matcher's effective type is not BET / RAISE) is no bet and gets no row.

Codes 11, 13, 14, 23, 24, 33 (and 1 outside §8.2's opener column) are stored for completeness; no
block reads them on their own in this version. Nobody builds UI for them without a use.

### 6.4 Answers and outcome

- **Responders of a bet**: the players who act after it, in action order, still holding cards and
  chips (not all-in, not folded), from the action after the bet up to and including the first
  player who raises it. A player's **answer** is his first action after the bet: fold (0), call (1)
  or raise (2). A player who first faces a raise of the bet answers that raise, not this bet. The
  bettor's own later actions are not answers.
- **Players still to answer a bet**: its responders and every player who answers a later raise
  on the same street (`hp_bet_answers` at a later `idx` of the street), the bettor excepted:
  every opponent still holding cards and chips when the bet is made. Unlike the responders, the
  set does not depend on how the bet was answered (the responders stop at the first raiser: an
  EP open raised by MP has one responder, the same open folded around has five). The cohort of a
  bet reads this set (§3.1, §7.1, §11.1; `field_cohorts.to_answer_sql`). Not checked against
  Hand2Note: chosen.
- `after_call`: an earlier responder called this bet. `checked_first`: he checked earlier on the
  street. `acted_before`: he put chips in voluntarily earlier on this street (posting a blind is
  not acting). `was_raiser`: he made the bet or raise this action raises (a 3-bet's opener, a
  check-raise's bettor).
- `outcome`: 0 every responder folded, 2 a responder raised, else 1. `n_resp`, `n_calls` count
  the answers. A bet with no responder (everyone else all-in) gets no row.
- `allin_behind`: when the bet is made, another player is all-in: one of his actions put in at
  least his effective chips behind it (the sequence's all-in rule), on this street or an earlier
  one. An all-in player never folds, so he is still in and is no responder. Outcome 0 means the
  bet **won the pot at once** (the share set against `required`; the rule of
  `spots._count_all_fold`) only without `allin_behind`: with it, the bettor still shows down
  against the all-in player for the pot he is in. A player all-in by posting a blind has no
  action and is not seen (rare). Not checked against Hand2Note: chosen.
- `hp_bets.checked_first` for a raise = a check-raise.
- Not checked against Hand2Note: chosen (responders, answer, the flags, `allin_behind`).
- Added after the first fill: `allin_behind`. A database whose `hp_bets` lacks a column of
  `bet_facts_schema._ADDED_COLUMNS` gets both tables recreated and every `h2n_bets` set back to
  NULL at startup (a fill reset, `ensure_schema`); the fill writes them again.

### 6.5 Volume and cost

About 1.5 `hp_bets` rows and 4-5 `hp_bet_answers` rows per hand (an open has 3-5 responders):
~350k and ~1M rows at 225k hands. The worker's cost is one pass over the decoded sequence it
already holds (`compute_stat_flags_and_seq` returns it). Compare import throughput
on the same [20,000 fictional hands](../../CONTRIBUTING.md#sample-data), with
the same worker count and database settings.

### 6.6 Writing and the background fill

- **Imports, ticks, `insert_parsed_hand`, rebuilds**: `import_worker.Result` gains `bets` and
  `answers` Arrow tables; the job thread remaps `hp_id` / `bet_hp_id` from batch positions to row
  ids as it does for `hp_row_facts`, inserts them in the same transaction, and sets
  `hand_players.h2n_bets`.
- **Existing hands** (`app/bet_facts_backfill.py`): a background thread started at backend startup
  (after the storage conversion and the stat-version check) fills every hand whose H2N-valid rows
  have `h2n_bets IS NULL`:
  - the pending hands are read one window of `hand_players` ids at a time (never one list of
    every pending hand), after checking for shutdown and a running rebuild (a wake-up during the
    startup rebuild reads nothing);
  - per chunk of `BACKFILL_CHUNK_HANDS` (2,000) hands of one workspace: read the hand's `h2n_seq`
    carrier blob and its seats (`hand_players.id`, the player's name as the sequence names him,
    `h2n_pos`) through a read cursor; decode (`h2n.seqcodec.decode_sequence`) and run the same
    `bet_facts` function the worker runs; then, under `db_lock()`, insert the rows and set
    `h2n_bets` (0 / count / -1) for every row of those hands in one transaction;
  - the decode runs in a heavy slot taken only when one is free and no screen waits for one
    (`concurrency.try_heavy_slot`), else the fill backs off and asks again; a short sleep
    between chunks;
  - it waits while a rebuild or an import job holds the write lock, and stops for good when a
    rebuild starts (the rebuild writes the facts itself) or at shutdown;
  - every `BACKFILL_BUMP_HANDS` (50,000) hands the Field caches that count the bet facts are
    cleared (no data change: Reports, the graph and the Extras keep their caches), and a pass
    that wrote anything ends with one `data_generation.bump_derived()`;
  - hands whose H2N rows are all invalid (no sequence): `h2n_bets = -1`.
  - a chunk is written only on the connection it was read on, and only onto rows still on the
    hand they were read from (`(hand_players.id, hand_id)` pairs): a database restored or
    replaced between the read and the write (new connection, ids that may name other hands)
    gets nothing from it; its hands stay NULL and the next pass reads them from the new file.
  The blocks show `unstored` until it is done and re-ask while it is above 0 (§2.7): the fill's
  bumps reach no open screen otherwise (`/api/health` does not report the fill).
- The rows from the fill are identical to the rows an import of the same hand writes
  (`tests/test_bet_facts.py` checks it).
- **Version** (`BET_FACTS_VERSION` in `app/bet_facts.py`, stored as the `bet_facts_version`
  setting; not recorded = 1). A change to what the rows say (a rule, a size, a spot, an answer)
  bumps this version. Field-only changes need no new `STAT_VERSION`. Before filling, the thread compares it with
  the stored one; on a mismatch (`bet_facts_backfill.reset_stale`) it clears every hand's facts,
  workspace by workspace, `RESET_CHUNK_HANDS` (20,000) hands per transaction under the write lock
  (the hands' `hp_bets` and `hp_bet_answers` rows deleted, their `h2n_bets` set to NULL), with a
  short pause between chunks so reads keep going; then records the version, bumps
  `data_generation`, and fills them again as above. Meanwhile the blocks show the hands as
  `unstored` (being filled in, §2.7). It waits while an import or a rebuild holds the lock; a
  rebuild stops it (the rebuild writes every row with the current code and records the version in
  its transaction); a crash or a restored file midway leaves the old version recorded, so the next
  pass clears the rest. New (or recreated, `_ADDED_COLUMNS`) tables record the version at
  creation. Version 4 uses the new size bands, including short all-in bets. The
  stat version 40 rebuild also writes these facts and their version, so there is
  no second rebuild. Field requests wait for a successful stats upgrade.

## 7. Response to your bets (GET /api/field/responses)

Module `app/field_bets.py`, router `app/api/field_bets.py` (prefix `/api`, tag `field`). Models
`BetAnswers`, `ResponseCell`, `ResponseRow`, `ResponsesResponse` (contract). Parameters: GET
/api/general's + `cohort` (default `all`; 422 on an unknown key, a retired `marker:<id>` included).

### 7.1 What a cell counts

For one row (spot, street, pot shape or position) and one size bucket:

- **Needed** (`required`, `required_mid`): the 10th-90th percentile band and the median of
  `hp_bets.required × 100` over every bet in the cell without `allin_behind` (§6.4: a fold to
  such a bet doesn't win the pot the price is set against), both sides, any cohort (a sized
  all-in included); null when the cell has none. Not checked against Hand2Note: chosen.
  Arithmetic on stated amounts, not a confidence interval. Null on `no_room`, which mixes raises of different sizes.
- **Against everyone** (`field`): bets in the target's hands by field seats (§1.1) made when the
  target was no longer in the hand (§1.2). With a cohort: only bets whose every player still to
  answer (§6.4) is in the cohort.
- **Against you** (`vs_me`): bets by the target; with a cohort, only bets whose every player
  still to answer (§6.4) is in the cohort. A raised bet needs as many players in the cohort as a
  folded one, so the cohorts split All's bets without leaning to raises.
- Each side is a `BetAnswers`: `fold` = `outcome = 0` (every responder folded; with
  `allin_behind` too: the answers are what the field did), `call` = `outcome = 1`, `raise` =
  `outcome = 2`, over the side's bets; each with a Wilson 95% interval (`ci`, `spot_tree.wilson`, z 1.96) in
  percent.
- `bets` = field + target bets of the cell under the cohort. `open_bets` = the target's bets of the
  cell with `betsize_ok`, any cohort, when the cell has steps (else 0). `my_bets` = the target's
  bets of the cell, any cohort, every bet (no_room included, steps or not): what "Your sizes" reads
  (§7.3). `total` = every bucket of the row together (`total.my_bets` = his bets of the row).
- Rows of the target with `h2n_bets IS NULL` → `unstored` (hands), not counted.

### 7.2 Rows (`RESPONSE_ROWS`, this order)

| Key | Bets | Buckets | `steps` (target's bets of the row) |
|---|---|---|---|
| `open` | spot 1 | pre | `[{k:'pos', v:['EP','MP']}, {k:'row', key:'P02'}]`: P01 counts iso-raises too, P02 is a raise into an unopened pot (as the steal rows read it); on the 20k fixture the row opens exactly the target's open bets |
| `steal_co` | spot 2, bettor CO | pre | `[{k:'pos', v:['CO']}, {k:'row', key:'P02'}]` (P02 = any open raise; the position step makes it a steal) |
| `steal_btn` | spot 2, BTN | pre | same with `['BTN']` |
| `steal_sb` | spot 2, SB (heads-up included) | pre | same with `['SB','SBHU']` |
| `iso` | spot 3 | pre | null |
| `three_bet_ip` | spot 4, `in_position` | re-raise | null |
| `three_bet_oop` | spot 4, not `in_position` | re-raise | null |
| `squeeze` | spot 5 | re-raise | null |
| `four_bet` | spot 6 | re-raise | null |
| `flop_cbet_srp_ip` | spot 10, bettor's `h2n_pot`: single_raised, place ip, not multiway | post | `[{k:'pot', v:['single_raised'], role:'raiser', place:'ip', players:'heads_up'}, {k:'row', key:'RC01'}]` |
| `flop_cbet_srp_oop` | same, place oop | post | same with `place:'oop'` |
| `flop_cbet_3bp_ip` | spot 10, three_bet, ip, not multiway | post | `pot` `v:['three_bet']`, `place:'ip'` + RC01 |
| `flop_cbet_3bp_oop` | same, oop | post | `place:'oop'` |
| `flop_cbet_multiway` | spot 10, multiway | post | `[{k:'pot', v:['single_raised','three_bet','four_bet_plus','limped'], players:'multiway'}, {k:'row', key:'RC01'}]` |
| `flop_bet_vs_check` | spot 12 | post | null |
| `turn_barrel` | spot 20 | post | `[{k:'row', key:'RC02'}]` |
| `turn_delayed` | spot 21 | post | null |
| `turn_probe` | spot 22 | post | null |
| `river_barrel` | spot 30 | post | `[{k:'line', dsl:'turn: H:B[last] \| H:R[last]; river: H:B'}]` |
| `river_after_check` | spot 31 | post | null |
| `river_lead` | spot 32 | post | null |

Re-raise rows have no steps (§6.2). The pot shape reads the bettor's `h2n_pot`
through the SQL helpers (§17.1). A sized cell appends `{k:'betsize', bucket:<id>}`
when the row has steps and the bucket is not `no_room`. Otherwise its steps are
null. The label comes from the same preset as the popup (§2.6). The frontend
supplies `pos` and `pot` labels. `tests/test_field_bets.py` compares `open_bets`
with the hands selected by the steps on the generated fixture.

Performance: one SQL pass over `hp_bets` JOIN `hand_players` (bettor) filtered to the target's
hands, grouped by (row key, bucket, side) with `quantile_cont(required, [0.1, 0.5, 0.9])`; the
cohort flag is a `BOOL_AND` over the `hp_bet_answers` rows of the bet's hand and street at its
`idx` or later, the bettor's own left out (the players still to answer, §6.4); under `all` no
join. No decode, no heavy slot. Cache: LRU of 32 (§17.2). Target < 1.5 s cold.

### 7.3 Screen

Component `components/opponents/ResponseGrid.tsx`, model `lib/opponents/responses.ts`.

- A heading with the measure said once: "Response to your bets — per bet: did everyone fold, did
  someone call, did someone raise".
- A `ToggleGroup` **Everyone folded** (default) / **Called** / **Raised**: which share the cells
  show. The Needs line shows only under Everyone folded.
- A grid: rows grouped Preflop / Flop / Turn / River with the row's label (§18), columns the row's
  size buckets. For postflop prices show "≤35%", ">35–50%", ">50–70%", ">70–100%",
  ">100–150%", ">150%". Preflop has separate tables for first raises ("2bb",
  ">2–2.5bb", ">2.5–3bb", ">3bb") and re-raises ("≤3x", ">3–3.5x", ">3.5–4x",
  ">4x"). "All-in / short" comes last in each table.
- Each cell: **Needs** "38–44%" (the band, `pct`); **Against everyone** "57% [53–61]"; **Against
  you** "49% [41–57]"; **Your sizes** (below). The bets are in each line's tooltip ("674 bets."),
  and beside the value only while it is faint ("44% [29–60] · 38", `compactLine`), so every size
  column fits a 1280 px window, Russian and under a cohort included (where more cells are faint and
  carry their count; the size cells are padded `px-1` for it). Not checked against Hand2Note:
  chosen. A side under `RESPONSE_MIN_BETS` shows only its count ("7 bets"); under
  `RESPONSE_THIN_BETS` its value is faint. Shares and intervals follow the Field's one
  rounding (`shareWithBand` in lib/format): whole points; one decimal under 1%, under 10% with an
  interval narrower than 10 points, or when the interval's ends round alike ("0.2% [0.1–0.3]",
  never "0% [0–0]" or "[9–9]").
- Layout: the line names ("Needs", "Against everyone", "Against you", the B side, "Your sizes")
  are the first column, pinned; the row's name sits on its own line across the table above its
  numbers, with the flat-response note after it as plain text (no pill). The sub-table's kind
  ("Bet size, share of the pot") heads the first column and wraps.
- The Needs line's tooltip: "Middle 80% of the fold shares the bets in this cell need (yours and
  theirs): risk ÷ (pot + risk)."
- No colour judges a cell. When a side's interval lies wholly above or below the needed band, a
  small neutral caret (up / down, `text-muted-foreground`) sits next to it with a numeric tooltip:
  "Folded 57% [53–61]; this size needs 38–44%. Worth a look." No words like "profitable" or
  "exploit". No band and no caret on the All-in / short column.
- **Flat response** (per row, per side, `flatResponse` in the model, Everyone folded view only): at
  least `FLAT_MIN_BUCKETS` size buckets (no_room excluded) with `FLAT_MIN_BETS` bets each, the
  readable buckets' fold shares within `FLAT_MAX_POINTS` points of each other and the smallest and
  largest readable sizes' intervals overlapping → a row badge "Fold share within 5 points across 4
  sizes — worth a look" (side named).
- The All sizes column is the row's total, the same lines. **Your sizes** is the last line of each
  cell: the share of the target's bets of the row in that bucket (`ResponseCell.my_bets` /
  `ResponseRow.total.my_bets`: his bets whatever the cohort, so a cohort never changes his own size
  spread; "<1%" for a size with bets that rounds to 0, "--" for none), and on the All sizes column
  his bets of the row ("1,107 bets", `total.my_bets`, the shares' sample in its tooltip). Under
  the All cohort `my_bets` equals `vs_me.bets`. Not checked against Hand2Note: chosen.
- Rows with 0 bets on both sides are hidden; a line under the grid: "N spots without bets in these
  hands are hidden."
- Click a cell's Against you line (or the cell when only it has steps and `canOpen`):
  `openSteps(cell.steps, 'hands')`, menu option Results. The action reads "Open your N bets"
  (`open_bets`); every tooltip sentence ends with a full stop. Field line: not clickable (tooltip
  §2.6).
- Compare on (§12): the field line gets a second value "B 52% [47–57]" under it; a difference
  marked (neutral caret, "worth a look") only when both sides have `FIELD_COMPARE_MIN` bets and the
  intervals are apart.
- Cohort not All: the header names it ("Answered by fish") and every cell's tooltip says the rule
  in the same words as the header line after it: "Bets where every opponent still to act was a
  fish." ("a reg", "a player without a type"; `cohortRuleHint`): the players
  still to answer the bet, §6.4, those behind a raiser included, never "every player answering".
  When the cohort leaves fewer than
  `RESPONSE_MIN_BETS` field bets in more than `COHORT_THIN_SHARE` (80%) of the cells that have bets
  under All, the grid shows only the row totals with the line "Too few bets answered only by
  <cohort> to read by size (N bets)."
- Empty (no bets at all): "No bets in these hands." Tournament: the same grid (chips; no cohort).
- The caption explains the break-even fold rate, the unit for preflop re-raises
  and the 1.5 bb cutoff for All-in / short.

## 8. How they fight back (GET /api/field/aggression)

Same module and router as §7. Models `RaiseCell`, `RaiseRow`, `VsOpenRow`, `VsStealCell`,
`VsStealRow`, `ReraiseAnswerRow`, `AggressionResponse`. Parameters: as §7 (`cohort` = the
answering player's cohort). Every share is per answer, with its Wilson interval.

### 8.1 Raises of bets by size (`raises`)

Of the field's answers to bets of the row and size, the share that raised. `vs_me` = answers to the
target's bets; `field` = answers by field seats to field seats' bets made when the target was no
longer in the hand (§1.2).

| Key | Answers to | Extra |
|---|---|---|
| `vs_flop_cbet_check_raise` | spot 10 | the answering player `checked_first` |
| `vs_flop_cbet_raise` | spot 10 | not `checked_first` |
| `vs_turn_barrel` | spot 20 | |
| `vs_turn_delayed` | spot 21 | |
| `vs_turn_probe` | spot 22 | |
| `vs_river_barrel` | spot 30 | |
| `vs_river_after_check` | spot 31 | |
| `vs_river_lead` | spot 32 | |

Cells by the bet's bucket (`POST_SIZE_BUCKETS`). No `steps` (no step selects the field's raises).

### 8.2 Answers to a first raise (`vs_open`)

Bets of spots 1-3 (open, steal, iso); answers with `acted_before` are left out (a limper facing an
iso answers his own limp's raise: a different question). Per answering position (`h2n_pos` of the
answering row, SBHU / BBHU when `heads_up`) and per opener position (the bettor's, likewise), plus
an `opener: 'any'` row per answering position: `three_bet` = raise without `after_call`, `squeeze`
= raise with `after_call`, `call`, `fold` (four frequencies over the same opps). `vs_me` = answers
to the target's first raises; `field` = to field seats' first raises made when the target was no
longer in the hand (§1.2).

### 8.3 Blinds against a steal (`vs_steal`)

Bets of spot 2 answered by SB or BB (not heads-up), per defender × stealer (CO, BTN, SB; BB vs SB
only), by the steal's size (`PRE_SIZE_BUCKETS`) and in total: `fold`, `call`, `three_bet` (raise),
per answer. `vs_me` / `field` as §8.2.

### 8.4 The raiser's answer to a re-raise (`vs_3bet`, `vs_4bet`)

`vs_3bet`: bets of spots 4-5 (three_bet, squeeze), answers with `was_raiser` (the original raiser
facing the re-raise), by his position: `fold`, `call`, `raise` (a 4-bet). `vs_4bet`: bets of spot
6, answers with `was_raiser` (the 3-bettor facing a 4-bet): `fold`, `call`, `raise` (a 5-bet).
`vs_me` = the target made the re-raise; `field` = someone else did, when the target was no longer
in the hand (§1.2; so never the raiser).

### 8.5 Screen

Component `components/opponents/AggressionBlock.tsx`, model `lib/opponents/aggression.ts`. Heading
"How they fight back". Four small tables: Raises by your bet size (§8.1); Answers to a first raise
by position (§8.2, a toggle "By opener" turns the SB and BB rows into a position × opener matrix);
Blinds against a steal by size (§8.3); Answer to a re-raise by position (§8.4, 3-bet and 4-bet
side by side). Each cell "Against everyone · Against you" with interval, the answers in the
tooltip (as §7.3); under `RAISE_MIN_ANSWERS` answers the count only, faint, in every cell of the
side (each cell says its own state, in all four tables alike: a count said once with blank cells
after it read as missing numbers). Shares as §7.3's rounding. Not checked against Hand2Note:
chosen. Full width (§2.2); the row names pinned. Positions in EP, MP, CO, BTN, SB, BB, SBHU, BBHU order.
No click-through. Compare on: the B side's field value as a second line. A table without rows:
"No answers in these hands."

## 9. What they show down (GET /api/field/showdowns)

Same module and router. Models `ShowdownCell`, `ShowdownSide`, `ShowdownStreet`,
`ShowdownsResponse`. Parameters: as §7 plus `line` (`all` | `barrel` | `after_check` | `lead` |
`raise`, default `all`) and `pot` (`all` | `srp` | `3bp` | `multiway`, default `all`); 422
otherwise.

### 9.1 What is counted

Turn and river actions by the bucket of the bet:

- **Which bets** (`line`): `all` = every `kind` 1 bet of the street; `barrel` = spot 20 / 30;
  `after_check` = spots 21, 22 / 31; `lead` = spot 23 / 32; `raise` = `kind` 2 on the street
  (check-raises and raises). **Pot** (`pot`, the bettor's `h2n_pot`): `srp` = single_raised, not
  multiway; `3bp` = three_bet or more, not multiway; `multiway`.
- **Bettors** (`bettors`): `bets`; `called` = `outcome = 1`; `shown` = of the called ones, the
  bettor's row has `went_to_showdown AND card1 IS NOT NULL AND hv_<street> IS NOT NULL`. `groups` /
  `cats`: the bettor's `hv_<street>` (the bet's street, first board) of the shown ones, the index
  mapped to the street's category key (`hand_value.CATEGORY_ROWS`), then to a group (§9.3); -1 = `other`.
  `call_needed`: the band of `ratio / (1 + 2 × ratio) × 100` over the cell's bets (the share of
  bluffs a call of that size needs; null on `no_room` and raises). Cohort = the bettor's. `field` =
  field seats' bets made when the target was no longer in the hand (§1.2); `vs_me` = field seats'
  bets the target called
  (`hp_bet_answers` of the target, `answer = 1`).
- **Callers** (`callers`): per call (`hp_bet_answers.answer = 1`) of a bet of the cell: `bets` =
  calls, `called` = calls, `shown` = the caller's row went to showdown with known cards and
  `hv_<street>`; groups from the caller's `hv_<street>`. `call_needed` null. Cohort = the caller's.
  `field` = field seats calling field seats' bets made when the target was no longer in the hand
  (§1.2); `vs_me` = field seats calling the target's bets.
- `steps`: on `bettors.vs_me.total`: `[{k:'line', dsl:'<street>: V:B > H:C[skipc]'}, {k:'result',
  v:'went_to_showdown'}]` (`skipc`: his call after another player called the bet counts too, as
  his stored answer does); on `callers.vs_me.total`: `[{k:'line', dsl:'<street>: H:B > V:C'},
  {k:'result', v:'went_to_showdown'}]`, both only when `line = all` and `pot = all` (no step says
  the others); every other cell null. The counts are per bet (bettors) and per call (callers) and
  read the bettor's or the caller's showdown, the steps open the target's hands where he reached
  showdown, so in multiway pots they differ by a few: a bet two players called counts two calls,
  a bettor can show down after the target folded later, a player the target called can fold to a
  later raise. The tooltip of "Open these hands" explains the difference.

### 9.2 Selection bias, said on screen

Only called bets can show; bets that took the pot at once never do. A turn bet shows only when the
bettor also reached showdown, so turn bets given up on the river are missing; a turn call shows only
when the caller reached showdown. The block shows `shown / bets` per cell ("shown 38% of 412 bets",
its Wilson interval in the tooltip) and one plain note, always: "Only called bets show their cards:
bets that won at once never do, and a turn bet or call shows only when the player reached showdown.
This is what was shown, not what they bet or called with." GGPoker shows every hand that reaches
showdown; rooms where a losing hand can be mucked show fewer losing hands (the note adds "Rooms
other than GG Network may hide a losing hand." when `ctx.rooms` includes any other room).

### 9.3 Strength groups (`STRENGTH_GROUPS`)

Field groups the [hand strength keys](HAND-STRENGTH.md) by the contribution of
the hole cards. `app/field_bets.py` derives `STRENGTH_GROUP_OF` from the street
categories. `lib/opponents/strength.ts` mirrors that mapping. The last column
gives the key passed to `hvColor()` for each group.

| Group | All streets | Street-specific keys | Colour key |
| --- | --- | --- | --- |
| `nothing` (Nothing) | `unpaired_ace`, `high_card` | River adds `nut_flush_blocker` and `busted_draw` | `high_card` |
| `draw` (A draw) | — | Flop and turn only, `combo_draw`, `flush_draw`, `open_draw`, `inside_draw` | `flush_draw` |
| `pair_below_top` (Pair below top) | `middle_pair`, `lower_pair` | — | `middle_pair` |
| `top_pair` (Top pair or overpair) | `overpair`, `top_pair` | — | `top_pair` |
| `two_pair_plus` (Two pair or better) | `full_house_plus`, `flush`, `straight`, `three_kind`, `two_pair` | — | `two_pair` |
| `other` (Other) | Legacy `other` | River adds `board_plays` | `other` |

A low pair with a draw stays in Pair below top. The Nothing audit excludes both
low pairs and hands where the board plays.

### 9.4 Screen

Component `components/opponents/ShowdownMix.tsx` with the shared `components/opponents/StrengthBar.tsx`
(used by §14.6 too), model `lib/opponents/strength.ts`. Controls: Turn / River (default River);
**What bettors showed** / **What callers showed**; Against everyone / When you called (bettors) or
Against everyone / What they called you with (callers); Line (All bets / Barrels / After a check /
Leads / Raises) and Pot (All / Single-raised / 3-bet / Multiway) `Select`s. Above the bars a
legend of the groups (swatch and name, `StrengthLegend`; no "A draw" on the river, where it can't
occur, and the tooltip leaves it out there too). Per size bucket one
horizontal stacked bar of the groups' shares of `shown`, with `shown` and "shown N% of M" beside
it; under `SHOWDOWN_MIN_SHOWN` shown hands the bar is replaced by the counts. On bettors, next to
the Nothing share: "A call needs ≥ 23–29% bluffs" (`call_needed`). Tooltip: groups with count and
share (Wilson interval), the categories under each group. The vs-me totals open their `steps`. The
note of §9.2 sits under the bars, always. Compare: not read here, one line "<B>: not shown in this
block." Tournaments: the same block, no cohort.

## 10. How you do against them

v1's block (`lib/opponents/tables.ts`, `TablesBlock.tsx`), unchanged in substance: rows Tables with
a fish (`vs: fish`), Only regs (`vs: regs`), Heads-up (`pos: SBHU, BBHU`), spot tree totals with
EV bb/100 and interval, the clean-view buttons. Fish and Reg are the
classes of §3.2 (the reg rule is in "Settings › Regular", not Game Types). The first row reads
"Tables with a Fish" with the tooltip "At least one opponent is Fish, as on the Field: set as Fish by
you, matched by your Fish rule, or called a fish by your reg rule with at least N hands. Names with
fewer hands are No type."; the Only regs tooltip says a No type opponent leaves the hand out. Cash only; tournaments: one line. A row with 0 hands keeps its
button disabled while it is not the active clean view ("No hands here: the clean view would change
nothing."). The share has one decimal and reads "<0.1%" for a real share that rounds to nothing
(`lib/spots/row.ts` `shareText`). Row names and sample words wrap instead of being cut. The clean
view's chip for the fish row reads "Table with a Fish" (§3.2).

## 11. Worth a look (GET /api/field/audits, GET /api/field/audits/checkback)

Module `app/field_audits.py`, router `app/api/field_more.py` (prefix `/api`, tag `field`; shared with
§13). Models `AuditRow`, `AuditCard`, `AuditsResponse`. Parameters: GET /api/general's. The four
cards are about the target's own play, each a group of his hands to look at, with numbers, never a
verdict.

### 11.1 Cards

| Key | Hands | `share` | `required` | Rows | `steps` |
|---|---|---|---|---|---|
| `river_nothing_bets_vs_fish` (cash only) | the target's river bets (`hp_bets` street 3, kind 1) where his `hvm_river` has a bit of the four `nothing` river keys (any board, as the `hv` step reads it) and at least one of the players still to answer it (§6.4) is in the `fish` cohort (§3.2, `min_hands` applied) | the bet won the pot at once (`outcome = 0` without `allin_behind`, §6.4) | the band of `required` over the bets without `allin_behind` | per bet bucket (`POST_SIZE_BUCKETS`) | card: `[{k:'hv', street:'river', cats:[the four]}, {k:'line', dsl:'river: H:B'}]`; row: + `{k:'betsize', bucket}` (not on no_room, §7.2). They open every such bet, not only those answered by a fish (`open_hands`): the card says both numbers |
| `river_checkback_top_pair` | own request (§11.3) | won at showdown (`is_winner` over `went_to_showdown` rows) | null | one row `all` | the chain |
| `river_calls_by_size` | the target's calls of river bets (`hp_bet_answers` of the target, street 3, `answer = 1`, bet `kind` 1) | won at showdown (`is_winner`) | the band of `ratio / (1 + 2 × ratio)` × 100 (the share of showdowns a call needs) | `call_vs_le_35`, `call_vs_35_50`, `call_vs_50_70`, `call_vs_70_100`, `call_vs_100_150`, `call_vs_gt_150` by the bet's `ratio` | row: `[{k:'line', dsl:'river: V:B > H:C[skipc]'}, {k:'betsize', bucket:<class>}]` |
| `folds_to_delayed` | N02 and N04, by position relative to the preflop raiser | folded | null | `ip`, `oop` | The opportunity line opens all replies to the same turn bet. |

- `hands` = the row's decisions (for `folds_to_delayed` the opportunities); `won_bb` = SUM of the
  target's `won_bb` over the same hands; `bb_per_hand` and its interval (1.96 × sample SD / √n).
- `river_nothing_bets_vs_fish` in tournaments: `available = false`, `reason = 'tournament'`, no rows.
- `river_calls_by_size` uses six price bands. The stored bet keeps its original
  price even after another player calls. The line `V:B > H:C[skipc]` includes
  these later calls. A raise changes the price and ends the line. For example,
  with a bet of 5 into 10, a call and a second call, both calls count in
  `call_vs_35_50`. Rounding at a band boundary can change a row (§6.2).
- **Open counts** (`open_hands`, null without steps) count the target's hands
  selected by the current filter and the card or row steps. The fish card opens
  every such river bet regardless of who could answer. The calls card uses
  `field_audits.chain_hands` to resolve the Reports steps. The delayed and
  check-back cards open the hands they count. Where `open_hands` and `hands`
  differ, show both. For example, a player made 12 qualifying bets with nothing. A fish answered
  10 of them. The card counts 10 and opens all 12.
- **Card totals** (`AuditCard.share`, `won_bb`, `bb_per_hand`, `bb_per_hand_ci`): over every row's
  hands, pooled per hand in the same SQL pass (a grouping set; the delayed card: the hands in
  either row), never averaged from the rows. The rows hold disjoint hands (one river bet or call of
  a bet a hand; N02 is in position, the `oop` row acts first), so the card's `hands` is the
  totals' sample. `share` = the card's frequency over `hands` (the check-back card: its row's, over
  the showdowns); the interval 1.96 × sample SD / √hands, from 2 hands. All null without hands and
  on an unavailable card. Not checked against Hand2Note: chosen.
- Cash and tournaments read the same way otherwise. `unstored` as §7.

### 11.2 Screen

Component `components/opponents/AuditCards.tsx`, model `lib/opponents/audits.ts`. A row of four
`Panel` cards headed "Worth a look". Each: a title (§18), one plain sentence of what is counted, the
hands, the share with interval, bb per hand with interval, the needed band where there is one, the
rows as a compact table, and **Open these hands** (card steps) / per-row links.

- bb per hand shows only with its interval: every card has it from its totals
  (`AuditCard.bb_per_hand`, `bb_per_hand_ci`, over `hands`), a card of several rows too; each row
  has its own.
- **Open these hands** and the row arrows use `AuditCard.open_hands` and
  `AuditRow.open_hands` (§11.1). When counted and opened hands differ, show both.
  For example, "12 calls · opens 10 hands". The fish card's button opens all bets
  of the selected size and the tooltip explains that the cohort is dropped.
  Older responses without open counts show no number.

- Under `AUDIT_MIN_HANDS` hands on the card: "Too few hands to look at yet (N)." and no rows; a row
  under `AUDIT_MIN_HANDS` is faint and shows its count only.
- Context lines read from the response grid's data (`queryKeys.field('responses', {...params,
  cohort:'all'})`, shared with the response grid). The check-back card adds "When you bet
  the river, they called: >35–50% pot 41% [37–45] · …" (the target's river rows, `vs_me.call`,
  summed per bucket over river_barrel / river_after_check / river_lead); the delayed card adds "A
  delayed bet of these sizes needs 33–41% folds" (the `turn_delayed` row's `required` per bucket,
  their bets ≥ `RESPONSE_MIN_BETS`).
- Unavailable card: "Needs your reg rule's types: cash only." No card says what the user should do.
- The check-back card has its own skeleton and error (§11.3).

### 11.3 The check-back card (GET /api/field/audits/checkback)

Returns one `AuditCard` (`river_checkback_top_pair`). The hands: the Reports chain `[<the filter's
matrix steps>, {k:'hv', street:'river', cats:['full_house_plus','flush','straight',
'three_kind','two_pair','overpair','top_pair']},
{k:'line', dsl:'river: V:X > H:X[ipl]'}]` (an opponent checked the river and the target checked
behind as the last to act) resolved for the target by the same code POST /api/reports/spot uses.
The line step decodes sequences and takes the heavy slot inside the chain code as every Reports
read does; never wrap the resolve. It may exceed 1.5 s cold; cached (LRU of 16, on_bump), and its
own request keeps the other three cards fast. `steps` = the hv + line steps.

## 12. Compare two fields

The Field part reads a second field (the **B side**) and shows it next to the A side in the field
table (§4.2), the response grid's field line (§7.3), the aggression tables (§8.5) and the
composition's "now" numbers (§5.1). Model `lib/opponents/compare-fields.ts`, control
`components/opponents/FieldComparePicker.tsx` in the header strip.

- **Picker** ("Compare with…", a `Popover`): **Stakes**, **Room**, **Table size**, **Previous
  period**, **From the bar** (shown when the bar's comparison is a period, previous period or
  checkpoint), and **Off**. Lists come from `FieldResponse.scope.all_*`.
- **Two sides that don't overlap.** When the filter already fixes the kind to one value (a `stakes`
  step with one stake, a `room` step with one room, a `tsize` step with one size), A is the filter
  and the picker picks B among the other values. When it doesn't, the picker picks a pair (A value,
  B value; A defaults to the value with most hands), and the Field part's A side is narrowed to the
  A value for every block (`FieldCompareSide.aName` names it; a line: "Comparing $0.05/$0.10 with
  $0.10/$0.25 on the Field only; your filter is unchanged"). The "Your side" select shows the A
  value in effect (`effectiveA`: the asked A unless it is B, else the first other value); picking
  the current B there swaps the two. Previous period is disjoint by construction (the window right
  before the filter's). The bar's own comparison (`barASide`):
  - **checkpoint**: B is the hands up to the checkpoint (`compareQuery`); A is narrowed to the
    filter's hands from one second after it (exact bounds are inclusive both ways), its date step
    in `aSteps` for the click-through, `aName` its date label ("Since 05-10-2026 14:00"), the line
    "Comparing the hands after the checkpoint with <B> on the Field only; your filter is
    unchanged." A filter whose dates start after the checkpoint stays as it is; one whose dates end
    before it disables the option: "Your date range ends before this checkpoint."
  - **period**: offered only when it lies outside the filter's dates; otherwise disabled with "This
    period overlaps your date range. Pick dates outside it, or another comparison." (All Time
    always overlaps).
  - Under Last Session the session's dates are known only to the backend: A stays as it is (the
    one case where the sides are not checked here).
  The app-wide bar keeps its own first column as the filter is set; only the Field narrows A. Not
  checked against Hand2Note: chosen.
- **Params** (`compareFieldParams(a, choice)`, pure): stakes → the chain with its `stakes` and
  `game` steps replaced by `{k:'stakes', v:[s]}`; room → `room` replaced by `{k:'room', v:[id]}`;
  table size → `tsize` replaced by `{k:'tsize', v:[n]}`; previous period / from the bar →
  `baselineFor(shown, ...)` (`lib/modern/compare.ts`), which swaps the date / session step. The
  target and every other step stay.
- **Name** of a side: the stake ("$0.10/$0.25"), the room's name, "6-max" / "9-max" ("N-max"),
  "Previous period", the bar's `compareSource` name.
- **States**: Previous period without a date step in the filter: disabled, "Pick a date range
  first." Stakes / Room / Table size with one value in `all_*`: disabled, "Only one stake in these
  hands." (room, table size alike). B side with 0 hands: "No hands for <name>."
- The bar's own comparison: period / previous period / checkpoint feed the picker as "From the bar"
  (picked by default while the bar has it and the option is not disabled); a player or regulars comparison is not read here, one
  line: "<source>: not read on the Field. Use Compare with… for a second field." (replaces v1's
  `compareNote`; `FIELD_WHERE` in `lib/modern/compare.ts` is reworded at integration).
- A difference is marked (neutral caret, "worth a look") only where both sides have at least
  `FIELD_COMPARE_MIN` (= `COMPARE_THIN_SAMPLE`, 100) opportunities and their Wilson intervals are
  apart (`intervalsApart`). Otherwise both numbers show, unmarked.
- The B side's requests are the same endpoints with B params (separate cache keys).
- The picker's choice is screen state (not stored, cleared when the workspace or target changes).
- A loaded reference file (the bar's Reference choice) is read by the field table only, by General
  cell id (`referenceCompareCells`), as a column named after the file, after the B column. The
  reference file format is not extended in this version (open item).

## 13. Tournaments: calling all-ins (GET /api/field/shoves)

Module `app/field_shoves.py`, router `app/api/field_more.py`. Models `ShoveRow`, `ShovesResponse`.
Parameters: GET /api/general's (asked with `session_type = tournament`; in cash the same counts are
returned, `by_bounty` empty, and the screen doesn't ask).

- **Facing an open all-in** (`total`, `by_*`): a row whose hand start is `open_raise_allin`
  (`START_FACED_SQL = 9`, `spot_facts.START_FACED_CODE`). Its first decision (`h2n_first`, the
  decision-type bits): call or raise = **call**, fold = not; hits = calls, opps = rows.
- `you`: the target's rows. `field`: field rows whose shover (`RAISER_SQL` position) is not the
  target's position in that hand. `vs_me`: field rows whose shover sat in the target's position
  (join the target's row in the same hand; positions are unique per hand; SBHU / BBHU through
  `spot_facts.seat_sql` / `HEADS_UP_SQL` with the right alias).
- `by_cover`: `COVER_SQL` 1 covers / 2 covered / 3 equal (against the shover). `by_depth`: the
  answering seat's own starting stack in bb (`chain.STACK_BB_SQL`, needs `hands h`), buckets
  `spot_tree.STACK_CUTS` → '0-20' … '100+'. Depth is the stage proxy (as Focus's stage row); no
  other stage split. `by_bounty`: the hand's tournament in the bounty set
  (`chain._BOUNTY_TOURNAMENTS_SQL`) → `bounty`, else `no_bounty`; bounty sizes are not read.
- **Facing a re-shove** (`reshove_total`, `reshove_by_depth`): from the bet facts: bets of spots
  4-5 with `allin`, answers with `was_raiser` (the opener); call = answer call or raise. `you` = the
  target's answers; `field` = field openers facing a re-shove by someone other than the target;
  `vs_me` = field openers facing the target's re-shove. Depth = the opener's own starting stack.
  `steps` null.
- `steps` (the target's own rows of an open-shove row): `[<plain step>, {k:'faced',
  street:'preflop', a:'open_raise_allin'}]` with the plain step `{k:'covering', v:'covers' |
  'covered'}` / `{k:'stack', lo, hi}` / `{k:'bounty', v}`; if `faced` does not accept
  `open_raise_allin` at the hand start, the plain step alone. `equal` (the covering step has no such
  value) and `total`: null.
- SQL only, cache LRU of 32 on_bump, < 1.5 s.

Screen: `components/opponents/ShoveBlock.tsx`, model `lib/opponents/shoves.ts`. One `Panel`
titled "Calling all-ins" holding four small tables, two a row from `lg` (`SHOVE_TABLES` order: By
stacks against the shover / Bounty or not, then By your depth / Facing a re-shove by your depth: the
two short tables side by side, then the two tables by depth, each pair of about the same height).
Each table keeps its
own height (`items-start`, never stretched to its neighbour's with an empty bordered foot).
Captions and row labels wrap onto a second line rather than being cut (Russian "Против ваших
олл-инов", "Покрывает пушера" in a 1280 px window's half-width table). Not
checked against Hand2Note: chosen. Columns You ·
Against everyone · Against your all-ins, each value + interval "[8–34]" + sample, shares in §7.3's
rounding; under `SHOVE_MIN` the count only. A row where no column faced an all-in (often Equal
stacks) is left out. Rows with steps open the target's hands. Note
under it: "The field is not split by type in tournaments; depth is each player's own starting
stack." No open shoves at all: "No all-ins faced in these hands." `by_bounty` empty: its table is
hidden.

## 14. Names

### 14.1 The list

`components/opponents/OpponentList.tsx`, model `lib/opponents/model.ts`. The `players` split of the
whole chain, as v1 (not read over `OPPONENT_SPLIT_MAX_HANDS`, with "Find any player…"), with:

- The GG line once at the top of the part (the Names part's one statement of it): "GG Network
  changes names every session or two: a name's numbers describe that name only, and most have few
  hands." The list starts folded only where it can't help: a room that hides names and a filter
  over `OPPONENT_SPLIT_MAX_HANDS`; a readable filter (a session from Review's See the names, a day)
  opens it at once. Folded, the body says so: "The list is folded: names here last a session or
  two." with Show names.
- Columns: Player, **Type**, Sample, the split's numbers, **Note** last (so beside the panel the
  type, sample and numbers stay in view). Default widths: each caption in full (a number column's
  width from its caption, a Cyrillic letter counted wider than a Latin one; Sample with room for the
  sort arrow), Player 112 px, Type 88 px, Note 96 px (cut lines in its tooltip), so every default
  column fits a 1280 px window without the panel, English and Russian. Not checked against
  Hand2Note: chosen. **Type**: the class (§3.2, `row.player.cohort`): Fish / Reg as the class's
  swatch + name (`row.player.marker`), a class set by hand with a small pin icon, the tooltip saying
  where it came from ("Reg: your Reg rule matches him.", "Fish: set by hand.", "Fish: your reg
  rule, over his cash hands …"); No type drawn quiet. (The separate Marker column is gone: the
  class is one thing now.) **Note** (the
  newest note's date as "Nov 12, 2026" (the app's medium date, as First / Last seen) plus the first line, `row.player.note`; faint when older than
  `NOTE_OLD_DAYS`; empty when none).
- The Type filter: **All types**, **Reg**, **Fish**, **No type** (a `Select`; Reg and Fish with
  their swatches), applied on the client over `row.player.cohort`. An older backend without
  `cohort`: Reg / Fish by `reg`, the filter's tooltip "Names under N hands may show as Fish here."
- Row click opens the panel; the URL's `player` follows it.
- **Not readable** (the filter has more than `OPPONENT_SPLIT_MAX_HANDS` hands):
  the warning plus three buttons **Last session**, **Today** and **This week** that set the
  filter's date scope (`onDateScope`, the presets of `lib/reports/steps.ts`); Find any player… is
  the header's (once). **No hands for the filter**: `EmptyState` no-match with Clear filters.
- Tournaments: the Won from you column is chips there and says so ("Won from you, chips"); the
  panel's Won from you follows the same session type (chips in tournaments, `NameCard.won_from_you_unit`),
  so list and panel count the same thing (the panel over the whole workspace's stored rows, the
  list over the filter's hands). The money columns' chips (Won from you, All-in luck) are the
  Reports grids' shortened chips with a plus on a positive number ("+1.5k", "-18k"), signed as
  their cash form ("+$0.05") and, for Won from you, the panel's "+1,496" (`signedChipsCell`). Not
  checked against Hand2Note: chosen.
- The list and the panel fill the rest of the scrolling area below them (measured, so the page
  itself never scrolls together with them); the panel is `w-md` (`w-lg` from `2xl`) and its lit
  frame stays put while its content scrolls inside it.
- Tournaments: "Fish and Reg from cash hands." once above the list.
- Search, sort by sample: v1.

### 14.2 Classification columns

The classification pass (`player_classification.batch_update_player_types`) also writes per
(player, workspace), over valid cash rows: `hands`, `vpip_hits`, `vpip_opps`, `pfr_hits`,
`pfr_opps`, `tb_hits`, `tb_opps` (3-Bet: row P07), `limp_hits`, `limp_opps` (P22), `fts_hits`,
`fts_opps` (Fold to Steal BB: P26F), `wtsd_hits`, `wtsd_opps` (showdowns among hands with a flop action),
`won_bb` (DOUBLE), `bb_hands` (hands with a main blind) (new columns on `player_classifications`,
added with `_add_column_if_missing` in `ensure_schema` of `app/player_markers.py`). Every pass writes
`hands = 0` (not NULL) for a player without valid cash rows. A NULL `hands` on an existing row (a
database from before) makes the startup run one full pass (`batch_update_player_types(db)`,
player-level SQL, a few seconds), flagged by the setting `classification_counts = 1` once done; it
is skipped while a rebuild is pending (the rebuild's finalize writes the columns).
`NameStats` reads these columns over the whole workspace's valid cash hands.

The name card, seat facts and both user marker rules use the WTSD sample from
[Stats §4.7](H2N-COMPATIBLE-STATS.md#47-showdown-cells). Count each hand once when the
player acted on the flop (`E_FLOP_ANY`). A flop fold and a flop all-in that reaches
showdown give 1/2 (50%). Calling a preflop shove with chips left adds nothing if the
board runs out without a flop decision. With that last hand alone, WTSD is null and
no WTSD range matches, even 0–100%. The version 39 rebuild refreshes the stored counts.

### 14.3 The panel (GET /api/names/{id}/card)

`components/opponents/OpponentPanel.tsx`. Its header comes from `NameCard` (one cheap read by id,
replacing v1's `getPlayers({search})` lookup): name, room (with a small icon and the GG tooltip
when `unstable_name`, not a line), the class line (`cardTypeText`: "Fish", "Reg · set by hand",
"Fish · by your rule", "No type (under 50 hands)" when the reg rule calls a short name fish), three counts with distinct
labels: "Hands in this filter" (the list row's), "Hands in this database" (`hands`, session type)
and "Cash hands for VPIP / PFR" (`stats.hands`, all table sizes), first / last seen, and "Won from you" with its
interval and "over N shared hands" (`hands_with_you`). Won from you follows the request's session
type as the names list does: money in cash, chips in tournaments, labelled by
`won_from_you_unit` ("Won from you, chips"); stored rows only (`h2n_won_from_ref`, the hand
currency), where the list's Players split also replays hands whose stored reference is another
seat. Not checked against Hand2Note: chosen. Backend: `app/player_notes.py`
(`name_card(db, ws, player_id, session)`), route in `app/api/names.py`. 404 for an unknown id.

Sections, top to bottom:

1. **Class** (`MarkerPicker`: Fish and Reg as swatches + "None"; sets `color_tag` to `'1'` / `'2'`
   (None: `''`) via PATCH /api/players/{id}/notes `{color_tag}`; "By your rule" / "By the reg rule"
   with the class shown when nothing is set by hand, a manual assignment hint when none). After a change:
   `invalidateNameData` (§14.4). The automatic 6-max class shows its confidence guide (§3.2)
   and `six_max_hands`, the player's valid six-seat cash hands in this workspace even when
   viewing tournaments. This count is null for ranges or while a stats rebuild is pending.
2. **Notes** (§14.4).
3. **Next to the field** (§14.7).
4. **What he showed by size** (§14.6).
5. Buttons: **Filter to hands with this player** (v1), **Report on this player** (v1), **His numbers
   against you** (§14.8).

"Hands in this filter" without a list row: "none" when the list of this filter is loaded, else
"not counted" (the list is folded or not readable). **Report on this player** closes the panel: the
name is the target then, and its Against you / Report buttons no longer apply.

States: a hero account (`is_hero`): no Won from you, no His numbers against you, no Against you
column; its words say "This account" / "What this account showed by size", not "Him" / "he", and
Next to the field has no type column. A name with 0 hands of the session type: "No <cash / tournament> hands of this name in this
workspace." and no Next to the field. `stats` null: "No cash hands to type him from." (wraps under its label rather than being cut,
as in Russian it is longer than the panel's line; not checked against Hand2Note: chosen). Empty notes:
"No notes yet." with the Add button.

### 14.4 Dated notes

Table (`app/player_notes.py` `ensure_schema`):

```sql
CREATE SEQUENCE IF NOT EXISTS seq_player_notes START 1;
CREATE TABLE IF NOT EXISTS player_notes (
    id BIGINT PRIMARY KEY DEFAULT nextval('seq_player_notes'),
    player_id INTEGER NOT NULL,     -- players.id (no FK: players is FK-referenced already, keep writes simple)
    text VARCHAR NOT NULL,
    created_at TIMESTAMP,           -- local naive; NULL only on the legacy note
    updated_at TIMESTAMP,
    hand_id VARCHAR,
    workspace_id INTEGER,
    legacy BOOLEAN NOT NULL DEFAULT FALSE
);
```

- Notes belong to the player (room + name), like `players.notes` today: global across workspaces.
  Workspace delete and clear leave them; their `hand_id` / `workspace_id` are set to NULL (text and
  dates kept), and a workspace-less link whose hand is stored nowhere loses its `hand_id`
  (`player_notes.unlink_workspace`). Deleting a player is not a path the app has.
- **Migration** (once, setting `player_notes_migrated`): every non-empty `players.notes` becomes one
  note with `legacy = TRUE`, `created_at = updated_at = NULL` ("Undated, from before notes had
  dates").
- **Legacy mirror**: `PATCH /api/players/{id}/notes {notes}` (the Extras page) keeps writing
  `players.notes` and also replaces the text of that player's legacy note (creating it if missing,
  deleting it when the text is emptied), setting `updated_at` to now. Writing the legacy note
  through PUT also updates `players.notes`.
- Endpoints (`app/api/names.py`): GET `/api/names/{id}/notes` → `PlayerNotesResponse` (newest first
  by `updated_at`, nulls last); POST `/api/names/{id}/notes` (`NoteInput`) → the new `PlayerNote`
  (created = updated = now); PUT `/api/names/notes/{note_id}` (`NoteInput.text`) → the note
  (updated = now; `hand_id` / `workspace_id` unchanged); DELETE `/api/names/notes/{note_id}` →
  `{ok:true}`. Text trimmed, 1..`NOTE_MAX_CHARS` (4,000), else 422; unknown id 404; a `hand_id`
  that names no stored hand (in the note's `workspace_id` when given, else in any workspace) 422,
  so a note's "From hand" link always opens a hand.
- Every write runs under `with db_lock(): db = get_db()` (as PATCH /players does), never on a read
  cursor. Writes are not hand data: no `data_generation` bump; the data-version middleware moves
  the fingerprint (non-GET). A `color_tag` write raises the manual class counter (§17.2).
- **Frontend invalidation** (`invalidateNameData(queryClient, playerId)` in
  `lib/players/notes-api.ts`), after every note or class write: `players.notes(id)`,
  `['players','card']`, `['players','detail']` (the filter bar's class dot), `['players',
  'seat-facts']`, `['reports','split']`, `['general','opponents-field']`, `['general','field']`.
- **Note summary** (`NoteSummary`): count + newest note's first `NOTE_PREVIEW_CHARS` (140)
  characters and its `updated_at`. Added post-cache to the players split rows (`apply_player_types`
  in `reports/split.py`, with `marker` / `marker_source` / `cohort`), to `NameCard` and to
  `SeatFacts`.
- **UI** (`components/players/PlayerNotes.tsx`, reusable; model `lib/players/notes.ts`): a list,
  newest first; each note shows its date ("Nov 12, 2026, 14:05"; legacy: "Undated, from before notes
  had dates") and its age ("3 months ago"); a note older than `NOTE_OLD_DAYS` (180) is drawn faint
  with its age as "Written 7 months ago" (no other label). Add (a `Textarea` + Save), Edit (in
  place), Delete (with a confirm). A note written from a hand shows "From hand <id>" opening the
  hand.
- **"Add to player note"** on a hand row (`AddPlayerNoteDialog`, `lib/hands/player-note.ts`): posts a
  new dated note with `hand_id` and the hand text appended after a blank line (instead of appending
  to the one undated text).
- **The rail's player menu** (`RailPlayer.tsx`, `components/players/usePlayerMarker.ts`,
  `lib/players/notes.ts`): Open Notes / Add Note go to `/field?view=names&player=<id>` (and
  `&note=add`) instead of the Extras page; the class dot and "has notes" read `players.card`
  (`marker`, `notes.count`).

### 14.5 Fish and Reg: the classes and the user's rules for them

- **Two fixed classes** (`config_sections.DEFAULT_MARKERS`, `lib/config/types.ts` `PLAYER_CLASSES`):
  Fish (id 1, `tag-3`) and Reg (id 2, `tag-7`). No custom colours: the shell retired
  `config.color_markers` (its section and `GET /api/config/color_markers/next-id` answer 404). A class
  set by hand is `players.color_tag` `'1'` / `'2'`; PATCH /api/players/{id}/notes refuses any other
  non-empty value (422). Every response draws a class as `marker: {id, name, color}` (null = No
  type) with `marker_source` `'manual' | 'rule' | 'type'` (null = No type) and `cohort`.
- **The user's rules** (config `player_class_rules`, `config_sections.PlayerClassRules`,
  `lib/config/types.ts` `PlayerClassRules`): `{fish: MarkerRule | null, reg: MarkerRule | null}`,
  both null by default (never shipped); unknown keys 422. A `MarkerRule`: `min_hands`
  (1..1,000,000) and inclusive [lo, hi] ranges for any of `vpip`, `pfr`, `three_bet`, `limp`,
  `fold_to_steal`, `wtsd` (0..100), `vpip_minus_pfr` (-100..100), `bb100` (-1000..1000), lo ≤ hi; at
  least one range (422 otherwise); absent ranges are left out of the stored JSON. A rule matches a
  player when his classification columns in the workspace have `hands >= min_hands` and every given
  range holds (the reg rule's 1e-6 tolerance; `bb100` over `bb_hands`; a stat without a sample does
  not hold).
- **Resolution** (§3.2; one resolution, two implementations kept equal, `app/player_markers.py`;
  **Not checked against Hand2Note: chosen**, Hand2Note's player markers are set by hand):
  1. set by hand: `TRIM(players.color_tag)` `'1'` → Fish, `'2'` → Reg (`manual`);
  2. else the Reg rule, then the Fish rule (`rule`): **a player both rules match is a Reg** (the
     editor and the Settings caption say so);
  3. else the reg rule's `is_reg` when `hands >= ` the reg rule's `min_hands` (`type`);
  4. else No type.
  `class_sql(rules)` / `class_source_sql(rules)` / `marker_id_sql(rules)` give the SQL `CASE` (over
  `p.color_tag` and `pc.*`; validated literals inlined); `resolve_class(rules, color_tag, row)` /
  `resolve_marker(...)` the same in Python; `get_rules(db)` reads the two rules and the reg rule's
  `min_hands` (`ClassRules`). `api/players.py` (the players list, its Colour Marker filter `marker`
  = 1 | 2, anything else 422, the player header), `reports/split.py` `apply_player_types`,
  `player_notes.py` (the card, the seat facts) and `field_cohorts.py` (every Field reader) all read
  it. The player dialog's Fish/Reg filter (`reg`) stays the reg rule's own verdict (Hand2Note's).
- The columns are cash: in tournaments a class by rule or by the reg rule comes from the player's
  cash hands (§3.3).
- A rule edit needs no rebuild (`player_class_rules` is not in the rebuild fingerprint) and bumps no
  data generation: the caches that read classes key on `rules_hash(rules)` (both rules and the reg
  rule's `min_hands`) and the manual class counter (§17.2); the Settings save invalidates every query.
- **Migration** (`config_sections.fold_custom_markers`, at startup, once): a database that still
  stores `config.color_markers` gets its hand-marked players moved to Reg (a marker flagged regular)
  or Fish; the first rule of a regular marker becomes the Reg rule and the first rule of the others
  the Fish rule, when `config.player_class_rules` is not stored yet (an invalid rule is dropped);
  then the stored list is removed.
- **Settings UI** (`components/configuration/ClassRulesSection.tsx`, under the reg rule in the
  Regular row's editor, Settings › Regular): the order said in one line ("A player's class: the one
  you set by hand; else your Reg rule, then your Fish rule (a player both rules match is a Reg);
  else the rule above, for players with at least N hands; else No type. …"), then one row per class
  (Reg, Fish): swatch, the rule's summary ("VPIP 40–100 and PFR 0–15 with 50+ hands") or "No rule",
  Set rule… / Edit opening `MarkerRuleEditor` (Minimum hands, then a range row per stat: a checkbox
  to use it, two number inputs; Remove rule when one is stored). Reset (asks first) removes both.
  The Regular row's summary adds " · your Fish rule" / " · your Reg rule" / " · your Fish and Reg
  rules" (`settings-map.ts` `regularRowSummary`). Model: `lib/config/marker-rule.ts`.
- **Names** (`lib/config/marker-name.ts` `markerName`): the classes are sent with their English names
  (id 1 "Fish", id 2 "Reg") and drawn in the interface language ("Фиш", "Рег"). Not checked against
  Hand2Note: chosen. A type taken as a group (the composition's "Фиши 0.5 на раздачу", Review's Who
  was at the tables "Фиши 1.2") uses the plural cohort word (`tc('cohort', 'Fish')`), not the class
  name.

### 14.6 What he showed by size (GET /api/field/name-sizes)

`app/field_bets.py`, route in `app/api/field_bets.py`. Parameters `workspace_id`, `player_id`,
`session_type`. Over the whole workspace (names are short-lived, so no filter), per street (flop,
turn, river) and bucket:

- **His bets** (`cells`, `total`): `hp_bets` of his rows, `kind` 1: `bets`, `all_fold` (outcome 0),
  `called` (outcome 1), `shown` and `groups` (§9.1 rules, his own `hv_<street>`).
- **His answers** (`answers`, `answers_total`): his `hp_bet_answers` rows to other players' bets
  (`kind` 1), by the bet's bucket: `faced`, `fold`, `call`, `raise` per answer.

Component `components/opponents/SizeFingerprint.tsx`: a street toggle; two small tables, "His bets"
(per bucket the bet count, everyone-folded share, and the `StrengthBar` of what he showed) and "His
answers to bets" (fold / call / raise with intervals). Under `SHOWDOWN_MIN_SHOWN` shown: counts
only; under `RESPONSE_MIN_BETS` answers: counts only. Note: "Only his called bets show his cards."

### 14.7 Next to the field

`components/opponents/NameVsField.tsx`, model `lib/opponents/name-vs-field.ts`. Rows
`NAME_VS_FIELD_CELLS` (all in `FIELD_CELLS`, so every column has them): VPIP, PFR, 3-Bet, Fold to
3-Bet, Steal, Fold to Steal BB, C-Bet Flop / Turn / River (the funnel), Fold to C-Bet Flop, AFq
Flop, WTSD, W$SD. Columns:

- **Him**: GET /api/general with `player_id` = the name and the filter's **scope steps only**
  (date, stakes, game, mode, room of the matrix chain: the hero's own `pos` / `stack` / `with` /
  `vs` steps say nothing about him), through the Stats tab's general query options (shared cache);
  value + Wilson interval + sample.
- **Against you**: that cell's `vs_user` (interval and sample), counted against the active hero;
  absent when the backend sends none or the name is a hero account.
- **His cohort** and **All opponents**: GET /api/opponents/field with the same scope-only chain and
  the hero as target (one more request, `opponentFieldQuery`), the group of `NameCard.cohort` and
  `all`.
- Tournaments: Him and Against you from tournament hands; the type column is left out (every
  tournament seat is No type: it would repeat All opponents), said in the header.
- W$SD uses showdowns with a flop action for the interval and sample (§4.2).
- "Worth a look" reads "the 95% intervals of his number and of <column> do not overlap" (no
  possessive built from a column name).

No colour; a difference marked only by `intervalsApart` with "worth a look". Under the thin
threshold the value is faint.

### 14.8 His numbers against you

The button sets the rail's player to the name and opens Stats. Every headline value
covers the selected player’s full sample. Values against Hero and their samples appear
separately in the detail (§3.5 of `H2N-COMPATIBLE-STATS.md`). A `with` step of the hero is not used: on a database of the
hero's own hands every hand of an opponent already includes the hero, so it changes nothing.
Hidden for a hero account.

## 15. Outside the tab

### 15.1 Replayer seats (GET /api/names/seat-facts)

`app/player_notes.py` `seat_facts(db, ws, ids)`, route in `app/api/names.py`. Parameters
`workspace_id`, `ids` (1..`SEAT_FACTS_MAX_IDS` = 10, 422 otherwise). For each id that exists, in the
asked order: `NameStats` from the classification columns, `reg`, `cohort`, `marker`,
`marker_source`, `color_tag`, `NoteSummary`; `as_of` = now. One SQL read, no cache (cheap by id).

Frontend (`components/hands/replayer/PlayerSeat.tsx`, `useReplayerState.ts`, `SeatPopover.tsx`,
model `lib/players/seat-facts.ts`): `PlayerSnapshot` carries `player_id`; the replayer asks the seat
facts of the hand's players minus the hero accounts once per hand (`players.seatFacts`), only when
the hand has player ids and a workspace (never on the shared-hand page `/hand`).

- Each seat shows its class dot (Fish / Reg, §14.5; none for No type) and a note icon when it has
  notes (tooltip: the newest note with its date), and on **cash** hands "24 / 18 · 312" (VPIP / PFR ·
  cash hands; faint under `SEAT_THIN_HANDS` = 30), the intervals in its tooltip. On **tournament**
  hands the numbers line is hidden (the numbers are cash); the class dot and note stay.
- `stats` null: the seat shows only its class dot and note; the popover says "No cash hands to read."
- One label above the table: "Seat numbers as of now, not as of this hand." (on tournament hands:
  "Fish / Reg and notes as of now.").
- Clicking a seat opens **SeatPopover** (a `Popover`): the name and room, the full `NameStats` with
  intervals and "Cash numbers, as of now", the Class block (`MarkerPicker`) and a quick note
  editor that posts a dated note with this hand's `hand_id` (`PlayerNotes` in compact add mode),
  and **Open in Names** (`/field?view=names&player=<id>`).

### 15.2 Review

§5.3.

## 16. Thresholds and choices

### 16.1 Thresholds

Every constant is named in code with "Not checked against Hand2Note: chosen" at its definition.

| Constant | Value | Where | Meaning |
|---|---|---|---|
| `RESPONSE_MIN_BETS` | 10 | `lib/opponents/responses.ts` | a side's share shows only as a count below it |
| `RESPONSE_THIN_BETS` | 50 | same | faint below it |
| `COHORT_THIN_SHARE` | 0.8 | same | share of cells under `RESPONSE_MIN_BETS` that makes a cohort too thin to read by size |
| `FLAT_MIN_BUCKETS` | 3 | same | readable sizes needed for the flat flag |
| `FLAT_MIN_BETS` | 50 | same | bets for a size to be readable for the flat flag |
| `FLAT_MAX_POINTS` | 5 | same | fold shares within this many points = flat |
| `RAISE_MIN_ANSWERS` | 30 | `lib/opponents/aggression.ts` | shares show only as counts below it |
| `SHOWDOWN_MIN_SHOWN` | 20 | `lib/opponents/strength.ts` | shown hands for a strength bar |
| `AUDIT_MIN_HANDS` | 10 | `lib/opponents/audits.ts` | a card, and each row, reads "too few" below it |
| `SHOVE_MIN` | 20 | `lib/opponents/shoves.ts` | call shares show only as counts below it |
| `COMPOSITION_THIN_HANDS` | 50 | `lib/opponents/composition.ts` | a bucket drawn faint below it |
| `COMPOSITION_RATE_MAX_HALF_WIDTH` | 100 bb/100 | `lib/opponents/composition.ts` | a bucket's bb/100 left off the line when its interval is wider either side |
| `MILESTONE_MIN_SPACING` | 0.12 of the graph's hands | `lib/home/milestones.ts` | (Home) two milestone names closer than this run together: the later wins |
| `TOP5_WARN_SHARE` | 0.5 | `lib/opponents/field.ts` | five players' share of seats that adds the "narrower than the spread" note |
| `SCOPE_BUTTONS_SHOWN` | 4 | `lib/opponents/cohort.ts` | narrow buttons per kind in the mixed-scope line |
| `TABLE_MATES_MIN_DIFF` | 0.3 | `lib/review/table-mates.ts` | per-hand difference worth saying |
| `NOTE_OLD_DAYS` | 180 | `lib/players/notes.ts` | an old note is drawn faint |
| `SEAT_THIN_HANDS` | 30 | `lib/players/seat-facts.ts` | seat numbers faint below it |
| `NAME_VS_FIELD_CELLS` | 13 ids | `lib/opponents/name-vs-field.ts` | the panel's comparison rows |
| `FIELD_COMPARE_MIN` | `COMPARE_THIN_SAMPLE` (100) | `lib/opponents/compare-fields.ts` | both sides need it to mark a difference |
| `REQUIRED_BAND` | (0.10, 0.90) | `app/field_bets.py` | percentiles of the needed band (also `call_needed`, §11 bands) |
| `RERAISE_EDGES` | 3.0, 3.5, 4.0 | `app/bet_facts.py` | re-raise size buckets (× the raise re-raised) |
| `COMPOSITION_MAX_BUCKETS` | week 104, month 60 | `app/field_composition.py` | newest buckets kept |
| `BACKFILL_CHUNK_HANDS` | 2,000 | `app/bet_facts_backfill.py` | hands per fill transaction |
| `BACKFILL_BUMP_HANDS` | 50,000 | same | hands between two Field cache refreshes during the fill |
| `SEAT_FACTS_MAX_IDS` | 10 | `app/player_notes.py` | ids per seat-facts request |
| `RULE_DEFAULT_MIN_HANDS` | 50 | `lib/config/marker-rule.ts` | the minimum hands a new Fish / Reg rule starts with (§14.5) |
| `NOTE_MAX_CHARS` | 4,000 | same | note length |
| `NOTE_PREVIEW_CHARS` | 140 | same | summary length |
| `STRENGTH_GROUP_OF` | §9.3 | `app/field_bets.py` + `lib/opponents/strength.ts` | category → group |
| `BET_SPOT` | §6.3 | `app/bet_facts.py` | spot codes, append-only |
| v1 constants | unchanged | `lib/opponents/*` | `OPPONENT_SPLIT_MAX_HANDS` 5,000, `OPPONENT_SOME_HANDS` 200, `OPPONENT_PLENTY_HANDS` 1,000, `FIELD_GAPS_SHOWN` 5 |

Intervals: Wilson 95% (z = 1.96) on every frequency (`spot_tree.wilson` backend, `wilsonBand`
frontend); money per hand: 1.96 × SD / √n.

### 16.2 Choices (rules, not numbers)

Each rule below is Mimir Poker's own; the module named carries the comment "Not checked against
Hand2Note: chosen" at the rule, and the commit message lists the areas.

| Rule | § | Module |
|---|---|---|
| Who is left out of the field (hero target vs other target) | 1.1 | `app/field_cohorts.py` |
| The two sides, against everyone / against me | 1.2, 1.3 | `app/field_bets.py`, `app/field_shoves.py` |
| Cohort definitions (the player's class; the reg rule's verdict needs `min_hands`; No type) | 3.2 | `app/field_cohorts.py`, `app/player_markers.py`, `lib/opponents/cohort.ts` |
| Cohort rule per block (every player still to answer / the answerer / the bettor / the caller) | 3.1, 6.4 | `app/field_bets.py`, `app/field_cohorts.py` |
| Wilson on expression cells from value × sample | 4.2 | `lib/opponents/field.ts` |
| Composition buckets on local time with the day start (not the UTC calendar the Month split uses) | 5.2 | `app/field_composition.py` |
| Continuous bet and raise buckets | 6.2 | `app/bet_facts.py` |
| Spot rules (codes without a Reports row) | 6.3 | `app/bet_facts.py` |
| Responders, answer, `after_call` / `checked_first` / `acted_before` / `was_raiser` | 6.4 | `app/bet_facts.py` |
| Flat response, carets against the needed band | 7.3 | `lib/opponents/responses.ts` |
| Limpers left out of answers to a first raise | 8.2 | `app/field_bets.py` |
| Shown = went to showdown with known cards and a hand value | 9.1 | `app/field_bets.py` |
| Strength groups | 9.3 | `app/field_bets.py`, `lib/opponents/strength.ts` |
| Audit cards' definitions; a call's needed share ratio / (1 + 2 × ratio); call results as won at showdown | 11 | `app/field_audits.py` |
| Difference marking between two fields | 12 | `lib/opponents/compare-fields.ts` |
| Call = call or raise facing an all-in; depth = own stack | 13 | `app/field_shoves.py` |
| Class precedence: set by hand > the Reg rule > the Fish rule (both match: Reg) > the reg rule with its `min_hands` > No type | 3.2, 14.5 | `app/player_markers.py` |
| Which stats a Fish / Reg rule can bound, and their bounds | 14.5 | `app/config_sections.py` `MarkerRule`, `lib/config/marker-rule.ts` |
| Custom markers' rules carried onto the classes at the fold (first regular → Reg, first other → Fish) | 14.5 | `app/config_sections.py` `fold_custom_markers` |
| Note limits and `NOTE_OLD_DAYS` | 14.4 | `app/player_notes.py`, `lib/players/notes.ts` |

The popup and Field share the `call_vs_*` and `fold_vs_*` price bands, the
`bet_*` bands and the `pre_open_*bb` sizes. General cells follow Stats.

### 16.3 As built (rules the build settled where this spec was silent or differed)

- §6.2. Early versions grouped all-in bets with raises in `no_room`, so a size
  filter could open more hands than the cell counted. Version 4 counts each
  measurable all-in bet at its price. The fill processes NULL `h2n_bets`,
  including refused hands, and waits during a rebuild.
- §1.2 and sections 7–9. Counting an open as a field bet when the target folded to a
  subsequent 3-bet inflated the raised share. The target must already be out of
  the hand when the field bet is made.
- §2.6: when the comparison narrows the A side to one value, the A value's step goes before the
  cell's steps, so the opened hands are the counted ones.
- §11.2: `AuditCard` first carried no card-level figures; it now has its totals (§11.1 "Card
  totals": share, won bb, bb per hand with its interval, pooled per hand) and open counts
  (`open_hands`, which replaced the fish card's `open_bets`).
- §13: `vs_me` open shoves also need the target's first preflop decision to be the hand's first
  raise (EP / MP names repeat at a full ring).
- §14.4: "From hand <id>" opens the hand in the hand drawer (no route takes a hand id); a note
  written in another workspace shows the link disabled.
- §15.1: the seat strip sits under the plaque and moves a bet it would touch; quick replay reads no
  seat facts; the popover reads the room from the name card (`SeatFacts` has no site); hero
  accounts are left out by `is_hero` plus a username match (the hand detail marks one account).

## 17. Performance, scope, caches, registration

### 17.1 Queries

- SQL / Arrow over stored columns only: `hand_players` (General bits, `h2n_vs_*`, `h2n_start`,
  `h2n_pot`, `h2n_first`, `hv_*`, `hvm_*`, `h2n_bets`), `hp_bets`, `hp_bet_answers`,
  `player_classifications`, `players`, `hands`. The decodes are §11.3's check-back card and the
  calls card's open counts (§11.1, the card's line and its six size rows), both
  through the Reports chain code, and the background fill (§6.6).
- Every query is filtered by `workspace_id` (both bet tables too) and scoped by `Target.hp_scope()`
  / `hands_scope()` (`app/session_scope.py`). The target's hands come from
  `general_filters.resolve_filters` (the matrix chain), as v1.
- `spot_facts`' SQL constants are written against the alias `hp.`. A query that reads them on
  another alias (`bp` the bettor, `ar` the answering row) uses
  `field_cohorts.on_alias(sql, alias)` (a word-boundary replace of `hp.`, tested), never a hand
  edit, so a query that also has an `hp` alias can't read the wrong row.
- Heads-up positions: `spot_facts.HEADS_UP_SQL` on the row (via `on_alias`), never `chain.HU_SQL`
  (a GROUP BY over all of `hand_players`).
- No `heavy_slot` around SQL. Use `get_read_cursor()`; never share a connection across threads;
  `duck.fetch_arrow` / `duck.register` for Arrow.
- Aim for less than 1.5 s cold per endpoint at 225k hands (§11.3 excepted) and
  less than 50 ms cached. The calls card resolves the line and six size steps,
  warming the Reports cache for the click-through.
- Frontend: blocks below the header mount when near the viewport (`LazyBlock`, §2.2); the arrival
  sends three requests.

### 17.2 Caches

Each module keeps an `OrderedDict` LRU (32 entries; check-back 16) under a lock, keyed by
(ws, target ids, session, fsql, fparams tuple, extra params, **hero account ids**, and where
classes are read **the class rules' hash and the manual class counter**: `field_cohorts.cache_extras`),
cleared by `@data_generation.on_bump` (classification passes and the fill bump too), stored only when
the generation did not move during the compute. Hero edits don't bump the generation, hence the hero
ids in the key. The rules' hash (`app.player_markers.rules_hash(get_rules(db))`: the Fish and Reg
rules and the reg rule's `min_hands`) covers rule edits; the manual class counter
(`app.player_markers.marker_counter()`, an in-process integer raised on every `color_tag` write)
covers classes set by hand; neither bumps anything. Responses are small
(< 100 KB), so the caches stay under a few MB.

### 17.3 Frontend keys and policy

- `queryKeys.field(part, params)` = `['general','field',part,params]` for every new Field read
  (composition, responses, aggression, showdowns, audits, audit-checkback, shoves, name-sizes);
  `params` includes `cohort` / `by` / `line` / `pot`. The 'general' head makes them heavy,
  refreshed after imports and ticks (visible only), refetched after alias edits. `staleTime:
  Infinity`, `...HEAVY_QUERY`.
- `queryKeys.opponentsField(params)` stays for GET /api/opponents/field; it is added to the
  persisted cache (§17.4).
- `queryKeys.players.card / notes / seatFacts`: default policy (refreshed after imports), and
  invalidated explicitly after note and class writes (§14.4).

### 17.4 Persisted cache

`lib/persist/allowlist.ts`: one new group for `['general','opponents-field', obj]` (the Field part's
arrival read), priority after the Stats grid; `workspaceOf` reads its `workspace_id`. Nothing else
of the Field is persisted.

### 17.5 Scope strip

`lib/modern/scope-strip.ts`: the Field part counts and states like the Stats tab (matrix steps;
"Situation not applied here"); the Names part applies the full chain. `stripScreen` learns the
`view` query parameter for `/field`.

### 17.6 Backend registration

- `main.py`: include `app/api/field_bets.py`, `app/api/field_more.py`, `app/api/names.py` routers
  (prefix `/api`, tags `field`, `field`, `names`); start `bet_facts_backfill` at startup after the
  storage conversion and the stat-version check, and stop it at shutdown.
- `db.py`: call `bet_facts_schema.ensure_schema`, `player_notes.ensure_schema`,
  `player_markers.ensure_schema` in init; after init `player_notes.migrate_legacy_notes(db)` and
  `player_markers.backfill_counts_if_needed(db)`. **No STAT_VERSION change.**
- `api/workspaces.py` `_WORKSPACE_TABLES`: add `hp_bets`, `hp_bet_answers` before `hand_players`.
- `tests/test_session_scope.py`: the new modules' read counts; `tests/test_tournaments.py` `_GETS`:
  every new GET and `/api/opponents/field` (cash unchanged by a tournament import);
  `tests/test_session_type.py`: a bad `session_type` is a 422 on every new endpoint.
- No `READ_ONLY_POSTS` entry (every read is a GET). The note writes are non-GET and move the
  fingerprint, which is right.

### 17.7 Landing demo

The recorder (`backend/tools/record_landing_demo.py`) records the Field part's arrival requests
(GET /api/opponents/field, composition by month) and the lazily loaded blocks with cohort all
(responses, aggression, showdowns, audits, the check-back card), Review's two "Who was at the
tables" field requests per recorded session, the replayer's seat facts for recorded hands, and
the hero's name card (GET /api/names/{id}/card, cash: `workspace_id` only) that the rail's player
item asks for on every screen, instead of v1's `GET /api/players`. TableMates and the seat facts render nothing on an error, so an
unrecorded request costs nothing visible. `make landing-demo` records the
responses against the generated 20,000-hand sample in a temporary database.

## 18. Copy

- English is the key (`t('…')`), Russian in one area file per package (`lib/i18n/ru/field-*.ts`,
  registered in `ru/index.ts`; the Field part's frame keeps the Opponents tab's `ru/opponents.ts`).
  A key shared by two area files has the same Russian in both. Stat names, positions, room names stay English. Never wrap ids,
  bucket ids, cohort keys or compared strings. A word with two meanings uses `tc()` with a context.
- Glossary (follow the existing entries): Field = Поле; Names = Ники; All opponents = Все оппоненты;
  Fish = Фиш; Regs = Реги; No type = Без типа; a player's class = класс; Against everyone = Против всех;
  Against you = Против вас; Against others = Против других; Needs = Нужно; Everyone folded = Все
  сбросили; Called = Колл; Raised = Рейз; Worth a look = Стоит посмотреть; Seat numbers as of now =
  Цифры места на сейчас.
- Row labels (§7.2): Open (EP / MP), Steal from CO, Steal from BTN, Steal from SB, Isolation raise,
  3-bet in position, 3-bet out of position, Squeeze, 4-bet, Flop c-bet · single-raised · in position
  / out of position, Flop c-bet · 3-bet pot · …, Flop c-bet · multiway, Flop bet after the raiser
  checked, Turn barrel, Turn delayed c-bet, Turn probe, River barrel, River bet after a checked turn,
  River lead.
- Card titles (§11): "River bets with nothing, answered by a fish", "River checked behind with top
  pair or better", "River calls by bet size", "Folds to a delayed c-bet". The group word "Nothing" is
  the same in the card and in §9.
- Forbidden words in tracked copy: exploit, leak (about the field), under-bluffs / over-folds as
  statements, good / bad / mistake, should, "old read".

## 19. Regression checks

Backend:
- `tests/test_bet_facts.py`: small hand histories (GG text built per case) → `hp_bets` /
  `hp_bet_answers` rows: an open + 3-bet + fold; a steal folded to (CO, BTN, SB, heads-up SB); an
  iso over a limp (the limper's answer has `acted_before`); a squeeze; a 4-bet (re-raise bucket and
  `prev_to_bb`, `in_position`); a flop c-bet everyone folds to (outcome 0, required =
  risk/(pot+risk)); a check-raise (checked_first, spot 40); a turn barrel (spot 20, RC02's `[last]`
  case with a non-reopening all-in after) and a delayed c-bet (21) and a probe (22); a river all-in
  bet and a short shove (both sized with `betsize_ok`), an all-in check-raise
  and an open shove (255). Stored buckets match `_size_hits` on fixture hands.
  A version mismatch clears both tables in
  chunks and the fill writes the import's rows again, a rebuild records the version; a size at a shared edge; a multiway bet
  called by one and folded by another (outcome 1, n_calls 1); `h2n_bets` per seat and -1 on a
  failed sequence; the rows equal between in-process and pool imports and between an import and the
  background fill of the same hands; rows deleted with their hands (rebuild, clear, workspace
  delete); spot 10 bets equal RC01 case hits and spot 20 equal RC02 on the 20k fixture
  (`bench_db_copy`).
- `tests/test_opponents_field.py` (update): groups `all/reg/fish/untyped`; the cohorts are the
  classes (reg / fish need `min_hands` by the reg rule; a rule of the user's types short names; both
  rules matching = Reg); hero accounts left out for a hero target and the hero kept
  for an opponent target; `hands` and `top5_share` per group; `vs_me` equals General's vs_user of a
  multi target of the same seats for the hero, no double count with two hero accounts in a hand;
  `not_hero` for an opponent; `scope` lists; a class set by hand is seen at once (manual class counter
  in the key); a rule edit moves the cache key.
- `tests/test_field_cohorts.py`: `parse_cohort` (a `marker:<id>` is a 422), the class cohorts (set
  by hand, the user's rules, the reg rule with `min_hands`), `cohort_sql` partitions seats (reg +
  fish + untyped = all) under every rule set, `on_alias` replaces only whole `hp.` references,
  `excluded_ids` both cases, `cache_extras` follows heroes, rules (and `min_hands`) and manual classes.
- `tests/test_field_composition.py`: bucket sums = total; week / month keys and steps select the
  bucket's hands with a day start hour of 0 and of 6 (a GET /api/opponents/field with the bucket
  step has the same hands); steps clipped to a filter date; cap; tournaments rake null; bb100
  interval; bad `by` = 422.
- `tests/test_field_bets.py`: responses on small hands (field vs vs_me sides; an open 3-bet before
  the target acts is on neither side, a bet after the target folded is against everyone (§1.2);
  fold / call / raise add up, cohort rule over every player still to answer (a raised bet with a non-cohort player behind the raiser is out), required band, null on no_room, steal steps with `pos`,
  `open_bets`, `my_bets` the same under every cohort, the showdown lines' labels); aggression (3-bet vs squeeze by `after_call`, limpers left out, vs_steal by size,
  fold to 3-bet / 4-bet by `was_raiser`, SBHU / BBHU rows); showdowns (bettors and callers, only
  called + shown, groups add up, `call_needed`, `line` / `pot` filters, hero rows never counted as
  field); name-sizes (bets and answers); 422 on a bad cohort / line / pot; `unstored` with NULL
  `h2n_bets`.
- `tests/test_field_audits.py`, `tests/test_field_shoves.py`: each card / row on small hands; the
  fish card counts only bets answered by a fish with `min_hands`; the check-back line `[ipl]`;
  `folds_to_delayed` hands = opportunities; the tournament reason; cover / depth / bounty / re-shove
  rows; `equal` without steps; steps open the same hands (spot endpoint hands = row hands where
  exact); every card's and row's `open_hands` = the spot endpoint's hands for its steps (small
  hands and the 20k fixture), the calls card showing both counts; card totals pooled
  per hand (fish, calls, delayed, check-back = its row); every returned `hv` / `line` / `betsize` /
  `faced` step labelled in words.
- `tests/test_player_notes.py`: migration of `players.notes`, CRUD, legacy mirror both ways, 422 /
  404, summaries in split rows and seat facts; the card's Won from you in tournaments = the Players
  split's Won From User in chips for the same name (`won_from_you_unit`). `tests/test_player_markers.py`: resolution order
  (by hand, Reg rule, Fish rule, both = Reg, the reg rule with `min_hands`, none), SQL = Python on a
  table of cases, rule validation (every range kind, both classes), the retired `color_markers`
  section 404, classification columns written by the pass (`hands = 0` for a tournament-only
  player), a rule edit leaves the rebuild fingerprint unchanged and reaches the cached marker
  filter, `marker` filter 1 / 2 only, `color_tag` '1' / '2' only. `tests/test_config_sections.py`:
  the fold moves hand-marked players and carries the markers' rules onto the classes. `tests/test_seat_facts.py`: asked order, unknown ids dropped, 422 on 11
  ids.

Frontend (`tests/*.test.ts`): `field-cohort.test.ts` (the four cohort keys, a stored `marker:<id>`
read as all, the class hints, switch counts and disabled states, stored-cohort fallback, tournament
fallback, `withCellSteps`: matrix steps
kept, others dropped, `pos` intersected, empty intersection → null, `date` clipped),
`opponents-field.test.ts` (update: new groups, intervals incl. expression cells, Against others /
Against you columns, compare and reference columns, top-five note), `field-compare.test.ts`
(`compareFieldParams` per choice, the pair case narrowing A, disabled states, difference marking),
`field-composition.test.ts`, `field-responses.test.ts` (cells, views, flat flag edge cases,
thresholds, cohort too thin, hidden empty rows, your sizes, steps), `field-aggression.test.ts`,
`field-strength.test.ts` (group map = backend table, note variants), `field-audits.test.ts`
(thresholds per card and row, context lines), `field-shoves.test.ts`, `modern-opponents.test.ts`
(update: the Type column's class and source, note column, the four-choice filter, classes set by
hand only Fish / Reg, the panel's class line, not-readable buttons), `player-notes.test.ts`
(dates, old note wording, legacy wording, rail links), `seat-facts.test.ts` (cash vs tournament
hands, null stats), `marker-rules.test.ts` (rule summary text, validation, a class's rule set /
removed, the Reg-first order, the Settings row's line), `table-mates.test.ts`,
`name-vs-field.test.ts` (scope-only chain), `hand-player-note.test.ts`.
