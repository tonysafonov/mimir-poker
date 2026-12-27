"""General screen with a Reports chain: `chain` filter param, CellDetail.chain parity."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import general_popup as gp
from app.api.import_hands import insert_parsed_hand
from app import data_generation
from app.general_filters import (
    DASHBOARD_KINDS, MATRIX_KINDS, params_to_steps, validate_plain_steps,
)
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain as chain_mod
from tests.test_general_popup import SIX, _cbet_hands
from tests.test_h2n_matcher import hh


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()


CARDS = {"Hero": "AhKd"}
UTG = ["X", "S", "B", "Hero", "M", "C"]   # hero under the gun
SB_SEAT = ["X", "Hero", "B", "U", "M", "C"]
BB_SEAT = ["X", "S", "Hero", "U", "M", "C"]


def _hands() -> list[str]:
    n = iter(range(100, 200))
    h = [
        # open raise EP (case) and a fold (opportunity only)
        hh(UTG, "Hero R2.5, M F, C F, X F, S F, B F", hand_no=next(n), cards=CARDS),
        hh(UTG, "Hero F, M F, C F, X F, S F, B F", hand_no=next(n), cards=CARDS),
        # 3-bet by hero on the button
        hh(SIX, "U F, M F, C R2.5, Hero R8, S F, B F, C F", hand_no=next(n), cards=CARDS),
        hh(SIX, "U F, M R2.5, C F, Hero R8, S F, B F, M F", hand_no=next(n), cards=CARDS),
        # limp-fold: hero limps, big blind raises, hero folds
        hh(SIX, "U F, M F, C F, Hero C, S F, B R4, Hero F", hand_no=next(n), cards=CARDS),
        hh(SIX, "U F, M F, C F, Hero C, S F, B C", hand_no=next(n), cards=CARDS),
        # the blinds at a full table and heads-up: one General column each
        hh(SB_SEAT, "U F, M F, C F, X F, Hero R3, B F", hand_no=next(n), cards=CARDS),
        hh(["Hero", "V"], "Hero R2.5, V F", hand_no=next(n), cards=CARDS),
        hh(BB_SEAT, "U F, M F, C F, X R2.5, S F, Hero R8, X F", hand_no=next(n), cards=CARDS),
        hh(["V", "Hero"], "V R2.5, Hero R8, V F", hand_no=next(n), cards=CARDS),
    ]
    return h + _cbet_hands()


def _insert(db):
    for t in _hands():
        insert_parsed_hand(db, parse_hand_history(t))


def _detail(client, cell, **params):
    r = client.get(f"/api/general/cell/{cell}/detail", params=params)
    assert r.status_code == 200, r.text
    return r.json()


CELLS = ["preflop.open_raise.EP", "preflop.three_bet.BTN", "postflop.cbet.Flop",
         "preflop.limp_fold.Total", "preflop.open_raise.Total", "preflop.three_bet.Total",
         "preflop.open_raise.SB", "preflop.three_bet.BB", "steal.steal.Total"]


@pytest.mark.parametrize("cell", CELLS)
def test_cell_chain_parity(client, db, cell):
    _insert(db)
    d = _detail(client, cell)
    steps = d["chain"]
    assert steps[-1]["k"] == "row" and steps[-1]["key"] == d["row"] and steps[-1]["label"]
    r = client.post("/api/reports/preflop-range", json={"workspace_id": 1, "chain": steps})
    assert r.status_code == 200, r.text
    assert r.json()["total"] == d["cases"], (cell, d["cases"], r.json()["total"])
    s = client.post("/api/reports/split", json={"workspace_id": 1, "chain": steps,
                                                "type": "next_actions"})
    assert s.status_code == 200, s.text
    # the same chain with the filters as a dashboard chain
    d2 = _detail(client, cell, chain="[]")
    assert d2["cases"] == d["cases"] and d2["chain"] == steps


def test_cases_are_nonzero_somewhere(client, db):
    _insert(db)
    got = {c: _detail(client, c)["cases"] for c in CELLS}
    assert got["preflop.limp_fold.Total"] >= 1 and got["postflop.cbet.Flop"] >= 4, got
    assert got["preflop.open_raise.EP"] >= 1, got


def test_limp_fold_chain_excludes_bb(client, db):
    _insert(db)
    steps = _detail(client, "preflop.limp_fold.Total")["chain"]
    assert steps[0] == {"k": "pos", "v": ["EP", "MP", "CO", "BTN", "SB", "SBHU"]}


def test_blind_cell_chain_counts_the_heads_up_blind(client, db):
    """A General SB / BB column holds the heads-up blind, so the cell's chain names it too."""
    _insert(db)
    sb = _detail(client, "preflop.open_raise.SB")
    assert sb["cases"] == 2 and sb["chain"][0] == {"k": "pos", "v": ["SB", "SBHU"]}
    bb = _detail(client, "preflop.three_bet.BB")
    assert bb["cases"] == 2 and bb["chain"][0] == {"k": "pos", "v": ["BB", "BBHU"]}
    steal = _detail(client, "steal.steal.Total")
    assert steal["chain"][0] == {"k": "pos", "v": ["BTN", "SB", "SBHU"]}


