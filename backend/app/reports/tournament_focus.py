"""Tournament Focus data (POST /api/tournaments/focus; contract
frontend/src/lib/tournaments/types.ts): bb/100 by stack depth first, then the money of the
chain's tournaments.

Depth (`depth`, over the chain's case hands, on every page): bb/100 and EV bb/100 by stack
bucket, by stack bucket x position and by a stage read from the stack. No stored fact says how
many players are left, and blind levels don't compare across structures, so the stage is a proxy
from the player's stack in bb, and it mixes a short stack early with a real late stage.
When everyone was all-in from the ante in some hands, `without_forced_antes` also gives the
rates for the remaining hands. Walks, voluntary all-ins and ordinary side pots still count.
The tournament list counts the forced hands over each whole entry, even on a filtered page.

Money (`blocks`, `rows`): only where the page is about whole tournaments
(`stat_sets.tournament_scope`): a position, action or hand value step leaves `blocks` and `rows`
empty, because a prize can't be cut by those. Every tournament the chain's hands touch counts
whole: its money, its hands and its bb, also when the chain keeps part of it (a date or stack
step). Each account that played the tournament counts once, with its own expenses, payouts
and hands (app/tournament_results.py). A block per currency: amounts are
never added across currencies.

What the data can't say stays visible:
  - `known` counts the tournaments with a stated result (the default reading), `all` counts every
    tournament, a missing result as a loss, as Hand2Note does; both carry `no_result`;
  - a tournament row with no result has no net won and no received amount, never -100 %;
  - a price no source states leaves ROI, ABI, invested and net won (`price_unknown`);
  - a missing rebuy or add-on cost excludes an entry from cost_sample and paid, but not ABI;
  - zero-spend prizes count in net won. ROI and its sample require positive investment,
    which can include purchases made after a free entry;
  - ITM has `not_stated`: `tournament_results.in_the_money`;
  - `received` is the one money-in figure: GG states a single total, so prizes and bounties are
    not reported apart. `bounty_won` adds the stated bounties, `bounty_not_stated` counts the
    knockout tournaments whose source doesn't say;
  - speed None reads "Regular / not stated": the rooms read it from a name, or not at all;
  - `roi_reading` says whether a group may be read at all. The numbers stay, without a verdict.
Rake is not reported: a head without a fee part reads as 0, which would look like a stated fee.
No prize-weighted number exists: no payout table is stored.

GG tournament hands are not in the comparison with Hand2Note, and this screen has no Hand2Note
counterpart: everything chosen here is marked as such.
"""

from __future__ import annotations

from collections import Counter
from typing import Callable, Iterable

from app import tournament_results as tr
from app.concurrency import heavy_slot
from app.reports import stat_sets
from app.reports.chain import POS_SQL, STACK_BB_SQL, Resolution, case_row_filter
from app.reports.split import POSITION_ORDER, plain_groups
from app.reports.spot_tree import STACK_BUCKETS
from app.room_names import room_name

# Not checked against Hand2Note: chosen. A group of tournaments under ROI_MIN_TOURNAMENTS paid
# entries with a result is too small to read, and it takes ROI_ENOUGH_TOURNAMENTS to get past
# tournament variance; in between the number is an early sign only.
ROI_MIN_TOURNAMENTS = 500
ROI_ENOUGH_TOURNAMENTS = 5000
# Not checked against Hand2Note: chosen. Above this share of tournaments without a result, ROI
# says more about which results were imported than about the play.
ROI_MAX_NO_RESULT_SHARE = 0.2
# Not checked against Hand2Note: chosen. Hands under which a bb/100 gets no verdict.
WINRATE_MIN_HANDS = 40_000
# Stack depth in bb, [lo, hi), hi None = no upper end: the spot tree's stack levels, so a depth
# row and a tree level are the same hands.
DEPTH_BUCKETS_BB: tuple[tuple[float, float | None], ...] = tuple(
    (lo, hi) for _key, lo, hi in STACK_BUCKETS)
# Not checked against Hand2Note: chosen. (key, label, lo, hi) of the stage proxy, in bb; each
# edge is an edge of DEPTH_BUCKETS_BB.
STAGE_PROXY: tuple[tuple[str, str, float, float | None], ...] = (
    ("early", "Early", 60, None), ("middle", "Middle", 20, 60), ("late", "Late", 0, 20))
