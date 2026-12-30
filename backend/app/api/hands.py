from fastapi import APIRouter, Query, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import Callable, Optional
from contextvars import ContextVar
import math
import re
from types import SimpleNamespace

from app.session_scope import hp_scope, session_query
from app.app_settings import get_app_settings
from app.date_filters import bound_sql
from app.db import get_db, db_lock, get_read_cursor, get_hero_player_id, get_hero_username
from app.models import (
    HandSummary, HandListResponse, HandDetail, HandPlayerDetail,
    HandAction, BoardCards, TagRef, HandValueRef,
)
from app import marked_hands
from app.concurrency import heavy_slot
from app.action_parser import parse_actions_from_raw
from app.stat_registry import STAT_REGISTRY

router = APIRouter()

# Optional per-request view of marks for the public sample. The desktop uses its stored marks.
mark_overlay: ContextVar[Callable | None] = ContextVar("mark_overlay", default=None)


def _hand_cursor():
    cursor = get_read_cursor()
    if prepare := mark_overlay.get():
        prepare(cursor)
    return cursor



_SORTS = {
    "played_at": "h.played_at",
    "won_bb": "hp.won_bb",
    "won_usd": "hp.won_bb * h.bb_amount",
    "stakes": "COALESCE(h.limit_bb, h.bb_amount)",   # the table's big blind (chain.LIMIT_BB_SQL)
    # EV Diff. column: won minus all-in EV, in money. A hand without a difference (no all-in EV
    # stored, or an EV equal to the result) has no sort value and goes last in both directions
    # (as in Hand2Note; the same 1e-6 tolerance).
    "ev_diff": "(CASE WHEN abs(hp.won_bb - COALESCE(hp.all_in_ev_bb, hp.won_bb)) < 1e-6 THEN NULL "
               "ELSE (hp.won_bb - COALESCE(hp.all_in_ev_bb, hp.won_bb)) * h.bb_amount END)",
    # Tags column: the first tag's catalogue position; an untagged row has no value and goes last
    # in both directions (as in Hand2Note)
    "tags": "(SELECT MIN(td.position) FROM marked_hand_tags mt "
            "JOIN tag_defs td ON td.id = mt.tag_id WHERE mt.workspace_id = h.workspace_id "
            "AND mt.hand_id = h.id AND mt.player_id = hp.player_id)",
}


def _rank(card: str) -> str:
    """SQL rank of a card column: 2 = 0 ... A = 12 (NULL for no card)."""
    return f"(strpos('23456789TJQKA', left({card}, 1)) - 1)"


def _board_rank(street: str, pick: str) -> str:
    """SQL `pick` (max / min / median) rank of the first board's `street` cards (NULL: no such street)."""
    return (f"(SELECT {pick}({_rank('bc.card')}) FROM board_cards bc WHERE bc.workspace_id = h.workspace_id "
            f"AND bc.hand_id = h.id AND bc.board_number = 1 AND bc.street = '{street}')")


# The card columns sort as in Hand2Note; a hand
# without the board cards has no sort value and goes last in both directions (Hand2Note's
# sort puts a missing value at the far end of the order: last ascending, first
# descending).
_R1, _R2 = _rank("hp.card1"), _rank("hp.card2")
_HI, _LO = f"greatest({_R1}, {_R2})", f"least({_R1}, {_R2})"
_SORTS.update({
    # Preflop (pocket cards): the 13x13 range-grid cell number, AA = 1 at the top left, pairs on the
    # diagonal, suited above it, offsuit below. Unknown
    # pockets are cell 0, a real value, not a missing one (Hand2Note gives 0
    # without known Hold'em pockets): first ascending, last descending.
    "preflop": (f"CASE WHEN hp.card1 IS NULL OR hp.card2 IS NULL THEN 0 "
                f"WHEN {_HI} = {_LO} THEN 14 * (12 - {_HI}) + 1 "
                f"WHEN right(hp.card1, 1) = right(hp.card2, 1) THEN 13 * (12 - {_HI}) + 12 - {_LO} + 1 "
                f"ELSE 13 * (12 - {_LO}) + 12 - {_HI} + 1 END"),
    # Flop: the flop's distinct ranks high to low:
    # high * 10000 + second * 100 + third). High, second and third are the distinct ranks
    # (2 = 1 ... A = 13) and a missing one is 0, so a paired flop sorts below every unpaired flop
    # with the same high card: AKQ = 131211, AAK = AKK = 131200, AAA = 130000.
    "flop": ("(SELECT (r[1] + 1) * 10000 + COALESCE(r[2] + 1, 0) * 100 + COALESCE(r[3] + 1, 0) "
             f"FROM (SELECT list_sort(list_distinct(list({_rank('bc.card')})), 'DESC') AS r "
             "FROM board_cards bc WHERE bc.workspace_id = h.workspace_id AND bc.hand_id = h.id "
             "AND bc.board_number = 1 AND bc.street = 'flop'))"),
    # Turn / River: the card's rank
    "turn": _board_rank("turn", "max"),
    "river": _board_rank("river", "max"),
})


def _hand_value_street(steps) -> str | None:
    """Street of the Hand Value column (as in Hand2Note): the street of the chain's page context; None (no street) when
    that category hits at the hand start or on preflop, and with no chain. With no street each
    row shows the player's value on his last seen street (`_LAST_SEEN`)."""
    if not steps:
        return None
    from app.reports.split import chain_category
    cat = chain_category(steps)
    return None if cat.at_start or cat.street <= 0 else ("flop", "turn", "river")[min(cat.street, 3) - 1]


# No street: Hand2Note shows the player's last seen street (the street of his final action if it
# is a fold, else the hand's last dealt street), i.e. the last street he saw (saw_<street>: dealt
# and not folded before it). A player all-in preflop shows his river value.
_LAST_SEEN_STREET = ("CASE WHEN hp.saw_river THEN 3 WHEN hp.saw_turn THEN 2 "
                     "WHEN hp.saw_flop THEN 1 ELSE 0 END")
