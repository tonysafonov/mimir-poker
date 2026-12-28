"""Upper tabs of a Reports page: Stats ("smart report"), Preflop Range, Hand Strength, and
the quick-filter list.

Stats (`spot`): the page recipe of the chain's page context
(app/reports/stat_sets.py: which stats, their groups, captions and formats; values from
split.stat_values over the case hands). Stats with a next step are clickable, as in Hand2Note: VPIP / PFR /
3Bet / Continuation Bet Flop / 2nd Barrel Turn / 3rd Barrel (action stats that are a
quick action's: `row` steps V01 / V02 / P07 / C01 / C02 / C03, the rows their values count), WTSD
and Won Hand (`result`
steps; page "Went to Showdown" / "Won Hand") and every next-action stat (`next` / `faced` steps,
with the street the recipe names). Our C01-C03 are the single-raised-pot rows (see
QUICK_FILTER_KEYS below), so their pages hold fewer hands than Hand2Note's quick actions, the
same hands the stat counts. Not clickable there: Ag., WWSF%, W%SD, money and profit stats, 4Bet
Range (no action stat). A hand-value page's Opp-s to hit are the case hands of the chain
without its last hand-value step that have a hand value on that street (Hand2Note's
spot sample: a hand that saw the street with known cards counts in a hand-value filter at
least as a sample; split.hand_value_opps applies that rule, to the page and to its split rows).
The Sessions recipes (`recipe`: session / table / villain) are the same recipes with the kind
fixed.

Rakeback / Bonus (stat_sets docstring): the cached response keeps their inputs (`_money`:
the target's accounts, the case rows' rake per account and the case hands' first and last
day) and `apply_money_config` fills them from Configuration > Rakeback / Bonuses on every
request, so a settings change shows at once without a rebuild or a cache flush. Rakeback =
the sum over the accounts of rake paid x the account's percent / 100 (as Hand2Note counts it); Bonus = the sum of the
accounts' bonuses dated from the first to the last case hand's day, both included.
Where we differ on purpose: Hand2Note counts every bonus of the
report player's accounts whatever its date (its date range never narrows to the hands; each
bonus is counted once). We differ because a report filtered to last month would show every
bonus ever entered; ours keeps the bonuses of the days the report's hands cover, and a page
without hands has none. The Stats tab hides Rakeback while no account has a percent and Bonus
while no bonus is entered (as in Hand2Note). Bonus amounts are
summed as entered, as hand amounts of different currencies are.

An unnamed multi-select target (Target.multi) adds no played time (as in Hand2Note): Duration,
Hands / h, EV Won / h and Avg. Tables have no value.

Samples: Won / Won EV / Won bb carry the hand count as their sample, as Hand2Note's money and
blind values do (the Stats tab shows it below 15); Ag. has none shown. Formats are Hand2Note's
stat units (frontend/src/lib/reports/types.ts `ValueFormat`): Hits Per 1000 Hands is a
unit-less number ("ratio", one decimal below 10), not a count.

Preflop Range: the 169 classes of the case hands with known hero cards and their summed
Action Profit in bb (`_rec_ap`); `level` 1-4 is
our own shade of the class's density (hands / combos: pairs 6, suited 4, offsuit 12) against
the mean density of the classes that have hands, banded by factors of two on a log scale
(ratio < 1/2 -> 1, < 1 -> 2, < 2 -> 3, 2 or more -> 4; `range_response`); a class without
hands is 0, so the lowest level stays distinct from an empty cell.

Hand Strength: the case hands' hand-value category on every postflop street
(`hv_<street>`), per street every category in order plus "Other" when it has hands, with the
hand count, `pct` (count x 100 / known, 0-100), the summed Action Profit in bb, the weak flag
and the category's description (the row tooltip); per street Known Hands, the weak count and
Weak % (100 x weak / known, null without hands) and whether any category has a non-zero Action
Profit (`show_ap`); `street` = the street the page opens on (`relevant_street`).
Open item: Hand2Note counts a run-it-twice hand once per board (each board has its own hand
value); we store one `hv_<street>` per player, from the first board, so such a hand counts once
(rare; would need a per-board column and a STAT_VERSION bump).
"""

from __future__ import annotations

