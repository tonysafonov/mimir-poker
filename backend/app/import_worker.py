"""The CPU half of an import or rebuild batch: parse, stat flags, money, Arrow columns.

`process(task)` runs either in the import job thread (small imports, auto-import ticks, the
fallback after a worker crash) or in a spawned worker process of the import pool
(app/import_pool.py). Same code, same output, so the database is identical either way.

This module may import only the pure compute modules and pyarrow: a spawned worker imports it
(and nothing else of the app), so it must not pull in FastAPI, DuckDB or app.db. Worker-local
caches (the equity memo, h2n shapes, hand-value LRUs) are pure memos: splitting them across
processes changes speed, never values.

The returned hand_players table carries each player as (site_id, username) instead of
player_id, and `id` = the row's position in the batch: the main process resolves the player
ids (first-appearance order) and adds the hand_players id base (import_hands._insert_tables).
"""

from __future__ import annotations

import gc
import os
import time
import traceback
from datetime import timedelta as _timedelta
from operator import itemgetter
from typing import NamedTuple

import pyarrow as pa

import app.parsers as _parsers
from app import clock as _clock
from app.bet_facts import ANSWER_COLUMNS, BET_COLUMNS, bet_facts
from app.hand_facts import FACT_COLUMNS, hand_facts
from app.import_columns import (
    BOARD_COLS, HANDS_COLS, HP_BET_ANSWERS_COLS, HP_BETS_COLS, HP_WORKER_BASE_COLS,
    REBUILD_HANDS_COLS, STAT_FLAG_KEYS,
)
from app.money import compute_hand_money, rake_columns, round2_half_even, winnings_by_opponent
from app.stat_flags import compute_stat_flags_and_seq

_FLAGS = itemgetter(*STAT_FLAG_KEYS)

ID_ERROR = "Could not extract hand ID"


class Task(NamedTuple):
    """One batch of hands (picklable: it crosses the process boundary).

    texts: hand texts in import order; None stands for a hand whose id could not be extracted
        (counted as an error at its place, like _parse_batch did).
    parser: the parser module's name (`app.parsers.<name>`) for an import; None for a rebuild,
        where `site_ids` names each text's site.
    workspace: the workspace of every hand (import), or one per text (rebuild).
    date_range: (date_from, date_to, day_start_hour) of an import's date filter, or None. Passed
        as data and turned into the predicate here (a closure doesn't pickle).
    shifts: {site_id: hours} the room time zone shifts applied to the stored times
        (app/clock_db.applied_shifts: the database stays on one clock until a rebuild applies
        a changed setting); played_at = clock.shifted_local(played_at_utc, shift). The date
        range is checked on that shifted local time.
    """
    seq: int
    texts: list
    parser: str | None
    workspace: int | list
    with_ev: bool
    rebuild: bool = False
    site_ids: list | None = None
    date_range: tuple | None = None
    shifts: dict | None = None
    repair: bool = False   # the hand_repair setting: read refused GG cash hands repaired


class Result(NamedTuple):
    seq: int
    hands: pa.Table | None
    hp: pa.Table | None
    board: pa.Table | None
    rit: pa.Table | None  # rebuild: re-parsed hands columns (REBUILD_HANDS_COLS)
    facts: pa.Table | None  # hp_row_facts rows (hp_id = batch position of the hand_players row)
    hand_count: int       # hands in the tables
    errors: int
    error_details: list
    out_of_range: int
    t_parse: float
    t_stats: float
    t_money: float
    pid: int
    t_facts: float = 0.0
    # hp_bets / hp_bet_answers rows (app/bet_facts.py; hp_id and bet_hp_id = batch positions of
    # the hand_players rows, like `facts`)
    bets: pa.Table | None = None
    answers: pa.Table | None = None


_range_cache: dict = {}


def _in_range(spec):
    if spec is None:
        return None
    fn = _range_cache.get(spec)
    if fn is None:
        from app.date_filters import played_at_filter
        fn = _range_cache[spec] = played_at_filter(*spec)
    return fn


