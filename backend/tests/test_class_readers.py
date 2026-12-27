"""The Reports readers of a player's class follow the Field's class (app/player_markers.py): the
`vs` filter step, the spot tree's regulars and `vs` dim, and the Players split rows. A class set
by hand (players.color_tag, no data generation bump) shows at once through the caches.

Small hands from `tests.test_h2n_matcher.hh` (blinds $0.5/$1, button first)."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import player_markers as pm
from app.api.import_hands import insert_parsed_hand
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain as chain_mod
from app.reports import responses
from app.reports import spot_tree as st
from tests.test_h2n_matcher import hh

# Hero plays three hands with A and B, two with C (C sits out the last one)
WITH_C = ["A", "B", "Hero", "C"]
WITHOUT_C = ["A", "B", "Hero"]


def _clear():
    chain_mod.clear_cache()
    responses.clear_cache()
    invalidate_hero_cache()


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    _clear()
    pm.ensure_schema(db)
    texts = [hh(WITH_C, "Hero R2.5, C F, A F, B F", hand_no=301, cards={"Hero": "AhKd"}),
             hh(WITH_C, "Hero F, C F, A F, B C", hand_no=302, cards={"Hero": "7h2d"}),
             hh(WITHOUT_C, "Hero R2.5, A F, B F", hand_no=303, cards={"Hero": "QsQd"})]
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))
    # Every opponent a reg by the reg rule, with plenty of hands for its verdict
    db.execute("DELETE FROM player_classifications")
    db.execute("INSERT INTO player_classifications (player_id, workspace_id, is_reg, hands) "
               "SELECT id, 1, TRUE, 10000 FROM players WHERE username IN ('A', 'B', 'C')")
    yield TestClient(app)
    _clear()


def _pid(db, name) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _mark(client, db, name, tag):
    r = client.patch(f"/api/players/{_pid(db, name)}/notes", json={"color_tag": tag})
    assert r.status_code == 200, r.text


def _split(client, db, chain, kind="players") -> dict:
    r = client.post("/api/reports/split", json={
        "workspace_id": 1, "player_id": _pid(db, "Hero"), "type": kind, "chain": chain})
    assert r.status_code == 200, r.text
    return r.json()


def _hands(client, db, chain) -> int:
    rows = _split(client, db, chain, "players")["rows"]
    # each hand of the target has these opponents: the most hands of any row = the hands
    return max((r["values"]["hands"] or 0 for r in rows), default=0)


FISH = [{"k": "vs", "v": "fish"}]
REGS = [{"k": "vs", "v": "regs"}]


def test_a_hand_marked_fish_counts_as_a_fish_in_the_vs_filter(client, db):
    assert _hands(client, db, FISH) == 0
    assert _hands(client, db, REGS) == 3
    _mark(client, db, "C", "1")            # a reg by the rule, Fish by hand: the hand wins
    assert _hands(client, db, FISH) == 2   # the two hands C was dealt in
    assert _hands(client, db, REGS) == 1
    _mark(client, db, "C", "")
    assert _hands(client, db, FISH) == 0


def test_a_hand_marked_reg_without_a_classification_row_is_a_reg(client, db):
    db.execute("DELETE FROM player_classifications WHERE player_id = ?", [_pid(db, "C")])
    _clear()
    assert _hands(client, db, REGS) == 1   # C is No type: only the hand without him
    _mark(client, db, "C", "2")
    assert _hands(client, db, REGS) == 3


def test_a_class_rule_edit_moves_the_vs_filter(client, db):
    """A Fish rule matching every name with hands: they are Fish by the rule (Reg rule absent)."""
    rule = {"fish": {"min_hands": 1, "vpip": [0, 100]}, "reg": None}
    db.execute("UPDATE player_classifications SET vpip_hits = 1, vpip_opps = 2")
    assert _hands(client, db, FISH) == 0
    r = client.put("/api/config/player_class_rules", json=rule)
    assert r.status_code == 200, r.text
    assert _hands(client, db, FISH) == 3


def test_the_players_split_reads_a_hand_marked_fish(client, db):
    def row(name):
        rows = _split(client, db, [])["rows"]
        return next(r["player"] for r in rows if r["player"]["username"] == name)
    assert (row("C")["reg"], row("C")["cohort"]) == (True, "reg")
    _mark(client, db, "C", "1")
    c = row("C")
    assert (c["reg"], c["cohort"], c["marker_source"]) == (False, "fish", "manual")
    assert c["marker"]["id"] == pm.FISH_ID


def test_a_hand_marked_fish_is_not_a_regular_of_the_baseline(client, db):
    hero = _pid(db, "Hero")
    res = chain_mod.resolve(db, 1, hero, [])
    others = st.Others("hp.workspace_id = ? AND hp.player_id <> ?", [1, hero], "TRUE", [], [], [])

    def regs():
        return {r[0] for r in st.eligible_regs(db, res, others, ("h.site_id",), 1)}
    assert regs() == {_pid(db, n) for n in ("A", "B", "C")}
    _mark(client, db, "C", "1")
    assert regs() == {_pid(db, n) for n in ("A", "B")}


def test_the_spot_tree_vs_dim_follows_a_hand_mark_through_its_cache(client, db):
    def fish_hands():
        r = client.post("/api/reports/spot-tree", json={
            "workspace_id": 1, "player_id": _pid(db, "Hero"), "dims": ["vs"], "field": False})
        assert r.status_code == 200, r.text
        return sum(n["hands"] for n in r.json()["nodes"] if n["keys"].get("vs") == "fish")
    assert fish_hands() == 0
    _mark(client, db, "C", "1")
    assert fish_hands() == 2


def test_classes_key_moves_with_a_mark_and_a_rule(db):
    a = chain_mod.classes_key(db)
    pm.bump_marker_counter()
    b = chain_mod.classes_key(db)
    assert a != b
    assert chain_mod.chain_classes_key(db, []) == ()
    assert chain_mod.chain_classes_key(db, chain_mod.CHAIN.validate_python(FISH)) == b
    assert json.dumps(b)   # plain values only


def _general_hands(client, db, chain) -> int:
    r = client.get("/api/general", params={
        "workspace_id": 1, "player_id": _pid(db, "Hero"), "chain": json.dumps(chain)})
    assert r.status_code == 200, r.text
    return r.json()["cells"]["summary.hands.Total"]["value"]


def test_the_general_grid_follows_a_hand_mark_through_its_cache(client, db):
    """General's response cache is keyed by the filter SQL: a hand-set mark changes neither the
    SQL nor the data generation, so the mark counter keys a `vs` chain's entry."""
    from app.api.general import clear_general_cache
    clear_general_cache()
    assert _general_hands(client, db, FISH) == 0
    _mark(client, db, "C", "1")
    assert _general_hands(client, db, FISH) == 2
    assert _general_hands(client, db, REGS) == 1


def test_sql_marks_key_only_for_sql_reading_classes(db):
    plain, _ = chain_mod.plain_sql(chain_mod.CHAIN.validate_python([{"k": "nohu"}]))
    vs, _ = chain_mod.plain_sql(chain_mod.CHAIN.validate_python(FISH))
    assert chain_mod.sql_marks_key(plain) == ()
    a = chain_mod.sql_marks_key(vs)
    pm.bump_marker_counter()
    assert chain_mod.sql_marks_key(vs) != a
