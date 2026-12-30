from fastapi import APIRouter, Depends, Query, HTTPException
from pydantic import BaseModel
from typing import Optional
import math

from app.cash_currency import CASH_CURRENCY
from app.session_scope import hp_scope, session_query
from app.db import get_db, db_lock, get_read_cursor, get_hero_player_id
from app.player_classification import PFR_HIT, PFR_OPP, VPIP_HIT, VPIP_OPP, pct_sql
from app.reports.chain import _EV, EV_BB
from app.stat_registry import VALID_SQL
from app.parsers.common import POSITIONS_BY_COUNT
from app.stats_engine import ResultCache, compute_player_stats
from app.models import HeroStats
from app import player_markers

router = APIRouter()

# ── Player list ─────────────────────────────────────────────────────

class PlayerMarker(BaseModel):
    id: int
    name: str
    color: str


def resolve_marker(rules: player_markers.ClassRules, color_tag: str | None,
                   cls: dict | None) -> PlayerMarker | None:
    """The player's class as a marker, Fish (1) or Reg (2), by the one resolution of
    app/player_markers.py (docs/specs/FIELD.md §14.5): set by hand (players.color_tag '1' / '2'),
    else the user's Reg / Fish rule, else the reg rule's verdict with at least its min_hands
    hands, else none. `cls`: his player_classifications row
    (`player_markers.classification_sql`), None without one."""
    ref, _source = player_markers.resolve_marker(rules, color_tag, cls)
    return PlayerMarker(**ref) if ref else None


class PlayerSummary(BaseModel):
    id: int
    username: str
    player_type: str = "UNK"
    hands: int = 0
    vpip: float | None = None
    pfr: float | None = None
    three_bet: float | None = None
    af: float | None = None
    last_seen: str | None = None
    stakes: list[str] = []
    site: str | None = None  # site name, e.g. "GGPoker"
    reg: bool | None = None  # configured reg rule; null = no hands
    marker: PlayerMarker | None = None
    # Hand2Note's player dialog columns, over the hands of its stats (h2n_valid, as Reports and
    # General count them; `_player_list_rows`): hands, VPIP / PFR (the General screen's rows;
    # None without a sample).
    # Cash: Won EV (Reports' Won EV: all-in EV, else the winnings, times the hand's big blind),
    # bb/100 EV (Reports' Win Rate EV), Won from Hero (what the player won from the user's seat,
    # the stored hand_players.h2n_won_from_ref where its reference seat is the user's; see
    # `_money_sql`). Tournament: tournament count and Chip EV per tournament. Null for the
    # other session type.
    currency: str | None = None
    won_ev: float | None = None
    bb100_ev: float | None = None
    won_from_hero: float | None = None
    tournaments: int | None = None
    chip_ev_t: float | None = None


class PlayerListResponse(BaseModel):
    players: list[PlayerSummary]
    total: int
    page: int
    per_page: int
    total_pages: int
    # Hands of every listed player together (Hand2Note's "x players, y hands found")
    total_hands: int = 0


class PlayerIdsResponse(BaseModel):
    """Every player the filter lists (the Multiple Players tab's Apply / Create Alias with
    nothing ticked): ids (Hands descending), their nicknames (same order) and sites; `total` =
    how many match (more than `ids` when over the limit)."""
    ids: list[int]
    usernames: list[str]
    sites: list[str]
    total: int


class PlayerFilter(BaseModel):
    """Hand2Note's player base filter: inclusive
    ranges (None = open end) over the player's numbers of the session type, plus Poker Site,
    Color Marker, Fish / Reg and alias membership. Hand2Note's Badge has no counterpart (no
    badges here); its Tournament ROI needs every player's buy-ins and prizes, which only the
    hero's tournament summaries carry."""
    max_hands: int | None = None
    vpip_min: float | None = None
    vpip_max: float | None = None
    pfr_min: float | None = None
    pfr_max: float | None = None
    gap_min: float | None = None    # VPIP - PFR
    gap_max: float | None = None
    won_ev_min: float | None = None
    won_ev_max: float | None = None
    bb100_ev_min: float | None = None
    bb100_ev_max: float | None = None
    won_from_hero_min: float | None = None
    won_from_hero_max: float | None = None
    tournaments_min: int | None = None
    tournaments_max: int | None = None
    chip_ev_t_min: float | None = None
    chip_ev_t_max: float | None = None
    site: str | None = None         # site name
    marker: int | None = None       # the player's class: 1 Fish, 2 Reg (app/player_markers.py)
    reg: bool | None = None         # Fish / Reg (the configured reg rule)
    alias_id: int | None = None     # members of this alias only
    exclude_alias_id: int | None = None
    exclude_heroes: bool = False    # Hand2Note's Multiple Players list leaves the user out

    def money(self) -> bool:
        return any(v is not None for v in (
            self.won_ev_min, self.won_ev_max, self.won_from_hero_min, self.won_from_hero_max,
            self.tournaments_min, self.tournaments_max, self.chip_ev_t_min, self.chip_ev_t_max))


