from pydantic import BaseModel, Field, StringConstraints
from datetime import datetime
from typing import Annotated, Literal, Optional


class ImportResult(BaseModel):
    imported: int
    duplicates: int
    errors: int
    error_details: list[str] = []
    # How many of `imported` are tournament hands (stored, kept out of the cash screens);
    # contract: frontend/src/lib/import/types.ts
    tournament_hands: int = 0
    # Tournament summary files stored / already stored (app/tournament_summaries.py)
    summaries: int = 0
    summary_duplicates: int = 0
    # Stored refused hands replaced by a clean copy of the same hand (not in `imported` or
    # `duplicates`; app/api/import_hands._clean_copy)
    replaced: int = 0


class Settings(BaseModel):
    hero_username: str
    hero_site: str


class GraphPoint(BaseModel):
    hand_number: int
    played_at: str = ""
    cumulative_bb: float
    cumulative_ev_bb: float = 0.0
    cumulative_rake_bb: float = 0.0
    cumulative_jackpot_bb: float = 0.0
    cumulative_showdown_bb: float = 0.0
    cumulative_nonshowdown_bb: float = 0.0
    cumulative_usd: float | None = 0.0
    cumulative_ev_usd: float | None = 0.0
    cumulative_rake_usd: float | None = 0.0
    cumulative_jackpot_usd: float | None = 0.0
    cumulative_showdown_usd: float | None = 0.0
    cumulative_nonshowdown_usd: float | None = 0.0
    # Won + rakeback (Rake Paid x the account's rate) + dated bonuses (api/reports.graph_series)
    cumulative_rakeback_bb: float = 0.0
    cumulative_rakeback_usd: float | None = 0.0


class VarianceStats(BaseModel):
    sd_bb: float  # per-hand standard deviation
    sd_bb100: float  # SD scaled to bb/100
    winrate_bb100: float
    ci_lower_bb100: float  # 95% CI lower bound
    ci_upper_bb100: float  # 95% CI upper bound
    n: int


class SessionMarker(BaseModel):
    start_hand: int
    end_hand: int
    start_time: str
    end_time: str


class GraphResponse(BaseModel):
    # The legacy *_usd fields hold this currency (tournaments: chips), null when mixed.
    currency: str | None = "USD"
    # The points the chart draws (at most `max_points`, default api/reports.GRAPH_MAX_POINTS =
    # 1000, always incl. the last hand); `hands` is the number of hands graphed. Sessions and
    # variance cover every hand.
    points: list[GraphPoint]
    sessions: list[SessionMarker] = []
    variance: VarianceStats | None = None
    hands: int = 0


class StatValue(BaseModel):
    value: float | None = None
    sample: int = 0


class PositionalStats(BaseModel):
    total: StatValue = StatValue()
    ep: StatValue = StatValue()
    mp: StatValue = StatValue()
    co: StatValue = StatValue()
    btn: StatValue = StatValue()
    sb: StatValue = StatValue()
    bb: StatValue = StatValue()


