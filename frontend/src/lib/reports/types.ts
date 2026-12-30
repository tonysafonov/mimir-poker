/**
 * Reports contract (frontend ↔ backend). Hand2Note's Reports screen: a row of pages; each page
 * adds filter steps to the chain it inherited. Every Reports endpoint takes the **full chain**
 * (inherited steps + the page's own steps, in order) and the player the dashboard reports on.
 *
 * Backend: `backend/app/reports/` (POST endpoints under /api/reports/*, JSON bodies).
 * Plain steps narrow the hand set in SQL. Spot steps (`row`, `next`, `faced`) move the page's
 * "hit point" (the decision the page is about) and are evaluated per hand with the same H2N
 * matcher as the General screen, so the same spot gives the same numbers on both screens.
 *
 * Session type (`ReportQuery.session_type`, lib/players/types.ts): a dashboard reads cash or
 * tournament hands. Tournament stats include `tournaments` (distinct events), `chipev_t`
 * (EV chips won per tournament, format 'ratio') and `abi` (average known buy-in, format 'bb',
 * sample `abi_n`). These appear on the Stats tab and in the `tournaments` split. Tournament
 * money at the table is shown in chips and rake is omitted. See docs/specs/REPORT-COLUMNS.md.
 */
import type { VarianceStats } from '../api';
import type { SessionType } from '../players/types';

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
/** SBHU / BBHU: the heads-up blinds ("Small Blind, Heads-up"), rows of the Positions split; SB / BB are the blinds of hands with 3+ players. */
export type Pos = 'EP' | 'MP' | 'CO' | 'BTN' | 'SB' | 'BB' | 'SBHU' | 'BBHU';

