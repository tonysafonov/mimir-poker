"""POST /api/reports/spot-tree and /spot-lines (app/reports/spot_tree.py, spot_lines.py).

Nothing here is a Hand2Note number: the tree is Mimir Poker's own view. So the tests pin what it
promises instead: the nodes partition the hands and add up to the total, each node is the hands
its steps give on the Reports, the field reads only other players' rows of the same game, and the
norm and the gain appear only behind their gates.

Small hands come from `tests.test_h2n_matcher.hh` (blinds $0.5/$1, BTN SB BB UTG MP CO).
"""

from __future__ import annotations

import math
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.api import spot_tree as api
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.heroes import invalidate_hero_cache
from app.reports import chain as chain_mod
from app.reports import responses, split as split_mod
from app.reports import spot_lines as sl
from app.reports import spot_tree as st
from app.reports.chain import CHAIN
from tests.test_h2n_matcher import hh

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")


def _app() -> TestClient:
    # The router alone: these tests don't depend on how main.py mounts it
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    chain_mod.clear_cache()
    responses.clear_cache()


def _tree(client, **body) -> dict:
    r = client.post("/api/reports/spot-tree", json={"workspace_id": 1, **body})
    assert r.status_code == 200, r.text
    return r.json()


def _lines(client, **body) -> dict:
    r = client.post("/api/reports/spot-lines", json={"workspace_id": 1, **body})
    assert r.status_code == 200, r.text
    return r.json()


def _kids(tree: dict, parent) -> list[dict]:
    return [n for n in tree["nodes"] if n["parent"] == parent]


def _node(tree: dict, nid: str) -> dict:
    return next(n for n in tree["nodes"] if n["id"] == nid)


# ── numbers ──────────────────────────────────────────────────────────────


def test_standard_error_is_of_the_mean_per_hand_in_bb100():
    # 1, -1, 1, -1: mean 0, sample variance 4/3
    assert st.se100(0.0, 4.0, 4) == pytest.approx(100.0 * math.sqrt(4 / 3 / 4))
    assert st.se100(1.0, 1.0, 1) is None


def test_wilson_stays_inside_and_keeps_width_at_the_edges():
    lo, hi = st.wilson(0.0, 20)
    assert lo == 0.0 and 0 < hi < 25
    lo, hi = st.wilson(1.0, 20)
    assert 75 < lo < 100 and hi == 100.0
    assert st.wilson(0.5, 0) is None


def test_frequency_without_a_sample_has_no_value():
    assert st.frequency(0, 0) == {"hits": 0, "opps": 0, "pct": None, "ci": None}


def _cell(n=0, ev=0.0, ev2=0.0, hit=0, opp=0) -> list[float]:
    return [n, 0.0, ev, 0.0, ev2, hit, opp]


def test_field_is_weighted_by_the_targets_own_games():
    # He played the $1 game three times as often: the field's cheap game counts for a quarter,
    # whatever the rows say about how often each game is played
    mine = {"a": _cell(opp=30), "b": _cell(opp=10)}
    others = {"a": _cell(hit=10, opp=100), "b": _cell(hit=900, opp=1000)}
    out = st.baseline_frequency(mine, others, 5, 6)
    assert out["pct"] == pytest.approx(0.75 * 10 + 0.25 * 90)
    assert out["coverage"] == 1.0 and out["opps"] == 1100


def test_a_game_without_field_rows_drops_out_and_the_rest_is_renormalised():
    mine = {"a": _cell(opp=30), "b": _cell(opp=10)}
    out = st.baseline_frequency(mine, {"a": _cell(hit=10, opp=100)}, 5, 6)
    assert out["pct"] == pytest.approx(10.0) and out["coverage"] == 0.75
    assert st.baseline_frequency(mine, {}, 5, 6) is None


def test_norm_is_standardised_and_its_spread_pooled():
    mine = {"a": _cell(n=3), "b": _cell(n=1)}
    others = {"a": _cell(n=100, ev=100.0, ev2=200.0), "b": _cell(n=100, ev=-100.0, ev2=200.0)}
    out = st._baseline(mine, others)
    assert out["ev_bb100"] == pytest.approx((0.75 * 1 + 0.25 * -1) * 100.0)
    # per cohort sum of squares about the mean = 200 - 100 = 100; pooled variance 200 / 198
    var = 200 / 198
    assert out["se"] == pytest.approx(100.0 * math.sqrt((0.75 ** 2 + 0.25 ** 2) * var / 100))
    assert out["hands"] == 200 and out["coverage"] == 1.0


# ── steps and paths ──────────────────────────────────────────────────────


def test_every_view_has_its_levels_and_the_stack_buckets_are_half_open_steps():
    assert [b[0] for b in st.STACK_BUCKETS] == ["0-20", "20-40", "40-60", "60-100", "100+"]
    step = st.node_steps([("spot", "open_raise"), ("stack", "100+")])[1]
    assert step["k"] == "stack" and step["lo"] == 100.0 and step["hi"] is None


def test_a_level_that_does_not_exist_is_skipped():
    keys = {"spot": "unopened", "pos": "BTN", "raiser": None}
    assert st.node_path("spot", ("pos", "raiser"), keys) == [("spot", "unopened"), ("pos", "BTN")]
    keys = {"pot": "limped", "role": None, "place": "ip", "pair": "BTN_vs_BB"}
    assert st.node_path("pot", ("role", "place", "pair"), keys) == [
        ("pot", "limped"), ("place", "ip"), ("pair", "BTN_vs_BB")]