_LAST_SEEN_VALUE = ("CASE WHEN hp.saw_river THEN hp.hv_river WHEN hp.saw_turn THEN hp.hv_turn "
                    "WHEN hp.saw_flop THEN hp.hv_flop END")


def _hand_value_cols(street: str | None) -> tuple[str, str]:
    """SQL (category index, street index 1..3, 0 = none) of the Hand Value column."""
    if street is None:
        return _LAST_SEEN_VALUE, _LAST_SEEN_STREET
    return f"hp.hv_{street}", str(("flop", "turn", "river").index(street) + 1)


def _hand_value_sort(street: str | None) -> str:
    """Hand Value sort key: the category's place in the street's list (app/hand_value.py), Other
    after every category, no value (cards unknown, street not dealt) last both ways. Hand2Note
    sorts in an order that is not the list order (Other comes last); not checked further:
    chosen, we use the list order the Flop / Turn / River Hand splits show (with no street,
    the list of each row's own last seen street)."""
    value = _hand_value_cols(street)[0]
    return f"(CASE WHEN {value} < 0 THEN 1000 ELSE {value} END)"


def _hand_value_ref(street: str | int | None, index) -> HandValueRef | None:
    """The Hand Value cell: the category name, its description on hover. Blank (None) without a
    category: cards unknown, the street not dealt, or Other (Hand2Note's hand list matches only the
    configured categories, which leaves Other out)."""
    if isinstance(street, int):
        street = ("flop", "turn", "river")[street - 1] if 1 <= street <= 3 else None
    if street is None or index is None or int(index) < 0:
        return None
    from app.hand_value import category_info
    c = category_info(street, int(index))
    return HandValueRef(label=c["label"], description=c["description"] or c["label"])


def _sort_sql(sort: str, f) -> str:
    if sort == "hand_value":
        return _hand_value_sort(f.hv_street)
    return _SORTS.get(sort, "h.played_at")


# Not sortable here, unlike Hand2Note: the street pots (pot at the street's first action) and the
# street Actions columns (Hand2Note's report action rows). Neither is stored per hand: the list
# reads both from the raw text of the 50 hands it shows, so sorting the whole list by them would
# parse every hand of the list (100k+ hands) on each click.

def _list_filters(db, *, position, stakes, result, marked, tag_ids, date_from, date_to, search,
                  stat_flag, stat_key, player_id, workspace_id, chain, alias_id=None,
                  session="cash", player_ids=None, hand_ids=None):
    """WHERE-building of the hand list (shared with the export). `.status` is "ok", or
    "no_subject" / "empty_chain" when the list is empty.

    The listed rows are the subject's: the alias's (`alias_id`: one row per account per hand,
    app/targets.py), else player_id when given, else the hero. `.row_names`: the rows' players
    are several (an alias): each row's actions are read from its own player. Only hands of
    the session type `session` (app/session_scope.py), also in the marked view."""
    from app.targets import Target, request_target
    # an alias or a multi-select (`player_ids`), 404 when unknown
    subject = request_target(db, workspace_id, alias_id, player_ids, session)
    group = subject is not None
    if not group and player_id is not None:
        subject = Target.player(player_id, session)
    hero_id = subject.first if subject is not None else get_hero_player_id(db, workspace_id)
    # Marked view without a subject: every marked (hand, player) pair of the workspace, each row
    # from the marked player's point of view.
    all_marked = subject is None and (bool(marked) or bool(marked_hands.parse_id_list(tag_ids)))
    if subject is not None and not subject.ids:
        return SimpleNamespace(status="no_subject")      # an alias without players here
    if hero_id is None and not all_marked:
        return SimpleNamespace(status="no_subject")

    # The chain's case hands as a SQL predicate (no id list bound into the query).
    from app.api.reports_lite import chain_scope
    scope = chain_scope(db, workspace_id, subject if group else player_id, chain,
                        session)
    if scope is not None and scope.empty:
        return SimpleNamespace(status="empty_chain")
    from app.reports.chain import parse_chain
    hv_street = _hand_value_street(parse_chain(chain) if chain and chain.strip() else None)

    multi = subject is not None and subject.single is None
    if subject is not None:
        urow = db.execute("SELECT username FROM players WHERE id = ?", [hero_id]).fetchone()
        hero_username = urow[0] if urow else None
    else:
        hero_username = get_hero_username(db, workspace_id)
    if all_marked:
        # Driven from the (few) marks instead of probing marked_hands for every hand_players
        # row. marked_hands is keyed (workspace, hand, player): one row per marked pair, the
        # same rows as the old `EXISTS (marked_hands …)` join condition.
        from_sql = ("marked_hands mh0 "
                    "JOIN hand_players hp ON hp.workspace_id = mh0.workspace_id "
                    "AND hp.hand_id = mh0.hand_id AND hp.player_id = mh0.player_id "
                    "JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id")
        params: list = []
    elif multi:
        from_sql = ("hands h JOIN hand_players hp ON hp.hand_id = h.id "
                    f"AND hp.workspace_id = h.workspace_id AND {subject.pred('hp.player_id')}")
        params = [subject.param]
    else:
        from_sql = ("hands h JOIN hand_players hp ON hp.hand_id = h.id "
                    "AND hp.workspace_id = h.workspace_id AND hp.player_id = ?")
        params = [hero_id]
    where_clauses: list[str] = ["h.workspace_id = ?", hp_scope(session, "hp")]
    n_base = len(where_clauses)
    params.append(workspace_id)

    if position:
        positions = [p.strip().upper() for p in position.split(",") if p.strip()]
        if positions:
            ph = ",".join("?" for _ in positions)
            where_clauses.append(f"hp.position IN ({ph})")
            params.extend(positions)

    if stakes:
        stakes_list = [s.strip() for s in stakes.split(",") if s.strip()]
        if stakes_list:
            ph = ",".join("?" for _ in stakes_list)
            where_clauses.append(f"h.stakes IN ({ph})")
            params.extend(stakes_list)

    if result:
        result_map = {
            "won": "hp.won_bb > 0",
            "lost": "hp.won_bb < 0",
            "big_win": "hp.won_bb > 10",
            "big_loss": "hp.won_bb < -10",
            "breakeven": "hp.won_bb = 0",
        }
        if result in result_map:
            where_clauses.append(result_map[result])

    # In the marked view every row is a mark already (the FROM starts at marked_hands), so a
    # `marked=true` EXISTS would always hold.
    mark_clauses, mark_params = marked_hands.list_filter_sql(
        None if (all_marked and marked) else marked,
        marked_hands.parse_id_list(tag_ids) or None, "h.id", "h.workspace_id", "hp.player_id")
    where_clauses.extend(mark_clauses)
    params.extend(mark_params)

    day_start = int(get_app_settings(db)["day_start_hour"])
    if date_from:
        frag, val = bound_sql("from", date_from, day_start)
        where_clauses.append(frag)
        params.append(val)
    if date_to:
        frag, val = bound_sql("to", date_to, day_start)
        where_clauses.append(frag)
        params.append(val)

    # (With player_id the row join is already `hp.player_id = player_id`, so "the player sat in
    # the hand" holds for every joined row: no extra EXISTS.)

    if scope is not None:
        frag, frag_params = scope.where("h.id")
        where_clauses.append(frag)
        params.extend(frag_params)

    if search:
        where_clauses.append("h.id LIKE ?")
        params.append(f"%{search.strip()}%")

    if hand_ids:
        where_clauses.append("h.id = ANY(?::VARCHAR[])")
        params.append(hand_ids)

    if stat_flag:
        import re
        for flag in stat_flag:
            negate = flag.startswith('!')
            real_flag = flag[1:] if negate else flag
            if not re.match(r'^[a-z_]+$', real_flag):
                continue
            if negate:
                where_clauses.append(f"hp.{real_flag} IS NOT TRUE")
            else:
                where_clauses.append(f"hp.{real_flag} = true")

    if stat_key:
        entry = STAT_REGISTRY.get(stat_key)
        if entry:
            opp_flag = entry.get("opp_flag")
            opp_sql = entry.get("opp_sql")
            opp_is_not_null = entry.get("opp_is_not_null", False)
            extra_where = entry.get("extra_where")
            if opp_sql:
                where_clauses.append(f"({opp_sql})")
            elif opp_flag:
                if opp_is_not_null:
                    where_clauses.append(f"hp.{opp_flag} IS NOT NULL")
                else:
                    where_clauses.append(f"hp.{opp_flag} = TRUE")
            if extra_where:
                where_clauses.append(extra_where)

    # Only the chain filters the subject's rows: each case hand has exactly one subject row, so
    # the list total is the chain's case count (no COUNT query needed).
    # (An alias: the scope selects its case rows, by hand and player: still one row per case.)
    # The session-type clause filters nothing more: the chain's cases are of that type already.
    # (Tournaments 1 added it without moving this count, which turned the shortcut off.)
    known_total = (scope.count if scope is not None and not all_marked
                   and len(where_clauses) == n_base + 1 else None)
    where_sql = (" AND " + " AND ".join(where_clauses)) if where_clauses else ""
    return SimpleNamespace(status="ok", from_sql=from_sql, where_sql=where_sql,
                           params=params, hero_id=hero_id, hero_username=hero_username,
                           all_marked=all_marked, known_total=known_total,
                           row_names=all_marked or multi, hv_street=hv_street)


