"""GET /api/opponents/field v2 (app/opponents_field.py; docs/specs/FIELD.md §4, §19) and the
Players split's `player.reg`.

The field has no Hand2Note number to match (Hand2Note shows none), so the tests pin what the
module promises: its rows are the field seats (§1.1) of exactly the hands General counts for the
target, each cell is the General screen's count over those rows (the same as adding up each
opponent's own General cell in those hands), the groups are all / reg / fish / untyped, the
cohorts add up to the field and are the players' classes (app/player_markers.py: by hand, the
user's Fish / Reg rules, the reg rule's verdict with its min_hands), the against-me counts are General's stored vs-user counts over the same seats,
and each session type reads its own hands.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import config_sections as cs
from app import data_generation
from app import player_markers as pm
from app.api import general as general_api
from app.api import opponents as api
from app.api import reports_lite
from app.api.general import compute_general
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.general_cells import GENERAL_CELLS, ActionCell, Counts
from app.heroes import hero_account_ids, invalidate_hero_cache
from app.opponents_field import FIELD_ACTION_CELLS, FIELD_CELLS, clear_cache
from app.reports import chain as chain_mod
from app.reports import responses
from app.targets import Target
from tests.test_field_cohorts import classify, pid, ready, three_hands

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")
ACTION_CELLS = [c for c in FIELD_CELLS if isinstance(GENERAL_CELLS[c], ActionCell)]
TYPE_KEYS = ("reg", "fish", "untyped")


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    app.include_router(reports_lite.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    clear_cache()
    chain_mod.clear_cache()
    responses.clear_cache()


def _field(client, **params) -> dict:
    if "chain" in params:
        params["chain"] = json.dumps(params["chain"])
    r = client.get("/api/opponents/field", params={"workspace_id": 1, **params})
    assert r.status_code == 200, r.text
    return r.json()


def _group(out: dict, key: str) -> dict:
    return next(g for g in out["groups"] if g["key"] == key)


def _hero(db) -> int:
    return db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


def _hands_of(player: int, session: str = "cash") -> str:
    tour = "IS TRUE" if session == "tournament" else "IS NOT TRUE"
    return (f"SELECT hand_id FROM hand_players WHERE workspace_id = 1 AND player_id = {player} "
            f"AND is_tournament {tour} AND COALESCE(h2n_valid, TRUE)")


def _opponents(db, player: int, left_out=None) -> list[int]:
    out = set(left_out or [player])
    return [r[0] for r in db.execute(
        f"SELECT DISTINCT player_id FROM hand_players WHERE workspace_id = 1 "
        f"AND hand_id IN ({_hands_of(player)}) AND COALESCE(h2n_valid, TRUE) ORDER BY 1"
    ).fetchall() if r[0] not in out]


def _vs_sum(vs: dict, cid: str) -> tuple[int, int]:
    ref = GENERAL_CELLS[cid].ref
    total = Counts()
    for (row, pos), c in vs.items():
        if row == ref.row and ref.includes(pos):
            total.add(c)
    return total.cases, total.opps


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


def test_the_field_is_general_over_every_field_seat_of_the_heros_hands(client, bench_db):
    hero = _hero(bench_db)
    heroes = hero_account_ids(bench_db, 1)
    out = _field(client)
    opponents = Target(tuple(_opponents(bench_db, hero, heroes)), multi=True)
    want = compute_general(bench_db, opponents, 1,
                           filter_sql=(f" AND hp.hand_id IN ({_hands_of(hero)})", []))
    every = _group(out, "all")
    assert every["seats"] == want.hands > 0
    assert every["players"] == len(opponents.ids)
    for cid in FIELD_CELLS:
        got, exp = every["cells"][cid], want.cells[cid].model_dump()
        assert (got["value"], got.get("cases"), got.get("opps"), got["sample"]) == \
            (exp["value"], exp.get("cases"), exp.get("opps"), exp["sample"]), cid


def test_hands_are_the_heros_general_hands(client, bench_db):
    hero = _hero(bench_db)
    for chain in ([], [{"k": "pos", "v": ["BTN"]}], [{"k": "nohu"}]):
        out = _field(client, chain=chain)
        steps = chain_mod.CHAIN.validate_python(chain)
        sql, params = chain_mod.plain_sql(steps)
        general = compute_general(bench_db, hero, 1, filter_sql=(sql, params))
        assert out["hands"] == general.hands > 0, chain
        assert _group(out, "all")["hands"] <= out["hands"]


def test_a_narrower_filter_has_fewer_seats(client):
    wide = _group(_field(client), "all")["seats"]
    narrow = _group(_field(client, chain=[{"k": "pos", "v": ["BTN"]}]), "all")["seats"]
    assert 0 < narrow < wide


def test_groups_and_their_order(client, bench_db):
    out = _field(client)
    assert [g["key"] for g in out["groups"]] == ["all", *TYPE_KEYS]
    assert all("marker" not in g for g in out["groups"])
    assert out["type_rule"] == {"min_hands": cs.get_reg_rule(bench_db).min_hands}


def test_the_types_add_up_to_the_field(client):
    out = _field(client)
    parts = [_group(out, g) for g in TYPE_KEYS]
    every = _group(out, "all")
    assert sum(p["seats"] for p in parts) == every["seats"]
    # a player has one type, so the distinct counts add up too
    assert sum(p["players"] for p in parts) == every["players"]
    for cid in ACTION_CELLS:
        assert sum(p["cells"][cid]["cases"] for p in parts) == every["cells"][cid]["cases"], cid
        assert sum(p["cells"][cid]["opps"] for p in parts) == every["cells"][cid]["opps"], cid
        for side in ("cases", "opps"):
            assert sum(p["vs_me"][cid][side] for p in parts) == every["vs_me"][cid][side], cid
    # hands overlap: a hand has many seats
    assert max(p["hands"] for p in parts) <= every["hands"] <= sum(p["hands"] for p in parts)


def test_the_types_are_the_classification_with_min_hands(client, bench_db):
    """No class set by hand and no rule of the user's in the fixture: the cohorts are the reg
    rule's verdict for names with at least its min_hands hands, No type for the rest."""
    hero = _hero(bench_db)
    heroes = ",".join(str(i) for i in hero_account_ids(bench_db, 1))
    n = cs.get_reg_rule(bench_db).min_hands
    assert pm.get_rules(bench_db) == pm.ClassRules(min_hands=n)
    assert bench_db.execute("SELECT COUNT(*) FROM players WHERE TRIM(color_tag) IN ('1', '2')"
                            ).fetchone()[0] == 0
    out = _field(client)
    for name, pred in (("reg", f"pc.is_reg AND pc.hands >= {n}"),
                       ("fish", f"pc.is_reg = FALSE AND pc.hands >= {n}"),
                       ("untyped", f"NOT COALESCE(pc.is_reg IS NOT NULL AND pc.hands >= {n}, FALSE)")):
        seats = bench_db.execute(
            f"SELECT COUNT(*) FROM hand_players hp LEFT JOIN player_classifications pc "
            f"ON pc.player_id = hp.player_id AND pc.workspace_id = hp.workspace_id "
            f"WHERE hp.workspace_id = 1 AND hp.player_id NOT IN ({heroes}) "
            f"AND COALESCE(hp.h2n_valid, TRUE) AND hp.is_tournament IS NOT TRUE "
            f"AND hp.hand_id IN ({_hands_of(hero)}) AND {pred}").fetchone()[0]
        assert _group(out, name)["seats"] == seats, name
    assert _group(out, "reg")["seats"] > 0