# Not checked against Hand2Note: chosen. Price groups in the tournament's currency, [lo, hi).
BUY_IN_BUCKETS: tuple[tuple[float, float | None], ...] = (
    (0, 5), (5, 25), (25, 100), (100, 500), (500, None))

TOURN_STEP_MAX = 1000     # chain.TournStep: ids one step can hold

_FORMAT_LABELS = {
    tr.TYPE_DEFAULT: "Standard", tr.TYPE_KNOCKOUT: "Knockout", tr.TYPE_SPIN: "Spin",
    tr.TYPE_SHOOTOUT: "Shootout", tr.TYPE_DOUBLE_OR_NOTHING: "Double or Nothing",
    tr.TYPE_BLAST: "Blast", tr.TYPE_FREEROLL: "Freeroll",
}
_FORMAT_ORDER = {k: i for i, k in enumerate(_FORMAT_LABELS)}
_SPEEDS = {"turbo": (1, "Turbo"), "hyper": (2, "Hyper")}
_RESULTS = {True: (0, "cashed", "Cashed"), False: (1, "not_cashed", "Did not cash"),
            None: (2, "not_stated", "Not stated")}


def _bucket_key(lo: float, hi: float | None) -> str:
    return f"{lo:g}+" if hi is None else f"{lo:g}-{hi:g}"


def _bucket_label(lo: float, hi: float | None, unit: str = "") -> str:
    if hi is None:
        return f"{lo:g}{unit} and up"
    return f"Under {hi:g}{unit}" if lo == 0 else f"{lo:g} to {hi:g}{unit}"


def _per100(amount: float, hands: int) -> float | None:
    return amount / hands * 100.0 if hands else None


# ── Money ────────────────────────────────────────────────────────────────


def money_stats(entries: Iterable[tr.HeroTournament], *, assume_losses: bool = False) -> dict:
    """MoneyStats (types.ts) of tournaments in one currency."""
    entries = list(entries)
    s = tr.stats(((e.tournament, e.result) for e in entries), assume_losses=assume_losses)
    itm = {"hits": s["itm"][0], "sample": s["itm"][1], "not_stated": s["itm_not_stated"]}
    speed = {"turbo": 0, "hyper": 0, None: 0}
    received = bb = ev_bb = chips = ev_chips = 0.0
    hands = bounty_not_stated = 0
    for e in entries:
        t, r, f = e.tournament, e.result, e.figures
        speed[t.speed if t.speed in _SPEEDS else None] += 1
        received += r.total_prizes
        bounty_not_stated += t.has_bounty and r.bounty_won is None
        hands += f.hands
        bb += f.bb_won
        ev_bb += f.ev_bb_won
        chips += f.chips_won
        ev_chips += f.ev_chips_won
    return {
        "tournaments": s["tournaments"], "freerolls": s["freerolls"],
        "price_unknown": s["price_unknown"], "cost_sample": s["cost_sample"], "paid": s["paid"],
        "result_known": s["results_known"],
        "no_result": s["tournaments"] - s["results_known"],
        "hands": hands, "bb_won": bb, "ev_bb_won": ev_bb, "bb100": _per100(bb, hands),
        "ev_bb100": _per100(ev_bb, hands), "chips_won": chips, "ev_chips_won": ev_chips,
        "received": received, "bounty_won": s["bounty_won"],
        "bounty_not_stated": bounty_not_stated, "invested": s["invested"],
        "net_won": s["net_won"], "buyins_won": s["buyins_won"], "roi": s["roi"],
        "roi_invested": s["roi_invested"], "abi": s["abi"], "abi_sample": s["abi_sample"],
        "reentries": s["counted_reentries"], "rebuys": s["rebuys"],
        "itm": itm, "turbo": speed["turbo"],
        "hyper": speed["hyper"], "speed_not_stated": speed[None],
    }


def roi_reading(paid_with_result: int, paid_total: int) -> str:
    """How far a group's ROI may be read (RoiReading, types.ts). Only `enough` carries a
    verdict; the group's size comes first, so a small group never reads as a data problem."""
    if not paid_with_result:
        return "no_sample"
    if paid_with_result < ROI_MIN_TOURNAMENTS:
        return "too_few"
    if (paid_total - paid_with_result) / paid_total > ROI_MAX_NO_RESULT_SHARE:
        return "results_missing"
    return "early" if paid_with_result < ROI_ENOUGH_TOURNAMENTS else "enough"