def _list_actions(items) -> list[dict]:
    return [{"a": it.a, "v": it.v, "h": it.h, "ai": it.ai, "w": it.w} for it in items]


@router.get("/hands", response_model=HandListResponse)
def list_hands(
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    sort: str = Query("played_at"),
    order: str = Query("desc"),
    position: Optional[str] = None,
    stakes: Optional[str] = None,
    result: Optional[str] = None,
    marked: Optional[bool] = Query(None, description="true: only hands marked for the row's player; false: only unmarked"),
    tag_ids: Optional[str] = Query(None, description="Comma list of tag ids; hands carrying any of them (implies marked)"),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    search: Optional[str] = None,
    hand_ids: list[str] | None = Query(None, description="Only these hands (repeat the param): the "
                                       "hands attached to a saved spot. Ids the subject has no "
                                       "row for are left out"),
    stat_flag: list[str] | None = Query(None),
    stat_key: Optional[str] = Query(None),
    player_id: Optional[int] = Query(None),
    alias_id: Optional[int] = Query(None, description="List the rows of this alias's players "
                                    "(app/targets.py) instead of one player's"),
    player_ids: Optional[str] = Query(None, description="Or of an unnamed multi-select of "
                                      "players (comma-separated ids)"),
    workspace_id: int = Query(1),
    chain: Optional[str] = Query(None, description="Reports filter chain: URL-encoded JSON Step[] "
                                 "(frontend/src/lib/reports/types.ts), resolved for player_id "
                                 "or the hero; combined with the other filters with AND. Any "
                                 "chain, even [], keeps only H2N-valid hands (as the Reports "
                                 "counts do)"),
    session_type: Optional[str] = Query(None, description="cash (default) | tournament"),
    hide_non_vpip: bool = Query(False, description="Hand list option: hide hands without the row player's VPIP "
                                "(a walk in the big blind has none either)"),
    known_pockets_only: bool = Query(False, description="Hand list option: only hands with the row player's cards known"),
    postflop_only: bool = Query(False, description="Hand list option: only hands the row player saw the flop in"),
):
    db = _hand_cursor()
    f = _list_filters(
        db, position=position, stakes=stakes, result=result, marked=marked, tag_ids=tag_ids,
        date_from=date_from, date_to=date_to, search=search, stat_flag=stat_flag,
        stat_key=stat_key, player_id=player_id, workspace_id=workspace_id, chain=chain,
        alias_id=alias_id, session=session_query(session_type), player_ids=player_ids,
        hand_ids=hand_ids)
    if f.status == "no_subject":
        return HandListResponse(hands=[], total=0, page=1, per_page=per_page, total_pages=0)
    if f.status == "empty_chain":
        return HandListResponse(hands=[], total=0, page=1, per_page=per_page, total_pages=1)
    from_sql, where_sql, params = f.from_sql, f.where_sql, f.params
    hero_username, row_names = f.hero_username, f.row_names
    # The gear's three hand-list options. Only the list has them:
    # the export always takes every hand of the list's filters.
    option_sql = [sql for on, sql in ((hide_non_vpip, "hp.vpip = TRUE"),
                                      (known_pockets_only, "hp.card1 IS NOT NULL"),
                                      (postflop_only, "hp.saw_flop = TRUE")) if on]
    known_total = f.known_total
    if option_sql:
        where_sql += " AND " + " AND ".join(option_sql)
        known_total = None

    count_sql = f"""
        SELECT COUNT(*)
        FROM {from_sql}
        WHERE 1=1 {where_sql}
    """
    total = known_total
    if total is None:
        total = db.execute(count_sql, params).fetchone()[0]
    total_pages = max(1, math.ceil(total / per_page))

    sort_col = _sort_sql(sort, f)
    sort_dir = "DESC" if order.lower() == "desc" else "ASC"

    offset = (page - 1) * per_page
    hv_value, hv_street = _hand_value_cols(f.hv_street)
    main_sql = f"""
        SELECT h.id, h.played_at, h.stakes, h.bb_amount::DOUBLE,
               hp.position, hp.card1, hp.card2, hp.won_bb::DOUBLE,
               hp.all_in_ev_bb::DOUBLE, h.rit_boards, h.is_cashout, hp.player_id,
               {hv_value}, {hv_street}, h.cash_drop_received::DOUBLE
        FROM {from_sql}
        WHERE 1=1 {where_sql}
        ORDER BY {sort_col} {sort_dir} NULLS LAST, h.played_at DESC, h.id, hp.player_id
        LIMIT ? OFFSET ?
    """
    params.extend([per_page, offset])
    rows = db.execute(main_sql, params).fetchall()

    if not rows:
        return HandListResponse(hands=[], total=total, page=page, per_page=per_page, total_pages=total_pages)

    hand_ids = [r[0] for r in rows]

    # Marks + tags of the row player
    pids_by_row = {(r[0], r[11]) for r in rows}
    marked_set: set = set()
    tags_map: dict = {}
    for pid_ in {pid for _, pid in pids_by_row}:
        ms, tm = marked_hands.marks_for(db, workspace_id, pid_, [h for h, p in pids_by_row if p == pid_])
        marked_set |= {(h, pid_) for h in ms}
        tags_map.update({(h, pid_): t for h, t in tm.items()})

    # Batch fetch board cards by street (Board 1 only for list view). `= ANY(list)`, not
    # `IN (?, ?, ...)`: on DuckDB 2.0 the list is pushed into the scan (raw_text of 50 hands at
    # 100k: ~30 -> ~3 ms); the same on 1.x.
    board_rows = db.execute(
        "SELECT hand_id, street, card FROM board_cards WHERE hand_id = ANY(?::VARCHAR[]) "
        "AND workspace_id = ? AND board_number = 1 ORDER BY hand_id, card_order",
        [hand_ids, workspace_id],
    ).fetchall()
    board_map: dict[str, dict[str, list[str]]] = {}
    for hid, street, card in board_rows:
        board_map.setdefault(hid, {"flop": [], "turn": [], "river": []})
        board_map[hid][street].append(card)

    # Actions and pots from the raw text. (The `actions` table is never written: imports
    # stopped filling it, and every rebuild empties it. 03/F5.)
    raw_by_hand: dict[str, tuple[str, float]] = {}
    for hid, raw_text, bb_amt in db.execute(
        "SELECT id, raw_text, bb_amount::DOUBLE FROM hands WHERE id = ANY(?::VARCHAR[]) AND workspace_id = ?",
        [hand_ids, workspace_id],
    ).fetchall():
        if raw_text:
            raw_by_hand[hid] = (raw_text, float(bb_amt) if bb_amt else 0)

    usernames: dict[int, str] = {}
    if row_names:
        row_pids = sorted({int(r[11]) for r in rows})
        usernames = {int(i): u for i, u in db.execute(
            "SELECT id, username FROM players WHERE id IN (SELECT UNNEST(?::INTEGER[]))", [row_pids]).fetchall()}

    hands = []
    for r in rows:
        hid = r[0]
        bb_amount = float(r[3])

        board = board_map.get(hid, {"flop": [], "turn": [], "river": []})
        row_pid = int(r[11])
        if hid in raw_by_hand:
            raw_text, bb = raw_by_hand[hid]
            # Marked view: from this row's player (a hand can be marked for several)
            hand_acts = parse_actions_from_raw(
                raw_text, usernames.get(row_pid) if row_names else hero_username, bb, net_runout_pot=True)
        else:
            hand_acts = {s: {"actions": [], "pot": 0} for s in ("preflop", "flop", "turn", "river")}

        hands.append(HandSummary(
            id=hid,
            player_id=row_pid,
            played_at=r[1],
            stakes=r[2],
            bb_amount=bb_amount,
            position=r[4],
            card1=r[5],
            card2=r[6],
            won_bb=float(r[7]),
            all_in_ev_bb=float(r[8]) if r[8] is not None else float(r[7]),
            rit_boards=int(r[9]) if r[9] is not None else 1,
            is_cashout=bool(r[10]) if r[10] is not None else False,
            cash_drop=float(r[14] or 0.0),
            marked=(hid, row_pid) in marked_set,
            tags=[TagRef(**t) for t in tags_map.get((hid, row_pid), [])],
            preflop_actions=_list_actions(hand_acts["preflop"]["actions"]),
            flop_cards=board["flop"],
            flop_pot=hand_acts["flop"]["pot"],
            flop_actions=_list_actions(hand_acts["flop"]["actions"]),
            turn_card=board["turn"][0] if board["turn"] else None,
            turn_pot=hand_acts["turn"]["pot"],
            turn_actions=_list_actions(hand_acts["turn"]["actions"]),
            river_card=board["river"][0] if board["river"] else None,
            river_pot=hand_acts["river"]["pot"],
            river_actions=_list_actions(hand_acts["river"]["actions"]),
            hand_value=_hand_value_ref(r[13], r[12]),
        ))

    return HandListResponse(
        hands=hands,
        total=total,
        page=page,
        per_page=per_page,
        total_pages=total_pages,
    )