def test_top_level_other_keeps_only_the_vs_level():
    """Who sat at the table is known for a hand in no row, so a tree's `vs` leaves are the hands
    of the `vs` step."""
    keys = {"spot": "other", "pos": "BB", "vs": "fish"}
    assert st.node_path("spot", ("pos", "vs"), keys) == [("spot", "other"), ("vs", "fish")]
    assert st.node_path("spot", ("vs",), {"spot": "other", "vs": None}) == [
        ("spot", "other"), ("vs", "other")]


def test_a_missing_key_is_the_levels_other_and_top_level_other_is_a_leaf():
    keys = {"spot": "open_raise", "pos": None, "raiser": "BTN"}
    assert st.node_path("spot", ("pos", "raiser"), keys)[1] == ("pos", "other")
    assert st.node_path("spot", ("pos",), {"spot": "other", "pos": "BTN"}) == [("spot", "other")]


def test_no_step_says_an_other():
    assert st.node_steps([("spot", "other")]) is None
    assert st.node_steps([("spot", "open_raise"), ("pos", "other")]) is None


def test_every_node_step_is_a_valid_chain_step():
    steps = st.node_steps([("pot", "three_bet"), ("role", "caller"), ("place", "oop"),
                           ("pair", "BB_vs_BTN"), ("stack", "40-60"), ("vs", "fish")])
    parsed = CHAIN.validate_python(steps)
    assert [s.k for s in parsed] == ["pot", "pos", "stack", "vs"]
    pot = parsed[0]
    assert (pot.v, pot.role, pot.place, pot.players, pot.opp) == (
        ["three_bet"], "caller", "oop", "heads_up", ["BTN"])
    multi = st.node_steps([("pot", "limped"), ("place", "middle"), ("pair", "multiway")])
    assert CHAIN.validate_python(multi)[0].players == "multiway"


def test_default_dims_follow_the_format_and_vs_is_cash_only():
    assert st.resolved_dims("start", "cash", None) == ("pos", "raiser")
    assert st.resolved_dims("start", "tournament", None) == ("stack", "pos", "raiser")
    assert st.resolved_dims("pot", "tournament", None)[0] == "stack"
    assert st.resolved_dims("start", "tournament", ["pos", "vs"]) == ("pos",)


# ── the 20k fixture ──────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    _clear()
    yield _app()
    _clear()