def test_vs_me_is_generals_stored_vs_user_of_the_same_seats(client, bench_db):
    hero = _hero(bench_db)
    heroes = hero_account_ids(bench_db, 1)
    out = _field(client)
    assert out["vs_me"] == "ok"
    opponents = Target(tuple(_opponents(bench_db, hero, heroes)), multi=True)
    where = (f"{opponents.pred('hp.player_id')} AND hp.workspace_id = ? "
             f"AND {opponents.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE) "
             f"AND hp.hand_id IN ({_hands_of(hero)})")
    stored, unstored = general_api._stored_vs_user(
        bench_db, where, [opponents.param, 1], opponents, hero, hands_join=False)
    every = _group(out, "all")
    assert set(every["vs_me"]) == set(FIELD_ACTION_CELLS)
    for cid in FIELD_ACTION_CELLS:
        assert (every["vs_me"][cid]["cases"], every["vs_me"][cid]["opps"]) == \
            _vs_sum(stored, cid), cid
    assert out["vs_me_unstored"] == unstored
    assert sum(c["opps"] for c in every["vs_me"].values()) > 0


def test_top5_share(client, bench_db):
    hero = _hero(bench_db)
    heroes = ",".join(str(i) for i in hero_account_ids(bench_db, 1))
    out = _field(client)
    seats = [r[0] for r in bench_db.execute(
        f"SELECT COUNT(*) AS n FROM hand_players WHERE workspace_id = 1 "
        f"AND player_id NOT IN ({heroes}) AND COALESCE(h2n_valid, TRUE) "
        f"AND is_tournament IS NOT TRUE AND hand_id IN ({_hands_of(hero)}) "
        f"GROUP BY player_id ORDER BY n DESC LIMIT 5").fetchall()]
    every = _group(out, "all")
    assert every["top5_share"] == pytest.approx(sum(seats) / every["seats"])
    for g in out["groups"]:
        assert 0.0 <= g["top5_share"] <= 1.0
        if g["seats"] == 0:
            assert g["top5_share"] == 0.0