def _views(entries: list[tr.HeroTournament]) -> dict:
    every = money_stats(entries, assume_losses=True)
    known = money_stats(e for e in entries if e.result.result_known)
    return {"known": known, "all": every,
            "roi_reading": roi_reading(known["paid"], every["paid"])}


def _tourn_filter(entries: list[tr.HeroTournament], label: str,
                  rooms: dict[int, str]) -> list[dict] | None:
    """The chain steps that open these tournaments; None when one step can't hold them. The
    step matches the id alone, so it comes with a room step when the group has one room; ids
    that two rooms share can meet in a group of several rooms."""
    ids = sorted({e.tournament.tournament_id for e in entries})
    if len(ids) > TOURN_STEP_MAX:
        return None
    # A tournament step cannot select just one account of an alias in a shared event.
    if any(e.accounts > 1 for e in entries):
        selected = Counter((e.tournament.site_id, e.tournament.tournament_id) for e in entries)
        if any(selected[e.tournament.site_id, e.tournament.tournament_id] < e.accounts
               for e in entries):
            return None
    sites = {e.tournament.site_id for e in entries}
    room = [{"k": "room", "v": [site], "label": rooms.get(site, f"Room {site}")}
            for site in sites] if len(sites) == 1 else []
    return [*room, {"k": "tourn", "v": ids, "label": label}]


# Group keys: entry -> (sort position, key, label)
def _by_format(e: tr.HeroTournament) -> tuple[int, str, str]:
    kind = e.tournament.type
    return _FORMAT_ORDER[kind], kind, _FORMAT_LABELS[kind]


def _by_buy_in(e: tr.HeroTournament) -> tuple[int, str, str]:
    t = e.tournament
    if not t.price_known:
        return len(BUY_IN_BUCKETS) + 1, "price_unknown", "Price not stated"
    if t.is_freeroll:
        return 0, "freeroll", "Freeroll"
    i, (lo, hi) = next((i, b) for i, b in enumerate(BUY_IN_BUCKETS, 1)
                       if b[1] is None or t.entry_cost < b[1])
    return i, _bucket_key(lo, hi), _bucket_label(lo, hi)


def _by_bounty(e: tr.HeroTournament) -> tuple[int, str, str]:
    return (0, "bounty", "Bounty") if e.tournament.has_bounty else (1, "no_bounty", "No bounty")


def _by_speed(e: tr.HeroTournament) -> tuple[int, str, str]:
    speed = e.tournament.speed
    if speed in _SPEEDS:
        return _SPEEDS[speed][0], speed, _SPEEDS[speed][1]
    return 0, "not_stated", "Regular / not stated"


def _by_table_size(e: tr.HeroTournament) -> tuple[int, str, str]:
    size = e.figures.table_size
    if size is None:
        return 1000, "not_stated", "Mixed / not stated"
    return size, str(size), f"{size}-max"


def _by_result(e: tr.HeroTournament) -> tuple[int, str, str]:
    return _RESULTS[tr.in_the_money(e.result, e.tournament)]


_GROUPS: dict[str, Callable[[tr.HeroTournament], tuple[int, str, str]]] = {
    "format": _by_format, "buy_in": _by_buy_in, "bounty": _by_bounty, "speed": _by_speed,
    "table_size": _by_table_size, "result": _by_result,
}


def _group_rows(by: str, entries: list[tr.HeroTournament], rooms: dict[int, str],
                only_block: bool) -> list[dict]:
    """Rows in a fixed order, never by result: a list sorted by ROI reads as a verdict.
    `only_block`: no other currency is on the page, so the `bounty` step opens exactly a
    Bounty row (it has no id limit; next to another currency it would open that one too)."""
    groups: dict[tuple[int, str, str], list[tr.HeroTournament]] = {}
    for e in entries:
        groups.setdefault(_GROUPS[by](e), []).append(e)
    rows = []
    for (_order, key, label), members in sorted(groups.items()):
        step = ([{"k": "bounty", "v": key, "label": label}] if by == "bounty" and only_block
                else _tourn_filter(members, label, rooms))
        rows.append({"key": key, "label": label, "filter": step, **_views(members)})
    return rows