/** One filter step. `label` is the chip / page-title text; the backend fills it on steps it returns. */
export type Step = { label?: string } & (
  // ── plain steps (any order, narrow the hand set) ──
  | { k: 'pos'; v: Pos[] } // hero's 6-max position group (h2n_pos)
  | { k: 'stakes'; v: string[] } // hands.stakes values as stored, e.g. "$0.05/$0.10"
  | { k: 'mode'; v: 'fast' | 'regular' } // fast-fold (Rush & Cash / Zoom) vs regular tables
  | { k: 'tsize'; v: number[] } // table size (max seats), e.g. [6]
  | { k: 'date'; from?: string; to?: string; last_session?: boolean } // ISO dates (inclusive local days, shifted by
  //   the day start hour) or local datetimes ("2026-10-27T23:05:00": exact); last_session = the player's latest session
  | { k: 'hour'; v: number[] } // local start hour 0-23 (Hour of Day rows; the Session tab's Time of a Day range)
  // Calendar rows and their filters use the local date adjusted by the day start hour.
  | { k: 'dow'; v: number[] } // ISO 1 = Monday ... 7 = Sunday
  | { k: 'month'; v: number[]; year?: number } // 1-12, optionally limited to one year
  | { k: 'year'; v: number[] }
  | { k: 'room'; v: number[] } // hands.site_id (a Poker Rooms split row, or the filter dialog's Room; backend sites table)
  // hero starting stack in bb as Hand2Note counts it (rounded toward zero: 200.1 bb is 200,
  // backend chain.h2n_stack_bb). `incl` (the filter dialog's Stack From / To): both ends included with
  // a 1e-6 tolerance, as Hand2Note does. Without it [lo, hi):
  // the Stack Sizes rows, whose half-open buckets count a hand at 40 / 80 / ... bb in one row only
  // (Hand2Note counts it in both: a deliberate difference, backend split.STACK_RANGES)
  | { k: 'stack'; lo: number; hi: number | null; incl?: boolean }
  | { k: 'game'; stakes: string; bb?: number; mode: string; tsize: number | null } // a Results row (mode: 'fast' | 'regular'); cash rows: stakes '' and bb = the main blind, chip levels: stakes
  | { k: 'cells'; v: string[] } // preflop hand classes, e.g. "AKs", "QQ", "T9o"
  | { k: 'known' } // the player's hole cards are known (Hand Strength tab: Cards are known)
  | { k: 'reached'; street: 'flop' | 'turn' | 'river' } // the player saw this street (General tab: Went to {street}; chip "Saw Flop")
  | { k: 'lastact'; street: Street } // the player's last action was on this street (General tab: Last Action Street;
  //   chip "Last Action Flop"); preflop also takes a won hand without any action that ended preflop (a walk)
  | { k: 'wonbb'; lo: number; hi: number | null } // |amount won or lost| in bb within [lo, hi], both ends included
  //   (General tab Result: Amount Won or Lost (bbs); hi null = no upper end)
  // a hand-result flag of the player: the page a clicked WTSD / Won Hand stat opens (chip and page "Went to
  //   Showdown" / "Won Hand", lib/reports/result-step.ts). Its hit is the hand end: the page gets
  //   the plain recipe with Average Pot Size (the final pots), Hand Strength opens on the river
  | { k: 'result'; v: ResultFlag }
  | { k: 'hv'; street: Street; cats: string[] } // hand-value category keys ('other' too); flop/turn/river only
  | { k: 'allin'; street: Street } // Hand2Note's All-in Preflop / Flop / Turn / River filter: the player's first
  //   action that left at most 1.5 bb of the effective stack behind was on this street
  //   (hand_players.h2n_allin_street). Gives the page the `allin` recipe (SpotKind) when the chain's other
  //   steps are hand-start filters; Next Actions has no rows under it
  // M5 (Sessions): plain steps a Sessions page adds
  | { k: 'session'; start: string; end: string } // played_at in [start, end], local naive ISO datetimes
  //   (played_at: the hand start on the computer's clock, every room converted, backend app/clock.py)
  //   ("2026-10-17T20:10:05"); end = the session's LAST hand start (not the +180 s estimate)
  | { k: 'table'; v: string[] } // hands.table_name values
  | { k: 'tourn'; v: number[] } // hands.tournament_id values (a Tournaments row)
  | { k: 'with'; player_id: number; player_ids?: number[] } // hands where this player (any of `player_ids`,
  //   an alias's players) was dealt in (Sessions: villain pages use the reporting player or alias)
  // Spot tree, clean views, tournament formats (backend chain.py: RaiserStep ... VsStep). Not checked
  //   against Hand2Note: chosen. Each is a plain step with no stat set of its own.
  | { k: 'raiser'; v: Pos[] } // the first raiser in front of the player's first preflop action sat here (`pos` names:
  //   SB / BB with 3+ players, SBHU / BBHU heads-up); no hand when nobody raised in front of him
  | { k: 'covering'; v: CoveringSide } // stacks against the first raise by another player he faced preflop, in front
  //   of his first action or after it (a 3-bet of his open); equal stacks and no such raise match neither
  | {
    k: 'pot'; v: PotType[]; // how his preflop ended: each of his hands has one type, so the types add up to his hands
    role?: PotRole; // the last raiser or a caller in a raised pot
    place?: PotPlace; // acts last (ip), first (oop) or between them on the flop
    players?: PotPlayers; // two left on the flop, or three and more
    opp?: Pos[]; // the one opponent's position when two are left (`pos` names)
  } // role, place, players and opp each hold only on a hand that reached a flop
  | { k: 'noallin' } // the player himself was never almost all-in, on any street (the `allin` step's rule, negated). It
  //   selects on how the hand went: it takes out only hands he put his chips in, so a Fold to 3-Bet under it reads
  //   higher than the stat. Show it as a second named number, never in place of a stat. Not an all-in page
  //   (`hasAllinStep` stays false: Next Actions keeps its rows)
  | { k: 'nohu' } // three or more players seated (`tsize` can't say this: a heads-up hand can be on a 6-max table)
  | { k: 'bounty'; v: BountyKind } // tournament hands by whether a source says it has bounties; `no_bounty` = any other
  //   tournament, not only freezeouts; no cash hand matches either
  | { k: 'vs'; v: VsKind } // cash hands by who else was dealt in: `fish` at least one opponent is Fish, `regs` every
  //   opponent is Reg, each opponent's class read as the Field reads it (backend app/player_markers.py: a mark set by
  //   hand, else the Fish / Reg rules, else the reg rule; FIELD.md §3.2); a No type opponent with no Fish matches
  //   neither, no tournament hand matches. Known at hand start, so it doesn't select on how the hand went
  // the player's line on one street (backend chain.py StreetLineStep; docs/specs/MODERN-UI.md "Spots" › "Lines").
  //   `v`: display keys (lib/spots/lines.ts; backend app/h2n/lines.py display_line), one of them matches:
  //   your actions uppercase X B C R F, the opponents' group between them lowercase (its strongest action),
  //   `m` first when a postflop street started with 3+ players ("mXbC"; never preflop: a 422 there); 'A' postflop
  //   in the hand without a decision (all in),
  //   'none' a preflop walk; a trailing `*` = every line starting so ("xB*", the first-decision group, and
  //   "Other lines" lists its merged keys). Matched against the stored canonical column hand_players.line_<street>,
  //   so a notation change needs no rebuild; NULL rows (before the rebuild) match nothing. Plain: the hit stays at
  //   the hand start (it selects on how the hand went, like `result`). Not in LOCAL_STEP_KINDS: links, saved spots
  //   and spot files keep it. In a filter its streets come in order without a gap, from the anchor's first line
  //   street (preflop after a hand-start `faced`, flop after `pot`); lib/modern/filter.ts keeps that.
  //   Not checked against Hand2Note: our own.
  | { k: 'sline'; street: Street; v: string[] }
  // ── spot steps (order matters; each moves the hit point) ──
  // a named quick filter (General row key, e.g. "P01" = Open Raise). `grp`: set by the chain
  //   composition (steps.ts groupQuickRows) on a page's quick filters when it has two or more;
  //   consecutive rows with the same `grp` are checked together, as Hand2Note checks several Quick Filters (backend chain.py
  //   row_group_code: every row needs its opportunity, a case when all were taken, an opportunity
  //   when the rows on streets before the deepest were taken). Never stored in a page's own steps.
  | { k: 'row'; key: string; grp?: number }
  | { k: 'next'; street: Street; a: NextAction } // a Next Actions row after the current hit point
  | { k: 'faced'; street: Street; a: FacedAction } // a Faced Next row after the current hit point
  | { k: 'betsize'; bucket: string } // a Bet Sizing bucket of the current hit action
  // M8: a custom action line (line builder / filter-dialog Actions tab). `dsl` is the H2N
  //   matcher row notation (backend/app/h2n/matcher.py docstring), e.g.
  //   "pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R". Evaluated per hand like `row` (same
  //   matcher → the hit point moves to the line's last filter action, so Next Actions etc. work
  //   after it). Invalid notation → 422 with a readable `detail`. Built by lib/lines (never typed).
  | { k: 'line'; dsl: string }
);