def process(task: Task) -> Result:
    """Parse, stat flags and money for every hand of `task`, then its Arrow tables.

    Per-hand failures are counted, never raised (the same accounting as _parse_batch for an
    import and _rebuild_rows for a rebuild)."""
    in_range = _in_range(task.date_range)
    parser = getattr(_parsers, task.parser) if task.parser else None
    by_site = _parsers.PARSER_BY_SITE_ID
    shifts = task.shifts or {}
    per_text_ws = isinstance(task.workspace, list)
    prepared: list = []  # (parsed, player_stats, money, workspace_id, stored facts, bet facts)
    rit_rows: list = []
    errors = 0
    details: list[str] = []
    out_of_range = 0
    t_parse = t_stats = t_money = t_facts = 0.0
    for i, text in enumerate(task.texts):
        if text is None:
            errors += 1
            details.append(ID_ERROR)
            continue
        try:
            t0 = time.perf_counter()
            if task.rebuild:
                p = by_site.get(task.site_ids[i])
                if p is None:
                    errors += 1
                    continue
                parsed = p.parse_hand_history(text)
                apply_shift(parsed, shifts)
            else:
                parsed = parser.parse_hand_history(text)
                apply_shift(parsed, shifts)
                if in_range is not None and not in_range(parsed.played_at):
                    out_of_range += 1
                    continue
            t1 = time.perf_counter()
            stats, seq = compute_stat_flags_and_seq(parsed)
            if task.repair and _needs_repair(parsed, stats):
                fixed = _repaired(parsed, text, shifts)
                if fixed is not None:
                    parsed = fixed
                    stats, seq = compute_stat_flags_and_seq(parsed)
            t2 = time.perf_counter()
            money = compute_hand_money(parsed, with_ev=task.with_ev)
            t3 = time.perf_counter()
            facts = hand_facts(parsed, seq, stats)
            bets = hand_bets(parsed, seq, stats)
            t4 = time.perf_counter()
            t_parse += t1 - t0
            t_stats += t2 - t1
            t_money += t3 - t2
            t_facts += t4 - t3
            prepared.append((parsed, stats, money, task.workspace[i] if per_text_ws else task.workspace,
                             facts, bets))
            if task.rebuild:
                bb = _main_bb(parsed, money)
                tour = parsed.tournament
                rit_rows.append((parsed.hand_id, parsed.rit_boards, money.is_cashout, money.forced_ante_all_in,
                                 parsed.stakes, float(parsed.sb_amount), float(bb),
                                 parsed.played_at_utc,
                                 getattr(p, "CLOCK", None) == _clock.LOCAL,
                                 parsed.session_type,
                                 tour.tournament_id if tour is not None else None,
                                 parsed.level,
                                 float(parsed.ante) if parsed.ante is not None else None,
                                 parsed.text_repair, float(parsed.bb_amount),
                                 task.workspace[i] if per_text_ws else task.workspace))
        except Exception as e:
            errors += 1
            if task.rebuild:
                traceback.print_exc()
            else:
                details.append(f"Hand parse error: {str(e)}")
    if task.rebuild and per_text_ws:
        # The rebuild used to write a chunk per workspace (in order of first appearance in the
        # chunk): keep that row order, so hand_players ids come out the same
        groups: dict = {}
        for item in prepared:
            groups.setdefault(item[3], []).append(item)
        prepared = [item for group in groups.values() for item in group]
    hands, hp, board, facts, bets, answers = build_columns(prepared, with_hands=not task.rebuild)
    rit = None
    if rit_rows:
        cols = dict(zip(REBUILD_HANDS_COLS, (list(c) for c in zip(*rit_rows))))
        cols["pu"] = pa.array(cols["pu"], pa.timestamp("us"))
        cols["tid"] = pa.array(cols["tid"], pa.int64())
        cols["lvl"] = pa.array(cols["lvl"], pa.int16())
        cols["ante"] = pa.array(cols["ante"], pa.float64())
        cols["rep"] = pa.array(cols["rep"], pa.string())
        cols["ws"] = pa.array(cols["ws"], pa.int32())
        rit = pa.table(cols)
    return Result(task.seq, hands, hp, board, rit, facts, len(prepared), errors, details,
                  out_of_range, t_parse, t_stats, t_money, os.getpid(), t_facts, bets, answers)


def _needs_repair(parsed, stats) -> bool:
    """A GG cash hand the H2N rules refuse (h2n_valid FALSE on its rows), or whose blind posts
    set a big blind other than the table's (app/hand_repair.py)."""
    if parsed.site_id != _parsers.ggpoker.SITE_ID or parsed.is_tournament:
        return False
    return (any(s.get("h2n_valid") is False for s in stats.values())
            or _odd_blind(parsed))


