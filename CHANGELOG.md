# Changelog

All notable changes to Mimir Poker (Open Holdem Manager before v0.1.0). Versions follow the git tags (`vX.Y.Z`); the release
notes on GitHub are drafted from this file.

## [0.1.0] - Unreleased

The first release since v0.0.10 (February 2026). Open Holdem Manager, now Mimir Poker, grows from
a GGPoker-only tracker into a tracker for six sites. One filter applies across views.

### Mimir Open Stats

- Inspect any cell of the Stats matrix. Check formula inputs, eligible
  decisions, missed opportunities and exclusions, then replay a hand by ID.
- Compare the sample with seven report filters, including continuation bets
  in reraised pots. Search the English and Russian reference on the website
  or open it offline in the app.

### Player guide and setup

- The guide and stats reference use the app’s Geist typography, clearer chapter selection and lighter panel borders in both themes.

- Search the English and Russian player guides with poker abbreviations or
  questions. Jump to a stat definition, try the big blind example or copy
  a session review prompt. The search runs locally in the browser.
- Register Codex, Claude Desktop, Claude Code or Cursor in one click. For
  other MCP clients, copy the configuration from Connections.

### Session review and import checks

- Data updates the last backup only after the desktop finishes saving it.
  Cancelled downloads leave the previous record intact. Check older downloads
  and browser downloads on disk before relying on them.
- Keep results in big blinds when different cash currencies occur together.
  The original currency is used on single-currency selections.
- Restore keeps hands available for review but clears direct upload eligibility.
  Reusing a comparison now reuses its decision index for page requests.
- Record preflop heat maps for the website tour. Limit release attachments to
  the expected installers, archives and checksums.

- PokerStars cash stake labels keep EUR and GBP separate from USD. Existing
  cash hands with a matching currency in the source header are relabelled
  once. Reselect EUR or GBP in any saved filter that previously used dollar
  stakes for these hands. Amounts and statistical counting rules are unchanged.

- The welcome screen guides the first review and explains file exports. A new
  end-to-end check imports the fictional sample, reviews a stat, marks and
  replays a hand and restores the database.
- Local study reports count direct big blind replies by opener across two
  completed periods. Imported hands retain their ingestion path for access
  checks. Earlier imports keep their unknown source.

### Study and practice

- A connected study client now receives `app_closed` when the desktop exits.
  The helper stays available for a new connection.
- Hide private drafts and reset card visibility in presentation mode.
  Invalid chart imports leave the last valid selection intact. Exercises
  keep their original spot identity and validate the chart at save time.
- Count training candidates in one pass, draw a bounded sample and load
  only selected decisions when returning to an exercise. The recorded tour
  explains which workflows require the local app.

- Focus and Spot Review link to a two-period comparison of big blind decisions in
  six-max cash games. Review a pair of hands, save an exercise and repeat decisions
  marked for review. Import and export an assignment without sharing hand histories.
- The local journal keeps the exercise scope, optional chart, attempts and notes
  in workspace backups. Clear it in the study screen before sharing a device.

### Privacy and data sources

- Site operators can enable feedback in English and Russian. The optional email is for replies only.

- Older shared hand links render previews with bundled fonts and WebAssembly. The site image is the fallback if rendering fails.
- Website operators can enable cookie-free counts for the landing page and live demo.
  The shared hand viewer and desktop app stay outside website analytics.
- The [English](frontend/landing/public/privacy.html) and [Russian](frontend/landing/public/privacy-ru.html)
  notices explain local storage, sharing, optional feedback and external services.
- Removed the subscription savings estimate. Desktop startup no longer reads or writes
  `first-launch.json`. Old copies remain on the device.
- Replaced settlement, blind, hand strength and replay examples with purpose-built scenarios.
  No statistics rebuild is required for this change.

### Mimir MCP 2.0

- Reuse compressed action history after a clean restart and extend it on
  the next query after an import. Turning off MCP clears the local cache.
  No data migration or statistics rebuild is required.
- Ask a connected client to open a hand at a specific decision with `show`.
  Quiz mode keeps later cards, actions and outcomes out of the replay until
  you choose to reveal. Compatible MCP Apps hosts can show a decision card.
  Existing SQL access is unchanged.

- Compress the data sent to each isolated query and load each table as a
  single stream. More hand replays fit in the existing memory cache, so
  follow-up questions can reuse them without rebuilding the action history.
- Replace the study tools with `connect`, `describe` and `query` for read-only
  DuckDB analytics. The Python SDK and JSON Lines API now use version 2. Restart
  the client to refresh discovery.