/** A result step can filter raw showdowns, WTSD-qualified showdowns, or any win. */
export type ResultFlag = 'went_to_showdown' | 'postflop_showdown' | 'won_hand';

/** A `covering` step's side: he has more chips than the raiser, or fewer. */
export type CoveringSide = 'covers' | 'covered';
/** A `pot` step's type. Hands the player wasn't in at the end of preflop are in none of them. */
export type PotType = 'no_flop' | 'limped' | 'single_raised' | 'three_bet' | 'four_bet_plus';
export type PotRole = 'raiser' | 'caller';
export type PotPlace = 'ip' | 'oop' | 'middle';
export type PotPlayers = 'heads_up' | 'multiway';
/** A `bounty` step's side. */
export type BountyKind = 'bounty' | 'no_bounty';
/** A `vs` step's table composition. */
export type VsKind = 'regs' | 'fish';

// ── Next Actions / Faced Next keys ──
// Every key below is stored in saved chains and sent to the backend: never rename, add or drop one.
// The groups are listed in display order (the order of the rows on the Next Actions / Faced Next
// tabs), and so are the keys inside each group.

/** The player's answer to a raise. */
type NextVsRaise = 'fold_vs_raise' | 'call_vs_raise' | 'raise_vs_raise';
/** The player's answer to a bet. */
type NextVsBet = 'fold_vs_bet' | 'call_vs_bet' | 'raise_vs_bet';
/**
 * The player's answer to a limp in front of their first preflop decision (the big blind's option
 * included); hand start only.
 */
