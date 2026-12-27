"""Reports backend (app/reports/, app/api/reports_lite.py) on 20k generated GG hands.

The bench sample (tests/fixtures/bench_sample_20k.txt, hero "Hero") is imported once per
module into an in-memory database. Spot numbers are checked against the General screen
(same matcher rows), plain steps against direct SQL counts.
"""

from __future__ import annotations

import json
import struct
import time
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.general import compute_general
from app.api.import_hands import _compute_financials, _flush_batch, reset_import_cache
from app.db import init_schema
from app.h2n.rows import sql_case, sql_opp
from app.hand_facts import ROW_ID
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history, split_hands
from app.reports import chain as chain_mod
from app.stat_flags import compute_stat_flags

BENCH = Path(__file__).parent / "fixtures" / "bench_sample_20k.txt"

P01 = [{"k": "row", "key": "P01"}]
C01 = [{"k": "row", "key": "C01"}]


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("flushed_20k")   # this module's own copy (conftest.py, bench_dbs.py)
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


@pytest.fixture(scope="module")
def hero_id(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


@pytest.fixture(scope="module")
def general(bench_db, hero_id):
    g = compute_general(bench_db, hero_id, 1)
    return {cid: (c.cases, c.opps) for cid, c in g.cells.items() if c.kind == "action"}


def _post(client, path: str, chain: list, **extra) -> dict:
    r = client.post(f"/api/reports/{path}", json={"workspace_id": 1, "chain": chain, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def _split(client, chain: list, typ: str) -> dict:
    return _post(client, "split", chain, type=typ)


def _rows(split: dict) -> dict[str, dict]:
    return {r["caption"]: r for r in split["rows"]}


def _co(row: dict) -> tuple[int, int]:
    return row["values"]["hands"], row["values"]["opps"]


def _spot_numbers(client, chain: list) -> tuple[int, int]:
    d = _post(client, "spot", chain)
    sv = next(s for s in d["stats"] if s["id"] == "stat_value")
    return d["hands"], sv["sample"]


# ── (a) row step = General ───────────────────────────────────────────────


def test_row_spot_equals_general(client, general):
    assert _spot_numbers(client, P01) == general["preflop.open_raise.Total"]
    assert _spot_numbers(client, C01) == general["postflop.cbet.Flop"]
    assert _spot_numbers(client, [{"k": "row", "key": "P03"}]) == general["preflop.fold_to_3bet.Total"]
    d = _post(client, "spot", P01)
    assert d["kind"] == "hero_raise" and d["hit_label"] == "Raise 1st In"


def test_hand_start_raise_is_the_first_in_raise(client):
    # Next Actions at the hand start: the player's own action
    # counts when no VPIP action comes before it, i.e. an opening raise (row P02's line
    # `pre: H:R[open]`); iso-raises belong to the separate limp groups.
    chain = [{"k": "next", "street": "preflop", "a": "raise"}]
    assert _spot_numbers(client, chain) == _spot_numbers(client, [{"k": "row", "key": "P02"}])
    rows = _rows(_split(client, [], "next_actions"))
    assert rows["Raise, Preflop"]["filter"]["a"] == "raise"
    assert {"Facing Limp · Raise, Preflop", "BB vs Limp · Raise, Preflop",
            "BB vs SB Complete · Raise, Preflop", "Fold vs. Raise, Preflop"} <= rows.keys()


def test_quick_filter_group_counts(client, bench_db, hero_id):
    """One page's quick filters are one group (as Hand2Note counts quick filters): two preflop
    rows are an opportunity when both had theirs and a case when both were taken; a preflop +
    flop pair counts as the earlier one taken then the flop one, the same as two chained
    rows."""
    grp = [{"k": "row", "key": "V01", "grp": 1}, {"k": "row", "key": "P01", "grp": 1}]
    cases = _count(bench_db, hero_id, f"{sql_case('V01')} = 1 AND {sql_case('P01')} = 1")
    opps = _count(bench_db, hero_id, f"{sql_opp('V01')} = 1 AND {sql_opp('P01')} = 1")
    assert 0 < cases < opps
    assert _spot_numbers(client, grp) == (cases, opps)
    # the same rows one after another need VPIP taken first: fewer opportunities
    assert _spot_numbers(client, [{"k": "row", "key": "V01"}, {"k": "row", "key": "P01"}])[1] < opps
    pair = [{"k": "row", "key": "C01", "grp": 1}, {"k": "row", "key": "P01", "grp": 1}]
    assert _spot_numbers(client, pair) == _spot_numbers(client, P01 + C01)


# ── (b) Next Actions rows ────────────────────────────────────────────────


def test_next_actions_after_open_raise(client, general):
    s = _split(client, P01, "next_actions")
    rows = _rows(s)
    assert [r["caption"] for r in s["rows"]] == [
        "Fold to 3-Bet", "Call 3-Bet", "4-Bet", "Missed Continuation Bet", "Continuation Bet"]
    # Hand2Note skips hands with a second voluntary answer (multiway c-bets,
    # 3-bet + cold call), so these are at most General's numbers
    for cap, cell in (("Continuation Bet", "postflop.cbet.Flop"),
                      ("Missed Continuation Bet", "postflop.missed_cbet.Flop"),
                      ("Fold to 3-Bet", "preflop.fold_to_3bet.Total"),
                      ("4-Bet", "preflop.four_bet.Total")):
        h, o = _co(rows[cap])
        assert 0 < h <= general[cell][0] and 0 < o <= general[cell][1], cap
    # rows of one decision share its count
    assert rows["Call 3-Bet"]["values"]["opps"] == rows["Fold to 3-Bet"]["values"]["opps"]
    assert (rows["Missed Continuation Bet"]["values"]["opps"]
            == rows["Continuation Bet"]["values"]["opps"])
    cb = rows["Continuation Bet"]
    assert cb["filter"] == {"k": "next", "street": "flop", "a": "bet_vs_call",
                            "label": "Continuation Bet"}
    assert cb["open_tab"] == "faced_next"
    # a fold scores 0 Action Profit
    assert rows["Fold to 3-Bet"]["values"]["ap_bbs"] == 0
    # Hits per 1000 base: the page's hands, here its open-raise opportunities
    assert s["total_hands"] == general["preflop.open_raise.Total"][1]


def test_barrels(client, general):
    rows = _rows(_split(client, C01, "next_actions"))
    h, o = _co(rows["2nd Barrel"])     # heads-up only
    assert 0 < h <= general["postflop.cbet.Turn"][0] and o <= general["postflop.cbet.Turn"][1]
    assert {"Missed 2nd Barrel", "Fold to Raise Continuation Bet", "Call Raise Continuation Bet",
            "3-Bet"} <= set(rows)
    chain = C01 + [rows["2nd Barrel"]["filter"]]
    assert _spot_numbers(client, chain) == _co(rows["2nd Barrel"])
    rows3 = _rows(_split(client, chain, "next_actions"))
    assert 0 < _co(rows3["3rd Barrel"])[0] <= general["postflop.cbet.River"][0]
    assert "Missed 3rd Barrel" in rows3


def test_clicked_rows_open_the_same_numbers(client):
    for typ in ("next_actions", "faced_next", "bet_sizing"):
        for row in _split(client, C01, typ)["rows"]:
            assert _spot_numbers(client, C01 + [row["filter"]]) == _co(row), (typ, row["caption"])


def test_hand_start_faced_next(client):
    # Hand2Note 4.1.261 (side-by-side comparison of 2026-11-01): the situation hero faced at
    # his first preflop action, in Hand2Note's order, captions without a street; no Hands
    # column (our Hands vs. `spot_hands`); the Summary fills every column
    s = _split(client, [], "faced_next")
    caps = [r["caption"] for r in s["rows"]]
    order = ["Unopened", "One Limp", "2+ Limps", "Posted Blind", "Open Raise",
             "Open Raise and 3-Bet", "1 Raise and 1 Call", "1 Raise and 2 or 3 Calls",
             "Open Raise All-in", "1 Limp and Raise", "Open Complete On Blinds"]
    assert {"Unopened", "Open Raise", "One Limp"} <= set(caps)
    assert caps == [c for c in order if c in caps]
    ids = [c["id"] for c in s["columns"]]
    assert set(ids) == {"avg_pot", "won", "won_ev", "ev_bb100", "dispersion", "wtsd", "wsd",
                        "wwsf"}
    assert all(s["summary"].get(i) is not None for i in ids if i not in ("wtsd", "wsd", "wwsf"))
    assert len(caps) > 1
    for r in s["rows"]:
        assert r["filter"]["k"] == "faced" and r["open_tab"] == "next_actions"
        page = _post(client, "spot", [r["filter"]])
        assert page["hands"] > 0, r["caption"]
        assert _split(client, [r["filter"]], "faced_next")["rows"] == []
    # each hand is in at most one row: the rows' Won adds up to the Summary's
    assert s["summary"]["won"] == pytest.approx(sum(r["values"]["won"] for r in s["rows"]))


def test_clicked_hand_start_rows_open_the_same_numbers(client):
    # page 0's Next Actions rows (the hand start) include
    # three separate responses to a single limper; each row's filter must be
    # a valid chain step and open a page with the row's numbers
    rows = _split(client, [], "next_actions")["rows"]
    keys = {r["filter"]["a"] for r in rows}
    assert keys.isdisjoint({"fold_vs_call", "call_vs_call", "raise_vs_call"})
    groups = [
        {"fold_vs_limp", "call_vs_limp", "raise_vs_limp"},
        {"check_vs_bb_limp", "raise_vs_bb_limp"},
        {"check_vs_sb_complete", "raise_vs_sb_complete"},
    ]
    for group in groups:
        assert group <= keys
        selected = [r for r in rows if r["filter"]["a"] in group]
        assert {r["values"]["opps"] for r in selected} == {sum(r["values"]["hands"] for r in selected)}
        assert sum(r["values"]["stat_value"] for r in selected) == pytest.approx(100)
    # A saved mixed raise still opens every raise, whichever blind the player posted.
    old_hands, _ = _spot_numbers(client, [{"k": "next", "street": "preflop", "a": "raise_vs_call"}])
    assert old_hands == sum(r["values"]["hands"] for r in rows if r["filter"]["a"] in {
        "raise_vs_limp", "raise_vs_bb_limp", "raise_vs_sb_complete"})
    for row in rows:
        assert _spot_numbers(client, [row["filter"]]) == _co(row), row["caption"]
    vs_call = next(r for r in rows if r["filter"]["a"] == "raise_vs_limp")
    s = _split(client, [vs_call["filter"]], "next_actions")
    assert s["rows"], "a vs. Call page has Next Actions of its own"


def test_bet_sizing_rows_preselect_no_lower_tab(client):
    # Hand2Note preselects a lower tab only for Next Actions / Faced Next / Positions rows;
    # a Bet Sizing row's page opens on Hands
    rows = _split(client, C01, "bet_sizing")["rows"]
    assert rows and all("open_tab" not in r for r in rows)


def test_faced_raise_then_fold_equals_fold_vs_raise(client):
    a = _spot_numbers(client, C01 + [{"k": "faced", "street": "flop", "a": "villain_raise"},
                                     {"k": "next", "street": "flop", "a": "fold"}])
    b = _spot_numbers(client, C01 + [{"k": "next", "street": "flop", "a": "fold_vs_raise"}])
    assert a == b


# ── (c) positions and summaries ──────────────────────────────────────────


def test_positions_add_up(client):
    spot = _post(client, "spot", P01)
    s = _split(client, P01, "positions")
    # Hand2Note: heads-up hands are in "Big Blind, Heads-up" /
    # "Small Blind, Heads-up", after Early Position, not in BB / SB
    keys = [r["key"] for r in s["rows"]]
    order = ["BB", "SB", "BTN", "CO", "MP", "EP", "BBHU", "SBHU"]
    assert keys == [k for k in order if k in keys] and keys[:6] == order[:6]
    assert sum(r["values"]["hands"] for r in s["rows"]) == spot["hands"]
    assert s["summary"]["hands"] == spot["hands"]
    assert s["summary"]["won"] == pytest.approx(sum(r["values"]["won"] for r in s["rows"]))
    btn = _rows(s)["Button"]
    assert btn["filter"] == {"k": "pos", "v": ["BTN"], "label": "Button"}
    assert btn["open_tab"] == "next_actions"
    one = _split(client, P01 + [{"k": "pos", "v": ["BTN"]}], "positions")
    assert len(one["rows"]) == 1 and one["summary"] is None
    assert one["rows"][0]["values"]["hands"] == btn["values"]["hands"]


def test_action_summary_rules(client):
    s = _split(client, P01, "next_actions")
    rows = s["rows"]
    summ = s["summary"]
    assert summ["hands"] == sum(r["values"]["hands"] for r in rows)
    # Summary: Opp-s add up over the rows (sibling rows share a decision,
    # so this double counts, as Hand2Note shows), Stat Value = summed cases / summed opps
    assert summ["opps"] == sum(r["values"]["opps"] for r in rows)
    assert summ["stat_value"] == pytest.approx(summ["hands"] / summ["opps"] * 100)
    assert summ["won"] == pytest.approx(sum(r["values"]["won"] for r in rows))
    # A fold row (Fold vs. 3-Bet) shows only its own set:
    # "--" in Won EV; the Summary has only the stats every row shows (as Hand2Note shows
    # it): no Won EV either
    folds = [r for r in rows if r["key"].endswith(":fold_vs_raise")]
    assert folds and all(r["values"]["won_ev"] is None for r in folds)
    assert summ.get("won_ev") is None
    f = _split(client, C01, "faced_next")
    assert f["summary"]["opps"] == sum(r["values"]["opps"] for r in f["rows"])
    assert summ["hits1000"] == pytest.approx(sum(r["values"]["hits1000"] for r in rows))
    assert summ["ap_bbs"] == pytest.approx(sum(r["values"]["ap_bbs"] for r in rows))
    assert summ["ap_bbh"] == pytest.approx(summ["ap_bbs"] / summ["hands"])


def test_rake_paid_includes_the_jackpot(client, bench_db, hero_id):
    # Hand2Note's Rake Paid is everything the site kept: OHM's separate jackpot column is
    # part of it (rake + jackpot = Hand2Note's rake)
    rake, jackpot = bench_db.execute(
        "SELECT SUM(CAST(rake AS DOUBLE)), SUM(CAST(jackpot AS DOUBLE)) FROM hand_players "
        "WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)", [hero_id]).fetchone()
    assert jackpot > 0
    s = _split(client, [], "results")
    assert sum(r["values"]["rake"] for r in s["rows"]) == pytest.approx(rake + jackpot, abs=0.01)


def test_results_and_plain_columns(client, bench_db, hero_id):
    s = _split(client, [], "results")
    total = bench_db.execute(
        "SELECT COUNT(*) FROM hand_players WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)",
        [hero_id]).fetchone()[0]
    assert sum(r["values"]["hands"] for r in s["rows"]) == total == s["summary"]["hands"]
    # one row per main blind + zoom flag + table size, not per stakes string
    # no caption twice; Hand2Note's word is "Zoom"
    caps = [r["caption"] for r in s["rows"]]
    assert len(caps) == len(set(caps)) and not any("Fast Fold" in c for c in caps)
    row = _rows(s)["NL $10, 6-max, Zoom"]
    assert row["filter"]["k"] == "game" and row["filter"]["mode"] == "fast"
    assert row["filter"]["bb"] == 0.1 and row["filter"]["stakes"] == ""
    sub = _post(client, "spot", [row["filter"]])
    assert sub["hands"] == row["values"]["hands"]
    # Splits keep rakeback even when unconfigured. Bonus belongs to the page only.
    assert [c["id"] for c in s["columns"]] == [
        "hands", "bb100", "ev_bb100", "vpip", "pfr", "threebet", "won", "won_ev", "ag",
        "wwsf", "wtsd", "wsd", "won_nsd_bb100", "dispersion", "hands_h", "ev_h",
        "rake_bb100", "rake", "rakeback"]
    assert row["values"]["rakeback"] == 0.0 and "_money" not in s
    for c in s["columns"]:
        if "sample" in c:
            assert c["sample"] in row["values"]


# ── (d) plain steps ──────────────────────────────────────────────────────


def _count(db, hero_id, where: str, params=()) -> int:
    return db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "AND h.workspace_id = hp.workspace_id "
        f"WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE) AND {where}",
        [hero_id, *params]).fetchone()[0]


@pytest.mark.parametrize("step, where, params", [
    ({"k": "pos", "v": ["BTN", "CO"]}, "hp.h2n_pos IN ('BTN', 'CO')", ()),
    ({"k": "stakes", "v": ["$0.05/$0.10"]}, "h.stakes = '$0.05/$0.10'", ()),
    ({"k": "mode", "v": "fast"}, "h.game_mode = 'Fast Fold'", ()),
    ({"k": "mode", "v": "regular"}, "h.game_mode <> 'Fast Fold'", ()),
    ({"k": "tsize", "v": [6]}, "h.table_size = 6", ()),
    ({"k": "hour", "v": [18]}, "EXTRACT(hour FROM h.played_at) = 18", ()),
    ({"k": "stack", "lo": 80, "hi": 120}, "hp.stack_bb >= 80 AND hp.stack_bb < 120", ()),
    ({"k": "stack", "lo": 200, "hi": None}, "hp.stack_bb >= 200", ()),
    ({"k": "game", "stakes": "$0.02/$0.05", "mode": "regular", "tsize": 6},
     "h.stakes = '$0.02/$0.05' AND h.game_mode = '' AND h.table_size = 6", ()),
    # The filter covers all runouts. hv_flop alone describes only the first board.
    ({"k": "hv", "street": "flop", "cats": ["high_card", "three_kind"]},
     "(((hp.hvm_flop >> ?) & 1) = 1 OR ((hp.hvm_flop >> ?) & 1) = 1)",
     (chain_mod.hv_index("flop", "high_card"), chain_mod.hv_index("flop", "three_kind"))),
    ({"k": "cells", "v": ["AA", "AKs"]},
     "((hp.card1 LIKE 'A%' AND hp.card2 LIKE 'A%') OR (substr(hp.card1, 1, 1) IN ('A', 'K') "
     "AND substr(hp.card2, 1, 1) IN ('A', 'K') AND substr(hp.card1, 1, 1) <> substr(hp.card2, 1, 1) "
     "AND right(hp.card1, 1) = right(hp.card2, 1)))", ()),
])
def test_plain_steps_narrow(client, bench_db, hero_id, step, where, params):
    expected = _count(bench_db, hero_id, where, params)
    assert expected > 0
    assert _post(client, "spot", [step])["hands"] == expected


def test_date_step_is_inclusive(client, bench_db, hero_id):
    day = bench_db.execute("SELECT CAST(MIN(played_at) AS DATE) FROM hands").fetchone()[0]
    expected = _count(bench_db, hero_id, "CAST(h.played_at AS DATE) = ?", (day,))
    chain = [{"k": "date", "from": str(day), "to": str(day)}]
    assert _post(client, "spot", chain)["hands"] == expected > 0


def test_day_of_week_month_and_known_cards(client, bench_db, hero_id):
    """Hand2Note's Session tab Day of a Week / Month and Hand Strength "Cards are known"
    filters: local start day / month of the hand (day start hour 0 here), known hole cards."""
    first = bench_db.execute("SELECT MIN(played_at) FROM hands").fetchone()[0]
    iso_day, month = first.isoweekday(), first.month
    days = _count(bench_db, hero_id, "CAST(strftime(h.played_at, '%u') AS INTEGER) = ?", (iso_day,))
    assert _post(client, "spot", [{"k": "dow", "v": [iso_day]}])["hands"] == days > 0
    other = [d for d in range(1, 8) if d != iso_day]
    total = _post(client, "spot", [])["hands"]
    assert _post(client, "spot", [{"k": "dow", "v": other}])["hands"] == total - days
    months = _count(bench_db, hero_id, "CAST(strftime(h.played_at, '%m') AS INTEGER) = ?", (month,))
    assert _post(client, "spot", [{"k": "month", "v": [month]}])["hands"] == months > 0
    known = _count(bench_db, hero_id, "hp.card1 IS NOT NULL AND hp.card2 IS NOT NULL")
    assert _post(client, "spot", [{"k": "known"}])["hands"] == known > 0
    for bad in ({"k": "dow", "v": [0]}, {"k": "dow", "v": []}, {"k": "month", "v": [13]}):
        r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [bad]})
        assert r.status_code == 422, bad