def test_scope_lists(client, bench_db):
    hero = _hero(bench_db)
    out = _field(client)
    scope = out["scope"]
    stakes = [r[0] for r in bench_db.execute(
        f"SELECT stakes FROM hands WHERE workspace_id = 1 AND id IN ({_hands_of(hero)}) "
        f"GROUP BY stakes ORDER BY COUNT(*) DESC, stakes").fetchall()]
    assert scope["stakes"] == stakes == scope["all_stakes"]
    assert scope["rooms"] and scope["rooms"][0]["name"]
    narrow = _field(client, chain=[{"k": "stakes", "v": [stakes[-1]]}])["scope"]
    assert narrow["stakes"] == [stakes[-1]]
    assert narrow["all_stakes"] == stakes


def test_reporting_on_an_opponent_puts_the_hero_in_his_field(client, bench_db):
    hero = _hero(bench_db)
    villain = bench_db.execute(
        f"SELECT player_id FROM hand_players WHERE workspace_id = 1 AND player_id <> ? "
        f"AND hand_id IN ({_hands_of(hero)}) GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1",
        [hero]).fetchone()[0]
    out = _field(client, player_id=villain)
    shared = bench_db.execute(
        f"SELECT COUNT(*) FROM hand_players WHERE player_id = ? "
        f"AND hand_id IN ({_hands_of(villain)})", [hero]).fetchone()[0]
    assert out["hands"] > 0 and shared > 0
    assert _group(out, "all")["players"] == len(_opponents(bench_db, villain))
    assert out["vs_me"] == "not_hero"
    assert all(g["vs_me"] is None for g in out["groups"])
    assert out["vs_me_unstored"] == 0


def test_errors_are_the_general_endpoints(client):
    assert client.get("/api/opponents/field", params={"player_id": 99_999_999}).status_code == 404
    bad = client.get("/api/opponents/field", params={"chain": json.dumps([{"k": "row", "key": "V01"}])})
    assert bad.status_code == 422
    assert client.get("/api/opponents/field", params={"session_type": "spin"}).status_code == 422


def test_players_split_rows_carry_the_classification(client, bench_db):
    # The busiest day: names with enough hands for the reg rule's verdict sit there
    day = bench_db.execute("SELECT CAST(played_at AS DATE) d FROM hands GROUP BY d "
                           "ORDER BY COUNT(*) DESC, d LIMIT 1").fetchone()[0]
    r = client.post("/api/reports/split", json={
        "workspace_id": 1, "type": "players",
        "chain": [{"k": "date", "from": str(day), "to": str(day)}]})
    assert r.status_code == 200, r.text
    rows = r.json()["rows"]
    assert rows
    # `reg` is the class as a flag (Reg True, Fish False, No type None), the class the `vs`
    # step reads (app/player_markers.py)
    from app import player_markers as pm
    rules = pm.get_rules(bench_db)
    known = {int(pid): c for pid, c in bench_db.execute(
        f"SELECT p.id, {pm.class_sql(rules)} FROM players p LEFT JOIN player_classifications pc "
        "ON pc.player_id = p.id AND pc.workspace_id = 1").fetchall()}
    flag = {"reg": True, "fish": False, "untyped": None}
    for row in rows:
        assert row["player"]["cohort"] == known[row["player"]["id"]], row["player"]
        assert row["player"]["reg"] == flag[row["player"]["cohort"]], row["player"]
    assert any(row["player"]["reg"] is not None for row in rows)


