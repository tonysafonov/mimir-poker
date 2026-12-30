"""Mimir Open Stats against General, on fictional hands only."""
import json
from collections import Counter

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import general_popup
from app.general_cells import GENERAL_CELLS, ActionCell, ExprCell
from app.main import app
from tests.test_general_api import _general, _insert, _player_id
from tests.test_h2n_matcher import hh


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def audit(client, cid="postflop.cbet.Flop", **params):
    r = client.get(f"/api/general/cell/{cid}/audit", params=params)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def hands(db):
    # Hero on the button. The flop SRP c-bet has a bet, a check, and disjoint exclusions.
    lines = [
        "Hero R3, S F, V C | V X, Hero B3, V F",
        "Hero R3, S F, V C | V X, Hero X | V B4, Hero F",
        "Hero R3, S F, V C | V B4, Hero F",
        "Hero R3, S F, V R9, Hero C | V X, Hero B6, V F",
        "Hero R3, S F, V R9, Hero R25, V C | V X, Hero B12, V F",
        "Hero C, S F, V X | V X, Hero B1, V F",
        "Hero C, S F, V R4, Hero C | V B4, Hero F",
        "Hero F, S F",
    ]
    _insert(db, *(hh(["Hero", "S", "V"], script, hand_no=i)
                  for i, script in enumerate(lines, 1)))


def test_cbet_reasons_and_decisions(client, hands, monkeypatch):
    a = audit(client)
    assert a["hands"] == a["total"] == 8
    assert a["counts"] == dict(cases=1, opps=2, misses=1, included=2, excluded=6)
    assert a["reasons"] == dict(three_bet=1, four_bet_plus=1, limped=1, no_flop=1,
                                not_raiser=1, bet_before=1)
    assert a["inputs"] == dict(cases=1, opps=2)
    for reason in a["reasons"]:
        page = audit(client, reason=reason, group="excluded")
        assert page["total"] == 1 and page["rows"][0]["reason"] == reason
        assert page["rows"][0]["decision"] is None
        assert page["counts"] == a["counts"]
    for group, action in (("cases", "bet"), ("misses", "check")):
        page = audit(client, group=group)
        assert page["total"] == 1
        row = page["rows"][0]
        assert row["decision"] == dict(action=action, street="flop")
        assert row["streets"][1]["actions"] and row["position"] == "BTN"
        assert audit(client, hand_id=row["hand_id"])["rows"] == [row]
    assert audit(client, group="opps")["total"] == 2
    assert audit(client, offset=8)["rows"] == []
    parsed = []
    original = general_popup._parse

    def counted(raw, site):
        parsed.append(site)
        return original(raw, site)

    monkeypatch.setattr(general_popup, "_parse", counted)
    assert audit(client, offset=2, limit=2)["rows"] == a["rows"][2:4]
    assert len(parsed) == 2


def test_every_cell_reconciles(client, db, hands):
    # One hand contributes two AF actions, one AFq action and a showdown.
    _insert(db, hh(["Hero", "S", "V"], "Hero R3, S F, V C | V X, Hero B3, V R9, Hero R24, V C"
                   " | V X, Hero X | V X, Hero X", hand_no=9, shows=("Hero", "V"),
                   cards={"Hero": "AcAd", "V": "QsQh"}))
    grid = _general(client)
    assert grid["hands"] == 9
    for cid, cell in GENERAL_CELLS.items():
        a = audit(client, cid)
        assert a["cell"] == grid["cells"][cid], cid
        assert a["hands"] == a["total"] == len(a["rows"]) == grid["hands"]
        counts = a["counts"]
        assert counts["included"] + counts["excluded"] == a["hands"]
        assert sum(a["reasons"].values()) == counts["excluded"]
        assert Counter(r["reason"] for r in a["rows"] if r["reason"]) == a["reasons"]
        for k, n in a["inputs"].items():
            assert sum(r["inputs"][k] for r in a["rows"]) == pytest.approx(n), (cid, k)
        if isinstance(cell, ExprCell):
            assert a["inputs"] == a["cell"]["inputs"]
        if isinstance(cell, ActionCell):
            assert (counts["cases"], counts["opps"]) == (a["cell"]["cases"], a["cell"]["opps"])
            for r in a["rows"]:
                assert (r["decision"] is None) == (r["outcome"] == "excluded"), (cid, r)
        if counts["opps"] is not None:
            assert counts["cases"] + counts["misses"] == counts["opps"] == a["cell"]["sample"]
        else:
            assert counts["cases"] is counts["misses"] is None
    af = audit(client, "postflop.af.Flop", component="raise_hands")
    assert af["total"] == 1
    assert af["rows"][0]["inputs"] == dict(bet_hands=1, raise_hands=1, call_hands=0)
    assert af["counts"]["included"] < af["cell"]["sample"]
    assert audit(client, "preflop.four_bet_range.Total", component="four_bet_cases")["total"] == 1