def _odd_blind(parsed) -> bool:
    from app.money import big_blind_unit
    return big_blind_unit(parsed) != parsed.bb_amount


def _repaired(parsed, text: str, shifts: dict):
    """The hand read from its repaired text (app/hand_repair.py), or None. raw_text is the
    repaired text (money and the H2N rules read it); stored_text keeps the download."""
    from app.hand_repair import repair
    fix = repair(text, odd_blind=_odd_blind(parsed))
    if fix is None:
        return None
    out = _parsers.ggpoker.parse_hand_history(fix.text)
    apply_shift(out, shifts)
    out.text_repair = fix.note
    out.stored_text = parsed.stored_text or parsed.raw_text
    return out


def apply_shift(parsed, shifts: dict) -> None:
    """The room's time zone shift on a parsed hand's played_at (clock.shifted_local)."""
    shift = shifts.get(parsed.site_id) if shifts else None
    if shift and parsed.played_at_utc is not None:
        parsed.played_at_shifted_utc = parsed.played_at_utc + _timedelta(hours=shift)
        parsed.played_at = _clock.shifted_local(parsed.played_at_utc, shift)


def _won_from_ref(parsed, player_stats: dict, money) -> None:
    """Fill each player's h2n_won_from_ref: what he won from the player in his h2n_vs_seat
    (money.winnings_by_opponent), in the hand currency; stays None without a reference seat."""
    refs = [(u, st.get("h2n_vs_seat")) for u, st in player_stats.items()
            if st.get("h2n_vs_seat") is not None]
    if not refs:
        return
    name_of = {s["seat"]: s["username"] for s in parsed.seats}
    won_from = winnings_by_opponent(money)
    for u, seat in refs:
        ref = name_of.get(seat)
        if ref is not None and u in money.players:
            player_stats[u]["h2n_won_from_ref"] = float(won_from.get(u, {}).get(ref, 0))


def _main_bb(parsed, money):
    """The hand's big blind for bb values: Hand2Note's main blind, else the parser's."""
    return money.main_blind or parsed.bb_amount