type NextVsLimp = 'fold_vs_call' | 'call_vs_call' | 'raise_vs_call' | 'check_vs_call' | 'bet_vs_call';
/** Plain actions with nothing to answer (unopened pots) or without a qualifier. */
type NextPlain = 'check' | 'bet' | 'fold' | 'call' | 'raise';
/** The player's next decision after their own limp. */
type NextAfterLimp = 'limp_fold' | 'limp_call' | 'limp_raise';

// The original *_vs_call keys above stay readable for saved filters.
type LimpResponse = 'fold_vs_limp' | 'call_vs_limp' | 'raise_vs_limp'
  | 'check_vs_bb_limp' | 'raise_vs_bb_limp' | 'check_vs_sb_complete' | 'raise_vs_sb_complete';

/** A Next Actions row: the player's next decision after the page's hit point. */
export type NextAction = NextVsRaise | NextVsBet | NextVsLimp | NextPlain | NextAfterLimp | LimpResponse;

/** What the player faced next after the hit point. */
type FacedAfterHit =
  | 'all_fold' | 'villain_bet' | 'villain_raise' | 'villain_squeeze' | 'villains_check'
  | 'one_call' | 'two_calls' | 'three_calls' | 'four_plus_calls'
  | 'villain_3bet' | 'villain_open_4bet' | 'villain_limp_call' | 'villain_limp_raise' | 'villain_open_call';
/**
 * The situation at the player's first preflop action (one per hand, captions without a street).
 * A page opened from one of these has no Faced Next rows.
 */
type FacedAtStart =
  | 'unopened' | 'one_limp' | 'two_plus_limps' | 'posted_blind' | 'open_raise' | 'open_raise_3bet'
  | 'raise_and_call' | 'raise_and_calls' | 'open_raise_allin' | 'limp_and_raise' | 'open_complete';

/** A Faced Next row (25 keys): after-hit situations first, hand-start situations last. */
export type FacedAction = FacedAfterHit | FacedAtStart;

export interface ReportQuery {
  workspace_id: number;
  /** Player the dashboard reports on; omitted = the active hero (resolved by the backend). */
  player_id?: number;
  /** An alias the dashboard reports on instead (lib/players/types.ts; wins over player_id). */
  alias_id?: number;
  /** An unnamed multi-select of players instead (lib/players/types.ts `players`; alias_id wins). */
  player_ids?: number[];
  /** Session type (lib/players/types.ts `SessionType`); absent = cash. */
  session_type?: SessionType;
  chain: Step[];
}

// ── POST /api/reports/split ─────────────────────────────────────────────────────────────────

export type SplitType =
  | 'results' | 'positions' | 'next_actions' | 'faced_next' | 'bet_sizing'
  | 'stack_sizes' | 'hour_of_day' | 'table_size'
  // Hand2Note's Room, Day of Week, Month of Year, Month and Year reports:
  // rooms in the order Hand2Note lists them, row filter { k: 'room', v: [site id] }; Day of Week
  // Sunday first, row filter { k: 'dow' }; Month of Year by number, { k: 'month' }; Month "2025 March",
  // { k: 'month', v: [m], year }; Year, { k: 'year' }.
  | 'rooms' | 'day_of_week' | 'month_of_year' | 'month' | 'year'
  // Mimir Poker's 12 preflop groups (docs/specs/PREFLOP-GROUPS.md). Each known hand occurs once.
  // The cells filter intersects the group's classes with any existing range in the chain.
  | 'preflop_category'
  // Hand2Note's Sessions report: one row per session of the target (the Sessions list's sessions) with a case
  // hand, chronological; caption as Hand2Note writes a session ("2025 March 5, Wednesday 20:10, 1h 23m"); row filter
  // { k: 'session', start, end } (the Sessions list's row filter); Duration = the whole session's, as Hand2Note
  | 'sessions'
  // Hand2Note's Flop Hand / Turn Hand / River Hand reports: one row per hand-value category of the player on
  // that street (rows with no hand dropped, Other last); row filter = { k: 'hv', street, cats: [key] };
  // a row's Opp-s to hit = the page's hands with a value on that street
  | 'flop_hand' | 'turn_hand' | 'river_hand'
  // Mimir Poker's own (Results' Format breakdown, no Hand2Note split): rows 'fast' ("Fast fold": GG Rush & Cash,
  // PokerStars Zoom, hands.game_mode 'Fast Fold') and 'regular' ("Regular"); row filter { k: 'mode', v }
  | 'format'
  // M5 (Sessions lower tabs)
  | 'tables' // one row per hands.table_name; row filter = { k: 'table', v: [name] }
  | 'players' // one row per opponent dealt in, every one, by name (ordinal); values are the OPPONENT's (see SplitRow.player)
  // Hand2Note's Tournaments report ("ID #"): a tournament session's page 0 tab and a Reports split.
  // Not built: the row's right-click "Show Tournament Summary" (rows carry no site_id, which
  // GET /api/tournaments/{site}/{id}/summary needs) and the other tournament reports
  // (Tournaments (Buy-In / Type / Months / Place), Tournament Results, Tournament Level,
  // Spin&Go Multiplier)
  | 'tournaments'; // one row per hands.tournament_id, by id; row filter = { k: 'tourn', v: [id] }