class HeroStats(BaseModel):
    hands: int = 0
    win_rate_bb100: float | None = None
    win_rate_ev_bb100: float | None = None

    # Preflop
    vpip: PositionalStats = PositionalStats()
    pfr: PositionalStats = PositionalStats()
    open_raise: PositionalStats = PositionalStats()
    three_bet: PositionalStats = PositionalStats()
    three_bet_ip: PositionalStats = PositionalStats()
    three_bet_oop: PositionalStats = PositionalStats()
    four_bet: PositionalStats = PositionalStats()
    five_bet: StatValue = StatValue()
    fold_to_3bet: PositionalStats = PositionalStats()
    fold_to_4bet: PositionalStats = PositionalStats()
    call_open_raise: PositionalStats = PositionalStats()
    limp: PositionalStats = PositionalStats()
    limp_fold: StatValue = StatValue()
    squeeze: StatValue = StatValue()
    four_bet_range: StatValue = StatValue()
    four_bet_fold: StatValue = StatValue()
    call_4bet: StatValue = StatValue()
    bb_defense: StatValue = StatValue()
    iso_raise: StatValue = StatValue()
    fold_to_squeeze: StatValue = StatValue()

    # Steal
    steal: PositionalStats = PositionalStats()
    fold_to_3bet_steal: PositionalStats = PositionalStats()
    four_bet_steal: PositionalStats = PositionalStats()
    four_bet_fold_steal: PositionalStats = PositionalStats()
    vs_steal_fold: PositionalStats = PositionalStats()
    vs_steal_call: PositionalStats = PositionalStats()
    vs_steal_3bet: PositionalStats = PositionalStats()

    # Postflop
    cbet_flop: PositionalStats = PositionalStats()
    cbet_turn: PositionalStats = PositionalStats()
    cbet_river: PositionalStats = PositionalStats()
    fold_to_cbet_flop: PositionalStats = PositionalStats()
    fold_to_cbet_turn: PositionalStats = PositionalStats()
    fold_to_cbet_river: PositionalStats = PositionalStats()
    donk_bet_flop: StatValue = StatValue()
    donk_bet_turn: StatValue = StatValue()
    donk_bet_river: StatValue = StatValue()

    # vs CBet Flop by pot type
    fold_cbet_flop_raised: StatValue = StatValue()
    call_cbet_flop_raised: StatValue = StatValue()
    raise_cbet_flop_raised: StatValue = StatValue()
    fold_cbet_flop_3bet: StatValue = StatValue()
    call_cbet_flop_3bet: StatValue = StatValue()
    raise_cbet_flop_3bet: StatValue = StatValue()

    # Aggression
    af_flop: StatValue = StatValue()
    af_turn: StatValue = StatValue()
    af_river: StatValue = StatValue()
    afq_flop: StatValue = StatValue()
    afq_turn: StatValue = StatValue()
    afq_river: StatValue = StatValue()

    # Missed cbet
    missed_cbet_flop: StatValue = StatValue()
    missed_cbet_flop_ip: StatValue = StatValue()
    missed_cbet_flop_oop: StatValue = StatValue()
    missed_cbet_fold_ip: StatValue = StatValue()
    missed_cbet_fold_oop: StatValue = StatValue()
    missed_cbet_turn: StatValue = StatValue()

    # vs Missed cbet
    vs_missed_cbet: StatValue = StatValue()
    vs_missed_cbet_bet_ip: StatValue = StatValue()
    vs_missed_cbet_check_fold_ip: StatValue = StatValue()
    vs_missed_cbet_bet_oop_turn: StatValue = StatValue()
    vs_missed_cbet_check_fold_oop: StatValue = StatValue()

    # Showdown
    wtsd: StatValue = StatValue()
    wsd: StatValue = StatValue()
    wwsf: StatValue = StatValue()


# ── Hand Browser Models ──────────────────────────────────────────────

class ActionItem(BaseModel):
    a: str            # R(aise), B(et), C(all), X(check), F(old)
    v: Optional[float] = None  # amount in BB, None for X/F
    h: bool = False   # is hero action
    p: Optional[str] = None  # player username (detail view only)
    ai: Optional[bool] = None  # is all-in (detail view only)
    w: Optional[int] = None  # amount in whole big blinds, half-even on the double amount / bb (hand list)
    # The amount as written, uncapped (hand detail / replayer; `v` is capped at the biggest stack left)
    f: Optional[float] = Field(None, exclude=True)


class HandListAction(BaseModel):
    """One action of a hand-list row. The list shows only these; who acted (`p`) and all-in
    (`ai`: all-in, drawn as a trailing quote) is a hand-detail field of ActionItem."""
    a: str
    v: Optional[float] = None
    h: bool = False
    ai: bool = False
    w: Optional[int] = None  # whole big blinds, half-even (as Hand2Note prints it); v is the 2-decimal bb


class TagRef(BaseModel):
    """A tag on a marked hand (frontend/src/lib/marked/types.ts)."""
    id: int
    name: str
    color: str


class HandValueRef(BaseModel):
    """Hand list's Hand Value cell (api/hands.py `_hand_value_ref`)."""
    label: str
    description: str