def _acted_on_streets(db, hero_id):
    """Per bench hand: the streets (1 flop, 2 turn, 3 river) where Hero has an own action in the
    decoded action sequence (Hand2Note's rule: not folded, not already all-in)."""
    from app.reports.chain import fetch_seqs
    from app.h2n.seqcodec import decode_sequence
    ids = [r[0] for r in db.execute(
        "SELECT hand_id FROM hand_players WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)",
        [hero_id]).fetchall()]
    blobs = fetch_seqs(db, 1, ids)
    out = {}
    for hid in ids:
        seq = decode_sequence(blobs.get(hid))
        p = seq.index.get("Hero") if seq else None
        if p is not None:
            out[hid] = {st for st in (1, 2, 3)
                        if any(i < seq.seq_end[p][st] for i in seq.own[p][st])}
    return out


def test_went_to_street_filter(client, bench_db, hero_id):
    """General tab "Went to {street}" (chip "Saw Flop"): the
    player has an action on the street (checked against the decoded sequences)."""
    acted = _acted_on_streets(bench_db, hero_id)
    prev = len(acted)
    for sidx, street in ((1, "flop"), (2, "turn"), (3, "river")):
        n = sum(1 for sts in acted.values() if sidx in sts)
        assert _post(client, "spot", [{"k": "reached", "street": street}])["hands"] == n
        assert 0 < n <= prev
        prev = n
    # a player who saw the flop without acting (all-in) is not counted
    saw = _count(bench_db, hero_id, "hp.saw_flop")
    assert saw > sum(1 for sts in acted.values() if 1 in sts)
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [{"k": "reached", "street": "preflop"}]})
    assert r.status_code == 422