def _player_filter(
    max_hands: Optional[int] = Query(None, ge=0),
    vpip_min: Optional[float] = None, vpip_max: Optional[float] = None,
    pfr_min: Optional[float] = None, pfr_max: Optional[float] = None,
    gap_min: Optional[float] = None, gap_max: Optional[float] = None,
    won_ev_min: Optional[float] = None, won_ev_max: Optional[float] = None,
    bb100_ev_min: Optional[float] = None, bb100_ev_max: Optional[float] = None,
    won_from_hero_min: Optional[float] = None, won_from_hero_max: Optional[float] = None,
    tournaments_min: Optional[int] = None, tournaments_max: Optional[int] = None,
    chip_ev_t_min: Optional[float] = None, chip_ev_t_max: Optional[float] = None,
    site: Optional[str] = None,
    marker: Optional[int] = Query(None, ge=1, le=2, description="the player's class: 1 Fish, 2 Reg"),
    reg: Optional[bool] = None,
    alias_id: Optional[int] = None, exclude_alias_id: Optional[int] = None,
    exclude_heroes: bool = False,
) -> PlayerFilter:
    return PlayerFilter(**{k: v for k, v in locals().items()})


def _list_args(search, player_type, sort_by, sort_dir):
    sort_key = sort_by if sort_by in _LIST_SORTS else "hands"
    direction = "DESC" if sort_dir.lower() == "desc" else "ASC"
    types = [t.strip().upper() for t in player_type.split(",") if t.strip()] if player_type else []
    return (search.strip() if search else None), types, sort_key, direction


@router.get("/players", response_model=PlayerListResponse)
def list_players(
    search: Optional[str] = None,
    player_type: Optional[str] = None,
    min_hands: int = Query(20, ge=0),
    sort_by: str = Query("hands"),
    sort_dir: str = Query("desc"),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    workspace_id: int = Query(1),
    session_type: Optional[str] = Query(None, description="cash (default) | tournament: the "
                                        "hands counted (the Reports player dialog)"),
    flt: PlayerFilter = Depends(_player_filter),
):
    from app.heroes import hero_account_ids

    player_markers.ensure_ready()
    db = get_read_cursor()
    session = session_query(session_type)
    search, types, sort_key, direction = _list_args(search, player_type, sort_by, sort_dir)
    # The hero accounts are part of the key: Won from Hero and exclude_heroes depend on them, and
    # a hero edit (api/heroes.py) does not bump the data generation
    users = hero_account_ids(db, workspace_id)
    key = ("list", workspace_id, search, tuple(types), min_hands, sort_key, direction, page,
           per_page, session, flt.model_dump_json(), tuple(users))
    if flt.marker is not None:
        # The marker filter reads the class rules and the classes set by hand, which change
        # without a data bump (FIELD.md §17.2)
        key += (player_markers.rules_hash(player_markers.get_rules(db)),
                player_markers.marker_counter())
    rows, total, extra_rows = _LIST_CACHE.get_or_compute(
        db, key,
        lambda: _player_list_rows(db, workspace_id, search, types, min_hands, sort_key,
                                  direction, page, per_page, session, flt, users=users),
        heavy=True,
    )
    total_pages = max(1, math.ceil(total / per_page))
    total_hands = extra_rows.get("total_hands", 0)

    if not rows:
        return PlayerListResponse(
            players=[], total=total, page=page,
            per_page=per_page, total_pages=total_pages, total_hands=total_hands,
        )

    # Editable / config parts are read fresh: colour tag (player notes), site, and the
    # classification columns the class resolution reads
    player_ids = [r[0] for r in rows]
    ph = ",".join("?" for _ in player_ids)
    extra = {
        r[0]: (r[1], r[2], player_markers.classification_row(r[3:]))
        for r in db.execute(
            f"SELECT p.id, p.color_tag, s.name, {player_markers.classification_sql('pc')} "
            f"FROM players p LEFT JOIN sites s ON s.id = p.site_id "
            f"LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = ? "
            f"WHERE p.id IN ({ph})",
            [workspace_id, *player_ids],
        ).fetchall()
    }

    rules = player_markers.get_rules(db)
    stakes_map = extra_rows.get("stakes", {})
    bb100 = extra_rows.get("bb100_ev", {})
    money = extra_rows.get("money", {})
    players = []
    for r in rows:
        color_tag, site, cls = extra.get(r[0], (None, None, None))
        won_ev, won_from_hero, tournaments, chip_ev_t, currency = money.get(r[0], (None,) * 5)
        players.append(PlayerSummary(
            id=r[0],
            username=r[1],
            player_type=r[2] or "UNK",
            hands=r[3],
            vpip=round(float(r[4]), 1) if r[4] is not None else None,
            pfr=round(float(r[5]), 1) if r[5] is not None else None,
            three_bet=round(float(r[6]), 1) if r[6] is not None else None,
            af=round(float(r[7]), 2) if r[7] is not None else None,
            last_seen=r[8].isoformat() if r[8] else None,
            stakes=sorted(stakes_map.get(r[0], [])),
            site=site,
            reg=r[9],
            marker=resolve_marker(rules, color_tag, cls),
            won_ev=won_ev, currency=currency,
            bb100_ev=bb100.get(r[0]) if session == "cash" else None,
            won_from_hero=won_from_hero,
            tournaments=tournaments,
            chip_ev_t=chip_ev_t,
        ))

    return PlayerListResponse(
        players=players,
        total=total,
        page=page,
        per_page=per_page,
        total_pages=total_pages,
        total_hands=total_hands,
    )