def test_param_filters_become_steps(client, db):
    _insert(db)
    d = _detail(client, "preflop.open_raise.EP", stakes="$0.50/$1", game_mode="Fast Fold",
                date_from="2026-01-01", date_to="2026-12-31")
    assert d["chain"][:3] == [
        {"k": "date", "from": "2026-01-01", "to": "2026-12-31"},
        {"k": "stakes", "v": ["$0.50/$1"]},
        {"k": "mode", "v": "fast"},
    ]
    assert params_to_steps(None, "", None, None) == [{"k": "mode", "v": "regular"}]
    # a checkpoint datetime is not a plain date: omitted
    assert params_to_steps(None, None, "2026-01-01 10:00:00", None) == []


def test_chain_param_equals_old_params(client, db):
    _insert(db)
    old = client.get("/api/general", params={"stakes": "$0.50/$1", "game_mode": "Fast Fold",
                                              "date_from": "2026-01-15"}).json()
    ch = json.dumps([{"k": "date", "from": "2026-01-15"}, {"k": "stakes", "v": ["$0.50/$1"]},
                     {"k": "mode", "v": "fast"}])
    new = client.get("/api/general", params={"chain": ch}).json()
    assert new == old and new["hands"] > 0
    reg_old = client.get("/api/general", params={"game_mode": ""}).json()
    reg_new = client.get("/api/general", params={"chain": json.dumps([{"k": "mode", "v": "regular"}])}).json()
    assert reg_new == reg_old
    assert client.get("/api/general", params={"chain": ch, "date_from": "2026-01-01"}).status_code == 422
    assert client.get("/api/general", params={"chain": ch, "game_mode": ""}).status_code == 422


READERS = ["/api/general", "/api/general/cell/preflop.open_raise.EP/detail",
           "/api/general/cell/preflop.open_raise.EP/hands",
           "/api/general/cell/preflop.open_raise.EP/next-actions",
           "/api/general/cell/preflop.open_raise.EP/action-ranges"]

# Valid steps of a kind the General filter refuses: they would select on how the hand went, or
# they have a hit point
OUTCOME_STEPS = [
    {"k": "allin", "street": "preflop"}, {"k": "noallin"}, {"k": "reached", "street": "flop"},
    {"k": "lastact", "street": "flop"}, {"k": "wonbb", "lo": 10}, {"k": "result", "v": "won_hand"},
    {"k": "hv", "street": "flop", "cats": ["three_kind"]}, {"k": "raiser", "v": ["BTN"]},
    {"k": "covering", "v": "covers"}, {"k": "pot", "v": ["limped"]}, {"k": "known"},
    {"k": "cells", "v": ["AA"]}, {"k": "row", "key": "P01"}, {"k": "line", "dsl": "pre: H:R"},
    {"k": "next", "street": "preflop", "a": "raise_vs_raise"},
    {"k": "faced", "street": "preflop", "a": "unopened"},
]
MATRIX_STEPS = [
    {"k": "pos", "v": ["BTN"]}, {"k": "pos", "v": ["SB", "SBHU"]}, {"k": "stack", "lo": 50},
    {"k": "tsize", "v": [6]}, {"k": "room", "v": [1]}, {"k": "hour", "v": [20]},
    {"k": "dow", "v": [4]}, {"k": "month", "v": [1]}, {"k": "year", "v": [2026]},
    {"k": "game", "stakes": "$0.50/$1", "mode": "regular", "tsize": 6},
    {"k": "table", "v": ["RushAndCash9"]}, {"k": "tourn", "v": ["1"]},
    {"k": "with", "player_id": 1}, {"k": "nohu"}, {"k": "bounty", "v": "no_bounty"},
    {"k": "vs", "v": "fish"}, {"k": "vs", "v": "regs"},
]


def test_matrix_kinds():
    assert DASHBOARD_KINDS == ("date", "stakes", "mode")
    assert set(MATRIX_KINDS) <= chain_mod.PLAIN_KINDS
    assert not {s["k"] for s in OUTCOME_STEPS} & set(MATRIX_KINDS)
    assert {s["k"] for s in MATRIX_STEPS} | set(DASHBOARD_KINDS) == set(MATRIX_KINDS)


def test_plain_steps_default_to_date_stakes_mode():
    assert validate_plain_steps([{"k": "mode", "v": "fast"}]) == [{"k": "mode", "v": "fast"}]
    with pytest.raises(ValueError):
        validate_plain_steps([{"k": "pos", "v": ["EP"]}])