@pytest.fixture(scope="module")
def hero(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def _res(db, hero, steps: list[dict]):
    return chain_mod.resolve(db, 1, hero, CHAIN.validate_python(steps))


@pytest.mark.parametrize("view,dims", [("start", ["pos", "raiser"]),
                                       ("start", ["stack", "pos", "raiser", "vs"]),
                                       ("pot", ["role", "place", "pair"]),
                                       ("pot", ["stack", "vs"])])
def test_siblings_partition_their_parent(client, view, dims):
    t = _tree(client, view=view, dims=dims, field=False)
    assert t["total_hands"] > 19_000
    parents = [None, *(n["id"] for n in t["nodes"])]
    for parent in parents:
        kids = _kids(t, parent)
        if not kids:
            continue
        hands = t["total_hands"] if parent is None else _node(t, parent)["hands"]
        total = t["ev_bb100"] if parent is None else _node(t, parent)["contribution_bb100"]
        assert sum(k["hands"] for k in kids) == hands, parent
        assert sum(k["contribution_bb100"] for k in kids) == pytest.approx(total, abs=1e-2), parent


def test_top_level_shares_sum_to_one_and_the_rows_reach_the_win_rate(client):
    t = _tree(client, field=False)
    top = _kids(t, None)
    assert sum(n["share"] for n in top) == pytest.approx(1.0, abs=1e-4)
    assert sum(n["share"] * n["bb100"] for n in top) == pytest.approx(t["bb100"], abs=1e-2)


def test_other_is_visible_and_holds_the_hands_in_no_row(client, bench_db, hero):
    t = _tree(client, field=False)
    other = _node(t, "other")
    assert other["steps"] is None and other["parent"] is None and other["group"] == "other"
    in_rows = sum(n["hands"] for n in _kids(t, None) if n["key"] != "other")
    assert other["hands"] == t["total_hands"] - in_rows > 0
    assert _kids(t, None)[-1]["key"] == "other"
    # hands in no row: nothing to decide (a walk), or a squeeze in front
    n = bench_db.execute(
        "SELECT COUNT(*) FROM hand_players hp WHERE player_id = ? AND (h2n_start & 15) = 0 "
        "AND COALESCE(h2n_valid, TRUE) AND is_tournament IS NOT TRUE", [hero]).fetchone()[0]
    assert other["hands"] == n


def test_total_is_the_reports_win_rate(client, bench_db, hero):
    t = _tree(client, field=False)
    res = _res(bench_db, hero, [])
    acc = split_mod.plain_acc(bench_db, res)
    assert t["total_hands"] == acc.hands
    assert t["bb100"] == pytest.approx(acc.won_bb / acc.hands * 100.0, abs=1e-3)
    assert t["ev_bb100"] == pytest.approx(acc.ev_bb / acc.hands * 100.0, abs=1e-3)
    lo, hi = t["ev_ci"]
    assert lo < t["ev_bb100"] < hi
    assert hi - t["ev_bb100"] == pytest.approx(1.96 * t["ev_se"], abs=1e-3)


@pytest.mark.parametrize("view,dims", [("start", ["pos", "raiser"]), ("start", ["stack", "vs"]),
                                       ("pot", ["role", "place", "pair"])])
def test_a_nodes_steps_give_its_hands_on_the_reports(client, bench_db, hero, view, dims):
    t = _tree(client, view=view, dims=dims, field=False)
    done = 0
    for n in t["nodes"]:
        if n["steps"] is None or n["hands"] < 100:
            continue
        assert _res(bench_db, hero, n["steps"]).n_cases == n["hands"], n["id"]
        done += 1
    assert done >= 8


def test_a_plain_nodes_money_is_the_reports(client, bench_db, hero):
    t = _tree(client, view="pot", dims=["role", "place"], field=False)
    n = _node(t, "single_raised/raiser/ip")
    acc = split_mod.plain_acc(bench_db, _res(bench_db, hero, n["steps"]))
    assert n["bb100"] == pytest.approx(acc.won_bb / acc.hands * 100.0, abs=1e-3)


def test_first_decisions_are_the_next_actions_of_the_row(client, bench_db, hero):
    t = _tree(client, dims=[], field=False)
    n = _node(t, "open_raise")
    res = _res(bench_db, hero, n["steps"])
    rows = {r["key"]: r["values"] for r in split_mod.split(bench_db, res, "next_actions")["rows"]}
    got = {a["key"]: (a["hits"], a["opps"]) for a in n["actions"]}
    assert got == {k: (rows[f"preflop:{k}"]["hands"], rows[f"preflop:{k}"]["opps"])
                   for k in ("fold", "call", "raise")}


def test_ids_match_between_periods_for_the_own_past(client):
    full = _tree(client, field=False)
    part = _tree(client, field=False, chain=[{"k": "date", "to": "2100-01-01"}])
    assert {n["id"] for n in part["nodes"]} == {n["id"] for n in full["nodes"]}
    assert _tree(client, field=False, chain=[{"k": "date", "to": "1999-01-01"}])["nodes"] == []


def test_field_reads_other_players_of_the_same_game_only(client, bench_db, hero):
    t = _tree(client, dims=["pos"], chain=[{"k": "pos", "v": ["BTN"]}])
    n = _node(t, "unopened/BTN")
    fold = next(a for a in n["actions"] if a["key"] == "fold")
    hits, opps = bench_db.execute(
        "SELECT SUM(CASE WHEN ((h2n_first >> 2) & 7) = 0 THEN 1 ELSE 0 END), COUNT(*) "
        "FROM hand_players hp WHERE player_id <> ? AND h2n_pos = 'BTN' AND (h2n_start & 15) = 1 "
        "AND h2n_first > 0 AND COALESCE(h2n_valid, TRUE) AND is_tournament IS NOT TRUE",
        [hero]).fetchone()
    assert (fold["field"]["hits"], fold["field"]["opps"]) == (hits, opps)
    assert 0.99 < fold["field"]["coverage"] <= 1.0


def test_field_leaves_out_the_time_steps_and_says_so(client):
    all_dates = _tree(client, dims=[])
    dated = _tree(client, dims=[], chain=[{"k": "date", "from": "2000-01-01"}])
    assert dated["ignored_steps"] == ["date"] and all_dates["ignored_steps"] == []
    a, b = (_node(x, "unopened")["actions"][0]["field"] for x in (all_dates, dated))
    assert a["opps"] == b["opps"]


def test_a_chain_on_cards_has_no_field_and_no_norm(client):
    t = _tree(client, dims=[], norm={}, chain=[{"k": "cells", "v": ["AA", "KK", "AKs"]}])
    assert t["blocked_steps"] == ["cells"]
    assert t["norm_source"] == "none" and t["cohort"] is None
    assert all(a["field"] is None for n in t["nodes"] for a in n["actions"])
    assert all(o["field"] is None for o in t["overlaps"])


def test_overlaps_are_the_rows_and_stay_out_of_the_tree(client, bench_db, hero):
    t = _tree(client)
    rows = {o["key"]: o for o in t["overlaps"]}
    hits, opps = bench_db.execute(
        "SELECT SUM(((h2n_pre_case >> 9) & 1)::INT), SUM(((h2n_pre_opp >> 9) & 1)::INT) "
        "FROM hand_players hp WHERE player_id = ? AND COALESCE(h2n_valid, TRUE) "
        "AND is_tournament IS NOT TRUE", [hero]).fetchone()
    assert (rows["P07"]["hits"], rows["P07"]["opps"]) == (hits, opps)
    assert rows["P07"]["share"] == pytest.approx(opps / t["total_hands"], abs=1e-5)
    # opportunities cut across nodes: their shares add up to far more than one
    assert sum(o["share"] for o in t["overlaps"]) > 1.0
    assert not {n["id"] for n in t["nodes"]} & set(rows)
    assert rows["P26F"]["steps"][0] == {"k": "pos", "v": ["BB", "BBHU"], "label": "Big Blind"}
    assert _res(bench_db, hero, rows["P07"]["steps"]).n_cases == hits


def test_an_overlap_on_a_blind_opens_the_heads_up_hands_it_counted(db, monkeypatch):
    """Three full-table folds to a steal and two heads-up ones: the overlap counts all five, so
    its steps must open all five."""
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    texts = [hh(["V", "SB", "Hero", "UTG", "MP", "CO"], "UTG F, MP F, CO F, V R3, SB F, Hero F",
                hero="Hero", cards={"Hero": "2h 7d"}, hand_no=i) for i in range(1, 4)]
    texts += [hh(["V", "Hero"], "V R3, Hero F", hero="Hero", cards={"Hero": "2h 7d"},
                 hand_no=i) for i in range(4, 6)]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, ["\n\n\n".join(texts)], 1)
    _clear()
    steal = next(o for o in _tree(_app())["overlaps"] if o["key"] == "P26F")
    assert steal["opps"] == 5
    hero = db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    assert _res(db, hero, [s for s in steal["steps"] if s["k"] == "pos"]).n_cases == 5
    _clear()
    invalidate_hero_cache()