from app.h2n.rows import ROWS
from app.hand_value import OTHER, OTHER_DESCRIPTION, STREET_CATEGORIES, category_info
from app.reports import spots
from app.reports.chain import (CLASSES, ORDER, Resolution, card_class, card_class_sql,
                               case_filter)
from app.duck import fetch_arrow
from app.reports import stat_sets
from app.reports.split import (
    _FACT_AP, FAST_FOLD_TABLES, Acc, _response_bytes, action_table, alt_profits, facts_case_acc,
    group_played,
    group_times, hand_value_opps, page_category, per_tournament_values, plain_acc,
    stat_values, won_from_user,
)

# Clickable Stats-tab stats -> the row step a click adds (the rows their values count; Cbet
# Flop / 2BTurn / 3BRiver: the Reports rows of Hand2Note's report stats, app/h2n/rows.py)
_ROW_FILTERS = {"vpip": ("V01", "VPIP"), "pfr": ("V02", "PFR"), "threebet": ("P07", "3-Bet"),
                "cbet_flop": ("RC01", "Continuation Bet Flop"),
                "barrel2_turn": ("RC02", "2nd Barrel Turn"), "barrel3": ("RC03", "3rd Barrel")}
# Hand2Note's hand-result filters (the new page's title and chip)
_RESULT_FILTERS = {"wtsd": ("postflop_showdown", "Showdown after flop action"),
                   "won_hand": ("won_hand", "Won Hand")}


def _case_acc(db, res: Resolution) -> Acc:
    """Acc of the case hands (Action Profit, pot, weak and vs.-user sums of the player's own hit
    actions); `opps` = the opportunity hands."""
    if res.facts is not None:
        return facts_case_acc(db, res)
    if res.plain:
        acc = plain_acc(db, res)
        acc.opps = res.n_cases
        return acc
    acc = Acc()
    for h in res.cases:
        acc.add(h, h.ap if h.hit_hero else None, h.pot, h.hit[0] if h.hit else None, h.vs)
    acc.opps = len(res.hands)
    return acc


def spot(db, res: Resolution) -> dict:
    """Stats tab response (cached on the resolution; `apply_money_config` turns it into the
    answer). `total_hands`: every hand of the player (the page-0 header's count)."""
    cat = page_category(res)
    hv_opps = _hand_value_opps(db, res) if cat.kind == "hand_value" else None
    return res.memo(("spot",), lambda: _build(db, res, cat, None, hv_opps),
                    size=_response_bytes)


def recipe(db, res: Resolution, name: str) -> dict:
    """The Sessions recipes over the chain's case hands, never clickable: the session, table,
    opponent ("villain") or tournament category's recipe (stat_sets.recipe), whatever the chain
    is. "tournament" is the page a session's Tournaments row opens: Hand2Note shows the
    Default recipe there (our tournament step sets no hit point, so the page is a plain page),
    with the chain's tournament scope."""
    cat = _recipe_category(res, name)
    return res.memo(("recipe", name), lambda: _build(db, res, cat, name, None),
                    size=_response_bytes)


def _spot(db, res: Resolution) -> dict:
    """`spot` without the cache, settings applied (tests)."""
    cat = page_category(res)
    return apply_money_config(db, _build(
        db, res, cat, None, _hand_value_opps(db, res) if cat.kind == "hand_value" else None))


def _recipe(db, res: Resolution, name: str) -> dict:
    """`recipe` without the cache, settings applied (tests)."""
    return apply_money_config(db, _build(db, res, _recipe_category(res, name), name, None))


def _recipe_category(res: Resolution, name: str) -> stat_sets.Category:
    kind = {"session": "session", "table": "table", "villain": "opponent",
            "tournament": "default"}[name]
    session = res.target.session if res.target is not None else "cash"
    return stat_sets.with_session(stat_sets.Category(kind=kind), session, res.chain,
                                  multi=_multi(res))


def _multi(res: Resolution) -> bool:
    return res.target is not None and res.target.multi


def _hand_value_opps(db, res: Resolution) -> int | None:
    """Opp-s to hit of a hand-value page (split.hand_value_opps: the rule its split rows use
    too), resolved here, outside any heavy slot."""
    return hand_value_opps(db, res.workspace_id, res.target, res.chain)


