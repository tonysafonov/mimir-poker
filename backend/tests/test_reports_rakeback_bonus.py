"""Rakeback and Bonus stats, and the unnamed multi-select target (Multiple Players).

Behaviour from Hand2Note (observations named at each test), written from what it shows:
- Configuration > Rakeback stores a percent per account ;
  the reports read percent / 100 and Rakeback adds, per hand,
  rake paid x the rate of the report row's player. An account without a percent has rate 0;
- Configuration > Bonuses stores dated amounts per account (amount, player,
  received date, currency); the Bonus stat adds the bonuses of the report player's accounts.
  Hand2Note counts them whatever their date
  (the range is unbounded and the hands never narrow it). Ours on purpose (reports/views.py docstring): only the bonuses dated from the first to the
  last case hand's day, both included, so these tests pin our day filter, not Hand2Note's.
  A bonus is saved only when it is valid;
- the default recipe lists Rakeback, then Bonus only for the Stats tab; the Stats tab hides Rakeback while no
  account has a percent and Bonus while no bonus exists;
- a selection of several players keeps the overview headlines and omits hourly rates.
"""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api.import_hands import _process_hands, reset_import_cache
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import responses
from app.targets import Target, parse_player_ids

GG = Path(__file__).parent / "fixtures" / "ggpoker"
CASH_FILES = ("sample", "h2n_parity_r1", "ante_table", "split_pot")


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    responses.clear_cache()
    _process_hands(db, [(GG / f"{n}.txt").read_text() for n in CASH_FILES], 1)
    chain_mod.clear_cache()
    yield TestClient(app)
    chain_mod.clear_cache()
    responses.clear_cache()
    invalidate_hero_cache()
    reset_import_cache()


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ? AND site_id = 1",
                      [name]).fetchone()[0]


def _days(db, pid: int) -> tuple[dt.date, dt.date]:
    lo, hi = db.execute(
        "SELECT MIN(h.played_at), MAX(h.played_at) FROM hand_players hp JOIN hands h "
        "ON h.id = hp.hand_id AND h.workspace_id = hp.workspace_id "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE)", [pid]).fetchone()
    return lo.date(), hi.date()


def _stats(client, **target) -> dict:
    r = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [], **target})
    assert r.status_code == 200, r.text
    d = r.json()
    assert "_money" not in d
    return {s["id"]: s for s in d["stats"]}


def _other(db) -> str:
    """The busiest GG player besides Hero."""
    return db.execute(
        "SELECT p.username FROM hand_players hp JOIN players p ON p.id = hp.player_id "
        "WHERE p.username <> 'Hero' GROUP BY p.username ORDER BY COUNT(*) DESC, 1 LIMIT 1"
    ).fetchone()[0]


def test_config_sections_validate(client):
    ok = client.put("/api/config/rakeback", json={"players": [
        {"room": "GG", "username": "Hero", "percent": 30}]})
    assert ok.status_code == 200 and ok.json()["value"]["players"][0]["percent"] == 30
    dup = client.put("/api/config/rakeback", json={"players": [
        {"room": "GG", "username": "Hero", "percent": 30},
        {"room": "GG", "username": "Hero", "percent": 20}]})
    assert dup.status_code == 422
    assert client.put("/api/config/rakeback", json={"players": [
        {"room": "GG", "username": "Hero", "percent": 130}]}).status_code == 422
    bad = client.put("/api/config/bonuses", json={"bonuses": [
        {"id": 1, "room": "GG", "username": "Hero", "date": "2026-01-01",
         "amount": 5, "description": "Bonus"},
        {"id": 1, "room": "GG", "username": "Hero", "date": "2026-01-02",
         "amount": 5, "description": "Bonus"}]})
    assert bad.status_code == 422
    assert client.get("/api/config/bonuses").json()["default"] == {"bonuses": []}