def test_an_opponents_row_bits_are_his_decoded_rows(bench_db):
    # The field reads opponents' stored bits: they must equal what the matcher finds for him
    pid = bench_db.execute(
        "SELECT player_id FROM hand_players WHERE player_id <> (SELECT id FROM players WHERE "
        "username = 'Hero') GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1").fetchone()[0]
    for key in ("V02", "P07", "C01", "C04"):
        bits = bench_db.execute(
            f"SELECT COALESCE(SUM({st.sql_case(key)}), 0) FROM hand_players hp "
            "WHERE player_id = ? AND COALESCE(h2n_valid, TRUE)", [pid]).fetchone()[0]
        assert _res(bench_db, pid, [{"k": "row", "key": key}]).n_cases == bits, key


def test_vs_dim_is_the_vs_step(client, bench_db, hero):
    t = _tree(client, dims=["vs"], field=False)
    n = _node(t, "unopened/fish")
    assert n["steps"][-1]["k"] == "vs"
    assert _res(bench_db, hero, n["steps"]).n_cases == n["hands"]
    assert sum(k["hands"] for k in _kids(t, "unopened")) == _node(t, "unopened")["hands"]


# ── the norm ─────────────────────────────────────────────────────────────


def test_no_norm_unless_asked(client):
    t = _tree(client)
    assert t["norm_source"] == "none" and t["cohort"] is None and t["norm"] is None
    assert all(n["norm"] is None and n["gain_bb100"] is None for n in t["nodes"])


def test_short_samples_never_make_a_regulars_norm(client):
    # Even the recurring opponents in this sample play fewer than 1,000 hands.
    t = _tree(client, norm={"min_player_hands": 1000})
    assert t["norm_source"] == "pool"
    assert t["cohort"]["used"] is False
    assert {n["norm"]["source"] for n in t["nodes"] if n["norm"]} == {"pool"}
    assert all(n["gain_bb100"] is None for n in t["nodes"])
    assert all(n["norm"] is None or n["norm"]["hands"] >= st.NORM_MIN_NODE_HANDS
               for n in t["nodes"])


def test_a_thin_node_has_no_norm_at_all(client):
    t = _tree(client, norm={"min_node_hands": 10 ** 9})
    assert t["norm_source"] == "none" and t["norm"] is None
    assert all(n["norm"] is None for n in t["nodes"])


def test_norm_sources_fall_back_in_order(client):
    t = _tree(client, norm={"min_player_hands": 5, "min_node_hands": 200})
    assert t["cohort"]["used"] is True and t["norm_source"] == "regs"
    sources = {n["norm"]["source"] for n in t["nodes"] if n["norm"]}
    assert {"regs", "pool"} <= sources
    for n in t["nodes"]:
        if n["norm"] and n["norm"]["source"] == "regs_parent":
            assert n["dim"] != "pos" and n["parent"] is not None
    assert t["cohort"]["games"][0]["room"] == "GG Network"
    assert t["cohort"]["games"][0]["hands"] >= t["cohort"]["games"][-1]["hands"]


def test_gain_needs_a_regulars_norm_with_enough_hands(client):
    t = _tree(client, norm={"min_player_hands": 5, "min_node_hands": 200})
    regs = [n for n in t["nodes"] if n["norm"] and n["norm"]["source"] == "regs"]
    eligible = [n for n in regs if n["norm"]["hands"] >= st.GAIN_MIN_NORM_HANDS]
    # Some spots have enough regulars to show a norm but too few to estimate gain.
    assert 0 < len(eligible) < len(regs)
    assert {n["id"] for n in t["nodes"] if n["gain_bb100"] is not None} == {
        n["id"] for n in eligible}
    n = eligible[0]
    assert n["gain_bb100"] == pytest.approx(
        n["hands"] / t["total_hands"] * (n["norm"]["ev_bb100"] - n["ev_bb100"]), abs=1e-2)
    assert n["gain_ci"][0] < n["gain_bb100"] < n["gain_ci"][1]


def test_the_target_and_hero_accounts_are_no_field_rows(client, bench_db, hero):
    other = bench_db.execute(
        "SELECT player_id FROM hand_players WHERE player_id <> ? GROUP BY 1 "
        "ORDER BY COUNT(*) DESC, 1 LIMIT 1", [hero]).fetchone()[0]
    t = _tree(client, player_id=other, dims=[])
    n = t["nodes"][0]
    action = n["actions"][0]
    line = next(ln for ln in st.START_LINES if ln.key == action["key"])
    games = bench_db.execute(
        f"SELECT DISTINCT {', '.join(st.COHORT_CASH)} {st.ROWS_FROM} WHERE hp.player_id = ?",
        [other]).fetchall()
    rows = bench_db.execute(
        f"SELECT SUM({line.opp}) {st.ROWS_FROM} WHERE hp.player_id NOT IN (?, ?) "
        f"AND COALESCE(hp.h2n_valid, TRUE) AND hp.is_tournament IS NOT TRUE "
        f"AND {st.cohort_sql(st.COHORT_CASH, games)} AND {st.KEY_SQL['spot']} = ?",
        [hero, other, n["key"]]).fetchone()[0]
    assert action["field"]["opps"] == rows