def _build(db, res: Resolution, cat: stat_sets.Category, recipe_name: str | None,
           hv_opps: int | None) -> dict:
    kind = stat_sets.spot_kind(cat)
    items = stat_sets.recipe(cat)
    if recipe_name is not None:
        # the Sessions recipes are Hand2Note's Sessions report: no Bonus
        items = [(i, g) for i, g in items if i != "bonus"]
    ids = [i for i, _g in items]
    nd = stat_sets.needs(ids)
    acc = _case_acc(db, res)
    if hv_opps is not None:
        acc.opps = hv_opps
    ts = None
    if nd["time"] and not _multi(res):
        if any(i in ids for i in ("duration", "avg_tables")):
            ts = group_times(db, res).get(None)
        else:
            ts = group_played(db, res).get(None)
    deep = None
    if nd["tables"] or nd["alt"]:
        deep = {"next": action_table(db, res, "next") if nd["tables"] else {},
                "faced": action_table(db, res, "faced") if nd["tables"] else {},
                "alt": alt_profits(db, res) if nd["alt"] else {}}
    if res.plain and "avg_pot" in ids and any(st.k == "result" for st in res.chain):
        # a hand-end hit without a hit action: the final pots (decoded, so a slot of its own)
        acc.pot, acc.pot_n = res.memo(("final_pots",), lambda: _final_pots(db, res),
                                      heavy=True)
    v = stat_values(acc, res.report_hands, default_stats=stat_sets.uses_default_stats(cat),
                    ts=ts, deep=deep)
    if "won_from_user" in ids and res.target is not None:
        wfu = won_from_user(db, res)
        v["won_from_user"] = sum(wfu.get(pid, 0.0) for pid in res.target.ids)
    if any(i in stat_sets.TOURNAMENT_STATS for i in ids):
        v.update(tournament_values(db, res, v["won_ev"]))
    stats = [_stat(res, sid, group, v, clickable=recipe_name is None) for sid, group in items]
    out = {"hands": res.n_cases, "kind": kind,
           "hit_label": res.ctx.name if res.has_spot else None, "stats": stats}
    if recipe_name is None:
        out["total_hands"] = res.total_hands
    if cat.session == "cash":
        from app.reports.chain import report_currency
        out["currency"] = report_currency(db, res)
        for stat in stats:
            if stat["format"] == "money":
                stat["currency"] = out["currency"]
                if out["currency"] is None:
                    stat["value"] = None
    if ("rakeback" in ids or "bonus" in ids) and out.get("currency", "USD"):
        out["_money"] = {**money_inputs(db, res), "currency": out.get("currency", "USD")}
    return out


def _final_pots(db, res: Resolution) -> tuple[float, int]:
    """Sum and count of the case hands' final pots in bb (popup_records.final_pot_bb: the
    player's report hand): Average Pot Size of a plain chain whose hit is the hand end (a
    `result` step; Hand2Note shows the final pot there)."""
    from app.popup_records import final_pot_bb
    from app.reports.chain import SeqSource, iter_case_seqs
    total, n = 0.0, 0
    for recs, blobs in iter_case_seqs(db, res):
        src = SeqSource(db, res.workspace_id, blobs)
        src.prefetch_missing([h.hid for h in recs if blobs.get(h.hid) is None])
        for h in recs:
            seq = src.get(h.hid)
            p = res.seat(seq, h.pid) if seq is not None else None
            pot = final_pot_bb(seq, p) if p is not None else None
            if pot is not None:
                total += pot
                n += 1
    return total, n