# ── small hands (tests/test_field_cohorts.py `three_hands`) ──────────────


@pytest.fixture
def small(db, monkeypatch):
    """Three hands of Hero (and his second account Hero2 in hand 1), field types per
    test_field_cohorts.TYPES."""
    monkeypatch.setattr(app_db, "_conn", db)
    three_hands(db)
    _clear()
    yield _app()
    _clear()
    invalidate_hero_cache()


def test_every_hero_account_is_left_out_of_a_hero_targets_field(small, db):
    out = _field(small)
    every = _group(out, "all")
    assert out["hands"] == 3
    # hand 1: A B C D; hand 2: A B C D E; hand 3: F1-F5 (Hero2 left out of hand 1)
    assert (every["seats"], every["players"], every["hands"]) == (14, 10, 3)
    # Hero2's own field: hand 1 only, Hero left out as a hero account
    out2 = _field(small, player_id=pid(db, "Hero2"))
    assert out2["hands"] == 1
    assert (_group(out2, "all")["seats"], _group(out2, "all")["players"]) == (4, 4)
    assert out2["vs_me"] == "ok"


def test_the_hero_is_in_an_opponents_field(small, db):
    out = _field(small, player_id=pid(db, "A"))
    every = _group(out, "all")
    # hand 1: Hero Hero2 B C D; hand 2: Hero B C D E
    assert out["hands"] == 2
    assert (every["seats"], every["players"], every["hands"]) == (10, 6, 2)
    assert _group(out, "reg")["seats"] == 2          # Hero, a reg (TYPES)
    assert out["vs_me"] == "not_hero"
    assert all(g["vs_me"] is None for g in out["groups"])


def test_fish_needs_min_hands_and_the_rest_is_untyped(small, db):
    out = _field(small)
    reg, fish, untyped = (_group(out, k) for k in TYPE_KEYS)
    assert (reg["seats"], reg["players"], reg["hands"]) == (2, 1, 2)           # A
    assert (fish["seats"], fish["players"], fish["hands"]) == (2, 1, 2)        # B
    # C (fish under min_hands), D (no row), E (counts not filled), F1-F5 (no row)
    assert (untyped["seats"], untyped["players"], untyped["hands"]) == (10, 8, 3)
    # a lower min_hands moves C to fish
    cs.put_value(db, "game_types", dict(cs.get_value(db, "game_types"),
                                        reg_rule=dict(cs.get_value(db, "game_types")["reg_rule"],
                                                      min_hands=3)))
    out = _field(small)
    assert out["type_rule"] == {"min_hands": 3}
    assert (_group(out, "fish")["seats"], _group(out, "fish")["players"]) == (4, 2)
    assert _group(out, "untyped")["seats"] == 8


def test_top5_share_and_hands_per_group(small):
    out = _field(small)
    # seats per player: A 2, B 2, C 2, D 2, E 1, F1-F5 1: the top five hold 9 of 14
    assert _group(out, "all")["top5_share"] == pytest.approx(9 / 14)
    # untyped: C 2, D 2, E 1, F1-F5 1: the top five hold 2 + 2 + 1 + 1 + 1 of 10
    assert _group(out, "untyped")["top5_share"] == pytest.approx(7 / 10)
    assert _group(out, "reg")["top5_share"] == 1.0
    empty = [g for g in out["groups"] if g["seats"] == 0]
    assert all(g["top5_share"] == 0.0 and g["hands"] == 0 and g["players"] == 0 for g in empty)


