# Mimir Poker's layout ("modern" in the code)

The 0.1.0 source alpha uses a single layout. The earlier classic layout was
removed before 0.1.0. Its screen URLs redirect to the corresponding tabs.
Focus opens separate cash and tournament checklists. Spot Review and Practice
are screens within Focus. See [screen definitions](../../frontend/src/lib/screens.ts)
and the [architecture guide](../ARCHITECTURE.md).

## Why

The classic layout answered every question with a new container: page chain → page → upper tab /
lower tab → row → next page → stat popup → popup tab → hands → hand panel. Six to eight levels, four
top-level screens, and two drill engines (Reports and Statistics) that did the same thing, under a
menu bar (File / Database / View / Help).

## Model: one global filter, flat tabs

- **The filter** (`lib/modern/filter.ts`, React state in `views/modern/filter/FilterContext.tsx`)
  is one Reports chain (`Step[]`) plus the reported player, shared by every tab, kept per workspace
  in localStorage, linkable with `?f=<json>`.
  - **Scope** (top bar controls, one step each): player, date, stakes, format, session. A session
    belongs to Review, below.
  - **Clean view** (`filter.clean`, pills beside the scope): per format, below.
  - **Compare** (`filter.compare`, one control in the bar): what the second number is, below.
  - **Situation** (pills): every other step, in order: positions, quick filters (`row`), Next
    Actions / Faced / Bet Sizing steps, preflop cells, hand values, custom lines, spot steps
    (`raiser`, `pot`), tournament steps (`covering`, `bounty`). A pill click goes back to that
    point (`truncate`); × removes it and the spot steps after it (`remove`).
  - **Spot pill** (`filter.spot`, set by Spots' "Use in other tabs"): one spot's steps as one pill,
    applied after the situation on every tab but Spots (`spotsQuery` leaves it out there; Spots has
    its own path). Clear, opening a saved spot and a session-type switch drop it.
  - Tabs add to it with `push(step)` (a split row, a range cell, a stat) and never open pages.
  - After a stats format change, views using stored strength and size data wait for
    a successful rebuild. The progress banner offers a retry on failure. The same index can
    represent a different category in stat version 40.
- **A session's reach** (`sessionOnArrival` in `lib/modern/filter.ts`, applied in `FilterContext.tsx`;
  Review's arrival in `lib/review/scope.ts` `arrivalSession`): a session scopes Review only. Arriving
  at Review with no session picked opens the newest listed session (the filter's session type,
  player and date; the live one while a session is live), as if it had been picked: the step goes
  into the filter, so the header shows it, the hand count follows it and its links carry it. A
  session already in the filter (a reload on Review, a `?f=` link) stays. The arrival runs once per
  visit, and again when the player or the session type changes; "All sessions", × on the session's
  part of the header and Reset leave Review on the summary of every listed session until the next
  visit. Arriving at any other screen, or loading on one, clears the session step, opened or
  picked, so a stored session can't narrow Focus unseen. Two things hold it. A link that opens the
  session's hands or spots carries `SESSION_LINK` (Review's Spots of this session and All hands of
  this session, a spot's hands link); it lasts until the rail or a reload moves on. "Keep this
  session" in the header on Review stores `kept_session`, the session's start, until the session is
  removed: × on its part of the header, All sessions, Reset, another pick, a session type change. A
  session a Spots or Results row sets follows the same rule. `/` waits for its redirect; a `?f=` link
  keeps what it carries for that visit. Not checked against Hand2Note: chosen (its Sessions screen
  opens on the list).
- **The hand count** (model `lib/modern/scope-strip.ts`, shown in the header, below): one number on
  every screen that reads the filter (not Home, Data, Settings or the legacy Extras): the
  session type's hands, or "1,369 of 102,509 hands" when something narrows them. The count is what
  the screen applies, the total the session type's (`/api/session-types`); the player and the
  session type don't count as narrowing, a clean view does. Its tooltip names what narrows ("1
  session · date · stakes · format · 2 filters"). Reset (the one reset, beside the count, shown
  only when something narrows) clears the steps and the shown format's clean view, not the player
  or the session type; the comparison stays, since it narrows nothing. A short part on the
  situation row names what the screen leaves out: Focus "Situation not applied here" for spot steps
  (`focusBlockers`), Stats the same for `matrixIgnored`, or, when the matrix takes part of the
  situation (a spot's seat), "Only Button applied here" (the applied steps' pill names), Review "Stakes and game type not applied
  here" (`ignoredScope`, its list). Every other screen applies everything.
- **Tabs** are views of the same filter, one level deep (lib/screens.ts `MODERN_TABS`). Rail order:
  Home, Focus, Review, then Explore (Spots, Hands, Results, Money, Stats), Field; then Import,
  Data (route `/databases`), Settings. `MODERN_HOME` is `/home`; `/` opens the last modern tab, and a stored or
  opened path of a removed screen falls back to Home. Spot Review is a screen off the rail
  (`SPOT_REVIEW_PATH`, `/training/spot`). Legacy Extras have no rail link and open by URL.

| Tab | Path | What |
|---|---|---|
| Home | /home | The last session and 30 days, then the career: player card, career curve, record hands, best session or tournament, badges; a profile for anyone but the hero. Reads only the rail's player |
| Focus | /focus | How the player plays vs the field: money against the field, then a fixed checklist of the standard spots (cash); the checklist, stacks, then money (tournaments) |
| Review | /review | The latest session on arrival: its result and the cards' part, graph with the hands to look at, those hands, how it differed from the usual game; sessions by day on the left, ‹ › between them, "All sessions" for the summary. Scopes Review only (its links and "Keep this session" reach further) |
| Spots | /explore/spots | Finder-style columns over the tab's own path (root: Preflop: what you faced, Pots that saw a flop; then pots or situations, Matchup, per street your move and the answers) and the selected row's panel (head, a block by row kind, Range / Stats / Graph, Split by, hands). The path never filters other tabs until "Use in other tabs". `/explore/ranges` opens Spots |
| Hands | /explore/hands | Every hand of the filter; Marked view (tags, read tags) |
| Results | /explore/results | Graph (+ EV, showdown lines, checkpoints, compare band), breakdowns |
| Money | /money | The hero's cash money by month: Won, rake, jackpot fee, the rakeback and bonuses entered, the rooms' deals. Reads no filter |
| Stats | /explore/stats | The General matrix (Hand2Note-compatible) for the scope; stat detail side panel |
| Field | /field | Two parts (`docs/specs/FIELD.md`). Field: how the opponents of the filter's hands play by cohort (all, fish, regs, no type: the players' classes) beside your own number, who sits with you over time, how they answer your bets by size, how they fight back, what they show down, worth-a-look cards, calling all-ins (tournaments). Names (`?view=names`): the names list with each name's class (Fish / Reg / No type) and dated notes, a name's panel. `/opponents` redirects here |

- **No menu bar.** Import is a rail button (and drag & drop) that opens the Import dialog (below), database tools are in Data,
  updates and About in Settings.

Later: ⌘K palette.

## The frame

`views/modern/shell/ModernShell.tsx`. Replaced the classic-era frame (a 192 px labelled rail, a
filter bar of two to three wrapping rows, a scope strip and a status bar: 41 to 136 px of header
that changed height between tabs and with every pill). Not checked against Hand2Note: our own.

- **Inset layout** (shadcn `Sidebar` `variant="inset"`): the rail sits on the window's night, the
  screen in a framed panel beside it (8 px margin, card radius, border) that runs to the bottom of
  the window. No status bar.
- **The rail** (`ModernRail.tsx`): 208 px open with 14 px labels, 48 px folded to icons with the
  label in a tooltip; folded or open by the header's first button, a click on the rail's edge, or
  ⌘B, kept in localStorage (`ohm.rail.open`, absent = open). Top to bottom:
  - the reported player under the mark (`RailPlayer.tsx`): name and room; the mark breathes while
    the app works. A click opens the player's menu: Change player… (the player dialog), Back to
    the hero, notes, alias actions. A player other than the active hero is outlined in blue and
    reads "Not you · <room>", so reading an opponent is never taken for one's own game;
  - Home, Review; Explore (a caption, a rule when folded): Spots, Hands, Results, Money, Stats;
    Field; a rule; Import, Data, Settings (right under the tabs, not pinned to the foot);
  - the foot (`components/shell/RailStatus.tsx`): what the app is doing with its progress (import
    with Cancel, then the database upgrade, then a rebuild; first match wins; hidden while the
    welcome view shows the import), auto import, an available update; then the database picker
    ("My Game · 226k"; see Wording: database) and "Mimir
    Poker v<version>". Folded: one icon per busy row (a spinner while working), a click opens the
    rail.