def _half_toward_zero(x: float) -> float:
    """A double rounded toward zero to 11 significant bits (the 32-bit float's exponent kept,
    its 23-bit mantissa cut to 10 bits); valid for 2^-14 <= x < 2^16 (every bench stack)."""
    bits = struct.unpack("<I", struct.pack("<f", x))[0]
    return struct.unpack("<f", struct.pack("<I", bits & ~0x1FFF))[0]


def _stacks_bb(db, hero_id) -> list[float]:
    """Hero's stack in big blinds per hand, computed the way our h2n_stack_bb does: initial
    stack / main blind (the blind as a 32-bit float), rounded toward zero to 11 significant
    bits."""
    rows = db.execute(
        "SELECT CAST(hp.stack AS DOUBLE), CAST(h.bb_amount AS DOUBLE) FROM hand_players hp "
        "JOIN hands h ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)", [hero_id]).fetchall()
    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]  # noqa: E731
    return [_half_toward_zero(stack / f32(bb)) for stack, bb in rows]


def test_stack_in_blinds_rounds_toward_zero():
    """Hand2Note 4.1.261 rounds stack sizes toward zero, with coarser rounding
    as the stack grows. For example, it shows $20.01 at $0.10 as 200 bb."""
    for stack, bb, h2n in ((20.01, 0.1, 200.0), (19.87, 0.1, 198.625), (31.49, 0.1, 314.75),
                           (11.93, 0.1, 119.25), (26.4, 0.25, 105.5625), (10.88, 0.1, 108.75),
                           (30.02, 0.1, 300.0), (15.01, 0.05, 300.0), (25.0, 0.25, 100.0)):
        assert chain_mod.h2n_stack_bb(stack, bb) == h2n == _half_toward_zero(stack / bb)
    assert chain_mod.h2n_stack_bb(10, 0) is None
    assert chain_mod.h2n_stack_bb(None, 0.1) is None


def test_dialog_stack_range_includes_both_ends(client, bench_db, hero_id):
    """The filter dialog's Stack From / To (`incl`): Hand2Note's stack-in-blinds range
    (the stack in bb rounded toward zero, `_stacks_bb`), both ends included with a 1e-6
    tolerance, so From 100 To 100 is the 100 bb hands and To 100 keeps them; the half-open
    step doesn't."""
    stacks = _stacks_bb(bench_db, hero_id)

    def n(lo, hi=None, closed=True):
        if closed:
            return sum(1 for x in stacks if x >= lo - 1e-6 and (hi is None or x <= hi + 1e-6))
        return sum(1 for x in stacks if x >= lo and (hi is None or x < hi))

    assert n(100, 100) > 0
    point = {"k": "stack", "lo": 100, "hi": 100, "incl": True}
    assert _post(client, "spot", [point])["hands"] == n(100, 100)
    assert _post(client, "spot", [{"k": "stack", "lo": 100, "hi": 100}])["hands"] == 0
    assert _post(client, "spot", [{"k": "stack", "lo": 80, "hi": 100, "incl": True}])["hands"] \
        == n(80, 100)
    assert _post(client, "spot", [{"k": "stack", "lo": 80, "hi": 100}])["hands"] \
        == n(80, 100, closed=False)
    assert _post(client, "spot", [{"k": "stack", "lo": 100, "hi": None, "incl": True}])["hands"] \
        == n(100)


def test_last_action_street_filter(client, bench_db, hero_id):
    """General tab "Last Action {street}" (Hand2Note's last hero action street): the player's last
    street with an own action (checked against the decoded sequences); preflop also takes a
    won hand in which he had no action and nobody acted after preflop (a walk)."""
    from app.reports.chain import fetch_seqs
    from app.h2n.seqcodec import decode_sequence
    ids = [r[0] for r in bench_db.execute(
        "SELECT hand_id FROM hand_players WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)",
        [hero_id]).fetchall()]
    blobs = fetch_seqs(bench_db, 1, ids)
    last: dict[str, int | None] = {}
    for hid in ids:
        seq = decode_sequence(blobs.get(hid))
        p = seq.index.get("Hero") if seq else None
        if p is None:
            continue
        sts = [st for st in range(4) if any(i < seq.seq_end[p][st] for i in seq.own[p][st])]
        last[hid] = sts[-1] if sts else None
    for sidx, street in ((1, "flop"), (2, "turn"), (3, "river")):
        n = sum(1 for v in last.values() if v == sidx)
        assert _post(client, "spot", [{"k": "lastact", "street": street}])["hands"] == n > 0
    acted_pre = sum(1 for v in last.values() if v == 0)
    walks = _count(bench_db, hero_id, "hp.h2n_first = 0 AND hp.is_winner AND NOT hp.saw_flop")
    got = _post(client, "spot", [{"k": "lastact", "street": "preflop"}])["hands"]
    assert acted_pre > 0 and acted_pre <= got <= acted_pre + walks
    total = _post(client, "spot", [])["hands"]
    parts = sum(_post(client, "spot", [{"k": "lastact", "street": s}])["hands"]
                for s in ("preflop", "flop", "turn", "river"))
    assert parts <= total


def test_amount_won_or_lost_filter(client, bench_db, hero_id):
    """General tab Result "Amount Won or Lost (bbs)": |won| / big blind in [lo, hi], both ends
    included (as Hand2Note does)."""
    won = "ABS(CAST(COALESCE(hp.won_bb, 0) AS DOUBLE))"
    for lo, hi in ((0, 1), (1, 10), (10, None), (2.5, 2.5)):
        where = f"{won} >= ? - 1e-6" + ("" if hi is None else f" AND {won} <= ? + 1e-6")
        n = _count(bench_db, hero_id, where, (lo,) if hi is None else (lo, hi))
        step = {"k": "wonbb", "lo": lo} | ({} if hi is None else {"hi": hi})
        assert _post(client, "spot", [step])["hands"] == n, (lo, hi)
    total = _post(client, "spot", [])["hands"]
    assert _post(client, "spot", [{"k": "wonbb", "lo": 0}])["hands"] == total
    assert _post(client, "spot", [{"k": "wonbb", "lo": 10}])["hands"] > 0
    for bad in ({"k": "wonbb", "lo": -1}, {"k": "wonbb", "lo": 5, "hi": 2}, {"k": "lastact", "street": "x"}):
        r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [bad]})
        assert r.status_code == 422, bad