class HandSummary(BaseModel):
    id: str
    player_id: int = 0  # the row's player (the hero / player_id filter, or the marked player)
    played_at: datetime
    stakes: str
    game_mode: str = ""
    bb_amount: float
    position: str
    card1: Optional[str] = None
    card2: Optional[str] = None
    won_bb: float
    all_in_ev_bb: float = 0
    rit_boards: int = 1
    is_cashout: bool = False
    # GGPoker Cash Drop added to this hand's pot, in money (hands.cash_drop_received; 0 = none)
    cash_drop: float = 0.0
    marked: bool = False
    tags: list[TagRef] = []   # the row player's mark tags, catalogue order
    preflop_actions: list[HandListAction] = []
    flop_cards: list[str] = []
    flop_pot: float = 0
    flop_actions: list[HandListAction] = []
    turn_card: Optional[str] = None
    turn_pot: float = 0
    turn_actions: list[HandListAction] = []
    river_card: Optional[str] = None
    river_pot: float = 0
    river_actions: list[HandListAction] = []
    # The row player's hand-value category on the report's hand-value street (None: no category)
    hand_value: Optional[HandValueRef] = None


class HandListResponse(BaseModel):
    hands: list[HandSummary]
    total: int
    page: int
    per_page: int
    total_pages: int


class HandPlayerDetail(BaseModel):
    seat: int
    player_id: int
    position: str
    username: str
    stack_bb: float
    card1: Optional[str] = None
    card2: Optional[str] = None
    won_bb: float
    is_hero: bool = False
    player_type: str = "UNK"
    is_cashout: bool = False   # this player cashed out (cash-out amount not 0)


class HandAction(BaseModel):
    """One line of a hand (frontend `HandAction`, lib/api.ts). `action`: post_sb / post_bb /
    post_ante / straddle (the straddler's total post, his small blind included), fold / check /
    call / bet / raise, and uncalled (the part of a bet nobody called, returned to the player at
    the end of the street). `amount_bb` is as written: a call's amount, a bet, a raise's "to"
    amount (uncapped, the whole shove), the returned amount."""
    street: str
    player: str
    position: str
    action: str
    amount_bb: Optional[float] = None
    is_all_in: bool = False
    is_hero: bool = False


class BoardCards(BaseModel):
    flop: list[str] = []
    turn: list[str] = []
    river: list[str] = []


class HandDetail(BaseModel):
    id: str
    played_at: datetime
    stakes: str
    bb_amount: float
    table_name: Optional[str] = None
    table_size: int
    raw_text: Optional[str] = None
    players: list[HandPlayerDetail] = []
    board: BoardCards = BoardCards()
    extra_boards: list[BoardCards] = []
    rit_boards: int = 1
    is_cashout: bool = False
    actions: list[HandAction] = []
    # GG "Cash Drop to Pot": money in the pot before the posts, in bb (0 without one)
    cash_drop_bb: float = 0.0
    marked: bool = False
    tags: list[TagRef] = []
    note: Optional[str] = None


# ── Results Dashboard Models ─────────────────────────────────────────

class FilterOptions(BaseModel):
    stakes: list[str] = []
    game_modes: list[str] = []
    date_range: dict[str, str | None] = {}


class StakeBreakdown(BaseModel):
    currency: str = "USD"
    stakes: str
    game_mode: str = ""
    bb_amount: float
    hands: int
    won_bb: float
    won_usd: float
    ev_bb: float
    rake_bb: float
    rake_usd: float
    jackpot_bb: float = 0.0
    jackpot_usd: float = 0.0
    bb_per_100: float
    ev_bb_per_100: float


class MonthBreakdown(BaseModel):
    currency: str = "USD"
    month: str
    hands: int
    won_bb: float
    won_usd: float
    ev_bb: float
    rake_bb: float
    rake_usd: float
    jackpot_bb: float = 0.0
    jackpot_usd: float = 0.0
    bb_per_100: float
    ev_bb_per_100: float


class PositionBreakdown(BaseModel):
    currency: str = "USD"
    position: str
    hands: int
    won_bb: float
    won_usd: float
    ev_bb: float
    rake_bb: float
    rake_usd: float
    jackpot_bb: float = 0.0
    jackpot_usd: float = 0.0
    bb_per_100: float
    ev_bb_per_100: float