# At most this many ids per multi-select: the GET report endpoints carry `player_ids` in the
# query string (1,000 ids stay under the server's request-line limit) and the alias editor adds
# its members one request each. Not checked against Hand2Note: chosen.
PLAYER_IDS_LIMIT = 1000


def _parse_ids(raw: str | None) -> tuple[int, ...]:
    """A comma-separated list of player ids ('' / None = none); malformed: 422."""
    if not raw:
        return ()
    try:
        return tuple(sorted({int(x) for x in raw.split(",") if x.strip()}))
    except ValueError:
        raise HTTPException(status_code=422, detail="exclude_ids must list player ids")


@router.get("/players/ids", response_model=PlayerIdsResponse)
def list_player_ids(
    search: Optional[str] = None,
    player_type: Optional[str] = None,
    min_hands: int = Query(20, ge=0),
    workspace_id: int = Query(1),
    session_type: Optional[str] = None,
    exclude_ids: Optional[str] = Query(None, description="comma-separated player ids left out "
                                       "of the ids and the total (the ignored players)"),
    flt: PlayerFilter = Depends(_player_filter),
):
    """Every player `GET /players` lists with these filters, at most PLAYER_IDS_LIMIT.
    `exclude_ids`: players left out before the limit and the total, so Apply on the Multiple
    Players tab counts the filtered players minus the ignored ones (Hand2Note's Apply with
    nothing ticked) against the limit."""
    db = get_read_cursor()
    session = session_query(session_type)
    search, types, _sort, _dir = _list_args(search, player_type, "hands", "desc")
    exclude = _parse_ids(exclude_ids)
    rows, total, _extra = _player_list_rows(db, workspace_id, search, types, min_hands,
                                            "hands", "DESC", 1, PLAYER_IDS_LIMIT, session, flt,
                                            details=False, exclude=exclude)
    ids = [r[0] for r in rows]
    sites = []
    if ids:
        sites = [r[0] for r in db.execute(
            "SELECT DISTINCT s.name FROM players p JOIN sites s ON s.id = p.site_id "
            "WHERE p.id = ANY(?::INTEGER[]) ORDER BY 1", [ids]).fetchall()]
    return PlayerIdsResponse(ids=ids, usernames=[r[1] for r in rows], sites=sites, total=total)


# Allowed sort columns. Nicknames sort case-insensitively (as the dialog's own sort and
# Hand2Note's sort on the name); `site` = the room name.
_LIST_SORTS = {
    "hands": "hands",
    "vpip": "vpip_pct",
    "pfr": "pfr_pct",
    "three_bet": "three_bet_pct",
    "af": "af",
    "last_seen": "last_seen",
    "username": "lower(p.username)",
    "site": "s.name",
    "bb100_ev": "a.bb100_ev",
    "won_ev": "m.won_ev",
    "won_from_hero": "m.won_from_hero",
    "tournaments": "m.tournaments",
    "chip_ev_t": "m.chip_ev_t",
}
_MONEY_SORTS = frozenset(("won_ev", "won_from_hero", "tournaments", "chip_ev_t"))

