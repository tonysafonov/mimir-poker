"""Graph track: the sampled graph and the chain graph cache must return
exactly what the former per-hand loop returned.

Runs on the 20k bench DB of test_reports_lite (same module-scoped fixtures).
"""

from __future__ import annotations

import json
import math
from datetime import timedelta

import pytest

import app.api.reports as rep
from app import data_generation
from tests.test_reports_lite import C01, P01, bench_db, client, hero_id  # noqa: F401 (fixtures)

FIELDS = ["cumulative_bb", "cumulative_ev_bb", "cumulative_rake_bb", "cumulative_jackpot_bb",
          "cumulative_showdown_bb", "cumulative_nonshowdown_bb", "cumulative_usd",
          "cumulative_ev_usd", "cumulative_rake_usd", "cumulative_jackpot_usd",
          "cumulative_showdown_usd", "cumulative_nonshowdown_usd"]


def _legacy_graph(db, player_id, where="", params=(), last_n=None):
    """The former get_graph loop: DECIMAL rows, float() per value, one point per hand."""
    rows = db.execute(f"""
        SELECT hp.won_bb, COALESCE(hp.all_in_ev_bb, hp.won_bb), COALESCE(hp.rake_bb, 0),
               h.played_at, COALESCE(hp.won, 0), COALESCE(hp.rake, 0),
               COALESCE(hp.all_in_ev_bb, hp.won_bb) * h.bb_amount,
               COALESCE(hp.went_to_showdown, FALSE), COALESCE(hp.jackpot_bb, 0),
               COALESCE(hp.jackpot, 0)
        FROM hand_players hp JOIN hands h ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        WHERE hp.player_id = ? AND h.workspace_id = 1 {where}
        ORDER BY h.played_at ASC, h.id ASC""", [player_id, *params]).fetchall()
    if last_n and len(rows) > last_n:
        rows = rows[-last_n:]
    cum = [0.0] * 12
    points, won, starts, ts, prev = [], [], [], [], None
    for i, (wb, eb, rb, at, wu, ru, eu, sd, jb, ju) in enumerate(rows):
        wb, wu = float(wb or 0), float(wu or 0)
        won.append(wb)
        if i == 0:
            starts.append(1)
        elif prev and (at - prev) > timedelta(minutes=10):
            starts.append(i + 1)
        ts.append(at.isoformat())
        prev = at
        deltas = [wb, float(eb or 0), float(rb or 0), float(jb or 0),
                  wb if sd else 0.0, 0.0 if sd else wb, wu, float(eu or 0), float(ru or 0),
                  float(ju or 0), wu if sd else 0.0, 0.0 if sd else wu]
        for k, d in enumerate(deltas):
            cum[k] += d       # += 0.0 on the branch not taken is a no-op (cum is never -0.0)
        points.append({"hand_number": i + 1, "played_at": ts[-1],
                       **{f: round(cum[k], 2) for k, f in enumerate(FIELDS)}})
    sessions = []
    for j, s in enumerate(starts):
        e = starts[j + 1] - 1 if j + 1 < len(starts) else len(points)
        sessions.append({"start_hand": s, "end_hand": e, "start_time": ts[s - 1],
                         "end_time": ts[e - 1]})
    variance = None
    n = len(won)
    if n >= 2:
        mean = sum(won) / n
        sd_h = math.sqrt(sum((x - mean) ** 2 for x in won) / (n - 1))
        wr = round(mean * 100, 2)
        se = sd_h * 100 / math.sqrt(n)
        variance = {"sd_bb": round(sd_h, 4), "sd_bb100": round(sd_h * 10, 2), "winrate_bb100": wr,
                    "ci_lower_bb100": round(wr - 1.96 * se, 2),
                    "ci_upper_bb100": round(wr + 1.96 * se, 2), "n": n}
    return {"points": points, "sessions": sessions, "variance": variance}