def test_a_group_of_players_is_one_target(client, bench_db, hero):
    other = bench_db.execute(
        "SELECT player_id FROM hand_players WHERE player_id <> ? GROUP BY 1 "
        "ORDER BY COUNT(*) DESC, 1 LIMIT 1", [hero]).fetchone()[0]
    one = _tree(client, player_id=hero, field=False)["total_hands"]
    two = _tree(client, player_ids=[hero, other], norm={})
    n = bench_db.execute("SELECT COUNT(*) FROM hand_players WHERE player_id = ? "
                         "AND COALESCE(h2n_valid, TRUE)", [other]).fetchone()[0]
    assert two["total_hands"] == one + n
    assert any(o["vs_me"] for o in two["overlaps"])
    out = _lines(client, player_ids=[hero, other],
                 node={"spot": "open_raise", "pos": "BB"})
    assert out["hands"] > 0 and out["lines"][0]["vs_me"]


# ── lines ────────────────────────────────────────────────────────────────


def test_lines_are_the_trees_actions(client):
    node = {"spot": "open_raise", "pos": "BB", "raiser": "BTN"}
    tree = _node(_tree(client), "open_raise/BB/BTN")
    out = _lines(client, node=node)
    assert out["hands"] == tree["hands"]
    assert [(ln["key"], ln["hits"], ln["opps"], ln["field"]) for ln in out["lines"]] == [
        (a["key"], a["hits"], a["opps"], a["field"]) for a in tree["actions"]]


def test_vs_me_is_inside_the_field_and_needs_a_player_in_front(client):
    out = _lines(client, node={"spot": "open_raise", "pos": "BB", "raiser": "BTN"})
    fold = out["lines"][0]
    assert fold["vs_me"]["opps"] < fold["field"]["opps"]
    assert _lines(client, node={"spot": "unopened", "pos": "BTN"})["lines"][0]["vs_me"] is None
    multi = _lines(client, view="pot",
                   node={"pot": "single_raised", "role": "raiser", "pair": "multiway"})
    assert all(ln["vs_me"] is None for ln in multi["lines"])


def test_line_steps_open_the_line_on_the_reports(client, bench_db, hero):
    tree = _tree(client, dims=["pos"], field=False)
    node = _node(tree, "open_raise/BB")
    out = _lines(client, node=node["keys"])
    call = next(ln for ln in out["lines"] if ln["key"] == "call")
    assert _res(bench_db, hero, [*node["steps"], *call["steps"]]).n_cases == call["hits"]
    assert _lines(client, node={"spot": "unopened"})["lines"][0]["steps"] is None
    pot = _tree(client, view="pot", dims=["role"], field=False)
    node = _node(pot, "single_raised/raiser")
    cbet = _lines(client, view="pot", node=node["keys"])["lines"][0]
    assert cbet["key"] == "cbet"
    assert _res(bench_db, hero, [*node["steps"], *cbet["steps"]]).n_cases == cbet["hits"]


def test_size_rows_are_the_bet_sizing_of_the_row(client, bench_db, hero):
    pot = _tree(client, view="pot", dims=["role"], field=False)
    node = _node(pot, "single_raised/raiser")
    cbet = _lines(client, view="pot", node=node["keys"])["lines"][0]
    assert sum(s["count"] for s in cbet["sizes"]) <= cbet["hits"]
    assert sum(s["share"] for s in cbet["sizes"]) == pytest.approx(100.0, abs=1e-2)
    base = [*node["steps"], *cbet["steps"]]
    for s in cbet["sizes"]:
        if s["count"] < 20:
            continue
        res = _res(bench_db, hero, [*base, {"k": "betsize", "bucket": s["bucket"]}])
        assert res.n_cases == s["count"], s["bucket"]
        rows = {r["key"]: r["values"] for r in split_mod.split(bench_db, res, "faced_next")["rows"]}
        got = rows.get("flop:all_fold")
        assert (s["fold"]["hits"], s["fold"]["opps"]) == (got["hands"], got["opps"]), s["bucket"]


def test_answer_rows_count_every_bet_faced(client):
    out = _lines(client, view="pot", node={"pot": "single_raised", "role": "caller"})
    fold = next(ln for ln in out["lines"] if ln["key"] == "fold_cbet")
    assert fold["sized"] == "answer"
    assert sum(s["count"] for s in fold["sizes"]) == fold["opps"]
    assert sum(s["fold"]["hits"] for s in fold["sizes"]) == fold["hits"]


def test_required_fold_rises_with_the_size(client):
    out = _lines(client, view="pot", node={"pot": "single_raised", "role": "raiser"})
    sizes = {s["bucket"]: s["required_fold"] for s in out["lines"][0]["sizes"]}
    assert sizes["bet_35_50"][1] <= sizes["bet_70_100"][0]
    lo, hi = sizes["bet_35_50"]
    assert 25.92 <= lo <= hi <= 33.34      # 35% to half pot


@pytest.mark.parametrize("view,top", [("start", {"spot": "open_raise"}),
                                      ("start", {"spot": "unopened"}),
                                      ("pot", {"pot": "single_raised"})])