# (page rows, total, {stakes, bb100_ev, money, total_hands}) per list request, until the hand
# data changes. Colour tags, sites and markers are not in it (they change without a data bump).
_LIST_CACHE = ResultCache("players.list", capacity=64)


def _money_sql(cond: list[str], session: str) -> str:
    """Per player of the rows passing `cond`: won_ev, won_from_hero, tournaments, chip_ev_t.
    Two parameters first (the hu subquery: workspace id, user player ids), then `cond`'s.

    Won from Hero: the hand's user is the lowest seat a hero account sits in (as the Reports'
    Won From User, app/reports/split.won_from_user); a row counts its stored h2n_won_from_ref
    when its reference seat is that seat. Rows whose reference is someone else (histories of
    another account in which the hero appears), which the Reports replay from the hand text,
    count 0 here: the list would replay hands for every player of the workspace."""
    hu = ("LEFT JOIN (SELECT u.hand_id, MIN(u.seat) AS seat, arg_min(u.player_id, u.seat) "
          "AS player_id FROM hand_players u WHERE u.workspace_id = ? "
          "AND u.player_id = ANY(?::INTEGER[]) GROUP BY u.hand_id) hu ON hu.hand_id = hp.hand_id")
    if session == "tournament":
        cols = ("NULL::DOUBLE AS won_ev, NULL::DOUBLE AS won_from_hero, "
                "COUNT(DISTINCT h.tournament_id) AS tournaments, "
                "SUM(COALESCE(hp.won_ev_chips, hp.won_chips, 0)) "
                "/ NULLIF(COUNT(DISTINCT h.tournament_id), 0) AS chip_ev_t, NULL AS currency")
    else:
        same = f"MIN({CASH_CURRENCY}) = MAX({CASH_CURRENCY})"
        cols = (f"CASE WHEN {same} THEN SUM({_EV})::DOUBLE END AS won_ev, "
                f"CASE WHEN {same} THEN SUM(CASE WHEN hp.player_id <> hu.player_id AND hp.h2n_vs_seat = hu.seat "
                "THEN COALESCE(hp.h2n_won_from_ref, 0) ELSE 0 END)::DOUBLE END AS won_from_hero, "
                "NULL::BIGINT AS tournaments, NULL::DOUBLE AS chip_ev_t, "
                f"CASE WHEN {same} THEN MIN({CASH_CURRENCY}) END AS currency")
    return (f"SELECT hp.player_id, {cols} FROM hand_players hp "
            f"JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id {hu} "
            f"WHERE {' AND '.join(cond)} GROUP BY hp.player_id")


# The reg verdict (player_classifications.is_reg). The classification counts cash hands only,
# so a tournament list's Fish / Reg filter and marker show the player's cash verdict (Hand2Note
# classifies per session type; we have no tournament classification yet).
REG_COL = "pc.is_reg"


def _marker_sql(rules: player_markers.ClassRules) -> str:
    """SQL of `resolve_marker`'s class id over p (players) and pc (classifications):
    app/player_markers.py `marker_id_sql`, the one resolution."""
    return player_markers.marker_id_sql(rules, pc="pc", p="p")


def _search_sql(search: str) -> tuple[str, list]:
    """Hand2Note's player search (over the nickname; the dialog trims the
    text first): the whole text as a case-insensitive substring,
    or, when it has two or more words longer than one character, every such word contained
    ("big 99" finds "BigFish99"; "fish a" only as a whole). Literal matching: no wildcards."""
    text = search.strip()
    whole = "contains(lower(username), lower(?))"
    words = [w for w in text.split() if len(w) > 1]
    if len(words) < 2:
        return whole, [text]
    every = " AND ".join("contains(lower(username), lower(?))" for _ in words)
    return f"({whole} OR ({every}))", [text, *words]


def _range(col: str, lo, hi, out: list[str], params: list) -> None:
    """Inclusive range (Hand2Note includes both ends, 1e-6 tolerance), None = open end."""
    if lo is not None:
        out.append(f"{col} >= ? - 1e-6")
        params.append(lo)
    if hi is not None:
        out.append(f"{col} <= ? + 1e-6")
        params.append(hi)