def _graph(client, **params):
    r = client.get("/api/reports/graph", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _js_sample(n, max_points=1000):
    """ResultsChart.tsx sampling (Math.round(i * step), last point appended)."""
    if n <= max_points:
        return list(range(n))
    step = (n - 1) / (max_points - 1)
    return [math.floor(i * step + 0.5) for i in range(max_points - 1)] + [n - 1]


@pytest.fixture
def fresh(client):
    rep._GRAPH_CACHE.clear()
    yield client
    rep._GRAPH_CACHE.clear()


def test_sample_indices_match_the_chart():
    for n in [0, 1, 2, 999, 1000, 1001, 1002, 1999, 3092, 19994, 20000, 214188, 1_000_003]:
        assert rep.sample_indices(n) == _js_sample(n), n
    assert rep.sample_indices(10, 2) == [0, 9]


def test_chart_indices_keep_highs_and_lows():
    import pyarrow as pa
    n = 50_000
    walk = [float((i * 7919) % 101 - 50) for i in range(n)]
    cum = pa.chunked_array([pa.array(walk)])
    import pyarrow.compute as pc
    cum = pc.cumulative_sum(cum)
    idx = rep.chart_indices([cum], n, 1000)
    assert len(idx) <= 1000 and idx == sorted(set(idx)) and idx[0] == 0 and idx[-1] == n - 1
    values = cum.to_pylist()
    assert max(values[i] for i in idx) == max(values) and min(values[i] for i in idx) == min(values)
    assert rep.chart_indices([cum], 900, 1000) == list(range(900))
    assert rep.chart_indices([cum], n, 2) == [0, n - 1]
    # Hand2Note's graph thinning keeps every series' extremes: a spike on another line (the
    # EV / showdown lines) that the main line doesn't have stays inside the same budget
    other = [0.0] * n
    other[12_345], other[12_346] = 5000.0, -5000.0
    other[40_001], other[40_002] = -9000.0, 9000.0
    ev = pc.cumulative_sum(pa.chunked_array([pa.array(other)]))
    idx = rep.chart_indices([cum, ev], n, 1000)
    assert len(idx) <= 1000 and idx[0] == 0 and idx[-1] == n - 1
    ev_values = ev.to_pylist()
    assert max(ev_values[i] for i in idx) == max(ev_values) == 5000.0
    assert min(ev_values[i] for i in idx) == min(ev_values) == -9000.0 + 0.0
    assert max(values[i] for i in idx) == max(values) and min(values[i] for i in idx) == min(values)


def test_rakeback_line_adds_rakeback_and_dated_bonuses(fresh, bench_db, hero_id):
    """Hand2Note's Won with rakeback: Won + Rake Paid x the account's rakeback rate, plus the
    bonuses. Hand2Note adds the bonuses of the accounts, never on the last hand: the
    earliest on the first hand that started at or after it (one older than every hand on the
    first hand), later ones on the hand before the first hand that started after them
    (reports._bonus_deltas docstring). Ours on purpose keeps those dated within the graph's
    first..last hand day, each on the last hand of its day, as the Stats tab Bonus counts them."""
    def put(section, value):
        r = fresh.put(f"/api/config/{section}", json=value)
        assert r.status_code == 200, r.text

    room, name = bench_db.execute(
        "SELECT s.code, p.username FROM players p JOIN sites s ON s.id = p.site_id "
        "WHERE p.id = ?", [hero_id]).fetchone()
    first, last = bench_db.execute(
        "SELECT MIN(h.played_at), MAX(h.played_at) FROM hand_players hp JOIN hands h "
        "ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)", [hero_id]).fetchone()
    rake, won = bench_db.execute(
        "SELECT SUM(CAST(COALESCE(hp.rake, 0) + COALESCE(hp.jackpot, 0) AS DOUBLE)), "
        "SUM(CAST(COALESCE(hp.won, 0) AS DOUBLE)) FROM hand_players hp "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)", [hero_id]).fetchone()
    before = {k: fresh.get(f"/api/config/{k}").json()["value"] for k in ("rakeback", "bonuses")}
    try:
        put("rakeback", {"players": [
            {"room": room, "username": name, "percent": 30}]})
        put("bonuses", {"bonuses": [
            {"id": 1, "room": room, "username": name, "date": first.date().isoformat(),
             "amount": 10, "description": "Bonus"},
            {"id": 2, "room": room, "username": name, "date": last.date().isoformat(),
             "amount": 5, "description": "Bonus"},
            # outside the graphed days: not on the line (as the Stats tab Bonus; Hand2Note would
            # put it on the first hand)
            {"id": 3, "room": room, "username": name, "date": "2001-01-01",
             "amount": 1000, "description": "Bonus"},
        ]})
        g = _graph(fresh, chain="[]", max_points=10**9)
        end = g["points"][-1]
        assert end["cumulative_usd"] == pytest.approx(won, abs=0.01)
        assert end["cumulative_rakeback_usd"] == pytest.approx(won + 0.3 * rake + 15, abs=0.02)
        # the first day's bonus sits on that day's last hand: the line steps up there
        day1 = [p for p in g["points"] if p["played_at"][:10] == first.date().isoformat()]
        gap = [round(p["cumulative_rakeback_usd"] - p["cumulative_usd"], 2) for p in day1]
        assert gap[-1] >= 10 and all(x < 10 for x in gap[:-1])
        # a settings change is part of the cache key
        put("bonuses", {"bonuses": []})
        g2 = _graph(fresh, chain="[]", max_points=10**9)
        assert g2["points"][-1]["cumulative_rakeback_usd"] == pytest.approx(
            won + 0.3 * rake, abs=0.02)
        # a tournament graph has no rakeback line of its own
        t = _graph(fresh, chain="[]", session_type="tournament")
        assert all(p["cumulative_rakeback_usd"] == p["cumulative_usd"] for p in t["points"])
    finally:
        for k, v in before.items():
            put(k, v)


@pytest.mark.parametrize("params, where, wparams, last_n", [
    ({}, "", [], None),                                                   # legacy, no chain
    ({"last_n": 1700}, "", [], 1700),
    ({"chain": "[]"}, "AND COALESCE(hp.h2n_valid, TRUE)", [], None),
    ({"stakes": "$0.05/$0.10"}, "AND h.stakes = ?", ["$0.05/$0.10"], None),
    ({"game_mode": ""}, "AND h.game_mode = ?", [""], None),
])
def test_graph_matches_the_per_hand_loop(fresh, bench_db, hero_id, params, where, wparams, last_n):
    ref = _legacy_graph(bench_db, hero_id, where, wparams, last_n)
    n = len(ref["points"])
    assert n > 1000          # the response really is sampled
    full = _graph(fresh, max_points=10**9, **params)
    assert full["hands"] == n
    # no rakeback or bonus configured: the rakeback line is the Won line
    for pt in full["points"]:
        assert pt.pop("cumulative_rakeback_bb") == pt["cumulative_bb"]
        assert pt.pop("cumulative_rakeback_usd") == pt["cumulative_usd"]
    assert full["points"] == ref["points"]
    assert full["sessions"] == ref["sessions"]
    assert full["variance"] == ref["variance"]
    got = _graph(fresh, **params)
    for pt in got["points"]:
        del pt["cumulative_rakeback_bb"], pt["cumulative_rakeback_usd"]
    assert got["hands"] == n and len(got["points"]) == 1000
    # the sampled response is a subset of the full one, in order, with the highs and lows kept
    by_hand = {pt["hand_number"]: pt for pt in ref["points"]}
    assert all(by_hand[pt["hand_number"]] == pt for pt in got["points"])
    hands = [pt["hand_number"] for pt in got["points"]]
    assert hands == sorted(set(hands)) and hands[0] == 1
    for key in ("cumulative_bb", "cumulative_usd", "cumulative_ev_bb", "cumulative_ev_usd",
                "cumulative_showdown_bb", "cumulative_showdown_usd",
                "cumulative_nonshowdown_bb", "cumulative_nonshowdown_usd"):
        assert max(pt[key] for pt in got["points"]) == max(pt[key] for pt in ref["points"])
        assert min(pt[key] for pt in got["points"]) == min(pt[key] for pt in ref["points"])
    assert got["points"][-1] == ref["points"][-1]
    assert got["sessions"] == ref["sessions"] and got["variance"] == ref["variance"]


def test_spot_chain_graph_sampled_points_equal_full_series(fresh, bench_db):
    for chain in (P01, C01):
        full = _graph(fresh, chain=json.dumps(chain), max_points=10**9)
        got = _graph(fresh, chain=json.dumps(chain))
        n = full["hands"]
        assert n == len(full["points"]) and n > 0
        by_hand = {p["hand_number"]: p for p in full["points"]}
        assert got["hands"] == n
        assert [by_hand[p["hand_number"]] for p in got["points"]] == got["points"]
        hands = [p["hand_number"] for p in got["points"]]
        assert hands == sorted(set(hands)) and hands[0] == 1 and hands[-1] == n
        assert len(hands) == min(n, 1000)
        assert got["sessions"] == full["sessions"] and got["variance"] == full["variance"]
        small = _graph(fresh, chain=json.dumps(chain), max_points=50)
        assert len(small["points"]) == min(n, 50) and small["points"][-1] == full["points"][-1]
        assert small["sessions"] == full["sessions"] and small["variance"] == full["variance"]


def test_graph_empty_and_errors(fresh):
    e = _graph(fresh, chain="[]", stakes="no such stakes")
    assert e == {"currency": "USD", "points": [], "sessions": [], "variance": None, "hands": 0}
    assert fresh.get("/api/reports/graph", params={"chain": "[{}]"}).status_code == 422
    assert fresh.get("/api/reports/graph", params={"chain": "[]", "player_id": 10**9}
                     ).status_code == 404
    assert fresh.get("/api/reports/graph", params={"max_points": 1}).status_code == 422


def test_chain_graph_cache(fresh, monkeypatch):
    params = {"chain": json.dumps(P01)}
    first = _graph(fresh, **params)
    assert len(rep._GRAPH_CACHE) == 1
    calls = []
    real = rep.graph_series
    monkeypatch.setattr(rep, "graph_series", lambda *a, **k: calls.append(1) or real(*a, **k))
    assert _graph(fresh, **params) == first and not calls            # served from the cache
    # every filter is part of the key
    _graph(fresh, stakes="$0.05/$0.10", **params)
    _graph(fresh, max_points=10, **params)
    assert len(calls) == 2 and len(rep._GRAPH_CACHE) == 3
    # graphs larger than the chart's GRAPH_MAX_POINTS are served but never cached
    big = _graph(fresh, max_points=rep.GRAPH_MAX_POINTS + 1, **params)
    assert big["hands"] == first["hands"] and len(calls) == 3 and len(rep._GRAPH_CACHE) == 3
    # a data change empties it
    data_generation.bump()
    assert len(rep._GRAPH_CACHE) == 0
    assert _graph(fresh, **params) == first and len(calls) == 4
    # the legacy (no chain) graph is not cached
    _graph(fresh)
    assert len(rep._GRAPH_CACHE) == 1


def test_graph_cache_is_bounded():
    assert rep._GRAPH_CACHE.max_items <= 40_000
    c = rep._GraphCache(capacity=3, max_items=10)
    mk = lambda k: rep.GraphResponse(points=[rep.GraphPoint(hand_number=i + 1, cumulative_bb=0)
                                             for i in range(k)])
    for i in range(5):
        c.put(i, mk(1))
    assert len(c) == 3 and c.get(0) is None and c.get(4) is not None
    c.put("big", mk(11))                      # larger than the whole budget: not kept
    assert c.get("big") is None
    c.put("a", mk(6)); c.put("b", mk(6))      # 12 > 10 items: the older one goes
    assert c.get("a") is None and c.get("b") is not None