# ── Biggest calls (Review: a session's hands as facts) ──────────────

# Hands the biggest-calls scan parses at most, the biggest pots first: a call of X bb leaves a
# result of about X bb either way (lost, or won against a bet of at least X), so a capped scan
# misses only small calls and split pots. A Review session is far under it. Not checked against
# Hand2Note: chosen.
BIGGEST_CALLS_SCAN_CAP = 5_000


class BiggestCall(BaseModel):
    hand_id: str
    player_id: int
    #: The player's largest single call of the hand, in big blinds, as written (the call's own
    #: amount, not the total put in on the street).
    call_bb: float
    street: str


class BiggestCallsResponse(BaseModel):
    hands: list[BiggestCall]
    #: Hands with a call of the subject that were read.
    scanned: int
    #: False when the scan stopped at BIGGEST_CALLS_SCAN_CAP.
    complete: bool


def largest_call(streets: dict) -> tuple[float, str] | None:
    """The subject's largest call in `parse_actions_from_raw`'s streets: (bb, street), the earliest
    street among equal amounts; None without a call of theirs."""
    best: tuple[float, str] | None = None
    for street in ("preflop", "flop", "turn", "river"):
        for it in streets[street]["actions"]:
            if it.a != "C" or not it.h:
                continue
            amount = it.f if it.f is not None else (it.v or 0.0)
            if best is None or amount > best[0]:
                best = (float(amount), street)
    return best