def _player_list_rows(db, workspace_id: int, search: str | None, types: list[str],
                      min_hands: int, sort_key: str, direction: str, page: int,
                      per_page: int, session: str = "cash", flt: PlayerFilter | None = None,
                      details: bool = True, users: list[int] | None = None,
                      exclude: tuple[int, ...] = (),
                      ) -> tuple[list, int, dict]:
    """One page of the players list: group hand_players per player first (only the
    workspace's rows, the search and type filters as semi-joins on the small tables), keep
    the players with min_hands, then join the names and classifications to the survivors.
    The total comes from the same query (COUNT(*) OVER ()). Hands of the session type
    `session` only (app/session_scope.py); the player types are the cash classification.

    Hand2Note's player dialog shows the same numbers as its Reports (VPIP / PFR as hits of a
    sample, plus hands, Won EV and win rate from the same per-hand result), so every column reads the rows Reports reads (H2N-valid,
    `VALID_SQL`) with the Reports / General definitions: Hands = those rows, VPIP / PFR = the
    General screen's rows V01 / V02 (hits / sample, None without a sample; a range filter reads
    None as 0, as Hand2Note does), Won EV = Reports' Won EV
    (app/reports/chain._EV), bb/100 EV = Reports' Win Rate EV (EV_BB per hand / hands * 100).
    Known gap: Hand2Note's VPIP / PFR also count hands it leaves out of its other stats
    (split raises; in a side-by-side comparison a pot paying out more
    than was put in: PFR 23 there, 22 here); h2n_valid does not say which refused
    hand is which, so every refused hand is left out here. 3Bet and AF (the legacy Extras
    Players page) keep the classic flags.

    `search`: Hand2Note's search rule on the nickname (`_search_sql`).
    `flt`: the player base filter (`PlayerFilter`). The money numbers (`_money_sql`) are read
    for the page's players only, unless the sort or the filter needs them for everyone.
    `users`: the workspace's hero accounts (`hero_account_ids`; read here when None).
    `exclude`: player ids left out of the rows and the total (the Multiple Players tab's
    ignored players, `GET /players/ids`).
    Returns (rows of 10 columns, total, {"stakes", "bb100_ev", "money", "total_hands"})."""
    from app.heroes import hero_account_ids

    flt = flt or PlayerFilter()
    cond = ["hp.workspace_id = ?", hp_scope(session, "hp"), VALID_SQL]
    params: list = [workspace_id]
    if search and search.strip():
        sql, sparams = _search_sql(search)
        cond.append(f"hp.player_id IN (SELECT id FROM players WHERE {sql})")
        params += sparams
    if types:
        ph = ",".join("?" for _ in types)
        cond.append("hp.player_id IN (SELECT player_id FROM player_classifications "
                    f"WHERE workspace_id = ? AND player_type IN ({ph}))")
        params += [workspace_id, *types]
    if users is None:
        users = hero_account_ids(db, workspace_id)
    if flt.exclude_heroes and users:
        cond.append("NOT (hp.player_id = ANY(?::INTEGER[]))")
        params.append(users)
    if exclude:
        cond.append("NOT (hp.player_id = ANY(?::INTEGER[]))")
        params.append(list(exclude))

    having = ["COUNT(*) >= ?"]
    hparams: list = [min_hands]
    if flt.max_hands is not None:
        having.append("COUNT(*) <= ?")
        hparams.append(flt.max_hands)

    post: list[str] = []
    pparams: list = []
    # no sample = 0, and VPIP - PFR = 0 when either has none (as Hand2Note shows it)
    _range("COALESCE(a.vpip_pct, 0)", flt.vpip_min, flt.vpip_max, post, pparams)
    _range("COALESCE(a.pfr_pct, 0)", flt.pfr_min, flt.pfr_max, post, pparams)
    _range("COALESCE(a.vpip_pct - a.pfr_pct, 0)", flt.gap_min, flt.gap_max, post, pparams)
    if session == "cash":
        _range("a.bb100_ev", flt.bb100_ev_min, flt.bb100_ev_max, post, pparams)
        _range("m.won_ev", flt.won_ev_min, flt.won_ev_max, post, pparams)
        _range("m.won_from_hero", flt.won_from_hero_min, flt.won_from_hero_max,
               post, pparams)
    else:
        _range("COALESCE(m.tournaments, 0)", flt.tournaments_min, flt.tournaments_max,
               post, pparams)
        covers_zero_to_inf = ((flt.chip_ev_t_min is None or flt.chip_ev_t_min <= 0)
                              and flt.chip_ev_t_max is None)
        if not covers_zero_to_inf:
            # Hand2Note: a Chip EV range that
            # does not cover [0, +inf) keeps only players with tournaments whose ChipEV/T is in
            # it; one that covers [0, +inf) (From <= 0, To open) filters nothing, so players
            # below a negative From stay listed (Hand2Note's rule, reproduced)
            post.append("COALESCE(m.tournaments, 0) > 0")
            _range("m.chip_ev_t", flt.chip_ev_t_min, flt.chip_ev_t_max, post, pparams)
    if flt.site:
        post.append("s.name = ?")
        pparams.append(flt.site)
    if flt.marker is not None:
        post.append(f"({_marker_sql(player_markers.get_rules(db))}) = ?")
        pparams.append(flt.marker)
    if flt.reg is not None:
        post.append(f"{REG_COL} = ?")
        pparams.append(flt.reg)
    if flt.alias_id is not None:
        post.append("p.id IN (SELECT player_id FROM player_aliases WHERE identity_id = ? "
                    "AND workspace_id = ?)")
        pparams += [flt.alias_id, workspace_id]
    if flt.exclude_alias_id is not None:
        post.append("p.id NOT IN (SELECT player_id FROM player_aliases WHERE identity_id = ? "
                    "AND workspace_id = ?)")
        pparams += [flt.exclude_alias_id, workspace_id]

    need_money = sort_key in _MONEY_SORTS or flt.money()
    money_cte = ""
    mparams: list = []
    if need_money:
        money_cte = f", m AS ({_money_sql(cond, session)})"
        mparams = [workspace_id, users, *params]
    money_join = "LEFT JOIN m ON m.player_id = a.player_id" if need_money else ""
    where = ("WHERE " + " AND ".join(post)) if post else ""

    offset = (page - 1) * per_page
    sql = f"""
        WITH agg AS (
            SELECT hp.player_id,
                COUNT(*) as hands,
                {pct_sql(VPIP_HIT, VPIP_OPP)} as vpip_pct,
                {pct_sql(PFR_HIT, PFR_OPP)} as pfr_pct,
                CASE WHEN SUM(CASE WHEN hp.three_bet_opp THEN 1 ELSE 0 END) > 0
                    THEN SUM(CASE WHEN hp.three_bet THEN 1 ELSE 0 END) * 100.0
                         / SUM(CASE WHEN hp.three_bet_opp THEN 1 ELSE 0 END)
                    ELSE NULL END as three_bet_pct,
                CASE WHEN SUM(COALESCE(hp.flop_calls, 0) + COALESCE(hp.turn_calls, 0) + COALESCE(hp.river_calls, 0)) > 0
                    THEN CAST(
                        SUM(COALESCE(hp.flop_bets, 0) + COALESCE(hp.flop_raises, 0)
                          + COALESCE(hp.turn_bets, 0) + COALESCE(hp.turn_raises, 0)
                          + COALESCE(hp.river_bets, 0) + COALESCE(hp.river_raises, 0)) AS DOUBLE)
                         / SUM(COALESCE(hp.flop_calls, 0) + COALESCE(hp.turn_calls, 0) + COALESCE(hp.river_calls, 0))
                    ELSE NULL END as af,
                SUM({EV_BB}) * 100.0 / COUNT(*) AS bb100_ev
            FROM hand_players hp
            JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id
            WHERE {" AND ".join(cond)}
            GROUP BY hp.player_id
            HAVING {" AND ".join(having)}
        ){money_cte}
        SELECT
            p.id,
            p.username,
            COALESCE(pc.player_type, 'UNK'),
            a.hands, a.vpip_pct, a.pfr_pct, a.three_bet_pct, a.af,
            p.last_seen as last_seen,
            {REG_COL},
            COUNT(*) OVER () AS total,
            SUM(a.hands) OVER () AS total_hands,
            a.bb100_ev
        FROM agg a
        JOIN players p ON p.id = a.player_id
        LEFT JOIN player_classifications pc ON pc.player_id = a.player_id AND pc.workspace_id = ?
        LEFT JOIN sites s ON s.id = p.site_id
        {money_join}
        {where}
        ORDER BY {_LIST_SORTS[sort_key]} {direction} NULLS LAST, lower(p.username), p.username,
            p.site_id, p.id
        LIMIT ? OFFSET ?
    """
    base = params + hparams + mparams + [workspace_id] + pparams
    rows = db.execute(sql, base + [per_page, offset]).fetchall()
    if not rows and offset > 0:
        # past the end: the total from the first row
        first = db.execute(sql, base + [1, 0]).fetchall()
        total, total_hands = (int(first[0][10]), int(first[0][11])) if first else (0, 0)
    elif rows:
        total, total_hands = int(rows[0][10]), int(rows[0][11])
    else:
        total, total_hands = 0, 0
    bb100 = {r[0]: (round(float(r[12]), 2) if r[12] is not None else None) for r in rows}
    rows = [r[:10] for r in rows]
    extra: dict = {"total_hands": total_hands, "bb100_ev": bb100, "stakes": {}, "money": {}}
    if not rows or not details:
        return rows, total, extra

    player_ids = [r[0] for r in rows]
    ph = ",".join("?" for _ in player_ids)
    stakes_map: dict[int, list[str]] = {}
    for pid, stk in db.execute(f"""
        SELECT hp.player_id, h.stakes
        FROM hand_players hp
        JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        WHERE hp.player_id IN ({ph}) AND h.workspace_id = ? AND {hp_scope(session, "hp")}
            AND {VALID_SQL}
        GROUP BY hp.player_id, h.stakes
    """, player_ids + [workspace_id]).fetchall():
        stakes_map.setdefault(pid, []).append(stk)
    extra["stakes"] = stakes_map

    # the money columns of the page's players (cheap: their rows only)
    mcond = ["hp.workspace_id = ?", hp_scope(session, "hp"), VALID_SQL,
             "hp.player_id = ANY(?::INTEGER[])"]
    for pid, won_ev, wfh, tourn, chip, currency in db.execute(
            _money_sql(mcond, session), [workspace_id, users, workspace_id, player_ids]).fetchall():
        extra["money"][pid] = (
            round(float(won_ev), 2) if won_ev is not None else None,
            round(float(wfh), 2) if wfh is not None else None,
            int(tourn) if tourn is not None else None,
            round(float(chip), 2) if chip is not None else None, currency,
        )
    return rows, total, extra