def _gg_hand(n: int, stacks: tuple[str, str, str], actions: str) -> str:
    """Three-handed GG hand: Hero on the button, SB and BB villains; blinds 0.05 / 0.10."""
    sb, bb = "5b5b5b5b", "bbbbbbbb"
    return f"""Poker Hand #HD99000{n}: Hold'em No Limit ($0.05/$0.10) - 2026/01/08 18:1{n}:12
Table 'NLHEdge{n}' 6-max Seat #3 is the button
Seat 1: {bb} (${stacks[2]} in chips)
Seat 3: Hero (${stacks[0]} in chips)
Seat 5: {sb} (${stacks[1]} in chips)
{sb}: posts small blind $0.05
{bb}: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [Ah Ad]
Dealt to {sb} 
Dealt to {bb} 
{actions}
*** SUMMARY ***
"""


_EDGE_HANDS = {
    # Hero all-in preflop (BB covers and calls): the flop is dealt, nobody can act
    "hero_allin_preflop": (_gg_hand(1, ("5.00", "10.00", "10.00"), """Hero: raises $4.90 to $5 and is all-in
5b5b5b5b: folds
bbbbbbbb: calls $4.90
*** FLOP *** [2c 7d 9h]
*** TURN *** [2c 7d 9h] [3d]
*** RIVER *** [2c 7d 9h 3d] [4s]
*** SHOWDOWN ***
Hero collected $9.80 from pot"""), (), "bbbbbbbb"),
    # Hero covers the BB who is all-in preflop: no action on the flop for Hero either
    "opponent_allin_preflop": (_gg_hand(2, ("10.00", "10.00", "5.00"), """Hero: raises $0.20 to $0.30
5b5b5b5b: folds
bbbbbbbb: raises $4.70 to $5 and is all-in
Hero: calls $4.70
*** FLOP *** [2c 7d 9h]
*** TURN *** [2c 7d 9h] [3d]
*** RIVER *** [2c 7d 9h 3d] [4s]
*** SHOWDOWN ***
Hero collected $9.80 from pot"""), (), "bbbbbbbb"),
    # Hero is all-in on the flop: went to the flop, not to the turn
    "hero_allin_flop": (_gg_hand(3, ("10.00", "10.00", "10.00"), """Hero: raises $0.20 to $0.30
5b5b5b5b: folds
bbbbbbbb: calls $0.20
*** FLOP *** [2c 7d 9h]
bbbbbbbb: checks
Hero: bets $1
bbbbbbbb: raises $2 to $3
Hero: raises $6.70 to $9.70 and is all-in
bbbbbbbb: calls $6.70
*** TURN *** [2c 7d 9h] [3d]
*** RIVER *** [2c 7d 9h 3d] [4s]
*** SHOWDOWN ***
Hero collected $19.40 from pot"""), ("flop",), "bbbbbbbb"),
    # an ordinary hand: Hero acts on every street
    "multi_street": (_gg_hand(4, ("10.00", "10.00", "10.00"), """Hero: raises $0.20 to $0.30
5b5b5b5b: folds
bbbbbbbb: calls $0.20
*** FLOP *** [2c 7d 9h]
bbbbbbbb: checks
Hero: checks
*** TURN *** [2c 7d 9h] [3d]
bbbbbbbb: checks
Hero: checks
*** RIVER *** [2c 7d 9h 3d] [4s]
bbbbbbbb: bets $0.50
Hero: folds
bbbbbbbb collected $0.57 from pot"""), ("flop", "turn", "river"), "bbbbbbbb"),
}


def _hero_bb_hand(n: int, hero_stack: str, post_tail: str, actions: str) -> str:
    """Three-handed GG hand: Hero in the big blind, a button and a small blind villain."""
    return f"""Poker Hand #HD99100{n}: Hold'em No Limit ($0.05/$0.10) - 2026/01/08 18:3{n}:12
Table 'NLHEdgeBB{n}' 6-max Seat #1 is the button
Seat 1: cccccccc ($10.00 in chips)
Seat 3: 5b5b5b5b ($10.00 in chips)
Seat 5: Hero (${hero_stack} in chips)
5b5b5b5b: posts small blind $0.05
Hero: posts big blind $0.10{post_tail}
*** HOLE CARDS ***
Dealt to cccccccc 
Dealt to 5b5b5b5b 
Dealt to Hero [Ah Ad]
{actions}
*** SUMMARY ***
"""


# name -> (hand, the street "Last Action {street}" counts it for, or None)
_LASTACT_HANDS = {
    # a walk: no action of Hero's, the hand's last action preflop, Hero wins -> preflop
    # (Hand2Note: no hero action, the hand's last action preflop, hero is a winner)
    "walk": (_hero_bb_hand(0, "10.00", "", """cccccccc: folds
5b5b5b5b: folds
Uncalled bet ($0.05) returned to Hero
Hero collected $0.10 from pot"""), "preflop"),
    # all-in by posting the blind, the others play every street: no action of Hero's and the
    # hand's last action on the river -> no street, even though he wins
    "blind_allin_runout": (_hero_bb_hand(1, "0.10", " and is all-in", """cccccccc: raises $0.20 to $0.30
5b5b5b5b: calls $0.25
*** FLOP *** [2c 7d 9h]
5b5b5b5b: checks
cccccccc: checks
*** TURN *** [2c 7d 9h] [3d]
5b5b5b5b: checks
cccccccc: checks
*** RIVER *** [2c 7d 9h 3d] [4s]
5b5b5b5b: checks
cccccccc: checks
*** SHOWDOWN ***
Hero collected $0.30 from pot
cccccccc collected $0.40 from side pot"""), None),
    # Hero folds preflop -> preflop
    "fold_preflop": (_gg_hand(5, ("10.00", "10.00", "10.00"), """Hero: folds
5b5b5b5b: raises $0.20 to $0.30
bbbbbbbb: folds
Uncalled bet ($0.20) returned to 5b5b5b5b
5b5b5b5b collected $0.20 from pot"""), "preflop"),
    "hero_allin_preflop": (_EDGE_HANDS["hero_allin_preflop"][0], "preflop"),
    "hero_allin_flop": (_EDGE_HANDS["hero_allin_flop"][0], "flop"),
    "multi_street": (_EDGE_HANDS["multi_street"][0], "river"),
}


@pytest.mark.parametrize("name", list(_LASTACT_HANDS))
def test_last_action_street_walk_rule(name, monkeypatch):
    """General tab "Last Action {street}" on crafted hands: the player's last street with an
    own action; with no action at all, preflop when the hand's last action was preflop and he
    won it (a walk), else no street."""
    raw, expected = _LASTACT_HANDS[name]
    conn = _fresh_db([raw])
    try:
        assert conn.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == 1
        monkeypatch.setattr(app_db, "_conn", conn)
        chain_mod.clear_cache()
        c = TestClient(app)
        assert _post(c, "spot", [])["hands"] == 1
        for street in ("preflop", "flop", "turn", "river"):
            got = _post(c, "spot", [{"k": "lastact", "street": street}])["hands"]
            assert got == (1 if street == expected else 0), (name, street)
    finally:
        chain_mod.clear_cache()
        conn.close()
        invalidate_hero_cache()


@pytest.mark.parametrize("name", list(_EDGE_HANDS))
def test_went_to_street_needs_an_action_on_the_street(name, monkeypatch):
    raw, expected, _ = _EDGE_HANDS[name]
    conn = _fresh_db([raw])
    try:
        assert conn.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == 1
        monkeypatch.setattr(app_db, "_conn", conn)
        chain_mod.clear_cache()
        c = TestClient(app)
        assert _post(c, "spot", [])["hands"] == 1
        for street in ("flop", "turn", "river"):
            got = _post(c, "spot", [{"k": "reached", "street": street}])["hands"]
            assert got == (1 if street in expected else 0), (name, street)
    finally:
        chain_mod.clear_cache()
        conn.close()
        invalidate_hero_cache()


def test_bad_chains_are_422(client):
    for chain in ([{"k": "nope"}], [{"k": "row", "key": "XX"}], [{"k": "pos", "v": ["UTG"]}],
                  [{"k": "hv", "street": "flop", "cats": ["nope"]}],
                  [{"k": "session", "start": "2026-01-02T10:00:00", "end": "2026-01-01T10:00:00"}],
                  [{"k": "session", "start": "yesterday", "end": "2026-01-01T10:00:00"}],
                  [{"k": "session", "start": "2026-01-01T10:00:00+02:00",
                    "end": "2026-01-01T11:00:00+02:00"}],
                  [{"k": "session", "start": "2026-01-01T10:00:00"}],
                  [{"k": "table", "v": []}], [{"k": "with", "player_id": "x"}],
                  [{"k": "with"}]):
        r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": chain})
        assert r.status_code == 422, chain


# ── (e) chain on GET /api/hands and /api/reports/graph ──────────────────


def test_hands_endpoint_takes_the_chain(client, general):
    cases = general["preflop.open_raise.Total"][0]
    r = client.get("/api/hands", params={"chain": json.dumps(P01), "per_page": 10})
    assert r.status_code == 200 and r.json()["total"] == cases
    chain = P01 + [{"k": "pos", "v": ["BTN"]}]
    btn = _post(client, "spot", chain)["hands"]
    assert client.get("/api/hands", params={"chain": json.dumps(chain)}).json()["total"] == btn
    both = client.get("/api/hands", params={"chain": json.dumps(P01),
                                            "stakes": "$0.05/$0.10"}).json()["total"]
    only = _post(client, "spot", P01 + [{"k": "stakes", "v": ["$0.05/$0.10"]}])["hands"]
    assert both == only
    assert client.get("/api/hands", params={"chain": "[{\"k\": 1}]"}).status_code == 422
    assert client.get("/api/hands", params={"chain": "not json"}).status_code == 422