def test_a_vs_node_reads_its_sizes_on_the_same_rows(client, view, top):
    dims = ["vs"]
    node = next(n for n in _tree(client, view=view, dims=dims, field=False)["nodes"]
                if n["keys"].get("vs") == "fish" and top.items() <= n["keys"].items())
    out = _lines(client, view=view, node=node["keys"])
    assert out["hands"] == node["hands"]
    assert any(ln["sizes"] for ln in out["lines"])


def test_the_vs_leaves_of_a_tree_are_the_vs_steps_hands(client, bench_db, hero):
    t = _tree(client, dims=["vs"], field=False)
    parents = {n["parent"] for n in t["nodes"]}
    leaves = [n for n in t["nodes"] if n["id"] not in parents]
    assert sum(n["hands"] for n in leaves) == t["total_hands"]
    for kind in ("fish", "regs"):
        hands = sum(n["hands"] for n in leaves if n["keys"].get("vs") == kind)
        assert hands == _res(bench_db, hero, [{"k": "vs", "v": kind}]).n_cases


def test_size_rows_stop_at_the_cap_and_say_so(client, monkeypatch):
    monkeypatch.setattr(sl, "SIZE_ROWS_FIELD", 10)
    out = _lines(client, view="pot", node={"pot": "single_raised", "role": "raiser"})
    assert out["sizes_capped"] is True
    assert sum(s["field_fold"]["opps"] for s in out["lines"][0]["sizes"] if s["field_fold"]) <= 10


def test_other_has_no_lines(client):
    assert _lines(client, node={"spot": "other"})["lines"] == []


# ── requests ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize("body", [
    {"chain": [{"k": "row", "key": "P07"}]},
    {"chain": [{"k": "faced", "street": "preflop", "a": "open_raise"}]},
    {"view": "pot", "dims": ["raiser"]},
    {"view": "start", "dims": ["role"]},
    {"dims": ["pos", "pos"]},
    {"dims": ["nope"]},
    {"norm": {"min_player_hands": 0}},
])
def test_bad_tree_requests_are_422(client, body):
    assert client.post("/api/reports/spot-tree", json=body).status_code == 422


@pytest.mark.parametrize("body", [
    {"node": {"pos": "BB"}},
    {"node": {"spot": "unopened", "role": "raiser"}},
    {"view": "pot", "node": {"spot": "unopened"}},
    {"node": {"spot": "unopened"}, "chain": [{"k": "row", "key": "P07"}]},
])
def test_bad_lines_requests_are_422(client, body):
    assert client.post("/api/reports/spot-lines", json=body).status_code == 422


def test_an_unknown_player_is_a_404(client):
    assert client.post("/api/reports/spot-tree", json={"player_id": 10 ** 8}).status_code == 404


def test_answers_are_cached_per_request(client, bench_db):
    a = _tree(client, dims=["pos"])
    b = _tree(client, dims=["raiser"])
    assert a["dims"] == ["pos"] and b["dims"] == ["raiser"]
    with patch.object(st, "_groups", side_effect=AssertionError("computed again")):
        assert _tree(client, dims=["pos"]) == a


# ── session types ────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def mixed_db():
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")
    texts = [(GG / f"{n}.txt").read_text(encoding="utf-8")
             for n in ("sample", "h2n_parity_r1", *TOURNAMENT_FILES)]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def mixed(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    invalidate_hero_cache()
    _clear()
    yield _app()
    _clear()


def _count(db, session_sql: str) -> int:
    return db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        f"WHERE p.username = 'Hero' AND COALESCE(hp.h2n_valid, TRUE) AND {session_sql}"
    ).fetchone()[0]


def test_each_session_type_reads_its_own_hands(mixed, mixed_db):
    cash = _tree(mixed)
    tour = _tree(mixed, session_type="tournament")
    assert cash["total_hands"] == _count(mixed_db, "hp.is_tournament IS NOT TRUE") > 0
    assert tour["total_hands"] == _count(mixed_db, "hp.is_tournament IS TRUE") > 0
    assert cash["session_type"] == "cash" and tour["session_type"] == "tournament"


def test_a_tournament_has_no_norm_but_has_a_field_and_stack_first(mixed):
    t = _tree(mixed, session_type="tournament", norm={"min_player_hands": 1, "min_node_hands": 1})
    assert t["dims"] == ["stack", "pos", "raiser"]
    assert t["norm_source"] == "none" and t["cohort"] is None and t["norm"] is None
    assert all(n["norm"] is None and n["gain_bb100"] is None for n in t["nodes"])
    assert any(a["field"] for n in t["nodes"] for a in n["actions"])


def test_a_tournament_field_has_no_cash_rows(mixed, mixed_db):
    t = _tree(mixed, session_type="tournament", dims=[])
    n = _kids(t, None)[0]
    f = n["actions"][0]["field"]
    rows = mixed_db.execute(
        f"SELECT COUNT(*) FROM hand_players hp WHERE hp.is_tournament IS TRUE "
        f"AND ({st.KEY_SQL['spot']}) = ?", [n["key"]]).fetchone()[0]
    assert 0 < f["opps"] <= rows


def test_a_vs_dim_is_dropped_for_tournaments(mixed):
    assert _tree(mixed, session_type="tournament", dims=["pos", "vs"])["dims"] == ["pos"]


def test_tournament_lines_read_tournament_rows(mixed):
    t = _tree(mixed, session_type="tournament", dims=[], field=False)
    n = _kids(t, None)[0]
    out = _lines(mixed, session_type="tournament", node=n["keys"])
    assert out["hands"] == n["hands"]