def money_inputs(db, res: Resolution) -> dict:
    """The data Rakeback and Bonus read (module docstring): the target's accounts, rake paid
    per account over the case rows, the first and last case hand's day (ISO dates, None
    without hands)."""
    from app.reports.chain import _RAKE, case_row_filter
    t = res.target
    out = {"pids": list(t.ids) if t is not None else [], "rake": {}, "first": None,
           "last": None}
    if t is None or not t.ids or not res.n_cases:
        return out
    pred, params = case_row_filter(db, res, "h.id")
    rows = db.execute(
        f"SELECT hp.player_id, SUM(CAST({_RAKE} AS DOUBLE)), MIN(h.played_at), "
        f"MAX(h.played_at) FROM hand_players hp JOIN hands h ON hp.hand_id = h.id "
        f"AND hp.workspace_id = h.workspace_id WHERE hp.workspace_id = ? "
        f"AND {t.pred('hp.player_id')} AND {t.hp_scope('hp')} AND {pred} "
        f"GROUP BY hp.player_id ORDER BY hp.player_id",
        [res.workspace_id, t.param, *params]).fetchall()
    firsts = [r[2] for r in rows if r[2] is not None]
    lasts = [r[3] for r in rows if r[3] is not None]
    out["rake"] = {str(int(r[0])): float(r[1] or 0.0) for r in rows}
    out["first"] = min(firsts).date().isoformat() if firsts else None
    out["last"] = max(lasts).date().isoformat() if lasts else None
    return out


def money_values(db, money: dict) -> dict:
    """{"rakeback", "bonus", "has_rakeback", "has_bonuses"} of `money_inputs` under the current
    Configuration > Rakeback / Bonuses."""
    from app import config_sections as cfg
    pids = money["pids"]
    has_rb = bool(cfg.get_value(db, "rakeback")["players"])
    has_bonus = bool(cfg.get_value(db, "bonuses")["bonuses"])
    rates = cfg.rakeback_rates(db, pids) if has_rb else {}
    rakeback = sum(r * rates.get(int(pid), 0.0) for pid, r in money["rake"].items())
    bonus = 0.0
    if has_bonus and money["first"] is not None:
        lo, hi = money["first"], money["last"]
        bonus = sum(float(b["amount"]) for b in cfg.bonuses_of(db, pids)
                    if lo <= b["date"] <= hi and b.get("currency", "USD") == money.get("currency", "USD"))
    return {"rakeback": rakeback, "bonus": bonus, "has_rakeback": has_rb,
            "has_bonuses": has_bonus}


def apply_money_config(db, out: dict) -> dict:
    """A Stats tab response with Rakeback / Bonus filled from the settings (hidden while
    nothing is configured) and the private inputs dropped. Responses without them pass."""
    money = out.get("_money")
    if money is None:
        return out
    mv = money_values(db, money)
    stats = []
    for st in out["stats"]:
        sid = st["id"]
        if sid == "rakeback":
            if not mv["has_rakeback"]:
                continue
            st = {**st, "value": mv["rakeback"]}
        elif sid == "bonus":
            if not mv["has_bonuses"]:
                continue
            st = {**st, "value": mv["bonus"]}
        stats.append(st)
    return {**{k: v for k, v in out.items() if k != "_money"}, "stats": stats}


def tournament_buy_ins(db, res: Resolution) -> tuple[int, list[float]]:
    """(tournament count, the known buy-ins) of the case hands' tournaments (Hand2Note's
    Tournament Count: each tournament once, keyed by its id alone, also over an alias's
    accounts); a buy-in from the `tournaments` table (the hand headers)."""
    if not res.n_cases or res.target is None or not res.target.is_tournament:
        return 0, []
    pred, params = case_filter(db, res, "h.id")
    rows = db.execute(
        "SELECT h.tournament_id, MAX(t.buy_in) FROM hands h LEFT JOIN tournaments t "
        "ON t.workspace_id = h.workspace_id AND t.site_id = h.site_id "
        "AND t.tournament_id = h.tournament_id "
        f"WHERE h.workspace_id = ? AND {res.target.hands_scope('h')} AND {pred} "
        "GROUP BY h.tournament_id ORDER BY h.tournament_id",
        [res.workspace_id, *params]).fetchall()
    return len(rows), [float(b) for _t, b in rows if b is not None]


def tournament_values(db, res: Resolution, won_ev: float) -> dict:
    """The per-tournament stats of a page (stat_sets.TOURNAMENT_STATS) from its case hands'
    tournaments; `won_ev`: the hands' chips won EV."""
    n, buy_ins = tournament_buy_ins(db, res)
    return per_tournament_values(n, buy_ins, won_ev)