class ResultsBreakdown(BaseModel):
    by_stakes: list[StakeBreakdown] = []
    by_month: list[MonthBreakdown] = []
    by_position: list[PositionBreakdown] = []


# ── Drift Detection Models ──────────────────────────────────────────

class DriftStat(BaseModel):
    stat: str
    lifetime_avg: float
    window_avg: float
    lifetime_n: int
    window_n: int
    drift_pct: float     # relative change: (window - lifetime) / lifetime * 100
    ci_lower: float      # 95% CI lower bound for window estimate
    ci_upper: float      # 95% CI upper bound for window estimate
    direction: str       # "up" or "down"
    interpretation: str  # human-readable meaning

class DriftResponse(BaseModel):
    stats: list[DriftStat] = []
    window_hands: int = 0
    total_hands: int = 0


# ── Per-combo stats (Cash Drop range) ───────────────────────────────

class ComboStats(BaseModel):
    combo: str  # e.g. "AKs", "AKo", "AA"
    hands: int
    vpip: int = 0
    pfr: int = 0
    three_bet: int = 0
    won_bb: float = 0.0
    ev_bb: float = 0.0
    bb_per_100: float = 0.0
    ev_bb_per_100: float = 0.0
    wtsd: int = 0
    wtsd_opp: int = 0  # saw flop count
    wsd: int = 0
    wsd_opp: int = 0  # went to showdown count


# ── Cash Drop Models ────────────────────────────────────────────────

class CashDropSummary(BaseModel):
    currency: str | None = "USD"
    total_hands: int
    cash_drop_hands: int       # hands with a cash drop at table
    eligible_hands: int        # hands where hero paid jackpot fee
    pots_won: int              # eligible pots hero won
    # Financials
    total_paid_bb: float       # actual jackpot fees paid
    total_paid_usd: float | None
    total_received_bb: float   # EV share of cash drops (1/table_size)
    total_received_usd: float | None
    net_bb: float
    net_usd: float | None
    frequency: float           # 1 drop every N hands
    avg_drop_bb: float         # avg full drop size in BB
    # Hero stats in cash drop pots
    hero_vpip_pct: float | None
    hero_pfr_pct: float | None
    hero_three_bet_pct: float | None
    hero_limp_pct: float | None
    hero_allin_raise_pct: float | None
    hero_allin_call_pct: float | None
    hero_wtsd_pct: float | None
    hero_wsd_pct: float | None
    hero_won_bb: float | None
    hero_bb100: float | None


class CashDropTypeBreakdown(BaseModel):
    drop_bb: float
    count: int
    total_usd: float | None


class CashDropRangeCategory(BaseModel):
    label: str
    combos: list[ComboStats]
    total_hands: int


class CashDropFieldStats(BaseModel):
    total_players: int         # total player-hand entries in cash drop pots
    avg_players_per_pot: float | None
    vpip_pct: float | None
    pfr_pct: float | None
    three_bet_pct: float | None
    limp_pct: float | None
    allin_raise_pct: float | None
    allin_call_pct: float | None
    wtsd_pct: float | None
    wsd_pct: float | None
    avg_won_bb: float | None   # avg bb won per hand (field)


class CashDropResponse(BaseModel):
    summary: CashDropSummary
    field: CashDropFieldStats | None = None
    by_type: list[CashDropTypeBreakdown]
    ranges: list[CashDropRangeCategory]


# ── Stat Detail Models ─────────────────────────────────────────────

class StatDetailHand(BaseModel):
    hand_id: str
    played_at: datetime
    position: str
    card1: Optional[str] = None
    card2: Optional[str] = None
    action_taken: bool
    won_bb: float
    stakes: str
    all_in_ev_bb: float = 0.0
    bb_amount: float = 0.0
    board_flop: list[str] = []
    board_turn: Optional[str] = None
    board_river: Optional[str] = None
    preflop_actions: list[ActionItem] = []
    flop_actions: list[ActionItem] = []
    flop_pot: float = 0
    turn_actions: list[ActionItem] = []
    turn_pot: float = 0
    river_actions: list[ActionItem] = []
    river_pot: float = 0
    key_street_actions: list[ActionItem] = []