- One **MCP server** switch in Settings → Connections controls read access
  for all local clients under your account. It starts off, ignores old
  pairing keys and covers cash and tournaments in one workspace. Turning it
  off discards pending responses and closes every session. See the
  [privacy notice](frontend/landing/public/privacy.html#connections).

- Explore [actions and decisions](docs/specs/STUDY-API.md) with pot sizes, effective
  stacks, visible boards and call prices from the existing replay. Stored stats and
  money calculations are unchanged. No database migration or rebuild is required.

### Building and contributing

- Packaged builds include all tournament summary readers and check that they
  load before distribution. This fixes rebuilds of databases containing summaries.

- See the [project map](docs/ARCHITECTURE.md) and [asset notes](docs/specs/ASSETS.md).
- A local landing preview can build from a source archive without Git.
  Deployments must identify their source revision.
- The benchmark harness uses generated hands and a temporary database.
  The optional `--keep` path must be new. Existing directories are left alone.

### Running the source alpha

- The design gallery shows the typography used on Home and Review, with live measurements.

- On Home, the player card has a tier-coloured metal edge and a gentler tilt. The exported image is unchanged.

- Home and Review use consistent session totals and labels. App panels have a softer blue glow and respond to the pointer unless reduced motion is enabled.
- The active sidebar tab has a clearer outline. The feedback button takes less space and keeps its shortcut when the sidebar is folded.

- Use Node.js 24.15 or later in the 24.x series. Setup installs the locked npm dependencies.
  The launcher checks the development ports and leaves other processes running. Stop the
  instance you started with Ctrl+C. On Windows, restart after changing backend code.
- The sample ZIP, benchmark hands and recorded demo now use fictional deals. Historical
  timing results used a different workload. See [sample data](CONTRIBUTING.md#sample-data).

### Upgrading

- **New name: Mimir Poker.** Open Holdem Manager is now Mimir Poker, with a new logo, app icon and a
  navy and blue colour theme. Your hands, settings and tags stay where they are: an existing install
  keeps using its Open Holdem Manager data folder. Download files are now named `Mimir-Poker-*`;
  on macOS the app is `Mimir Poker.app` (the old `Open Holdem Manager.app` can be deleted), and the
  hand export is `Mimir Poker hands.txt`.
- **macOS 13 (Ventura) or later** is required now, and Windows builds are 64-bit only (Electron 45).
- **iPoker hand histories are no longer read.** iPoker hands already in a database are taken out of
  every number on the first start, together with their notes, marks and iPoker tournaments, and
  kept apart: Data shows "N hands of iPoker · kept out of every number" with Export (their original
  texts as one file) and Delete. Uploads and watched folders no longer read `.xml` files.
- **One rebuild on first start.** Stat version 41 recalculates stored hands from their original
  texts, including hands from version 40. A banner shows progress. Stats, Reports, Field and
  other views that use the new categories wait until the rebuild succeeds. If it fails, the
  banner explains what went wrong and offers Try again.
- **Saved filters.** Old bet sizes keep their original boundaries and stack rules. A hand
  strength filter carries over when it selects complete new categories. Both former top pair
  kicker groups together become Top pair. If you selected just one, choose the strength again.
  Saved spots that cannot be converted stay in the database and count as unreadable.
- Stat version 29 stores each hand's action sequence in a new layout.
- Stat version 31 stores, for every player of a hand, how the hand started (the situation faced,
  the first raiser's position, stacks against the first raise) and how the preflop ended (pot
  type, role, place on the flop). It is part of that one rebuild; no numbers change. Reports opened
  from a Faced Next hand-start row decode only that row's hands, so they open faster.
- Stat version 32 stores each hand's table stakes next to the big blind its bb values divide by
  (see "Fixes and data safety"). Part of the same rebuild; no numbers change.
- Stat version 33 stores every player's line on each street (their actions and the opponents'
  in order), which Spots reads for its street columns.
- Stat version 34 introduced the reading and counting rules listed under
  "Rules that read differently" below.
- Stat version 35 recalculates pot winnings, returned bets and hand strength on each street
  in the same rebuild. This also applies to databases already on version 34.
- Stat version 36 reads tournament results again. It distinguishes rebuys from re-entries,
  preserves an explicit zero and leaves unpriced extra purchases unknown. Three seats alone
  no longer identify a Spin on PokerStars or 888poker. Partypoker finish lines can supply a place.
- **The database file is upgraded once (DuckDB 2.0).** Before that rebuild, Mimir Poker copies
  `poker.duckdb` into the DuckDB 2.0 file format (about 2 s per 100k hands; the status bar shows
  progress). The new file is smaller (deleted hands are reclaimed) and writes after an import or
  auto-import no longer stall for a second on large databases. The previous file stays next to it
  as `poker.duckdb.v1-<date>.bak` so Open Holdem Manager can still open it; Data › This computer
  shows it with a delete button. Open Holdem Manager cannot open the upgraded file or backups made
  after it. Without free disk space of 1.2 × the database size the upgrade waits for a later start.
- **Some numbers change.** The [statistics guide](docs/specs/H2N-COMPATIBLE-STATS.md)
  describes how Mimir Poker calculates winnings, rake, all-in EV, positions and statistics.
  Earlier comparisons with Hand2Note apply only to the versions and hands tested.
- **Old links still work.** Graph, Range, Hands, Stats, Players and Settings URLs redirect to their
  new places; `/opponents` opens the Field tab.
- **New website: mimirpoker.com.** Share on a hand copies a `mimirpoker.com` link now. Links shared
  from earlier versions (`ohm.antonchaynik.ru`) lead to the same hand on the new address.
- **Field** stores bets and responses during the same rebuild and on import. A background
  task fills missing rows and Field shows how many hands are still waiting.
  An existing regular marker becomes Reg, another marker becomes Fish and a deleted marker
  leaves no mark. Player types get a one-time count pass and any existing note becomes the
  player's first undated note.

### Playing against one limper

- In Spots, open **Split by → Next Actions** before choosing an action.
  [Facing Limp, BB vs Limp and BB vs SB Complete](docs/specs/ACTION-CONTINUATIONS.md#one-limper-before-the-first-decision)
  each show a separate distribution adding up to 100%. Existing saved filters
  keep their original hands. No additional rebuild is needed on version 41.

### Decision history and Stats (stat version 41)

- The [Stats grid](docs/specs/STATS-GRID.md) groups the same 102 metrics by decision.
  [Reference ranges](docs/specs/REFERENCE-VALUES.md) are optional estimates. Existing
  display preferences are preserved.
- The [starting hand groups](docs/specs/PREFLOP-GROUPS.md) now cover all 169 classes.
  Existing filters keep the exact cards selected.
- [Next actions](docs/specs/ACTION-CONTINUATIONS.md) now retain a big blind check after a
  completed small blind and an intervening squeeze even when another player raises again.
- Restoring a backup pauses file watching and archiving until you review the saved folders.
  Import checks now cover upload size and temporary storage as well as unpacked text.

### Hand strength, bet sizes and reports (stat version 40)

- [Hand strength](docs/specs/HAND-STRENGTH.md) groups all top pairs together and separates
  sets and trips from two pair. A pair with a draw stays in its pair group. The river has
  separate Nut flush blocker, Missed draw and Board plays rows. Weak includes low pairs and
  unpaired hands except Board plays. Field and Home use the same categories.
- [Bet sizing](docs/specs/BET-SIZING.md) uses six postflop prices, with upper limits of 35%,
  50%, 70%, 100% and 150% of the pot, then a larger overbet. The same limits apply to calls
  and folds. An intervening call leaves the price unchanged. Even a short all-in bet counts
  at its size. Preflop, first raises use big blinds and re-raises use multiples of the last
  raise. An exact 2 bb open has its own row.
- [Hand strength and all-in reports](docs/specs/REPORT-COLUMNS.md) show the sample first,
  then actual and EV-adjusted results together in big blinds, then cash or chips. Hand
  strength shows how often a category occurs among hands with a known value. All-in reports show
  the share of hands won, including wins in preflop all-ins.
- Overview, opponent, table, session, tournament and action pages group results by the
  question each page answers. Existing metric IDs remain available.
- A call after another caller now counts in the Reports price filter for the same bet.
  Call Open Raise on Stats still measures the first call only.

### Rules that read differently (stat version 34)

These changes to hand reading and counting have not been checked against Hand2Note's output.

- **iPoker is no longer read** (see Upgrading): its hands are kept apart, out of every number.
- **Tournament results in Focus.** A tournament
  summary's result wins over the result lines in hand texts; a tournament with fewer than 3
  entrants is not a Spin; a price made of fees only is not a freeroll; ROI is total net over
  total invested; EV in chips comes from the stored values. Not checked against Hand2Note's output.
- **Won From User** is not checked against Hand2Note's output (no suitable hand to compare with).
- **Tournament names and buy-ins.** GGPoker titles with extra words around "Hold'em No Limit"
  ("Daily $5 Hold'em No Limit Bounty", "Daily Hold'em No Limit $5", any letter case) are
  imported instead of refused: the title's first price is the buy-in ("$100K" is a guarantee,
  not a price) and the rest is the name as printed; titles naming Omaha, PLO or Short Deck are
  refused. A GG summary's rake is the fee part of its Buy-in line. An 888poker tournament hand
  whose price is not an amount ("Free", "T$10") is imported with an unknown buy-in, left out of
  ABI. A partypoker tournament id is read at any length, and its speed, SPINS and Double or
  Nothing marks come from whole words of the table's name. Hands refused before must be
  imported again.
- **Freerolls.** A $0 buy-in (GGPoker, 888poker) or the word "Freeroll" in the name (888poker,
  partypoker) makes a freeroll. A tournament whose hands carry several type marks takes its
  format (Spin & Go, Blast, Double or Nothing, Shootout) over Freeroll or Knockout.
- **Tournament results.** A player whose hands state more than one place or prize takes those
  of the latest such hand; a PokerStars bounty is only what the "wins $X for eliminating" lines
  say; a partypoker Double or Nothing gives only the results its hands state. A tournament
  session's Won EV adds each hand's stored chips won EV.
- **Tournament money** (Home, Results, Review). A tournament summary leads for every figure it
  states (price, currency, entrants, format, place, prize, payments); the hands fill only what it
  leaves out. Three entrants no longer make a Spin & Go by themselves: a Spin comes from the
  room's own wording. In the money figures only a $0 price counts as a freeroll, and a freeroll
  adds no Buy-ins Won. ROI is total net won over total invested; the fee counts once per entry.
  A stated re-entry count is taken as stated. A hand's rebuy or bounty line now makes the result
  known, and an alias whose accounts played the same tournament counts their hands together.
- **Next Actions and Faced Next.** A raise past 5-Bet keeps its level's name ("Villain
  12-Bet", no longer plain "Raise"). In the line builder, a line that starts with a villain
  3-bet or size binds the first villain whose action fits it in full.
- **Which stats a Reports page lists.** A Next Actions or Faced Next row opened from a
  hand-value page shows that action's stats. A session, table or opponent
  row shows that view's stats whatever filters came before it. An all-in page opened on one
  tournament keeps the all-in stats. A stack-size filter makes a tournament page list hand
  winnings instead of tournaments.
- **Preflop Range shades** band each hand's count per combination against the average by factors
  of two (under half, half to average, average to double, double or more); a uniform range is
  one shade.
- **Poker Rooms** breakdown rows are listed alphabetically by name.
- **Number format.** A shortened number whose rounded digits reach the next unit is shown in
  that unit: 999,999 hands as `1m` (was `1000k`), $9,999.50 as `$10k`.
- **Hand values.** A turn straight draw counts only cards that give you a higher straight than
  the board's; on rare turns a hand moves rows (A6 on 9 J Q T is Ace High, not Draw).
- **Rake and Won From User.** A player's share of a pot's rake is rounded half to even to
  whole cents, so a player's rake can move by a cent. Won From User nets what a player won from
  an opponent in one pot against what he lost to him in another.
- **PokerStars street rake** (the pots in the stat detail's hand list) follows PokerStars'
  published rake tables for every period from February 2012, euro and pound stakes included;
  earlier hands, tournament hands and a stake its currency's table lacks take none. A pot can
  differ by a cent from the rake the hand prints.

### Russian interface

Mimir Poker now speaks Russian. A computer set to Russian opens in it; Settings › Language switches
at any time (the window reloads). Stat names stay in English, as players know them. The legacy
Extras screens, messages from the backend and desktop dialogs are still in English.

### The interface

Mimir Poker's own layout is the only one. The earlier classic layout built during 0.1.0 development
(page chains, menu bar) was removed before the release; its screen URLs (/reports, /statistics,
/sessions, /marked) open the matching tab.

- **One filter, flat tabs.** One filter on top and tabs that all show it: Home, Review (sessions),
  Spots (columns, with Preflop Range and Hand Strength in the panel), Hands (the list and the hand side by side), Results (your result, its curve and where it comes from), Money (rake, rakeback and payouts by month), Stats (the
  General matrix with the stat detail beside it) and Field (the players you meet). No menu bar: Import,
  Data and Settings are in the menu on the left.
- **The frame.** The menu on the left folds to icons (⌘B) and keeps its choice. Your player sits at
  its top, the database and the version at its foot, and an import or a rebuild shows its progress
  there too, so the screen runs to the bottom of the window. The header keeps one height on every
  screen: the screen's name, what the numbers cover in one line (each part opens its control), one
  hand count with one reset, and the situation as a path you can step back along, with what the
  screen doesn't apply. Data and Settings show no filter.
- **Back and Forward.** Two arrows left of the screen's name step back and forward through what you
  did: tabs and every filter step (a spot opened, a line, a crumb clicked, a date or stakes picked),
  each brought back with the filter it had. ⌘[ / ⌘] (Ctrl+[ / Ctrl+] on Windows and Linux),
  Alt+← / Alt+→, the mouse's side buttons and the browser's own Back work too, and a reload keeps
  them. Back also brings back where the page was scrolled. On Stats, the bar names the part of a spot
  that applies there ("Only Button applied here").
- **Interface scale.** Settings › Interface scale makes the whole window larger or smaller,
  from 80 % to 150 %, at once.
- **Home**, the first tab: how your last session went, and how your career stands. On top, your
  last session (result in money and bb, EV, hands, length, its curve) with Review this session,
  and your last 30 days beside the whole career. Then your career total, large, over the career
  curve with your hand-count milestones pinned on it; your record hands, each one click from the
  replayer (biggest pot and loss, biggest bluff, best river call, biggest river fold, best hand
  made, aces cracked, seven-deuce win, luckiest hand and worst beat; a hand that holds two records
  shows once); your best session (or best tournament) with your session facts; and 34 badges for
  grinding, study, results, tournaments, style, luck and fun, in five levels from bronze to diamond
  (gold takes about a year of full-time play), the ones you have first, the locked ones folded
  away. A player card with your level, tier, play style, six stats and three best medals, dealt
  with a turn and lit by a foil that follows the pointer. One row on top switches the whole screen
  between Cash and Tournaments (card and badges included, and remembered), hides your money (bb
  stay), and shares your card: Share card saves or copies an image of it, with your name and money
  unless you switch them off. Nothing is uploaded. Every number comes from the same place as Stats,
  so they agree. A win rate under 10,000 hands keeps its number and says it is too few to read;
  luck badges say they are luck and never sit on your card; the level measures time on the game,
  not skill; nothing asks you to play more. Pick another player or an alias in the rail and Home
  becomes their profile: the sample first (hands, days, stake), their stats, results and record
  hands, with no card, level or badges.
- **Home's look on every tab.** Every tab sits on Home's night backdrop, and its framed
  blocks (Review's summary and graph, the spot summary and side list) are lit
  panels like Home's. Grids and tables inside keep their density.
- **Review** opens on your latest session (the live one while you play), with ‹ › to the one before
  or after. Your sessions are listed by day, one short row each, with this week's and this month's
  totals. A session's header gives four numbers: the result and the all-in EV result, in money and
  big blinds, and the win rate and EV win rate in bb/100 (a win rate is green or red only when its
  95% range is clearly on one side of zero); under them the hands, hands per hour, length, tables
  when the room tells them, and the rake you paid. On a wide window the graph and the hands sit on
  the left and the numbers on the right; a hand you open takes the right side, so the graph and the
  list stay in view. The hands are facts, never a grade: your marks, the biggest wins, the biggest
  losses, the biggest calls and the biggest folds, each with the pot, the line and, after an all-in,
  its all-in EV; the graph marks exactly those hands. "Against your usual game" shows fifteen stats
  in fixed groups (preflop, postflop, showdown) as a chart of the difference from your usual numbers
  with its 95% interval: a clear difference gets an arrow and is named on top, a small sample is
  drawn dashed and says nothing; Open in Stats shows the full grid. Home's eye hides money on Review
  too. A tournament session lists its tournaments with buy-in, place, prize and net won in their
  own currency, and its hands in big blinds; chips of different tournaments are never added into
  one result. When a stakes filter or a clean view leaves a session without hands, Review says so
  instead of showing an empty page. "All sessions" shows the summary of every listed session. A
  session narrows Review only: it clears on leaving Review or on a reload elsewhere, except through
  Review's own links or "Keep this session".
- **Spots: columns, like Finder.** Spots is a row of columns. All hands opens into "Preflop: what
  you faced" or "Pots that saw a flop" (No flop sits muted below). Then come the pots (SRP, 3-bet,
  4-bet+, limped) or the preflop situations, then the matchup in one column (your role and place as
  headings, the seats as rows), then on each street your move (after their check, facing a bet,
  ...), their answer, and the next street, down to the river. Every column adds up: each row shows
  its full hand count, its share of the row above and its EV in big blinds (actual winnings when you
  point at it). Your moves show how often you took them against the field ("68% · field 64%"); their
  answers show how often they did. Lines read in words first, then in letters, you in capitals and
  the opponents in small letters ("Bet x·B"; "3+" marks a multiway pot). Rows keep a fixed order, so
  a refresh never moves them. Rows under 20 hands merge per section into one row ("4 rows under
  20 hands") that you can open in place, so every section adds up on screen; headings stay in view
  while their rows scroll, and totals match the rows to the big blind. A click opens the next
  column; columns that don't fit fold into a path line above, and the keyboard works too (arrows,
  Enter, Backspace, typing a row's first letters). The preflop side stops after the opponents'
  answer, with a link to the pot it led to (to the matchup itself, "BB vs BTN", where only one
  opponent can be left). Under the columns (beside them on a wide screen) is the
  selected row: what it is, its hands and EV against the field's, then one block for that kind of
  row. A bet shows what it got per size, small to large, and what a bluff needed where it fell
  short; a preflop decision shows the Action Profit of folding, calling and raising (its range grid
  and your target range a click away, on Range, with the hand groups of the choice you made); their
  answer shows its rate against the field. Below that are Range, Stats and Graph, Split by (the old
  breakdowns: a row narrows only the panel) and the hands. Save this spot is here; the saved list
  and Compare stay on the bar. The path is Spots' own: it comes back after a restart and with Back /
  Forward, and it narrows the other tabs only when you press "Use in other tabs": one "Spot: ..."
  pill on the bar, × removes it. Filters you add on the bar stay yours: a row or line added there
  stops the columns with a note that offers to open it in the columns or take it off the bar. Each
  workspace keeps its own path. A spot opened from Stats or the saved list lands on the same
  columns, with Next Actions and Faced Next as columns after the matchup and street columns.
  Decisions read in plain words ("Preflop, facing a raise: fold"); stat names such as 3-Bet keep
  theirs. The first-start rebuild stores the action lines used by the street columns.
- **Results** answers first: your result in the graph's unit (money, or bb), your win rate with its
  95% range, what the cards took or gave on all-ins (said as the cards, never in a win or loss
  colour) and how far the sample can be read, in words. A win rate is green or red only when its
  whole range is on one side of zero. The curve is shorter, so the breakdown starts on the first
  screen, and uses the same number form as Home ("-$441.66"); the showdown lines are quiet teal and
  lilac instead of green and red, and the legend switches lines on and off. **Where it comes from** shows
  one breakdown at a time (stakes, table size, room, stack, hand group, hour, day of week, month of
  year, month, year): hands, the win rate as a range around zero, the money and EV per row, with
  rows under 500 hands greyed and named "Thin sample". A click narrows the filter and keeps the
  other rows in view; "All columns" opens the full report. The hour, day, month and year
  breakdowns moved here from Spots. In tournaments Results reads money first: net won, ROI with how
  far it can be read, ITM, and a profit curve per tournament in its currency, with breakdowns by
  format, buy-in, bounty, speed and tournament; the hand graph comes last, in big blinds. A
  comparison draws its band on the bb graph, and in money says why it has none, with Show in bb.
- **Preflop Range: what you do with each hand.** On the Spots panel's Range tab every starting hand shows how you played it there: fold, call and raise as bands in
  their colours, or one of them as a share ("raise 98%"). Point at a hand for "AKs: raise 98% · call
  2% · 41 hands" and a link to those hands. Starting hands seen fewer than 20 times in the spot are faded. Above
  the grid: how the decision splits over all of the spot's hands and what your selection holds. A filter that ends on your own action (an open raise) offers a
  step back to every decision. Profit shows what each hand won per hand against folding. Your target
  range is a dashed outline on the same grid, drawn on it directly, and missing and extra hands are
  counted from the hands you didn't fold. Flop, turn and river show hand strength in a table
  that names the weak groups.
- **Compare.** One control in the bar sets a second number on the Spots columns, reports, the
  matrix and the Results graph: your own past (previous period, a period, before a checkpoint),
  regulars where there are enough of them, another player, or a **reference file**, numbers only, no
  hands or names, that you can save and load. Always a band with its source named, and a direction
  of change against your own past.
- **Clean views.** Tournaments: a stack cap of 50, 60 or 100 bb. Cash: vs regs or fish, no heads-up.
  Both: last 30 days or since a checkpoint. Always a visible pill. The Stats matrix now takes
  position, stack, table size, room, time, game, table, tournament, players, no heads-up, bounty and
  vs regs / fish, and says that filtered numbers have no Hand2Note reference. Preflop stats show a
  second number, **Without all-ins**, next to the stat. A stat's Explore / Reports chain for an SB
  or BB cell now includes the heads-up blind, so its numbers match the cell.
- **Saved spots.** Save a situation, work on one at a time, see before and since with the sample,
  add a target and a date in your own words, attach hands, write a review note as text, and share a
  spot or a set as a file or a code.
- **The Field: who you play against.** A tab of its own (`/field`) with two parts. **Field**: how
  the players at your tables play as a group (VPIP, PFR, 3-bet, folds to 3-bets and steals, c-bets
  and folds to them on each street, aggression, showdown numbers) beside your own number, with an
  interval on every field number and a cohort switch: All opponents, Fish, Regs, No type (each
  player's class: set by hand, or by a Fish / Reg rule of yours, or by the reg rule when he has at
  least its hands; below that and without a rule a player has No type). Who sits with you over time (regs, fish and no type per hand, by month or week, with
  your bb/100 and EV beside it). How they answer your bets by size: fold, call or raise for each
  open, steal, 3-bet, c-bet, barrel and river bet, against everyone and against you, next to the
  fold share a bet of that size needs, with your own sizes (how often you bet each size, the same
  under every cohort). How they fight back (3-bets and squeezes by position, the
  blinds against a steal by size, raises by size, folds to re-raises). What they show down and call
  with, in strength groups. Compare with… reads a second field (another stake, room, table size or
  period) beside the first. Worth a look: four cards on your own play (river bets with nothing
  against a fish, river checks behind with top pair, river calls by bet size, folds to a delayed
  c-bet), numbers only: each card's share and bb per hand with their intervals (a card of several
  rows too, pooled over its hands, and each row its own), and a button that
  says how many hands it opens (both numbers where a card counts one thing and opens another).
  Filter pills opened from the Field read in your language. In tournaments: Calling all-ins (open shoves and
  re-shoves called by cover, depth and bounty). How you do at tables with a fish, with only regs
  and heads-up stays, with one click to keep only those hands. **Names**: the list of names with
  their class (Fish, Reg or No type) and the newest note; a name's panel shows his numbers next to the field's,
  what he showed by bet size, the hands you played together and what he won from you (chips in
  tournaments), a Fish / Reg picker and his notes. On GGPoker, where names change every session or two, the list starts
  folded unless the filter is narrow enough to list (a session, a day). Your own numbers open the
  hands behind them.
- **Notes, Fish and Reg.** Notes are dated, with add, edit and delete; "Add To Player Note" on a hand
  adds a new note linked to that hand. Players have two classes, Fish and Reg, in two fixed colours,
  the Field chart's (no custom colours; not green and red, which mean money). You can set a rule for each in Settings › Regular (minimum hands and ranges
  of VPIP, PFR, VPIP − PFR, 3-bet, limp, fold to steal from the BB, WTSD, bb/100), so short-lived
  GG names can be typed from fewer hands. A player's class is the one you set by hand, else your
  Reg rule, then your Fish rule (a player both match is a Reg), else the reg rule for players with
  its minimum hands, else No type; the Field's cohorts, the names list, the name panel, the
  replayer's seats, the player dialog, the "Tables with a Fish / Only regs" filter, the Spots
  regulars baseline and table-mix level and the Players split all read it, and a change shows at
  once. Fish / Reg rules need no rebuild (only the reg rule does). The numeric date format setting
  is gone.
- **Seats in the replayer.** Each opponent's seat shows his class, a note icon with the newest
  note and, on cash hands, VPIP / PFR and his hands as of now; a click opens his cash numbers with
  intervals, the Fish / Reg picker, a quick note stored with the hand, and Open in Names.
- **Review: who was at the tables.** Regs, fish and players with no type per hand in the session
  next to your usual game, and a link to the session's names.
- **Read tags, target ranges.** Read tags (knowledge, attention, tilt) are one click on a hand
  being read. Target ranges (above, in Preflop Range) list the forgotten and extra hands. New tournament
  filters: covers the raiser / is covered, and bounty
  / no bounty.

### Reports and Stats

- Stats now counts folds, calls and raises over the same replies in each flop c-bet
  breakdown, including responses to shoves. Fold to C-Bet overall still includes reraised pots.
  The combined response to a missed c-bet pools the two single-raised-pot samples.
- WTSD and WWSF count hands in which the player acted on the flop. W$SD counts only
  the showdowns in those hands. All three show their own denominators in cash and tournaments.
  Reports opens the matching showdowns from WTSD. The existing all-showdowns filter stays available.
- Aggression shows contributing hand categories and 4-Bet Range shows the
  smaller of its two input samples.
- Prizes won without spending money count toward net winnings. ROI and its sample
  include only tournaments with positive, known costs.
- Version 39 splits unequal all-in antes into main and side pots and returns unmatched
  chips. In forced ante-only events, all pots use the same exact set of possible boards.
  Tournament Results shows the impact on bb/100 and EV bb/100 alongside all hands.
- GG cash-outs add repeated risk charges. Split awards preserve the paid amount across
  pots. PokerStars and Winamax use seat numbers to resolve names in showdown summaries.
  Refund checks cover 888 and WPN payments. Run the [offline checks](docs/specs/H2N-COMPATIBLE-STATS.md#7-money)
  to verify pot limits, returns and balances in history files.
- Blind responses to steals now share one denominator, including responses to covering
  shoves. Player cards and custom marker rules use the same WTSD sample as Stats.
- Counts can differ from earlier versions and other trackers. The [Stats guide](docs/specs/H2N-COMPATIBLE-STATS.md)
  explains how to compare versions on the same hands.
- Limp-Fold excludes blind completions. Squeeze includes any number of callers after one raise.
  Short raises reopen betting for a player once they add up to a full raise since that player acted.
- Fold to C-Bet tracks the preflop aggressor, including small blind defences and calls in multiway
  pots. A donk leads before the previous aggressor acts. After a missed c-bet, other players'
  checks no longer obscure the raiser. The caller counts once when facing a delayed bet.
- Bet sizes have continuous ranges. A raise leaving up to 1.5 bb is treated as almost all-in.
  Four or more calls count in the 4+ group alone. Middle Pair depends on relative rank.
- A perfect percentage displays as 100. An opponent’s overall sample stays visible regardless
  of how often they played against you. Range exports preserve small weights.
- A new database uses the six-max profile by default. Existing databases keep their settings.
- Calendar groups and their hand lists use the same local start of day. Played time is an estimate.
- Tournament results keep separate accounts in an alias. ROI normally excludes unfinished entries
  and unknown costs. Conflicting summaries leave the earlier record intact.
- A cash-out worth zero no longer changes rake attribution. If the stats check fails, the original
  hand stays available for another attempt and is excluded from the statistics.


- Settings → Regular now offers a 6-max cash profile. It can leave a player unclassified.
  The player card shows a separate sample-based confidence label for automatic classifications.
  From 30 hands it flags a VPIP of at least 55% regardless of PFR, or a VPIP of at least
  30% with a gap of at least 20 percentage points over PFR. Rebuild after switching profiles.
- Stack Sizes counts each hand in one row. A stack of 40 bb belongs to the 40–80 bb row.
  Custom stack filters still include both endpoints.
- General tooltips, search results and accessible names now describe the action and position
  in English and Russian. Search recognises Russian spelling with either е or ё.
- In player classification, setting the automatic regular threshold to zero disables the
  override. Previously it marked everyone as a regular.

What the tabs count, and the tools around them. "Reports" below means the breakdowns of Spots and
Results, the Stats tab's matrix and the stat detail; a row of a breakdown narrows the filter to it.

- **Breakdowns** (the Spots panel's Split by; Results has the money and time ones): Next Actions, Faced Next, Bet Sizing,
  Positions, Results, Stack Sizes, Hour of Day, Table Size, Flop / Turn / River Hand, Preflop Hand
  Category, Poker Rooms, Day of Week, Month of Year, Month, Year and Sessions. Next Actions and
  Faced Next pick and count their rows the way Hand2Note does: at the hand start a limp in front
  gives "Fold / Call / Raise vs. Call" and two voluntary actions in front count in no row; after
  hero's action a second voluntary answer drops the hand (the "Continuation Bet" rows count
  heads-up pots); after a villain call hero's options are Bet / Check; Faced Next adds Villain Open
  Call, Limp-Call, Limp-Raise and Open 4-Bet and shows Villain Raise, 3-Bet and Squeeze side by side,
  and lists the faced preflop situations at the hand start (a raise after a check is no open raise;
  rows with no hands but opportunities are shown). Rows without a named spot read "Raise, Preflop",
  villain answers read "Villain 3-Bet", "Villain Continuation Bet"; the Summary row shows Opp-s and
  Stat Value and is the sum of its rows. Bet Sizing lists first raises before re-raises
  preflop. Postflop it lists bets, raises, then calls and folds together for each price.
- **Hand-value and calendar breakdowns.** Flop / Turn / River Hand shows a row for each
  category present on that street. Preflop Hand Category uses Hand2Note's default groups
  (JJ+, 66-TT, 22-55, A2s+, A2o+, QTs+, JTo+, 56s+; known cards only). Poker Rooms are listed
  alphabetically by name (888poker, GG Network, partypoker, PokerStars, Winamax, WPN), Day of Week
  starts on Sunday, Month reads "2025 March". Sessions lists the player's sessions that hold a
  hand of the filter, oldest first, as "2025 March 5, Wednesday 20:10, 1h 23m", with the whole
  session's Duration; a row sets the filter's session. Weekdays, months and years
  read the UTC date of the hand's start (plus the room's time zone shift), as Hand2Note does, while
  Hour of Day reads your computer's clock: east of UTC a hand just after midnight still counts for
  the previous day. A Month or Year row narrows the filter on your own calendar, as in Hand2Note, so
  near midnight on a month's last day the two can differ by a few hands. Not built yet, because the
  data they need isn't stored: Positions Full Ring and heads-up / straddle position rows, In
  Position / Out of Position, Hero vs. Villain Positions, Number of Tables, Number of Fishes, Flop /
  Turn / River Board, Effective Stack Sizes and Preflop / Flop / Turn / River Action. The Stack Sizes
  ranges are fixed (Hand2Note lets you edit them).
- **Report columns depend on the whole filter.** The action can be a bet, raise, call,
  check, fold or a group of actions such as VPIP. Other column sets cover an opponent's action,
  hand strength, all-ins, sessions, tables and players. Each set shows its anchor groups
  first, then the grid, with the next-action stats on the street they belong to ("Villain Bet", "Bet"
  on the next street, Villain Squeeze after Call Open Raise, Villain Open 4-Bet after a 3-bet, 4Bet
  Range after a 4-bet, C-Bet and barrels after a preflop or flop raise; the hover reads "<name>
  Next"). Next Actions / Faced Next rows pick their stats by how far the betting has gone (our
  model: a call or fold adds nothing, a bet or raise one level, Raise vs. Raise two), so, as in
  Hand2Note, Call vs. Raise after Raise 1st In shows Villain Squeeze, a limp's Limp Call doesn't,
  and Raise then Raise vs. Raise shows Villain Open 4-Bet. New stats: Won EV, Won EV bb, Win Rate
  EV, Won Hand, WWSF%, Average Pot Size (the pot at the page's action), Action Profit Weak, Action
  Profit vs. User (an opponent's actions against you; "--" on your own numbers), Call / Raise /
  Check / Bet Profit, EV Won / h, Hands / h, Won Without
  Showdown bb/100, Rake Paid bb/100, Dispersion, EV diff. A breakdown's columns follow its rows: the
  table shows what every non-fold row has, in the order the rows were first met, and a row's numbers
  equal the filter it narrows to. Changed numbers in reports only: WTSD on action rows counts the
  hands with a flop action (preflop rows like Fold to 3-Bet show "--"), Dispersion is the population
  sigma (one hand reads 0), Ag. is Hand2Note's report aggression (every voluntary bet / raise
  against calls, preflop included) and counts only actions where a raise was allowed (a short
  all-in doesn't reopen the betting), Hits Per 1000 Hands is counted over the filter's hands, and
  Average Pot Size of the Unopened / Posted Blind rows is the pot the player saw. Average Pot Size
  and the new Ag. read new stored facts (part of the one rebuild above).
- **Stats: reference ranges.** Turn on estimated 6-max cash ranges for 95 cells.
  The panel shows how each point was obtained. Edit the bounds, clear unwanted
  ranges or restore defaults. Existing personal selections stay intact. The switch
  and edits stay in the local profile and have no effect on the hand sample.
  See [Reference values](docs/specs/REFERENCE-VALUES.md).
- **Stats: hover cards.** A stat's hover card is now a dark card: the value large with what it
  stands on, the reference verdict with a scale of the range, then what the stat counts; a row
  name's card says what the row counts. The stat detail shows the same verdict and scale.
- **Stats and the General matrix.** All 102 cells matched Hand2Note in a
  [historical comparison](docs/specs/H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
  on 75,849 hands with an earlier build. Hover over a stat's name or number to
  read what it counts in plain words, and where a name says more or less than the stat counts (3-Bet
  In Position, Check-Fold, the Steal block's Fold to 3Bet), the tooltip says so. A small sample
  shows as a hollow dot beside the number (the sample is in the tooltip; under the dim threshold the
  number goes quiet too), and so does a win rate over fewer than 1,000 hands; "--" is a stat with no
  chances, drawn quietly. With Compare on, the comparison sits beside each number on its own row: an
  arrow where your own past moved more than chance, another player's number, or an arrow outside a
  reference file's range; a baseline with no hands says so. A filter step the matrix can't apply
  shows the current spot above it in the matrix's own type, with how many of the grid's hands reach
  it. **Find a stat** ("/") highlights cells by name or short name (cbet, f3b, wtsd). Clicking a
  stat opens its detail beside the matrix, named as the grid names it, with what it counts, its
  summary in units (+0.45 bb/hand, 69%), a 13×13 range as wide as the panel, full column headers and
  a hands list with headers; on a narrow window the matrix scrolls and says so. Tabs: Range, Boards,
  Bet Sizes, Next Actions and Hands. Preflop stats open on heat maps: Fold (only when someone
  folded), Raise, Call and Check (only when someone checked) split the stat's opportunity range by
  hero's own action, opening on the stat's action; selecting classes on a map opens their hands.
  Action Profit and Action Profit Weak in the header, an "Action Profit, bb/hand" column in Range,
  Boards and Bet Sizes, and a Vs-User row (an opponent's stat against you, with a hand-value bar of
  those hands on postflop stats). The maps' right-click menu has Copy As GTO Wizard Range, Export As
  Json and "Show Action Profit, bb/hand"; the detail's gear has Export As Json. The Range tab shows
  "No hands yet" when there are no hands. Hand-value tooltips explain each category.
  The next-action values in Boards / Bet Sizes show their
  samples, the hands list starts with each hand's tags and has the quick-replay button, and the
  detail remembers its last tab per stat kind.
- **Preflop Range.** The preflop 13×13 grid: pressing a cell paints (or, on a selected cell, erases) along
  the pointer and the change applies when you let go; Select All / Unselect All / Invert (all or no
  classes = no filter) in the grid's menu. The right-click menu has Copy (the selected classes,
  "AA,AKs,KK"), Copy As GTO Wizard Range (every combo of every class with hands, "AhKh: 0.5",
  weighted by hands per combo against the most played class) and Export As Json… (`PreflopRange.json`:
  index, label, hand count, share of the known hands and action profit of each class with hands).
  The Action Profit view is the grid's Profit mode (kept across launches). Postflop: hand-value
  categories with their share, hands and Action Profit per hand, and the Weak share.
- **Hands lists.** The list options are chips above the Hands tab's list:
  VPIP (hide hands without hero's VPIP), Saw flop, Known cards (a picked player) and Marked (off by
  default; the export ignores them). In the hand tables (the Stats detail), when hero folded, the streets after his fold are blank;
  a street shows three actions, then a "+N" button that expands that street for every row
  ("Collapse Action" in the header undoes it); a street's actions leave out the villains' preflop
  folds and anything after hero's own fold. A Hand Value column names the hand-value category on the
  flop (on the turn or river when the filter's spot is there; at a hand-start spot the last seen
  street), its description on hover. Tags, Hand Value, hole cards and the board cards sort too
  (hands without tags, a category or the card come last both ways, unknown hole cards count as the
  lowest cell); EV Diff. sorts with the hands without an all-in difference last both ways. The
  replay button sits after River Actions under "Play", and a Won (bb) column can be picked in the
  gear. The replayer's previous / next go across pages through the whole sorted list. The row menu
  has Add To Player Note (the note plus the hand history goes into a player's notes) and Export
  Hands By Date… (a .zip with one `<room>/<year>/<month>/<day>/hands.txt` per day, plus the
  tournaments' stored summaries). Street pots take back returned bets
  and count GG's Cash Drop; GG straddles are a player's total post; action tokens show straddles in
  their own colour and UTG1-UTG4 with 1-4 dots.
- **Graph.** A gear with Units (money or big blinds on a cash graph, money by default as in
  Hand2Note; chips or big blinds, chips by default, on a tournament graph; each remembered apart),
  the all-in EV, won at showdown and won without showdown lines, an unchecked "Show amount won with
  rakeback and bonuses" line on cash graphs, and points of interest (amount call-outs on the highest
  and lowest point). The axes use whole-number steps, the lines are called Won / All-in
  EV / Won at Showdown / Won without Showdown, a big graph keeps its highs and lows, and checkpoints
  show on the graph with an entry in the legend, their names above the plot where no line runs
  through them, and the line's final amount steps around a call-out instead of sitting on it.
- **Sorting.** A breakdown opens sorted by its first column in its own order (positions BB, SB,
  BTN...), never alphabetically; clicking the sorted column flips it, any other column starts
  descending, a stat with no sample sorts below every number, and each breakdown keeps its sort.
- **The filter dialog** (the filter bar's More filters):
  - Quick Filters: preflop and postflop on/off toggles (Did Vpip,
    Open Raise, Raise 1st In, ..., Continuation Bet Flop, 2nd Barrel Turn, ...), All-in Preflop and
    All-in Flop, then our extra filters. Several can be on at once and are checked together as in
    Hand2Note: every one needs its opportunity, the hand counts when all were taken, and the deepest
    one (by street) is the spot. 2nd Barrel Turn, 3rd Barrel and the postflop quick filters count the
    way Hand2Note does. "Steal" is gone: it counted every opening raise, which is Raise 1st In.
  - General: Room, Zoom / Regular, a hero starting stack range that includes both ends ("40 ≤ Stack
    Size ≤ 80"), **Went to** Flop / Turn / River (an action on that street, not folded, not already
    all-in), **Last action street** (a won walk counts as preflop), **Result: Amount Won or Lost
    (bbs)** and **Hero all-in** Preflop / Flop / Turn / River. The first street where an
    action leaves at most 1.5 effective bb behind counts as the all-in street. This includes
    blind posts preflop. With only hand-start filters beside it, the all-in filter shows the
    all-in report columns. Next Actions has no rows under it.
  - Hand Strength: hands with known cards, and a preflop range grid (Select All / Unselect All /
    Invert).
  - Session: Time of Day ("From 09:00 to 17:00"), Day of Week ("Weekdays", "Tuesday to Thursday")
    and Month of Year ("March to June").
  - Actions: a single row ("Raise", "Bet", "Call", "Check") marks only your first action on the
    street, as Hand2Note does, so "Raise" also matches Raise Call hands and "Last action" narrows it
    to a lone raise; a two-action row marks your first two actions (on the flop, turn and river
    "Check Raise" also matches check, raise, then a call of the 3-bet; preflop pairs stay exact); a
    single flop or turn row is your whole action on that street when a later street has a row too.
    Faced Preflop has 3-Bet, 4-Bet and 5-Bet (the re-raise of your own raise).
  - Custom Filter, the **line builder** ("3-bet BTN, called, c-bet flop, faced raise"): each action
    gets Position postflop to VPIPed players and to active players (In / Out of Position), First
    action of this player on this street, and a size in bb (not on the line's last bet or raise).
  - Chips name each filter in words ("Preflop: Call, Raise", "Room: GGPoker", "Last day",
    "Custom Filter" with the line as hover text), one chip per Actions part, and a chip's × removes
    only that part. The filter can be saved to a JSON file and loaded back (nothing applies until
    Apply). The buttons read Cancel, Reset, Apply.
- **The player dialog** (the filter bar's player button) shows each player's class (Reg or Fish)
  as a coloured dot, and its row menu has Copy Nickname and a Reg / Fish group to mark a player by
  hand. The classes are fixed: a player you marked with a colour of your own becomes Reg if that
  colour counted as regular, otherwise Fish. Columns:
  Nickname, Room, Hands, VPIP, PFR, Won EV, bb/100 EV and Won from Hero (tournaments: Tournaments and
  ChipEV/T; Hand2Note's ROI is not built, it needs every player's buy-ins and prizes), counted like
  the reports. Every column sorts all players on the server, your own accounts are no longer pinned
  to the top, the header shows the total, and every player with at least one hand is listed. The
  search follows Hand2Note's rule over every player: the whole text, or every word longer than one
  letter.
  - **Multiple Players**: tick several players and report on them together as one unnamed alias
    ("Alias, (N players)"), as Hand2Note's Multiple Players tab counts them (per-hour stats left
    out).
    The tab has a player filter (Base Stats, Winnings, Other: Poker Site, Color Marker,
    Fish/Reg, Alias / Excluding Alias), the "x players, y hands found" line, undo / redo of the
    selection, Ignore Player / Return Ignored Players, and Create Alias from the ticked (else every
    filtered) players. With none ticked, Apply reports on every filtered player except the ignored
    ones (up to 1,000). Not built: reopening the tab with the last filter and selection, Badge,
    Tournament ROI and "Additional Stats".
  - **Aliases work as a player**, as in Hand2Note: the "Single Player or Alias" tab lists your
    aliases (Data › Players › Aliases) with the number of players and the room, or "N poker sites".
    Every number counts all of the alias's nicknames in the database; sessions put the hands of all
    its nicknames in one timeline, on one clock. The player menu has Edit Alias, Add Selected
    Player(s) To Alias and Create Alias From Selected Player(s); an account joins one alias per
    database (Hand2Note allows several), and the alias editor never stores an empty alias. A
    deleted alias falls back to the hero.
- **Review: sessions** built with Hand2Note's rule (configurable max break), with a Live badge
  while you play: a session is live whenever its last hand ended less than the max break ago. Time
  stats count as Hand2Note counts them: Hands / h marks two 90-second slots per hand, Duration runs
  from the first hand to the last, Avg. Tables is a whole number, overlapping time is joined, not
  added up. Aggression uses Hand2Note's per-street formula (with "∞" when there are bets but no
  calls), win rates divide by the big blind the way Hand2Note does, and Won EV is summed hand by
  hand. **Won From User** (what a player won from you, netted over the pots) is stored at import.
- **Room time zones**: every room's hand times are shown on your computer's clock, so hands of
  different rooms played at the same moment line up. PokerStars times are converted from the zone
  the history names (ET, CET, ..., the bracketed ET time when there are two), partypoker from its
  zone abbreviation, Winamax and GGPoker from UTC (GGPoker writes no zone; Hand2Note shows it as
  UTC, so GG times move by your UTC offset after the update); 888poker and WPN histories
  carry no zone and are read as your computer's time. New **Settings › Room clocks**: Hand2Note's
  "Time zone shift, hours" for every room in one table (-23 to +23), applied with a rebuild (only
  the hand times are rewritten, in seconds). Moving the computer to another time zone re-times the
  hands at the next start. Sessions use the local clock: across the hour the clocks change, a
  session can split or merge differently than in Hand2Note (which uses UTC), once a year.
- **Date filter**: presets in two rows (All Time, Today, This Week, This Month, This
  Year; Last 24 Hours, Last Week, Last Month, Last Year, Last Session), a date range, or "Last N
  hours / days / months / years" (0 = off). The "Last …" presets are exact windows up to now ("Last
  Week" = the last 7 × 24 hours). Today, This Week, This Month and This Year are UTC calendar days,
  as in Hand2Note, with the day start hour counted on the UTC clock: at UTC+3 "Today" runs from 03:00
  to 03:00 the next day. A range reads "From 01-10-2026 to 17-10-2026"; a custom range ignores the
  day start hour. Hand lists and the Extras start weeks on Monday.
- **Format: fast fold or regular.** The filter bar's Format (All formats, Fast fold, Regular) keeps
  GGPoker Rush & Cash and PokerStars Zoom hands apart from regular tables, wherever the filter
  applies; it hides when all your hands are of one format. Results' "Where it comes from" gets a
  Format breakdown.
- **Cash Drop and Cashout** chips on the hand list and over the open hand mark GGPoker hands with a
  Cash Drop in the pot and hands where an all-in was cashed out.
- **Rake on Results.** "Where it comes from" shows each row's rake (Rake, and Rake bb/100), and a
  Total line closes the table and matches your result above.
- **Money**, a new tab after Results: your cash money year by year, month by month, every hero
  account of the database whoever the rail shows. Won, rake and jackpot fee come from your hands;
  enter what a room paid you ("+" in a month, or Add payout) and it shows Rakeback with its percent
  of your rake and jackpot fee, Bonuses, and the Total with them. Each payout is a line under its
  month, to edit or delete. Per room, say how it pays you: you enter amounts, or a fixed percent,
  shown as a grey estimate until the amount is in (a fixed room takes bonuses only, and switching a
  room with rakeback entered asks whether to keep those amounts as bonuses or delete them, so the
  Stats tab never counts the same money twice). GGPoker Cash Drops show per room: how many drop pots you won
  and how that compares with an even share. Dollars and euros are never added together; tournament
  payouts are listed apart; CSV saves the year by month, room and currency. Home's eye hides the
  amounts here too. The Stats tab's **Rakeback** (rake paid × the percent, cash games) and **Bonus**
  (amounts dated from the filter's first hand day to its last; Hand2Note adds every bonus whatever
  its date) work as before and read the same entries. Home shows, under your career Won, the rake
  with the jackpot fee and the rakeback once you have entered some, as a link to Money.
- **Number format**: money as `$-801.1`, `$1047` or `$12.3k`; bb amounts shortened
  (`20.1k`); bb/100 and bb/hand with 2, 1 or 0 decimals by size; Ag., Hits Per 1000 Hands and Avg.
  Tables with one decimal below 10; Hands / h whole. Winnings are green above zero and red otherwise,
  and a 0 win rate on the matrix is green. Results rows read "NL $10, 6-max". Hand lists show Won and
  EV diff. in money (bb on hover); EV diff. is won minus EV everywhere (a lucky all-in is positive).
  Numbers use one fixed format (small samples dimmed, large numbers shortened); the number format
  settings are gone, and values saved for them earlier no longer apply.
- **Marked hands**: a tag catalogue with colours; mark hands from any hand list, per player, with
  one Mark panel everywhere (right-click Mark…, M, or the Mark button of the hand you read): marked
  or not, what the hand shows (Knowledge, Attention, Tilt) and your own tags. The Hands tab's Marked
  chip lists them, with a chip per tag and its count.
- **Data** (the menu's former Databases) holds everything that is yours. The active database is a
  tile: its hands, tournament hands and dates, a strip of hands by month (gaps where you didn't
  play; hover a month for its count), then one row each for your hero accounts, auto import (the
  folders it watches and whether it is on, or which database it goes to, with "Import here
  instead"), checkpoints and, when there are any, damaged GG hands (with the repair switch). Your
  other databases are rows with Open and a menu: Rename, Make active, Clear hands, Delete. Clear
  hands now works on any database, not only the active one, and asks for its name. Aliases (with
  CSV import and export) sit under Players. This computer shows the data file's size and folder,
  the old-format copy next to it when the update kept one, the last backup made here with Back up
  and Restore, and Rebuild statistics. Deleting a checkpoint asks first, and a failed save says so.
- **"Database", not "workspace"**: each separate set of hands is called a database everywhere you
  see it (the menu's foot, Data, the import dialog's "Into database"). With one database the
  menu's foot simply opens Data; with several it lists them and offers New database.
- **Settings** is one short page: language, interface scale, when a day starts, the break that ends
  a session, who counts as a regular (in one line, Edit to change it) and room clocks (Edit to
  shift a room), then updates and about. Hero accounts, aliases and auto import moved to Data, hand
  tags to Hands (Manage tags… in the Mark panel), rakeback and bonuses to Money. Old Settings links
  open the right place.
- Hand-value categories have hover descriptions in Mimir Poker's own words.

#### Counting rules and earlier comparisons

- **GGPoker import rules.** Invalid blinds, raises below the minimum and bets below
  the big blind can put a hand outside the reports. In an earlier comparison on
  102,567 GG hands, both trackers excluded the same hands under the validation rules.
  Winnings and all-in EV matched on the hands included by both.
- **Money.** Mimir Poker computes winnings, rake and all-in EV per player.
- **vs. Missed C-Bet.** A caller can still respond to the original raiser's missed
  c-bet after other players check. The [counting rules](docs/specs/H2N-COMPATIBLE-STATS.md)
  describe how this works in multiway pots.
- **GGPoker Cash Drop** counts toward the action pot, bet sizes and street pots.
- **All-in runouts.** If the board runs out to the river, Hand Strength shows each street
  even when all the money went in preflop. With two runouts, the histogram uses the first
  board. Street breakdowns list the hand under each distinct category and a hand strength
  filter matches either board.
- Breakdowns: Results per main blind and for Zoom, heads-up position rows, non-overlapping Stack Sizes
  ranges, "GG Network" as the room (also on the player button and in the player dialog).

### Sites and import

- Fixed partypoker imports that treated multiple hands as one when the file used Windows line endings.
- **Six cash hand formats** cover GGPoker, PokerStars, 888poker, WPN, Winamax and
  partypoker. Format support does not grant permission to import. The welcome and
  import screens warn against importing hands from GGPoker tables or PokerCraft,
  sharing GGPoker hands or running Mimir Poker alongside the client.
  See the [room restrictions](README.md#using-mimir-poker-with-ggpoker).
- **Import from Hand2Note 4** in one click: Mimir Poker reads the original hand texts from the Hand2Note
  database folder.
- Import hand histories exported from PokerTracker 4 and Holdem Manager 3 as files. For tournament results, add summary files from the poker room.
- **Auto-import**: watches hand history folders per site, imports finished hands as they are written,
  optionally archives imported files.
- Imports run as background jobs with progress, cancel and an optional date range.
- **One Import window.** Choose files, a folder or a Hand2Note 4 database, a workspace and a date range.
  The import continues in the background if you close the window. Progress stays visible in the sidebar.
- **Data › Damaged GG hands** lists excluded hands, the reason for each exclusion
  and the affected dates.
- **Repair damaged GG hands** (Data › Damaged GG hands, off by default): reads a GG cash hand
  that would be left out of every number repaired when the damage can be undone. A "Bet & Muck
  folds" line is read as a fold, and one damaged amount is read back from another record of it in
  the same hand (the header and the blind posts, a raise's size and total, a call and the amount
  to call, a "collected" line and the summary), only when exactly one such reading makes the
  hand's money add up. The original text stays intact. Changing the setting asks for a rebuild.
- **Clean copies.** When a valid copy replaces a damaged hand, its notes, tags and
  marks stay in place. The import result shows the number of replacements.
- **GGPoker tournament format.** The parser records the tournament ID, name, buy-in,
  bounty, speed, blind level, ante, stacks and results in chips and big blinds.
  Tournament hands stay separate from cash statistics.
- GGPoker tournaments whose title names a prize, not a price: a free "$10,000 Bounty Hunters
  Series Cash Drop" was counted as a $10,000 entry; the price now comes from the summary's
  Buy-in line when there is one. Hands of titles like "Daily Freeroll to $100K Weekly" no longer
  fail as "not No Limit Hold'em": "$100K" stays part of the name. GG summaries in yuan
  ("Buy-in: ¥5.12+¥0.88+¥5") are read as CNY instead of failing.
- **GGPoker tournament summaries.** The parser recognises summary files
  (buy-in, rake, players, prize pool, place, prize and re-entries) in uploads
  (also inside a zip next to the hands, whatever the file is called), and in watched folders. The progress line and the
  import result count them ("3 summaries"); a second copy of a summary is a duplicate, a
  summary that can't be read is an error, and the import date range does not skip them.
  Auto-import archives a stored summary to `<archive>/GGPoker/summaries/`. Unreported
  bounties stay unknown.
- **Tournament hands and summaries from PokerStars, 888poker, Winamax and partypoker**:
  their tournament hands import like GGPoker's (files, auto-import and Hand2Note 4), with the tournament's buy-in, rake and bounty part, currency, knockout, Spin & Go (Winamax Expresso,
  partypoker SPINS), speed, Double or Nothing (Winamax, partypoker) and Blast (888). What
  a hand says about results is kept too: PokerStars and Winamax "finished in Nth place / wins the
  tournament" lines with the prize, PokerStars bounty and rebuy / add-on lines, and partypoker
  prize and knockout lines. Summary files are
  read for PokerStars (every listed player's place and prize; your re-entries and bounties),
  888poker (rebuys and add-ons) and Winamax (prize and bounty). Tournament captions and ABI use
  the whole price (buy-in + rake + bounty part). Watched folders' tournament files of these rooms are read again once after the
  update (hands already stored are skipped). Omaha, Limit and play-money tournaments are still not
  imported; WPN tournaments come later. PokerStars, 888poker, Winamax and partypoker tournament
  hands used to fail as unreadable hands. Cash hands are unchanged.
- **Cash / Tournament on every screen**, as in Hand2Note: the filter bar and the player dialog
  have a Cash / Tournament select. Without a pick the screens show the type the player has more
  hands of. A switch keeps the player, dates and stakes and drops the picked session and the
  situation. Tournament reports read only tournament hands: amounts in chips as Hand2Note shows
  them (whole chips, "12k"; hand lists and stat details too), blinds without a cash limit
  ("125/250", "1.5k/3k"), Tournament Count and ChipEV/T, no Rake Paid, and ABI (average buy-in, from
  the hand headers; a header without a buy-in is left out, where Hand2Note counts it as 0) after
  Hands. Review keeps ChipEV per tournament among a session's stats. Results gets a
  Tournament breakdown in tournament mode (one row per tournament with its buy-in, place and net
  won; a row narrows the filter to it).
  Not built yet: the filter dialog's Tournaments tab, the Bustout / First Hand filters, and
  Hand2Note's other tournament reports (Tournaments (Buy-In), Tournaments (Type), Tournaments
  (Months), Tournaments (Place), Tournament Results, Tournament Level, Spin&Go Multiplier). The hero
  is now detected from tournament hands too (a tournament-only database has a hero); Mimir Poker's
  Extras screens stay cash-only.
- **Hero accounts**: several nicknames per database, detected automatically per site on import.
- The welcome screen offers 2,000 fictional hands. The website demo uses 20,000 fictional
  hands from the same generator. You can also import your own histories from Hand2Note
  or drop `.txt` or `.zip` files anywhere in the app.

### Hands

- **The Hands tab reads like a mail client**: a narrow list of the filter's hands on the left, two
  lines each (your cards, position, the board you saw and the result in bb; under it your line street
  by street and the result in money), and the selected hand always open on the right: the result
  first, then each street in words ("call · raise 4.5 · 3-bet 14") with its pot, the players and
  your note. Table shows the replayer in the same place. ↑ / ↓ move through the list, M marks, T
  switches text and table, ← / → step the replayer. The list scrolls on through every hand (Back to
  top, no pages) and sorts by date, biggest losses or wins, unluckiest all-ins or best starting
  hands. Hands you only folded before the flop are one quiet line. On a narrow window the list folds
  into "‹ 3 of 224,620 ›" above the hand.
- **One number form**: money "-$0.15", a zero result plain "0" (not a red loss), EV diff. only on
  hands with an all-in, stakes "NL2", dates as in the rest of the app; actions in words, not
  letters, so there is no legend to learn.
- Hand tables (the Stats detail, the player page) keep a dense, virtualised grid with a docked hand
  panel (the result first), quick replay, a row menu and keyboard navigation.
- **Replayer**: a table that scales with the window, no spoilers before showdown, an action log and
  step controls.
- **Hand export**: copy a hand history, or export the filtered or marked hands as `.txt`.
- **Share a hand** hides all names by default. The viewer reads the hand from the URL
  fragment and still supports older query links. Anyone with the link can decode it.

### Extras (legacy)

Open Holdem Manager's first screens with their own stats engine, kept for reference: no rail link
(they open by URL) and a legacy notice on each. Their numbers can differ from the Stats tab, which
matches Hand2Note.

- **Compare**: periods, you vs the population, or one workspace vs another.
- **Population** and **Players**: pool stats, player types, player profiles and identities (one
  person across several nicknames).
- **Stats** keeps the leak summary and drift panels; **Cash Drop** shows hero and field stats in
  GGPoker Cash Drop pots.

### Fixes and data safety

- **Stat popups open in tournament mode.** Clicking a stat on the Stats tab with Tournament
  selected showed an error instead of the popup; it now opens with the tournament hands' numbers.
- **Tournament hands show their bets.** In the hands list, the hand panel and the replayer a GGPoker
  or PokerStars tournament hand showed only its folds: no antes, blinds, bets, calls or raises, and
  every pot was 0. Chip amounts ("raises 1,557 to 2,332") are now read, and so are PokerStars euro
  cash tables. Stats and results were not affected; cash hands look the same as before.
- **No more stakes like "NL $124".** A hand whose blind post GG damaged (e.g. "posts small blind
  $0.62" at $0.02/$0.05) was labelled, filtered and listed in Results at a stake no table has. It
  now stays at its table's stakes; its bb values still use the posted blind, as Hand2Note's do.
  Hand2Note groups Results by that posted blind (not checked on these hands).
- **A hand stored in several workspaces keeps each copy's own blinds after a rebuild.** When the
  same hand was imported into two workspaces from different downloads (one with a damaged blind
  post, one clean), a rebuild gave both rows the stakes and big blind of one copy, so in the other
  workspace the hand could be grouped under another big blind and its bb amounts converted back
  to dollars with it. Each row now gets its own text's values (part of the stat version 34
  rebuild).
- **Avg. Tables shows "--" for fast-fold hands.** Rush & Cash and Zoom give every hand a new table
  name, so the count was the hands started every 90 seconds (16 "tables" on Rush & Cash). Rows and
  sessions with fast-fold hands now show "--", and the hover says why. Hand2Note's rule counts the
  table names (not checked against Hand2Note on fast-fold hands).
- The filter bar shows a note icon ("Open Notes") when the player has notes (for an alias of one
  person, when any of its players has); it opens that player's notes, as in Hand2Note.
- A "New hands" button in the header lights up when auto-import added hands the screen lacks and
  refreshes it.
- Reviewed 25 data-safety and money issues raised in the
  [community fork](https://github.com/uhayate/open-holdem-manager).
  Changes cover clean shutdown, recovery, transactional import and rebuild,
  and all-in EV in packaged builds.
- Workspaces no longer see each other's data in any query.
- Corrupted stakes in a hand header are recovered from the hand's actions.
- 888poker hand splitting, Winamax euro encoding and partypoker footers fixed.
- **Money across rooms.** The parsers account for multiple blind posts and straddles,
  distinguish side-pot awards from returns and check for duplicate payments.
  An unmatched amount in an 888poker award is removed only when the known cards
  prove the recipient lost every contested pot. See the [payment rules](docs/specs/H2N-COMPATIBLE-STATS.md#73-returned-bet-and-collected-amounts).
  Table stakes follow the room's limit. Values in bb use the hand's main blind.
- **PokerStars pound tables** (£ / GBP headers) are imported; they used to fail as unreadable
  hands. Their rake follows PokerStars' GBP rake table.
- **Rake Paid** and **Rake Paid, bb/100** in the reports and Review include the jackpot fee, as
  Hand2Note's Rake Paid does (everything the site kept).
- **PokerStars pots in the stat detail's hand list are net of the rake** taken by each street
  (PokerStars' rake table), as Hand2Note shows them: a $0.02/$0.05 turn pot of 15 bb reads 14.
- **The Cashout badge** shows only when a player's cash-out amount is not 0 ("Chooses to EV
  Cashout" alone or "Receives Cashout ($0)" is a normal hand), and "(EV cashout)" next to a result
  only for the player who cashed out (GGPoker and PokerStars).

### Performance

- DuckDB memory is capped (2 GB by default; `OHM_DUCKDB_MEMORY_LIMIT` and `OHM_DUCKDB_THREADS`
  override it).
- At most two heavy computations run at once (`OHM_MAX_HEAVY`).
- Reports, stat details and other caches extend with newly imported hands instead of starting
  over, and are bounded by size.
- The Graph tab sends only the points it draws (about 1,000, with the highs and lows of every line kept); imports and rebuilds stream hands instead of holding
  them all in memory.
- Screens load lazily; heavy screens refresh once after an auto-import tick, when you look at them.

- The import pool uses multiple cores. Stored facts let reports and popups
  reuse decisions computed during import. For repeatable local measurements,
  see the [benchmark guide](backend/bench/README.md).
- Window state and column layouts persist between launches.

### Desktop, releases and privacy

- **Linux AppImage** alongside the macOS and Windows builds.
- **Intel Macs:** an Intel build (`Mimir-Poker-x64.dmg`) next to the Apple Silicon one
  (`Mimir-Poker-arm64.dmg`).
- Updated Electron from 33 to 45 and applied security updates to the packaging, lint and
  backend dependencies, including tar, semver, minimatch and opentelemetry-api.
- For developers, `make dev` and `make electron-dev` check ports 4242 and 4243 before startup.
  If either is busy, `scripts/dev.mjs` reports the conflict and leaves the listener running.
- Desktop update checks are manual. Release notes display as text. The app opens GitHub
  Releases in your browser and leaves downloading and installation to you.
- The desktop API requires a session key, IPC checks the caller and the app restricts
  navigation. CI runs tests on the build commit before building a draft.
- Release builds are pinned and hash-locked, attested with Sigstore build provenance and published
  with `SHA256SUMS.txt`; releases are drafted by CI and published by hand.
- Licensed under **AGPL-3.0-only**; [SECURITY.md](SECURITY.md) explains how to report a vulnerability.
- [NOTICE](NOTICE) lists the third-party components a build bundles and their licenses; the app
  ships it with its LICENSE and THIRD-PARTY-LICENSES.txt, the full license texts of everything that
  build contains (written during the build; a component without a license text stops the release).
- See the README for network behavior and poker room restrictions.
- **Feedback** starts with diagnostics off. Optional diagnostics use error codes and
  known screens. Review the preview before submitting. Omit confidential information.

## Earlier versions

v0.0.1 to v0.0.10 (February 2026): GGPoker Rush & Cash import, the Stats page, the
results graph, the hand browser and the Electron app with auto-updates. See the
[GitHub releases](https://github.com/tonysafonov/mimir-poker/releases).