def _stat(res: Resolution, sid: str, group: str, v: dict, clickable: bool) -> dict:
    d = stat_sets.stat_def(sid)
    sample = v.get(d.sample) if d.sample else None
    session = res.target.session if res.target is not None else "cash"
    out = {"id": sid, "caption": d.caption, "value": v.get(sid), "sample": sample,
           "format": stat_sets.fmt_for(d, session), "group": group}
    if d.abbrev and d.name != d.abbrev:
        out["title"] = d.name
    if d.winnings:
        out["winnings"] = True
    if sid == "avg_tables" and v.get(FAST_FOLD_TABLES):
        out["fast_fold"] = True   # no table count: fast-fold hands (split.FAST_FOLD_TABLES)
    if not clickable:
        return out
    nx = stat_sets.parse_next(sid)
    if nx is not None:
        which, street, key = nx
        if sample:
            sname = spots.STREETS[street]
            ctx = (spots.next_spot(res.ctx, street, key) if which == "next"
                   else spots.faced_spot(res.ctx, street, key))
            out["filter"] = {"k": which, "street": sname, "a": key, "label": ctx.name}
    elif sid in _ROW_FILTERS:
        key, label = _ROW_FILTERS[sid]
        out["filter"] = {"k": "row", "key": key, "label": label}
    elif sid in _RESULT_FILTERS:
        flag, label = _RESULT_FILTERS[sid]
        out["filter"] = {"k": "result", "v": flag, "label": label}
    return out


def _combos(cls: str) -> int:
    return 6 if len(cls) == 2 else 4 if cls.endswith("s") else 12


# Action Profit of a case hand in the range tabs (Preflop Range cells, Hand Strength rows), bb:
# - a hand-start chain (no spot step) has no hit action: 0 (Hand2Note shows 0);
# - the player's own hit action: its Action Profit (`HandRec.ap`, fact-backed `_FACT_AP`);
# - a villain's hit action: the player's next own action after it (`HandRec.ap_next`), as the
#   Preflop Range report scores it. Hand2Note's Hand
#   Strength report reads the villain action's own profit instead (the player's EV plus the
#   villain's investment, a number without meaning); we don't copy that and use the Preflop
#   Range rule for both tabs.
def _rec_ap(h) -> float:
    if h.hit_hero:
        return h.ap or 0.0
    return h.ap_next or 0.0


def _ap_sql(res: Resolution) -> str | None:
    """Per-row Action Profit SQL of a SQL-backed resolution (None: always 0)."""
    if res.facts is None:
        return None
    return f"COALESCE({_FACT_AP}, 0.0)"


def _case_table(db, res: Resolution, cols: str):
    """Arrow table of `cols` (+ `ap`) over a SQL-backed resolution's case hands, in hand order
    (sums over it are the same floats as the per-record loop)."""
    ap = _ap_sql(res) or "0.0"
    return fetch_arrow(db, f"SELECT {cols}, CAST({ap} AS DOUBLE) AS ap "
                           f"{res.from_sql} WHERE {res.where}{ORDER}", res.params)


def _group_sums(tbl, key: str) -> list[tuple]:
    """(key, hands, summed ap) per value of column `key` (Arrow, single-threaded, in order)."""
    agg = tbl.group_by(key, use_threads=False).aggregate([("ap", "sum"), ([], "count_all")])
    return [(d[key], d["count_all"], d["ap_sum"]) for d in agg.to_pylist()]


def preflop_range(db, res: Resolution) -> dict:
    """Preflop Range tab response (cached on the resolution)."""
    return res.memo(("range",), lambda: _preflop_range(db, res), size=lambda d: 64 * 1024)


def _preflop_range(db, res: Resolution) -> dict:
    """`cells`: every class with its case hands, their summed Action Profit in bb (`ap_bb`;
    the tab shows ap_bb / hands, Hand2Note's "Show Action Profit, bb/hand") and the density
    level (module docstring)."""
    counts = {c: 0 for c in CLASSES}
    ap = {c: 0.0 for c in CLASSES}
    total = 0
    if res.sql:
        if res.n_cases:
            for cls, n, a in _group_sums(_case_table(db, res, f"{card_class_sql()} AS k"), "k"):
                if cls in counts:
                    counts[cls] = n
                    ap[cls] = a or 0.0
                    total += n
    else:
        for h in res.cases:
            cls = card_class(h.card1, h.card2)
            if cls is None:
                continue
            counts[cls] += 1
            ap[cls] += _rec_ap(h)
            total += 1
    return range_response(counts, ap, total)