@pytest.mark.parametrize("url", READERS)
def test_chain_param_rejects_other_steps(client, db, url):
    _insert(db)
    bad = [json.dumps([s]) for s in OUTCOME_STEPS]
    for chain in (*bad, "not json", '[{"k":"mode","v":"nope"}]', '{"k":"mode"}',
                  '[{"k":"pos","v":["UTG"]}]'):
        assert client.get(url, params={"chain": chain}).status_code == 422, chain


@pytest.mark.parametrize("step", MATRIX_STEPS, ids=lambda s: s["k"])
def test_matrix_steps_reach_every_reader(client, db, step):
    _insert(db)
    for url in READERS:
        r = client.get(url, params={"chain": json.dumps([step])})
        assert r.status_code == 200, (url, r.text)


def test_no_step_changes_nothing(client, db):
    _insert(db)
    base = client.get("/api/general").json()
    assert base["hands"] > 0
    assert client.get("/api/general", params={"chain": "[]"}).json() == base


def _filtered(client, *steps) -> dict:
    r = client.get("/api/general", params={"chain": json.dumps(list(steps))})
    assert r.status_code == 200, r.text
    return r.json()


def test_position_steps_partition_the_matrix(client, db):
    """Every cell is the same count over fewer hands: the positions add up to the whole."""
    _insert(db)
    base = client.get("/api/general").json()
    parts = [_filtered(client, {"k": "pos", "v": [p]})
             for p in ("EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU")]
    assert sum(p["hands"] for p in parts) == base["hands"]
    for cid, cell in base["cells"].items():
        if cell["kind"] == "action":
            assert sum(p["cells"][cid]["cases"] for p in parts) == cell["cases"], cid
            assert sum(p["cells"][cid]["opps"] for p in parts) == cell["opps"], cid


def test_filtered_cell_equals_its_detail(client, db):
    _insert(db)
    step = {"k": "pos", "v": ["BTN"]}
    cell = _filtered(client, step)["cells"]["preflop.three_bet.BTN"]
    d = _detail(client, "preflop.three_bet.BTN", chain=json.dumps([step]))
    assert (d["cases"], d["opps"]) == (cell["cases"], cell["opps"]) and d["cases"] == 2
    assert d["chain"][0] == step and d["chain"][1]["k"] == "pos"


def test_pos_step_keeps_its_reports_meaning(client, db):
    """`pos: SB` is the blind of hands with 3+ players on every screen, so it reads less than
    the SB column; with SBHU it is the column."""
    _insert(db)
    cell = "preflop.open_raise.SB"
    assert client.get("/api/general").json()["cells"][cell]["cases"] == 2
    three_plus = {"k": "pos", "v": ["SB"]}
    assert _filtered(client, three_plus)["cells"][cell]["cases"] == 1
    assert _filtered(client, {"k": "pos", "v": ["SB", "SBHU"]})["cells"][cell]["cases"] == 2
    r = client.post("/api/reports/preflop-range",
                    json={"workspace_id": 1, "chain": [three_plus, {"k": "row", "key": "P01"}]})
    assert r.json()["total"] == 1


def test_an_alias_with_step_is_answered_and_kept_apart_in_the_cache(client, db):
    """The step of an alias's Players row holds a list param, which a cache key must hash."""
    _insert(db)
    one = _filtered(client, {"k": "with", "player_id": 1})
    both = _filtered(client, {"k": "with", "player_id": 1, "player_ids": [1, 2]})
    assert both["hands"] >= one["hands"]
    assert _filtered(client, {"k": "with", "player_id": 1, "player_ids": [1, 2]}) == both


def test_nohu_leaves_the_heads_up_hands_out(client, db):
    _insert(db)
    base = client.get("/api/general").json()
    assert _filtered(client, {"k": "nohu"})["hands"] == base["hands"] - 2


def test_bounty_step_keeps_no_cash_hand(client, db):
    _insert(db)
    assert _filtered(client, {"k": "bounty", "v": "bounty"})["hands"] == 0
    assert _filtered(client, {"k": "bounty", "v": "no_bounty"})["hands"] == 0


def test_vs_step_follows_a_new_classification(client, db):
    """The filter SQL does not change when a player is reclassified: the cached matrix must."""
    _insert(db)
    fish = {"k": "vs", "v": "fish"}
    assert _filtered(client, fish)["hands"] == 0
    # a fish by the reg rule with enough hands for its verdict (app/player_markers.py step 3)
    db.execute("INSERT INTO player_classifications (player_id, workspace_id, is_reg, hands) "
               "SELECT id, 1, FALSE, 10000 FROM players WHERE username = 'V'")
    data_generation.bump_derived(1)
    assert _filtered(client, fish)["hands"] == 2


def test_chain_filters_detail_and_hands(client, db):
    _insert(db)
    ch = json.dumps([{"k": "stakes", "v": ["$9/$18"]}])
    assert _detail(client, "postflop.cbet.Flop", chain=ch)["opps"] == 0
    h = client.get("/api/general/cell/postflop.cbet.Flop/hands", params={"chain": "[]"})
    assert h.status_code == 200, h.text