def test_graph_takes_the_chain_and_player(client, general, hero_id):
    r = client.get("/api/reports/graph", params={"chain": json.dumps(C01)})
    assert r.status_code == 200
    assert r.json()["hands"] == general["postflop.cbet.Flop"][0]
    r2 = client.get("/api/reports/graph", params={"chain": json.dumps(C01), "player_id": hero_id})
    assert r2.json()["hands"] == r.json()["hands"]
    assert client.get("/api/reports/graph", params={"chain": "[{}]"}).status_code == 422


def test_opponent_chain(client, bench_db):
    vid, n = bench_db.execute(
        "SELECT hp.player_id, COUNT(*) FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY 1 ORDER BY 2 DESC LIMIT 1").fetchone()
    d = client.post("/api/reports/spot", json={"workspace_id": 1, "player_id": vid,
                                               "chain": []}).json()
    assert d["hands"] == n
    opens = client.post("/api/reports/spot", json={"workspace_id": 1, "player_id": vid,
                                                   "chain": P01}).json()["hands"]
    r = client.get("/api/hands", params={"chain": json.dumps(P01), "player_id": vid})
    assert r.json()["total"] <= opens
    g = client.get("/api/reports/graph", params={"chain": json.dumps(P01), "player_id": vid})
    assert g.json()["hands"] == opens


# ── (f) Faced Next ───────────────────────────────────────────────────────


def test_faced_next_after_cbet(client):
    hands = _post(client, "spot", C01)["hands"]
    s = _split(client, C01, "faced_next")
    by_key = {r["filter"]["a"]: r["values"] for r in s["rows"] if r["filter"]["street"] == "flop"}
    assert {"all_fold", "one_call", "villain_raise"} <= set(by_key)
    assert sum(by_key[k]["hands"] for k in ("all_fold", "one_call", "villain_raise")) <= hands
    for v in by_key.values():
        assert v["hands"] <= v["opps"] <= hands
    # All Villains Fold has no named spot in Hand2Note (its names are "<action>, <street>")
    assert _rows(s)["All Villains Fold, Flop"]["open_tab"] == "next_actions"
    assert "ap_bbs" not in {c["id"] for c in s["columns"]}


def test_spot_stats_of_a_cbet(client):
    d = _post(client, "spot", C01)
    ids = [s["id"] for s in d["stats"]]
    assert ids[:6] == ["hands", "opps", "stat_value", "avg_pot", "won_hand", "ev_bb100"]
    by_id = {s["id"]: s for s in d["stats"]}
    # Hand2Note: Hits Per 1000 Hands has no units (one decimal below 10), Won carries the hand
    # count as its sample.
    assert by_id["hits1000"]["format"] == "ratio"
    assert by_id["won"]["sample"] == by_id["hands"]["value"]
    faced = [s for s in d["stats"] if s["id"].startswith("faced:")]
    assert [s["caption"] for s in faced] == ["All Villains Fold", "One Villain Call",
                                            "Villain Raise"]
    for s in faced:
        assert s["filter"]["k"] == "faced" and s["sample"] > 0
    vs = _post(client, "spot", C01 + [faced[2]["filter"]])
    assert vs["kind"] == "villain" and vs["hit_label"] == "Raise Continuation Bet"
    nxt = [s for s in vs["stats"] if s["id"].startswith("next:")]
    # after a villain raise Hand2Note names no next spot: "<action>, <street>"
    assert [s["filter"]["label"] for s in nxt] == ["Fold, Flop", "Call, Flop", "Raise, Flop"]


# ── (g) preflop range, hand strength ─────────────────────────────────────


def test_range_levels_band_by_factors_of_two():
    from app.reports.chain import CLASSES
    from app.reports.views import range_response

    def combos(c):
        return 6 if len(c) == 2 else 4 if c.endswith("s") else 12

    def levels(dens: dict[str, float]) -> dict[str, int]:
        """Levels of the classes given hands per combo (the rest empty)."""
        counts = {c: round(dens.get(c, 0) * combos(c)) for c in CLASSES}
        cells = range_response(counts, {c: 0.0 for c in CLASSES}, 0)["cells"]
        return {cell["cls"]: cell["level"] for cell in cells if cell["hands"]}

    # a uniform range (same hands per combo everywhere) is all level 3
    assert set(levels({c: 1 for c in CLASSES}).values()) == {3}
    # bands around the mean density: under 1/2, 1/2 up to 1, 1 up to 2, 2 or more
    assert levels({"AA": 0.5, "AKs": 1.5}) == {"AA": 2, "AKs": 3}            # mean 1: 0.5 is in 2
    assert levels({"AA": 1 / 3, "AKo": 5 / 3}) == {"AA": 1, "AKo": 3}        # mean 1
    assert levels({"AA": 0.5, "KK": 0.5, "QQ": 3}) == {"AA": 1, "KK": 1, "QQ": 4}   # mean 4/3
    assert levels({"AA": 1, "KK": 1, "QQ": 4}) == {"AA": 2, "KK": 2, "QQ": 4}       # mean 2
    # no hands: every cell 0
    empty = range_response({c: 0 for c in CLASSES}, {c: 0.0 for c in CLASSES}, 0)["cells"]
    assert {cell["level"] for cell in empty} == {0}


def test_preflop_range(client, bench_db, hero_id):
    d = _post(client, "preflop-range", P01)
    cells = d["cells"]
    assert len(cells) == 169
    assert [c["cls"] for c in cells[:3]] == ["AA", "AKs", "AQs"]
    assert cells[13]["cls"] == "AKo" and cells[14]["cls"] == "KK"
    assert sum(c["hands"] for c in cells) == d["total"] == _post(client, "spot", P01)["hands"]
    # 0 = no hands; a class with hands is 1-4, so the lowest level never looks empty
    assert all((c["level"] == 0) == (c["hands"] == 0) for c in cells)
    assert {c["level"] for c in cells if c["hands"]} <= {1, 2, 3, 4}
    assert {c["level"] for c in cells if c["hands"]} >= {2, 3}
    # Action Profit of a raise first in (never a fold): all-in EV won + the chips put in
    # before the raise
    aa = cells[0]
    assert aa["ap_bb"] == pytest.approx(float(bench_db.execute(
        "SELECT SUM(COALESCE(hp.all_in_ev_bb, hp.won_bb, 0) + r.put) FROM hand_players hp "
        f"JOIN hp_row_facts r ON r.hp_id = hp.id AND r.row_id = {ROW_ID['P01']} "
        "WHERE hp.player_id = ? AND hp.card1 LIKE 'A%' AND hp.card2 LIKE 'A%' "
        f"AND {sql_case('P01')} = 1", [hero_id]).fetchone()[0]))


def test_hand_strength(client):
    d = _post(client, "hand-strength", C01)
    assert d["street"] == "flop"          # a flop c-bet page opens on the flop
    assert [s["street"] for s in d["streets"]] == ["flop", "turn", "river"]
    flop = d["streets"][0]
    assert flop["known"] == sum(r["hands"] for r in flop["rows"]) > 0
    assert sum(r["pct"] for r in flop["rows"]) == pytest.approx(100.0)
    assert flop["rows"][0]["key"] == "full_house_plus" and flop["rows"][0]["weak"] is False
    # every row carries the category's own tooltip
    assert flop["rows"][0]["description"].startswith("A full house, quads")
    tips = {r["key"]: r["description"] for r in flop["rows"]}
    assert tips["top_pair"] == "A hole card pairs the highest board rank, with any kicker"
    weak = sum(r["hands"] for r in flop["rows"] if r["weak"])
    assert flop["weak"] == weak and flop["weak_pct"] == pytest.approx(100.0 * weak / flop["known"])
    # c-bets are not folds: the Action Profit column shows
    assert flop["show_ap"] is True
    # later streets hold fewer hands (only hands that got there)
    assert 0 < d["streets"][2]["known"] <= d["streets"][1]["known"] <= flop["known"]
    # a turn page opens on the turn (C02 = 2nd Barrel)
    assert _post(client, "hand-strength", [{"k": "row", "key": "C02"}])["street"] == "turn"
    # a page without a hit point opens on the flop
    assert _post(client, "hand-strength", [])["street"] == "flop"


# ── (h) quick filters ────────────────────────────────────────────────────