def _block(currency: str | None, entries: list[tr.HeroTournament], rooms: dict[int, str],
           only_block: bool) -> dict:
    return {"currency": currency, "totals": _views(entries),
            "groups": [{"by": by, "rows": _group_rows(by, entries, rooms, only_block)}
                       for by in _GROUPS]}


def _blocks(entries: list[tr.HeroTournament], rooms: dict[int, str]) -> list[dict]:
    by_currency: dict[str | None, list[tr.HeroTournament]] = {}
    for e in entries:
        by_currency.setdefault(e.tournament.currency, []).append(e)
    order = sorted(by_currency, key=lambda c: (-len(by_currency[c]), c or ""))
    return [_block(c, by_currency[c], rooms, len(order) == 1) for c in order]


def _result_source(r: tr.Result) -> str:
    if not r.result_known:
        return "none"
    return "summary" if r.has_summary else "hands"


def _iso(at) -> str | None:
    return None if at is None else at.isoformat()


def tournament_row(e: tr.HeroTournament, rooms: dict[int, str], names: dict[int, str]) -> dict:
    """TournamentRow (types.ts)."""
    t, r, f = e.tournament, e.result, e.figures
    known = r.result_known
    return {
        "site_id": t.site_id, "tournament_id": t.tournament_id, "name": t.name,
        "account": names.get(e.player_id, str(e.player_id)) if e.accounts > 1 else None,
        "currency": t.currency, "first_hand_at": _iso(f.first_hand_at),
        "last_hand_at": _iso(f.last_hand_at), "entry_cost": t.entry_cost, "format": t.type,
        "speed": t.speed, "is_knockout": t.has_bounty, "table_size": f.table_size,
        "total_players": t.total_players or None, "result": _result_source(r),
        "place": r.place or None, "received": r.total_prizes if known else None,
        "bounty_won": r.bounty_won, "itm": tr.in_the_money(r, t),
        "reentries": r.counted_reentries, "rebuys": r.rebuys, "invested": tr.invested(r, t),
        "net_won": tr.net_won(r, t) if known else None, "hands": f.hands,
        "forced_ante_hands": f.forced_ante_hands,
        "chips_won": f.chips_won, "ev_chips_won": f.ev_chips_won, "bb_won": f.bb_won,
        "ev_bb_won": f.ev_bb_won, "filter": _tourn_filter([e], t.name or str(t.tournament_id), rooms),
    }


def _entries(db, res: Resolution) -> list[tr.HeroTournament]:
    """The account entries of the chain's case hands, in order of the first hand."""
    target = res.target
    if target is None or not res.n_cases:
        return []
    pred, params = case_row_filter(db, res, "h.id")
    players = ", ".join(str(int(p)) for p in target.ids)
    keys = db.execute(
        "SELECT h.site_id, h.tournament_id, hp.player_id FROM hands h JOIN hand_players hp "
        "ON hp.workspace_id = h.workspace_id AND hp.hand_id = h.id "
        f"WHERE h.workspace_id = ? AND {target.hands_scope('h')} "
        f"AND hp.player_id IN ({players}) AND {pred} "
        "GROUP BY 1, 2, 3 ORDER BY MIN(h.played_at), 3",
        [res.workspace_id, *params]).fetchall()
    found = tr.hero_tournaments(db, res.workspace_id, keys)
    return sorted(found.values(), key=lambda e: (
        e.figures.first_hand_at is None, e.figures.first_hand_at, e.tournament.site_id,
        e.tournament.tournament_id))


# ── Depth ────────────────────────────────────────────────────────────────


_BUCKET_SQL = "CASE " + " ".join(
    f"WHEN {STACK_BB_SQL} >= {lo}" + (f" AND {STACK_BB_SQL} < {hi}" if hi is not None else "")
    + f" THEN {i}" for i, (lo, hi) in enumerate(DEPTH_BUCKETS_BB)) + " END"


def _bucket_of(stack_bb: float | None) -> int | None:
    if stack_bb is None:
        return None
    return next((i for i, (lo, hi) in enumerate(DEPTH_BUCKETS_BB)
                 if stack_bb >= lo and (hi is None or stack_bb < hi)), None)