# ── Player header ───────────────────────────────────────────────────

class PlayerHeader(BaseModel):
    id: int
    username: str
    player_type: str = "UNK"
    hands: int = 0
    first_seen: str | None = None
    last_seen: str | None = None
    stakes: list[str] = []
    notes: str | None = None
    color_tag: str | None = None
    reg: bool | None = None
    marker: PlayerMarker | None = None


@router.get("/players/{player_id}", response_model=PlayerHeader)
def get_player(player_id: int, workspace_id: int = Query(1)):
    player_markers.ensure_ready()
    db = get_read_cursor()

    row = db.execute(
        "SELECT p.id, p.username, COALESCE(pc.player_type, 'UNK'), "
        "p.notes, p.color_tag, p.first_seen, p.last_seen, pc.is_reg, "
        f"{player_markers.classification_sql('pc')} "
        "FROM players p "
        "LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = ? "
        "WHERE p.id = ?",
        [workspace_id, player_id],
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Player not found")

    hands = db.execute(
        "SELECT COUNT(*) FROM hand_players hp "
        "JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id "
        "WHERE hp.player_id = ? AND h.workspace_id = ? AND hp.is_tournament IS NOT TRUE",
        [player_id, workspace_id],
    ).fetchone()[0]

    stakes_rows = db.execute("""
        SELECT DISTINCT h.stakes
        FROM hand_players hp JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        WHERE hp.player_id = ? AND h.workspace_id = ? AND hp.is_tournament IS NOT TRUE
        ORDER BY h.stakes
    """, [player_id, workspace_id]).fetchall()

    return PlayerHeader(
        id=row[0],
        username=row[1],
        player_type=row[2] or "UNK",
        hands=hands,
        first_seen=row[5].isoformat() if row[5] else None,
        last_seen=row[6].isoformat() if row[6] else None,
        stakes=[s[0] for s in stakes_rows],
        notes=row[3],
        color_tag=row[4],
        reg=row[7],
        marker=resolve_marker(player_markers.get_rules(db), row[4],
                              player_markers.classification_row(row[8:])),
    )


# ── Player notes/color ─────────────────────────────────────────────

class PlayerNotesBody(BaseModel):
    notes: str | None = None
    color_tag: str | None = None


@router.patch("/players/{player_id}/notes")
def update_player_notes(player_id: int, body: PlayerNotesBody):
    player_markers.ensure_ready()
    with db_lock():
        db = get_db()
        if not db.execute("SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone():
            raise HTTPException(status_code=404, detail="Player not found")

        if body.color_tag is not None and body.color_tag.strip() != "":
            if player_markers.manual_class(body.color_tag.strip()) is None:
                raise HTTPException(status_code=422,
                                    detail="color_tag must be empty, '1' (Fish) or '2' (Reg)")

        updates = []
        params = []
        if body.notes is not None:
            updates.append("notes = ?")
            params.append(body.notes)
        if body.color_tag is not None:
            updates.append("color_tag = ?")
            params.append(body.color_tag.strip())

        if updates:
            params.append(player_id)
            db.execute("BEGIN TRANSACTION")
            try:
                db.execute(
                    f"UPDATE players SET {', '.join(updates)} WHERE id = ?",
                    params,
                )
                if body.notes is not None:
                    # The dated notes' legacy note follows the old single text (FIELD.md §14.4)
                    from app.player_notes import mirror_legacy_note
                    mirror_legacy_note(db, player_id, body.notes)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
            if body.color_tag is not None:
                # A class set by hand bumps no data generation: caches reading classes key on this
                player_markers.bump_marker_counter()
        return {"status": "ok"}


# ── Player stats ────────────────────────────────────────────────────

@router.get("/players/{player_id}/stats", response_model=HeroStats)
def get_player_stats(
    player_id: int,
    position: Optional[str] = None,
    stakes: Optional[str] = None,
    game_mode: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    workspace_id: int = Query(1),
):
    db = get_read_cursor()
    if not db.execute("SELECT 1 FROM players WHERE id = ?", [player_id]).fetchone():
        raise HTTPException(status_code=404, detail="Player not found")
    return compute_player_stats(
        db, player_id,
        position=position, stakes=stakes, game_mode=game_mode,
        date_from=date_from, date_to=date_to,
        workspace_id=workspace_id,
    )


# ── Head-to-head ────────────────────────────────────────────────────

# Preflop action order (first to act → BB), derived from the full-ring seat list
# so every position label any table size can produce has a rank.
_FULL_RING = POSITIONS_BY_COUNT[max(POSITIONS_BY_COUNT)]
_BB_IDX = _FULL_RING.index("BB")
# dict.fromkeys dedupes repeated labels (EP EP MP MP at full ring), keeping order
_ACTION_RANK = {
    pos: i for i, pos in enumerate(dict.fromkeys(_FULL_RING[_BB_IDX + 1:] + _FULL_RING[:_BB_IDX + 1]))
}


def _action_order_key(position: str | None) -> tuple[int, str]:
    return (_ACTION_RANK.get(position or "", len(_ACTION_RANK)), position or "")


class HeadToHeadRow(BaseModel):
    hero_position: str
    hands: int
    hero_won_bb: float
    bb_per_100: float


class HeadToHeadResponse(BaseModel):
    rows: list[HeadToHeadRow]
    total_hands: int
    total_won_bb: float
    overall_bb_per_100: float


@router.get("/players/{player_id}/head-to-head", response_model=HeadToHeadResponse)
def get_head_to_head(player_id: int, workspace_id: int = Query(1)):
    db = get_read_cursor()
    hero_id = get_hero_player_id(db, workspace_id)
    if hero_id is None:
        return HeadToHeadResponse(rows=[], total_hands=0, total_won_bb=0, overall_bb_per_100=0)

    # Find hands where both hero and this player were present
    rows = db.execute("""
        SELECT
            hero.position as hero_position,
            COUNT(*) as hands,
            SUM(CAST(COALESCE(hero.won_bb, 0) AS DOUBLE)) as hero_won_bb
        FROM hand_players hero
        JOIN hand_players opp ON opp.hand_id = hero.hand_id AND opp.workspace_id = hero.workspace_id AND opp.player_id = ?
        JOIN hands h ON hero.hand_id = h.id AND hero.workspace_id = h.workspace_id
        WHERE hero.player_id = ? AND h.workspace_id = ? AND hero.is_tournament IS NOT TRUE
        GROUP BY hero.position
    """, [player_id, hero_id, workspace_id]).fetchall()
    rows.sort(key=lambda r: _action_order_key(r[0]))

    if not rows:
        return HeadToHeadResponse(rows=[], total_hands=0, total_won_bb=0, overall_bb_per_100=0)

    result_rows = []
    total_hands = 0
    total_won_bb = 0.0
    for r in rows:
        h = int(r[1])
        w = float(r[2])
        total_hands += h
        total_won_bb += w
        result_rows.append(HeadToHeadRow(
            hero_position=r[0],
            hands=h,
            hero_won_bb=round(w, 2),
            bb_per_100=round(w / h * 100, 2) if h > 0 else 0,
        ))

    return HeadToHeadResponse(
        rows=result_rows,
        total_hands=total_hands,
        total_won_bb=round(total_won_bb, 2),
        overall_bb_per_100=round(total_won_bb / total_hands * 100, 2) if total_hands > 0 else 0,
    )