- **The header** (`FilterBar.tsx`, `ContextHeader`): a fixed height, so a tab change or a new pill
  never moves the screen.
  - Row 1 (44 px), every screen: the fold button, Back / Forward (below), the screen's name (`screenTitle` in
    `lib/screens.ts`: a tab's label, Spot Review, Data, Settings; none on the legacy Extras).
    On a screen the filter applies to, the scope as one phrase whose parts open their controls:
    session type · date · stakes · format (All formats / Fast fold / Regular: the `mode` step; hidden
    while the player's cash hands are of one format and none is picked) · clean view (its pills'
    names, or a quiet "Clean view" when off) · the session if one is picked (× removes it). Right: the New hands chip and the
    hand count with its reset. Home adds "Whole career: filters apply on the other tabs".
  - Row 2 (32 px), on a screen the filter applies to: the situation as a path from "All hands"
    (`pills`, an Actions-tab line one crumb per part). A crumb click goes back to that step
    (`truncate`); × removes it and the spot steps after it (`remove`; shown on the last crumb, on
    hover or focus for the others); "All hands" clears the situation. After the crumbs, a spot
    handed over from Spots ("Spot: SRP · Raiser · IP · BTN vs BB › Flop x·B", `filter.spot`): × removes
    it, a click opens it on Spots, where it is greyed (the columns have their own path). On Spots
    the crumbs hold only what the bar keeps (the path is the tab's own). Then + Filter (the filter
    dialog) and, in tournaments, Stacks and bounty. Right: what the screen leaves out, Keep this
    session (Review, with a session), Saved spots, Compare.
  - Data and Settings read no filter: row 1 is the name alone. Row 2 is a page's own when it asks
    for one (`components/shell/HeaderRow.tsx`: the frame renders an outlet where a filter screen
    has its situation row; a page renders `<HeaderRow>` and its children are portalled there, so
    they keep the page's state). Settings fills it (its groups and the search); Data doesn't, so
    it has row 1 only. A screen the filter applies to never shows a page row.
- **Back / Forward** (`HistoryButtons.tsx`, model `lib/modern/nav-history.ts`, wiring in
  `views/modern/filter/FilterContext.tsx`): two ghost arrow buttons left of the screen's name, off
  when there is nothing to go to; their tooltips name the shortcut. The filter lives in React state,
  not in the URL, so every step the user takes on it (a pill, a crumb, Use in other tabs, Apply,
  the scope phrase's controls, Compare, a clean view, the player) is a history entry of its own on
  the same URL (router state kept), and each entry remembers the filter it showed. A tab or a link
  is an entry too, and so is a row click on Spots (its path is in the URL, `?spot=`; an arrow key
  replaces the entry). Back / Forward restore the screen and its filter together; the session rule
  (`sessionOnArrival`) applies only to a new arrival, never to an entry brought back. Changes nobody
  asked for (a live session's end following auto-import, a `?f=` link leaving the URL, a screen's
  own URL replacement) update the current entry instead of adding one. An entry taken in another
  workspace brings back its screen, not its filter. Kept: the last 100 entries, in sessionStorage
  (a reload keeps them, a new window starts empty). Shortcuts: ⌘[ / ⌘] on a Mac, Ctrl+[ / Ctrl+]
  elsewhere (the physical bracket keys, whatever the layout), Alt+← / Alt+→; never while typing in
  a field. The mouse's side buttons: the browser's own in the web app; in Electron the main process
  on Windows and Linux (`app-command`) and three-finger swipes on a Mac (`swipe`, when the trackpad
  is set to swipe between pages with three fingers; `electron/history-nav.js`), and the page itself
  for a Mac's side buttons. The app's own corrections (a comparison whose checkpoint is gone, a
  player gone from the database: `dropDeadCompare`, `dropGonePlayer`) are changes nobody asked for:
  they update the entry they land on, so Back past it never pushes a new one. A fresh load (the
  router's key `default`) matches a stored entry of its path but keeps no entry after it. A Back the
  window's own history takes past the 100 kept (a side button, a swipe) puts that entry in front of
  the kept ones, which stay for Forward. Back / Forward also bring back the pane's scroll
  (`views/modern/shell/usePaneScroll.ts`: per entry, restored once the screen is tall enough, at most
  4 s, stopped by the user's own scroll). Not checked against Hand2Note: chosen (Hand2Note has no
  Back over its filters).
- **Interface scale** (`lib/ui-scale.ts`, Settings › Interface scale): 80, 90, 100, 110,
  125 or 150 % for the whole window, applied at once and before the first paint (`main.tsx`), kept
  in localStorage (`ohm.uiScale`, absent = 100 %). It is CSS `zoom` on the root, so it works the
  same in a browser and in Electron. Heights read from the viewport use `--app-h` (the window's
  height divided by the scale, `index.css`), and Radix popper wrappers undo the zoom so menus land
  where they were measured. The steps are a product choice. Open: the Electron default menu's own
  zoom (⌘+ / ⌘−) multiplies with it; move the setting onto the native zoom through the preload.

## Home

`views/modern/home/HomeScreen.tsx` (+ `ProfileHome.tsx`), blocks in `components/home/`, models in
`lib/home/`, contract `lib/home/types.ts`, `GET /api/home/career` (`app/career.py`). The screen a
player opens after a session: how the last session went, then how the career stands. A career
has no date or spot, so Home reads only the rail's player and the scope strip stays off. Not
checked against Hand2Note: our own screen.

- **One source per number.** VPIP, money and the graphs come from the endpoints the other screens
  use (`reports/spot`, `reports/graph`, `tournaments/focus`, Review's `GET /api/sessions`), so Home,
  Stats and Review can't disagree. The career endpoint adds only what no report has: career
  counts, record hands, milestones, study work (for the study badges). Cash and tournament figures
  are read apart. Money never adds up across them or across currencies.
- **Cash currencies** follow the symbol in each stored stake. Home, Review and Results
  calculate the currency of the filtered hands before sampling a graph. A single currency
  keeps its symbol ($, € or £). When currencies differ, the UI explains why it shows
  totals and curves in bb. A session or a period can have its own currency. Home ranks
  records in bb across currencies. Individual hands keep their own amounts.
  The cash API returns a null `currency` and null money fields for mixed samples.
  Legacy graph names ending in `_usd` refer to the stated currency. A bonus enters
  a graph only when it matches that currency. No exchange rates are applied.
  Hand counts, opportunities and bb/100 denominators stay the same. The change
  invalidates saved query results and requires no hand rebuild.
- **Whose Home** (`lib/home/view.ts` `isProfile`): the rail stores the active hero as no player, so
  any target (another player, an alias, a multi-select) is someone else and gets the **profile**
  below; the hero gets the **career**.
- **The control row** (over the whole screen, both views): Cash / Tournaments (a two-way toggle
  when the player has hands of both, the type's name alone when one, nothing while loading), the
  money eye ("Money shown" / "Money hidden"), and Share card (career only). Everything below
  follows the picked type: the card's stats, room and stake, the last session, the 30 days, the
  curve, the records, the highlight. The level, the tier, the card's medals and the badge shelf
  don't: time on the game doesn't split by format, so they are the whole career's. The pick is kept in localStorage (`ohm.home.sessionType`, global); a
  pick the player has no hands of falls back to the type with more hands, cash on a tie
  (`shownType`). It is Home's own: the bar's session type is not changed by it (only the links
  below take it along).
- **Hide money** (`ohm.home.hideMoney`): every amount turns to bb and keeps its unit ("+124.4 bb",
  "-84.1 bb vs EV"): the career total becomes the bb won (the graph's last point), a tournament
  total becomes the ROI, the curve draws bb, rake paid leaves. The share dialog starts with money
  off. The same stored choice hides money on Review (`hooks/useHideMoney.ts`, the eye in Review's
  title row too).
- **Formats** (`lib/format` `moneyGrouped`, `signedMoneyGrouped`, `signedGrouped`; `ResultsChart`
  `plainMoney`): the sign before the dollar on the axis and in figures ("-$100", "-$441.66"),
  thousands separators on money and bb ("$1,267.28", "-3,636.8 bb"); the curve's end label in the
  same format, no high/low call-outs (the total is above the curve). Tournament axes count
  tournaments and say so.
- **A thin sample** keeps its number, says so ("Too few", the reason in a tooltip) and wears no
  money colour. Cash: under `WIN_RATE_MIN_HANDS` (10,000) hands a won amount, bb/100 and EV
  bb/100 are not read as good or bad (`lib/home/sample.ts`, not checked against Hand2Note:
  chosen). Tournaments: the ROI reading of Focus (`roi_reading`, `roiReadingWords`). A single
  session's result is a fact, not a reading, and keeps its colour.

### Career (the hero)

- **Layout** (up to 1920px wide): the control row; a 300px profile column (player card, the
  highlight) beside a content column (the last session and the 30 days, side by side from 896px
  of column (`@4xl`), one above the other before; the career; the highs and the lows, side by side
  from 768px (`@3xl`); the shelf). Under 1024px the profile column goes on top, card and highlight
  side by side from 768px. A short window (`max-height: 1100px`, `useShortScreen`) draws a 210px
  curve instead of 300. Home uses the shared `Panel` and `IconChip` components and the same
  backdrop as Review. The lighting rules live in `frontend/src/brand.css`.
- **Last session** (`LastSessionPanel`, `lib/home/recent.ts`): the newest row of Review's sessions
  list for the type (same request as Review without a date step): date, length, "live" while it
  runs; the result large (cash in money with the bb under it, tournaments and hidden money in bb:
  a tournament's amounts are chips), EV in bb, hands, tournaments; its curve (the results graph
  over the session step, money or bb, no axes). "Review this session" sets the bar's session type
  to the session's when it shows the other one, sets the session step and opens Review, which keeps
  a session on arrival (`sessionOnArrival`). A date filter that leaves the session out shows
  Review's "not listed" with its All dates button. No session: "No session yet." Loading: a
  skeleton.
- **Last 30 days** (`RecentPanel`): two rows, the last `RECENT_DAYS` (30, chosen) days and the
  career. Cash: bb/100 (with "Too few" under the threshold), EV bb/100, hands, from `reports/spot`
  with a date step from 30 days before the visit opened, open at the end. Tournaments: ROI with
  its reading, ITM, tournaments, from `tournaments/focus` with the same step, the main currency's
  block (most tournaments). Each cell has its own skeleton.
- **Career** (`CareerPanel`, title "Career", meta "since <date> · <n> days played"): the total
  first and large, then the figures that read it, then the curve, then the rest. Cash: Won (money,
  or bb hidden), bb/100, EV bb/100; the results graph with All-in EV and hand-count milestones
  (`lib/home/milestones.ts`); hands, rake paid. Tournaments: Net won in the main currency (or ROI
  hidden), ROI with its reading, ITM; net won per tournament added up, one currency
  (`lib/home/tournament-curve.ts`; a tournament with no result leaves the curve and the line says
  so, other currencies are counted); tournaments, hands. No result yet: "import the tournament
  summaries" in the curve's place.
- **Player card** (`PlayerCard.tsx`, model `lib/home/card.ts`): level and tier (the whole career's)
  and the play style in large type under them, the name with the picked type's room and stake (cash: the
  big blind with the most hands, "NL25"; tournaments: the average buy-in of the main currency, "ABI
  $5.50", freerolls at 0, chosen), six stats of the picked type as large figures, three medals (`cardBadges`: the
  best earned badges of the career, **never a luck badge**: luck is on the shelf, not on the card or the
  shared image). Hands, badge count and money are left off the card on Home; the shared image
  keeps them (the career's hands, the type's money only). Dealt face down and turned once per launch; the foil follows
  the pointer. Off under reduced motion.
- **Level** (`lib/home/level.ts`): the career's hands (cash and tournaments added up) plus the
  shelf's badge points, so it measures time on the game, never skill; the Cash / Tournaments switch
  doesn't change it. No rating out of 100.
- **Highlight** (`HighlightPanel.tsx`, `lib/home/highlight.ts`): cash shows the best session
  (`best_session`, by money as the records; date, hands, length, EV), tournaments the best
  tournament (most net won in the curve's currency; place), the best finish, final tables and wins.
  Under both: winning sessions with their share, table time, longest session, most hands in a day.
- **Record hands** (`RecordHands.tsx`, `lib/home/records.ts`, definitions at `RecordKind` in
  `lib/home/types.ts`): up to ten per session type in two panels, each row one click from the
  replayer (the drawer steps through highs, then lows). Highs: biggest pot, best hand (straight or
  better held to the river, named by what it was), biggest bluff, best river call, seven-deuce win,
  luckiest hand. Lows: biggest loss, aces cracked, biggest river fold, worst beat. A kind with no
  hand is left out; a side with none says "Nothing here yet." **One hand is one row**: a hand that
  holds two records of a side shows under the first of the side's order and names the other ("also
  Full house"). Cash rows are in money with the bb under them; tournament and hidden-money rows in
  bb. A row without hole cards keeps the cards' width, so the names line up. Each side shows three
  rows; a side with more says "Show all (5)", which opens both sides (the panels stay level), and
  "Show fewer" folds them back. Biggest bluff requires a river bet or raise that
  won without showdown, with a hand in Field's [Nothing group](FIELD.md#93-strength-groups-strength_groups).
  Low pairs and hands where the board plays are excluded.
- **Badges** (`BadgeCabinet.tsx`, catalogue `lib/home/badges.ts`): 34 in seven categories, five
  levels (bronze, silver, gold, platinum, diamond) or one. The shelf is the whole career's, the
  same under Cash and Tournaments: every badge, counts added up over both session types and sizes
  the larger of the two (`badgeFacts`); Climber and In the Black read cash, the Tournaments
  category the tournament rows. Earned badges first, best metal first; the locked ones folded
  into "N locked", which opens them. A category tab keeps the All tab's height. Counts that grow
  with play are pegged to volume: their rate per hand x 10k / 100k / 1M / 3M / 10M hands. Luck
  badges say they are luck. A new level is announced once (`lib/home/seen.ts`:
  `ohm.home.badges.<workspace>`; the per-type tournament memory `...<workspace>.tournament` of an
  earlier build is merged in once and dropped); a first visit announces nothing.
- **No prompts to play more.** No goals list and no daily streak: a badge just gets earned.
- **Share** (`ShareCardDialog.tsx`, `lib/home/card-image.ts`): a PNG drawn on a canvas, saved or
  copied, nothing uploaded. Laid out as Home's card, with hands, the brand and the type's money at
  the foot. The name and the money start on, money off while Home hides it (`shareDefaults`);
  `sharedCard` drops whichever is switched off.

### Profile (anyone else)

`ProfileHome.tsx`. Coaches reading a student's alias, a player reading a regular. No card, level,
badges, share or "your" wording: those are earned on one's own account. Top to bottom:

- the control row (no Share);
- **the sample first**: the name and room; "533 hands · 1 day · NL5" (tournaments: "17
  tournaments · 999 hands · 7 days · ABI $2.74"; `sampleLine`), then what it can say: under
  `WIN_RATE_MIN_HANDS` "Under 10,000 hands: too few to read a win rate as good or bad.", from it
  "10,000 hands or more: enough to read a win rate."; tournaments: the ROI reading's sentence;
  then the style ("Style: TAG", or "Style: too early to tell" under `PLAY_STYLE_MIN_HANDS`);
  the six stats; links Open in Stats, Hands, Results (they set the bar's session type to Home's);
- **Results** (`CareerPanel` titled "Results", no milestones), with the thin-sample rule above;
- the record hands, as on the career.

### States

- **Loading**: the control row waits for the type; skeletons for the card, the last session, the 30
  days, the career curve and the shelf (career), or the profile panel and the curve (profile).
- **Error**: a gone player or alias (404 "Player not found" / "Alias not found", kept in the
  client's message) shows "That player or alias is no longer in this database" with Back to the
  hero; any other error one line, "Couldn't load the career figures.", the server's detail under
  it when there is one, and Try again.
- **No hands**: the hero with neither type shows the import empty state; a profile with none says
  "This player has no hands in this workspace." with Back to the hero.
- **One type only**: no toggle, the type's name in its place; a stored pick of the other type is
  ignored, not overwritten.

## Review

`views/modern/review/` (screen, panels), blocks in `components/review/`, models in `lib/review/`
(`scope.ts` list and arrival, `days.ts` day groups and period totals, `figures.ts` the header,
`brief.ts` the hands as facts, `hand-line.ts` a hand in words, `usual.ts` the usual game, `layout.ts`
the two columns) and `lib/results/graph-marks.ts`. Mimir Poker's own screen: the session list follows
Hand2Note's session rule (lib/sessions/types.ts), the rest is not checked against Hand2Note. The
screen answers, in order: how the session went, what happened in it, and what was unlike the usual
game. It states facts and never grades the play: no "decision", "mistake" or "well played".

- **Arrival**: the newest listed session opens (the session's reach, above). Until the list is in,
  the right side shows a skeleton, not the summary, so the summary's heavy requests never start for
  nothing. A failed list leaves the summary; an empty list too (no sessions of this type, or none in
  the date range: "No sessions in <period>." with Show all dates).
- **The list** (`SessionRibbon`, 288 px): newest first, grouped by the day the session started
  ("Today", "Yesterday", else "Fri, Nov 6", the year when it is not this one); a session that runs past midnight stays on its start day. One row
  each: start time, length ("Live" and a pulsing time while live), hands in full ("1,022"), result
  in money ("-$3.88", "+$0.53": always the sign and two decimals; "+26.5 bb" with money hidden), with
  a stripe in the result's colour. "All sessions" sits on top. The foot: this week (from Monday) and
  this month on the computer's clock, and every listed session; with a date filter only the listed
  total, since the week and month would be partial. ↑ / ↓ step through the rows; the open row stays
  in view. Above the list, one line names the filters it can't apply (stakes, game type, table size,
  clean view). The old grid's column settings (`modern.review.sessions*` in localStorage) are no
  longer read.
- **Layout** (`layout.ts`): from `REVIEW_TWO_COLUMNS_MIN_PX` (960 px) of content width, the screen
  right of the list (1600 x 1000 has about 1,050), the session is two columns under its title row:
  the story on the left (graph, then hands), the figures on the right (28rem: the header numbers and
  facts, then the usual game), each column scrolling on its own. A hand opened from the list or the
  graph takes the right column (the hand panel at the column's width, with Replay, Mark, Copy and ×);
  the graph and the hand list stay in view, × brings the figures back, another session closes the
  hand. Narrower (1280 x 800 has about 740), one column in the order header, graph, hands, usual
  game; an opened hand docks beside it (500 px) and the session list steps aside below 1536 px wide.
  The width is measured, not the window's, so a collapsed rail counts.
- **Title row**: the session's date and time, its span ("16:35 – 18:16", "14:05 - ..." live),
  tournaments (tournaments only); Money shown / Money hidden (Home's eye, one stored choice for Home
  and Review), ‹ older, › newer; Spots of this session and All hands of this session
  (`SESSION_LINK`). A session outside the date filter, or one the reported player doesn't have,
  gets a notice with Show all dates and All sessions.
- **Header, cash** (`SessionHeadline`, `figures.ts`): four numbers. Result ("+$0.53", "+26.5 bb"
  under it) and All-in EV result ("+$1.63", "+81.6 bb"), both in the money colours: they are facts.
  Win rate ("+2.59 bb/100", won_bb / hands x 100 of the session row) with "95%: -42.8 to +48.0"
  under it (the session graph's variance, only when no filter narrows the session); it wears a
  money colour only when that whole range is on one side of zero, else the plain text colour, and
  the muted one under `SPOT_EARLY_HANDS` hands (lib/results/answer.ts `rateTone`, as Results). EV
  win rate ("+7.98 bb/100") has no range of its own: plain, muted under `SPOT_EARLY_HANDS`, never a
  money colour. Each number explains itself on hover or focus. Under them the facts line: hands
  ("1,022 hands"), hands per hour ("610 hands/h"), length ("1h 39m"), average tables when the room
  tells them ("1.6 tables on average"; fast-fold hands have none, then the fact is left out), rake
  ("rake $1.73 (8.5 bb/100)"). Hands per hour, tables and rake are the Sessions recipe's
  (`hands_h`, `avg_tables`, `rake`, `rake_bb100`) and show only when no filter narrows the session
  and once it loaded. Money hidden: "+26.5 bb" / "+81.6 bb" with no money line, "rake 8.5 bb/100".
  Under `SESSION_FEW_HANDS` hands: "55 hands: too few for a result to say much about the play."
  There is no "Cards" figure: the EV result next to the result says the same without a caption.
- **Header, tournaments** (`SessionTournaments`, from `POST /api/tournaments/focus` over the
  session: no new endpoint): net won per currency (tournaments with a stated result; "N without a
  result, not counted"), then one row per tournament: name, buy-in (with rake, as the room states
  it), place / players, prize (prize and bounties), net won, hands; then the facts line (hands,
  hands per hour, length; no rake). Money hidden: "7 tournaments · money hidden" and the table
  without buy-in, prize and net won. A tournament the session touches counts whole. Chips of
  different tournaments are never added into a figure on this screen: no chip result, no session
  graph. A situation step (position, action ...) makes the request answer by hands, and the block
  says tournament results read whole tournaments.
- **A filter that narrows the session** (stakes, game type, table size, clean view, situation:
  `sessionNarrowing`): the header carries "Whole session" with "Below: 120 of its 421 hands (stakes
  · clean view)."; the graph, hands and usual game say "filtered: …". When none of the session's
  hands are left, one panel says "None of this session's 55 hands match the filter (stakes)." and
  that the graph, hands and stats follow the filter: no "0 hands", no "$0" in red.
- **Graph** (cash): the session's results graph (`GraphTab` with `marks`), 240 px, no footer line
  (the result is in the header); in bb when money is hidden. Every hand of the hands block, and only
  those, sits on the Won line as a dot ("Hands listed below"); a click opens the hand, the hand
  being read is drawn larger.
- **Hands** (`SessionHands`, `useSessionHands`, `brief.ts`): the session's hands as facts, in
  groups, each left out when it has no hand: Your marks (up to `FACT_MARKS_MAX`, played order),
  Biggest wins, Biggest losses, Biggest calls ("Your largest single call of the hand"), Biggest folds
  ("The most put in before folding"), up to `FACT_GROUP_SIZE` hands each. Wins, losses, calls and
  folds under `FACT_MIN_BB` are not listed. A hand is listed once, in its first group in that order
  ("Each hand is listed once, in its first group."), so a group shows the next ones. Definitions
  (Home's record hands over one session, our own): wins / losses the most won / lost, cash by money
  (`won_usd`), tournaments by bb; calls the player's largest single call of the hand, from
  `GET /api/hands/biggest-calls` (backend `app/api/hands.py`: the hand list's filters, parses only
  the hands with money put in, the biggest pots first, at most `BIGGEST_CALLS_SCAN_CAP`); folds the
  most lost in a hand lost without a showdown. Requests: four small hand lists (marks, wins, losses,
  folds; `FACT_FETCH` rows each, so a group still fills after the hands listed above leave it), the
  biggest calls, then the rows of those calls (the hand list by `hand_ids`). Each row: cards,
  position, result in bb (its money small under it, cash with money shown), and the line in words
  (`hand-line.ts factLine`): the pot ("3-bet pot"), the call it was listed for ("river call 29.5 bb")
  or the player's last action ("turn fold"), and, when an all-in's EV differs from the result by at
  least `ALL_IN_EV_MIN_BB`, the all-in and its EV as a plain fact ("all-in on the turn · all-in EV
  -68.7 bb"). A click opens the hand (Layout); the replayer's previous / next follow the shown
  order. The read tags (Knowledge, Attention, Tilt) show on the hand being read only. Nothing
  listed: "No marks, and no hand of 5 bb or more." with a link to All hands of this session.
- **Against your usual game** (`UsualStats`, `usual.ts`): fifteen stats in fixed groups, a stat in
  the same place every session. Preflop: VPIP, PFR, 3-Bet, Fold to 3-Bet, Steal, BB fold to steal;
  postflop: C-bet flop, C-bet turn, Fold to c-bet flop, Donk bet flop, AFq flop, Aggression flop;
  showdown: WTSD, W$SD, WWSF (General cells; a cell the response lacks leaves its row out). The
  session's numbers are `GET /api/general` over the filter with the session (the matrix chain: the
  session as its date range); the usual ones are the Stats tab's own request, the filter without the
  session (`lib/modern/matrix-params.ts`, shared with Stats, so a cached grid costs nothing). Each
  row: the session's number, a chart of the difference from usual (the centre line is the usual
  game; the dot the difference, the bar its 95% interval: `rateChange`, Newcombe from two Wilson
  intervals; one scale of ±`FOREST_AXIS_POINTS` for every row, an end past it cut at the edge with
  ‹ or ›), the usual number, and an arrow only for a clear difference: the interval leaves out zero,
  both samples are at least `COMPARE_THIN_SAMPLE` and the gap is at least `USUAL_MIN_GAP_POINTS`. A
  session sample under `COMPARE_THIN_SAMPLE` is dashed and quiet (a hollow dot, muted text), with
  no arrow. An expression's sample is its own denominator (AFq: hands with an action; WTSD, WWSF:
  hands with a flop action; W$SD: showdowns), not the cell's largest input. Aggression is a ratio:
  "ratio, no interval", the two numbers only. Neutral colours throughout: a higher frequency is not
  better. On top, one line: "Clearly different: VPIP ↑ PFR ↑" or "No clear difference from your
  usual game: a session moves these numbers by chance as much as by play.", then how to read the
  chart. Hover or focus on a row: "This session: 31 on 999 chances. Usually 24 on 20,000 chances.
  Difference +7.1 points, 95%: +3.0 to +11.2." (a thin row adds "Under 100 chances: too few to
  tell."). Steps the General grid can't apply (situations) are named: "Not applied here: … These
  stats count the session without them." While the usual numbers load, the session's show with a
  skeleton for the chart; a failed usual request says so; a failed session request is an error
  line. Open in Stats opens the Stats tab with the session (`SESSION_LINK`).
- **All sessions** (`ScopePanel`): every listed session together: Result and All-in EV result
  (cash, and only when the filter narrows nothing the list ignores: else the money would count other
  hands than the stats, and a line says the stats follow the filter; in bb with money hidden),
  sessions, time played, average and longest session; the filter's stats (Won left out when the
  result is above; money stats left out with money hidden) and graph (bb with money hidden).
- **States**: loading (skeletons in the list, the arrival, each block), errors per block (list,
  stats, hands, biggest calls, tournaments, usual numbers), no hero and no hands (`EmptyState`), a
  player gone from the database (one message, Back to the hero), live session (badge, the newest
  row, the arrival opens it and follows its growing end), alias (the list is the alias's merged
  sessions; every request carries the alias, the usual game and the biggest calls too).

## Focus

Focus uses the player's results, past play and the field's frequencies.
The optional [cash reference ranges](REFERENCE-VALUES.md) apply only to Stats.
Every number in Focus comes from a spot tree over the filter's
plain steps (`POST /api/reports/spot-tree`, contract `lib/focus/types.ts`). The trees read whole hands,
so with a spot step in the filter (a spot opened from here, for one) their hands are not the filter's:
the cash screen says Focus does not apply and offers all hands, instead of a verdict on other hands.

**Cash** (`views/modern/focus/cash/CashFocus.tsx`, blocks `components/focus/FieldMoneyTable.tsx` and
`FocusChecklist.tsx`, models `lib/focus/field-money.ts` and `lib/focus/checklist.ts`; the win rate in
`lib/focus/rank.ts`):

- Title "How do I play vs the field?", one answer line ("You -3.36 · Field -7.62 · +4.26 · 102,509
  hands"; each figure's range, verdict, luck and notes in its tooltip). Without a norm the line is the
  EV, its range and the hands, and there is no money table.
- The tree is read with `norm: {}`. Gap = EV - norm, cost = share × gap, so the costs add up to the
  whole gap. `gain_bb100` is not used: it is gated to regulars. A norm is named by its source: `pool`
  is Field (every other player at the same games, weighted to the player's mix, after rake), `regs` and
  `regs_parent` are Regs, and the block's words follow ("Money vs regs"); a tree that mixes them reads
  "Field / Regs" and the row's tooltip says which. Not checked against Hand2Note: chosen.
- "Money vs the field": spots with position and raiser (`open_raise/BB/CO`) and the `unopened/<pos>`
  seats, with `SPOT_EARLY_HANDS` hands, a norm and exact steps. Columns Spot, Hands, You EV, Field EV,
  Gap, Cost / gain. The `FIELD_MONEY_BEHIND_SPOTS` worst under Behind the field, the
  `FIELD_MONEY_AHEAD_SPOTS` best under Ahead of the field. A row is muted when the gap's interval,
  `rules.ci_z` × sqrt(ev_se² + norm.se²), holds zero; the range is in its tooltip. A row click or Open
  goes to Spot Review.
- "Frequencies vs the field": one table in a constant order, like a dashboard. Preflop: VPIP, PFR, Raise 1st In,
  3-Bet, Fold to 3-Bet, BB Fold to Steal. Postflop: Continuation Bet Flop, 2nd Barrel Turn, 3rd Barrel
  River, Fold to Continuation Bet Flop, Raise Continuation Bet Flop. Rows are the tree's `overlaps` by
  key (V01, V02, P01, P07, P03, P26F, C01, C02, C03, C04, C08); a stat with no chances is left out.
- Columns: Spot, Chances, You, Field, Gap (You minus Field, in points). A field covering too little of
  the sample (`rules.min_coverage`) reads `--`, as under a filter on cards.
- A row is highlighted, in a neutral colour since a gap is neither good nor bad, when the gap is at
  least `FOCUS_MIN_GAP_POINTS`, the two intervals don't touch and it has `FOCUS_MIN_DECISIONS` chances
  (not checked against Hand2Note: chosen). Under that many chances a row is muted and shows no gap.
- A row's tooltip says what the stat counts. A row click or Open sets the filter to the row's steps
  and goes to Spot Review. "All spots" opens the Spots tab.
- A comparison over other hands (own past, another player) adds one column with the same frequency.
  Regulars and a reference file have no frequency per row: the tooltip sends them to Spots.
- States kept, one line each: no data, no hero, spot in filter, loading, error, first run.

The money ranking stays for the pick list and the saved spots' keep list (`lib/focus/rank.ts`): rows
by share × (EV - baseline), so a blind doesn't lead for having posted a blind; without a baseline
share × EV. A spot under 500 hands is ranked by frequency. `no_flop` and any row with no exact chain
(`other`) are never listed.

**vs fold** (`lib/focus/fold-cost.ts`, a preflop level's tooltip and panel head on Spots, and Spot Review): EV minus a baseline per hero
seat, BB -100, SB -50, any other seat 0 bb/100 (not checked against Hand2Note: chosen). The seat is
`pos` in the `start` view and the first half of `pair` in the `pot` view; a node above the seat level
takes its seats' baselines by hands. No baseline, shown as `--`, where no seat is known: a `multiway`
pot, a node with one under it, `other`, a blind posted out of turn. Cash only: antes change the price.

**Tournaments** (`views/modern/focus/tournament/TournamentFocus.tsx`, blocks in
`components/focus/tournament/`, model `lib/tournaments/focus.ts`, `POST /api/tournaments/focus`):

- Title as cash; notes and proxy remarks sit in info tooltips. First the cash checklist
  (`TournamentChecklist.tsx`) with a stack switch, All, Under 20, 20-40, 40+ (bb, half-open): a `stack`
  step in the tree's request, carried into Spot Review and back. A stack step in the filter replaces
  the switch; a spot step in the filter leaves one line in the checklist's place. A row with no field
  shows `--` for Field and Gap.
- bb/100 and EV bb/100 by stack bucket × position next, then a stage row read from stack depth,
  which says it is a proxy.
- Money below that, one block per currency; nothing adds two currencies.
- Each block opens with known and unknown results. Known is the default reading; All counts a
  missing result as a loss and says so, on a group with no result at all too ("Counted as a loss").
  A tournament row with no result reads "No result", never a -100 % loss, and an unknown price stays
  unknown.
- ROI by format, buy-in, bounty, speed and table size, in the order sent. A small group shows its
  number with the reading in words and no money colour (`roi_reading`).
- A bridge from bb/100 to chips to money per tournament, which names its hands: it reads whole
  tournaments of the reading, so its bb/100 can differ from the stack table's.
- A comparison isn't read here: the bar's source is named with that reason. It shows on Spots, Results
  and Stats.
- Bounty groups and the `bounty` step are one rule (`Tournament.has_bounty`): a head or a summary says
  so, or a hand line or a result states bounty money. 888 and partypoker heads don't say, so a
  tournament there reads No bounty until one of those does, and the Bounty group says that.

## Spots

A row of Finder-style **columns** over the tab's own path, one column per level or decision, and
under them (beside them from 1600 px) the **panel** of the selected row: a drill-down made compact,
one layout for every spot. Screen `views/modern/spots/SpotsScreen.tsx` (panel
`SpotPanel.tsx`, path hook `use-spot-path.ts`, `RangeTab.tsx`); models `lib/spots/columns.ts` (the
columns), `column-row.ts` (a row's cells), `column-strip.ts` (widths, folding, keys),
`spot-path-state.ts` (the path), `panel.ts` (the panel), `split-column.ts` (columns past the map),
`path.ts` (path parts), `lines.ts` (the notation); blocks in `components/spots/columns/`
(`SpotColumnStrip`, `SpotColumn`, `ColumnRow`, `SplitColumnBody`, `PathLine`, `LevelsGear`; demo
`/design/spot-columns` on made-up trees) and `components/spots/panel/` (`PanelHead`, `BetSizes`,
`AnswerRate`, `PanelHands`). Every number is an endpoint's (`/api/reports/spot-tree`, `/split`,
`/spot`, `/spot-lines`, and what the panel's tabs read). Not checked against Hand2Note: our own
layout, rules and thresholds.

### States

- **Entry** (the root, 180 px): "All hands" with its hands and EV bb in the header, two entry
  points that are not a partition (so no %): **Preflop: what you faced** (the `start` tree) and
  **Pots that saw a flop** (every pot but No flop, `FLOP_POTS_STEP`), then **No flop** (and Other)
  as a muted footer that opens nothing. Every column after it is a partition: its rows add up in
  hands, % and money.
- **Pots that saw a flop**: SRP, 3-bet pot, 4-bet+ pot, Limped pot → the **Matchup** column (the
  levels under the pot in one column: the last level's nodes are the rows, the upper levels the
  section heads, "As raiser · In position", each section with its hands and EV and adding up; no
  Matchup when the top row is itself a leaf) → per street **your move** (the first-decision groups,
  in sections First to act / After their check / Facing a bet / Facing a raise / All in) → **their
  answer** after your action, **your answer** after theirs → the next street under a line that goes
  on, down to the river.
- **Preflop: what you faced**: the situations in action order, in the hand-start groups as sections
  (Nobody in front, Limped, One raiser, Several in front) → Matchup (default levels: your seat as the
  section, who raised as the row: "Big Blind" › "vs Button") → **Preflop: your move** (Fold / Call /
  Raise, the node's first decision; the header names both seats, "BB vs BTN · preflop: your move")
  → their answer. It stops after preflop: a line that goes on carries ↗ to its pot
  (`potOfPreflopLine`: raises in front and in the line give the pot type, the last raise the role).
  Where only one opponent can be left (you in the big blind against one raiser, everyone else
  folded; the small blind first in, only the big blind behind) the link names the matchup too
  (heads-up, the place by postflop order, your seat), so it lands on "BB vs BTN" under "As caller ·
  Out of position"; elsewhere it names the role, whose section comes into view, marked. Not
  checked against Hand2Note: our own.
- **A chain from a link** (a Stats "Explore this spot", a saved spot, a `?spot=` link with `next` /
  `faced` / `betsize` steps): the map's columns as deep as `treeAnchor` reaches, then one column per
  step past it, a `/split` report each (`SplitColumnBody`, rows from `split-column.ts`: the report's
  rows in its order with their hands and no %, since a row holds several decisions): Next Actions
  after their action or the map's level, Faced Next after yours, Bet Sizing for a size, and one open
  column of the same kind for the next click. Steps no column says are path-line parts
  (`unmapped`). The same link always opens the same columns.
- **No hands at all** (nothing imported, no hero): the import empty state, or "no player picked".
- **The scope empties the tree**: "No hands in this scope", with the bar's date, stakes and game
  type to loosen, Back to all hands and Clear filters.
- **A path the scope or the levels no longer hold**: cut to its deepest surviving prefix (`cut`),
  with "BTN vs BB has no hands in this scope; showing SRP." under the strip.
- **Loading**: a column's header and 5 skeleton rows. **Refetch**: the old numbers greyed, the
  selection kept (by node id). **Error**: the column's header, the reason in words (`errorWords`) and
  Try again, which retries that column's own request; the other columns stay. A column past the map
  says its error the same way.
- **Thin**: money "—" under 50 hands (a section head's too), muted while its interval holds 0; a
  rate muted under 200 decisions (Thresholds below). Rows under 20 hands (`THIN_ROW_HANDS`) merge
  per section in the Matchup, your-move and answer columns into "4 rows under 20 hands", which
  sums their hands, shares and money (muted), so the section adds up on screen; never the selected
  row, never every row of a section, two at least. A click (Space, Enter, →) shows them in place,
  followed by "Hide rows under 20 hands"; the arrows only move the cursor onto it. Not checked
  against Hand2Note: chosen.
- **A running rebuild** greys out the strip. During a version upgrade the server
  also withholds the spot data until the new statistics are ready.
- **Other lines (n)**: selectable, opens nothing; its panel has hands and Stats, no Range. An
  Other no chain says (hands that fit no row of the level): the panel says nothing more can be read.
- **Leaf** (a line that ends the hand, the river): no `›`; `●` marks a row that ended the hand
  (its tooltip: folded, won, all in, showdown). A multiway answer whose strongest action is a fold
  ends the hand too (everyone else folded; a player already all in has no decision left), so it
  opens no street column.
- **Tournaments**: the session select stays on the bar; default levels Stack › Positions › Raiser
  (preflop) and Stack › Role › Place › Positions (pots), stacks as Matchup sections; money in bb,
  all-in adjusted, said in a line ("Tournament money is in big blinds, all-in adjusted"); no chip
  total, no $. Not checked against Hand2Note: chosen bb, because chips across blind levels don't
  add up (Hand2Note's tournament stats use chips).
- **Another player or an alias**: the same requests with the target; nothing else differs.
- **Comparison**: own past (a period, a checkpoint, another player) joins every row on its nodes'
  ids (`itemCompare`); money cells become "bb/100 now · then" (header "bb/100 now · then": totals
  over two periods don't compare), rates "68% · then 61%", ▲ / ▼ only when the two intervals part,
  "no hands then" where a row had none, the field in the tooltip. The regulars stay in the
  tooltips (`norm`); a reference file shows the comparison's note.
- **An older backend** (no `under` echoed): the street's column greyed as old.

### Columns and rows

- **Header**: "*Place* · *what the column is*" ("SRP · matchup", "BTN vs BB · flop: your move",
  "Flop x·B · their answer"), the hands and EV it adds up to under it (the rows' money as drawn,
  summed, so it matches them to the bb: `shownSum`; section heads the same); its tooltip holds the words
  (`plainSpotLabel`, `lineWords`) and the notation legend ("Capitals are you, lower case your
  opponents; in a multiway pot, their strongest answer"). Controls (the Levels gear) show on hover
  or focus only. Captions: Hands, %, EV bb (or "bb/100 now · then").
- **Level rows** (pots, situations, Matchup): name, Hands, % of the column's parent ("<1%" for a
  share that isn't 0), **EV bb** (won, all-in adjusted: hands × EV bb/100 / 100), full numbers,
  never compact, so the visible ones add up. Words wrap to two lines. Tooltip: EV bb/100 with its
  interval (`bandText`), the field's bb/100 where read (the columns' trees don't read the field's
  money, so the tooltip says so: `NO_FIELD_MONEY`), actual won, contribution. Matchup section heads
  stick under the captions while their rows scroll, so a row ("BB vs SB") is always read under its
  section; they wrap rather than cut. The situations' Other is a muted footer of its own.
- **Your-move rows**: words first, letters muted after them ("Bet x·B"); Hands, EV bb muted (no %:
  the share of the column would read as your rate)
  (`MOVE_MONEY_NOTE` in the tooltip: "Money follows the hands you chose for each action, not the
  action's value."); the number to read is the rate line under the words, "56% · field 64%", over
  the row's section. A preflop level adds "vs fold" to its tooltip and the panel head. With a
  comparison on, a decision's money stays muted too (the arrow kept).
- **Answer rows**: Hands and % with the field ("field 38%"), **no money**: a line's money is chosen
  by how it ended (`LINE_MONEY_NOTE`); the panel says money is on your decision row. A row that holds
  several lines (their raise = raise·fold + raise·call) is summed here, its rate over the column's
  hands, without a field. The line that is the prefix itself is "No more action"; "Other lines (n)"
  last.
- **"field"**, wherever written, has one fixed tooltip (`FIELD_HINT`): "Every other player in this
  database in the same spot and games (room, stake, table size), weighted to how your hands spread
  across those games."
- **One-line collapse**: a group whose one line is the group (b·F, b·C, x·X, A) is drawn as that
  line, with both rates; it ends the hand or opens the next street directly. A lone `A` row is not
  drawn.
- **Order is fixed and semantic**, never by hands, so a refetch never moves a row: situations in
  action order; pots SRP, 3-bet, 4-bet+, Limped; seats in seat order (`levelRank`); Bet, Check,
  then Fold, Call, Raise, All in; answers Call, Fold, Raise; Other last. Multiway rows carry the
  "3+" chip.

### Interaction rules

- **Click a row in column k**: the path becomes the path up to k plus that row, the columns past
  k + 1 close, column k + 1 opens with nothing selected; a history entry is pushed (Back restores
  the previous columns). A click on the selected row closes the columns past it. Double click does
  the same as a click.
- **Keyboard** (each column a `listbox` labelled by its header, sections `group`s, the row under the
  cursor by `aria-activedescendant`): ↑ / ↓ / Home / End move and select (the history entry is
  replaced, not pushed); typing jumps to the next row starting with the letters (a new word after
  0.6 s); Space selects; → or Enter open the row's column and focus it (Enter on another row selects
  it as a click; on a preflop line that stops, Enter / → open its pot); ← focuses the parent column
  (selecting its row again when this column has a selection, which closes this column's child); ⌫
  closes the last column (back to the parent of the deepest selection, as a click); Tab moves
  between the columns and the panel; Esc only closes overlays. Back / Forward: ⌘[ / ⌘] (Ctrl+[ /
  Ctrl+] elsewhere), Alt+← / Alt+→ (lib/modern/nav-history.ts). On load, and after Back / Forward
  or a path-line click while the keyboard was in the strip, the focus goes to the selected row of
  the deepest column once no column is loading (the last column on a chain path); the selected row
  (or the section a link names) scrolls into view, again whenever the rows or the column's size
  change.
- **Scope changes** keep the path, or cut it to its deepest surviving prefix (States).
- **Levels** (the gear on the Matchup column, `LevelsGear`): the levels per branch and session type
  (`dimChoices`, kept in `ohm.modern.spots.tree-dims`); they set the Matchup's sections and rows.
  Selections are matched by keys, so a change of levels lands on the same node when it exists (a
  leaf whose keys the path holds); an upper level a link names (a pot and a role) opens the Matchup
  with that section in view (`focus`).
- **Layout** (`column-strip.ts`): a column 240–300 px, the root 180 px (words and Hands; its rows'
  money in the tooltip, the total in its header). Columns that don't fit fold from the left into the
  **path line** ("All hands › Pots that saw a flop › SRP", each part a click back to that row,
  hands and EV in its tooltip; then the steps no column says, not clickable; nothing drawn while
  nothing folds); the selection's column and its right neighbour never fold (what still doesn't fit
  scrolls). Under 1600 px the strip is 40% of the window's height and scrolls inside it, the panel
  scrolls below; from 1600 px the panel sits to the right (grid columns `minmax(0,1fr)` and
  `minmax(26rem, 32%)`, the strip sticky at the pane's height). Under 900 px one column: the focused
  one, else the last (a click on a row that opens, → or Enter show its column; a path changed from
  outside shows the last).

### Panel

`lib/spots/panel.ts`; the selected row's detail, one layout for every row (`SpotPanel.tsx`, fed the
columns' `SpotColumns`).

- **Head**: the path above the row, muted ("SRP · Raiser · IP · BTN vs BB"); the title ("Flop: they
  check, you bet" with its letters; a level's name, its words in the tooltip); "1,368 hands · you:
  68% after their check · field 64%" (a thin rate muted, the field's fixed tooltip); "EV +383 bb
  (+28.0 bb/100) · field +19.4 bb/100 · actual +351 bb" (EV "—" under 50 hands, muted while its
  interval holds 0 and always on your moves, with the note why; no money on an answer, with its
  note); a preflop level adds "vs fold" (Open Raise: EV −20.64, vs fold +19.81 bb/100). Read from the
  row's own numbers: no request, except a path past the map, which reads POST `/api/reports/spot`.
  Actions: **Save this spot** (the bar's kept steps + the path + the chips; the saved list stays on
  the bar) and **Use in other tabs** (the same steps as the bar's spot pill).
- **Default block by row kind** (`panelKind`):
  - *Your bet or raise on a postflop street* (a move, or your answer to their raise) → **Your bet**
    (`BetSizes`, POST `/spot-lines` at the row's node): per bet line "everyone folded 42.3% · field
    47.6%", then Size · Share · Got folds · Field · Bluff break-even, small to large; buckets under 5%
    of the bets merge into "Other sizes" (`mergeSmallSizes`, one alone too); the break-even ("close" /
    "short") shows only where the folds got sit at or under it (the interval under the band, or
    touching it with the point inside or under the band). Share counts each sized
    action once. Bets use the six [postflop price bands](BET-SIZING.md), including
    short all-in bets. The breakdown for a line's raises includes all-ins and
    groups multiples of the previous wager at 2.5×, 3.5× and 5×, with each
    boundary in the smaller group.
  - *A preflop decision* → the Action Profit of Fold / Call / Raise ("bb per decision, from this
    point on": Next Actions over the decision, the path without its preflop line, the row's choice
    highlighted, `DecisionTable`; EV bb/100 signed with one decimal, "—" for none). One request: the
    decision grid with the target is the Range tab's (it costs a request per decision), opened by
    a click and kept for the next preflop rows. There the grid splits the whole decision (the row's
    choice as the lens) and the hand groups read the hands where you made the row's choice (`next`
    after the decision, `decisionChoiceStep`), so their count is the row's and each group has its
    Action Profit.
  - *An answer* → their rate against the field, its sample and interval (`AnswerRate`; under the
    number the row's words, since the head already says "they called 45% of your bets").
  - *A level, another move* (check, call, fold, all in) → the head only.
  - *Other lines* → hands and Stats, no Range.
  This panel omits postflop Action Profit because the spot tree does not supply it.
- **Tabs** Range (the preflop grid with the target, Flop / Turn / River hand strength as a street
  switch, the hand groups beside: "Preflop Range and Hand Strength" below, fed the row's path and the
  panel's chips as its `source`), Stats, Graph (results over the row's chain): closed until picked;
  a picked tab follows the rows; a click on the open tab closes them (kept for that kind of row).
- At the root (no steps) the head has no Save this spot / Use in other tabs. The **Hands** list
  wraps each hand's line instead of cutting it.
- **Split by** (closed; `BREAKDOWN_GROUPS` in a select, a line of the map leaves out the Decisions
  group; the first `SHORT_COLUMN_COUNT` columns until All columns) and the **Hands** list (closed; the
  reader list; "Open in Hands" puts the row on the bar as its spot pill, then opens the Hands tab).
- **Chips**: a Split by row, a stat, a hand group or a grid cell narrows the panel only, as removable
  chips (a plain step replaces one of its kind, a spot step appends); the head and the columns keep
  the row's numbers. Chips reset with a new row.
- **Cheap browsing**: the head follows the selection at once; everything else waits for it to hold
  still 250 ms (`hooks/useSettled.ts`), the last row's answer greyed meanwhile; superseded requests
  cancel through react-query's `signal`. The street columns follow the same rule for an arrow move
  (the previous street greyed meanwhile; a click asks at once). An arrow press costs at most its
  street and the default block's request (Your bet: 1; a preflop decision: 1, none under the same
  decision).

### The path belongs to Spots

`lib/spots/spot-path-state.ts`, hook `views/modern/spots/use-spot-path.ts`.

- The path is steps, never node ids (a node's `steps`, a group's `sline … *`, whatever a link
  brought), plus the branch opened at the root. It lives in the URL (`?spot=`), so Back / Forward
  bring it back with the filter and a link opens it; a row click pushes a history entry, an arrow
  key replaces it. The root is written too (`{"s":[]}`), so "All hands" chosen (⌫ on the first
  column, Back to all hands, the path line) stays chosen. Kept per workspace
  (`ohm.modern.spots.path.<id>`, read fresh on each arrival) for the next arrival (the rail, a
  restart) and written into the URL on arrival. The parameter names its workspace (`w`): after a
  workspace switch (which keeps the URL) the other workspace's path is ignored and replaced by this
  workspace's own; a link without `w` opens anywhere.
- It never writes the global filter, and never takes from it on its own. Hand-offs say so: the
  Stats tab's "Explore this spot", a saved spot opened from the bar while on Spots and the bar's
  spot pill open Spots with `?spot=` (the steps from the first `pot`, `sline` or spot step on,
  `takeSpotPath`; the steps before them stay on the bar), one history entry. Steps the user put on
  the bar stay global: plain ones are the columns' base; a spot step (a "+ Filter" row or line, a
  saved spot opened on another tab), which the trees can't start from, stops the columns with a
  note ("The bar's filter ends on a decision") offering **Open it in the columns** (moves those
  steps into the path, one step of the user's) or **Take it off the bar**; nothing is asked
  meanwhile. Old `/explore/ranges` and `/range` links open `/explore/spots`.
- **Use in other tabs** hands a spot's steps to the global filter as one pill (`ModernFilter.spot`,
  `setSpotPill`, "Spot: SRP · Raiser · IP · BTN vs BB › Flop x·B"), applied after the user's steps
  on every tab but Spots, never moved back in. On the bar its × removes it and a click opens it on
  Spots, where it is greyed, with a tooltip saying it isn't applied there; Spots reads the filter
  without it (`spotsQuery`), and so does the bar's hand count on Spots. Clear, opening a saved spot
  and a session-type switch drop it.
- **Compare** and the **Saved spots** list stay on the bar (global on every tab); only Save this
  spot is in the panel.

### Data

| Part | Source | Requests |
|---|---|---|
| Pots branch | `useSpotTree('pot')` over `spotsQuery` + the path's steps the map can't say (`base`) | 1 on entry (+1 with a comparison) |
| Preflop branch | `useSpotTree('start')` | 1 once the branch is open |
| Street columns | `useSpotStreets` (`SpotTreeQuery.under`; `pathStreets` sends them with the tree, plus a street the columns reached that the steps don't name, after a change of levels) | 1 per street (+1 with a comparison) |
| Chain past the map | `splitQuery('faced_next' / 'next_actions' / 'bet_sizing')` | 1 per column |
| Panel head past the map | `spotQuery` | 1 per selection |
| Your bet | `spotLinesQuery` | bet and raise rows |
| Preflop decision | `splitQuery('next_actions')`; on the Range tab `/spot`, `/preflop-range` (one per decision), `/split preflop_category` over the row's choice | preflop moves (the tab on open) |
| Tabs, Split by, Hands | `/hand-strength`, `/split`, `/reports/graph`, the reader list | on open |

Entry costs 1 request; a restored three-deep postflop path 5 (9 with a comparison). The street
requests are one GROUP BY over the stored lines (Lines, *Reading*); no hand is decoded.

### Thresholds

All chosen, not checked against Hand2Note (the table under Thresholds lists them):
`MONEY_MIN_HANDS` 50 (money "—"), `RATE_MIN_DECISIONS` = `FOCUS_MIN_DECISIONS` 200 (rate muted),
`LINE_MIN_HANDS` 20 / `LINE_MAX_ROWS` 12 (lines merged into Other lines), `THIN_ROW_HANDS` 20
(rows merged per section on screen), `SMALL_SIZE_SHARE` 5%
(Other sizes), `COLUMN_MIN_PX` / `COLUMN_MAX_PX` 240 / 300 px, `ROOT_COLUMN_PX` 180 px,
`SINGLE_COLUMN_BELOW_PX` 900 px, `PANEL_BESIDE_FROM_PX` 1600 px, `TYPEAHEAD_RESET_MS` 600 ms, the
panel's and the street columns' settle 250 ms.

### Path parts

`lib/spots/path.ts` `pathParts`: a situation read as parts, each with a short name and its words.
They name the panel's head path, the path line, the bar's pills on the other tabs (a Stats link's
situation before it moves to Spots, a Reports chain) and the spot pill.

- *A map node* is one part, whatever steps say it (a `pot` step with its levels and the `pos` step of
  its position pair, or a hand-start `faced` with its levels): the levels' short names joined by `·`
  ("SRP · Raiser · IP · BTN vs BB"; a hand-start node names the own seat first, then what it faces,
  "BB · vs Open Raise · from BTN", never "Open Raise · BB", which reads as the big blind opening; the
  place between the others is "Between", never "Middle", a position's name); a node of one level
  keeps the map row's name ("Single-raised pot"). Its levels (`PathPart.levels`, the map's order)
  each carry the filter cut down to that level: the `pot` step keeps the fields of the levels above
  (its label goes), the levels' other steps and everything after the node go, the scope stays. Its
  words are the node in plain words (`plainSpotLabel`: "Single-raised pot, you made the last raise,
  acting last on the flop, the button against the big blind").
- *A street's line* (`sline`) is one part: the street and the letters ("Flop x·B·c", "Turn 3+ X·b·C";
  merged lines "Flop: other lines (3)"); its words are the pill's words and the line's ("Flop: bet
  after a check, they call. They check, you bet, they call"). A line taken with whatever came after
  it on the street (a group's key, `xB*`) reads as its letters alone ("Flop x·B", never "x·B…"); its
  words end ", and whatever came after on the street".
- *Any other step* is its own part, named as before (`pathLabel`), and a spot step past a node (a
  Next Actions row) is a part after the node's.

On the bar (`barPills`; an Actions-tab line keeps its pill per part) a node's pill is its levels'
short names, each a button to that level ("Raiser" opens SRP › As raiser), its words on each. A
click on a line or step pill goes back to it (`truncate` to its last step); the × of a node or line
pill cuts the filter back to just before it (`partCut`), so no level is left without its node;
another step's × removes it (`removeStep`). Pills are cut with "…" only when the row runs out of
room. Not checked against Hand2Note: our own.

*The `sline` invariant* (`lib/modern/filter.ts` `settleLines`, kept by every edit there and by the
Spots path, a link and an opened spot included): `sline` steps hold one street each, in street order
without a gap, starting at the anchor's first line street (preflop after a hand-start `faced`, flop
after `pot`). Pushing a street replaces that street's step and drops the later ones; removing the
anchor drops every `sline`.

**Single limper.** At hand start, Split by → Next Actions separates
[paid decisions and the two free big blind options](ACTION-CONTINUATIONS.md#one-limper-before-the-first-decision).
Each row opens only that action in its own group.

**Decisions in our words** (`lib/spots/decisions.ts`): the backend names a Next Actions / Faced Next
row as Hand2Note's report shows it, a named spot when it has one ("3-Bet", "Continuation Bet"), else
"<action>, <Street>" ("Fold vs. Raise, Preflop", "All Villains Fold, Flop"). Named spots are stat names
and stay (beside the decision in a table row); the generic ones become "<street>, <what he faced>:
<decision>" ("Preflop, facing a raise: fold", "Flop, after being called: bet", "Preflop, after your limp:
raise") and "<street>: <what the opponents did>" ("Flop: everyone folds"). Hand-start situations keep the
tree's names. Only the label changes: the pushed step is the backend's (`namedStep`), so saved spots and
`?f=` links read as before, and a stored step with the backend's label shows ours in a path
(`pathLabel`).

**Lines** (`lib/spots/lines.ts`; backend `app/h2n/lines.py`, `app/reports/spot_tree.py`; contracts
`lib/focus/types.ts` `SpotLineDim` / `LineRate` / `SpotTreeQuery.under`, the `sline` step in
`lib/reports/types.ts`). Not checked against Hand2Note: our own; none of it has a Hand2Note number
to match.

- *Stored and shown.* `hand_players.line_preflop`, `line_flop`, `line_turn`, `line_river` hold every
  seat's street in a canonical form: the number of players at the street's start (preflop: dealt
  in), then every action of the street in order, one letter each, the seat's own uppercase and every
  opponent's lowercase, up to the street's end or the seat's fold. Nothing is collapsed or dropped
  (`3XbcC` reads `mXbC`). NULL = not computed (a row from before the rebuild, a hand the matcher
  refused), counted in `unstored_hands`; '' = not in the hand at the street's start, or the street
  wasn't dealt. The screen shows display keys, made from the canonical form in Python
  (`display_line(street, raw)`) and matched in SQL (`display_regex`), so every rule below can change
  without a rebuild; only what the canonical form records needs one (STAT_VERSION 33).
- *Letters.* Uppercase is you: X check, B bet (the street's first bet), C call, R raise, F fold.
  Lowercase is the opponents' group between two of your actions, or before your first one, collapsed
  to its strongest action (f < x < c < b < r). The case is needed: without it 13 of the 36 flop
  lines collide (`xX` in position, `Xx` out of position). The screen joins the tokens with `·` (no
  spaces; never `/`, the id separator), your letters in the foreground colour and medium weight,
  theirs muted. The letters stay Latin in Russian.
- *The leading group* (their actions before your first): preflop drops it, the line starts at your
  first decision; postflop keeps it.
- *The trailing group* (their actions after your last): kept only when it is the street's answer to
  your last action. After your B or R: kept, `f` when everyone folded (you won), else the strongest
  answer. After your X: kept only when everyone checked behind (`Xx`). After your C: never (a call, a
  fold, or a raise between others while you are all in changes nothing for you), so `XbC` stays
  `XbC` when a third player calls behind. After your F: your view ends.
- *Multiway.* A flop, turn or river that started with 3 or more players gets the prefix `m`
  (`mXbC`), drawn as a "3+" chip, so heads-up and multiway lines never share a row, under any
  levels. Preflop keys never carry it (every ring hand is dealt to three or more): an `m` preflop
  key is a 422. Its words: "against
  2+ players; the strongest answer".
- *Special keys.* `A`: in the hand on that street with no decision, you or everyone else being all
  in. `none`: a preflop walk ("No decision (walk)"). `more`: the merged thin lines (below). Nothing
  opens under a line whose last letter is F, a heads-up line whose last letter is f, under `A` or
  `none`, or on the river. The backend still opens the next street under a multiway `m…f` (a player
  already all in may still be in the hand, and its next street then reads `A`, or no hands when
  everyone really folded); the screen ends the line there (`lineContinues`), since nobody has a
  decision left. Not checked against Hand2Note: our own.
- *First-decision groups* (`<street>_first`) sit between a node and its lines and are additive: the
  opponents' leading group and your first action (`X` / `B` acting first, `xX` / `xB` after their
  check, `bF` / `bC` / `bR` facing a bet, `m` in front on a multiway street); preflop drops the
  leading group (`F`, `C`, `R`, `X`, `none`). A group with one line is drawn as that line, with both
  rates; the group keeps its id. A lone `A` row is not drawn (its parent says "all in"; the id
  stays); an `A` row beside others is, "All in: no decisions left", so the rows add up.
- *Words.* Each line has words beside its letters, written by `lib/spots/lines.ts` and never taken
  from a backend label, as whole phrases per pair of their answer and your action ("Check, they bet,
  you call"; "they check, you bet"; "you bet, they fold"), so Russian can decline them. A column row
  shows the words first and the letters muted after them ("Bet x·B"); the path line, the bar's
  pills, the spot pill and the panel's head path name a line by its street and letters ("Flop x·B",
  Path parts above); the tooltip holds the `sline` step's words, your actions per street joined by `-`, with a
  qualifier where the letters differ (`xX` "check behind", `Xx` "check", `XbC` "check-call", `xB`
  "bet after a check"), then the line in words. Example: "All hands › SRP · Raiser · IP · BTN vs BB ›
  Flop x·B·c › Turn X·b·F".
- *Outcome* (`lineEnd`), from the key, drawn as `●` on the row with the word in its tooltip: a
  line ending in F "folded"; a line ending in f "won" (multiway too: everyone else folded, or the
  rest is already all in); `A`, or a node whose only child is `A`, "all in"; any other river line
  "showdown".
- *Rates* (`SpotNode.rate`, `LineRate`): the rate line under a column row's words ("56% · field
  64%", an answer's "field 38%" beside its %) and the panel's head in full words, each naming whose
  action it rates:
  - A group: "you: 48% after their check · field 55%", over the groups with the same leading group;
    with none (you act first, and every preflop group) "of all hands here".
  - A line ending with your action (`XbF`, `bC`, `xX`): "you: 52% after X·b · field 41%", over the
    lines sharing everything before that action.
  - A line ending with their answer (`xBf`, `Xx`, `XbRc`): "they folded 40% to B · field 33%", over
    the lines sharing everything through your last action.

  A line node also carries its group's rate (`first`), for a group drawn as its one line. The field
  is the same rate of the other players at the node, standardised over the cohorts like every field
  number; its sums count lines you never took. A rate under `FOCUS_MIN_DECISIONS` chances gets the
  thin marker. Rates are computed before thin lines merge.
- *Money.* A group's money is the decision's: EV bb/100 with its range, Contribution, and on a
  preflop group vs fold (cash). A group holds every outcome of the decision, so it is drawn muted on
  its your-move row ("Money follows the hands you chose for each action"). A line's EV and
  Contribution are selected by how the hand ended (`XbF` always loses, `xBf` always wins), so Spots
  shows no money on a line or answer row (`LINE_MONEY_NOTE`), only on your decision row. No norm and
  no gain at the line levels; share is of the row above, as everywhere in the map.
- *Thin lines.* Within each group, lines with fewer than `LINE_MIN_HANDS` hands, and any beyond the
  top `LINE_MAX_ROWS` by hands, merge into one row, "Other lines (n)", key `more`: a leaf whose steps
  are an `sline` listing the merged keys, so it opens like any line. Groups, `A` and `none` never
  merge. Two exceptions: a single line that would merge stays its own row (an "Other lines (1)"
  says nothing more), and when every line of a group's top `LINE_MAX_ROWS` is thin, none of them
  merges (the group is already their sum; only lines past the top merge). Not checked against
  Hand2Note: chosen. Hands without a stored line, or an anomaly, stay in a separate Other row without steps, as
  everywhere in the map.
- *Reading.* POST `/api/reports/spot-tree` with `under` (the leaf's keys and the open streets' line
  keys) answers that street's groups and lines only, in one GROUP BY over the stored lines, the
  field's prefix sums in a second, count-only GROUP BY; the base tree's request and numbers are unchanged. No hand is decoded
  and no heavy slot is taken. Each node's `steps` are its leaf's plus one exact `sline` per open
  street (a group's own: `prefix*`), so the node's hands are the same on every tab, in Reports and in
  a saved spot.

### Removed with the columns

The view radio, the spot map and its "Stats that cut across the rows", the six tabs and `?tab=` (a
link carrying it, `/explore/ranges` and `/range` included, opens the columns), the card's head and
crumbs, Overview, "What happened next", the Breakdowns tab (now the panel's Split by), the bands
under numbers, the Contribution and vs-fold columns (in the tooltips now), the Levels popover (the
gear), the tall rows, sorting by hands, and the bar's path pills on Spots (the path is the tab's own).

## Results

`views/modern/results/ResultsScreen.tsx`, blocks in `components/results/` (`ResultsAnswer`,
`ResultsChart`, `GraphGear`, `WhereILose`, `IntervalBar`; the tournament curve is Home's
`TournamentCurveChart`), models in `lib/results/` (`answer.ts`, `tournament.ts`, `breakdown.ts`).
The screen answers, top to bottom: am I up or down, how much of it is the cards, and where I lose.
Every number is an endpoint's (`reports/graph`, `reports/split`, `tournaments/focus`); the graph's
gear options and their defaults are the ones Hand2Note's graph offers, the rest of the screen is our own and not checked against
Hand2Note.

- **The answer (cash)**, from the results graph (its last point, its variance), so the figures and
  the curve can't disagree. In the graph's unit: money in money mode, bb in bb mode.
  - *Result*: "-$441.66" with "-3,636.8 bb" under it (bb mode: "-3,636.8 bb" alone). A fact: it
    keeps its money colour on any sample.
  - *Win rate*: "-1.62 bb/100", "95%: -4.6 to +1.4" under it. A reading: a money colour only when
    the whole range is on one side of zero; "plain" when it holds zero (the hint says it can't be
    told from break-even yet); grey under `SPOT_EARLY_HANDS`.
  - *Cards*: result minus all-in EV, "+$75.96", "All-ins ran $75.96 above their equity" (below /
    at their equity), never in a money colour; the all-in EV in its hint. Left out when no all-in
    has an EV of its own.
  - *The sample*: "20,000 hands" and its word (`SPOT_SAMPLE_WORDS`: Thin sample under 500, Early
    sign under 40,000, Enough hands), the reason on hover.
  - The gear on the right (Units, the lines, points of interest; one global setting with Home and
    Review).
- **The curve** (`ResultsChart` with `plainMoney`), 260 px, so "Where it comes from" starts on the first
  screen at 1280 x 800. One number form with Home: "-$441.66" at the end, "-$1,000" on the axis,
  "-3,636.8" in bb. Won is the main line, All-in EV dashed; Won at / without Showdown in quiet teal
  and lilac (`--chart-sd`, `--chart-nsd`): a split of the result, so never the money green and red.
  The legend's All-in EV and showdown entries are switches (the gear's setting). The points of
  interest: the highest and lowest point, none at the origin, none on the last point (the end label
  says it). Checkpoints as lines.
- **Comparison**: on the bb graph its 95% band (`COMPARE_BAND_MIN_HANDS`, else "under 500 hands, no
  band"). In money the band has no amount (the stakes mix in): the screen says so in one line with
  **Show in bb**, which switches the gear's unit. A failed baseline says so in the same place.
- **Tournaments** (the bar's session type): money first, from `tournaments/focus` with its money
  rules (lib/tournaments/types.ts section 2).
  - The answer: Net won of the main currency (most tournaments), ROI with its reading word
    (`roi_reading`; a money colour only when `enough`), ITM "0 of 10, 6 not stated"; the sample
    "16 tournaments" with the reading. Missing results and unknown prices are said before the money
    (`resultsLine`). A comparison says it applies to the hand graph, not to the money.
  - The curve: net won per tournament added up, in its currency, one step per tournament
    (`tournamentCurves`); a tournament without a result leaves the curve and the line under it says
    how many, and how many other currencies are not shown. No result at all: "import the tournament
    summaries".
  - A chain that cuts tournaments by hand (position, action, hand value: `scope: hand_winnings`)
    has no money: the screen says why and shows the hand graph only.
  - **By hands, in bb**, last on the screen: the hand graph in bb (a chip is worth a different
    amount in every tournament, and the screen says so), its own answer (win rate with range, bb
    won, cards in bb, the sample), the gear without Units, the comparison's band.
    When every participant in a hand committed their stack through mandatory antes alone,
    the comparison table shows rates for all hands and for hands excluding those automatic
    runouts. The second row has no rate when no hands remain. The hand graph, tournament
    prizes and ROI keep their original scope. Each tournament row identifies entries made
    up entirely of forced ante hands. Ordinary preflop shoves and walks remain in both rows.
- **Where it comes from** (`WhereILose`, `lib/results/breakdown.ts`): one breakdown at a time, picked in a
  row of toggles and kept per session type (`ohm.results.breakdown`, `.tournament`; a pick the type
  doesn't offer falls back to Stakes / Format).
  - Cash: Stakes (the `results` split), Format (`format`: Fast fold / Regular, Mimir Poker's own
    split over `hands.game_mode`; a row adds the bar's `mode` step), Table size, Room, Stack, Hand (hand group), Hour, Day of
    week, Month of year, Month, Year. The time ones moved here from Spots.
  - Tournaments: Format, Buy-in, Bounty, Speed (the tournament numbers' groups: tournaments, ROI
    with its reading word, net won, ITM; rows in the order sent, never sorted by ROI), Tournament
    (one row per tournament of the main currency: date, buy-in, place, net won, hands; a fact,
    coloured), then Stack, Hand, Hour, Day of week, Month, Year in bb.
  - A split row: its name in plain words (hours "13:00-14:00", stacks "40-80 bb", months by name),
    hands, **bb/100 as a 95% interval bar around zero**, bb/100, the result (money in money mode,
    "bb won" in bb mode and in tournaments), EV bb/100. The range is the row's `variance`
    (`backend split.row_variance`, the graph's rule); a response without it (the landing's recorded
    answers) takes the same interval from the row's Dispersion; neither: the dot alone and a line
    saying so. All bars share one scale with zero marked in the header: every read row's dot, and
    the ranges of rows with enough hands (`SPOT_ENOUGH_HANDS`; none: the read rows' ranges); a row
    reaching over `OUTLIER_RATIO` times as far as the next is cut too. A range or dot past the scale
    ends at the edge with a chevron.
  - Bar and number colour as the answer's win rate: money colours only when the range leaves out
    zero. A row under `SPOT_EARLY_HANDS` is **muted** (grey numbers, grey bar), named "Thin sample"
    with its reason, and a line under the table says what muted means. It is not hidden.
  - A row click narrows the filter to it (the Spots row steps, `rowStep`). A facet breakdown
    (stakes, stack, hour, table size, room, day of week, year) runs without its own step, so after a
    click every row stays and the picked one is highlighted; the answer and the curve above follow.
  - A comparison draws the baseline's range as a hollow band above each bar and its rate as a tick
    (`useBaselineFor`, the same split over the baseline's hands, joined by row key); a line names
    the source, or says why there is none (a file, a gated baseline, no hands, a failed request).
  - One view, no toggles: the columns are Hands, bb/100 with its 95% range (the bar), bb/100,
    Won, EV bb/100 and, in cash, **Rake** (the rake alone, the jackpot fee apart; unsigned, no money
    colour: a cost) and **Rake bb/100** (Σ rake in bb × 100 / hands), from the split rows' `money`
    (backend `split._money_by_key`, SQL only; `lib/results/money-columns.ts`). The former All
    columns / Full report choices are gone (their stored keys are no longer read).
  - **Total line** at the foot, stronger, not clickable, the same columns, from the graph of the
    breakdown's own query (`totalRow`): with no row of a facet breakdown picked it is the answer's
    graph, so Won = the Result over the same hands; with a row picked it is the whole breakdown's.
  - Rakeback, bonuses and payouts are the Money tab's. A link to the former Months view
    (`?view=months`) opens `/money`.
- **States**: loading (skeletons for the figures, the curve and the rows; a previous breakdown stays
  dimmed while the next loads); error per block (graph, tournament numbers, breakdown, baseline);
  no hands ("No hands match this filter.", no "$0" in red); thin sample (above); one hand (no
  range); a tournament filter without tournaments; alias or another player (the same requests with
  the target, nothing differs; not checked on a workspace with aliases).

## Money

`/money` (`views/modern/money/MoneyScreen.tsx`, blocks in `components/money/` (`MoneyBlock`,
`PayoutForm`), models in `lib/money/` (`view.ts`, `ledger.ts`, `payouts.ts`, `deals.ts`, `csv.ts`);
data `GET /api/money/hero`, contract `lib/money/types.ts`). In the rail right after Results (icon
Wallet). Mimir Poker's own screen; plain words only: Won, Rake, Jackpot fee, Rakeback, Bonuses.

- **Whose money**: every hero account of the active database (`hero_account_ids`), cash, whatever
  the rail's player. It reads **no global filter**: the frame shows no scope bar; the header's
  second row says "Hero · My Game · Cash (tournaments not yet) · 2026 ▾", then the money eye, "+ Add
  payout" and CSV. The year select lists the years with hands or payouts, newest first.
- **Summary** for the year (one line): Won (money colour), Rake, Jackpot fee (only when not 0),
  Rakeback "+$412.00 · 33 %", Bonuses ("—" without), Total = Won + the amounts entered.
- **Months**, newest first, everything unfolded (`moneyYear`): Month (its hover: the calendar month
  of the hand start, the UTC time plus the room's clock shift, as Results' Month breakdown), Hands,
  Won, Rake, Jackpot fee (only when the year has one), Rakeback ("+$412.00 · 33 %"; over 100 %:
  "for earlier months?" muted; a fixed deal's month without an amount "≈ +$2.92 est." grey),
  Bonuses (only when any), Total; a month's "+" sits in its Rakeback cell after the amount. The table
  is as wide as its columns (no row-action column; Edit and Delete are on the payout lines). Months with payouts but no hands are listed
  ("—" for hands and Won); months with neither are not. Each payout is a line of its own under its
  month ("Rakeback · GG Network · +$412.00", a description written in the old Settings form) with
  Edit and Delete. A month with more than one room lists its rooms under it.
- **+** on a month opens the form there (amount, Rakeback | Bonus, room = the month's room with the
  most rake, month, For Cash | MTT | Both); "+ Add payout" does the same for last month (above the
  table when that month has no row). A room on a fixed deal takes Bonus only, and the form says why.
  Storage: Configuration › Bonuses entries with `kind`, `for_month`, `game` (`lib/money/payouts.ts`).
- **Rooms**: per room of the hero with hands in the year, "How they pay" (I enter amounts | Fixed %
  with its percent; stored as Configuration › Rakeback percents of the room's hero accounts; switching
  a room that has rakeback amounts entered to Fixed asks first: "Keep as bonuses" turns them into
  bonuses, "Delete them" removes them, Cancel leaves the room as it was, so the Stats tab's Rakeback
  and Bonus never count the same money) and
  "Rakeback in the year": "$412.00 of $1,267.28 = 33 %" (rake + jackpot fee, said on hover), "≈
  +$17.00 est., not entered" (grey) or "No rakeback entered"; GGPoker's "Cash Drops 115 of 715 won,
  +$103.30 (even ≈ $103.77)" under the room when the year had drops; one line on what a fixed deal
  does (grey estimate, the Stats tab's Rakeback stat, bonuses only).
- **Currencies** are shown in separate blocks. The symbol on the cash stakes label distinguishes
  dollars, euros and pounds. Existing PokerStars cash hands get corrected labels once at startup
  from the original header. No currency conversion or stat rebuild is needed. A saved dollar
  stake filter now selects only the dollar tables. Select the euro or pound label to see those
  tables. No saved filters are rewritten.
- **Tournament payouts** (MTT, Both): one line under the blocks, never in a cash number.
- **CSV**: the year by month, room and currency (Year, Month, Room, Currency, Hands, Won, Rake,
  Jackpot fee, Rakeback, Bonuses, Total; amounts entered, no estimates; English header, plain
  numbers): `Mimir Poker money <year>.csv`.
- **The money eye** (`ohm.home.hideMoney`, one choice with Home and Review) shows every amount as
  "Hidden"; hands and percents stay.
- **States**: loading (row skeletons); error line; no hero account in the database ("This database
  has no hero account…" with a link to Settings › Hero accounts); no hands or payouts in the year;
  no payout ("No rakeback entered: Total is Won.").
- Links: Home's "Rake + jackpot fee $1,267.28 · Rakeback +$412.00" (once rakeback is entered), the
  old Settings Money links and searches, Results' `?view=months`.

## Hands

`/explore/hands` (`views/modern/hands/`: `HandsScreen`, `useHandsScope`), blocks in
`components/hands/reader/` (`HandReaderList`, `HandRow`, `HandReader`, `HandPicker`),
`components/hands/HandListChips.tsx` and `components/marked/`, models in `lib/hands/`
(`reader.ts`, `list-chips.ts`, `action-words.ts`, `hand-read.ts`, `list-format.ts`) and
`lib/marked/mark-state.ts`. A reader, like a mail client: every hand of the filter in a narrow list,
the selected hand always open beside it. Our own screen; only the list options and the row menu
match the ones Hand2Note offers, and nothing here is checked against Hand2Note beyond the numbers the list
already showed (street pots, results, EV), which do not change.

- **Chips** above the list, always visible (`list-chips.ts`): VPIP (Hand2Note's "Hide hands without
  hero's VPIP"), Saw flop ("... hero went to postflop"), Known cards ("... known pockets"; only with a
  picked player, the hero's own cards are always known), then Marked with how many marked hands the
  filter holds. Off by default, stored as `ohm.hands.listChips` (the old gear options,
  `ohm.handListOptions.reports`, are read once when nothing is stored). When a chip narrows the
  list, the row ends with "12,345 hands listed"; otherwise the header's count is the list's. Right:
  the order (Newest first, Oldest first, Biggest losses, Biggest wins, Unluckiest all-ins, Best
  starting hands; `ohm.hands.sort`) and Export (the whole list as `.txt`, chips ignored).
- **Marked** (`?view=marked`; `/marked` and the old Marked view's links redirect here): the marked
  hands of the filter, then one chip per catalogue tag (Knowledge, Attention, Tilt first once they
  exist) with its count; picked tags filter on any of them (`?tag=` preselects, kept per workspace in
  memory). A ⋯ menu holds Import / Export Marked Hands…, Export as Plain Text…, Unmark All Hands (it
  asks, and says the filter doesn't limit it).
- **The list** (`HandReaderList`, 360 px, 400 px from 1536): one virtual list over every hand, 100
  rows per request, the next ones loaded before the end is reached; no pages; "Back to top" once
  scrolled. A row (`HandRow`, `reader.ts`): the row player's cards (higher first), position, the
  board as far as he saw it, a star when marked, the result in bb ("-7.5 bb", "+21 bb", "0" plain);
  under it his line street by street in words ("call · raise 4.5 · call │ check · bet 3"), his own
  actions stronger, the hand's money chips and the result in money (small). Money chips
  (`HandMoneyChips`, not a filter): **Cash Drop** when GGPoker added a drop to the pot (hover: the
  amount), **Cashout** when a player cashed out his all-in (EV Cashout); on a folded one-line row they
  sit on that line. The open hand's header shows the same chips. A hand he only folded before the flop is one
  muted line ("fold", the blind lost in bb). Right-click: the row menu (Open In Replayer = Table,
  Show Hand Details = Text, Add To Player Note, Mark… (M), Copy / Show Hand History, Export Hands
  To File… / By Date…).
- **The hand** (`HandReader`): the selected row; the first one on arrival, and after a change of
  the filter, chips or order when the hand on show is no longer among the loaded rows. Head: cards, position, stakes ("NL2", tournament blinds "6k/12k"),
  date and time ("Nov 7, 2026 23:52"), Run It Twice / EV cashout badges; Text | Table, the Mark
  button ("Mark", "Marked · Tilt") and ⋯ (Copy / Show Hand History, Add To Player Note). Then the
  result first ("Lost 7.5 bb  -$0.15"; with an all-in, "All-in EV +1.7 bb · the all-in ran 11.4 bb
  below its equity", in the plain text colour). Text: each street with its new cards and the pot the
  list shows for it, the actions as "position action" items in words (blinds and antes left out, a
  straddle and a returned bet in), the players (position, name, stack, cards) and the hand's note.
  Table: the replayer in the same place (no sheet), ← / → step it.
- **Numbers**: one form with the app (`list-format.ts`): money "-$0.15" / "+$0.07", a zero result
  "0" in the neutral colour, EV diff. only where an all-in moved the result, chips grouped
  ("-117,000"), bet sizes and pots in bb with one decimal, trailing zero dropped. Actions in words
  (`action-words.ts`): fold, check, call, bet 3, raise 4.5, then 3-bet / 4-bet / 5-bet by the place
  of the raise preflop, all-in 19, call all-in; never Hand2Note's letters, so no legend.
- **Keys** (`readerCommand`): ↑ / ↓ and j / k move in the list (past the loaded rows the next ones
  load first), M opens the mark panel, T switches text and table, Escape goes back to text; ← / →
  belong to the replayer. None while typing or in a menu, dialog or popover.
- **One place to mark** (`components/marked/MarkPanel.tsx`, `MarkButton`, `mark-state.ts`): a
  switch Marked / Not marked (off removes the tags too), "What this hand shows" (Knowledge,
  Attention, Tilt; a missing one joins the catalogue on its first use), "Your tags", Manage tags….
  Each switch saves at once. The same panel opens from the row menu's Mark… everywhere, M here and in
  the replayer drawer, and the Mark button of the reader, the docked hand panel (Review, the Stats
  detail's hand table) and the drawer.
- **Narrow windows**: under 860 px of screen (a window under ~1100 px with the menu open) the list
  folds into a picker above the hand: ‹ (previous), "3 of 20,000" (opens the list in a popover), ›.
- **States**: loading (row skeletons, then the hand's own skeleton while its detail loads; a new
  scope keeps the old rows dimmed until the new ones arrive); error (the message and Retry; a failed
  next page says "Could not load more hands." and keeps the rows); no hands at all (the import empty
  state); the filter leaves none ("No hands match the filter", Clear filters); the chips leave none
  ("No hands match the chips.", Turn the chips off); Marked with no marks ("No marked hands yet",
  how to mark, Import Marked Hands…) or with marks the filter or tags leave out ("No marked hands
  match.", the total, Show all tags, Clear the filter). A small filter (BTN, AA: 165 hands) is the
  same screen with a short list. Tournaments: the same screen over tournament hands, money in chips.
  An opponent or an alias: the rows are that player's (an alias lists each account's row), Known
  cards shows, the hand's text marks his actions instead of the hero's.
- **Shared blocks**: the hand tables of the Stats detail (`StatHands`) and the legacy player page
  keep `components/hands/HandExplorer` (column gear only, `ohm.grid.hands` unchanged) with the same
  number and action forms and the same mark panel; Review's read panel and Home's records keep
  `HandPanel` / `HandDrawer`.

## Preflop Range and Hand Strength

The Range tab of the Spots panel (Spots, *Panel*), fed the selected row's path and the panel's
chips as its `source`; a tab of the rail of its own ("Ranges", `/explore/ranges`) before Spots, now a
redirect to `/explore/spots` (the columns open on the stored path).
Preflop Range is the preflop grid below, Hand Strength the postflop table with a Flop / Turn / River
switch (`ohm.modern.ranges.street`, as before). Both are off at All hands, where the grid only
counted the hands dealt; a row of Other lines has no Range.

`views/modern/spots/RangeTab.tsx` (`streets`: preflop, or the three postflop streets); models
`lib/ranges/decisions.ts` (the decision grid), `lib/ranges/hand-values.ts` (the postflop table),
`lib/ranges/target.ts`; blocks in `components/ranges/`. What the player does with each starting hand at the spot in the filter. Not
checked against Hand2Note: our own layout and reading; every number is an endpoint's
(`/api/reports/spot`, `/preflop-range`, `/split` `next_actions`, `/hand-strength`), and a share is one
of those counts over another. The grid and the table read the filter without their own step
(`cells`, the street's `hv`); picking cells or categories pushes that step, as before.

**Above the grid** (`RangeHeader.tsx`, `bare`: the spot's own head is the page's): at a decision spot
each decision's share of all the spot's hands with its hands and colour, and with a selection
"Selected n starting hands": its hands and how its decisions split ("raise 98% · call 2%"); on a
postflop street the picked categories and their hands; nothing when there is none of these. A thin
sample greys the figures. The comparison isn't applied here: with one set, a line says so.

**Where the filter stands** (`rangePlan`, from the filter's steps, the spot's kind and, after an
opponent's action, the Next Actions rows):

- *A decision spot*:
  - the last spot step is the hand-start Unopened (`faced preflop unopened`): its hit is the
    player's own first action, so no `next` step can follow it. Raise = the quick filter Raise 1st
    In (P02) after it, call = Limp (P22), fold = what is left of each hand's count. Their totals are
    the node's preflop lines on Spots (Button: 9,943 / 16 / 8,003 of 17,962). A check there
    (straddle pots) counts with the folds (chosen);
  - an opponent's action ends the filter (spot kind `villain`: Open Raise · Big Blind, a flop bet in
    front): the first Next Actions group, as the Spots panel's Action Profit reads it; each row's step is pushed after
    the filter. Hands with no decision of his in the group are left empty in the cell ("n without a
    decision").
  Requests: the spot's range, then one `/preflop-range` per decision with its step (two for
  Unopened, three after an opponent's action), all through the shared query cache. Cold, on the
  225k workspace, a spot takes 4 to 9 s while other screens load; the plain count shows meanwhile
  and the grid's heading says "Reading each hand's decisions…".
- *The filter ends on his own action* (`hero_*`: Open Raise, a `next` call): every hand took it, so
  the grid counts hands; a note says so and "Step back: every decision" sets the filter one decision
  back (`stepBack`: the last spot step removed; a first-in quick filter alone, P01 / P02 / P22,
  becomes Unopened in its place).
- *Posted Blind*: no step splits it; the grid counts hands and says so.
- *No spot step*: the grid counts the hands dealt; a note says where to go on (`isLineCard`): a map
  line ("the hands that took it: for a line that ends on your action, the hands you played it
  with"), anything else ("Pick your move in the next column to see what you do with each hand"). *Another spot kind* (a hand
  value, a session): the grid counts hands and says the filter doesn't end on a decision of his.

**The grid** (`DecisionGrid.tsx`; one grid, no second one): 13×13, as wide as the window's height
left allows (20 to 42 rem). Views:

- *Decisions* (a decision spot): **All** draws every decision as a band as wide as its share, the
  most aggressive at the left (raise, bet, call, check, fold; `--act-*` at 55 %), the hands without a
  decision empty; picking one decision (**Raise**, **Call**, **Fold**, ...) fills each cell from the
  bottom as high as that share and prints it ("98%", "<1%" for a share that rounds to 0). A cell
  under `RANGE_CELL_MIN_HANDS` hands is faded (22 %, the label in the lowest text level). A cell's
  numbers hide when the grid is narrower than 24 rem.
- *Hands* (no decision): the old density shade and each hand's count; the legend says what the shade
  is.
- *Profit*: Action Profit per hand in bb, of all the decisions (All) or of the picked one; the cell
  green above zero, red below, no colour for a thin cell or a value that prints as 0.00; a fold is
  the zero line. Without a decision, the range's own profit per hand. The choice is the old "Show
  Action Profit" setting (`ohm.reports.showActionProfit`).

Pointing at a cell (or focusing it) writes it under the grid: "AKs: raise 98% · call 2% · 41 hands"
with "Hands ›" (narrows to that hand and opens the Hands tab). Selection as before: press paints or
erases, shift for a rectangle, arrows + Space / Enter, Escape clears; Select All / Unselect All /
Invert, Copy, Copy As GTO Wizard Range and Export As Json… (the same text and file as before) are in
the "⋯" menu and the right-click menu.

**Against your target** (beside the grid, `RangeTargetPanel.tsx`): the target is a dashed outline
over the same cells, its state a corner mark (− missing in the highlight colour, + extra, ? too few
to tell). "Draw on the grid" turns the grid's gestures into drawing the target (a new target starts
drawing); "Done drawing" gives them back to the selection. At a decision spot the target is read
against each hand's hands that didn't fold (`playedCells`); otherwise against the filter's hands, as
before, with the old advice to end the filter on the action. Without a spot step nothing reads as
missing or extra and the panel says so.

**Flop / Turn / River** (`HandValueTable.tsx`): "n hands on the flop with known cards" with the
sample word, Weak %, then one row per hand-value category with headers Hand value, Share (of the
street's known hands, one decimal), Hands, Profit, bb per hand (two decimals, only when the street
carries money) and a bar in the category's colour. Names in our words (`madeHandWords`, the Spots
groups' words) with the short name beside them and the description on hover; weak rows are marked
"weak" and the line under the table names the street's weak groups. Rows under
`RANGE_CELL_MIN_HANDS` hands are faded and their money uncoloured. Picking rows pushes the street's
`hv` step. "Clear the selection" removes it.

[Hand strength](HAND-STRENGTH.md) defines the display order and cutoff. The first
board supplies the histogram. A filter matches any runout. Top pair includes all
kickers, and a pair with a draw stays in its pair row. Weak counts low pairs and
unpaired hands, excluding the river's Board plays row. Hand strength and all-in
reports use the [sample and result columns](REPORT-COLUMNS.md) of the report each
row opens.

**States**:

- Loading: a square skeleton for the grid, skeletons in the head; while the decisions load the
  plain count shows.
- Empty (no hand matches): "No hands in this spot", with Remove "<last step>" and, with a date, All
  dates. Nothing imported / no hero: the import empty state.
- Error: said in words in the head (`errorWords`), the raw text in its tooltip, and Remove "<last
  step>" in place of the grid; the postflop table says it in its place.
- Small sample: faded cells and rows, the sample word in the head and the street line.
- Tournaments: the same screen; most cells are thin.
- A player other than the hero: the grid reads the hands with known cards and says "n of the m
  hands have known cards". Not checked on an alias.
- Comparison: not applied, said in the head.

## Stats

`/explore/stats` (`views/modern/stats/`) shows the [General grid](STATS-GRID.md)
for the active filter and the selected stat's detail beside it. Start with
Hands, Win Rate, VPIP and PFR. Read preflop actions by seat, compare steal
attempts with the blinds' replies, then follow postflop decisions by street,
including missed continuation bets. The last line groups wins after seeing
the flop with showdown results.

`GENERAL_LAYOUT` in `lib/h2n-layout.ts` places all 102 cells once. Each table
sizes its columns independently. Search follows the display order, arrow
keys follow the positions on screen and comparisons follow cell IDs.
The API registry in `backend/app/general_cells.py` defines the measurements
independently of the display order.

- **What a stat counts.** Hover over a dotted row label or a cell to read
  the case and opportunity rules (`lib/statistics/definitions.ts`, [§4](H2N-COMPATIBLE-STATS.md#4-general-screen-cells)).
  For example, the EP through BTN cells in 3-Bet In Position repeat 3-Bet.
  A small blind complete counts in neither Limp nor Limp-Fold. If the button
  limps and the small blind completes, the button can still fold to a big
  blind raise for a Limp-Fold case. Each cell's tooltip also gives its value,
  sample and comparison (`lib/statistics/cell-info.ts`). The pointer delay is
  500 ms. Keyboard focus opens the tooltip immediately.
- **Next Actions.** The [stat popup](ACTION-CONTINUATIONS.md) keeps the big
  blind's option after a small blind complete. A check or raise there adds
  no fold opportunity. If the big blind raises, the small blind now faces
  a price and can fold.
- **Small samples** (the fixed Stat Appearance defaults, H2N-COMPATIBLE-STATS.md §3.4): under "show sample
  below" (15) a hollow dot stands where Hand2Note prints the small sample number; under "dim below"
  (10) the number is also drawn in `text-subtle-foreground`. No opportunities is "--", quiet. A win
  rate is marked by its hand count against `WIN_RATE_THIN_HANDS` (1,000; not checked against
  Hand2Note: chosen, Hand2Note shows no sample on bb/100) and then drawn without its money colour.
  Hand counts carry no sample. A narrow filter (a stake + BTN) thus shows "--" and dotted grey
  numbers rather than a field of subscripts.
  The same mark (`components/ui/sample-dot.tsx`) is used by the stat detail (StatPopup `readable`:
  its summary, Next Actions, Boards, Bet Sizes; `SampleMarkContext`) and by the stat numbers of
  Spots and Review (`StatNumber`), so the three screens read a small sample the same way; the
  number is in the dot's hover.
- **Reference values** are optional in cash Stats. The [six-handed estimates](REFERENCE-VALUES.md)
  can be edited or restored. They leave each stat's value and sample unchanged.
  These preferences are independent of files loaded through Compare.
- **Compare** (see Compare): the mark sits beside the number on the same row, so rows keep their
  height and labels stay aligned. Own past: an arrow (↑ / ↓, foreground) only where the change is
  beyond chance, nothing otherwise; another player: their number, small and muted; a reference file:
  an arrow when the number is outside the file's range. The cell tooltip has the whole sentence
  (value, likely range, sample, change). One line above the matrix says what the marks are; it says
  "Loading …" while the baseline loads, why there is no comparison (no start date for Previous
  period, regulars, …), or that the baseline has no hands for the filter (the previous window of a
  date range before the database starts, which looked like a silent empty second line before).
  Money cells get no mark (no band).
- **Steps the matrix can't apply** (`matrixIgnored`): the current spot shows above the matrix in its
  type (`components/statistics/SpotStrip.tsx`): label / value pairs at the matrix's row height, the
  Reports stat set under full names, stats with a filter clickable. Its first line names the steps
  left out of the grid and how many of the grid's hands reach the spot ("Saw Flop: counted here, not
  in the grid below. 4,419 of the grid's 37,898 hands."); the header's count is the grid's. Steps the
  matrix applies get "Filtered by …: Mimir Poker's own numbers, not checked against another tracker."
- **Find a stat** (`lib/statistics/find.ts`, `components/statistics/FindStat.tsx`): a search box
  above the matrix ("/" focuses it). Every typed word must start a word of the cell's grid name,
  Hand2Note's popup name or its column; short names are spelled out (cbet, f3b, wtsd, w$sd, wwsf, rfi,
  3b, af, bb/100, ip, oop). Matches and their row names are highlighted, the first scrolls into
  view, Enter / Shift+Enter step through them, Escape clears. State only, not stored.
- **Stat detail** (`StatDetailPanel`, StatPopup `readable`): one name, the grid's
  (`gridName`: "Fold to Continuation Bet · Flop"), in the panel header, the hands breadcrumb and the
  panel's label; Hand2Note's popup name stays in the (i). Under it what the stat counts. Stat Value,
  Without all-ins (preflop), Vs-User only when the player is not you; the summary with units over the
  stat's own hands ("Action Profit +0.45 bb/hand · Won Hand 69% · WTSD 8% · W%SD 49%", each with a
  sentence on hover). Preflop heat maps fill the panel width with their controls in one line above.
  Popup table headers wrap instead of being cut. The Hands tab and the hands that replace the matrix
  after a pick have sticky column headers (`GeneralHandList header`).
- **Width.** The panel is 516 px (at most 55 %). When it leaves the matrix narrower than the grid
  (1280 px windows), the matrix scrolls: the picked stat scrolls into view, and a fade with a chevron
  on either cut edge says there is more and scrolls on a click.
- **States.** Loading: "Loading statistics…" (a refresh keeps the old grid at 60 % with "Updating…"
  beside the search). Error: the message and Retry; a failed refresh keeps the grid with a line.
  Empty: no hands for the filter → "No hands match this filter." with Clear filters (the player, the
  matrix steps and the clean view); no hands at all → the import empty state. Tournaments: the same
  layout over tournament hands (`session_type`), money in chips, bb/100 from chip winnings (its
  tooltip says so). An opponent or an alias: the same grid for that target, the vs-user value where
  Hand2Note shows it (H2N-COMPATIBLE-STATS.md §3.5), the Vs-User row in the detail. Expression
  cells (Aggression, 4-Bet Range, showdown cells, Hands, Win Rate) explain themselves but open no
  detail.

## Field

The Field tab (`/field`, id `opponents` in the code: `views/modern/opponents/OpponentsScreen.tsx`,
blocks in `components/opponents/`, models and contracts in `lib/opponents/`) has its own spec:
`docs/specs/FIELD.md` (behaviour, contracts, thresholds §16, copy §18). Two parts, switched by the
URL's `view`: the Field part reads the Stats tab's request (the matrix steps; the scope strip says
"Situation not applied here" as on Stats), the Names part (`?view=names`, `&player=<id>` opens a
name's panel) applies the whole filter. The old `/opponents` URL and a stored last route
`/opponents` open `/field` (query string kept). Not checked against Hand2Note: Hand2Note shows no
field; every rule is ours, and a field cell counts what the same General cell counts.

## Compare

Own past first, then the field, then regulars behind their gate, another player, a loaded file
(`views/modern/shell/CompareControl.tsx`, model `lib/modern/compare.ts`, read through
`components/reports/compare-context.ts`). Always a band, never a single reference number, and the
source is named on screen. The first column never changes. Own past shows a direction of change, in
a neutral colour: a frequency going up isn't by itself better.

| Baseline | Spots columns | Split reports | Matrix | Results graph |
|---|---|---|---|---|
| Own past (previous period, period, checkpoint) | bb/100 now · then and rates, by node id, ▲ / ▼ when the intervals part | First percent with a sample | Percent cells | Band |
| Another player | bb/100 now · then and rates, by node id | First percent with a sample | Percent cells | Band |
| Regulars (cash, gated) | Norm per node, in the tooltips | Says it has none | Says it has none | None |
| Reference file | Says it has none (the comparison's note) | Says it has none | By cell id | None |

- Cash Focus's checklist shows the own past and another player as one frequency column, and neither
  regulars nor a file. A comparison isn't read on tournament Focus.
- The field is a frequency per action, not a report-level number, so the bar lists it as closed with
  its reason (`FIELD_WHERE`). It stands next to the player's own frequency in Focus and a spot's
  lines, "against everyone" and "against me" apart.
- The Field tab reads its own second field (Compare with… on the Field part, FIELD.md §12: another
  stake, room, table size, period or the previous period), not the bar's player or regulars; with
  one of those set in the bar it names the source and says so.
- Money in split reports: plain split rows carry a `variance` (their bb/100 interval), so Results'
  Where it comes from draws the baseline's range above each bar. The full reports' compare column and the
  matrix still compare a percent only: a money band there is not built.
- A checkpoint compares the hands before it, from the filter's own start date. A filter that starts
  at or after the checkpoint (Since it, for one) has no such window, so the baseline is every hand
  before it. Not checked against Hand2Note: chosen.
- A baseline that fails to load says so where its number would be; one the bar can't read names the
  reason, regulars included.
- **Reference file** (`lib/reference-file.ts`): a versioned file of numbers with their bands, no
  hands, no names. It is kept per workspace beside the filter so its numbers never travel in `?f=`
  links, and it doesn't apply to another format.

## Clean views

`CleanView` is per format: tournaments a stack cap of 50, 60 or 100 bb; cash `vs` (regs / fish) and no
heads-up. Each is always a visible pill. A date window (All Time, last 30 days, since a checkpoint)
sits in the same menu and sets the filter's date.

The matrix takes the steps known before the first decision (`MATRIX_KINDS` in
`general_filters.py`, mirrored in `lib/modern/filter.ts`): date, stakes, mode, position, stack, table
size, room, time, game, table, tournament, players, no heads-up, bounty, vs. `DASHBOARD_KINDS` stays
as it was. With no such step the output is identical. The [historical comparison](H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
does not cover these filters. Outcome and spot steps stay out: the current spot above the matrix names
them and counts them (see Stats).

**Without all-ins** (`GET /api/general/cell/{id}/no-allin`) is a second named number next to a preflop
stat in the modern stat detail, never a replacement. It reads only the stat's decision: if the raise
he answers was all-in the hand leaves both counts; if his own measured raise was all-in it stops
being a case and stays a chance.

**Position decision.** A step keeps one meaning on every screen: `pos: SB` is the blind of hands with
3+ players, in the matrix as in Reports, and `pos: [SB, SBHU]` is the whole General column. A cell's
chain names both, so it counts the cell's hands; its pill reads "SB, SBHU". Not checked against
Hand2Note: chosen.

## Saved spots

One document per workspace (`GET` / `PUT /api/spots/saved`, contract `lib/spots/types.ts`, rules
`lib/spots/saved.ts`, screen `views/modern/shell/SavedSpotsMenu.tsx`). It stores references only: steps,
times, the user's own text, hand ids; never a baseline or a sample.

- Two ways in: the bar's menu (Save this spot…, the global filter's steps) and the Spots panel's
  Save this spot (`SaveSpotButton`: the bar's kept steps, the Spots path to the selected row and the
  panel's chips), with the same dialog. The list stays on the bar. Opening a saved spot sets the
  global filter; on Spots its steps from the first spot, `pot` or line step on become the Spots path
  (`?spot=`, one history entry with the filter's change), the steps before them the bar's (Spots,
  *The path belongs to Spots*).
- One active work item by default; starting one marks the others done, unless kept alongside, and
  the menu says when more than one is active.
- Before and since, from `compareQuery`, with the sample in words. The bar's player, stakes, game
  type and clean view apply; its date doesn't, because a short date would empty Before. The screen
  says so.
- A target and a date as free text. Nothing reads them.
- Attached hands (a hand row's Attach item, or by number) and the situation's marked hands in one
  list.
- A review note as plain text: spots, targets, Keep, hands.
- A spot or a set as a `mimir-spot` file or a pasted code. Local and scope steps stay out.
- When restoring a filter, `lib/reports/strength-filter.ts` upgrades old strength keys
  only in combinations that cover entire categories. The two former top pair groups
  together become Top pair. A single kicker group keeps its old filter and the pill
  asks for a new selection. The next category click starts a fresh selection on
  that street. The Reports API rejects an ambiguous selection. A saved spot that
  cannot be converted stays in the workspace and counts as unreadable. An imported
  spot with the same problem is skipped with a reason. Saved size filters retain
  their previous ranges and stack rules.

## Spot Review

`/training/spot`, off the rail: a Focus row leads here and Focus stays lit. Little text: explanations
are tooltips.

- `views/modern/training/spot/`: the filter's spot with figures (Fold all, Your EV, Field EV or Regs EV
  in cash when the node has a norm, vs fold; the baseline is `lib/focus/fold-cost.ts`), frequency bars, call price, hand groups and the costliest
  hands. With no spot in the filter, a pick list.
- A checklist row is a `row` step, which cuts across the tree's nodes, so it has no money against
  folding, bars or call price. Its figures are the row's overlap: Chances, You, Field, Your EV (over
  every chance). Hand groups and the costliest hands are the report's, so they cover the hands where
  the player took the action, not every chance, and fall away with no such hand or on a failed request.
- The link back to Focus restores the situation Focus read, since Focus can't read a spot step, and
  the tournament checklist's stack switch.
- "Work on this" saves the spot as a work item and stays on the page.

## Study and practice

`/training/practice` opens from cash Focus, Stats, Spots and Spot Review. It keeps
Focus lit. Its own selector shows the exact player, room, stake and dates and
requires acknowledgement of filters omitted from the study. Returning to
the previous tab leaves the global filter intact. The comparison and the
exercises cover six-max cash hands. Tournament Focus retains its stack controls
and leads to Spot Review.

The [study guide](STUDY.md) describes the decision queue, optional strategy
chart, portable assignments and saved progress. See
[`PracticeScreen.tsx`](../../frontend/src/views/modern/training/PracticeScreen.tsx)
for navigation and [the local model](../../frontend/src/lib/training/exercise.ts)
for eligibility, dates and queue rules.

## Import

One dialog from the choice to the result (`components/import/ImportDialog.tsx`, model
`lib/import/dialog.ts`, state in `contexts/ImportContext.tsx`: `importDialog`, `openImport(tab,
files)`, `startSource`, `lastFinished`). Opened by the rail's Import button, the welcome view
(Import hand histories: Files; Import from Hand2Note: Hand2Note 4), the empty states, and a drop
on the window. Our own layout, not checked against Hand2Note; the date presets are the ones its
import step offers. The import itself is unchanged: same endpoints, NDJSON streaming, job id,
cancel (`lib/import/types.ts` §1). A later Import screen with a log of past imports (not built)
would reuse this dialog for drops.

- **Sources** (tabs, `IMPORT_TABS`): Files, Folder, Hand2Note 4. A source
  stays mounted once visited, so switching tabs keeps what was picked; every opening starts empty
  on All Time.
  - Files: "Choose files…" or a drop (anywhere in the window, also on the open dialog: the files
    land on this tab). The line says "3 files · 12.4 MB", how many other files were left out
    (only .txt and .zip are read) and × clears the pick. The GGPoker warning also appears
    on the welcome screen. It covers keeping the client closed, avoiding imports from
    GGPoker tables and PokerCraft, and keeping GGPoker hands private. See the
    [room restrictions](../../README.md#using-mimir-poker-with-ggpoker).
  - Folder: "Choose a folder…" (every .txt and .zip inside, subfolders included, read once);
    the line names the folder. A link to Data › Auto import (`/databases#import`) for watching a folder.
  - Hand2Note 4: the databases in Hand2Note's default folder as radio rows with their hands, the
    first picked; "Or paste a database folder path" (with "Choose…", the folder picker, in the
    desktop app). No database found: says so, the path row stays.
    Only original hand histories are read. Load tournament summary files separately.
  - For PokerTracker 4 or Holdem Manager 3, the Files tab explains how to use exported histories.
- **Under the sources**: "Into database" (a select of the databases with their hands; changing it
  switches the active workspace, which is where every import writes; disabled with one workspace)
  and "Hands from" (All Time, the presets, Custom range with two dates; a backwards range is
  refused under the select).
- **Imported before**: when the picked Hand2Note database was imported into this
  workspace from this computer, a line above the button says when and how many new hands it
  brought then (localStorage `ohm.import.past`, written when an import of a database ends without
  being cancelled, 50 entries). Not said for an empty workspace (cleared or restored) and not for
  files: a second drop costs little and its duplicates count says it. Imports from before this
  memory existed, and imports made on another computer, are not known.
- **Start button** (`startButton`): says what it does, "Import 3 files", "Import 12 files from
  Downloads", "Import Mimir (102,535 hands)", "Import <path's last folder>". Disabled, with the
  reason as its title: an import or rebuild running; nothing picked on the tab ("Choose or drop
  files first", "Choose a folder first", "Pick a database first"); a
  pick with no .txt / .zip; the start date after the end date. Cancel closes.

States:

| State | What shows |
|---|---|
| Idle | Sources, workspace, dates, the start button (disabled until something is picked) |
| A source unavailable | Hand2Note: "No Hand2Note databases found in the default folder." and the path row; the button stays disabled with its reason |
| Busy (import or rebuild running elsewhere) | Every control disabled, the button's title "An import or rebuild is running"; the rail's Import button is disabled too; drops are ignored |
| Importing | Title "Importing hand histories…" / "Importing from Hand2Note…", what and into which workspace, a bar and the progress line (hands, speed, duplicates, errors), "Cancel import" and Close. Closing keeps the import running; the rail's foot shows it as before. An import started while the dialog is open (also from elsewhere) is shown the same way |
| Cancelled | "Import cancelled", the counts so far, "Hands imported before the stop stay." |
| Done | "Import completed" or "No new hands" (nothing new, no summaries, nothing replaced): New hands, Duplicates (hands + summaries), then Errors, Tournament summaries, Damaged hands replaced by a clean copy, Outside the date range when not zero; the tournament hands note. "Import more" goes back to the sources, Done closes |
| Failed | "Import failed" and the error |
| Empty workspace / welcome | The welcome view's buttons open the dialog on Files or Hand2Note 4; while an import into the empty workspace runs, the welcome view shows its progress as before |

The toast at the end ("Import completed …") and the one at the start ("Import started") are left
out while the dialog is open: it shows the same. A dialog closed before the end leaves them to the
toasts. Dragging files over the window shows a hint above everything (also the dialog): "Drop
files to import", the workspace, and that nothing is imported until the button is pressed.

## Wording: database

The interface says **database** (Russian «база») for what the code calls a workspace: the rail's
foot, Data, the import dialog ("Into database"), scope words ("all databases", "this database"),
dialogs, toasts, empty states. Code identifiers, API paths, query params, storage keys and
`workspace_id` keep the workspace name. Where the one file on disk that holds every database is
meant, the interface says **data file** ("Back up and Restore take the whole file").

The rail's foot names the active database with its hands. With several, a click lists them
(picking one makes it active), then "New database…" (`/databases#new`) and "Manage databases…";
with one, it is a plain link to Data: no chevron, nothing to pick.

## Settings

`/configuration` (`pages/ConfigurationPage.tsx`; the map in `lib/config/settings-map.ts`, the rows'
content in `components/configuration/`). How the app reads and shows: set once, forget. What has
a status (databases, hero accounts, auto import, aliases, backups) is in Data; hand tags are
managed from Hands; rakeback and bonuses are in the Money tab. Tokens only. Not checked against
Hand2Note: our own layout. The settings kept, their `config.<section>` keys, endpoints and values
are unchanged.

- **One short page** (max 48 rem wide, centred), header row 1 only, no groups, no search. Rows
  "label — control" with hairlines; a row's explanation is its ⓘ; a changed value has the blue dot:

  | Row | Control | Kept in |
  |---|---|---|
  | Language | select; a change reloads the window | this computer (localStorage) |
  | Interface scale | 80 · 90 · 100 · 110 · 125 · 150 % | this computer |
  | Day starts at | 0–23, "h" | app settings (every database) |
  | Session ends after a break of | 1–240, "min" | app settings |
  | Regular | the rule in one line ("10+ hands · VPIP ≤ 35 · PFR ≤ 30 · VPIP−PFR ≤ 10 · Limp ≤ 20 · or 20,000+ hands"; a lower bound above 0 reads "VPIP 12–35"; 0 drops the "or" part), then " · your Fish rule" / " · your Reg rule" / " · your Fish and Reg rules" when the user has set any (`settings-map.ts` `regularRowSummary`), Edit | `config.game_types`, `config.player_class_rules` |
  | Room clocks | "as written in the histories", or the shifted rooms in the sites order ("GG Network +2 h, PokerStars -1 h"), Edit | `config.rooms` |
  | Updates | the version and the update action (Check now, Download, Restart to update; "checked in the desktop app" in a browser) | — |
  | About | Mimir Poker · AGPL · Source on GitHub · Privacy · GGPoker (the note on using it with GGPoker in a popover: it has links); the ⓘ says what stays on the computer | — |

- **Edit** opens a dialog: Regular → the fields (minimum hands, the four ranges, "or", always a
  regular from), Reset (asks first), validation under a field; under them "Fish and Reg rules of
  your own" (`ClassRulesSection.tsx`, docs/specs/FIELD.md §14.5): the order a player's class is read
  in, one row per class (Reg, then Fish: swatch, the rule in one line or "No rule", Set rule… /
  Edit opening `MarkerRuleEditor`), Reset (asks first; removes both, no rebuild); Room clocks → the six rooms read (name,
  how its times are read with the full sentence on hover, the shift -23…+23 and "h"; the hero's
  rooms first). Both end with the rebuild note: a change applies to stored hands once statistics
  are rebuilt (the bar above the screen offers it); new hands follow it at once.
- **Retired** (no longer read; stored keys stay, harmless): the Numbers settings
  (`config.stat_appearance`: every stat formats with the defaults, the ones the Stats grid used:
  one decimal below 10, the sample below 15, dim below 10, dim small samples, 99 for 100,
  shortened numbers, no leading zero, vs-player values off with thresholds 50 / 15); the numeric
  date format (session captions follow the language); custom player colours (`config.color_markers`:
  two fixed classes, Fish `tag-3` and Reg `tag-7`, ids 1 and 2; once, at startup, a player marked by
  hand with a custom marker moves to Reg when that marker was flagged regular, else Fish, the first
  rule of a regular marker becomes the Reg rule and the first of the others the Fish rule when
  `config.player_class_rules` is not stored yet, and the stored list is removed). The rule that
  classifies players is unchanged; the user's own Fish and Reg rules sit on top of it (FIELD.md §14.5).
- **Hand tags** (`components/marked/TagManager.tsx`): a dialog over any screen while the URL hash
  is `#manage-tags`, opened by "Manage tags…" in the mark panel: one chip per tag (a click opens
  name, colour, move left / right, delete; delete asks first), Create Tag, Reset (asks first).
  Closing drops the hash.
- **Links** (`settingsRedirect`): `/configuration#<row>` scrolls to the row. Old ids lead to their
  new place: `display`, `numbers`, `stat-appearance` → this page; `language`, `scale`;
  `sessions-dates`, `other` → the session rows; `players`, `regulars`, `game-types`, `color-markers`
  → Regular; `clocks`, `room-clocks`, `poker-sites` → Room clocks; `app`, `updates`, `about`;
  `you`, `hero` → `/databases#you`; `aliases` → `/databases#aliases`; `import`, `auto-import` →
  `/databases#import`; `tags` → `/explore/hands#manage-tags`; `money`, `rakeback`, `bonuses` →
  `/money`. A hash naming an old id wins over the group (`/configuration/import#room-clocks` → Room
  clocks); an unknown id → this page.

## Data (Databases)

`/databases` (`pages/DatabasesPage.tsx`, blocks in `components/databases/`, models in
`lib/databases/`); "Data" in the rail and the header, `databases` in routes and code. Everything
that is yours, each thing with its status: objects, rows with actions, menus; not a stack of
panels. Tokens only. Our own screen. One column (max 48 rem, centred), three parts, each a title
line (title, what it covers, ⓘ) over hairline rows:

- **Databases** (ⓘ "Each database is a separate set of hands and stats. Switching is instant.",
  "New database" on the right):
  - **The active database as a tile**: colour dot, name, "active" (only with several), ⋯ menu
    (Rename…, Clear hands…, Delete database… greyed: "Switch to another database first"). Its
    facts ("226k hands · 999 tournament hands · Jan 1 – Nov 7, 2026", the description after it; an empty
    one says "No hands yet" with "Import hands…"). **Hands by month**: one bar per month from its
    first month with hands to its last (GET `/api/workspaces/{id}/months`, `lib/databases/months.ts`:
    months of `played_at`, cash and tournament hands apart), months without hands as a dotted tick,
    bar heights by the square root of the share of the busiest month with a 4 px floor
    (`barHeight`: a small month never reads as empty), tournament hands stacked on cash
    (no cash / tournament colour tokens exist: cash in the chart's main colour, tournaments in the
    highlight; the legend shows only when there are tournament hands), a short month label under
    every bar up to 12 months, under each quarter's first month beyond (`labelled`), the range
    under that, hover or focus "Mar 2026 · 8.7k hands · 474 tournament hands". Hidden without hands. Then
    rows:
    - **You**: the database's hero accounts (`heroNames`: typed nicknames first, then the detected
      ones with the most hands first, three then "+n more", each "· added by you" or "· auto", "auto detection
      off" when it is); none → "No hero yet: detected on import, or add your nickname". "+ nickname"
      or a click opens the Hero accounts dialog (the editor that was Settings › You: nicknames per
      room, the detected accounts, the Auto detection switch). Scope: this database.
    - **Auto import** (`autoImportHere`; it imports into one database, "Import into"): here and on
      → "● watching" and the folders' last names (two, "+n more", the full paths on hover); here
      and off → "off" and the folders or "No folders yet"; another database → "Goes to <name>" (on)
      or "Off; set to go to <name>", with "Import here instead" (stores this database as the
      target). "Edit…" / "+ folder" or a click opens the Auto Import dialog (on/off, Import into,
      folders, archiving: the section that was Settings › Import, unchanged).
    - **Checkpoints**: their names (three, "+n more") with Manage, or "None: mark the day you
      changed your game to compare before and after" with Add; the Checkpoints dialog as before
      (list, edit and delete always visible, delete asks in the row, toasts).
    - **Damaged GG hands** (hidden when the database has none): the line ("57 hands left out of
      every number." and/or "3 read repaired.") with Details ›, a sheet: "In <name>", Repair
      damaged GG hands ("All databases": one switch, a change asks and rebuilds every database),
      why GG hands get damaged, the days to download again with their counts, the hands (eight,
      then Show all).
    - **No longer read** (hidden when the database keeps none): hands of a room Mimir Poker no
      longer reads (iPoker), moved out of every number once at startup and kept apart
      (`lib/databases/unsupported-hands.ts`): "57 hands of iPoker · kept out of every number",
      Export (their original texts, one .txt download) and Delete… (asks first; drops them for good).
  - **The other databases as rows**: colour, name (the description on hover), facts, "auto import"
    when auto import is on and goes there, Open (makes it active), ⋯ (Rename…, Make active, Clear
    hands…, Delete database…).
  - Rename… opens the form (name, description, colour); New database the same form with an
    optional first hero nickname. Clear hands… (any database, not only the active one) asks for
    the database's name: "Removes <n> hands from <name>; the database stays. Other databases keep
    theirs." Delete asks for the name as before.
- **Players** ("all databases"): Aliases as one row ("<n> aliases" or "None yet: group the
  nicknames of one person under one name", Add, Import CSV…, Export CSV), then one row per alias
  (pin, name, players · hands, "Is single person" switch, pin / edit / delete on hover; a click
  edits), eight then Show all; a search field once there are more than eight.
- **This computer** ("the whole data file"; ⓘ every database lives in one data file, Back up and
  Restore take the whole file, nothing is uploaded):
  - **Storage**: the data file's size and folder (mono, full on hover), Open Folder (desktop) or
    Copy path. When the format conversion kept a pre-2.0 copy, a bar compares the data file with
    the old copy ("+ <size> old copy") and each copy has its own row with its name, size, ⓘ (what
    it is) and "Delete, free <size>" (asks first). Without an old copy, no bar: one part says
    nothing.
  - **Backup**: the last backup made on this computer (date time, age, size; over 30 days,
    `OLD_BACKUP_DAYS`, "hands imported since are not in it") or "never on this computer"; Back up
    (disabled without hands or while busy, "Backing up…") and Restore… (a `.duckdb` file, asks
    first). Electron records the date in localStorage (`ohm.lastBackup`) only after a
    completed download. Cancellation or interruption preserves the previous record.
    Records from older builds lack confirmation and prompt the player to check the file.
    Browsers cannot confirm a download and direct the player to their downloads list.
  - **Statistics**: "Rebuild reads every stored hand again: <n> hands" with Rebuild… (asks first;
    disabled without hands or while busy).
- Busy (an import, a rebuild): the actions that write are disabled with the reason on hover.
- **Links**: `/databases#you` and `#import` open those dialogs on the active database (closing
  returns to `/databases`), `#aliases` scrolls to Players, `#new` opens the New database form.

States:

| State | What shows |
|---|---|
| One database | The tile without "active"; no other rows; the rail's foot is a link to Data |
| Several | The tile says "active"; the others as rows with Open |
| No hero | You: "No hero yet: detected on import, or add your nickname" |
| Auto import off | Auto import: "off" and the folders (or "No folders yet") on the database it would import into |
| Auto import on, here | "● watching" and the folders; the row of no other database is marked |
| Auto import elsewhere | Tile: "Goes to <name>" / "Off; set to go to <name>" with "Import here instead"; that database's row says "auto import" (when on) |
| No checkpoints | "None: mark the day …" with Add |
| No damaged hands | No Damaged GG hands row |
| No hands of a room no longer read | No "No longer read" row |
| Empty database | "No hands yet" with "Import hands…", no strip, Clear hands greyed |
| No backup | Backup: "never on this computer" |
| No old copy | Storage: size and folder only |

## Other blocks

- **Read tags** (`lib/marked/read-tags.ts`, `components/marked/ReadTags.tsx`): Knowledge, Attention and Tilt are ordinary
  catalogue tags found by name: on Review's hands to look at, in the one mark panel (Hands above),
  and as tag chips of the Hands tab's Marked chip. A tag joins the catalogue on a click, never on
  load.
- **Target ranges** (`lib/ranges/target.ts`, `components/ranges/RangeTargetPanel.tsx`): the user
  draws a target; the panel counts missing and extra hands and exports a short list. No shipped
  ranges. All-or-nothing per hand class, kept in localStorage per workspace, so not in a backup.

  catalogue tags found by name, one click on a hand being read in Review and the Hands tab, filters
  in the Marked view. A tag joins the catalogue on a click, never on load.
- **Target ranges** (`lib/ranges/target.ts`, `components/ranges/RangeTargetPanel.tsx`,
  `use-range-targets.ts`): the user draws a target on the Preflop Range grid ("Draw on the grid"); the
  panel counts missing and extra hands and exports a short list. No shipped ranges.
  All-or-nothing per hand class, kept in localStorage per workspace, so not in a backup.
- **Field**: its own section above and `docs/specs/FIELD.md`.

## Thresholds

Product choices, each one named constant: none is checked against Hand2Note, and each says so where
it is defined. The Spots columns' rules (Spots, *Thresholds*: money from `MONEY_MIN_HANDS`, the
rate marker from `RATE_MIN_DECISIONS`, lines merged by `LINE_MIN_HANDS` / `LINE_MAX_ROWS`, bet sizes
by `SMALL_SIZE_SHARE`, the column widths) too: Not checked against Hand2Note: chosen.

| Constant | Value | What |
|---|---|---|
| `XP_PER_LEVEL`, `XP_PER_BADGE_POINT`, `MAX_LEVEL` | 100, 250, 99 | Level n takes 100 x n² XP; a hand is 1 XP |
| `CARD_TIERS` | 1, 10, 25, 50 | First level of Bronze, Silver, Gold, Mimir |
| `PLAY_STYLE_MIN_HANDS` | 1,000 | Hands before the card names a play style |
| `WIN_RATE_MIN_HANDS`, `RECENT_DAYS` | 10,000, 30 | Cash hands before Home reads a win rate as good or bad; Home's recent window |
| `TIER_POINTS` | 1, 3, 8 | Badge points of each level |
| `POSITIVE_EV_MIN_HANDS`, `FINAL_TABLE_PLACES` | 10,000, 9 | Hands before a win rate earns a badge; places that count as a final table |
| `STAKE_MIN_HANDS`, `MILESTONE_HANDS`, `MILESTONE_MIN_GAP` | 1,000, 1k to 1M, 0.09 | A stake counts as played; pins on the graph and their spacing |
| `SPOT_EARLY_HANDS`, `SPOT_ENOUGH_HANDS` | 500, 40,000 | A spot's money starts to read, reads well; Results' sample words, muted rows and bar scale; Focus' spot rows |
| `FOCUS_WORK_SPOTS`, `FOCUS_KEEP_SPOTS` | 3, 3 | Length of the two lists |
| `FOCUS_MIN_DECISIONS` | 200 | Decisions before a frequency is evidence; under it a rate on the Spots columns and panel is muted (`RATE_MIN_DECISIONS`) |
| `MONEY_MIN_HANDS` | 50 | Under it a Spots row's EV bb and the panel's EV read "—"; above it the money is muted while its interval holds 0 |
| `FOCUS_MIN_GAP_POINTS` | 5 | Points between the player and the field, on top of the intervals parting |
| `FOCUS_TIE_BB100` | 0.25 | Money gap under which the preflop spot of a family goes first |
| `FIELD_MONEY_BEHIND_SPOTS`, `FIELD_MONEY_AHEAD_SPOTS` | 5, 3 | Rows of the two groups in Money vs the field |
| `HAND_GROUP_MIN_HANDS`, `HAND_GROUP_LIST_SIZE` | 35, 10 | Smallest group shown; hands listed |
| `SHORT_COLUMN_COUNT` | 5 | Columns of the Spots panel's Split by until All columns is on |
| `HAND_GROUP_LINES_READ` | 200 | Hands a group reads for its order by line |
| `LINE_MIN_SAMPLE` | 20 | Under it a line's frequency is thin |
| `LINE_MIN_HANDS`, `LINE_MAX_ROWS` | 20, 12 | Spots street columns: per first-decision group, lines under 20 hands and beyond the top 12 merge into "Other lines (n)" (`SpotTreeQuery.lines`) |
| `SMALL_SIZE_SHARE` | 5 % | Bet-size buckets under it merge into "Other sizes" in the Spots panel's Your bet |
| `COLUMN_MIN_PX`, `COLUMN_MAX_PX`, `ROOT_COLUMN_PX` | 240, 300, 180 px | Width of a Spots column and of the root |
| `SINGLE_COLUMN_BELOW_PX`, `PANEL_BESIDE_FROM_PX` | 900, 1,600 px | Spots: one column under it; the panel beside the columns from it |
| `TYPEAHEAD_RESET_MS` | 600 ms | Spots: typing after this pause starts a new word |
| `RANGE_CELL_MIN_HANDS` | 20 (`LINE_MIN_SAMPLE`) | Under it a starting hand's split on Preflop Range is faded and its money not coloured |
| `COMPARE_CI_Z`, `COMPARE_THIN_SAMPLE` | 1.96, 100 | Band width; samples under which a frequency gets no direction |
| `COMPARE_BAND_MIN_HANDS` | 500 | Hands before the Results graph draws a band |
| `OUTLIER_RATIO` | 3 | Results' Where it comes from: a row reaching this many times as far as the next is cut at the scale's edge |
| `WIN_RATE_THIN_HANDS` | 1,000 | Hands under which the Stats matrix marks a win rate as a small sample |
| `CLEAN_STACK_CHOICES`, `CLEAN_WINDOW_DAYS` | 50 / 60 / 100, 30 | Clean view choices |
| `TARGET_PLAYED_SHARE`, `TARGET_MIN_EXPECTED_HANDS`, `TARGET_LIST_MAX` | 0.25, 3, 12 | Missing class, too few to tell, list length |
| Field tab constants | | `docs/specs/FIELD.md` §16.1 (thresholds) and §16.2 (choices) |
| `FACT_GROUP_SIZE`, `FACT_FETCH`, `FACT_MARKS_MAX`, `FACT_MIN_BB` | 3, 9, 8, 5 bb | Review's hands: per group, rows asked per list, marks, smallest hand listed |
| `ALL_IN_EV_MIN_BB` | 0.05 bb | An all-in's EV is said in a hand's line when it differs from the result by this |
| `BIGGEST_CALLS_SCAN_CAP` | 5,000 | Hands the biggest-calls scan parses at most, the biggest pots first |
| `READER_PAGE_SIZE`, `READER_PREFETCH_ROWS`, `READER_SPLIT_MIN_WIDTH` | 100, 30, 860 px | Hands tab: rows per request, rows before the end that load the next ones, screen width under which the list folds into the picker |
| `SESSION_FEW_HANDS` | 200 | Under it a cash session's result is said to say little about the play |
| `USUAL_MIN_GAP_POINTS`, `FOREST_AXIS_POINTS` | 3, 15 | Points before a session's frequency differs from the usual game; half-width of the differences chart |
| `REVIEW_TWO_COLUMNS_MIN_PX` | 960 px | Content width from which Review shows two columns |
| `STACK_CUTS`, `DEPTH_BUCKETS_BB` | 20, 40, 60, 100 bb | Stack levels of the tree and of tournament depth |
| `NORM_MIN_PLAYER_HANDS`, `NORM_MIN_PLAYERS`, `NORM_MIN_NODE_HANDS`, `NORM_MIN_COVERAGE` | 200, 10, 500, 0.5 | The regulars gate |
| `GAIN_MIN_NORM_HANDS` | 5,000 | Hands of a norm before `gain_bb100` shows |
| `ROI_MIN_TOURNAMENTS`, `ROI_ENOUGH_TOURNAMENTS` | 500, 5,000 | ROI reading `early`, `enough` |
| `ROI_MAX_NO_RESULT_SHARE`, `WINRATE_MIN_HANDS` | 0.2, 40,000 | Share of missing results; a tournament bb/100 reads well |

## Rules for a tab

- Lives in `src/views/modern/<tab>/`, default export `<Tab>Screen`, registered in
  `lib/screens.ts` (`MODERN_TAB_SCREENS`). Reads `useModernFilter()`; fetches with `query`
  (`ReportQuery`) or, for the General matrix, `matrixChain` (the steps of `MATRIX_KINDS`).
- Builds on shared blocks (`components/reports/SplitReport`, `tabs/*Tab`, `components/general/*`,
  `components/hands/HandExplorer`, `components/spots/SpotRow`, `lib/reports/queries.ts`) and never imports a page
  (`pages/*`; eslint enforces it).
- One level: content fills the tab; details open in a side panel inside the tab, never a page row
  or a modal. Every number that has hands behind it can show them.
- Design tokens only (`src/DESIGN-TOKENS.md`), numbers through `lib/format`, shadcn primitives.

## Open items

- **Fold baseline**: the SB baseline (-50) is off where the small blind isn't half the big blind
  (needs the blind ratio per hand). A `multiway` pot names no seat, so it ranks on share × EV: a
  `pos` level in the `pot` view would close that. Spot Review's model sits in the view folder.

- **Sessions list ignores stakes / game type**: `GET /api/sessions` takes only player and date.
  Review says so above the list and in the header; the session on the right follows the full filter
  and says when it is left with no hands. Backend: accept the scope, so the list can hide or quiet
  the sessions without a hand of the filter.
- **Review's usual game includes the session**: the baseline is the filter without the session
  step, so the session's own hands are in it. Against a career that is a small part; against a
  short date range it pulls the two numbers together. A "the rest" baseline needs a chain step that
  leaves a session out.
- **Field**: a spot's lines (`spot_lines`) don't read the stored bet facts yet; reference files have
  no size grids (responses by size); notes can't be imported from another tracker; no flop texture
  split of the responses; no per-session type guess (a name's type reads his whole cash history).
- **Compare**: the field can't be picked in the bar, for lack of a report-level number. The full
  split reports and the matrix still compare a percent only; the matrix needs a standard error from
  the backend before money can have a band there.
- **Results**: a click on a stretch of the curve doesn't narrow the dates or open Hands yet. No
  "Format" breakdown (Zoom vs regular tables apart from the stakes). The stakes rows hold it.
- **Tournament bb/100, second decimal**: the tree and tournament Focus divide exact chips by the
  blind; Stats and the Results graph read the stored bb, rounded to two decimals. On 394 hands that is
  +13.42 against +13.43. Accepted: one definition would change a stored or a shown number.
- **Focus selection**: the share of hands with a fish, not a table-quality number. Regulars' share
  of the seats shows only when regulars are compared; an always-on number needs a backend field.
- **Hand groups**: rows of a made hand on a street after the decision have no Action Profit, so
  those groups show no "worse than folding" divider and say why. On a spot that ends on what he
  faced, the view offers Call and Raise first.
- **Without all-ins** has no hands list: this one number doesn't meet "every number can show its hands".
- **Saved spots**: a spot this version can't read stays stored and is counted in the menu; it can't
  be opened or deleted until a version reads it. Before and since have no direction, because a
  spot's response has no interval.
  A saved Actions line reopens as one pill without its editor model. No `/spot?d=` link page; a
  code goes through the paste box.
- **Other rows** of the tree can't be opened: no step says "no row". A plain `start` step in
  `chain.py` would also make display groups openable.
- **Spots** (the columns and the line levels):
  - A line's money is selected by how the hand ended, so answer rows show none and your-move rows
    show it muted with a note; a money figure that means something per line (one that doesn't select
    on the outcome) is not built.
  - Postflop Action Profit has no source: the panel shows it for preflop decisions only (Next
    Actions over the decision). A SQL path from `actions` inside `under` was not built.
  - The preflop branch stops after their answer and links to the matching pot; it doesn't continue
    to the flop under the preflop node.
  - An `sline` step is plain: the hit stays at the hand start, so on a line the panel's Split by
    leaves out the Decisions group and Hand groups has no "worse than folding" divider. A step that
    moved the hit to the line's last action would bring them back.
  - Columns past the map (Next Actions, Faced Next, Bet Sizing) show hands without a %: a row holds
    several decisions. Their keyboard is Tab between rows, not the listbox arrows.
  - Reference files don't export line nodes (`--` in the comparison).
  - An `sline` value holds at most 48 letters (checked against the longest key on the bench
    database); a longer street can't be opened by a step.
- **Bounty** of a room whose heads don't say: a tournament where nobody won a stated bounty reads No
  bounty. 888 knockouts need a summary; the 888 three-part summary form is still inferred.
- **Target ranges** can't tell a folded class from one never dealt: the range endpoint has no dealt
  count, so "missing" is an estimate.
- **Shared blocks want small props**: StatsTab `columns` / `hideHeader` (the Spots panel),
  SplitReport `empty` and `maxHeight`, StatPopup `actions`, DataGrid "reveal a selected row".
- **Readable split labels** for hour of day / stack size rows from the backend (Spots relabels).
- **Wide grids** (Next Actions 12 columns, the hands list) scroll sideways at ≤1440 px.
- **Hands**: the Stats tab's cell hands list (`GeneralHandRow`) still writes actions in Hand2Note's
  letters and money as "-0.15$", unlike the reader and the hand tables. The pots of a hand open in
  Review's panel or the drawer are not shown (they come from the list row).
- **Stats**: the selected stat is component state (not in the URL).
- Not built yet: ⌘K. Focus takes the place of the planned Leaks tab.