def test_a_rule_of_the_users_types_short_names(small, db):
    """C has 3 hands (a fish under the reg rule's 10): a Fish rule from 3 hands types him; a Reg
    rule both match wins (FIELD.md §14.5)."""
    db.execute("UPDATE player_classifications SET vpip_hits = 2, vpip_opps = 3 "
               "WHERE player_id = ?", [pid(db, "C")])
    loose = {"min_hands": 3, "vpip": [50, 100]}
    cs.put_value(db, "player_class_rules", {"fish": loose, "reg": None})
    out = _field(small)
    assert (_group(out, "fish")["seats"], _group(out, "fish")["players"]) == (4, 2)   # B C
    assert _group(out, "untyped")["seats"] == 8
    cs.put_value(db, "player_class_rules", {"fish": loose, "reg": loose})
    out = _field(small)
    assert (_group(out, "reg")["seats"], _group(out, "reg")["players"]) == (4, 2)     # A C
    assert sum(_group(out, k)["seats"] for k in TYPE_KEYS) == _group(out, "all")["seats"]


def test_a_class_set_by_hand_is_seen_at_once(small, db):
    before = _group(_field(small), "reg")
    db.execute("UPDATE players SET color_tag = '2' WHERE username = 'F1'")
    pm.bump_marker_counter()      # what every color_tag write does; no data generation bump
    after = _field(small)
    assert _group(after, "reg")["seats"] == before["seats"] + 1
    assert _group(after, "reg")["players"] == 2
    assert _group(after, "untyped")["seats"] == _group(_field(small), "untyped")["seats"]


def test_vs_me_counts_against_the_targets_seat(small, db):
    out = _field(small)
    assert out["vs_me"] == "ok" and out["vs_me_unstored"] == 0
    every, reg = _group(out, "all"), _group(out, "reg")
    # A (a reg) called Hero's open in hand 1, then folded to his c-bet
    fold = every["vs_me"]["postflop.fold_to_cbet.Flop"]
    assert (fold["cases"], fold["opps"], fold["value"]) == (1, 1, 100.0)
    assert reg["vs_me"]["postflop.fold_to_cbet.Flop"]["opps"] == 1
    assert _group(out, "fish")["vs_me"]["postflop.fold_to_cbet.Flop"]["opps"] == 0
    assert _group(out, "fish")["vs_me"]["postflop.fold_to_cbet.Flop"]["value"] is None
    # the same as General's stored vs-user counts over the same seats
    hero = pid(db, "Hero")
    opponents = Target(tuple(_opponents(db, hero, hero_account_ids(db, 1))), multi=True)
    where = (f"{opponents.pred('hp.player_id')} AND hp.workspace_id = ? "
             f"AND {opponents.hp_scope('hp')} AND COALESCE(hp.h2n_valid, TRUE) "
             f"AND hp.hand_id IN ({_hands_of(hero)})")
    stored, _ = general_api._stored_vs_user(db, where, [opponents.param, 1], opponents, hero,
                                            hands_join=False)
    for cid in FIELD_ACTION_CELLS:
        got = every["vs_me"][cid]
        assert (got["cases"], got["opps"]) == _vs_sum(stored, cid), cid


def test_two_hero_accounts_in_one_hand_never_double_a_row(small, db):
    hero, hero2 = pid(db, "Hero"), pid(db, "Hero2")
    one = _field(small)
    both = _field(small, player_ids=f"{hero},{hero2}")
    assert both["vs_me"] == "ok"
    # the same field seats, each against-me row once
    assert _group(both, "all")["seats"] == _group(one, "all")["seats"]
    for key in ("all", *TYPE_KEYS):
        assert _group(both, key)["vs_me"] == _group(one, key)["vs_me"], key


def test_scope_of_the_filter_and_of_every_hand(small):
    out = _field(small)
    assert out["scope"]["table_sizes"] == [6, 9]          # 2 hands at 6-max, 1 at 9-max
    assert out["scope"]["all_table_sizes"] == [6, 9]
    assert [r["name"] for r in out["scope"]["rooms"]] == ["GG Network"]
    assert len(out["scope"]["stakes"]) == 1
    nine = _field(small, chain=[{"k": "tsize", "v": [9]}])
    assert nine["hands"] == 1
    assert nine["scope"]["table_sizes"] == [9]
    assert nine["scope"]["all_table_sizes"] == [6, 9]
    assert nine["scope"]["all_rooms"] == out["scope"]["rooms"]