def test_bonus_saved_only_when_valid(client):
    """Hand2Note saves a bonus only when it is valid: a positive Amount, a non-blank Description and Username, and a room picked."""
    ok = {"id": 1, "room": "GG", "username": "Hero", "date": "2026-01-01", "amount": 0.01,
          "description": "Monthly"}

    def put(**change):
        return client.put("/api/config/bonuses", json={"bonuses": [{**ok, **change}]})

    for bad in ({"amount": 0}, {"amount": -3}, {"amount": "nan"}, {"description": ""},
                {"description": "   "}, {"username": " "}, {"room": "XX"}):
        assert put(**bad).status_code == 422, bad
    no_description = {k: v for k, v in ok.items() if k != "description"}
    assert client.put("/api/config/bonuses",
                      json={"bonuses": [no_description]}).status_code == 422
    assert client.get("/api/config/bonuses").json()["value"] == {"bonuses": []}
    saved = put(description="  Monthly  ")
    assert saved.status_code == 200
    assert saved.json()["value"]["bonuses"][0]["description"] == "Monthly"
    client.delete("/api/config/bonuses")


def test_rakeback_and_bonus_hidden_until_configured(client):
    st = _stats(client)
    assert "rakeback" not in st and "bonus" not in st and "rake" in st


def test_rakeback_is_rake_times_percent(client, db):
    hero = _pid(db, "Hero")
    client.put("/api/config/rakeback", json={"players": [
        {"room": "GG", "username": "Hero", "percent": 30}]})
    st = _stats(client)
    assert st["rake"]["value"] > 0
    assert st["rakeback"]["value"] == pytest.approx(st["rake"]["value"] * 0.3)
    assert st["rakeback"]["winnings"] is True and st["rakeback"]["format"] == "money"
    # an account without a percent: rate 0 (Bonus stays hidden: none entered)
    other = _pid(db, _other(db))
    st_o = _stats(client, player_id=other)
    assert st_o["rakeback"]["value"] == 0.0 and "bonus" not in st_o
    # a settings change shows at once (no rebuild, no cache flush)
    client.put("/api/config/rakeback", json={"players": [
        {"room": "GG", "username": "Hero", "percent": 50}]})
    assert _stats(client)["rakeback"]["value"] == pytest.approx(st["rake"]["value"] * 0.5)
    # split rows: Rake Paid x the percent, the Summary too
    sp = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [],
                                                 "type": "positions"}).json()
    assert "_money" not in sp and "bonus" not in [c["id"] for c in sp["columns"]]
    for r in sp["rows"]:
        assert r["values"]["rakeback"] == pytest.approx(r["values"]["rake"] * 0.5)
    assert sp["summary"]["rakeback"] == pytest.approx(sp["summary"]["rake"] * 0.5)
    # an alias whose accounts have different percents: the Stats tab sums per account, split
    # rows (no rake per account) show none
    both = _stats(client, player_ids=[hero, other])
    assert both["rakeback"]["value"] == pytest.approx(st["rake"]["value"] * 0.5)
    spm = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [],
                                                  "type": "positions",
                                                  "player_ids": [hero, other]}).json()
    assert all(r["values"]["rakeback"] is None for r in spm["rows"])
    # the Players split: each opponent row at that opponent's own percent (none here: 0)
    pl = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [],
                                                 "type": "players"}).json()
    if any(c["id"] == "rakeback" for c in pl["columns"]):
        assert all(r["values"]["rakeback"] == 0.0 for r in pl["rows"])