def build_columns(prepared: list, with_hands: bool = True):
    """(hands, hand_players, board_cards, hp_row_facts, hp_bets, hp_bet_answers) Arrow tables of
    (parsed, player_stats, money, workspace_id[, stored facts[, bet facts]]) items; None for an
    empty table. hands is None when with_hands is False (rebuild: the hands rows stay). Values
    are exactly what import_hands wrote before the pool (same Python values, so the same Arrow
    types); hand_players as described in the module doc. The stored facts ({username: rows},
    app/hand_facts.py) and the bet facts (`hand_bets`) are computed here when an item doesn't
    bring them (single-hand inserts); their rows carry the batch position of their hand_players
    row as hp_id (and bet_hp_id), like hand_players.id. Every row gets `h2n_bets` (its number of
    hp_bets rows, -1 when the hand's bet facts failed).
    """
    hands_cols = {k: [] for k in HANDS_COLS} if with_hands else None
    base = {k: [] for k in HP_WORKER_BASE_COLS}
    flag_rows: list = []
    board_cols = {k: [] for k in BOARD_COLS}
    (b_id, b_hand, b_seat, b_pos, b_stack, b_stack_bb, b_c1, b_c2, b_won, b_won_bb, b_rake,
     b_rake_bb, b_jp, b_jp_bb, b_ev, b_ws, b_tour, b_won_chips, b_ev_chips, b_tplace,
     b_twon, b_tbounty, b_trebuy, b_taddon, b_site,
     b_user) = (base[k] for k in HP_WORKER_BASE_COLS)
    bd_hand, bd_street, bd_card, bd_order, bd_ws, bd_num = (board_cols[k] for k in BOARD_COLS)
    f_hp: list = []
    f_ws: list = []
    f_rows: list = []
    b_rows: list = []     # hp_bets rows: (hp position, workspace, *BET_COLUMNS)
    a_rows: list = []     # hp_bet_answers rows: (hp position, workspace, bettor position, ...)
    row = 0
    for item in prepared:
        parsed, player_stats, money, workspace_id = item[:4]
        if len(item) > 5:
            facts, bets = item[4], item[5]
        else:
            seq = _sequence(parsed, player_stats)
            facts = item[4] if len(item) > 4 else hand_facts(parsed, seq, player_stats)
            bets = hand_bets(parsed, seq, player_stats)
        if bets is None:
            for st in player_stats.values():
                st["h2n_bets"] = -1
            hp_at = None
        else:
            hp_at = {}
            for uname, st in player_stats.items():
                st["h2n_bets"] = len(bets[0].get(uname, ()))
        # Every bb value divides by Hand2Note's main blind (money.big_blind_unit), stored as
        # hands.bb_amount so bb columns convert back to dollars
        bb_amount = _main_bb(parsed, money)
        bb_f = float(bb_amount) if bb_amount else 0.0
        hid = parsed.hand_id
        site_id = parsed.site_id
        if hands_cols is not None:
            hands_cols["id"].append(hid)
            hands_cols["site_id"].append(site_id)
            hands_cols["played_at"].append(parsed.played_at)
            hands_cols["game_type"].append(parsed.game_type)
            hands_cols["game_mode"].append(parsed.game_mode)
            # The table's stakes as the parser reads them, also when the blind posts set
            # another main blind: a damaged post ("posts small blind $0.62" at $0.02/$0.05,
            # main blind $1.24) must not label or filter the hand as another stake
            # (H2N-COMPATIBLE-STATS.md 2.2; not checked against Hand2Note, which groups
            # Results by the main blind: our choice)
            hands_cols["stakes"].append(parsed.stakes)
            hands_cols["sb_amount"].append(float(parsed.sb_amount))
            hands_cols["bb_amount"].append(bb_f)
            hands_cols["table_name"].append(parsed.table_name)
            hands_cols["table_size"].append(parsed.table_size)
            hands_cols["button_seat"].append(parsed.button_seat)
            hands_cols["raw_text"].append(parsed.stored_text or parsed.raw_text)
            hands_cols["cash_drop_received"].append(float(parsed.cash_drop_received))
            hands_cols["workspace_id"].append(workspace_id)
            hands_cols["rit_boards"].append(parsed.rit_boards)
            hands_cols["is_cashout"].append(money.is_cashout)
            hands_cols["forced_ante_all_in"].append(money.forced_ante_all_in)
            hands_cols["played_at_utc"].append(parsed.played_at_utc)
            hands_cols["played_at_shifted_utc"].append(parsed.played_at_shifted_utc
                                                       or parsed.played_at_utc)
            tour = parsed.tournament
            hands_cols["session_type"].append(parsed.session_type)
            hands_cols["tournament_id"].append(tour.tournament_id if tour is not None else None)
            hands_cols["tournament_level"].append(parsed.level)
            hands_cols["ante"].append(float(parsed.ante) if parsed.ante is not None else None)
            hands_cols["text_repair"].append(parsed.text_repair)
            hands_cols["limit_bb"].append(float(parsed.bb_amount))
        hero_cards = parsed.hero_cards
        mplayers = money.players
        # A tournament hand's amounts are chips: its money columns (won, rake, jackpot) stay
        # 0, so no cash reader can add chips to dollars; the result goes to won_chips /
        # won_ev_chips. The bb columns are filled for both (chips / main blind, as Hand2Note does).
        is_tour = parsed.is_tournament
        t_results = parsed.tournament_results
        _won_from_ref(parsed, player_stats, money)
        for s in parsed.seats:
            uname = s["username"]
            cards = hero_cards.get(uname)
            # Money as Hand2Note counts it (app/money.py): a GG Cash Drop counts as
            # winnings, rake is split per pot, all-in EV per pot.
            pm = mplayers.get(uname)
            if pm is not None:
                net_won = float(pm.won)
                rake, jackpot = rake_columns(parsed, pm)
                won_ev = pm.won_ev
            else:
                net_won = rake = jackpot = won_ev = 0.0
            stack = float(s["stack"])
            if hp_at is not None:
                hp_at[uname] = row
            b_id.append(row)
            row += 1
            b_hand.append(hid)
            b_site.append(site_id)
            b_user.append(uname)
            b_seat.append(s["seat"])
            b_pos.append(s["position"])
            b_stack.append(stack)
            if bb_f:
                b_stack_bb.append(stack / bb_f)
                # Winnings rounded to cents before dividing by the BB (as Hand2Note's bb
                # values come out)
                b_won_bb.append(round2_half_even(net_won) / bb_f)
                b_rake_bb.append(rake / bb_f)
                b_jp_bb.append(jackpot / bb_f)
                b_ev.append(won_ev / bb_f)
            else:
                b_stack_bb.append(0.0)
                b_won_bb.append(0.0)
                b_rake_bb.append(0.0)
                b_jp_bb.append(0.0)
                b_ev.append(0.0)
            b_c1.append(cards[0] if cards else None)
            b_c2.append(cards[1] if cards else None)
            b_ws.append(workspace_id)
            if is_tour:
                b_won.append(0.0)
                b_rake.append(0.0)
                b_jp.append(0.0)
                b_tour.append(True)
                b_won_chips.append(net_won)
                b_ev_chips.append(won_ev)
            else:
                b_won.append(net_won)
                b_rake.append(rake)
                b_jp.append(jackpot)
                b_tour.append(False)
                b_won_chips.append(None)
                b_ev_chips.append(None)
            tr = t_results.get(uname) if t_results else None
            if tr is not None:
                b_tplace.append(tr.place)
                b_twon.append(float(tr.won))
                b_tbounty.append(float(tr.bounty_won))
                b_trebuy.append(float(tr.rebuy))
                b_taddon.append(float(tr.addon))
            else:
                b_tplace.append(None)
                b_twon.append(None)
                b_tbounty.append(None)
                b_trebuy.append(None)
                b_taddon.append(None)
            # One tuple of every stat flag per row (instead of ~100 appends)
            flag_rows.append(_FLAGS(player_stats[uname]))
            if cards and cards[0] is not None:
                for fr in facts.get(uname, ()):
                    f_hp.append(row - 1)
                    f_ws.append(workspace_id)
                    f_rows.append(fr)
        if hp_at:
            bet_rows, answer_rows = bets
            for uname, rows in bet_rows.items():
                at = hp_at.get(uname)
                if at is not None:
                    for r in rows:
                        b_rows.append((at, workspace_id, *r))
            for uname, rows in answer_rows.items():
                at = hp_at.get(uname)
                if at is not None:
                    for r in rows:
                        bettor = hp_at.get(r[0])
                        if bettor is not None:
                            a_rows.append((at, workspace_id, bettor, *r[1:]))
        for street, cards in parsed.board_cards.items():
            for i, card in enumerate(cards):
                bd_hand.append(hid)
                bd_street.append(street)
                bd_card.append(card)
                bd_order.append(i + 1)
                bd_ws.append(workspace_id)
                bd_num.append(1)
        for bn, extra_board in enumerate(parsed.extra_boards, start=2):
            for street, cards in extra_board.items():
                for i, card in enumerate(cards):
                    bd_hand.append(hid)
                    bd_street.append(street)
                    bd_card.append(card)
                    bd_order.append(i + 1)
                    bd_ws.append(workspace_id)
                    bd_num.append(bn)
    hp = None
    if b_id:
        cols = dict(base)
        cols["won_chips"] = pa.array(cols["won_chips"], pa.float64())
        cols["won_ev_chips"] = pa.array(cols["won_ev_chips"], pa.float64())
        # Typed: most batches have only None here
        cols["t_place"] = pa.array(cols["t_place"], pa.int16())
        for k in ("t_won", "t_bounty_won", "t_rebuy", "t_addon"):
            cols[k] = pa.array(cols[k], pa.float64())
        for k, col in zip(STAT_FLAG_KEYS, zip(*flag_rows)):
            cols[k] = list(col)
        hp = pa.table(cols)
    if hands_cols and hands_cols["id"]:
        # Typed: a batch of cash hands only has None in these columns
        hands_cols["tournament_id"] = pa.array(hands_cols["tournament_id"], pa.int64())
        hands_cols["tournament_level"] = pa.array(hands_cols["tournament_level"], pa.int16())
        hands_cols["ante"] = pa.array(hands_cols["ante"], pa.float64())
        hands_cols["text_repair"] = pa.array(hands_cols["text_repair"], pa.string())
    hands = pa.table(hands_cols) if hands_cols and hands_cols["id"] else None
    board = pa.table(board_cols) if bd_hand else None
    facts_tbl = None
    if f_hp:
        cols = {"hp_id": pa.array(f_hp, pa.int64()), "workspace_id": pa.array(f_ws, pa.int32())}
        for k, col, typ in zip(FACT_COLUMNS, zip(*f_rows), _FACT_TYPES):
            cols[k] = pa.array(col, typ)
        facts_tbl = pa.table(cols)
    return (hands, hp, board, facts_tbl, bet_table(b_rows, HP_BETS_COLS),
            bet_table(a_rows, HP_BET_ANSWERS_COLS))