/**
 * How a value is shown: Hand2Note's stat units (lib/reports/format-value.ts). Winnings columns
 * (`winnings`) are coloured > 0 positive, anything else (0, "--") negative.
 */
export type ValueFormat =
  | 'count' // Count units (Hands, Opp-s to hit): a whole number, shortened "1.2k"
  | 'pct' // Percents: one decimal inside (-10, 10), "100" for 100, "--" at sample 0
  | 'money' // currency: "$" then cents rounded and shortened, "$-801.1", "$1047", "$12.3k"
  | 'bb' // Blinds: 2 decimals, shortened like money without the symbol, "1435", "20.1k"
  | 'bb100' // bb/100: 2 decimals inside (-1, 1), 1 inside (-10, 10), else whole + shortened
  | 'bbh' // bb/hand: the bb/100 rule
  | 'ratio' // unit-less number (None units: Ag., Hits per 1000, Avg. Tables): the percent precision rule;
  // an Ag. of bets / 0 calls is +infinity, sent as Number.MAX_VALUE and shown "∞" (0 / 0 is null, "--")
  | 'duration' // seconds, shown "2h 13m" / "13m"
  | 'rate' // hands / h: Count units (a whole number, shortened)
  | 'chips'; // a tournament target's money stats (Won, Won EV, EV diff.; Hand2Note's chips unit): the Count rule, "12k", "-801

/**
 * Split columns follow the rows (backend app/reports/stat_sets.py):
 * every row has the report category of the page it opens (chain + row step); the columns are the
 * available stats in recipe order (stable priority for mixed recipes), kept only where every
 * non-fold row has them. A row shows only its own set (as Hand2Note 4.1.261 does): `null` ("--") in the other columns, e.g. a fold row's Won EV. The Summary fills only
 * the columns every row shows (fold rows included), the rest are absent. Column ids are
 * the stat ids listed at `SpotStat` (the same registry as the Stats tab). A next-action column's
 * `abbrev` is the bare action name ("Bet"), `caption` "<name> Next" (Hand2Note's hover title).
 */
export interface SplitColumn {
  currency?: string | null;
  id: string;
  caption: string; // full caption (header tooltip, column picker)
  abbrev?: string; // short header text
  format: ValueFormat;
  winnings?: boolean; // coloured money-style (> 0 pos, <= 0 neg)
  /**
   * Key in `SplitRow.values` (and `summary`) holding this column's sample size, for small-sample
   * dimming. Either another column id ("hands") or an extra sample-only key the backend adds to
   * `values` ("vpip_opps", "stat_value_opps", "sd_hands", ...); sample keys are not columns.
   */
  sample?: string;
}

