"""Clickable Reports stats that become hand-result filters (side-by-side 2026-11-01).

Hand2Note 4.1.261: a Stats-tab stat is clickable when it turns into a report filter. WTSD and
Won Hand turn into a "Went to Showdown" / "Won Hand" filter, whose page is titled by that name and
holds the hands that went to showdown / were won. The page shows the stats of a page that is not
at the hand start, Average Pot Size included (seen in a side-by-side comparison of the WTSD
page); the code puts the measured action at the hand end (not checked against Hand2Note's output). The action stats
CBet Flop / 2nd Barrel Turn / 3rd Barrel are quick filters' stats, so they open a quick filter
(the Reports rows RC01-RC03 here).
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.hands import _hand_value_street
from app.h2n.rows import sql_case
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import stat_sets

WTSD = {"k": "result", "v": "postflop_showdown"}
WON = {"k": "result", "v": "won_hand"}


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("flushed_20k")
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


def _spot(client, chain: list) -> dict:
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": chain})
    assert r.status_code == 200, r.text
    return r.json()


def _stats(d: dict) -> dict[str, dict]:
    return {s["id"]: s for s in d["stats"]}


def _count(db, hero_id, where: str) -> int:
    return db.execute(
        "SELECT COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "AND h.workspace_id = hp.workspace_id "
        f"WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE) AND {where}",
        [hero_id]).fetchone()[0]


def test_wtsd_is_clickable_and_opens_went_to_showdown(client):
    page0 = _stats(_spot(client, []))
    assert page0["wtsd"]["filter"] == {**WTSD, "label": "Showdown after flop action"}
    # still not clickable: Hand2Note has no report filter for them
    for sid in ("wsd", "wwsf", "ag", "won", "bb100", "won_nsd_bb100", "dispersion"):
        assert "filter" not in page0[sid], sid
    assert page0["vpip"]["filter"]["k"] == "row"


def test_went_to_showdown_selects_the_showdown_hands(client, bench_db, hero_id):
    n = _count(bench_db, hero_id, f"COALESCE(hp.went_to_showdown, FALSE) AND {sql_case('E_FLOP_ANY')} = 1")
    assert 0 < n < _spot(client, [])["hands"]
    page = _spot(client, [WTSD])
    assert page["hands"] == n
    r = client.get("/api/hands", params={"chain": json.dumps([WTSD]), "per_page": 5})
    assert r.status_code == 200 and r.json()["total"] == n


def test_went_to_showdown_page_stats(client):
    """A-WTSD: the page's recipe is the default one plus Average Pot Size; W%SD is the same as on
    the page it was opened from (its sample is the showdown hands either way)."""
    page0 = _stats(_spot(client, []))
    d = _spot(client, [WTSD])
    assert d["kind"] == "plain" and d["hit_label"] is None
    st = _stats(d)
    assert "avg_pot" in st and st["avg_pot"]["value"] is not None
    assert "avg_pot" not in page0          # hand start: no Average Pot Size
    assert [i for i in st if i != "avg_pot"] == list(page0)
    assert st["wsd"]["value"] == pytest.approx(page0["wsd"]["value"])
    assert st["wsd"]["sample"] == page0["wsd"]["sample"] == d["hands"]
    assert st["wtsd"]["filter"] == {**WTSD, "label": "Showdown after flop action"}


def _ag_parts(db, hero_id, where: str) -> dict:
    """Both Ag. inputs of the player's hands matching `where`: the default report's whole-hand
    counts (hand_players.h2n_ag_br / h2n_ag_c: every bet / raise resp. call where a raise or bet
    was possible) and the expression's per-street hands (the stored Flop Bet or Raise ...
    River Call rows, E_<street>_BR / E_<street>_C, one case per hand and street)."""
    br = " + ".join(sql_case(f"E_{s}_BR") for s in ("FLOP", "TURN", "RIVER"))
    c = " + ".join(sql_case(f"E_{s}_C") for s in ("FLOP", "TURN", "RIVER"))
    r = db.execute(
        f"SELECT SUM(COALESCE(hp.h2n_ag_br, 0)), SUM(COALESCE(hp.h2n_ag_c, 0)), SUM({br}), "
        f"SUM({c}) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "AND h.workspace_id = hp.workspace_id "
        f"WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE) AND {where}",
        [hero_id]).fetchone()
    return {"default": r[0] / r[1] if r[1] else None, "expr": r[2] / r[3] if r[3] else None,
            "expr_br": r[2] or 0, "expr_c": r[3] or 0, "expr_sample": (r[2] or 0) + (r[3] or 0)}


def test_ag_outside_the_hand_start_report_is_the_expression(client, bench_db, hero_id):
    """Side-by-side comparison (Ag. 5 on Hero's page, 2 on Went to Showdown; the owner's hands
    give 4793 / 2100 = 2.28 whole-hand counts but 2655 / 1326 = 2.0 street hands there). Hand2Note
    shows on the hand-start default report an Aggression counted over every bet, raise and call
    of the hand; every other report shows the value of the Aggression expression:
    (flop + turn + river bet-or-raise cases) / (flop + turn + river call cases).
    Mimir Poker shows the sum of those cases as the sample (H2N-COMPATIBLE-STATS.md 10.4)."""
    sd = f"COALESCE(hp.went_to_showdown, FALSE) AND {sql_case('E_FLOP_ANY')} = 1"
    page0 = _stats(_spot(client, []))
    assert page0["ag"]["value"] == pytest.approx(_ag_parts(bench_db, hero_id, "TRUE")["default"])
    want = _ag_parts(bench_db, hero_id, sd)
    assert abs(want["expr"] - want["default"]) > 0.05     # the bench tells the two apart
    st = _stats(_spot(client, [WTSD]))
    assert st["ag"]["value"] == pytest.approx(want["expr"])
    assert st["ag"]["sample"] == want["expr_sample"]
    # the lower reports of that page too: each row is a report of the same category
    s = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [WTSD],
                                                "type": "positions"})
    assert s.status_code == 200, s.text
    rows = {r["key"]: r["values"] for r in s.json()["rows"]}
    btn = _ag_parts(bench_db, hero_id, f"{sd} AND {chain_mod.POS_SQL} = 'BTN'")
    assert rows["BTN"]["ag"] == pytest.approx(btn["expr"])
    assert rows["BTN"]["ag_opps"] == btn["expr_sample"]
    # while Hero's own lower reports keep the default report's counts
    s0 = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [],
                                                 "type": "positions"})
    rows0 = {r["key"]: r["values"] for r in s0.json()["rows"]}
    btn0 = _ag_parts(bench_db, hero_id, f"{chain_mod.POS_SQL} = 'BTN'")
    assert rows0["BTN"]["ag"] == pytest.approx(btn0["default"])


def test_session_table_and_players_pages_use_the_expression_ag(client, bench_db, hero_id):
    """Side-by-side check (a session page: Hand2Note Ag. 4.7, the hand aggression gave 6;
    its Players rows "∞" / "--" where the default report gave 1 / 0). Hand2Note shows the
    default report's value only on a hand-start page (our category kind `default`). On a
    session page, a Tables row and a session's Players row it shows the value of the
    Aggression expression; a lower report row shows the default report's value only for
    cash."""
    sessions = client.get("/api/sessions", params={"workspace_id": 1}).json()["sessions"]

    def bounds(s):
        f = s["filter"]
        return f"h.played_at BETWEEN TIMESTAMP '{f['start']}' AND TIMESTAMP '{f['end']}'"

    def apart(x) -> bool:
        a = _ag_parts(bench_db, hero_id, bounds(x))
        return a["expr"] is not None and a["default"] is not None \
            and abs(a["expr"] - a["default"]) > 0.05

    # the session with the most hands where the two Ag. values tell apart
    s = max((x for x in sessions if x["hands"] >= 100 and apart(x)), key=lambda x: x["hands"])
    step = s["filter"]
    want = _ag_parts(bench_db, hero_id, bounds(s))
    for body in ({"recipe": "session"}, {}):
        st = _stats(_spot(client, [step]) if not body else client.post(
            "/api/reports/spot", json={"workspace_id": 1, "chain": [step], **body}).json())
        assert st["ag"]["value"] == pytest.approx(want["expr"]), body
    # its Tables rows: one table's hands each, the expression too
    t = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [step],
                                                "type": "tables"}).json()
    for row in t["rows"]:
        name = row["key"].replace("'", "''")
        part = _ag_parts(bench_db, hero_id, f"{bounds(s)} AND h.table_name = '{name}'")
        ag = row["values"]["ag"]
        if part["expr_c"]:
            assert ag == pytest.approx(part["expr"]), row["key"]
        else:   # bets / 0 calls: infinity (sent as the largest double); 0 / 0: None
            assert ag == (split_wire_inf() if part["expr_br"] else None), row["key"]
    # its Players rows: each opponent's own hands of the session, the expression
    p = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [step],
                                                "type": "players"}).json()
    seen = set()
    for row in p["rows"]:
        part = _ag_parts(bench_db, row["player"]["id"], bounds(s))
        ag = row["values"]["ag"]
        if part["expr_c"]:
            assert ag == pytest.approx(part["expr"]), row["caption"]
        else:
            assert ag == (split_wire_inf() if part["expr_br"] else None), row["caption"]
        seen.add("inf" if ag == split_wire_inf() else "none" if ag is None else "num")
    assert seen == {"inf", "none", "num"}     # the bench session has every case


def split_wire_inf() -> float:
    from app.reports.split import WIRE_INF
    return WIRE_INF


def test_won_hand_is_clickable_on_action_pages(client, bench_db, hero_id):
    d = _spot(client, [{"k": "row", "key": "P01"}])
    st = _stats(d)
    assert st["won_hand"]["filter"] == {**WON, "label": "Won Hand"}
    n = _count(bench_db, hero_id, "COALESCE(hp.is_winner, FALSE)")
    assert _spot(client, [WON])["hands"] == n
    # the open raises the player won: Won Hand x hands of the page
    both = _spot(client, [{"k": "row", "key": "P01"}, WON])
    assert both["hands"] == round(st["won_hand"]["value"] * d["hands"] / 100)
    assert both["kind"] == "plain" and "avg_pot" in _stats(both)


def test_cbet_and_barrels_open_their_quick_filters(client):
    st = _stats(_spot(client, [{"k": "row", "key": "P01"}]))
    # the Reports rows of Hand2Note's report stats (side-by-side 2026-11-02), not General's
    # C01-C03
    for sid, key in (("cbet_flop", "RC01"), ("barrel2_turn", "RC02"), ("barrel3", "RC03")):
        f = st[sid]["filter"]
        assert f["k"] == "row" and f["key"] == key, sid
        page = _spot(client, [{"k": "row", "key": "P01"}, {"k": "row", "key": key}])
        # the page's hands are the stat's cases
        assert page["hands"] == round(st[sid]["value"] * st[sid]["sample"] / 100), sid


def test_result_category_is_the_hand_end():
    def cat(chain):
        return stat_sets.category(chain_mod.CHAIN.validate_python(chain), chain_mod.chain_ctx)
    for chain in ([WTSD], [{"k": "row", "key": "P01"}, WTSD], [WTSD, {"k": "row", "key": "C01"}],
                  [{"k": "hv", "street": "flop", "cats": ["three_kind"]}, WON],
                  [{"k": "pos", "v": ["BTN"]}, WTSD]):
        c = cat(chain)
        assert stat_sets.spot_kind(c) == "plain" and not c.at_start, chain
        assert ("avg_pot", "grid") in stat_sets.recipe(c)
    # the hands list's Hand Value column and the Hand Strength tab use the river
    assert _hand_value_street(chain_mod.CHAIN.validate_python([WTSD])) == "river"


def test_hand_strength_opens_on_the_river(client):
    r = client.post("/api/reports/hand-strength", json={"workspace_id": 1, "chain": [WTSD]})
    assert r.status_code == 200 and r.json()["street"] == "river"


def test_bad_result_steps_are_422(client):
    for bad in ({"k": "result"}, {"k": "result", "v": "lost"}, {"k": "result", "v": True}):
        r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [bad]})
        assert r.status_code == 422, bad