# ── small hands ──────────────────────────────────────────────────────────


@pytest.fixture
def small(db, monkeypatch):
    """Hero at the button, opening: the BB folds in hand 1 and calls in hand 2."""
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    order = ["Hero", "SB", "BB", "UTG", "MP", "CO"]
    pre = "UTG F, MP F, CO F, Hero R3, SB F, "
    texts = [
        hh(order, pre + "BB F", hero="Hero", cards={"Hero": "Ah Kd"}, hand_no=1),
        hh(order, pre + "BB C|BB X, Hero B3, BB F", hero="Hero", cards={"Hero": "Ah Kd"},
           board=["2c", "7d", "Jh"], hand_no=2),
    ]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, ["\n\n\n".join(texts)], 1)
    _clear()
    yield _app()
    _clear()
    invalidate_hero_cache()


def test_the_opening_raise_needs_what_the_arithmetic_says(small):
    out = _lines(small, node={"spot": "unopened", "pos": "BTN"})
    raises = next(ln for ln in out["lines"] if ln["key"] == "raise")
    assert (raises["hits"], raises["opps"]) == (2, 2)
    size = next(s for s in raises["sizes"] if s["count"] == 2)
    # 3 bb into the blinds' 1.5 bb: 3 / 4.5
    assert size["required_fold"] == [66.67, 66.67]
    # one of the two opens took the blinds
    assert (size["fold"]["hits"], size["fold"]["opps"]) == (1, 2)


def test_a_flop_bet_of_half_the_pot_needs_a_third(small):
    out = _lines(small, view="pot", node={"pot": "single_raised", "role": "raiser"})
    cbet = out["lines"][0]
    assert cbet["key"] == "cbet" and (cbet["hits"], cbet["opps"]) == (1, 1)
    # the flop pot is 6.5 bb: 3 bb into it needs 3 / 9.5
    assert cbet["sizes"][0]["required_fold"] == [31.58, 31.58]
    assert (cbet["sizes"][0]["fold"]["hits"], cbet["sizes"][0]["fold"]["opps"]) == (1, 1)


def _hero_hands(db, monkeypatch, texts: list[str]) -> TestClient:
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, ["\n\n\n".join(texts)], 1)
    _clear()
    return _app()


def test_a_preflop_reraise_has_one_size(db, monkeypatch):
    """Ten 3-bets to 9 bb over a 3 bb open and ten to 14 bb."""
    pre = "UTG F, MP F, V R3, "
    texts = [hh(["Hero", "SB", "BB", "UTG", "MP", "V"], f"{pre}Hero R{to}, SB F, BB F, V F",
                hero="Hero", cards={"Hero": "Ah Kd"}, hand_no=i)
             for i, to in enumerate([9] * 10 + [14] * 10, 1)]
    out = _lines(_hero_hands(db, monkeypatch, texts), node={"spot": "open_raise", "pos": "BTN"})
    raises = next(ln for ln in out["lines"] if ln["key"] == "raise")
    sizes = {s["bucket"]: s for s in raises["sizes"]}
    assert sizes["pre_reraise_2_3x"]["count"] == 10 and sizes["pre_reraise_2_3x"]["share"] == 50.0
    assert sizes["pre_reraise_gt_4x"]["count"] == 10 and sizes["pre_reraise_gt_4x"]["share"] == 50.0
    assert len(sizes) == 2
    _clear()
    invalidate_hero_cache()


@pytest.mark.parametrize("bet,needed", [(30, 75.0), (40, 80.0), (100, 80.0)])
def test_required_fold_reads_a_bet_on_what_can_be_called(db, monkeypatch, bet, needed):
    """A 10 bb pot (Hero and V put in 5 each) and V has 35 bb behind after the blinds' posts...
    a bet above what he can call risks only what he can call."""
    pre = "UTG F, MP F, CO F, Hero R5, SB F, V C"
    text = hh(["Hero", "SB", "V", "UTG", "MP", "CO"], f"{pre}|V X, Hero B{bet}, V F",
              stacks={"V": 45.0, "Hero": 200.0}, hero="Hero", cards={"Hero": "Ah Kd"},
              board=["2c", "7d", "Jh"])
    out = _lines(_hero_hands(db, monkeypatch, [text]), view="pot",
                 node={"pot": "single_raised", "role": "raiser"})
    cbet = out["lines"][0]
    # the flop pot is 10.5 bb, 40 bb is all V can call
    risked = min(bet, 40)
    want = round(risked / (10.5 + risked) * 100.0, 2)
    assert cbet["sizes"][0]["required_fold"] == [want, want]
    assert want < 100.0 and abs(want - needed) < 5
    _clear()
    invalidate_hero_cache()