def test_alias_comparison_and_scope(client, db, hands):
    from tests.test_tournaments import _hands
    _insert(db, *_hands("tournament_basic"))
    hero, villain = _player_id(db, "Hero"), _player_id(db, "V")
    db.execute("INSERT INTO player_identities (id, display_name) VALUES (7, 'Both'), (8, 'Empty')")
    db.execute("INSERT INTO player_aliases (id, identity_id, workspace_id, player_id) VALUES "
               "(1, 7, 1, ?), (2, 7, 1, ?)", [hero, villain])
    db.execute("UPDATE hand_players SET h2n_valid=FALSE WHERE hand_id='RC000000008'")
    cid = "summary.vpip.Total"
    both = audit(client, cid, alias_id=7)
    assert both["hands"] == 14
    assert both == audit(client, cid, player_ids=f"{hero},{villain}")
    assert both["cell"] == _general(client, alias_id=7)["cells"][cid]
    rows = both["rows"]
    assert len({(r["player_id"], r["hand_id"]) for r in rows}) == 14
    assert audit(client, cid, alias_id=7, offset=1, limit=2)["rows"] == rows[1:3]
    assert audit(client, cid, alias_id=7, hand_id=rows[0]["hand_id"])["total"] == 2
    assert not audit(client, cid, alias_id=8)["hands"]
    assert not audit(client, cid, player_id=hero, workspace_id=2)["hands"]
    assert not audit(client, cid, date_from="2026-02-01")["hands"]
    assert not audit(client, cid, stakes="unknown")["rows"]
    chain = json.dumps([{"k": "pos", "v": ["BB"]}])
    bb = audit(client, cid, alias_id=7, chain=chain)
    assert bb["hands"] == 7
    assert bb["cell"] == _general(client, alias_id=7, chain=chain)["cells"][cid]
    assert {r["player_id"] for r in bb["rows"]} == {villain}
    opp = audit(client, cid, player_id=villain)
    assert opp["rows"] == bb["rows"]
    tour = audit(client, "summary.bb100.Total", session_type="tournament")
    assert tour["hands"] > 0
    assert tour["cell"] == _general(client, session_type="tournament")["cells"]["summary.bb100.Total"]
    assert all(r["hand_id"].startswith("TM") for r in tour["rows"])
    assert not audit(client, cid, hand_id=tour["rows"][0]["hand_id"])["rows"]


def test_invalid_filters_and_empty_target(client):
    a = audit(client, "postflop.af.Flop")
    assert a["hands"] == a["total"] == 0 and a["rows"] == []
    assert a["inputs"] == dict(bet_hands=0, raise_hands=0, call_hands=0)
    path = "/api/general/cell/summary.vpip.Total/audit"
    for params in ({"session_type": "unknown"}, {"group": "bogus"}, {"component": "won_bb"},
                   {"limit": 101}, {"offset": -1}, {"chain": "[]", "stakes": "$0.5/$1"},
                   {"chain": '[{"k":"result"}]'}):
        assert client.get(path, params=params).status_code == 422
    for params in ({"alias_id": 7}, {"player_id": 999}):
        assert client.get(path, params=params).status_code == 404
    assert client.get("/api/general/cell/unknown/audit").status_code == 404


def test_report_rows_match_reports_with_the_same_filters(client, db, hands):
    from app.reports import chain

    _insert(db, hh(["D", "S", "V", "Hero"], "Hero R3, D C, S F, V F | Hero B3, D F", hand_no=10),
            hh(["D", "S", "Hero"], "D R3, S F, Hero R9, D C | Hero B6, D F", hand_no=11),
            hh(["D", "S", "Hero"], "D R3, S F, Hero C | Hero X, D B2, Hero R6, D C | "
               "Hero B10, D C | Hero B20, D F", hand_no=12),
            hh(["D", "S", "Hero"], "D R3, S F, Hero C | Hero X, D B2, Hero C | "
               "Hero X, D X | Hero X, D X", hand_no=13))
    ids = {"raise_first_in": "P02", "cbet_flop": "RC01", "barrel2_turn": "RC02",
           "barrel3": "RC03", "missed_cbet": "RM01", "call_cbet": "RC07", "raise_cbet": "RC08"}
    for name, key in ids.items():
        for steps in ([], [{"k": "pos", "v": ["BB"]}]):
            a = audit(client, f"reports.{name}", chain=json.dumps(steps))
            report = chain.resolve(db, 1, None, chain.CHAIN.validate_python(
                [*steps, {"k": "row", "key": key}]))
            assert a["cell"]["row"] == key
            assert a["counts"]["opps"] == len(report.hands)
            assert a["counts"]["cases"] == report.n_cases
            assert {r["hand_id"] for r in a["rows"] if r["outcome"] == "case"} == set(
                chain.case_ids(db, report))
            assert all(r["decision"] for r in a["rows"] if r["outcome"] != "excluded")
    assert audit(client, "reports.cbet_flop")["counts"]["cases"] > audit(client)["counts"]["cases"]
    assert audit(client, "reports.raise_first_in")["counts"]["opps"] > audit(
        client, "steal.steal.Total")["counts"]["opps"]


@pytest.mark.perf
def test_page_cost(client, db, hands, monkeypatch):
    """Copy eight shapes in SQL to measure page reads separately from import time."""
    from time import perf_counter

    db.execute("""
        INSERT INTO hands
        SELECT h.* REPLACE (concat(h.id, '-', i) AS id)
        FROM hands h CROSS JOIN range(1, 1250) AS n(i)
    """)
    db.execute("""
        INSERT INTO hand_players
        SELECT hp.* REPLACE (hp.id + 100 * i AS id, concat(hp.hand_id, '-', i) AS hand_id)
        FROM hand_players hp CROSS JOIN range(1, 1250) AS n(i)
        WHERE hp.player_id = ?
    """, [_player_id(db, "Hero")])
    original = general_popup._parse
    parsed = 0

    def counted(raw, site):
        nonlocal parsed
        parsed += 1
        return original(raw, site)

    monkeypatch.setattr(general_popup, "_parse", counted)
    for cid in ("postflop.cbet.Flop", "postflop.af.Flop", "summary.bb100.Total"):
        parsed = 0
        start = perf_counter()
        a = audit(client, cid)
        print(f"{cid}, first 25 of 10k, {(perf_counter() - start) * 1000:.0f} ms")
        assert a["hands"] == 10000
        assert len(a["rows"]) == parsed == 25