@router.get("/hands/biggest-calls", response_model=BiggestCallsResponse)
def biggest_calls(
    limit: int = Query(3, ge=1, le=50),
    player_id: Optional[int] = Query(None),
    alias_id: Optional[int] = Query(None),
    player_ids: Optional[str] = Query(None),
    workspace_id: int = Query(1),
    chain: Optional[str] = Query(None, description="Reports filter chain, as the hand list's"),
    session_type: Optional[str] = Query(None, description="cash (default) | tournament"),
):
    """The hands of the hand list's filters (chain, subject, session type) with the subject's
    largest single calls, biggest first (ties: earlier hand first). Read-only. The Review tab asks
    it for a session's "Biggest calls" (frontend lib/review/brief.ts); the rows themselves come
    from the hand list (`hand_ids`). Only hands with a call of the subject are parsed: money put
    in preflop (VPIP) or a flop / turn / river call."""
    db = _hand_cursor()
    f = _list_filters(
        db, position=None, stakes=None, result=None, marked=None, tag_ids=None,
        date_from=None, date_to=None, search=None, stat_flag=None, stat_key=None,
        player_id=player_id, workspace_id=workspace_id, chain=chain, alias_id=alias_id,
        session=session_query(session_type), player_ids=player_ids)
    if f.status != "ok":
        return BiggestCallsResponse(hands=[], scanned=0, complete=True)
    called = ("(hp.vpip OR COALESCE(hp.flop_calls, 0) > 0 OR COALESCE(hp.turn_calls, 0) > 0 "
              "OR COALESCE(hp.river_calls, 0) > 0)")
    rows = db.execute(
        f"""SELECT h.id, hp.player_id, h.played_at, h.raw_text, h.bb_amount::DOUBLE
            FROM {f.from_sql}
            WHERE 1=1 {f.where_sql} AND {called}
            ORDER BY ABS(hp.won_bb) DESC, h.played_at, h.id, hp.player_id
            LIMIT ?""", [*f.params, BIGGEST_CALLS_SCAN_CAP + 1]).fetchall()
    complete = len(rows) <= BIGGEST_CALLS_SCAN_CAP
    rows = rows[:BIGGEST_CALLS_SCAN_CAP]
    usernames: dict[int, str] = {}
    if f.row_names:
        pids = sorted({int(r[1]) for r in rows})
        usernames = {int(i): u for i, u in db.execute(
            "SELECT id, username FROM players WHERE id IN (SELECT UNNEST(?::INTEGER[]))", [pids]).fetchall()}
    found: list[tuple[float, object, str, int, str]] = []
    with heavy_slot():
        for hid, pid, played_at, raw_text, bb in rows:
            if not raw_text:
                continue
            name = usernames.get(int(pid)) if f.row_names else f.hero_username
            best = largest_call(parse_actions_from_raw(raw_text, name, float(bb or 0)))
            if best is not None and best[0] > 0:
                found.append((best[0], played_at, hid, int(pid), best[1]))
    found.sort(key=lambda x: (-x[0], x[1], x[2], x[3]))
    return BiggestCallsResponse(
        hands=[BiggestCall(hand_id=h, player_id=p, call_bb=round(amount, 2), street=street)
               for amount, _, h, p, street in found[:limit]],
        scanned=len(rows), complete=complete)


# ── Hand detail ──────────────────────────────────────────────────────

EXPORT_CAP = 100_000
# Hands per text fetch of the export stream (~2.4 MB of text). At 214k hands, 100k-hand export:
# 1000 -> 0.75 s of fetches, 2000 -> 0.62 s, 5000 -> 0.45 s.
_EXPORT_FETCH = 2000
_EXPORT_IDS = "_ohm_export_ids"  # Arrow relation of one id chunk, registered on the cursor


