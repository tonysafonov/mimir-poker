"""GET /api/reports/graph over the Spots map's chains: a node's `steps` (`pot` + `pos`,
`raiser` / `covering`, and the line levels' `sline` steps) graph exactly the hands
POST /api/reports/spot counts for the same chain, and the graph's last point is the money the
node shows.

Mimir Poker's own analytics, no Hand2Note number: the tests pin that the map, the panel head and
the Graph tab read one hand set.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import responses
from app.reports.chain import CHAIN


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


def _clear() -> None:
    chain_mod.clear_cache()
    responses.clear_cache()


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    _clear()
    yield TestClient(app)
    _clear()


@pytest.fixture(scope="module")
def hero(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def _tree(client, **body) -> dict:
    r = client.post("/api/reports/spot-tree", json={"workspace_id": 1, "field": False, **body})
    assert r.status_code == 200, r.text
    return r.json()


def _leaves(tree: dict, n: int) -> list[dict]:
    parents = {x["parent"] for x in tree["nodes"]}
    out = [x for x in tree["nodes"] if x["id"] not in parents and x["steps"]
           and x["keys"].get("pot") != "no_flop"]
    return sorted(out, key=lambda x: -x["hands"])[:n]


def _won_bb(db, hero, steps) -> tuple[int, float]:
    """(case hands, their summed won bb) straight from the resolution's case ids."""
    res = chain_mod.resolve(db, 1, hero, CHAIN.validate_python(steps))
    ids = chain_mod.case_ids(db, res)
    if not ids:
        return 0, 0.0
    won = db.execute(
        "SELECT SUM(COALESCE(won_bb, 0)) FROM hand_players WHERE workspace_id = 1 "
        "AND player_id = ? AND hand_id IN (SELECT UNNEST(?))", [hero, ids]).fetchone()[0]
    return len(ids), float(won or 0)


def _check(client, db, hero, node: dict) -> None:
    steps = node["steps"]
    spot = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": steps})
    assert spot.status_code == 200, spot.text
    graph = client.get("/api/reports/graph", params={"workspace_id": 1,
                                                      "chain": json.dumps(steps)})
    assert graph.status_code == 200, graph.text
    g = graph.json()
    n_cases, won = _won_bb(db, hero, steps)
    assert g["hands"] == spot.json()["hands"] == n_cases == node["hands"], steps
    last = g["points"][-1]["cumulative_bb"] if g["points"] else 0.0
    assert last == pytest.approx(won, abs=0.01), steps
    if node.get("bb100") is not None:
        assert last == pytest.approx(node["hands"] * node["bb100"] / 100, abs=0.05), steps


def test_pot_leaves_graph_their_hands(client, bench_db, hero):
    leaves = _leaves(_tree(client, view="pot"), 6)
    assert leaves and all(any(s["k"] == "pot" for s in x["steps"]) for x in leaves)
    assert any(s["k"] == "pos" for x in leaves for s in x["steps"])
    for leaf in leaves:
        _check(client, bench_db, hero, leaf)


def test_start_leaves_graph_their_hands(client, bench_db, hero):
    for leaf in _leaves(_tree(client, view="start"), 4):
        _check(client, bench_db, hero, leaf)


def test_line_levels_graph_their_hands(client, bench_db, hero):
    leaf = _leaves(_tree(client, view="pot"), 1)[0]
    flop = _tree(client, view="pot", under=leaf["keys"])
    nodes = [x for x in flop["nodes"] if x["steps"]]
    assert any(s["k"] == "sline" for x in nodes for s in x["steps"])
    for node in nodes:
        _check(client, bench_db, hero, node)
    # one street deeper: the turn under the flop line with the most hands that goes on
    going = [x for x in nodes if x["dim"] == "flop_line" and x["key"] != "more"
             and not x["key"].endswith(("F", "f"))]
    turn = _tree(client, view="pot", under=max(going, key=lambda x: x["hands"])["keys"])
    deep = [x for x in turn["nodes"] if x["steps"]]
    assert deep and all(sum(s["k"] == "sline" for s in x["steps"]) == 2 for x in deep)
    for node in deep:
        _check(client, bench_db, hero, node)