class StatDetailHandsResponse(BaseModel):
    stat_key: str
    stat_name: str
    action_count: int
    opportunity_count: int
    key_street: Optional[str] = None
    hands: list[StatDetailHand]
    total: int
    page: int
    per_page: int
    total_pages: int


# ── Workspace Models ──────────────────────────────────────────────

class WorkspaceResponse(BaseModel):
    id: int
    name: str
    hero_username: str
    hero_site: str
    description: str | None = None
    color: str | None = None
    hand_count: int = 0   # every hand, cash and tournament
    # Tournament hands among hand_count (kept out of every cash screen, app/session_scope.py;
    # contract: frontend/src/lib/api.ts Workspace)
    tournament_hand_count: int = 0
    # First / last played day over every hand (like hand_count, cash and tournament)
    date_range: dict[str, str | None] = {}  # {"min": "2026-01-15", "max": "2026-02-16"}
    created_at: datetime


class CreateWorkspace(BaseModel):
    name: str
    hero_username: str | None = None
    hero_site: str | None = None
    description: str | None = None
    color: str | None = None


class UpdateWorkspace(BaseModel):
    name: str | None = None
    hero_username: str | None = None
    hero_site: str | None = None
    description: str | None = None
    color: str | None = None


# ── Checkpoint Models ─────────────────────────────────────────────

class CheckpointResponse(BaseModel):
    id: int
    workspace_id: int
    name: str
    checkpoint_at: datetime
    note: str | None = None
    created_at: datetime


class CreateCheckpoint(BaseModel):
    name: str
    checkpoint_at: datetime | None = None  # defaults to now
    note: str | None = None


class UpdateCheckpoint(BaseModel):
    name: str | None = None
    checkpoint_at: datetime | None = None
    note: str | None = None


# ── Compare Models ───────────────────────────────────────────────

class PeriodStats(BaseModel):
    date_from: str
    date_to: str | None
    hands: int
    win_rate_bb100: float | None
    win_rate_ev_bb100: float | None
    stats: HeroStats
    player_count: int | None = None  # for population mode


class CompareResponse(BaseModel):
    period_a: PeriodStats
    period_b: PeriodStats


# ── Identity Models ─────────────────────────────────────────────

class AliasResponse(BaseModel):
    id: int
    identity_id: int
    workspace_id: int
    player_id: int
    username: str
    workspace_name: str


class IdentityResponse(BaseModel):
    id: int
    display_name: str
    notes: str | None = None
    color: str | None = None
    tags: list[str] = []
    aliases: list[AliasResponse] = []
    total_hands: int = 0
    is_single_person: bool = False
    pinned: bool = False
    player_count: int = 0
    created_at: datetime


class CreateIdentity(BaseModel):
    display_name: str
    notes: str | None = None
    color: str | None = None
    tags: list[str] = []


class UpdateIdentity(BaseModel):
    display_name: str | None = None
    notes: str | None = None
    color: str | None = None
    tags: list[str] | None = None
    is_single_person: bool | None = None
    pinned: bool | None = None


class AddAlias(BaseModel):
    workspace_id: int
    player_id: int


# ── Hero Account Models ───────────────────────────────────────────

class SiteResponse(BaseModel):
    id: int          # sites.id (the Reports `room` step filters hands.site_id by it)
    code: str
    name: str
    # How the room's hand times are read (app/clock.py): the header states UTC, names a zone
    # that is converted, or has no zone (the computer's clock)
    clock: Literal["utc", "stated", "local"] = "local"


class HeroAccount(BaseModel):
    site: str
    site_name: str
    username: str
    source: str  # 'manual' | 'auto'
    hand_count: int = 0


class ActiveHero(BaseModel):
    site: str
    site_name: str
    username: str
    hand_count: int = 0
    # players.id of the active hero (the alias actions of the Reports gear menu add it)
    player_id: int | None = None


class HeroesResponse(BaseModel):
    auto_detect: bool
    accounts: list[HeroAccount]
    active: ActiveHero | None = None


class SetManualHeroes(BaseModel):
    site: str
    # Poker room nicknames are short; the caps only stop junk input
    usernames: list[Annotated[str, StringConstraints(max_length=64)]] = Field(max_length=127)


class PatchHeroes(BaseModel):
    auto_detect: bool