def _export_query(db, f, *, sort, order, workspace_id):
    """The export's hands of the list filters `f` (`_list_filters` on `db`), in list order:
    (Arrow table of `(id, ord)`, at most EXPORT_CAP rows, truncated).

    A marked list without a subject has one row per marked (hand, player): one per hand (the
    row first in the sort). Hands are numbered in list order and capped; the texts are fetched
    afterwards by `_export_texts`, a chunk of ids at a time."""
    import pyarrow as pa
    if f.status != "ok":
        return pa.table({"id": pa.array([], pa.string()), "ord": pa.array([], pa.int64())}), False
    sort_col = _sort_sql(sort, f)
    sort_dir = "DESC" if order.lower() == "desc" else "ASC"
    from app.duck import fetch_arrow
    t = fetch_arrow(db, f"""
        WITH s AS (
            SELECT h.id, {sort_col} AS sk, h.played_at AS pa,
                   ROW_NUMBER() OVER (PARTITION BY h.id ORDER BY {sort_col} {sort_dir} NULLS LAST, hp.player_id) AS rn
            FROM {f.from_sql}
            WHERE h.raw_text IS NOT NULL AND h.raw_text <> '' {f.where_sql}
        ), o AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY sk {sort_dir} NULLS LAST, pa DESC, id) AS ord
            FROM s WHERE rn = 1
        )
        SELECT id, ord FROM o WHERE ord <= ? ORDER BY ord
    """, [*f.params, EXPORT_CAP + 1])
    return t.slice(0, EXPORT_CAP), t.num_rows > EXPORT_CAP


def _export_texts(db, ids, workspace_id: int) -> list[str]:
    """Texts of one chunk of `_export_query` ids, in the chunk's order (a hand deleted since
    the ids were read is left out)."""
    from app.duck import register
    register(db, _EXPORT_IDS, ids)
    try:
        return [r[0] for r in db.execute(
            f"SELECT h.raw_text FROM {_EXPORT_IDS} c JOIN hands h "
            "ON h.id = c.id AND h.workspace_id = ? ORDER BY c.ord", [workspace_id]).fetchall()]
    finally:
        db.unregister(_EXPORT_IDS)


_UNSAFE_PATH = re.compile(r'[\\/:*?"<>|]')  # never in a zip folder name (a room name has none)


class _ZipSink:
    """Write-only buffer a ZipFile streams into (no tell/seek: zipfile then writes data
    descriptors), drained by the response generator between writes."""

    def __init__(self):
        self.parts: list[bytes] = []

    def write(self, b) -> int:
        self.parts.append(bytes(b))
        return len(b)

    def flush(self) -> None:
        pass

    def drain(self) -> bytes:
        out, self.parts = b"".join(self.parts), []
        return out


def _by_date_groups(db, ids, workspace_id: int):
    """Export by date (as Hand2Note does): the
    export's ids grouped into `<room>/<year>/<month>/<day>`, the day of the hand's local start
    time (our played_at), in one hands.txt per folder. Returns
    [(folder, file name, [ids in list order], [(site_id, tournament_id)])] in room, date and
    file name order; each tournament is listed once, with the group of its first hand in list
    order (as Hand2Note's export places it: in the day folder of the tournament's first
    exported hand; with the default newest-first order, the latest day)."""
    from app.duck import register
    register(db, _EXPORT_IDS, ids)
    try:
        rows = db.execute(
            f"SELECT c.id, COALESCE(s.name, 'Unknown'), strftime(h.played_at, '%Y/%m/%d'), "
            f"h.site_id, h.tournament_id FROM {_EXPORT_IDS} c "
            "JOIN hands h ON h.id = c.id AND h.workspace_id = ? LEFT JOIN sites s ON s.id = h.site_id "
            "ORDER BY c.ord", [workspace_id]).fetchall()
    finally:
        db.unregister(_EXPORT_IDS)
    groups: dict[tuple[str, str], tuple[list[str], list[tuple[int, int]]]] = {}
    seen: set[tuple[int, int]] = set()
    for hid, room, day, site_id, tid in rows:
        key = (f"{_UNSAFE_PATH.sub('_', room)}/{day}", "hands.txt")
        g = groups.setdefault(key, ([], []))
        g[0].append(hid)
        if tid is not None and (site_id, tid) not in seen:
            seen.add((site_id, tid))
            g[1].append((site_id, tid))
    return sorted(((k[0], k[1], v[0], v[1]) for k, v in groups.items()), key=lambda x: (x[0], x[1]))