def test_two_hands_five_opponents_one_call(small, db):
    out = _field(small, chain=[{"k": "tsize", "v": [6]}])
    every = _group(out, "all")
    assert out["hands"] == 2
    assert (every["seats"], every["players"]) == (9, 5)
    # one voluntary call in the field: A's in hand 1; nobody raised
    assert every["cells"]["summary.vpip.Total"]["cases"] == 1
    assert every["cells"]["summary.pfr.Total"]["cases"] == 0
    # and the opportunities are the opponents' own General opportunities added up
    hero = pid(db, "Hero")
    six = " AND h.table_size = 6"
    per = [compute_general(db, p, 1, filter_sql=(f" AND hp.hand_id IN ({_hands_of(hero)}){six}", []))
           for p in _opponents(db, hero, hero_account_ids(db, 1))]
    assert every["cells"]["summary.vpip.Total"]["opps"] == sum(
        g.cells["summary.vpip.Total"].opps for g in per)
    fold = every["cells"]["postflop.fold_to_cbet.Flop"]
    assert (fold["cases"], fold["opps"]) == (1, 1)


def test_no_hero_is_an_empty_field(db, monkeypatch):
    ready(db)
    db.execute("DELETE FROM hero_accounts")
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    _clear()
    out = _field(_app())
    assert out["hands"] == 0
    assert [g["key"] for g in out["groups"]] == ["all", *TYPE_KEYS]
    assert all(g["seats"] == 0 and g["hands"] == 0 and g["top5_share"] == 0 and g["vs_me"] is None
               for g in out["groups"])
    assert out["vs_me"] == "not_hero" and out["vs_me_unstored"] == 0
    assert out["scope"] == {"rooms": [], "stakes": [], "table_sizes": [], "all_rooms": [],
                            "all_stakes": [], "all_table_sizes": []}
    assert out["type_rule"] == {"min_hands": cs.get_reg_rule(db).min_hands}
    invalidate_hero_cache()


def test_a_filter_without_hands(small):
    out = _field(small, chain=[{"k": "tsize", "v": [2]}])
    assert out["hands"] == 0
    assert all(g["seats"] == 0 for g in out["groups"])
    assert out["scope"]["table_sizes"] == [] and out["scope"]["all_table_sizes"] == [6, 9]


@pytest.fixture(scope="module")
def mixed_db():
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    ready(conn)
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")
    texts = [(GG / f"{n}.txt").read_text(encoding="utf-8") for n in ("sample", *TOURNAMENT_FILES)]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    yield conn
    conn.close()
    invalidate_hero_cache()


def test_each_session_type_reads_its_own_seats(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    invalidate_hero_cache()
    _clear()
    client = _app()
    hero = _hero(mixed_db)
    for session in ("cash", "tournament"):
        tour = "IS TRUE" if session == "tournament" else "IS NOT TRUE"
        seats = mixed_db.execute(
            f"SELECT COUNT(*) FROM hand_players WHERE workspace_id = 1 AND player_id <> ? "
            f"AND is_tournament {tour} AND COALESCE(h2n_valid, TRUE) "
            f"AND hand_id IN ({_hands_of(hero, session)})", [hero]).fetchone()[0]
        out = _field(client, **({"session_type": session} if session == "tournament" else {}))
        assert out["session_type"] == session
        assert _group(out, "all")["seats"] == seats > 0, session
        parts = sum(_group(out, k)["seats"] for k in TYPE_KEYS)
        assert parts == seats, session
    _clear()


def test_the_class_rules_move_the_cache_key(small, db):
    first = _field(small)
    assert _group(first, "fish")["seats"] == 2
    db.execute("UPDATE player_classifications SET vpip_hits = 2, vpip_opps = 3 "
               "WHERE player_id = ?", [pid(db, "C")])
    cs.put_value(db, "player_class_rules", {"fish": {"min_hands": 3, "vpip": [50, 100]},
                                            "reg": None})
    # no data generation bump: the rules hash in the key answers it
    second = _field(small)
    assert _group(second, "fish")["seats"] == 4
    classify(db, {"A": (False, 50)})        # bumps: the cache is cleared
    third = _field(small)
    assert _group(third, "reg")["seats"] == 0
    assert _group(third, "fish")["seats"] == 6      # A B C