def test_quick_filters(client):
    q = client.get("/api/reports/quick-filters").json()
    # Hand2Note's slots first, in Hand2Note's order (preflop column, then postflop
    # column), each with its caption; slots without a matcher row (Call Raise 1st In, Call
    # 3-Bet, Open 4Bet, Raise Limpers, Squeeze 2 Players, Steal, Call 2nd Barrel Turn, Float
    # Turn) are left out, the others keep their place.
    h2n = [(f["key"], f["label"], f["group"]) for f in q if f["h2n"]]
    assert h2n == [
        ("V01", "Did Vpip", "preflop"),
        ("P01", "Open Raise", "preflop"),
        ("P02", "Raise 1st In", "preflop"),
        ("P07", "3-Bet", "preflop"),
        ("P13", "4-Bet", "preflop"),
        ("P24", "Squeeze", "preflop"),
        ("P22", "Limp", "preflop"),
        # the postflop slots: the Reports rows of Hand2Note's quick filters (side-by-side
        # 2026-11-02)
        ("RC01", "Continuation Bet Flop", "flop"),
        ("RC02", "2nd Barrel Turn", "turn"),
        ("RC03", "3rd Barrel", "river"),
        ("RM01", "Missed Continuation Bet Flop", "flop"),
        ("RC07", "Call Continuation Bet Flop", "flop"),
        ("RC08", "Raise Continuation Bet Flop", "flop"),
    ]
    # our extras come after every Hand2Note slot, under the General rows' names
    flags = [f["h2n"] for f in q]
    assert flags == sorted(flags, reverse=True)
    extras = [(f["key"], f["label"]) for f in q if not f["h2n"]]
    assert extras == [
        ("P06", "Call Open Raise"), ("P03", "Fold to 3-Bet"), ("P19", "Fold to 4-Bet"),
        ("P20", "Call 4-Bet"), ("P21", "5-Bet"), ("P23", "Limp Fold"),
        ("C04", "Fold to Continuation Bet"), ("C12", "Donk Bet"),
        ("N01", "Bet vs. Missed Continuation Bet"), ("C05", "Fold to 2nd Barrel"),
        ("C06", "Fold to 3rd Barrel"),
    ]
    assert all(f["group"] in ("preflop", "flop", "turn", "river") for f in q)


# ── (i) timing ───────────────────────────────────────────────────────────


def test_next_actions_timing(client):
    t0 = time.perf_counter()
    plain = _split(client, [], "next_actions")
    cold = time.perf_counter() - t0
    t0 = time.perf_counter()
    _split(client, [], "next_actions")
    warm = time.perf_counter() - t0
    assert plain["rows"]
    assert cold < 5.0, cold
    assert warm < 0.25, warm
    t0 = time.perf_counter()
    _split(client, P01, "next_actions")
    _split(client, P01, "faced_next")
    _post(client, "spot", P01)
    assert time.perf_counter() - t0 < 5.0


# ── review fixes ─────────────────────────────────────────────────────────


def _fresh_db(raws):
    reset_import_cache()
    invalidate_hero_cache()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")
    _import(conn, raws)
    return conn


def _import(conn, raws):
    pending = []
    with patch("app.api.import_hands._calc_equity", None):
        for raw in raws:
            parsed = parse_hand_history(raw)
            pending.append((parsed, compute_stat_flags(parsed), _compute_financials(parsed)))
        _flush_batch(conn, pending)
    from app.api.import_hands import finalize_import
    finalize_import(conn, workspace_id=1)
    invalidate_hero_cache()


def test_cache_is_fresh_after_clear_and_reimport(monkeypatch):
    if not BENCH.exists():
        pytest.skip("bench sample missing")
    hands = [h.strip() for h in split_hands(BENCH.read_text()) if h.strip()]
    a, b = hands[:300], hands[300:600]
    conn = _fresh_db(a)
    monkeypatch.setattr(app_db, "_conn", conn)
    c = TestClient(app)
    chain_mod.clear_cache()
    first = _post(c, "spot", [])["hands"]
    first_p01 = _post(c, "spot", P01)
    assert first > 0
    # simulate a stale entry surviving: wipe via the endpoint, which must not rely on clear_cache
    assert c.post("/api/import/clear").status_code == 200
    assert _post(c, "spot", [])["hands"] == 0
    reset_import_cache()
    _import(conn, b)
    again = _post(c, "spot", [])["hands"]
    expected = conn.execute("SELECT COUNT(*) FROM hand_players hp JOIN players p ON p.id = "
                            "hp.player_id WHERE p.username = 'Hero' "
                            "AND COALESCE(hp.h2n_valid, TRUE)").fetchone()[0]
    assert again == expected
    second_p01 = _post(c, "spot", P01)
    assert second_p01 != first_p01 or again != first
    conn.close()
    invalidate_hero_cache()


def test_data_generation_bump_changes_cache_key(client, bench_db):
    from app import data_generation
    k1 = chain_mod.data_version(bench_db, 1)
    data_generation.bump()
    assert chain_mod.data_version(bench_db, 1) != k1


def test_hands_tab_lists_the_requested_player(client, bench_db):
    vid, vname = bench_db.execute(
        "SELECT hp.player_id, p.username FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY 1, 2 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()
    r = client.get("/api/hands", params={"chain": "[]", "player_id": vid, "per_page": 20})
    assert r.status_code == 200
    j = r.json()
    n = bench_db.execute("SELECT COUNT(*) FROM hand_players WHERE player_id = ? "
                         "AND COALESCE(h2n_valid, TRUE)", [vid]).fetchone()[0]
    assert j["total"] == n > 0
    for h in j["hands"]:
        row = bench_db.execute("SELECT position, card1, card2, won_bb FROM hand_players "
                               "WHERE hand_id = ? AND player_id = ?", [h["id"], vid]).fetchone()
        assert (h["position"], h["card1"], h["card2"]) == row[:3]
        assert h["won_bb"] == pytest.approx(float(row[3]))
    # without player_id the hero's rows come back
    hero = client.get("/api/hands", params={"chain": "[]"}).json()
    assert hero["total"] != j["total"] or hero["hands"][0]["id"] != j["hands"][0]["id"]


def test_crafted_chains_do_not_500(client):
    for chain in ([{"k": "hv", "street": "flop", "cats": ["nope"]}],
                  [{"k": "betsize", "bucket": "nope"}]):
        j = json.dumps(chain)
        for url in ("/api/hands", "/api/reports/graph"):
            assert client.get(url, params={"chain": j}).status_code == 422, (url, chain)
    # spot-step shapes that cannot start a hand fall back to generic names
    for a in ("bet", "limp_fold", "fold_vs_bet", "check_vs_call", "limp_call"):
        step = [{"k": "next", "street": "flop", "a": a}]
        for t in ("next_actions", "faced_next", "bet_sizing"):
            r = client.post("/api/reports/split", json={"workspace_id": 1, "chain": step,
                                                        "type": t})
            assert r.status_code in (200, 422), (a, t, r.text)
        assert client.post("/api/reports/spot", json={"workspace_id": 1,
                                                      "chain": step}).status_code in (200, 422)


def test_chain_fuzz_no_500(client):
    import random
    from app.reports.chain import NextAction, FacedAction
    from typing import get_args
    rng = random.Random(7)
    streets = ["preflop", "flop", "turn", "river"]
    nexts, faceds = list(get_args(NextAction)), list(get_args(FacedAction))
    rows = ["P01", "C01", "P02"]

    tables = [t for (t,) in client_tables(client)]
    starts = ["2026-01-01T18:25:11", "2026-01-15T00:00:00", "2026-02-08T10:00:00"]

    def step():
        k = rng.choice(["pos", "stakes", "mode", "tsize", "hour", "stack", "game", "cells",
                        "hv", "row", "next", "faced", "betsize", "session", "table", "with"])
        if k == "session":
            a, b = sorted(rng.sample(starts, 2))
            return {"k": k, "start": a, "end": rng.choice([b, a, "2025-01-01T00:00:00"])}
        if k == "table":
            return {"k": k, "v": rng.sample(tables, 2) + rng.choice([[], ["nope"]])}
        if k == "with":
            return {"k": k, "player_id": rng.choice([1, 2, 3, 10**6])}
        if k == "pos":
            return {"k": k, "v": [rng.choice(["EP", "MP", "CO", "BTN", "SB", "BB"])]}
        if k == "stakes":
            return {"k": k, "v": ["$0.05/$0.10"]}
        if k == "mode":
            return {"k": k, "v": rng.choice(["fast", "regular"])}
        if k == "tsize":
            return {"k": k, "v": [rng.choice([2, 6, 9])]}
        if k == "hour":
            return {"k": k, "v": [rng.randrange(24)]}
        if k == "stack":
            return {"k": k, "lo": rng.choice([0, 20, 50]), "hi": rng.choice([None, 100])}
        if k == "game":
            return {"k": k, "stakes": "$0.05/$0.10", "mode": rng.choice(["fast", "regular"]),
                    "tsize": rng.choice([None, 6])}
        if k == "cells":
            return {"k": k, "v": ["AA", "AKs", "72o"]}
        if k == "hv":
            return {"k": k, "street": rng.choice(streets[1:]), "cats": ["other"]}
        if k == "row":
            return {"k": k, "key": rng.choice(rows)}
        if k == "next":
            return {"k": k, "street": rng.choice(streets), "a": rng.choice(nexts)}
        if k == "faced":
            return {"k": k, "street": rng.choice(streets), "a": rng.choice(faceds)}
        return {"k": k, "bucket": "nope"}

    types = ["results", "positions", "next_actions", "faced_next", "bet_sizing", "stack_sizes",
             "hour_of_day", "table_size", "tables", "players"]
    for _ in range(80):
        chain = [step() for _ in range(rng.randint(1, 3))]
        r = client.post("/api/reports/split", json={"workspace_id": 1, "chain": chain,
                                                    "type": rng.choice(types)})
        assert r.status_code in (200, 422), (chain, r.text)
        r = client.get("/api/hands", params={"chain": json.dumps(chain), "per_page": 5})
        assert r.status_code in (200, 422), (chain, r.text)
        r = client.get("/api/reports/graph", params={"chain": json.dumps(chain)})
        assert r.status_code in (200, 422), (chain, r.text)
        r = client.post("/api/reports/spot", json={
            "workspace_id": 1, "chain": chain,
            "recipe": rng.choice(["session", "table", "villain"])})
        assert r.status_code in (200, 422), (chain, r.text)


def client_tables(client):
    return app_db._conn.execute(
        "SELECT table_name FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 20").fetchall()


def test_game_row_with_unknown_table_size(client, bench_db):
    step = {"k": "game", "stakes": "$0.05/$0.10", "mode": "regular", "tsize": None}
    n = bench_db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id AND "
        "h.workspace_id = hp.workspace_id JOIN players p ON p.id = hp.player_id WHERE "
        "p.username = 'Hero' AND COALESCE(hp.h2n_valid, TRUE) AND h.stakes = '$0.05/$0.10' "
        "AND h.game_mode <> 'Fast Fold' AND h.table_size IS NULL").fetchone()[0]
    assert _post(client, "spot", [step])["hands"] == n