def test_bonus_sums_the_accounts_bonuses_inside_the_report_days(client, db):
    hero = _pid(db, "Hero")
    first, last = _days(db, hero)
    other = _other(db)
    saved = client.put("/api/config/bonuses", json={"bonuses": [
        # the first and the last day of play count (both ends included)
        {"id": 1, "room": "GG", "username": "Hero", "date": first.isoformat(),
         "amount": 10, "description": "Bonus"},
        {"id": 2, "room": "GG", "username": "Hero", "date": last.isoformat(),
         "amount": 2.5, "description": "Bonus"},
        # outside the report's days: left out (ours; Hand2Note would count both)
        {"id": 3, "room": "GG", "username": "Hero",
         "date": (last + dt.timedelta(days=1)).isoformat(), "amount": 100, "description": "Bonus"},
        {"id": 6, "room": "GG", "username": "Hero",
         "date": (first - dt.timedelta(days=1)).isoformat(), "amount": 1000,
         "description": "Bonus"},
        # another account
        {"id": 4, "room": "GG", "username": other, "date": first.isoformat(),
         "amount": 7, "description": "Bonus"},
        # the same nickname in another room
        {"id": 5, "room": "PS", "username": "Hero", "date": first.isoformat(),
         "amount": 9, "description": "Bonus"},
    ]})
    assert saved.status_code == 200, saved.text
    st = _stats(client)
    assert st["bonus"]["value"] == pytest.approx(12.5)
    # no rakeback configured: Rakeback stays hidden
    assert "rakeback" not in st
    # the Sessions recipes are another report type: no Bonus
    vill = client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [],
                                                  "recipe": "villain"}).json()
    assert "bonus" not in [s["id"] for s in vill["stats"]]
    # a page with no hands: no days, no bonus
    empty = _stats(client, chain=[{"k": "date", "from": "1999-01-01", "to": "1999-01-02"}])
    assert empty["bonus"]["value"] == 0.0


def test_player_ids_parsing():
    assert parse_player_ids(None) is None and parse_player_ids("") is None
    assert parse_player_ids("3, 1,3") == (1, 3)
    assert parse_player_ids([2, 1]) == (1, 2)
    # an unnamed multi-select keys apart from an alias of the same players (its recipe differs)
    assert Target((1, 2), multi=True) != Target((1, 2), alias_id=5)
    assert Target((1, 2), multi=True).is_alias


def test_multi_select_target(client, db):
    hero, other = _pid(db, "Hero"), _pid(db, _other(db))
    ids = f"{hero},{other}"
    one = _stats(client, player_id=hero)
    two = _stats(client, player_id=other)
    both = _stats(client, player_ids=[hero, other])
    # one row per player per hand, as an alias reads them
    assert both["hands"]["value"] == one["hands"]["value"] + two["hands"]["value"]
    assert both["won"]["value"] == pytest.approx(one["won"]["value"] + two["won"]["value"])
    # The combined sample has the usual headlines, but no shared playing time.
    assert [k for k, s in both.items() if s["group"] == "headline1"] == ["hands", "bb100", "ev_bb100"]
    assert [k for k, s in both.items() if s["group"] == "headline2"] == ["vpip", "pfr", "threebet"]
    assert [k for k, s in both.items() if s["group"] == "headline3"] == ["won", "won_ev"]
    assert {"ev_h", "hands_h"}.isdisjoint(both)
    assert "ev_h" in one and "hands_h" in one
    # splits: no played time
    sp = client.post("/api/reports/split", json={"workspace_id": 1, "chain": [],
                                                 "type": "tables",
                                                 "player_ids": [hero, other]}).json()
    assert sp["rows"] and all(r["values"].get("duration") is None for r in sp["rows"])
    # the hand list and the graph read the same rows
    hl = client.get(f"/api/hands?workspace_id=1&per_page=1&chain=[]&player_ids={ids}").json()
    assert hl["total"] == both["hands"]["value"]
    g = client.get(f"/api/reports/graph?workspace_id=1&chain=[]&player_ids={ids}").json()
    assert g["hands"] == both["hands"]["value"]
    # General echoes an unnamed alias
    gen = client.get(f"/api/general?workspace_id=1&player_ids={ids}").json()
    assert gen["alias"]["name"] == "" and gen["alias"]["player_count"] == 2
    # errors: an unknown id 404, malformed 422
    assert client.post("/api/reports/spot", json={"workspace_id": 1, "chain": [],
                                                  "player_ids": [hero, 999999]}).status_code == 404
    assert client.get("/api/hands?workspace_id=1&player_ids=x").status_code == 422