export interface SplitRow {
  key: string;
  caption: string; // row name = next page title (named spot when the chain has one)
  filter: Step; // appended to the next page's inherited chain when the row is clicked
  // Stat values by id, their sample keys, and `avg_tables_fast_fold` = 1 when avg_tables is null
  // because the row's hands include fast-fold hands (a new table name every hand: no table count;
  // backend app/sessions_h2n.py, lib/reports/no-tables.ts)
  values: Record<string, number | null>;
  /**
   * Lower tab to select on the page this row opens (Hand2Note: Faced Next after a hero action,
   * else Next Actions). Only Next Actions, Faced Next and Positions rows carry it; without it a new
   * page opens on Hands and a reused page keeps its tab (Bet Sizing rows, plain splits).
   */
  open_tab?: 'next_actions' | 'faced_next';
  /**
   * `players` split only: the opponent of the row. The page this row opens reports on that
   * player (`player_id` = this id) with the parent chain + `filter` ({ k: 'with', player_id:
   * <the reporting player> }), so its numbers are the opponent's in hands against hero.
   * `reg`: the player's class (backend app/player_markers.py `resolve_class`: a mark set by hand,
   * else the Fish / Reg rules, else the reg rule; docs/specs/FIELD.md §3.2) as a flag, always the
   * same class as `cohort`: true Reg, false Fish, null No type; absent from an older backend (one
   * before the classes sent the reg rule's verdict here).
   */
  player?: {
    id: number;
    username: string;
    reg?: boolean | null;
    /** The player's class as the Field counts it (docs/specs/FIELD.md §3.2, §14.5); absent from an older backend. */
    cohort?: import('../opponents/types').TypeCohort;
    /** That class as drawn (Fish / Reg); null = No type; absent from an older backend. */
    marker?: import('../opponents/types').MarkerRef | null;
    /** Where the class came from (set by hand / the user's Fish or Reg rule / the reg rule's verdict); null for No type. */
    marker_source?: import('../opponents/types').MarkerSource | null;
    /** His dated notes, newest shortened (FIELD.md §14.4); absent from an older backend. */
    note?: import('../opponents/types').NoteSummary | null;
  };
  /**
   * Plain split rows with at least 2 hands (results, positions, stack sizes, hour, table size,
   * rooms, calendar, hand group, sessions, Flop / Turn / River hand): the row's bb/100 with its 95%
   * interval, by the results graph's rule (backend split.row_variance: sample SD of won bb per
   * hand, bb/100 ± 1.96 × SD × 100 / √n), centred on the row's Win Rate. Mimir Poker's own, for
   * Results' interval bars; no Hand2Note column. Absent on the other split types, under 2 hands,
   * and in responses recorded before the field (the landing demo): a screen draws no bar then.
   */
  variance?: VarianceStats;
  /**
   * Plain split rows (not the Flop / Turn / River hand splits): the rows' rake and jackpot fee apart,
   * in money and in bb (backend split._money_by_key; the stats' Rake Paid adds the two). Mimir
   * Poker's own, for Results' Rake, Rake bb/100, Jackpot fee and Won before rake columns. Absent in
   * responses recorded before the field.
   */
  money?: { rake: number | null; rake_bb: number; jackpot: number | null; jackpot_bb: number };
}

export interface SplitResponse {
  currency?: string | null;
  type: SplitType;
  entry_header: string; // first column header, e.g. "Position", "Next Actions"
  columns: SplitColumn[];
  rows: SplitRow[]; // default order; empty = "No results yet"
  // (Bet Sizing without a hit action, Faced Next on a page opened from a hand-start Faced Next row,
  // rows without a case are dropped)
  // Only with multiple rows. Stack Sizes counts each hand once in the summary.
  summary: Record<string, number | null> | null;
  // Hits per 1000 base: the hands the page's reports read (every page filter passed, a spot step
  // on its opportunity, as Hand2Note counts the report's total hands); every hand on the first page
  total_hands: number;
}

export interface SplitQuery extends ReportQuery {
  type: SplitType;
}