def test_inflight_entry_released_on_error(client, bench_db, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("boom")
    monkeypatch.setattr(chain_mod, "_compute", boom)
    with pytest.raises(RuntimeError):
        chain_mod.resolve(bench_db, 1, None, chain_mod.parse_chain(json.dumps(P01)))
    assert not chain_mod._inflight


def test_empty_chain_param_applies_h2n_valid(client, bench_db, hero_id):
    n = bench_db.execute("SELECT COUNT(*) FROM hand_players WHERE player_id = ? AND "
                         "COALESCE(h2n_valid, TRUE)", [hero_id]).fetchone()[0]
    assert client.get("/api/hands", params={"chain": "[]", "per_page": 1}).json()["total"] == n
    g = client.get("/api/reports/graph", params={"chain": "[]"}).json()
    assert g["hands"] == n


# ── M5: Sessions steps, splits and recipes ───────────────────────────────


def _busy_window(bench_db, hero_id, hours=2):
    """A window starting at Hero's first hand."""
    first = bench_db.execute(
        "SELECT MIN(played_at) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "WHERE hp.player_id = ?", [hero_id]).fetchone()[0]
    import datetime as dt
    end = first + dt.timedelta(hours=hours)
    return first.isoformat(), end.isoformat()


@pytest.mark.parametrize("make, where", [
    (lambda w, t, v: {"k": "session", "start": w[0], "end": w[1]},
     lambda w, t, v: ("h.played_at BETWEEN CAST(? AS TIMESTAMP) AND CAST(? AS TIMESTAMP)", w)),
    (lambda w, t, v: {"k": "table", "v": t},
     lambda w, t, v: ("h.table_name IN (?, ?, ?)", t)),
    (lambda w, t, v: {"k": "with", "player_id": v},
     lambda w, t, v: ("EXISTS (SELECT 1 FROM hand_players o WHERE o.hand_id = h.id "
                      "AND o.player_id = ?)", [v])),
])
def test_session_steps_narrow(client, bench_db, hero_id, make, where):
    w = _busy_window(bench_db, hero_id)
    t = [r[0] for r in bench_db.execute(
        "SELECT table_name FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 3").fetchall()]
    v = bench_db.execute(
        "SELECT hp.player_id FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()[0]
    sql, params = where(w, t, v)
    expected = _count(bench_db, hero_id, sql, params)
    assert expected > 0
    chain = [make(w, t, v)]
    assert _post(client, "spot", chain)["hands"] == expected
    assert client.get("/api/hands", params={"chain": json.dumps(chain)}).json()["total"] == expected
    g = client.get("/api/reports/graph", params={"chain": json.dumps(chain)}).json()
    assert g["hands"] == expected


def test_tables_split(client, bench_db, hero_id):
    # Each day in the fixture uses one table. A summary needs at least two.
    w = _busy_window(bench_db, hero_id, hours=26)
    chain = [{"k": "session", "start": w[0], "end": w[1]}]
    hands = _post(client, "spot", chain)["hands"]
    s = _split(client, chain, "tables")
    assert s["entry_header"] == "Tables"
    # Each row is one table, so only the pace in hands per hour applies.
    assert [c["id"] for c in s["columns"]] == [
        "hands", "duration", "hands_h", "won_bb", "ev_bb100", "won", "won_ev", "vpip", "pfr",
        "threebet", "ag", "wwsf", "wtsd", "wsd", "rake_bb100", "rake"]
    assert len(s["rows"]) > 1
    assert sum(r["values"]["hands"] for r in s["rows"]) == hands == s["summary"]["hands"]
    assert [r["caption"] for r in s["rows"]] == sorted(r["caption"] for r in s["rows"])
    row = max(s["rows"], key=lambda r: r["values"]["hands"])
    assert row["filter"] == {"k": "table", "v": [row["caption"]], "label": row["caption"]}
    page = _post(client, "spot", chain + [row["filter"]], recipe="table")
    stats = {x["id"]: x for x in page["stats"]}
    assert page["hands"] == row["values"]["hands"]
    for k in ("duration", "hands_h", "won", "won_ev", "ev_bb100", "vpip", "pfr", "rake",
              "rake_bb100", "won_bb"):
        assert stats[k]["value"] == pytest.approx(row["values"][k]), k
    # ... but a Table page's Stats keep it
    assert "avg_tables" in stats
    for c in s["columns"]:
        if "sample" in c:
            assert c["sample"] in row["values"]


def test_players_split_and_villain_page(client, bench_db, hero_id):
    w = _busy_window(bench_db, hero_id)
    chain = [{"k": "session", "start": w[0], "end": w[1]}]
    s = _split(client, chain, "players")
    assert s["entry_header"] == "Players"
    rows = s["rows"]
    assert rows and all(r["player"]["username"] != "Hero" for r in rows)
    # by name, in the order Hand2Note lists them
    names = [r["caption"] for r in rows]
    assert names == sorted(names, key=lambda n: n.encode("utf-16-be", "surrogatepass"))
    top = max(rows, key=lambda r: r["values"]["hands"])
    assert top["filter"] == {"k": "with", "player_id": hero_id,
                             "label": top["player"]["username"]}
    assert top["caption"] == top["player"]["username"]
    vid = top["player"]["id"]
    # the opened page = the opponent's numbers in hands with hero, same as the row
    vchain = chain + [top["filter"]]
    plain = client.post("/api/reports/spot", json={"workspace_id": 1, "player_id": vid,
                                                   "chain": vchain}).json()
    pstats = {x["id"]: x["value"] for x in plain["stats"]}
    assert plain["hands"] == top["values"]["hands"]
    for k in ("vpip", "pfr", "threebet", "ag", "wtsd", "wsd", "ev_diff", "bb100"):
        assert pstats[k] == pytest.approx(top["values"][k]) if pstats[k] is not None \
            else top["values"][k] is None, k
    # sum of opponent hands = sum of other seats in hero's hands of the chain
    n_opp = bench_db.execute(
        "SELECT COUNT(*) FROM hand_players o JOIN hands h ON h.id = o.hand_id "
        "WHERE o.player_id <> ? AND COALESCE(o.h2n_valid, TRUE) AND h.played_at BETWEEN "
        "CAST(? AS TIMESTAMP) AND CAST(? AS TIMESTAMP) AND EXISTS (SELECT 1 FROM hand_players "
        "x WHERE x.hand_id = h.id AND x.player_id = ? AND COALESCE(x.h2n_valid, TRUE))",
        [hero_id, w[0], w[1], hero_id]).fetchone()[0]
    assert n_opp == s["summary"]["hands"]
    assert sum(r["values"]["hands"] for r in rows) == n_opp and "truncated" not in s
    vill = client.post("/api/reports/spot", json={"workspace_id": 1, "player_id": vid,
                                                  "chain": vchain, "recipe": "villain"}).json()
    ids = [x["id"] for x in vill["stats"]]
    assert ids == ["hands", "won_from_user", "vpip", "pfr", "threebet", "ag", "wwsf",
                   "wtsd", "wsd", "bb100", "won_nsd_bb100", "ev_diff", "dispersion",
                   "rake_bb100", "rake"]
    assert plain["kind"] == "opponent" and [x["id"] for x in plain["stats"]] == ids
    caps = {x["id"]: x["caption"] for x in vill["stats"]}
    assert (caps["bb100"], caps["won_nsd_bb100"]) == ("Win Rate, bb/100",
                                                      "Won Without Showdown, bb/100")
    assert vill["hands"] == top["values"]["hands"]


def test_recipe_shapes(client):
    d = _post(client, "spot", [], recipe="session")
    ids = [x["id"] for x in d["stats"]]
    assert ids == ["hands", "duration", "hands_h", "avg_tables", "won_bb", "ev_bb100",
                   "won", "won_ev", "vpip", "pfr", "threebet", "ag", "wwsf", "wtsd", "wsd",
                   "rake_bb100", "rake"]
    groups = [x["group"] for x in d["stats"]]
    assert groups == ["headline1"] * 2 + ["headline2"] * 2 + ["headline3"] * 2 + ["grid"] * 11
    assert all("filter" not in x for x in d["stats"])
    fmt = {x["id"]: x["format"] for x in d["stats"]}
    assert (fmt["duration"], fmt["hands_h"], fmt["avg_tables"]) == ("duration", "rate", "ratio")
    sample = {x["id"]: x["sample"] for x in d["stats"]}
    assert sample["won"] == sample["won_ev"] == sample["won_bb"] == d["hands"]
    plain = {x["id"]: x["value"] for x in _post(client, "spot", [])["stats"]}
    vals = {x["id"]: x["value"] for x in d["stats"]}
    assert vals["ev_bb100"] == pytest.approx(plain["ev_bb100"])
    assert d["hands"] == vals["hands"] == plain["hands"]
    # Hand2Note's captions
    caps = {x["id"]: x["caption"] for x in d["stats"]}
    assert (caps["ev_bb100"], caps["rake_bb100"], caps["won_bb"]) == (
        "Win Rate EV, bb/100", "Rake Paid, bb/100", "Won, bb")
    # a Table page keeps Avg. Tables: it is dropped only in the Tables split's columns
    t = _post(client, "spot", [], recipe="table")
    assert [x["id"] for x in t["stats"]] == ids
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [], "recipe": "x"})
    assert r.status_code == 422


# ── perf contract: chain_scope = chain_hand_ids as a SQL predicate ──────────


@pytest.mark.parametrize("chain", [[], [{"k": "stakes", "v": ["NL2"]}], P01, C01])
def test_chain_scope_matches_chain_hand_ids(bench_db, chain):
    from app.api.reports_lite import chain_hand_ids, chain_scope
    chain_mod.clear_cache()
    cur = bench_db.cursor()
    text = json.dumps(chain)
    ids = chain_hand_ids(cur, 1, None, text)
    scope = chain_scope(cur, 1, None, text)
    assert scope is not None and scope.count == len(ids)
    pred, params = scope.where("h.id")
    got = [r[0] for r in cur.execute(
        f"SELECT h.id FROM hands h WHERE h.workspace_id = 1 AND {pred}", params).fetchall()]
    assert sorted(got) == sorted(ids)
    assert chain_scope(cur, 1, None, None) is None
    cur.close()


def test_data_generation_hooks_and_heavy_slot():
    from app import data_generation
    from app.concurrency import heavy_slot
    calls = []
    hook = data_generation.on_bump(lambda: calls.append(1))
    data_generation.on_bump(hook)  # registering twice runs it once
    before = data_generation.current()
    assert data_generation.bump() == before + 1
    assert calls == [1]
    with heavy_slot():
        with heavy_slot():  # re-entrant on the same thread
            pass


def test_results_caption_is_limit_space_money():
    """Hand2Note's Results rows: the limit, a space, then 100 x the main blind as money
    (symbol + shortened amount): "NL $10"; the shortened amount writes whole hundreds of 1000-9999
    as "1.2k". Our hands carry no currency, so the symbol is "$"."""
    from app.reports.chain import shorten_amount, stakes_caption
    assert stakes_caption(0.10, "$0.05/$0.10") == "NL $10"
    assert stakes_caption(0.02, "$0.01/$0.02") == "NL $2"
    assert stakes_caption(0.25, "$0.10/$0.25") == "NL $25"
    assert stakes_caption(2, "$1/$2") == "NL $200"
    assert stakes_caption(10, "$5/$10") == "NL $1k"
    assert stakes_caption(None, "$1/$2") == "$1/$2"
    assert [shorten_amount(x) for x in (99.5, 450.26, 1234, 1300, 25_500, 250_000, 1_234_567)] == [
        "99.5", "450.3", "1234", "1.3k", "25.5k", "250k", "1.23m"]


def test_bet_sizing_order_groups_units_then_sizes():
    from dataclasses import replace
    from app.popup_records import PRE_BUCKETS
    from app.reports.split import _sizing_order

    expected = ["pre_open_2bb", "pre_open_2_25bb", "pre_open_25_3bb", "pre_open_gt_3bb",
                "pre_reraise_1_2x", "pre_reraise_2_3x", "pre_reraise_3_35x",
                "pre_reraise_35_4x", "pre_reraise_gt_4x"]
    assert [b.id for b in sorted(PRE_BUCKETS, key=_sizing_order)] == expected
    renamed = [replace(b, label=str(i)) for i, b in enumerate(reversed(PRE_BUCKETS))]
    assert [b.id for b in sorted(renamed, key=_sizing_order)] == expected


def test_bet_sizing_split_returns_rows_in_size_order(client):
    # The endpoint sends the flop c-bet sizes from smallest to largest.
    rows = _split(client, C01, "bet_sizing")["rows"]
    assert [r["caption"] for r in rows] == [
        "≤35% pot", ">35–50% pot", ">50–70% pot", ">70–100% pot", ">100–150% pot", ">150% pot"]


@pytest.mark.parametrize("chain", [[], C01])
def test_stack_summary_counts_each_hand_once(client, chain):
    split = _split(client, chain, "stack_sizes")
    summary = split["summary"]
    for field in ("hands", "won", "won_ev", "rake"):
        if field in summary:
            assert sum(r["values"][field] for r in split["rows"]) == pytest.approx(summary[field])
    expected = _split(client, chain, "positions")["summary"]
    assert summary["hands"] == _post(client, "spot", chain)["hands"]
    for field in ("hands", "won", "won_ev", "rake", "hands_h", "ev_h", "bb100"):
        if field in expected:
            assert summary[field] == pytest.approx(expected[field])


def test_stack_summary_preserves_hand_value_opportunities(client):
    chain = [{"k": "hv", "street": "flop", "cats": ["high_card"]}]
    split = _split(client, chain, "stack_sizes")

    def opps(steps):
        spot = _post(client, "spot", steps)
        return next(s["value"] for s in spot["stats"] if s["id"] == "opps")

    assert split["summary"]["opps"] == opps(chain) > split["summary"]["hands"]
    for row in split["rows"]:
        assert row["values"]["opps"] == opps([*chain, row["filter"]])


def test_stack_rows_partition_the_same_hands_as_drilldown(client, bench_db, hero_id):
    """At a boundary, only the row starting there owns the hand."""
    stacks = _stacks_bb(bench_db, hero_id)
    s = _split(client, [], "stack_sizes")
    seen = 0
    for r in s["rows"]:
        f = r["filter"]
        lo, hi = f["lo"], f["hi"]
        caption = f"≥ {lo}" if hi is None else f"[{lo}; {hi})"
        assert r["caption"] == caption
        assert f == {"k": "stack", "lo": lo, "hi": hi, "label": caption}
        want = sum(1 for x in stacks if x >= lo and (hi is None or x < hi))
        assert r["values"]["hands"] == want, r["caption"]
        assert _post(client, "spot", [f])["hands"] == want
        assert r["money"]["rake"] + r["money"]["jackpot"] == pytest.approx(r["values"]["rake"])
        seen += want
    assert seen == s["summary"]["hands"] == len(stacks)


def test_stack_split_and_drilldown_at_rounded_boundary(monkeypatch):
    """With a $0.10 blind, $20 and $20.01 both read as exactly 200 bb."""
    actions = "Hero: folds\n5b5b5b5b: folds\nbbbbbbbb collected $0.15 from pot"
    stacks = ["19.99", "20.00", "20.01", "20.02", "30.00"]
    conn = _fresh_db([_gg_hand(i, (stack, "10", "10"), actions)
                      for i, stack in enumerate(stacks, 1)])
    try:
        monkeypatch.setattr(app_db, "_conn", conn)
        chain_mod.clear_cache()
        c = TestClient(app)
        rows = _split(c, [], "stack_sizes")["rows"]
        assert [(r["filter"]["lo"], r["values"]["hands"]) for r in rows] == [
            (120, 1), (200, 3), (300, 1)]
        for r in rows:
            assert _post(c, "spot", [r["filter"]])["hands"] == r["values"]["hands"]
        point = {"k": "stack", "lo": 200, "hi": 200, "incl": True}
        assert _post(c, "spot", [point])["hands"] == 2
    finally:
        chain_mod.clear_cache()
        conn.close()
        invalidate_hero_cache()


def test_hits_per_1000_base_is_the_pages_hands(client, general):
    # Hand2Note: spot frequency = cases / sample x 1000, the sample being the page's hands:
    # those passing every page filter, a spot step on its opportunity.
    # Hand2Note shows on the Button page "Fold vs. Raise, Preflop" 6.6k hits / 17,251 hands =
    # 380, on the "Raise, Preflop" page 4.9k / 8.2k opportunities = 599.
    btn = [{"k": "pos", "v": ["BTN"]}]
    page = _post(client, "spot", btn)
    s = _split(client, btn, "next_actions")
    assert s["total_hands"] == page["hands"] < page["total_hands"]
    for r in s["rows"]:
        assert r["values"]["hits1000"] == pytest.approx(r["values"]["hands"] / page["hands"] * 1000)
    # a spot page's own Stats: its cases over its opportunity hands
    hits, opps = general["preflop.open_raise.Total"]
    d = _post(client, "spot", P01)
    v = {x["id"]: x["value"] for x in d["stats"]}
    assert v["hits1000"] == pytest.approx(hits / opps * 1000)
    # the first page: every hand of the player
    hero = _split(client, [], "next_actions")
    assert hero["total_hands"] == _post(client, "spot", [])["total_hands"]


def test_empty_bet_sizing_has_no_columns(client):
    # an empty Bet Sizing shows only its column header
    s = _split(client, [{"k": "next", "street": "preflop", "a": "fold"}], "bet_sizing")
    if not s["rows"]:
        assert s["columns"] == [] and s["entry_header"] == "Bet Sizing"


def test_custom_date_range_uses_day_start_hour():
    from datetime import datetime
    from app.date_filters import bound_datetime
    assert bound_datetime("from", "2026-10-01", 5) == (datetime(2026, 10, 1, 5), True)
    assert bound_datetime("to", "2026-10-02", 5) == (datetime(2026, 10, 3, 5), False)