# Arrow schemas of the bet tables (app/import_columns.py; names checked against app/bet_facts.py)
assert tuple(c for c, _ in HP_BETS_COLS) == ("hp_id", "workspace_id") + BET_COLUMNS
assert (tuple(c for c, _ in HP_BET_ANSWERS_COLS)
        == ("hp_id", "workspace_id") + ANSWER_COLUMNS)
_SCHEMAS: dict = {}


def bet_table(rows: list, spec: tuple) -> pa.Table | None:
    """hp_bets / hp_bet_answers rows (tuples in the order of `spec`, app/import_columns.py) as
    an Arrow table; None without rows."""
    if not rows:
        return None
    schema = _SCHEMAS.get(spec)
    if schema is None:
        schema = _SCHEMAS[spec] = pa.schema([(c, getattr(pa, t)()) for c, t in spec])
    return pa.Table.from_arrays([pa.array(col, f.type) for col, f in zip(zip(*rows), schema)],
                                schema=schema)


def hand_bets(parsed, seq, player_stats: dict):
    """The hand's bet facts (`app.bet_facts.bet_facts`: bets and answers by name), or None
    when there is no sequence or the facts fail (every row gets h2n_bets = -1 then). Positions
    are the rows' h2n_pos, as the background fill reads them."""
    if seq is None:
        return None
    try:
        return bet_facts(seq, {u: st.get("h2n_pos") for u, st in player_stats.items()})
    except Exception:
        import logging
        logging.getLogger(__name__).warning(
            "bet facts of hand %s failed", getattr(parsed, "hand_id", "?"), exc_info=True)
        return None