def _depth_groups(db, res: Resolution) -> dict[tuple[int | None, str | None, bool], list]:
    """[hands, bb won, EV bb won] per (bucket index, position, forced ante) of the case hands."""
    if res.sql:
        keys = [_BUCKET_SQL, POS_SQL, "COALESCE(h.forced_ante_all_in, FALSE)"]
        return {k: [acc.hands, acc.won_bb, acc.ev_bb] for k, acc in plain_groups(db, res, keys)}
    # Spot records do not carry the hand flag. Only fetch the exceptional ids.
    forced = {r[0] for r in db.execute(
        "SELECT id FROM hands WHERE workspace_id = ? AND session_type = 'tournament' "
        "AND forced_ante_all_in", [res.workspace_id]).fetchall()}
    out: dict[tuple[int | None, str | None, bool], list] = {}
    with heavy_slot():
        for h in res.cases:
            sums = out.setdefault((_bucket_of(h.stack_bb), h.pos, h.hid in forced), [0, 0.0, 0.0])
            sums[0] += 1
            sums[1] += h.won_bb
            sums[2] += h.ev_bb
    return out


def _depth_values(sums: Iterable[list]) -> dict:
    hands = bb = ev_bb = 0
    for n, won, ev in sums:
        hands += n
        bb += won
        ev_bb += ev
    return {"hands": hands, "bb100": _per100(bb, hands), "ev_bb100": _per100(ev_bb, hands),
            "enough_hands": hands >= WINRATE_MIN_HANDS}


def _stack_step(lo: float, hi: float | None, label: str) -> dict:
    return {"k": "stack", "lo": lo, "hi": hi, "label": label}


def depth(db, res: Resolution) -> dict:
    """DepthBlock (types.ts)."""
    groups = _depth_groups(db, res)
    buckets, cells, stages = [], [], []
    for i, (lo, hi) in enumerate(DEPTH_BUCKETS_BB):
        key, label = _bucket_key(lo, hi), _bucket_label(lo, hi, " bb")
        stack = _stack_step(lo, hi, label)
        buckets.append({"key": key, "label": label, "lo": lo, "hi": hi, "filter": [stack],
                        **_depth_values(v for k, v in groups.items() if k[0] == i)})
        for pos in POSITION_ORDER:
            parts = [groups[k] for k in ((i, pos, False), (i, pos, True)) if k in groups]
            if parts:
                cells.append({"bucket": key, "position": pos,
                              "filter": [stack, {"k": "pos", "v": [pos], "label": pos}],
                              **_depth_values(parts)})
    for key, label, lo, hi in STAGE_PROXY:
        inside = {i for i, (b_lo, b_hi) in enumerate(DEPTH_BUCKETS_BB)
                  if b_lo >= lo and (hi is None or (b_hi is not None and b_hi <= hi))}
        step_label = f"{label} ({_bucket_label(lo, hi, ' bb')})"
        stages.append({"key": key, "label": label, "lo": lo, "hi": hi,
                       "filter": [_stack_step(lo, hi, step_label)],
                       **_depth_values(v for k, v in groups.items() if k[0] in inside)})
    without = (_depth_values(v for k, v in groups.items() if not k[2])
               if any(k[2] for k in groups) else None)
    return {**_depth_values(groups.values()), "without_forced_antes": without,
            "stack_not_stated": sum(v[0] for k, v in groups.items() if k[0] is None),
            "buckets": buckets, "cells": cells, "stages": stages}


def focus(db, res: Resolution) -> dict:
    """TournamentFocusResponse (types.ts) of a tournament target's resolution."""
    scope = stat_sets.tournament_scope(res.chain)
    entries = _entries(db, res) if scope == "tournaments" else []
    rooms = {i: room_name(name) for i, name in db.execute("SELECT id, name FROM sites").fetchall()}
    with heavy_slot():      # a walk over every tournament per group and reading
        blocks = _blocks(entries, rooms)
        rows = [tournament_row(e, rooms, res.names) for e in entries]
    return {
        "scope": scope,
        "depth": depth(db, res),
        "blocks": blocks,
        "rows": rows,
        "thresholds": {"roi_min_tournaments": ROI_MIN_TOURNAMENTS,
                       "roi_enough_tournaments": ROI_ENOUGH_TOURNAMENTS,
                       "roi_max_no_result_share": ROI_MAX_NO_RESULT_SHARE,
                       "winrate_min_hands": WINRATE_MIN_HANDS},
    }