def range_response(counts: dict[str, int], ap: dict[str, float], total: int) -> dict:
    """The Range response shape from per-class hand counts and summed Action Profit (shared with
    the stat popup's per-action heat maps, `general_popup.compute_action_ranges`).

    ``level`` shades a cell (our own banding): a class's density is its hands per dealt combo
    (6 for a pair, 4 suited, 12 offsuit), compared with the mean density of the classes that
    have hands. The bands are symmetric on a log scale around that mean, a factor of two each
    way: 1 = under half the mean, 2 = half the mean up to the mean, 3 = the mean up to twice
    it, 4 = twice the mean or more; 0 = no hands. A uniform range is all level 3."""
    dens = [counts[c] / _combos(c) for c in CLASSES if counts[c]]
    avg = sum(dens) / len(dens) if dens else 0.0
    cells = []
    for c in CLASSES:
        n = counts[c]
        level = 0
        if n and avg:
            ratio = n / _combos(c) / avg
            level = 1 if ratio < 0.5 else 2 if ratio < 1 else 3 if ratio < 2 else 4
        cells.append({"cls": c, "hands": n, "ap_bb": ap[c], "level": level})
    return {"total": total, "cells": cells}


_HS_STREETS = ("flop", "turn", "river")
# A summed Action Profit within this of 0 counts as 0 (float noise of bb divisions); Hand2Note
# shows the column when any category's profit is not 0.
_AP_EPS = 1e-9


def relevant_street(res: Resolution) -> str:
    """The Hand Strength street a page opens on: the street of the chain's hit point, a
    preflop (or hand-start) one -> flop (as Hand2Note does)."""
    if any(s.k == "result" for s in res.chain):
        return "river"      # a hand-result filter's hit is the hand end (River in Hand2Note)
    st = res.ctx.street if res.has_spot else 0
    return _HS_STREETS[st - 1] if st and 1 <= st <= 3 else "flop"


def hand_strength(db, res: Resolution) -> dict:
    """Hand Strength tab response, every postflop street at once (cached on the resolution)."""
    return res.memo(("strength",), lambda: _hand_strength(db, res), size=lambda d: 24 * 1024)


def _strength_street(street: str, counts: dict[int, int], ap: dict[int, float]) -> dict:
    known = sum(counts.values())
    indices = list(range(len(STREET_CATEGORIES[street])))
    if counts.get(OTHER):
        indices.append(OTHER)
    rows = []
    weak = 0
    for i in indices:
        info = category_info(street, i)
        n = counts.get(i, 0)
        if info["weak"]:
            weak += n
        rows.append({"key": info["key"], "label": info["label"],
                     "description": OTHER_DESCRIPTION if i == OTHER else info["description"],
                     "hands": n, "pct": n * 100.0 / known if known else 0.0,
                     "ap_bb": ap.get(i, 0.0), "weak": bool(info["weak"])})
    return {"street": street, "known": known, "weak": weak,
            "weak_pct": 100.0 * weak / known if known else None,
            # Hand2Note also hides the column under its database option "exclude hand strength
            # when next bet or raise" (default off); we have no such option.
            "show_ap": any(abs(r["ap_bb"]) > _AP_EPS for r in rows), "rows": rows}


def _hand_strength(db, res: Resolution) -> dict:
    counts: list[dict[int, int]] = [{}, {}, {}]
    ap: list[dict[int, float]] = [{}, {}, {}]
    if res.sql:
        if res.n_cases:
            tbl = _case_table(db, res, "hp.hv_flop, hp.hv_turn, hp.hv_river")
            for si, street in enumerate(_HS_STREETS):
                for idx, n, a in _group_sums(tbl.select([f"hv_{street}", "ap"]), f"hv_{street}"):
                    if idx is not None:
                        counts[si][int(idx)] = n
                        ap[si][int(idx)] = a or 0.0
    else:
        for h in res.cases:
            a = _rec_ap(h)
            for si, idx in enumerate(h.hv):
                if idx is None:
                    continue
                idx = int(idx)
                counts[si][idx] = counts[si].get(idx, 0) + 1
                ap[si][idx] = ap[si].get(idx, 0.0) + a
    return {"street": relevant_street(res),
            "streets": [_strength_street(st, counts[si], ap[si])
                        for si, st in enumerate(_HS_STREETS)]}