def _stream_by_date(cur, ids, workspace_id: int):
    """The zip of the export by date: one hands.txt per room and day
    (hands separated by two blank lines, list order), plus each tournament's stored summary once,
    in the folder of its first hand in list order (`_by_date_groups`), as `<room> tournament # <id>.txt`
    (Hand2Note's export names WPN's .ots; we keep the one .txt name)."""
    import zipfile
    import pyarrow as pa
    sink = _ZipSink()
    try:
        groups = _by_date_groups(cur, ids, workspace_id)
        with zipfile.ZipFile(sink, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for folder, name, hids, tours in groups:
                with zf.open(f"{folder}/{name}", "w") as out:
                    first = True
                    for start in range(0, len(hids), _EXPORT_FETCH):
                        part = hids[start:start + _EXPORT_FETCH]
                        chunk_ids = pa.table({"id": part, "ord": list(range(len(part)))})
                        texts = [t for t in ((x or "").strip() for x in
                                             _export_texts(cur, chunk_ids, workspace_id)) if t]
                        if texts:
                            out.write((("" if first else "\n\n\n") + "\n\n\n".join(texts)).encode("utf-8"))
                            first = False
                        yield sink.drain()
                    if not first:
                        out.write(b"\n")
                for site_id, tid in tours:
                    row = cur.execute(
                        "SELECT raw_text FROM tournament_summaries WHERE workspace_id = ? "
                        "AND site_id = ? AND tournament_id = ?", [workspace_id, site_id, tid]).fetchone()
                    if row and row[0]:
                        zf.writestr(f"{folder}/{folder.split('/')[0]} tournament # {tid}.txt",
                                    row[0].strip() + "\n")
                yield sink.drain()
        yield sink.drain()
    finally:
        cur.close()


@router.get("/hands/export")
def export_hands(
    sort: str = Query("played_at"),
    order: str = Query("desc"),
    format: str = Query("txt", pattern="^txt$"),
    position: Optional[str] = None,
    stakes: Optional[str] = None,
    result: Optional[str] = None,
    marked: Optional[bool] = Query(None),
    tag_ids: Optional[str] = Query(None),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    search: Optional[str] = None,
    stat_flag: list[str] | None = Query(None),
    stat_key: Optional[str] = Query(None),
    player_id: Optional[int] = Query(None),
    alias_id: Optional[int] = Query(None),
    workspace_id: int = Query(1),
    chain: Optional[str] = Query(None),
    session_type: Optional[str] = Query(None),
    player_ids: Optional[str] = Query(None),
    by_date: bool = Query(False, description="Export Hands By Date: a .zip with one "
                          "<room>/<year>/<month>/<day>/hands.txt per room and day (plus the "
                          "tournaments' stored summaries) instead of one .txt"),
):
    """The original hand histories of the whole filtered list (same filters and order as
    GET /api/hands, not just a page): text/plain attachment, hands separated by two blank
    lines, each hand once, at most EXPORT_CAP hands (`X-OHM-Truncated: 1` when capped).
    `by_date`: the same hands as a zip split by room and day (`_stream_by_date`).

    The ordered, capped hand ids come from one query (03/F2); the stream then fetches the texts
    `_EXPORT_FETCH` ids at a time. Only the ids (a few MB) stay in memory for the download, not
    a materialised result of every text (~+200 MB per export at 214k hands, held until the
    client read the last byte). Everything runs on the stream's own cursor: the request's
    cursors are closed when the endpoint returns, and the chain scope is registered on the
    cursor that runs the query."""
    cur = get_db().cursor()
    try:
        # The filters (and the chain scope in them) are built outside the slot: a cold spot
        # resolve takes a slot of its own (chain.resolve), and waiting on another request's
        # resolve of the same chain must not hold an idle slot.
        f = _list_filters(
            cur, position=position, stakes=stakes, result=result, marked=marked,
            tag_ids=tag_ids, date_from=date_from, date_to=date_to, search=search,
            stat_flag=stat_flag, stat_key=stat_key, player_id=player_id,
            workspace_id=workspace_id, chain=chain, alias_id=alias_id,
            session=session_query(session_type), player_ids=player_ids)
        with heavy_slot():
            ids, truncated = _export_query(cur, f, sort=sort, order=order,
                                           workspace_id=workspace_id)
        texts = (_export_texts(cur, ids.slice(0, _EXPORT_FETCH), workspace_id)
                 if ids.num_rows and not by_date else [])
    except BaseException:
        cur.close()
        raise

    if by_date:
        headers = {"Content-Disposition": 'attachment; filename="Mimir Poker hands by date.zip"'}
        if truncated:
            headers["X-OHM-Truncated"] = "1"
        return StreamingResponse(_stream_by_date(cur, ids, workspace_id),
                                 media_type="application/zip", headers=headers)

    def stream():
        nonlocal texts
        try:
            first = True
            for start in range(0, ids.num_rows, _EXPORT_FETCH):
                if start:
                    texts = _export_texts(cur, ids.slice(start, _EXPORT_FETCH), workspace_id)
                chunk = [t for t in ((x or "").strip() for x in texts) if t]
                if chunk:
                    yield (("" if first else "\n\n\n") + "\n\n\n".join(chunk)).encode("utf-8")
                    first = False
            if not first:
                yield b"\n"
        finally:
            cur.close()

    headers = {"Content-Disposition": 'attachment; filename="Mimir Poker hands.txt"'}
    if truncated:
        headers["X-OHM-Truncated"] = "1"
    return StreamingResponse(stream(), media_type="text/plain; charset=utf-8", headers=headers)


@router.get("/hands/{hand_id}", response_model=HandDetail)
def get_hand(hand_id: str, workspace_id: int = Query(1),
             player_id: Optional[int] = Query(None, description="Whose mark/tags to return; defaults to the hero")):
    db = _hand_cursor()
    hero_id = get_hero_player_id(db, workspace_id)
    hero_username = get_hero_username(db, workspace_id)

    hand_row = db.execute(
        "SELECT id, played_at, stakes, bb_amount, table_name, table_size, raw_text, "
        "rit_boards, is_cashout, site_id "
        "FROM hands WHERE id = ? AND workspace_id = ?",
        [hand_id, workspace_id],
    ).fetchone()
    if not hand_row:
        raise HTTPException(status_code=404, detail="Hand not found")

    bb_amount = float(hand_row[3])
    raw_text = hand_row[6] or ""

    # Players
    player_rows = db.execute(
        "SELECT hp.seat, hp.position, p.username, hp.stack_bb, hp.card1, hp.card2, "
        "hp.won_bb, hp.player_id, COALESCE(pc.player_type, 'UNK') "
        "FROM hand_players hp "
        "JOIN players p ON p.id = hp.player_id "
        "LEFT JOIN player_classifications pc ON pc.player_id = p.id AND pc.workspace_id = hp.workspace_id "
        "WHERE hp.hand_id = ? AND hp.workspace_id = ? "
        "ORDER BY hp.seat",
        [hand_id, workspace_id],
    ).fetchall()

    players = []
    player_name_map: dict[int, tuple[str, str]] = {}
    for pr in player_rows:
        player_name_map[pr[7]] = (pr[2], pr[1])
        players.append(HandPlayerDetail(
            seat=pr[0],
            player_id=pr[7],
            position=pr[1],
            username=pr[2],
            stack_bb=float(pr[3]) if pr[3] is not None else 0.0,
            card1=pr[4],
            card2=pr[5],
            won_bb=float(pr[6]),
            is_hero=(pr[7] == hero_id),
            player_type=pr[8] or "UNK",
        ))

    # Board cards — group by board_number (1=primary, 2+=extra boards)
    board_rows = db.execute(
        "SELECT street, card, board_number FROM board_cards WHERE hand_id = ? AND workspace_id = ? ORDER BY board_number, card_order",
        [hand_id, workspace_id],
    ).fetchall()
    board = BoardCards()
    extra_boards_map: dict[int, BoardCards] = {}
    for street, card, bn in board_rows:
        if bn == 1:
            target = board
        else:
            if bn not in extra_boards_map:
                extra_boards_map[bn] = BoardCards()
            target = extra_boards_map[bn]
        if street == "flop":
            target.flop.append(card)
        elif street == "turn":
            target.turn.append(card)
        elif street == "river":
            target.river.append(card)
    extra_boards_list = [extra_boards_map[k] for k in sorted(extra_boards_map.keys())]
    rit_boards = int(hand_row[7]) if hand_row[7] is not None else 1
    is_cashout = bool(hand_row[8]) if hand_row[8] is not None else False
    if is_cashout:
        # Who cashed out (Hand2Note: a player whose cash-out amount is not 0), so the
        # "(EV cashout)" note goes next to that player's result only
        try:
            from app.h2n.replay import parser_for
            from app.money import cashout_amounts
            cashed = cashout_amounts(parser_for(int(hand_row[9])).parse_hand_history(raw_text))
        except Exception:  # noqa: BLE001 - the note is cosmetic
            cashed = {}
        for pl in players:
            pl.is_cashout = pl.username in cashed

    # Build username→position map from player rows
    username_to_position: dict[str, str] = {}
    for pr in player_rows:
        username_to_position[pr[2]] = pr[1]  # pr[2]=username, pr[1]=position

    # Posts and actions from the raw text, amounts as written: a straddle is the straddler's
    # total post, a bet / raise its full size (the hands list caps it at the biggest stack left;
    # Hand2Note's replayer shows the whole shove, side-by-side comparison of 2026-11-02), and an
    # uncalled bet returned is an `uncalled` action at the end of its street
    ss = parse_actions_from_raw(raw_text, hero_username, bb_amount)

    def _detail_action(street: str, pname: str, action: str, amt_bb, all_in: bool = False) -> HandAction:
        is_hero = pname == hero_username
        return HandAction(
            street=street,
            player="Hero" if is_hero else pname,
            position=username_to_position.get(pname, ""),
            action=action,
            amount_bb=amt_bb,
            is_all_in=all_in,
            is_hero=is_hero,
        )

    _POST_ACTION = {"sb": "post_sb", "bb": "post_bb", "ante": "post_ante", "straddle": "straddle"}
    actions: list[HandAction] = [
        _detail_action("preflop", po["p"], _POST_ACTION[po["kind"]], po["v"]) for po in ss["preflop"]["posts"]]

    abbr_to_action = {"R": "raise", "B": "bet", "C": "call", "X": "check", "F": "fold"}
    for street_name in ["preflop", "flop", "turn", "river"]:
        for ai in ss[street_name]["actions"]:
            amt = ai.f if ai.f is not None else ai.v
            actions.append(_detail_action(
                street_name, ai.p or (hero_username if ai.h else ""), abbr_to_action.get(ai.a, ai.a),
                float(amt) if amt is not None else None, bool(ai.ai)))
        for ret in ss[street_name]["returns"]:
            actions.append(_detail_action(street_name, ret["p"], "uncalled", ret["v"]))

    # Mark + tags (the given player, else the hero)
    mark_pid = player_id if player_id is not None else hero_id
    marked_set, tags_map = (marked_hands.marks_for(db, workspace_id, mark_pid, [hand_id])
                            if mark_pid is not None else (set(), {}))

    # Note
    note_row = db.execute(
        "SELECT note FROM hand_notes WHERE hand_id = ? AND workspace_id = ?",
        [hand_id, workspace_id],
    ).fetchone()
    note = note_row[0] if note_row else None

    return HandDetail(
        id=hand_row[0],
        played_at=hand_row[1],
        stakes=hand_row[2],
        bb_amount=bb_amount,
        table_name=hand_row[4],
        table_size=hand_row[5],
        raw_text=raw_text,
        players=players,
        board=board,
        extra_boards=extra_boards_list,
        rit_boards=rit_boards,
        is_cashout=is_cashout,
        actions=actions,
        cash_drop_bb=float(ss["preflop"]["cash_drop"]),
        marked=hand_id in marked_set,
        tags=[TagRef(**t) for t in tags_map.get(hand_id, [])],
        note=note,
    )


# ── Notes ────────────────────────────────────────────────────────────

class NoteBody(BaseModel):
    note: str


@router.put("/hands/{hand_id}/note")
def update_note(hand_id: str, body: NoteBody, workspace_id: int = Query(1)):
    with db_lock():
        db = get_db()
        if not db.execute("SELECT 1 FROM hands WHERE id = ? AND workspace_id = ?", [hand_id, workspace_id]).fetchone():
            raise HTTPException(status_code=404, detail="Hand not found")
        existing = db.execute(
            "SELECT 1 FROM hand_notes WHERE hand_id = ? AND workspace_id = ?", [hand_id, workspace_id]
        ).fetchone()
        if existing:
            db.execute(
                "UPDATE hand_notes SET note = ?, updated_at = CURRENT_TIMESTAMP WHERE hand_id = ? AND workspace_id = ?",
                [body.note, hand_id, workspace_id],
            )
        else:
            db.execute(
                "INSERT INTO hand_notes (hand_id, note, workspace_id) VALUES (?, ?, ?)",
                [hand_id, body.note, workspace_id],
            )
        return {"status": "ok"}


@router.delete("/hands/{hand_id}/note")
def delete_note(hand_id: str, workspace_id: int = Query(1)):
    with db_lock():
        db = get_db()
        db.execute("DELETE FROM hand_notes WHERE hand_id = ? AND workspace_id = ?", [hand_id, workspace_id])
        return {"status": "ok"}