def test_vs_me_keeps_the_hands_where_the_raiser_was_the_target(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    pre = "UTG F, MP F, CO F, "
    texts = [
        # Hero in the big blind against a button open: his spot
        hh(["V1", "SB", "Hero", "UTG", "MP", "CO"], pre + "V1 R3, SB F, Hero F", hero="Hero",
           cards={"Hero": "2h 7d"}, hand_no=1),
        # V2 in the same spot against Hero's open: folds
        hh(["Hero", "SB", "V2", "UTG", "MP", "CO"], pre + "Hero R3, SB F, V2 F", hero="Hero",
           cards={"Hero": "Ah Kd"}, hand_no=2),
        # V2 in the same spot against someone else: calls, and stays out of `vs_me`
        hh(["V3", "SB", "V2", "UTG", "MP", "CO"], pre + "V3 R3, SB F, V2 C|V2 X, V3 B3, V2 F",
           board=["2c", "7d", "Jh"], hand_no=3),
    ]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, ["\n\n\n".join(texts)], 1)
    _clear()
    out = _lines(_app(), node={"spot": "open_raise", "pos": "BB", "raiser": "BTN"})
    fold = out["lines"][0]
    assert fold["key"] == "fold" and (fold["hits"], fold["opps"]) == (1, 1)
    assert (fold["field"]["hits"], fold["field"]["opps"]) == (1, 2)
    assert (fold["vs_me"]["hits"], fold["vs_me"]["opps"]) == (1, 1)
    _clear()
    invalidate_hero_cache()


def _reg_rows(ids, game, hands=200) -> list[tuple]:
    return [(i, *game, hands) for i in ids]


def _regs_read(monkeypatch, listed) -> tuple[dict, list]:
    """`_read_regs` on a given list of eligible regulars: its answer and the rows it read."""
    read: list = []
    db = type("Db", (), {"unregister": lambda self, name: None})()
    monkeypatch.setattr(st, "eligible_regs", lambda *a: listed)
    monkeypatch.setattr(st, "register", lambda _db, _name, table: read.extend(
        table.to_pylist()))
    monkeypatch.setattr(st, "_groups", lambda *a: [])
    others = st.Others("TRUE", [], "TRUE", [], [], [])
    q = st.SpotTreeQuery(workspace_id=1, norm={})
    res = type("Res", (), {"workspace_id": 1})()
    return st._read_regs(db, res, None, others, q, st.Source(), [], ("a", "b"), ()), read


def test_regulars_are_counted_per_game(monkeypatch):
    """Ten regulars at a side game and one with 50,000 hands at the main game: that one player is
    no norm for the main game, so his rows stay out and the side game stays."""
    side, main = (1, 0.5), (1, 1.0)
    listed = [*_reg_rows(range(10), side), *_reg_rows([99], main, 50_000)]
    out, read = _regs_read(monkeypatch, listed)
    assert out["used"] is True and out["players"] == 10 and out["hands"] == 2000
    assert {r["player_id"] for r in read} == set(range(10))


def test_no_game_with_enough_regulars_says_how_many_the_best_one_had(monkeypatch):
    out, read = _regs_read(monkeypatch, [*_reg_rows(range(6), (1, 0.5)),
                                         *_reg_rows(range(6, 10), (1, 1.0))])
    assert out == {"players": 6, "hands": 2000, "used": False} and read == []


def test_a_thin_pair_never_falls_back_across_a_position():
    """The parent of a `pair` node pools every position: its regulars are no norm for one pair."""
    tree = st._Tree("pot", ("role", "place", "pair"))
    cell = _cell(n=800, ev=80.0, ev2=800.0)
    cell += [0.0] * (len(st.POT_LINES) * 2 - 2)
    keys = {"pot": "three_bet", "role": "caller", "place": "ip", "pair": "SB_vs_BTN"}
    tree.add_mine(keys, ("game",), cell)
    tree.add_other("regs", {**keys, "pair": "SB_vs_BTN"}, ("game",),
                   [50.0, *cell[1:]])
    place = tree.nodes["three_bet/caller/ip"]
    st._add(place.regs, ("game",), [8000.0, *cell[1:]])
    node = tree.nodes["three_bet/caller/ip/SB_vs_BTN"]
    assert st._pick_norm(tree, node, st._Gate(500)) is None
    assert st._pick_norm(tree, place, st._Gate(500))[1] == "regs"


def test_an_empty_tree_says_when_stored_steps_hid_the_hands(client, bench_db, hero):
    """During a rebuild a step on the stored columns matches nothing: the empty answer still says
    why."""
    bench_db.execute("CREATE TEMP TABLE keep_start AS SELECT rowid AS r, h2n_start, h2n_pot "
                     "FROM hand_players")
    try:
        bench_db.execute("UPDATE hand_players SET h2n_start = NULL, h2n_pot = NULL")
        _clear()
        total = _tree(client)["total_hands"]
        pot = _tree(client, chain=[{"k": "pot", "v": ["three_bet"]}])
        assert (pot["total_hands"], pot["unstored_hands"]) == (0, total)
        kept = _tree(client, chain=[{"k": "nohu"}])
        assert 0 < kept["total_hands"] <= total and kept["unstored_hands"] == kept["total_hands"]
        assert _tree(client, chain=[{"k": "tsize", "v": [99]}])["unstored_hands"] == 0
    finally:
        bench_db.execute("UPDATE hand_players hp SET h2n_start = k.h2n_start, h2n_pot = k.h2n_pot "
                         "FROM keep_start k WHERE hp.rowid = k.r")
        bench_db.execute("DROP TABLE keep_start")
        _clear()


def test_a_hand_in_no_row_is_in_other(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    # Everyone folds to the blinds and the small blind folds: a walk for Hero in the big blind
    order = ["BTN", "SB", "Hero", "UTG", "MP", "CO"]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(db, [hh(order, "UTG F, MP F, CO F, BTN F, SB F", hero="Hero",
                               cards={"Hero": "Ah Kd"})], 1)
    _clear()
    t = _tree(_app())
    assert [n["id"] for n in t["nodes"]] == ["other"]
    assert t["nodes"][0]["hands"] == 1 and t["nodes"][0]["share"] == 1.0