# The Quick Filters tab lists Hand2Note's slots first, in its order (preflop column, then
# postflop column), then Mimir Poker's extras (`h2n` false). The items are matcher rows:
#  - the postflop slots are the Reports rows RC01, RC02, RC03, RM01, RC07, RC08
#    (app/h2n/rows.py `_R_ROWS`): Hand2Note 4.1.261's quick actions. Continuation Bet Flop / Missed C-Bet
#    Flop need the hero's last preflop action to be a raise (3-bet and 4-bet pots count);
#    2nd / 3rd Barrel have no preflop condition and accept a flop raise as the last action;
#    Call / Raise Continuation Bet Flop take any last preflop call and a villain's
#    continuation bet. General's C01, C02, C03, M01, C07 and C08 (single-raised pots) stay the
#    General screen's rows;
#  - P01 (H:R[first_raise], iso-raises included) is Hand2Note's Open Raise;
#    P02 (H:R[opening], app/h2n/rows.py: the opening raise from any seat, no position condition)
#    is its Raise 1st In.
#  - Hand2Note's Steal is that set with the hero on the Button, Small Blind or
#    Big Blind; we have no matcher row for it (P02 + a BTN / SB position step gives the same
#    hands, but a quick filter here is one row step), so it is listed as missing.
# Missing items (no matcher row): Call Raise 1st In (overcalls of a 1st-in raise, iso-raised pots
# left out; our P06 is the opposite set), Call 3-Bet, Open 4Bet, Raise Limpers, Squeeze 2
# Players, Steal, Call 2nd Barrel Turn, Float Turn. Adding them needs new matcher rows and a
# STAT_VERSION bump. Hand2Note's third column (hand facts) is the dialog's own: All-in Preflop /
# All-in Flop are the `allin` step there (lib/reports/steps.ts); the others are recorded in
# FilterDialog.tsx.
QUICK_FILTER_KEYS = (
    # Hand2Note's preflop column: Did Vpip, Open Raise, Raise 1st In,
    # [Call Raise 1st In], 3-Bet, [Call 3-Bet], 4-Bet, [Open 4Bet], [Raise Limpers],
    # [Squeeze 2 Players], Squeeze, [Steal], Limp ([] = missing)
    "V01", "P01", "P02", "P07", "P13", "P24", "P22",
    # its postflop column: Continuation Bet Flop, 2nd Barrel Turn, 3rd Barrel, Missed
    # Continuation Bet Flop, Call Continuation Bet Flop, [Call 2nd Barrel Turn], Raise
    # Continuation Bet Flop, [Float Turn]
    "RC01", "RC02", "RC03", "RM01", "RC07", "RC08",
    # ours, not in Hand2Note's list
    "P06", "P03", "P19", "P20", "P21", "P23", "C04", "C12", "N01", "C05", "C06",
)
_H2N_SLOTS = frozenset(QUICK_FILTER_KEYS[:13])

# Hand2Note's English caption where it differs from the General row's name
# (the quick actions' names).
_QUICK_CAPTION = {
    "V01": "Did Vpip",
    "P01": "Open Raise",
    "P02": "Raise 1st In",
    "RC01": "Continuation Bet Flop",
    "RC02": "2nd Barrel Turn",
    "RM01": "Missed Continuation Bet Flop",
    "RC07": "Call Continuation Bet Flop",
    "RC08": "Raise Continuation Bet Flop",
}


def quick_filters() -> list[dict]:
    return [{"key": k, "label": _QUICK_CAPTION.get(k, spots.ROW_SPOTS[k][0]), "group": ROWS[k].street,
             "h2n": k in _H2N_SLOTS}
            for k in QUICK_FILTER_KEYS]


__all__ = ["spot", "recipe", "preflop_range", "hand_strength", "quick_filters",
           "apply_money_config", "money_inputs", "money_values"]