// ── POST /api/reports/spot ─ page summary + Stats upper tab ("smart reports") ─────────────
// For several players (`player_ids`) the overview omits the hourly rates. The combined
// sample has no shared duration, hands_h, ev_h or avg_tables.
// Without `recipe` the stats follow the chain's report category (`kind`). The server
// sends up to three headline groups and a grid. A named recipe fixes the page category
// and disables click-through. See docs/specs/REPORT-COLUMNS.md for the column groups.
// Stat ids (one registry for the Stats tab and the split columns):
//   hands, opps (Opp-s to hit), hits1000 (cases / the page's hands x 1000; behind a spot step its
//   opportunity hands), stat_value (cases / opps),
//   vpip, pfr, threebet, ag (Ag.: the hand-start default report of the Default kind (not a session /
//   table / session-Players page or row; a lower report row only for cash): VPIP bets + raises / calls
//   where a raise or bet was possible, every street; every other report: as Hand2Note counts it, flop
//   / turn / river bet-or-raise hands / call hands, H2N-COMPATIBLE-STATS.md "Ag."; x / 0 = ∞), wtsd / wwsf (cases with a flop action), wsd (their showdowns), won_hand (winners / cases),
//   won, won_bb, won_ev, won_ev_bb, bb100, ev_bb100, won_nsd_bb100 (non-showdown won bb / every
//   case x 100), ev_h (Won EV / played hours), hands_h (hands / played time, as the Sessions
//   count it: backend app/sessions_h2n.py), duration (one span: first hand start to the last
//   hand's end, the same file), avg_tables (a whole number, cut toward zero, as Hand2Note shows it), rake, rake_bb100,
//   rakeback (money: rake x the account's Configuration › Rakeback percent / 100, in the cash default
//   recipe; the Stats tab drops it while no percent is set; split rows of an alias whose
//   accounts have different percents: null), bonus (money: Configuration › Bonuses of the target's
//   accounts dated from the first to the last hand's day; unlike Hand2Note, which counts every
//   bonus whatever its date (backend reports/views.py docstring); Stats tab only, dropped while no
//   bonus is entered), dispersion (population sigma of won bb: 1 case = 0), avg_pot (the pot at the hit action, bb),
//   ev_diff (Won - Won EV), won_from_user (what the reported player won from the user, the active
//   hero, in the hand currency: Hand2Note's rule, backend app/money.py winnings_by_opponent), ap_bbs,
//   ap_bbh, ap_weak (cases with a weak hand value on the hit street; postflop categories only,
//   4.1.261), ap_vs_user (hit actions vs. the user: never on the user's own pages; every Action
//   Profit is the action's profit in money kept to the cent, whole chips in a tournament, then
//   divided by the main blind: backend reports/spots.py report_ap),
//   call_profit / raise_profit / check_profit / bet_profit (Action Profit over the opportunity
//   hands whose hit is that type), cbet_flop / barrel2_turn / barrel3 (the Reports rows
//   RC01-RC03 over the cases: Hand2Note's report stats, no first-raise condition, barrels after
//   a flop bet or raise; backend app/h2n/rows.py), four_bet_range (P01 x P13 cases / opps), and the next-action stats
//   `next:<street>:<NextAction>` / `faced:<street>:<FacedAction>` (% of the opportunities where
//   that action followed; clickable).

/**
 * Sessions can request the session, table or opponent category. Opening a tournament
 * row requests the overview for the selected tournament (backend reports/views.py).
 */
export type SpotRecipe = 'session' | 'table' | 'villain' | 'tournament';

export interface SpotQuery extends ReportQuery {
  recipe?: SpotRecipe;
}

/**
 * The recipe a page gets (its report category): `plain` = the cash default; `hand_value` = a hand
 * value filter on a later street and `allin` is an all-in step. Both compare actual and adjusted
 * results in big blinds and table units (docs/specs/REPORT-COLUMNS.md).
 * `hero_raise` (bets / raises), `hero_bet`, `hero_call`,
 * `hero_check`, `hero_fold`, `hero_mixed` (hero hits of several kinds, or hero and villain hits);
 * `villain` = a villain action of one kind; `session` / `table` / `opponent` = a session, table or
 * player filter at the hand start.
 */
export type SpotKind =
  | 'plain' | 'hand_value' | 'allin' | 'hero_raise' | 'hero_bet' | 'hero_call' | 'hero_check' | 'hero_fold'
  | 'hero_mixed' | 'villain' | 'session' | 'table' | 'opponent';