# Arrow types of FACT_COLUMNS (the hp_row_facts column types, app/db.py)
_FACT_TYPES = (pa.uint8(), pa.uint8(), pa.uint64(), pa.uint64(), pa.uint32(), pa.uint32(),
               pa.uint16(), pa.uint8(), pa.float64(), pa.uint64(), pa.float64(), pa.float64(),
               pa.float64(), pa.float64(), pa.float64(), pa.list_(pa.float64()))
assert len(_FACT_TYPES) == len(FACT_COLUMNS)


def _sequence(parsed, player_stats):
    """The hand's H2N sequence for items without stored facts (None when the H2N layer
    failed for the hand: no facts then, like the import)."""
    if not any(st.get("h2n_first") is not None for st in player_stats.values()):
        return None
    try:
        from app.h2n.sequence import build_sequence
        return build_sequence(parsed)
    except Exception:
        return None


# ── Worker process setup (the pool's initializer) ──

_IMPORTED_AT = time.perf_counter()


def init_worker(gc_threshold: int | None = 50_000) -> None:
    """Pool initializer: exit with the parent, and a calmer GC.

    A worker holds a write end of the pool's queues, so it never sees EOF when the parent is
    killed (kill -9, or Electron giving up on a slow shutdown): without the watchdog it would
    live on forever. gc.freeze() keeps the imported modules out of every collection; the
    higher gen-0 threshold collects less often while thousands of small objects per hand are
    created and dropped (no reference cycles to speak of)."""
    _start_parent_watchdog()
    if gc_threshold:
        gc.freeze()
        gc.set_threshold(gc_threshold, 50, 100)


def ready(_=None) -> tuple[int, float]:
    """Warm-up probe: (pid, seconds since this module was imported in the worker)."""
    return os.getpid(), time.perf_counter() - _IMPORTED_AT


def _start_parent_watchdog() -> None:
    import multiprocessing as mp
    import threading
    parent = mp.parent_process()
    if parent is None:
        return

    def watch() -> None:
        from multiprocessing.connection import wait
        wait([parent.sentinel])
        os._exit(0)

    threading.Thread(target=watch, name="parent-watchdog", daemon=True).start()