export interface SpotStat {
  currency?: string | null;
  id: string;
  caption: string;
  value: number | null;
  sample: number | null; // opportunities; drives StatValue's sample display / dimming
  format: ValueFormat;
  winnings?: boolean;
  /**
   * A step that opens the next page for this stat (clickable stats, as in Hand2Note;
   * the Stats tab underlines their captions); absent = not clickable. VPIP / PFR / 3Bet / CBet Flop /
   * 2nd Barrel Turn / 3rd Barrel: `row`; WTSD / Won Hand: `result`; next-action stats: `next` / `faced`.
   */
  filter?: Step;
  /** The headline group (main stat first) or the grid; lib/reports/stat-groups.ts lays them out. */
  group?: 'headline1' | 'headline2' | 'headline3' | 'grid';
  /** Hover text when it differs from the caption ("Villain Bet Next", "Went to Showdown"). */
  title?: string;
  /**
   * avg_tables only: true when its value is null because the hands include fast-fold hands (a new
   * table name every hand: no table count; backend app/sessions_h2n.py, lib/reports/no-tables.ts).
   */
  fast_fold?: boolean;
}

export interface SpotResponse {
  currency?: string | null;
  hands: number; // hands matching the chain (cases at the hit point)
  kind: SpotKind;
  hit_label: string | null; // e.g. "Continuation Bet"
  stats: SpotStat[];
  total_hands?: number; // every hand of the player (page 0's header count)
}

// ── POST /api/reports/preflop-range ─────────────────────────────────────────────────────────

export interface RangeCell {
  cls: string; // "AA", "AKs", "AKo" …
  hands: number;
  /**
   * Summed Action Profit of the class's case hands, bb ("Show Action Profit, bb/hand" shows
   * ap_bb / hands). A hand-start page has no hit action: 0. A villain-action hit is
   * scored by the player's next own action after it.
   */
  ap_bb: number;
  /**
   * 0 = no hands; 1-4: the class's hands per dealt combo vs. the mean of the classes with hands
   * (`reports.views.range_response`): 1 = under half the mean, 2 = half up to the mean,
   * 3 = the mean up to twice it, 4 = twice or more. A uniform range is all 3.
   */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface PreflopRangeResponse {
  total: number;
  cells: RangeCell[]; // all 169 classes
}

// ── POST /api/reports/hand-strength ─────────────────────────────────────────────────────────

// Request: a ReportQuery; the answer holds every postflop street.

export interface HandStrengthRow {
  key: string; // category key (same keys as hvColor / backend hand_value.py)
  label: string;
  /** The category's description: the row's tooltip (Hand2Note's name cell tooltip). */
  description: string;
  hands: number;
  pct: number; // hands x 100 / known, 0-100 (percent, not a fraction); 0 when known is 0
  /** Summed Action Profit of the category's hands, bb ("Action Profit, bb/hand" = ap_bb / hands). */
  ap_bb: number;
  weak: boolean;
}

/** One street of the Hand Strength tab (every category of the street, "Other" only with hands). */
export interface HandStrengthStreet {
  street: Exclude<Street, 'preflop'>;
  /** Known Hands: case hands with a hand value on that street (Other included). */
  known: number;
  /** Hands in weak-flagged categories. */
  weak: number;
  /** Weak = 100 x weak / known; null when known is 0 (the empty view shows "--"). */
  weak_pct: number | null;
  /** Some category has a non-zero Action Profit: the "Action Profit, bb/hand" column shows. */
  show_ap: boolean;
  rows: HandStrengthRow[];
}

export interface HandStrengthResponse {
  /** The street the page opens on: the chain's hit street, preflop / hand start -> flop. */
  street: Exclude<Street, 'preflop'>;
  /** Flop, turn, river (always all three, zero-hand streets included). */
  streets: HandStrengthStreet[];
}

// ── GET /api/reports/quick-filters ──────────────────────────────────────────────────────────

export interface QuickFilter {
  key: string; // General row key for `{ k: 'row', key }`
  label: string; // "Open Raise"
  group: 'preflop' | 'flop' | 'turn' | 'river';
  h2n: boolean; // one of the Quick Filters Hand2Note offers (false = our extra)
}

// ── Existing endpoints that also take the chain ─────────────────────────────────────────────
// GET /api/hands?…&chain=<url-encoded JSON Step[]>       (hand list for the Hands lower tab)
// GET /api/reports/graph?…&chain=<url-encoded JSON>     (Graph upper tab)
// The chain is the full chain; other filter params still work and are combined with AND.
// Both take `player_id` or `alias_id` (default: the active hero); the chain is resolved for that target.
// The graph then plots that player's results; the hand list keeps its usual hero columns,
// restricted to the chain's hands. An invalid chain is a 422.
